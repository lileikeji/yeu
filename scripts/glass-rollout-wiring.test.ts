import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const page = readFileSync(new URL('../app/pages/map/index.vue', import.meta.url), 'utf8')
const composable = readFileSync(new URL('../app/composables/useGlassRollout.ts', import.meta.url), 'utf8')
const legacy = readFileSync(new URL('../app/composables/useMapGlassRefraction.ts', import.meta.url), 'utf8')
const telemetrySrc = readFileSync(new URL('../app/gpu/glass/rollout-telemetry.ts', import.meta.url), 'utf8')

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1
}

test('地图页用组合式拿裁决，不再自带 dev 默认引擎开关', () => {
  assert.match(page, /const glassRollout = useGlassRollout\(\)/)
  assert.equal(occurrences(page, 'useGlassRollout()'), 1)
})

test('裁决为 webgpu 且拿得到 deviceId 才请求 WebGPU', () => {
  assert.match(page, /glassRollout\.variant === 'webgpu' && Boolean\(glassRollout\.deviceId\)/)
})

test('dev 的 ?glass=new 覆盖裁决，?glass=old 强制旧管线', () => {
  const fnStart = page.indexOf('function isWebGpuGlassRequested')
  const fnEnd = page.indexOf('function shouldMountWebGpuGlass')
  const body = page.slice(fnStart, fnEnd)
  assert.match(body, /const forcedNew = import\.meta\.dev && \(mapDevQuery\.value\?\.glass \?\? MAP_GLASS_DEV_DEFAULT\) === 'new'/)
  const forcedNewAt = body.indexOf('if (forcedNew) return true')
  const forcedOldAt = body.indexOf('mapDevQuery.value?.glass === \'old\'')
  const variantAt = body.indexOf('glassRollout.variant === \'webgpu\'')
  assert.notEqual(forcedNewAt, -1)
  assert.notEqual(forcedOldAt, -1)
  assert.notEqual(variantAt, -1)
  assert.ok(forcedNewAt < forcedOldAt)
  assert.ok(forcedOldAt < variantAt)
})

test('暴露事件区分「拿到裁决」与「真正尝试 WebGPU」，后者才进 E6 分母', () => {
  assert.match(page, /glassRollout\.reportExposed\(true\)/)
  assert.match(telemetrySrc, /attempted: input\.attempted === true/)
})

test('进图页上报一次 exposed，且只在客户端挂载时发', () => {
  const mounted = page.slice(page.indexOf('  startGlassFpsOverlay()'), page.indexOf('window.addEventListener(\'error\''))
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
  assert.match(page, /glassRollout\.supportsWebGpu \? 'holdout' : 'unsupported'/)
})

test('pageerror 每会话上限 3 条，防 429 静默吞掉事故数据', () => {
  assert.match(composable, /export const GLASS_PAGEERROR_SESSION_LIMIT = 3/)
  assert.match(composable, /const reportedPageerrors = new Set<string>\(\)/)
  assert.match(composable, /reportedPageerrors\.add\(message\)/)
})

test('旧管线 start() 成功后才上报 old_glass_instantiated', () => {
  const start = legacy.slice(legacy.indexOf('function start(): void'), legacy.indexOf('function handleContextLost'))
  const raf = start.indexOf('globalThis.requestAnimationFrame(loop)')
  const notify = start.indexOf('notifyLegacyGlassInstantiated()')
  assert.ok(raf > 0)
  assert.ok(notify > raf)
})
