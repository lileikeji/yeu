import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { normalizeGlassDevOverride, resolveGlassIntent, shouldRequestWebGpuGlass } from '../app/gpu/glass/intent'

// 页面接线只能读源码：DOM 生命周期、事件监听与调用顺序无法从纯函数断言。
const page = readFileSync(new URL('../app/pages/map/index.vue', import.meta.url), 'utf8')
const composable = readFileSync(new URL('../app/composables/useGlassRollout.ts', import.meta.url), 'utf8')
const legacy = readFileSync(new URL('../app/composables/useMapGlassRefraction.ts', import.meta.url), 'utf8')
const telemetrySrc = readFileSync(new URL('../app/gpu/glass/rollout-telemetry.ts', import.meta.url), 'utf8')

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1
}

test('地图页只实例化一次灰度裁决', () => {
  assert.match(page, /const glassRollout = useGlassRollout\(\)/)
  assert.equal(occurrences(page, 'useGlassRollout()'), 1)
})

test('dev ?glass 覆盖灰度：new 强制 WebGPU，old/css 强制旧管线', () => {
  assert.deepEqual(resolveGlassIntent({ devGlass: 'new', rolloutVariant: 'webgl2', supportsWebGpu: false }), { variant: 'webgpu' })
  assert.deepEqual(resolveGlassIntent({ devGlass: 'old', rolloutVariant: 'webgpu', supportsWebGpu: true }), { variant: 'webgl2', reason: 'forced' })
  assert.deepEqual(resolveGlassIntent({ devGlass: 'css', rolloutVariant: 'webgpu', supportsWebGpu: true }), { variant: 'webgl2', reason: 'forced' })
})

test('无 dev 覆盖时按灰度裁决，holdout 与能力不足可区分', () => {
  assert.deepEqual(resolveGlassIntent({ devGlass: null, rolloutVariant: 'webgpu', supportsWebGpu: true }), { variant: 'webgpu' })
  assert.deepEqual(resolveGlassIntent({ devGlass: null, rolloutVariant: 'webgl2', supportsWebGpu: true }), { variant: 'webgl2', reason: 'holdout' })
  assert.deepEqual(resolveGlassIntent({ devGlass: null, rolloutVariant: 'webgl2', supportsWebGpu: false }), { variant: 'webgl2', reason: 'unsupported' })
})

test('只有 dev new 绕过能力检查，产品路径需 WebGPU 与 deviceId 同时成立', () => {
  assert.equal(shouldRequestWebGpuGlass({ devGlass: 'new', hasGpu: false, rolloutVariant: 'webgl2', deviceId: '' }), true)
  assert.equal(shouldRequestWebGpuGlass({ devGlass: 'old', hasGpu: true, rolloutVariant: 'webgpu', deviceId: 'd1' }), false)
  assert.equal(shouldRequestWebGpuGlass({ devGlass: 'css', hasGpu: true, rolloutVariant: 'webgpu', deviceId: 'd1' }), false)
  assert.equal(shouldRequestWebGpuGlass({ devGlass: null, hasGpu: false, rolloutVariant: 'webgpu', deviceId: 'd1' }), false)
  assert.equal(shouldRequestWebGpuGlass({ devGlass: null, hasGpu: true, rolloutVariant: 'webgl2', deviceId: 'd1' }), false)
  assert.equal(shouldRequestWebGpuGlass({ devGlass: null, hasGpu: true, rolloutVariant: 'webgpu', deviceId: '' }), false)
  assert.equal(shouldRequestWebGpuGlass({ devGlass: null, hasGpu: true, rolloutVariant: 'webgpu', deviceId: 'd1' }), true)
})

test('dev ?glass 在 setup 期同步归一，不依赖异步探针', () => {
  assert.equal(normalizeGlassDevOverride('new'), 'new')
  assert.equal(normalizeGlassDevOverride('old'), 'old')
  assert.equal(normalizeGlassDevOverride('css'), 'css')
  assert.equal(normalizeGlassDevOverride(['webgpu', 'new']), null)
  assert.equal(normalizeGlassDevOverride(undefined), null)
  assert.match(page, /const glassDevOverride = computed<GlassDevOverride>\(\(\) =>\s*import\.meta\.dev\s*\?\s*normalizeGlassDevOverride\(route\.query\.glass\)\s*:\s*null\s*\)/)
  assert.match(page, /devGlass: import\.meta\.dev \? glassDevOverride\.value : null/)
  assert.doesNotMatch(page, /glassDevOverride\.value\s*=[^=]/)
})

test('页面把状态注入纯决策，不在模板里重复判断', () => {
  assert.match(page, /resolveGlassIntentDecision\(\{/)
  assert.match(page, /shouldRequestWebGpuGlass\(\{/)
  assert.match(page, /normalizeGlassDevOverride\(route\.query\.glass\)/)
})

test('暴露事件区分「拿到裁决」与「真正尝试 WebGPU」，后者才进 E6 分母', () => {
  assert.match(page, /glassRollout\.reportExposed\(true\)/)
  assert.match(telemetrySrc, /attempted: input\.attempted === true/)
})

test('进图页上报一次 exposed，且只在客户端挂载时发', () => {
  const mounted = page.slice(page.indexOf(' startGlassFpsOverlay()'), page.indexOf('window.addEventListener(\'error\''))
  assert.equal(occurrences(mounted, 'glassRollout.reportExposed()'), 1)
  assert.match(page, /window\.addEventListener\('error', handleGlassWindowError\)/)
  assert.match(page, /window\.removeEventListener\('error', handleGlassWindowError\)/)
})

test('device.lost 与创建失败都上报 glass_fallback', () => {
  assert.match(page, /reportFallback\('device-lost'\)/)
  assert.match(page, /reportFallback\('create-failed'\)/)
})

test('window error 只把玻璃相关错误上报为 glass_pageerror', () => {
  assert.match(page, /if \(!\/webgpu\|glass\/i\.test\(message\)\) return/)
  assert.match(page, /glassRollout\.reportPageerror\(message\)/)
})

test('组合式 SSR 无 deviceId，事件口在无 id 时不发', () => {
  assert.match(composable, /const deviceId = import\.meta\.client \? resolveGlassDeviceId\(\) : ''/)
  assert.match(composable, /return import\.meta\.client && deviceId !== ''/)
  assert.equal(occurrences(composable, 'if (!canReport()) return'), 2)
})

test('地图页挂载时写入灰度意图，device-lost 回落改标 device-lost', () => {
  assert.match(page, /setGlassIntendedVariant\(glassIntent\.variant, glassIntent\.reason\)/)
  assert.match(page, /setGlassIntendedVariant\('webgpu', 'device-lost'\)/)
})

test('pageerror 每会话上限 3 条，防 429 静默吞掉事故数据', () => {
  assert.match(composable, /export const GLASS_PAGEERROR_SESSION_LIMIT = 3/)
  assert.match(composable, /const reportedPageerrors = new Set<string>\(\)/)
  assert.match(composable, /reportedPageerrors\.add\(message\)/)
})

test('旧管线 start() 成功后才上报 old_glass_instantiated', () => {
  const start = legacy.slice(legacy.indexOf('function start(): void'), legacy.indexOf('function handleContextLost'))
  const raf = start.indexOf('globalThis.requestAnimationFrame(loop)')
  const notify = start.indexOf('notifyLegacyGlassInstantiated(options.deviceId)')
  assert.ok(raf > 0)
  assert.ok(notify > raf)
})

test('legacy 事件复用 exposure 已解析的 deviceId，storage 被禁时仍可 join', () => {
  // 页面把灰度裁决得到的 deviceId 传进折射层，而不是让旧管线自己再解析一次。
  assert.match(page, /deviceId: glassRollout\.deviceId/)
  assert.match(legacy, /deviceId\?: string/)
  assert.match(legacy, /notifyLegacyGlassInstantiated\(options\.deviceId\)/)
  // notifier 只在调用方没给 id 时才回退独立解析。
  const notifier = readFileSync(new URL('../app/gpu/glass/legacy-instantiated.ts', import.meta.url), 'utf8')
  assert.match(notifier, /deviceId: deviceId \|\| resolveDeviceId\(\)/)
})
