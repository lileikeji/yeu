/**
 * 玻璃灰度分桶（T-047 W5 / P-018 §8 E6，口径见 tasks/P-017-mobile-ui-refactor/webgpu.md §8 N4）。
 *
 * ratio 是 holdout 百分比：hash(deviceId) % 100 < ratio 的设备留在旧 WebGL2 实现，
 * 其余进 WebGPU。holdout 只降不升，回滚就是把 ratio 改回 100。
 * 无 navigator.gpu、无 deviceId、ratio 非有限值一律回落 webgl2。
 */
import { hasWebGpu } from '../device'

export type GlassVariant = 'webgpu' | 'webgl2'

/** holdout 初值 5%，N4 期间只降不升。 */
export const GLASS_HOLDOUT_RATIO_INITIAL = 5

export interface GlassRolloutInput {
  /** 匿名设备 id：localStorage 里的稳定 id，不采集设备指纹字段；空值按未知设备处理。 */
  deviceId: string
  /** holdout 百分比 0–100；非有限值按 100（全量留在旧实现）处理。 */
  ratio: number
  /** 运维强制项，优先于分桶；'webgl2' 即 kill switch。 */
  forced?: GlassVariant
  /** 能力探测注入，默认探测 navigator.gpu；测试与 SSR 可显式传入。 */
  supportsWebGpu?: boolean
}

/** FNV-1a 32 位：稳定、无依赖，同一 deviceId 在任何端上得到同一个桶。 */
export function hashGlassDeviceId(deviceId: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < deviceId.length; index += 1) {
    hash ^= deviceId.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** 0–99 的分桶号。 */
export function glassRolloutBucket(deviceId: string): number {
  return hashGlassDeviceId(deviceId) % 100
}

/** 把任意输入收敛到 0–100；非有限值按 100 处理（宁可留在旧实现）。 */
export function normalizeGlassHoldoutRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 100
  return Math.min(100, Math.max(0, ratio))
}

/** 该设备在当前 holdout 比例下是否留在旧实现。 */
export function isGlassHoldout(deviceId: string, ratio: number): boolean {
  return glassRolloutBucket(deviceId) < normalizeGlassHoldoutRatio(ratio)
}

/**
 * 灰度裁决：kill switch → 能力探测 → 强制项 → 分桶。
 * 只返回渲染实现，调用方拿到 webgl2 就继续走旧路径，不要留空画布。
 */
export function resolveGlassRollout(input: GlassRolloutInput): GlassVariant {
  if (input.forced === 'webgl2') return 'webgl2'
  if (!supportsWebGpu(input.supportsWebGpu)) return 'webgl2'
  if (input.forced === 'webgpu') return 'webgpu'
  if (!input.deviceId) return 'webgl2'
  return isGlassHoldout(input.deviceId, input.ratio) ? 'webgl2' : 'webgpu'
}

function supportsWebGpu(probe: boolean | undefined): boolean {
  return probe ?? hasWebGpu()
}
