/**
 * 旧 WebGL2 玻璃管线被实例化的证据（T-047 W5 / N4 的 old_glass_instantiated）。
 * 只在旧 composable start() 成功后调用；同一页面会话只发一次，不参与渲染决策。
 *
 * 事件有两类来源：holdout / unsupported 直接走旧管线，或意图 WebGPU 但初始化失败 / device-lost
 * 后回落；两类都发，所以必须带「意图」：E6 分子只统计 intended_variant=webgpu 的设备。
 */
import { resolveGlassDeviceId, type GlassVariant } from './rollout'
import {
  createGlassTelemetry,
  reportGlassOldInstantiated,
  type GlassLegacyReason,
  type GlassTelemetry
} from './rollout-telemetry'

export interface LegacyInstantiatedNotifier {
  /**
   * 传了就用调用方的 deviceId：它与 exposure 事件同源，灰度才能把两条事件 join 到同一台设备。
   * 不传时回退到独立解析（storage 可用时两者一致）。
   */
  (deviceId?: string): void
}

interface GlassIntent {
  variant: GlassVariant
  reason?: GlassLegacyReason
}

/** 裁决意图：地图页拿到灰度结果后调用一次，供 notifier 读取。SSR 默认 webgl2。 */
let intent: GlassIntent = { variant: 'webgl2' }

export function setGlassIntendedVariant(variant: GlassVariant, reason?: GlassLegacyReason): void {
  intent = reason ? { variant, reason } : { variant }
}

function resolveIntentReason(current: GlassIntent): GlassLegacyReason {
  if (current.reason) return current.reason
  // 意图是 WebGPU 却仍实例化了旧管线 = 初始化失败（level/create/mount 三条失败路径）。
  return current.variant === 'webgpu' ? 'init-failed' : 'holdout'
}

/** 可注入 telemetry 的通知器：内部只放行第一次，避免每次 start() 重复上报。 */
export function createLegacyInstantiatedNotifier(
  telemetry: GlassTelemetry = createGlassTelemetry(),
  resolveDeviceId: () => string = resolveGlassDeviceId
): LegacyInstantiatedNotifier {
  let reported = false
  return (deviceId?: string) => {
    if (reported) return
    reported = true
    reportGlassOldInstantiated(telemetry, {
      deviceId: deviceId || resolveDeviceId(),
      intendedVariant: intent.variant,
      reason: resolveIntentReason(intent)
    })
  }
}

/** 默认单例：旧管线 start() 成功后调用一次即可。 */
export const notifyLegacyGlassInstantiated = createLegacyInstantiatedNotifier()
