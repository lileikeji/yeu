/**
 * 旧 WebGL2 玻璃管线被实例化的证据（T-047 W5 / N4 的 old_glass_instantiated）。
 * 只在旧 composable start() 成功后调用；同一页面会话只发一次，不参与渲染决策。
 */
import { resolveGlassDeviceId } from './rollout'
import { createGlassTelemetry, reportGlassOldInstantiated, type GlassTelemetry } from './rollout-telemetry'

export interface LegacyInstantiatedNotifier {
  (): void
}

/** 可注入 telemetry 的通知器：内部只放行第一次，避免每次 start() 重复上报。 */
export function createLegacyInstantiatedNotifier(
  telemetry: GlassTelemetry = createGlassTelemetry(),
  resolveDeviceId: () => string = resolveGlassDeviceId
): LegacyInstantiatedNotifier {
  let reported = false
  return () => {
    if (reported) return
    reported = true
    reportGlassOldInstantiated(telemetry, { deviceId: resolveDeviceId() })
  }
}

/** 默认单例：旧管线 start() 成功后调用一次即可。 */
export const notifyLegacyGlassInstantiated = createLegacyInstantiatedNotifier()
