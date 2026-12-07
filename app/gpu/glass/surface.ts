/**
 * 液态玻璃统一接口（P-017 glass.md §3.2）。档位为 CSS 兜底、flat 与 WebGPU 三档；
 * WebGPU 只在 dev 的 ?glass=new 下启用，探测失败一律回落 CSS。
 * 上层组件只认这里。
 */
import { getSharedDevice, hasWebGpu } from '../device'

export const GLASS_LEVELS = ['css', 'flat', 'webgpu'] as const

export type GlassLevel = (typeof GLASS_LEVELS)[number]

/**
 * 同步选择档位：只有显式请求 webgpu 且环境有入口时才返回 webgpu，
 * 其余情况（含缺少 WebGPU 入口）回落 css。
 */
export function selectGlassLevel(preferred: GlassLevel = 'webgpu'): GlassLevel {
  if (preferred !== 'webgpu') return preferred
  return hasWebGpu() ? 'webgpu' : 'css'
}

/**
 * 异步选择档位：入口存在但 adapter/device 申请失败时同样回落 css。
 * 调用方拿到 css 就继续走旧路径或 CSS 兜底，不要留空画布。
 */
export async function resolveGlassLevel(preferred: GlassLevel = 'webgpu'): Promise<GlassLevel> {
  const level = selectGlassLevel(preferred)
  if (level !== 'webgpu') return level
  const device = await getSharedDevice()
  return device ? 'webgpu' : 'css'
}

export interface GlassRectLike {
  left: number
  top: number
  width: number
  height: number
}

export type GlassRectGetter = () => GlassRectLike | null

export interface GlassTargetOpticalOptions {
  /** 独立边缘光学权重（0..1，默认 0 保持原曲线；>0 时解耦 frost 与边缘折射/菲涅耳高光）。 */
  refractRim?: number
  /** 可选自定义可见测框函数；未提供时回退 element.getBoundingClientRect()。 */
  getRect?: GlassRectGetter
}

export interface GlassParams {
  /** 渐变填充百分比（上→下），对应 --glass-fill-top / --glass-fill-bottom。 */
  fillTop: number
  fillBottom: number
  /** 兜底档与 CSS 实现的模糊半径，px。 */
  blur: number
  /** 顶部内高光百分比。 */
  rim: number
  /** 颗粒噪点百分比。 */
  grain: number
  /** 折射 UV 强度 0–1。 */
  refractStrength: number
  /** 折射边宽 0–1。 */
  refractWidth: number
}

export interface GlassSurface {
  mount: (canvas: HTMLCanvasElement) => void
  setParams: (params: Partial<GlassParams>) => void
  /** 过渡期停掉底图采样；320ms 结束后解冻（motion.md M12）。 */
  setFrozen: (paused: boolean) => void
  resize: (width: number, height: number, dpr: number) => void
  destroy: () => void
}
