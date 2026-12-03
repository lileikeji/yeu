/**
 * T-047 W5 R1：玻璃灰度骨架守门。
 *
 * 只断言分桶与埋点契约：稳定分桶、0/100 边界、holdout 单调不重叠、kill switch、
 * 未知 deviceId 确定性、事件走既有 visitorTrack schema。真实灰度比例由线上数据验收。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  GLASS_DEVICE_STORAGE_KEY,
  GLASS_HOLDOUT_RATIO_INITIAL,
  glassRolloutBucket,
  hashGlassDeviceId,
  isGlassHoldout,
  normalizeGlassHoldoutRatio,
  resolveGlassDeviceId,
  resolveGlassHoldoutRatioFromConfig,
  resolveGlassRollout
} from '../app/gpu/glass/rollout'
import { createLegacyInstantiatedNotifier, setGlassIntendedVariant } from '../app/gpu/glass/legacy-instantiated'
import {
  createGlassTelemetry,
  reportGlassFallback,
  reportGlassOldInstantiated,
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

test('空 deviceId 按未知设备留在 webgl2，强制项也不放行', () => {
  assert.equal(resolve('', 0), 'webgl2')
  assert.equal(resolve('', 0, 'webgpu'), 'webgl2')
})

test('分桶值钉死，改语义必须同步改这个断言', () => {
  assert.equal(glassRolloutBucket('device-0'), 46)
  assert.equal(glassRolloutBucket('device-1'), 65)
  assert.equal(glassRolloutBucket('device-2'), 8)
  assert.equal(resolve('device-0', 50), 'webgl2')
  assert.equal(resolve('device-1', 50), 'webgpu')
})

test('埋点动作名满足 visitorTrackSchema 的 action 约束', () => {
  const { events, telemetry } = capture()
  reportGlassRolloutExposed(telemetry, { deviceId: 'device-1', path: '/map', variant: 'webgpu', ratio: 5 })
  reportGlassFallback(telemetry, { deviceId: 'device-1', path: '/map', reason: 'device-lost' })
  reportGlassOldInstantiated(telemetry, { deviceId: 'device-1', path: '/map', intendedVariant: 'webgpu', reason: 'init-failed' })
  reportGlassPageerror(telemetry, { deviceId: 'device-1', path: '/map', variant: 'webgpu', message: 'boom' })
  assert.deepEqual(events.map(event => event.action), [
    'glass_rollout_exposed',
    'glass_fallback',
    'old_glass_instantiated',
    'glass_pageerror'
  ])
  for (const event of events) assert.match(event.action, /^[a-z0-9_:-]{1,64}$/)
})

test('埋点只发哈希，带出分桶与变体', () => {
  const { events, telemetry } = capture()
  reportGlassRolloutExposed(telemetry, { deviceId: 'device-42', path: '/map', variant: 'webgl2', ratio: 5 })
  const [event] = events
  assert.equal(event.meta.device_id_hash, hashGlassDeviceId('device-42').toString(16))
  assert.notEqual(event.meta.device_id_hash, 'device-42')
  assert.equal(event.meta.glass_variant, 'webgl2')
  assert.equal(event.meta.bucket, glassRolloutBucket('device-42'))
  assert.equal(event.meta.holdout_ratio, 5)
  assert.equal(event.path, '/map')
})

test('pageerror 文本截断到 200 字符', () => {
  const { events, telemetry } = capture()
  reportGlassPageerror(telemetry, { deviceId: 'device-1', variant: 'webgpu', message: 'x'.repeat(500) })
  assert.equal(String(events[0].meta.message).length, 200)
  assert.equal(events[0].meta.glass_variant, 'webgpu')
})

test('旧实现实例化事件带 webgl2、意图与哈希', () => {
  const { events, telemetry } = capture()
  reportGlassOldInstantiated(telemetry, { deviceId: 'device-42', path: '/map', intendedVariant: 'webgpu', reason: 'device-lost' })
  assert.equal(events[0].action, 'old_glass_instantiated')
  assert.equal(events[0].meta.glass_variant, 'webgl2')
  assert.equal(events[0].meta.intended_variant, 'webgpu')
  assert.equal(events[0].meta.reason, 'device-lost')
  assert.equal(events[0].meta.device_id_hash, hashGlassDeviceId('device-42').toString(16))
})

test('设备 id 复用 storage，缺失时生成并回写', () => {
  const store = new Map<string, string>()
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) }
  }
  const first = resolveGlassDeviceId(storage)
  assert.ok(first.length > 0)
  assert.equal(resolveGlassDeviceId(storage), first)
  assert.equal(store.get(GLASS_DEVICE_STORAGE_KEY), first)
  assert.ok(resolveGlassDeviceId(null).length > 0)
  const denied = {
    getItem: () => { throw new Error('denied') },
    setItem: () => { throw new Error('denied') }
  }
  assert.ok(resolveGlassDeviceId(denied).length > 0)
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

test('429 后本会话不再重试，只记一次', async () => {
  let calls = 0
  const telemetry = createGlassTelemetry(() => {
    calls += 1
    const error = new Error('rate limited') as Error & { status?: number }
    error.status = 429
    throw error
  })
  reportGlassFallback(telemetry, { deviceId: 'device-1', reason: 'device-lost' })
  reportGlassFallback(telemetry, { deviceId: 'device-1', reason: 'device-lost' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 1)
})

test('ratio 档位来自 runtimeConfig，缺省 5', () => {
  assert.equal(resolveGlassHoldoutRatioFromConfig(undefined), GLASS_HOLDOUT_RATIO_INITIAL)
  assert.equal(resolveGlassHoldoutRatioFromConfig('12'), 12)
  assert.equal(resolveGlassHoldoutRatioFromConfig(0), 0)
  assert.equal(resolveGlassHoldoutRatioFromConfig(150), 100)
  assert.equal(resolveGlassHoldoutRatioFromConfig(-5), 0)
  assert.equal(resolveGlassHoldoutRatioFromConfig('abc'), GLASS_HOLDOUT_RATIO_INITIAL)
})

test('dev 查询覆盖 ratio，生产忽略', () => {
  assert.equal(resolveGlassHoldoutRatioFromConfig(5, '40', true), 40)
  assert.equal(resolveGlassHoldoutRatioFromConfig(5, '40', false), 5)
  assert.equal(resolveGlassHoldoutRatioFromConfig(5, 'abc', true), 5)
  assert.equal(resolveGlassHoldoutRatioFromConfig('5', ['7', '8'], true), 5)
})

test('SSR 无 deviceId 一律 webgl2，与能力探测无关', () => {
  assert.equal(resolveGlassRollout({ deviceId: '', ratio: 0, supportsWebGpu: true }), 'webgl2')
})

test('旧管线实例化上报只发一次且带 webgl2 哈希与意图', () => {
  const events: Array<{ action: string, meta: Record<string, unknown> }> = []
  setGlassIntendedVariant('webgpu')
  const notify = createLegacyInstantiatedNotifier(
    { report: (event) => { events.push(event) } },
    () => 'device-a'
  )
  notify()
  notify()
  assert.equal(events.length, 1)
  assert.equal(events[0].action, 'old_glass_instantiated')
  assert.equal(events[0].meta.glass_variant, 'webgl2')
  assert.equal(events[0].meta.intended_variant, 'webgpu')
  assert.equal(events[0].meta.reason, 'init-failed')
  assert.equal(events[0].meta.device_id_hash, hashGlassDeviceId('device-a').toString(16))
})

function captureLegacyEvent(intent: 'webgpu' | 'webgl2', reason?: 'holdout' | 'unsupported' | 'device-lost' | 'init-failed' | 'forced'): Record<string, unknown> {
  const events: Array<{ action: string, meta: Record<string, unknown> }> = []
  setGlassIntendedVariant(intent, reason)
  const report = (event: { action: string, meta: Record<string, unknown> }): void => {
    events.push(event)
  }
  const notify = createLegacyInstantiatedNotifier({ report }, () => 'device-e6')
  notify()
  return events[0].meta
}

test('holdout 设备照常上报，但被 E6 分子排除', () => {
  const meta = captureLegacyEvent('webgl2', 'holdout')
  assert.equal(meta.intended_variant, 'webgl2')
  assert.equal(meta.reason, 'holdout')
  assert.notEqual(meta.intended_variant, 'webgpu')
})

test('无 WebGPU 能力的设备照常上报，但被 E6 分子排除', () => {
  const meta = captureLegacyEvent('webgl2', 'unsupported')
  assert.equal(meta.reason, 'unsupported')
  assert.notEqual(meta.intended_variant, 'webgpu')
})

test('意图 WebGPU 的设备真回落才计入 E6 分子', () => {
  const meta = captureLegacyEvent('webgpu')
  assert.equal(meta.intended_variant, 'webgpu')
  assert.equal(meta.reason, 'init-failed')
  const lost = captureLegacyEvent('webgpu', 'device-lost')
  assert.equal(lost.reason, 'device-lost')
  assert.equal(lost.intended_variant, 'webgpu')
})

test('四个埋点事件都能通过 visitorTrackSchema', async () => {
  const { visitorTrackSchema } = await import('../shared/schemas/server')
  const events: Array<Record<string, unknown>> = []
  const telemetry = createGlassTelemetry((event) => {
    events.push(event)
  })
  reportGlassRolloutExposed(telemetry, { deviceId: 'device-schema', path: '/map', variant: 'webgpu', ratio: 5 })
  reportGlassFallback(telemetry, { deviceId: 'device-schema', path: '/map', reason: 'device-lost' })
  reportGlassPageerror(telemetry, { deviceId: 'device-schema', path: '/map', variant: 'webgpu', message: 'boom' })
  reportGlassOldInstantiated(telemetry, { deviceId: 'device-schema', path: '/map', intendedVariant: 'webgl2', reason: 'holdout' })
  assert.equal(events.length, 4)
  for (const event of events) {
    assert.equal(visitorTrackSchema.safeParse(event).success, true, String(event.action))
  }
})
