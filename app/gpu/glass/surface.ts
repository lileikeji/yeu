/**
 * 液态玻璃统一接口（P-017 glass.md §3.2）。块 1 只冻结签名，
 * WebGPU 与 CSS 两个实现都在块 6；上层组件只认这里。
 */
export const GLASS_LEVELS = ['webgpu', 'css', 'flat'] as const

export type GlassLevel = (typeof GLASS_LEVELS)[number]

/** 底图来源：WebGPU 实现接纹理，CSS 实现只关心 canvas。 */
export type GlassSource = HTMLCanvasElement | ImageBitmap | null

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
  setSource: (source: GlassSource) => void
  setParams: (params: Partial<GlassParams>) => void
  /** 过渡期停掉底图采样；320ms 结束后解冻（motion.md M12）。 */
  setFrozen: (paused: boolean) => void
  resize: (width: number, height: number, dpr: number) => void
  destroy: () => void
}
