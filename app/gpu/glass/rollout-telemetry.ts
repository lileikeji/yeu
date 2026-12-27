/**
 * 玻璃灰度埋点（T-047 W5）。复用站点既有访问事件通道 /api/public/track
 * （shared/schemas/server.ts 的 visitorTrackSchema），不新建第二套上报栈。
 * 只上报 device id 的 FNV-1a 哈希，原始 id 不出端。
 */
import { plainFetch } from '../../utils/plain-fetch'
import { glassRolloutBucket, hashGlassDeviceId, type GlassVariant } from './rollout'

export type GlassTelemetryAction = 'glass_rollout_exposed' | 'glass_fallback' | 'glass_pageerror' | 'old_glass_instantiated'

/** 旧管线被实例化时的意图：E6 分母只认 intended_variant=webgpu。 */
export type GlassLegacyReason = 'holdout' | 'unsupported' | 'device-lost' | 'init-failed' | 'forced'

export interface GlassTelemetryEvent {
  action: GlassTelemetryAction
  path?: string
  meta: Record<string, string | number | boolean>
}

export interface GlassTelemetry {
  report: (event: GlassTelemetryEvent) => void
}

export type GlassTelemetryTransport = (event: GlassTelemetryEvent) => void | Promise<void>

export interface GlassReportInput {
  deviceId: string
  path?: string
}

/** 默认传输：与 visitor-track 插件同一条通道、同一份 schema。 */
const visitorTrackTransport: GlassTelemetryTransport = (event) => {
  if (typeof window === 'undefined') return
  return plainFetch<unknown>('/api/public/track', { method: 'POST', body: event }).then(() => undefined)
}

function isRateLimited(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const value = error as { status?: number, statusCode?: number, response?: { status?: number } }
  return value.status === 429 || value.statusCode === 429 || value.response?.status === 429
}

/** 埋点失败一律静默，不能影响玻璃渲染路径；429 后本会话不再重试。 */
export function createGlassTelemetry(transport: GlassTelemetryTransport = visitorTrackTransport): GlassTelemetry {
  let suppressed = false
  return {
    report(event) {
      if (suppressed) return
      try {
        void Promise.resolve(transport(event)).catch((error) => {
          if (isRateLimited(error)) suppressed = true
        })
      } catch (error) {
        // 埋点异常不冒泡；429 只记一次，后续静默。
        if (isRateLimited(error)) suppressed = true
      }
    }
  }
}

export function reportGlassRolloutExposed(
  telemetry: GlassTelemetry,
  input: GlassReportInput & { variant: GlassVariant, ratio: number, attempted?: boolean }
): void {
  telemetry.report({
    action: 'glass_rollout_exposed',
    path: resolveReportPath(input.path),
    meta: {
      device_id_hash: hashDevice(input.deviceId),
      glass_variant: input.variant,
      bucket: glassRolloutBucket(input.deviceId),
      holdout_ratio: input.ratio,
      // 分母只认真正尝试过 WebGPU 的设备：桌面 / 关玻璃 / 从未挂载的设备不进分母。
      attempted: input.attempted === true
    }
  })
}

export function reportGlassFallback(
  telemetry: GlassTelemetry,
  input: GlassReportInput & { reason: string }
): void {
  telemetry.report({
    action: 'glass_fallback',
    path: resolveReportPath(input.path),
    meta: {
      device_id_hash: hashDevice(input.deviceId),
      glass_variant: 'webgl2',
      reason: input.reason
    }
  })
}

export function reportGlassPageerror(
  telemetry: GlassTelemetry,
  input: GlassReportInput & { variant: GlassVariant, message: string }
): void {
  telemetry.report({
    action: 'glass_pageerror',
    path: resolveReportPath(input.path),
    meta: {
      device_id_hash: hashDevice(input.deviceId),
      glass_variant: input.variant,
      message: input.message.slice(0, 200)
    }
  })
}

/** 旧实现被实例化：E6 回落率的分子。只在旧管线 start() / getContext('webgl2') 成功后调用。 */
export function reportGlassOldInstantiated(
  telemetry: GlassTelemetry,
  input: GlassReportInput & { intendedVariant: GlassVariant, reason: GlassLegacyReason }
): void {
  telemetry.report({
    action: 'old_glass_instantiated',
    path: resolveReportPath(input.path),
    meta: {
      device_id_hash: hashDevice(input.deviceId),
      glass_variant: 'webgl2',
      intended_variant: input.intendedVariant,
      reason: input.reason
    }
  })
}

function hashDevice(deviceId: string): string {
  return hashGlassDeviceId(deviceId).toString(16)
}

function resolveReportPath(path: string | undefined): string | undefined {
  if (path) return path
  if (typeof window === 'undefined') return undefined
  return window.location.pathname
}
