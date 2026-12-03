/**
 * 地图玻璃引擎偏好：解析顺序、坏值容错、localStorage 持久化。
 *
 * 不依赖浏览器：Storage 通过接口注入，SSR / 隐私模式用 null 与抛错实现覆盖。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  clearGlassEnginePreference,
  GLASS_ENGINE_PREFERENCE_STORAGE_KEY,
  isGlassEnginePreference,
  readGlassEnginePreference,
  resolveGlassEngineIntent,
  writeGlassEnginePreference,
  type GlassEngineStorage
} from '../app/gpu/glass/engine-preference'

function memoryStorage(initial: Record<string, string> = {}): GlassEngineStorage {
  const values = new Map(Object.entries(initial))
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value)
    }
  }
}

test('dev 的 ?glass 覆盖优先于用户偏好与灰度', () => {
  assert.deepEqual(
    resolveGlassEngineIntent({ devOverride: 'new', stored: 'css', rollout: 'webgl2' }),
    { engine: 'webgpu', source: 'dev' }
  )
  assert.deepEqual(
    resolveGlassEngineIntent({ devOverride: 'old', stored: 'webgpu', rollout: 'webgpu' }),
    { engine: 'webgl2', source: 'dev' }
  )
  assert.deepEqual(
    resolveGlassEngineIntent({ devOverride: 'css', stored: 'webgpu', rollout: 'webgpu' }),
    { engine: 'css', source: 'dev' }
  )
  assert.deepEqual(
    resolveGlassEngineIntent({ devOverride: 'unknown', stored: 'webgpu', rollout: 'webgl2' }),
    { engine: 'webgpu', source: 'user' }
  )
})

test('没有 dev 覆盖时用户偏好优先于灰度', () => {
  for (const stored of ['webgpu', 'webgl2', 'css'] as const) {
    assert.deepEqual(
      resolveGlassEngineIntent({ stored, rollout: 'webgl2' }),
      { engine: stored, source: 'user' }
    )
  }
})

test('没有偏好时跟随灰度，缺省回落 WebGL2', () => {
  assert.deepEqual(
    resolveGlassEngineIntent({ rollout: 'webgpu' }),
    { engine: 'webgpu', source: 'rollout' }
  )
  assert.deepEqual(
    resolveGlassEngineIntent({ rollout: 'webgl2' }),
    { engine: 'webgl2', source: 'rollout' }
  )
  assert.deepEqual(resolveGlassEngineIntent({}), { engine: 'webgl2', source: 'rollout' })
})

test('只接受三个合法值，坏值与空值都当没存过', () => {
  assert.equal(isGlassEnginePreference('webgpu'), true)
  assert.equal(isGlassEnginePreference('webgl2'), true)
  assert.equal(isGlassEnginePreference('css'), true)
  for (const value of ['', 'WebGPU', 'gpu', 'old', '0']) {
    assert.equal(isGlassEnginePreference(value), false)
  }
  assert.equal(isGlassEnginePreference(null), false)
  assert.equal(isGlassEnginePreference(undefined), false)

  const storage = memoryStorage({ [GLASS_ENGINE_PREFERENCE_STORAGE_KEY]: 'WebGPU' })
  assert.equal(readGlassEnginePreference(storage), null)
})

test('写入后能读回，键名固定', () => {
  const storage = memoryStorage()
  writeGlassEnginePreference('webgl2', storage)
  assert.equal(readGlassEnginePreference(storage), 'webgl2')
  assert.equal(storage.getItem('yeu:map-glass-engine:v1'), 'webgl2')
})

test('没有 storage 或读写抛错时静默降级', () => {
  assert.equal(readGlassEnginePreference(null), null)
  assert.doesNotThrow(() => writeGlassEnginePreference('css', null))

  const throwing: GlassEngineStorage = {
    getItem: () => {
      throw new Error('blocked')
    },
    setItem: () => {
      throw new Error('blocked')
    }
  }
  assert.equal(readGlassEnginePreference(throwing), null)
  assert.doesNotThrow(() => writeGlassEnginePreference('webgpu', throwing))
})

test('清除偏好后回到未选择状态，不支持 removeItem 时静默跳过', () => {
  const values = new Map<string, string>([[GLASS_ENGINE_PREFERENCE_STORAGE_KEY, 'css']])
  const storage: GlassEngineStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value)
    },
    removeItem: (key) => {
      values.delete(key)
    }
  }
  clearGlassEnginePreference(storage)
  assert.equal(readGlassEnginePreference(storage), null)
  assert.doesNotThrow(() => clearGlassEnginePreference(memoryStorage()))
  assert.doesNotThrow(() => clearGlassEnginePreference(null))
})
