/**
 * 玻璃灰度（T-047 W5）：把 runtimeConfig 档位、dev 查询覆盖与设备分桶收在一处。
 * 地图页只消费 variant 与 report* 三个上报口；SSR 无 window、无 deviceId，一律 webgl2。
 */
import {
  resolveGlassDeviceId,
  resolveGlassHoldoutRatioFromConfig,
  resolveGlassRollout,
  type GlassVariant
} from '../gpu/glass/rollout'
import {
  createGlassTelemetry,
  reportGlassFallback,
  reportGlassPageerror,
  reportGlassRolloutExposed
} from '../gpu/glass/rollout-telemetry'
import { hasWebGpu } from '../gpu/device'

/** 每页面上下文最多 3 条 pageerror（模块级，跨路由存活）：按 message 去重，避免同错烧光配额。 */
export const GLASS_PAGEERROR_SESSION_LIMIT = 3

const reportedPageerrors = new Set<string>()

export interface GlassRolloutHandle {
  variant: GlassVariant
  deviceId: string
  ratio: number
  supportsWebGpu: boolean
  reportExposed: (attempted?: boolean) => void
  reportFallback: (reason: string) => void
  reportPageerror: (message: string) => void
}

const telemetry = createGlassTelemetry()

export function useGlassRollout(): GlassRolloutHandle {
  const runtime = useRuntimeConfig()
  const route = useRoute()
  const ratio = resolveGlassHoldoutRatioFromConfig(
    runtime.public.glassHoldoutRatio,
    route.query.glassHoldout,
    import.meta.dev
  )
  const deviceId = import.meta.client ? resolveGlassDeviceId() : ''
  const supportsWebGpu = import.meta.client && hasWebGpu()
  const variant = resolveGlassRollout({ deviceId, ratio })

  // 没有 deviceId 就没有分母：三条事件都不发，也不参与任何判优。
  function canReport(): boolean {
    return import.meta.client && deviceId !== ''
  }

  function reportExposed(attempted = false): void {
    if (!canReport()) return
    reportGlassRolloutExposed(telemetry, { deviceId, path: route.path, variant, ratio, attempted })
  }

  function reportFallback(reason: string): void {
    if (!canReport()) return
    reportGlassFallback(telemetry, { deviceId, path: route.path, reason })
  }

  function reportPageerror(message: string): void {
    if (!canReport() || reportedPageerrors.has(message)) return
    if (reportedPageerrors.size >= GLASS_PAGEERROR_SESSION_LIMIT) return
    reportedPageerrors.add(message)
    reportGlassPageerror(telemetry, { deviceId, path: route.path, variant, message })
  }

  return { variant, deviceId, ratio, supportsWebGpu, reportExposed, reportFallback, reportPageerror }
}
