/**
 * 玻璃引擎意图（T-049 A3）：纯决策，页面状态由调用方注入。
 * dev ?glass 优先；否则按 T-047 灰度裁决。WebGPU 是否真的请求还要能力与 deviceId。
 */
import type { GlassLegacyReason } from './rollout-telemetry'
import type { GlassVariant } from './rollout'

export type GlassDevOverride = 'new' | 'old' | 'css' | null

/** URL 里的 ?glass 可重复且任意，这里同步归一成白名单值，挂载期不依赖异步探针。 */
export function normalizeGlassDevOverride(value: unknown): GlassDevOverride {
  const first = Array.isArray(value) ? value[0] : value
  return first === 'new' || first === 'old' || first === 'css' ? first : null
}

export interface GlassIntentInput {
  devGlass: GlassDevOverride
  rolloutVariant: GlassVariant
  supportsWebGpu: boolean
}

export interface GlassIntent {
  variant: GlassVariant
  reason?: GlassLegacyReason
}

export function resolveGlassIntent(input: GlassIntentInput): GlassIntent {
  if (input.devGlass === 'old') return { variant: 'webgl2', reason: 'forced' }
  if (input.devGlass === 'new') return { variant: 'webgpu' }
  if (input.devGlass === 'css') return { variant: 'webgl2', reason: 'forced' }
  if (input.rolloutVariant === 'webgl2') {
    return { variant: 'webgl2', reason: input.supportsWebGpu ? 'holdout' : 'unsupported' }
  }
  return { variant: 'webgpu' }
}

export interface WebGpuGlassRequestInput {
  devGlass: GlassDevOverride
  hasGpu: boolean
  rolloutVariant: GlassVariant
  deviceId: string
}

/** 产品路径自动择优：有 WebGPU 入口且灰度放行才请求；adapter/device 失败在挂载阶段回落 WebGL2。 */
export function shouldRequestWebGpuGlass(input: WebGpuGlassRequestInput): boolean {
  if (input.devGlass === 'new') return true
  if (input.devGlass === 'old' || input.devGlass === 'css') return false
  if (!input.hasGpu) return false
  return input.rolloutVariant === 'webgpu' && Boolean(input.deviceId)
}
