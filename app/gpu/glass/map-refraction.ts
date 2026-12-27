/**
 * 地图玻璃折射的几何量与局部上传区（T-043 W1 R2）。
 *
 * 旧 WebGL2 路径每帧回读整张底图；这里把工作拆成两步：
 * 1. 只量玻璃目标的矩形，求并集并外扩（blur × 2 + strength × 1.5）；
 * 2. 用 2D canvas 把这块 bbox 以 0.5× 画出来，交给 WebGPU 拷贝成纹理。
 *
 * 纯几何函数不碰 WebGPU，测试可以直接喂假元素；采集器只在客户端实例化。
 */

import type { GlassRectGetter, GlassRectLike } from './surface'

export type { GlassRectGetter, GlassRectLike }

export interface GlassTargetSpec {
  element: HTMLElement
  radius: number
  strengthMul: number
  frost: number
  rim?: number
  bandEdges?: 'all' | 'top'
  band?: number
  radiusPx?: number
  /** 独立边缘光学权重（0..1，默认 0 沿用 frost 联动衰减）。 */
  refractRim?: number
  /** 可选自定义可见测框函数；提供时优先于 element.getBoundingClientRect()。 */
  getRect?: GlassRectGetter
}

export interface GlassViewport {
  left: number
  top: number
  width: number
  height: number
}

export interface GlassQuad {
  /** 稳定 target id，用于证明面板进入了引擎的实际 quad 列表。 */
  id?: string
  /** 归一化左下角 x。 */
  x: number
  /** 归一化左下角 y（WebGPU 顶点坐标，原点左下）。 */
  y: number
  w: number
  h: number
  /** 圆角占短边比例，radiusPx 缺失时的回退值。 */
  radius: number
  /** 真实圆角 CSS px，优先于 radius。 */
  radiusPx: number
  strengthMul: number
  frost: number
  rim: number
  bandEdges: 'all' | 'top'
  /** 边带高度 CSS px；0 表示走默认短边比例。 */
  band: number
  /** 独立边缘光学权重（0..1，0 表示沿用原有 frost 衰减曲线）。 */
  refractRim: number
}

export interface GlassBBox {
  left: number
  top: number
  width: number
  height: number
}

export interface GlassSoftCapture {
  canvas: HTMLCanvasElement
  width: number
  height: number
}

export interface GlassCapture {
  canvas: HTMLCanvasElement
  width: number
  height: number
  /** 全视口 1/6 中频缩略图：衔接局部 13-tap 散焦与 1/20 低频柔雾。 */
  midSoft: GlassSoftCapture
  /** 全视口 1/20 缩略图：与旧 WebGL2 的 uBlurScene 同源，避免 bbox 裁切后再缩造成相位差。 */
  soft: GlassSoftCapture
}

export interface GlassSceneSource {
  source: () => HTMLCanvasElement | HTMLImageElement | null
  targets: () => readonly GlassTargetSpec[]
}

export const GLASS_UPLOAD_SCALE = 0.5
/** 中频软纹理下采样因子：1/6 缩略图保留柔和底图结构梯度，衔接局部模糊与低频柔雾。 */
export const GLASS_MID_SOFT_DIVISOR = 6
/** 软纹理下采样因子：1/20 缩略图经双线性上采样，平均掉 20+ CSS px 的细节。 */
export const GLASS_SOFT_DIVISOR = 20

/** 中频软纹理尺寸：至少 8px，宽高独立取整，供双 GPU 引擎共用。 */
export function midSoftSizeFor(width: number, height: number): { width: number, height: number } {
  const wide = Math.max(1, Math.round(width))
  const tall = Math.max(1, Math.round(height))
  return {
    width: Math.max(8, Math.round(wide / GLASS_MID_SOFT_DIVISOR)),
    height: Math.max(8, Math.round(tall / GLASS_MID_SOFT_DIVISOR))
  }
}

/** 软纹理尺寸：缩略图至少 4px，宽高独立取整，供采集与测试共用。 */
export function softSizeFor(width: number, height: number): { width: number, height: number } {
  const wide = Math.max(1, Math.round(width))
  const tall = Math.max(1, Math.round(height))
  return {
    width: Math.max(4, Math.round(wide / GLASS_SOFT_DIVISOR)),
    height: Math.max(4, Math.round(tall / GLASS_SOFT_DIVISOR))
  }
}

const DEFAULT_LIGHT_SURFACE_RGB: readonly [number, number, number] = [1, 1, 1]
const DEFAULT_DARK_SURFACE_RGB: readonly [number, number, number] = [0.0902, 0.0902, 0.0902]

/** 计算两块屏幕矩形的可见交集；无交集、非法数值或非正宽高返回 null。 */
export function intersectGlassRect(
  a: GlassRectLike | null | undefined,
  b: GlassRectLike | null | undefined
): GlassRectLike | null {
  if (!a || !b) return null
  if (
    !Number.isFinite(a.left) || !Number.isFinite(a.top)
    || !Number.isFinite(a.width) || !Number.isFinite(a.height)
    || !Number.isFinite(b.left) || !Number.isFinite(b.top)
    || !Number.isFinite(b.width) || !Number.isFinite(b.height)
  ) {
    return null
  }
  if (!(a.width > 0) || !(a.height > 0) || !(b.width > 0) || !(b.height > 0)) return null
  const left = Math.max(a.left, b.left)
  const top = Math.max(a.top, b.top)
  const right = Math.min(a.left + a.width, b.left + b.width)
  const bottom = Math.min(a.top + a.height, b.top + b.height)
  const width = right - left
  const height = bottom - top
  if (!(width > 0) || !(height > 0)) return null
  return { left, top, width, height }
}

/**
 * 把 CSS 颜色（#rgb / #rrggbb / rgb(...)）解析为归一化 [r, g, b]；
 * 缺失或异常值回落浅 [1, 1, 1] / 暗 [0.0902, 0.0902, 0.0902]。
 */
export function resolveSurfaceRgb(
  cssValue: string | null | undefined,
  dark: boolean
): [number, number, number] {
  const fallback = dark ? DEFAULT_DARK_SURFACE_RGB : DEFAULT_LIGHT_SURFACE_RGB
  if (typeof cssValue !== 'string') return [fallback[0], fallback[1], fallback[2]]
  const trimmed = cssValue.trim()
  if (!trimmed) return [fallback[0], fallback[1], fallback[2]]

  const hex3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(trimmed)
  if (hex3) {
    return [
      Number.parseInt(hex3[1]! + hex3[1]!, 16) / 255,
      Number.parseInt(hex3[2]! + hex3[2]!, 16) / 255,
      Number.parseInt(hex3[3]! + hex3[3]!, 16) / 255
    ]
  }

  const hex6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:[0-9a-f]{2})?$/i.exec(trimmed)
  if (hex6) {
    return [
      Number.parseInt(hex6[1]!, 16) / 255,
      Number.parseInt(hex6[2]!, 16) / 255,
      Number.parseInt(hex6[3]!, 16) / 255
    ]
  }

  const rgbMatch = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*(?:,\s*|\s+)(\d+(?:\.\d+)?)\s*(?:,\s*|\s+)(\d+(?:\.\d+)?)(?:\s*(?:,|\/)\s*(?:\d*(?:\.\d+)?%?))?\s*\)$/i.exec(trimmed)
  if (rgbMatch) {
    const r = Number(rgbMatch[1])
    const g = Number(rgbMatch[2])
    const b = Number(rgbMatch[3])
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) && r <= 255 && g <= 255 && b <= 255) {
      return [r / 255, g / 255, b / 255]
    }
  }

  return [fallback[0], fallback[1], fallback[2]]
}

/** 从文档根节点读取当前主题与 --surface 色板 RGB；无 DOM 环境安全回落。 */
export function readDocumentSurfaceRgb(): { dark: boolean, rgb: [number, number, number] } {
  if (typeof document === 'undefined') {
    return { dark: false, rgb: [DEFAULT_LIGHT_SURFACE_RGB[0], DEFAULT_LIGHT_SURFACE_RGB[1], DEFAULT_LIGHT_SURFACE_RGB[2]] }
  }
  const root = document.documentElement
  const dark = root.classList.contains('dark')
  const raw = typeof globalThis.getComputedStyle === 'function'
    ? globalThis.getComputedStyle(root).getPropertyValue('--surface')
    : ''
  return { dark, rgb: resolveSurfaceRgb(raw, dark) }
}
export const GLASS_UPLOAD_INTERVAL_MS = 33
export const MAX_GLASS_QUADS = 8
/** 与地图页 useMapGlassRefraction 的 strength 同口径；只用于 bbox 外扩。 */
export const GLASS_REFRACT_STRENGTH = 36
const GLASS_BBOX_PAD_BLUR = 2
const GLASS_BBOX_PAD_STRENGTH = 1.5
const MIN_GLASS_SIZE_PX = 2

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

/**
 * 把目标元素量成归一化矩形。规则与旧 WebGL2 实现一致：
 * - 宽或高小于 2 CSS px 跳过（收起动画残影）；
 * - 完全在视口外跳过；
 * - y 翻转成左下原点。
 */
export function collectGlassQuads(
  targets: readonly (GlassTargetSpec & { id?: string })[],
  viewport: GlassViewport
): GlassQuad[] {
  if (!(viewport.width > 0) || !(viewport.height > 0)) return []
  const quads: GlassQuad[] = []
  for (const target of targets) {
    if (quads.length >= MAX_GLASS_QUADS) break
    const rect = target.getRect ? target.getRect() : target.element.getBoundingClientRect()
    if (!rect) continue
    if (!Number.isFinite(rect.width) || !Number.isFinite(rect.height)) continue
    if (rect.width < MIN_GLASS_SIZE_PX || rect.height < MIN_GLASS_SIZE_PX) continue
    const left = rect.left - viewport.left
    const top = rect.top - viewport.top
    if (left + rect.width <= 0 || top + rect.height <= 0) continue
    if (left >= viewport.width || top >= viewport.height) continue
    const shortSide = Math.min(rect.width, rect.height)
    const radiusPx = Number.isFinite(target.radiusPx) ? Math.max(0, target.radiusPx ?? 0) : 0
    quads.push({
      x: left / viewport.width,
      y: 1 - (top + rect.height) / viewport.height,
      w: rect.width / viewport.width,
      h: rect.height / viewport.height,
      radius: radiusPx > 0 ? clamp(radiusPx / shortSide, 0, 0.5) : clamp(target.radius, 0, 0.5),
      radiusPx,
      strengthMul: clamp(target.strengthMul, 0, 4),
      id: target.id,
      frost: clamp(target.frost, 0, 1),
      rim: clamp(target.rim ?? 1, 0, 2),
      bandEdges: target.bandEdges === 'top' ? 'top' : 'all',
      band: clamp(target.band ?? 0, 0, viewport.height),
      refractRim: clamp(target.refractRim ?? 0, 0, 1)
    })
  }
  return quads
}

/** bbox 外扩：模糊半径的两倍 + 折射强度的一点五倍（CSS px）。 */
export function glassBBoxPad(blur: number, strength = GLASS_REFRACT_STRENGTH): number {
  return Math.max(0, blur) * GLASS_BBOX_PAD_BLUR + Math.max(0, strength) * GLASS_BBOX_PAD_STRENGTH
}

/** 所有玻璃矩形的并集，按 pad 外扩并裁到视口。 */
export function computeGlassBBox(
  quads: readonly GlassQuad[],
  viewport: GlassViewport,
  padCss: number
): GlassBBox | null {
  if (!quads.length || !(viewport.width > 0) || !(viewport.height > 0)) return null
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const quad of quads) {
    const quadLeft = quad.x * viewport.width
    const quadTop = (1 - quad.y - quad.h) * viewport.height
    left = Math.min(left, quadLeft)
    top = Math.min(top, quadTop)
    right = Math.max(right, quadLeft + quad.w * viewport.width)
    bottom = Math.max(bottom, quadTop + quad.h * viewport.height)
  }
  const pad = Math.max(0, padCss)
  left = Math.max(0, left - pad)
  top = Math.max(0, top - pad)
  right = Math.min(viewport.width, right + pad)
  bottom = Math.min(viewport.height, bottom + pad)
  if (!(right > left) || !(bottom > top)) return null
  return { left, top, width: right - left, height: bottom - top }
}

/**
 * 把视口 bbox 映射到源 canvas 的像素坐标，再以 0.5× 画进离屏 canvas。
 * 源 canvas 的 CSS 尺寸与位图尺寸可能因 dpr 不同，必须按 getBoundingClientRect 换算。
 */
export class GlassSourceCapture {
  private readonly canvas: HTMLCanvasElement
  private readonly context: CanvasRenderingContext2D | null
  private readonly fullCanvas: HTMLCanvasElement
  private readonly fullContext: CanvasRenderingContext2D | null
  private readonly midSoftCanvas: HTMLCanvasElement
  private readonly midSoftContext: CanvasRenderingContext2D | null
  private readonly softCanvas: HTMLCanvasElement
  private readonly softContext: CanvasRenderingContext2D | null

  constructor() {
    this.canvas = document.createElement('canvas')
    this.context = this.canvas.getContext('2d', { alpha: false })
    this.fullCanvas = document.createElement('canvas')
    this.fullContext = this.fullCanvas.getContext('2d')
    this.midSoftCanvas = document.createElement('canvas')
    this.midSoftContext = this.midSoftCanvas.getContext('2d')
    this.softCanvas = document.createElement('canvas')
    this.softContext = this.softCanvas.getContext('2d')
  }

  capture(
    source: HTMLCanvasElement | HTMLImageElement,
    bbox: GlassBBox,
    viewport: GlassViewport,
    scale = GLASS_UPLOAD_SCALE
  ): GlassCapture | null {
    const context = this.context
    if (!context) return null
    const sourceRect = source.getBoundingClientRect()
    if (!(sourceRect.width > 0) || !(sourceRect.height > 0)) return null
    const sourceWidth = source instanceof HTMLCanvasElement ? source.width : source.naturalWidth
    const sourceHeight = source instanceof HTMLCanvasElement ? source.height : source.naturalHeight
    if (!(sourceWidth > 0) || !(sourceHeight > 0)) return null

    const originX = sourceRect.left - viewport.left
    const originY = sourceRect.top - viewport.top
    const sx = ((bbox.left - originX) / sourceRect.width) * sourceWidth
    const sy = ((bbox.top - originY) / sourceRect.height) * sourceHeight
    const sw = (bbox.width / sourceRect.width) * sourceWidth
    const sh = (bbox.height / sourceRect.height) * sourceHeight
    // 裁切边界对齐到整数源像素：bbox 的 CSS 坐标常带小数，直接交给 drawImage 会在
    // 0.5× 目标上留下亚像素偏移，和整帧缩略图（旧 WebGL2 路径）对不齐。
    const x0 = Math.round(clamp(sx, 0, sourceWidth))
    const y0 = Math.round(clamp(sy, 0, sourceHeight))
    const x1 = Math.round(clamp(sx + sw, 0, sourceWidth))
    const y1 = Math.round(clamp(sy + sh, 0, sourceHeight))
    if (!(x1 > x0) || !(y1 > y0)) return null

    // 纹理仍按完整 bbox 分配，越界区填黑（2D 画布 alpha:false）；只把裁剪后的源子矩形画到对应位置，
    // 否则 shader 按完整 bbox 采样时会把越界一侧整体拉伸。
    const width = Math.max(1, Math.round(bbox.width * scale))
    const height = Math.max(1, Math.round(bbox.height * scale))
    if (this.canvas.width !== width) this.canvas.width = width
    if (this.canvas.height !== height) this.canvas.height = height
    context.clearRect(0, 0, width, height)
    const dx = Math.max(0, Math.round((x0 - sx) * scale))
    const dy = Math.max(0, Math.round((y0 - sy) * scale))
    const dw = Math.max(1, Math.min(width - dx, Math.round((x1 - x0) * scale)))
    const dh = Math.max(1, Math.min(height - dy, Math.round((y1 - y0) * scale)))
    try {
      context.drawImage(source, x0, y0, x1 - x0, y1 - y0, dx, dy, dw, dh)
    } catch {
      // 跨域污染时 drawImage 会抛 DOMException；本帧不画，下一帧继续试。
      return null
    }
    // 软纹理走整帧缩略图，与旧 WebGL2 的 uBlurScene 完全同源：bbox 先裁再缩会把
    // 亚像素相位带进双线性上采样，面板上表现为整片色块偏移。
    const fullContext = this.fullContext
    const midSoftContext = this.midSoftContext
    const softContext = this.softContext
    if (!fullContext || !midSoftContext || !softContext) return null
    const fullWidth = Math.max(1, Math.round(sourceWidth * scale))
    const fullHeight = Math.max(1, Math.round(sourceHeight * scale))
    if (this.fullCanvas.width !== fullWidth) this.fullCanvas.width = fullWidth
    if (this.fullCanvas.height !== fullHeight) this.fullCanvas.height = fullHeight
    fullContext.clearRect(0, 0, fullWidth, fullHeight)
    fullContext.drawImage(source, 0, 0, fullWidth, fullHeight)

    const midSoft = midSoftSizeFor(fullWidth, fullHeight)
    const midWidth = midSoft.width
    const midHeight = midSoft.height
    if (this.midSoftCanvas.width !== midWidth) this.midSoftCanvas.width = midWidth
    if (this.midSoftCanvas.height !== midHeight) this.midSoftCanvas.height = midHeight
    midSoftContext.clearRect(0, 0, midWidth, midHeight)
    midSoftContext.drawImage(this.fullCanvas, 0, 0, midWidth, midHeight)

    const soft = softSizeFor(fullWidth, fullHeight)
    const softWidth = soft.width
    const softHeight = soft.height
    if (this.softCanvas.width !== softWidth) this.softCanvas.width = softWidth
    if (this.softCanvas.height !== softHeight) this.softCanvas.height = softHeight
    softContext.clearRect(0, 0, softWidth, softHeight)
    softContext.drawImage(this.fullCanvas, 0, 0, softWidth, softHeight)

    return {
      canvas: this.canvas,
      width,
      height,
      midSoft: { canvas: this.midSoftCanvas, width: midWidth, height: midHeight },
      soft: { canvas: this.softCanvas, width: softWidth, height: softHeight }
    }
  }
}
