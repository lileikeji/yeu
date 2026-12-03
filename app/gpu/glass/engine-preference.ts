/**
 * 地图玻璃引擎偏好：用户在显示设置里显式选 WebGPU / WebGL2 / 普通（CSS）。
 *
 * 只负责「存了什么、意图是谁」两件事；能不能真的起 WebGPU 仍由挂载阶段探测，
 * 失败了继续回落，不把偏好本身当成能力证明。
 */
export const GLASS_ENGINE_PREFERENCE_STORAGE_KEY = 'yeu:map-glass-engine:v1'

export type GlassEnginePreference = 'webgpu' | 'webgl2' | 'css'

export type GlassEngineIntentSource = 'dev' | 'user' | 'rollout'

export interface GlassEngineIntent {
  engine: GlassEnginePreference
  source: GlassEngineIntentSource
}

/** 只依赖 Storage 的读写方法，Node 单测可以直接传内存实现。 */
export interface GlassEngineStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem?: (key: string) => void
}

const GLASS_ENGINE_PREFERENCES: readonly GlassEnginePreference[] = ['webgpu', 'webgl2', 'css']

function defaultStorage(): GlassEngineStorage | null {
  try {
    return (globalThis as { localStorage?: GlassEngineStorage }).localStorage ?? null
  } catch {
    // Safari 隐私模式 / 禁用 cookie 时访问 localStorage 本身就可能抛。
    return null
  }
}

export function isGlassEnginePreference(value: string | null | undefined): value is GlassEnginePreference {
  return typeof value === 'string' && (GLASS_ENGINE_PREFERENCES as readonly string[]).includes(value)
}

export function readGlassEnginePreference(
  storage: GlassEngineStorage | null = defaultStorage()
): GlassEnginePreference | null {
  if (!storage) return null
  try {
    const value = storage.getItem(GLASS_ENGINE_PREFERENCE_STORAGE_KEY)
    return isGlassEnginePreference(value) ? value : null
  } catch {
    return null
  }
}

export function writeGlassEnginePreference(
  preference: GlassEnginePreference,
  storage: GlassEngineStorage | null = defaultStorage()
): void {
  if (!storage) return
  try {
    storage.setItem(GLASS_ENGINE_PREFERENCE_STORAGE_KEY, preference)
  } catch {
    // 存不住不影响本次会话，和旧玻璃开关保持同一处理方式。
  }
}

/** 用户重新打开折射开关时清掉「普通」偏好，让引擎回到灰度裁决的默认档。 */
export function clearGlassEnginePreference(
  storage: GlassEngineStorage | null = defaultStorage()
): void {
  if (!storage?.removeItem) return
  try {
    storage.removeItem(GLASS_ENGINE_PREFERENCE_STORAGE_KEY)
  } catch {
    // 同写入：清不掉只影响下次启动，本次会话已经按内存值恢复。
  }
}

/**
 * 解析顺序固定为 dev 查询覆盖 > 用户偏好 > 灰度裁决。
 * dev 覆盖只认 new / old / css 三个值，避免随手写的查询参数把线上分流带偏。
 */
export function resolveGlassEngineIntent(input: {
  devOverride?: string | null
  stored?: GlassEnginePreference | null
  rollout?: 'webgpu' | 'webgl2' | null
}): GlassEngineIntent {
  if (input.devOverride === 'new') return { engine: 'webgpu', source: 'dev' }
  if (input.devOverride === 'old') return { engine: 'webgl2', source: 'dev' }
  if (input.devOverride === 'css') return { engine: 'css', source: 'dev' }
  if (input.stored) return { engine: input.stored, source: 'user' }
  return { engine: input.rollout === 'webgpu' ? 'webgpu' : 'webgl2', source: 'rollout' }
}
