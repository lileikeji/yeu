/**
 * CSS 兜底实现（P-017 glass.md §3.2 第 3 条）：只在 WebGPU 探测失败时挂上，
 * 用 backdrop-filter + 渐变高光模拟四层材质，不作为验收基准。
 *
 * 填充/rim/颗粒的 DOM 层由 GlassShell 统一渲染，这里只负责背景模糊与参数镜像。
 */
import type { GlassParams, GlassSource, GlassSurface } from './surface'

/** 强玻璃默认参数，与 glass.md §1.1 的浅色档一致；暗色由 CSS token 覆盖。 */
export const GLASS_DOCK_PARAMS: Readonly<GlassParams> = {
  fillTop: 74,
  fillBottom: 54,
  blur: 18,
  rim: 78,
  grain: 3,
  refractStrength: 0.14,
  refractWidth: 0.18
}

export const GLASS_DOCK_PARAMS_DARK: Readonly<GlassParams> = {
  fillTop: 34,
  fillBottom: 22,
  blur: 22,
  rim: 26,
  grain: 4,
  refractStrength: 0.18,
  refractWidth: 0.18
}

export class CssGlassSurface implements GlassSurface {
  private host: HTMLElement | null = null
  private params: GlassParams = { ...GLASS_DOCK_PARAMS }

  mount(canvas: HTMLCanvasElement): void {
    this.host = canvas.parentElement
    this.apply()
  }

  setSource(_source: GlassSource): void {
    // CSS 实现的背景是真实 DOM，不需要底图纹理。
  }

  setParams(params: Partial<GlassParams>): void {
    this.params = { ...this.params, ...params }
    this.apply()
  }

  setFrozen(_paused: boolean): void {
    // CSS 模糊由合成器处理，没有可冻结的采样循环。
  }

  resize(_width: number, _height: number, _dpr: number): void {
    // backdrop-filter 跟随元素尺寸，无需手动重建。
  }

  destroy(): void {
    if (this.host) {
      this.host.style.removeProperty('backdrop-filter')
      this.host.style.removeProperty('--glass-runtime-blur')
    }
    this.host = null
  }

  private apply(): void {
    if (!this.host) return
    // 不覆盖 GlassShell 的 token 值，只镜像运行期参数，便于测试与调试读取。
    this.host.style.setProperty('--glass-runtime-blur', `${this.params.blur}px`)
    const dark = this.params.fillTop <= 50
    const saturation = dark ? 150 : 180
    const brightness = dark ? 0.92 : 1.06
    this.host.style.backdropFilter = `blur(${this.params.blur}px) saturate(${saturation}%) brightness(${brightness})`
  }
}
