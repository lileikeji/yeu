/**
 * 覆盖物生产开关（T-044 R3）：决定 WebGPU 覆盖物是否接管，以及失败后的重试上限。
 * provider 图层始终保留为 fallback，本模块只做纯决策，不碰 DOM / GPU。
 */
export type OverlayEngine = 'provider' | 'webgpu'

/** T-047 灰度总闸；翻成 true 时生产默认启用，dev 始终默认启用。 */
export const OVERLAY_WEBGPU_GRAY = false

/** 与玻璃同口径：device.lost / 初始化失败后最多重建 3 次。 */
export const OVERLAY_MAX_RETRIES = 3

export type OverlayAvailabilityReason = 'forced-old' | 'forced-new' | 'dev-default' | 'gray' | 'production-off' | 'no-webgpu'

export interface OverlayAvailabilityInput {
  dev: boolean
  search?: string
  hasGpu: boolean
  grayEnabled?: boolean
}

export interface OverlayAvailability {
  enabled: boolean
  engine: OverlayEngine
  reason: OverlayAvailabilityReason
  retryLimit: number
}

/** ?overlay=old / provider 强制旧路径；?overlay=new / webgpu 仅用于显式验证。 */
export function readOverlayParam(search: string | undefined): 'old' | 'new' | null {
  const value = new URLSearchParams(search ?? '').get('overlay')
  if (value === 'old' || value === 'provider') return 'old'
  if (value === 'new' || value === 'webgpu') return 'new'
  return null
}

/**
 * 优先级：显式 old > 无 WebGPU > 显式 new > dev/灰度开关。
 * 生产默认 off，避免未验收的渲染路径直接接管线上地图。
 */
export function resolveOverlayAvailability(input: OverlayAvailabilityInput): OverlayAvailability {
  const requested = readOverlayParam(input.search)
  if (requested === 'old') {
    return { enabled: false, engine: 'provider', reason: 'forced-old', retryLimit: 0 }
  }
  if (!input.hasGpu) {
    return { enabled: false, engine: 'provider', reason: 'no-webgpu', retryLimit: 0 }
  }
  if (requested === 'new') {
    return { enabled: true, engine: 'webgpu', reason: 'forced-new', retryLimit: OVERLAY_MAX_RETRIES }
  }
  const enabled = input.dev || Boolean(input.grayEnabled ?? OVERLAY_WEBGPU_GRAY)
  if (enabled) {
    return {
      enabled: true,
      engine: 'webgpu',
      reason: input.dev ? 'dev-default' : 'gray',
      retryLimit: OVERLAY_MAX_RETRIES
    }
  }
  return { enabled: false, engine: 'provider', reason: 'production-off', retryLimit: 0 }
}

/** 迟到的初始化/丢失回调不得覆盖新一代挂载结果。 */
export function isStaleOverlayAttempt(generation: number | undefined, current: number): boolean {
  return generation !== undefined && generation !== current
}

/** 回落提示：lost 是运行中断，init 是首次不可用，两者文案需可区分。 */
export function overlayFallbackNotice(reason: string): string {
  return reason === 'lost' ? '覆盖物渲染中断，已切回标准图层' : '覆盖物暂时不可用，已切回标准图层'
}

/** 只有 WebGPU 已 ready 时才隐藏 provider 业务图层，避免双绘或空图。 */
export function shouldHideProviderLayers(engine: OverlayEngine, ready: boolean): boolean {
  return engine === 'webgpu' && ready
}

export interface OverlayRetryDecision {
  retry: boolean
  retries: number
  delayMs: number
}

/** 失败先回落 provider，再按 250ms × 次数退避重建；到上限后停手。 */
export function nextOverlayRetry(
  retries: number,
  maxRetries: number = OVERLAY_MAX_RETRIES
): OverlayRetryDecision {
  if (retries >= maxRetries) return { retry: false, retries, delayMs: 0 }
  const next = retries + 1
  return { retry: true, retries: next, delayMs: 250 * next }
}
