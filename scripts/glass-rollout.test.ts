/**
 * T-047 W5 R1：玻璃灰度骨架守门。
 *
 * 只断言分桶与埋点契约：稳定分桶、0/100 边界、holdout 单调不重叠、kill switch、
 * 未知 deviceId 确定性、事件走既有 visitorTrack schema。真实灰度比例由线上数据验收。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  GLASS_HOLDOUT_RATIO_INITIAL,
  glassRolloutBucket,
  hashGlassDeviceId,
  isGlassHoldout,
  normalizeGlassHoldoutRatio,
  resolveGlassRollout
} from '../app/gpu/glass/rollout'
import {
  createGlassTelemetry,
  reportGlassFallback,
  reportGlassPageerror,
  reportGlassRolloutExposed,
  type GlassTelemetryEvent
} from '../app/gpu/glass/rollout-telemetry'

const devices = Array.from({ length: 2000 }, (_, index) => `device-${index}`)

function resolve(deviceId: string, ratio: number, forced?: 'webgpu' | 'webgl2', supportsWebGpu = true) {
  return resolveGlassRollout({ deviceId, ratio, forced, supportsWebGpu })
}

function capture(): { events: GlassTelemetryEvent[], telemetry: ReturnType<typeof createGlassTelemetry> } {
  const events: GlassTelemetryEvent[] = []
  return {
    events,
    telemetry: createGlassTelemetry((event) => {
      events.push(event)
    })
  }
}

test('分桶落在 0–99，同一 deviceId 处处一致', () => {
  const seen = new Set<number>()
  for (const deviceId of devices) {
    const bucket = glassRolloutBucket(deviceId)
    assert.ok(bucket >= 0 && bucket < 100, `bucket out of range: ${bucket}`)
    assert.equal(glassRolloutBucket(deviceId), bucket)
    assert.equal(hashGlassDeviceId(deviceId), hashGlassDeviceId(deviceId))
    seen.add(bucket)
  }
  assert.ok(seen.size >= 95, `分桶过于集中，仅 ${seen.size} 个桶`)
})

test('未知 deviceId 仍确定：重复裁决与桶都不漂移', () => {
  const unknown = 'device-unknown-9f2c41'
  const bucket = glassRolloutBucket(unknown)
  for (let round = 0; round < 50; round += 1) {
    assert.equal(resolve(unknown, 50), bucket < 50 ? 'webgl2' : 'webgpu')
  }
})

test('ratio=0 全量进 webgpu', () => {
  for (const deviceId of devices) assert.equal(resolve(deviceId, 0), 'webgpu')
})

test('ratio=100 全量回落 webgl2（回滚姿态）', () => {
  for (const deviceId of devices) assert.equal(resolve(deviceId, 100), 'webgl2')
})

test('holdout 只随 ratio 单调增长，不回摆', () => {
  const ratios = [0, 1, 5, 10, 25, 50, 75, 95, 100]
  for (const deviceId of devices) {
    let holdout = false
    for (const ratio of ratios) {
      const variant = resolve(deviceId, ratio)
      if (variant === 'webgl2') {
        holdout = true
        continue
      }
      assert.equal(holdout, false, `${deviceId} 在 ratio=${ratio} 从 holdout 回摆`)
    }
  }
})

test('holdout 与放量集合不重叠且并集完整', () => {
  const ratio = GLASS_HOLDOUT_RATIO_INITIAL
  const holdouts = new Set<string>()
  for (const deviceId of devices) {
    if (isGlassHoldout(deviceId, ratio)) holdouts.add(deviceId)
    assert.equal(
      resolve(deviceId, ratio),
      glassRolloutBucket(deviceId) < ratio ? 'webgl2' : 'webgpu'
    )
  }
  const exposed = devices.filter(deviceId => !holdouts.has(deviceId))
  assert.equal(holdouts.size + exposed.length, devices.length)
  for (const deviceId of exposed) assert.equal(resolve(deviceId, ratio), 'webgpu')
})

test('5% holdout 的实际占比落在 3.5%–6.5%', () => {
  const ratio = GLASS_HOLDOUT_RATIO_INITIAL
  const held = devices.filter(deviceId => resolve(deviceId, ratio) === 'webgl2').length
  const share = held / devices.length
  assert.ok(share > 0.035 && share < 0.065, `holdout share ${share}`)
})

test('kill switch 强制 webgl2，压过 ratio=0 与能力探测', () => {
  for (const deviceId of devices.slice(0, 200)) {
    assert.equal(resolve(deviceId, 0, 'webgl2', true), 'webgl2')
    assert.equal(resolve(deviceId, 0, 'webgl2', false), 'webgl2')
  }
})

test('forced webgpu 仍受能力探测约束', () => {
  assert.equal(resolve('device-1', 100, 'webgpu', false), 'webgl2')
  assert.equal(resolve('device-1', 100, 'webgpu', true), 'webgpu')
})

test('没有 navigator.gpu 时默认探测恒回落 webgl2', () => {
  const gpu = (globalThis as { navigator?: { gpu?: unknown } }).navigator?.gpu
  assert.equal(gpu, undefined, '该运行环境不应有 navigator.gpu')
  for (const deviceId of devices.slice(0, 50)) {
    assert.equal(resolveGlassRollout({ deviceId, ratio: 0 }), 'webgl2')
    assert.equal(resolveGlassRollout({ deviceId, ratio: 0, forced: 'webgpu' }), 'webgl2')
  }
})

test('ratio 越界与非有限值收敛到 safeguards', () => {
  assert.equal(normalizeGlassHoldoutRatio(-40), 0)
  assert.equal(normalizeGlassHoldoutRatio(140), 100)
  assert.equal(normalizeGlassHoldoutRatio(Number.NaN), 100)
  assert.equal(resolve('device-1', -40), 'webgpu')
  assert.equal(resolve('device-1', 140), 'webgl2')
  assert.equal(resolve('device-1', Number.NaN), 'webgl2')
})

test('空 deviceId 按未知设备留在 webgl2', () => {
  assert.equal(resolve('', 0), 'webgl2')
  assert.equal(resolve('', 0, 'webgpu'), 'webgpu')
})

test('埋点动作名满足 visitorTrackSchema 的 action 约束', () => {
  const { events, telemetry } = capture()
  reportGlassRolloutExposed(telemetry, { deviceId: 'device-1', path: '/map', variant: 'webgpu', bucket: 42, ratio: 5 })
  reportGlassFallback(telemetry, { deviceId: 'device-1', path: '/map', reason: 'device-lost' })
  reportGlassPageerror(telemetry, { deviceId: 'device-1', path: '/map', message: 'boom' })
  assert.deepEqual(events.map(event => event.action), [
    'glass_rollout_exposed',
    'glass_fallback',
    'glass_pageerror'
  ])
  for (const event of events) assert.match(event.action, /^[a-z0-9_:-]{1,64}$/)
})

test('埋点只发哈希，带出分桶与变体', () => {
  const { events, telemetry } = capture()
  reportGlassRolloutExposed(telemetry, { deviceId: 'device-42', path: '/map', variant: 'webgl2', bucket: 7, ratio: 5 })
  const [event] = events
  assert.equal(event.meta.device_id_hash, hashGlassDeviceId('device-42').toString(16))
  assert.notEqual(event.meta.device_id_hash, 'device-42')
  assert.equal(event.meta.glass_variant, 'webgl2')
  assert.equal(event.meta.bucket, 7)
  assert.equal(event.meta.holdout_ratio, 5)
  assert.equal(event.path, '/map')
})

test('pageerror 文本截断到 200 字符', () => {
  const { events, telemetry } = capture()
  reportGlassPageerror(telemetry, { deviceId: 'device-1', message: 'x'.repeat(500) })
  assert.equal(String(events[0].meta.message).length, 200)
})

test('传输同步抛错或异步拒绝都不冒泡到调用方', async () => {
  const syncFailure = createGlassTelemetry(() => {
    throw new Error('boom')
  })
  assert.doesNotThrow(() => reportGlassFallback(syncFailure, { deviceId: 'device-1', reason: 'device-lost' }))
  const asyncFailure = createGlassTelemetry(() => Promise.reject(new Error('boom')))
  assert.doesNotThrow(() => reportGlassFallback(asyncFailure, { deviceId: 'device-1', reason: 'device-lost' }))
  await new Promise(resolve => setImmediate(resolve))
})
