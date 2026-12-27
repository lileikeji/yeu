/**
 * WebGPU 玻璃引擎（T-043 W1 R1/R2）。
 *
 * R1 打通「共享 device → 全屏 quad → 采样源纹理 → 画到 canvas」；
 * R2 把源上传收窄到玻璃目标并集的 bbox（0.5×、33ms 节流），
 * 片元里先把 bbox UV 还原成全屏 UV，再算折射位移与圆角。
 */
import type { GlassParams, GlassSurface } from './surface'
import { GLASS_DOCK_PARAMS } from './css'
import { getSharedDevice } from '../device'
import {
  GLASS_REFRACT_STRENGTH,
  GLASS_UPLOAD_INTERVAL_MS,
  MAX_GLASS_QUADS,
  GlassSourceCapture,
  collectGlassQuads,
  computeGlassBBox,
  glassBBoxPad,
  readDocumentSurfaceRgb,
  type GlassBBox,
  type GlassCapture,
  type GlassQuad,
  type GlassSceneSource
} from './map-refraction'

// TS 6 DOM lib 不导出 GPUBufferUsage / GPUTextureUsage 常量对象，按 WebGPU 规范位值写。
const BUFFER_USAGE_UNIFORM = 0x40 | 0x8 // UNIFORM | COPY_DST
const BUFFER_USAGE_STORAGE = 0x80 | 0x8 // STORAGE | COPY_DST
// copyExternalImageToTexture 走内部 render pass，目标纹理必须同时带 RENDER_ATTACHMENT。
const TEXTURE_USAGE_SAMPLED = 0x4 | 0x2 | 0x10 // TEXTURE_BINDING | COPY_DST | RENDER_ATTACHMENT
export const UNIFORM_SIZE = 80
const TARGET_STRIDE = 12 * 4
// bbox 尺寸每帧会因面板动画小幅变化：按 64px 桶分配纹理，避免逐帧销毁重建。
const TEXTURE_BUCKET = 64
const TARGET_BUFFER_SIZE = TARGET_STRIDE * MAX_GLASS_QUADS

/** 按着色器 TargetData 布局打包目标 uniform（edges.w 为 refractRim）。 */
export function packTargetUniformData(quads: readonly GlassQuad[]): Float32Array<ArrayBuffer> {
  const data = new Float32Array(MAX_GLASS_QUADS * 12)
  for (let i = 0; i < quads.length && i < MAX_GLASS_QUADS; i += 1) {
    const quad = quads[i]
    if (!quad) continue
    const base = i * 12
    data[base] = quad.x
    data[base + 1] = quad.y
    data[base + 2] = quad.w
    data[base + 3] = quad.h
    data[base + 4] = quad.radius
    data[base + 5] = quad.strengthMul
    data[base + 6] = quad.frost
    data[base + 7] = quad.rim
    data[base + 8] = quad.radiusPx
    data[base + 9] = quad.band
    data[base + 10] = quad.bandEdges === 'top' ? 1 : 0
    data[base + 11] = quad.refractRim
  }
  return data
}

const GLASS_WGSL = `
struct Globals {
  full: vec4f,
  bbox: vec4f,
  env: vec4f,
  tex: vec4f,
  surface: vec4f,
};

struct TargetData {
  rect: vec4f,
  shape: vec4f,
  edges: vec4f,
};

@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> globals: Globals;
@group(0) @binding(3) var<storage, read> targets: array<TargetData>;
@group(0) @binding(4) var softTexture: texture_2d<f32>;
@group(0) @binding(5) var midSoftTexture: texture_2d<f32>;

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) rect: vec4f,
  @location(1) shape: vec4f,
  @location(2) edges: vec4f,
};

@vertex
fn vs_main(@builtin(vertex_index) vertexIndex: u32, @builtin(instance_index) instanceIndex: u32) -> VertexOut {
  var corners = array<vec2f, 4>(
    vec2f(0.0, 0.0),
    vec2f(1.0, 0.0),
    vec2f(0.0, 1.0),
    vec2f(1.0, 1.0)
  );
  let item = targets[instanceIndex];
  let corner = corners[vertexIndex];
  let pad = vec2f(2.0) / globals.full.xy;
  let lo = item.rect.xy - pad;
  let hi = item.rect.xy + item.rect.zw + pad;
  let pos = mix(lo, hi, corner);
  var out: VertexOut;
  out.position = vec4f(pos * 2.0 - 1.0, 0.0, 1.0);
  out.rect = item.rect;
  out.shape = item.shape;
  out.edges = item.edges;
  return out;
}

fn sdRoundRect(p: vec2f, b: vec2f, r: f32) -> f32 {
  let q = abs(p) - b + vec2f(r);
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2f(0.0))) - r;
}

fn sdRoundRectNormal(p: vec2f, b: vec2f, r: f32) -> vec2f {
  let q = abs(p) - b + vec2f(r);
  let s = vec2f(select(1.0, -1.0, p.x < 0.0), select(1.0, -1.0, p.y < 0.0));
  let corner = max(q, vec2f(0.0));
  let cornerLen = length(corner);
  let edgeGrad = select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), q.x > q.y);
  let grad = select(edgeGrad, corner / max(cornerLen, 0.0001), cornerLen > 0.0001);
  return normalize(s * grad);
}

fn luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}

fn sampleSrc(uvFull: vec2f) -> vec3f {
  // 与 uvFull = uvBbox * bbox.zw + bbox.xy 互为逆变换：顶点铺满全屏，片元只从 bbox 局部纹理反解。
  let t = (uvFull - globals.bbox.xy) / max(globals.bbox.zw, vec2f(0.00001));
  let halfTexel = vec2f(0.5) / max(globals.tex.xy, vec2f(1.0));
  // 纹理按桶分配、比本次 bbox 大：只采样左上角 capture 区域，避免被拉伸。
  let texScale = globals.tex.zw;
  let uvTex = clamp(vec2f(t.x, 1.0 - t.y) * texScale, halfTexel, max(texScale - halfTexel, halfTexel));
  return textureSample(sourceTexture, sourceSampler, uvTex).rgb;
}

fn sampleMidSoft(uvFull: vec2f) -> vec3f {
  return textureSample(midSoftTexture, sourceSampler, clamp(vec2f(uvFull.x, 1.0 - uvFull.y), vec2f(0.0), vec2f(1.0))).rgb;
}

fn sampleSoft(uvFull: vec2f) -> vec3f {
  // 软纹理覆盖整帧视口（与旧 WebGL2 的 uBlurScene 同源），直接按左下原点翻 y 采样；
  // 不走 bbox：先裁后缩会把亚像素相位带进双线性上采样，面板上表现为整片色块偏移。
  return textureSample(softTexture, sourceSampler, clamp(vec2f(uvFull.x, 1.0 - uvFull.y), vec2f(0.0), vec2f(1.0))).rgb;
}

// 13-tap 双环黄金角采样核（1 中心 + 4 内环 + 8 外环），替代高开销网格卷积。
fn blur13(uv: vec2f, radiusPx: f32) -> vec3f {
  let scale = radiusPx / globals.full.xy;
  var taps = array<vec3f, 13>(
    vec3f(0.0, 0.0, 0.148),
    vec3f(-0.3392, 0.3107, 0.095),
    vec3f(0.0402, -0.4582, 0.095),
    vec3f(0.2799, 0.3651, 0.095),
    vec3f(-0.4530, -0.0801, 0.095),
    vec3f(0.8438, -0.5367, 0.059),
    vec3f(-0.2596, 0.9657, 0.059),
    vec3f(-0.4609, -0.8874, 0.059),
    vec3f(0.9393, 0.3430, 0.059),
    vec3f(-0.9243, 0.3816, 0.059),
    vec3f(0.4238, -0.9057, 0.059),
    vec3f(0.2993, 0.9542, 0.059),
    vec3f(-0.8652, -0.5014, 0.059)
  );
  var c = vec3f(0.0);
  for (var i: u32 = 0u; i < 13u; i = i + 1u) {
    let tap = taps[i];
    c = c + sampleSrc(uv + tap.xy * scale) * tap.z;
  }
  return c;
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4f {
  let fullPx = globals.full.xy;
  let uv = vec2f(in.position.x / fullPx.x, 1.0 - in.position.y / fullPx.y);
  let center = in.rect.xy + in.rect.zw * 0.5;
  let halfSize = in.rect.zw * 0.5;
  let px = (uv - center) * fullPx;
  let bpx = max(halfSize * fullPx, vec2f(0.001));

  let radiusRatio = clamp(in.shape.x, 0.0, 0.5);
  let radiusPx = select(
    min(bpx.x, bpx.y) * radiusRatio * 2.0,
    max(in.edges.x, 0.0) * globals.full.z,
    in.edges.x > 0.5
  );
  let rpx = min(radiusPx, min(bpx.x, bpx.y));
  let d = sdRoundRect(px, bpx, rpx);
  let inside = 1.0 - smoothstep(-0.9, 0.9, d);

  var bandPx = min(bpx.x, bpx.y) * 0.55;
  if (in.edges.y > 0.5) {
    bandPx = in.edges.y * globals.full.z;
  }
  let bandWidth = max(bandPx, 0.001);
  var band = clamp(1.0 - smoothstep(0.0, bandWidth, -d), 0.0, 1.0);
  if (in.edges.z > 0.5) {
    let topGap = bpx.y - px.y;
    band = clamp(1.0 - smoothstep(0.0, bandWidth, topGap), 0.0, 1.0);
  }

  let dir = normalize(px / max(bpx, vec2f(0.001)) + vec2f(0.000001));
  let k = band * band;
  let frost = clamp(in.shape.z, 0.0, 1.0);
  let refractRim = clamp(in.edges.w, 0.0, 1.0);
  let rimActive = smoothstep(0.0, 0.01, refractRim);
  let edgeOptics = max(1.0 - frost, refractRim);
  let strength = globals.env.z * in.shape.y;
  let off = -dir * k * strength / fullPx;

  let baseLens = mix(1.0, 0.85, 1.0 - band);
  let panelLens = mix(1.0, 0.92, band * refractRim);
  let legacyLens = mix(baseLens, 1.0, smoothstep(0.6, 0.85, frost));
  let lens = mix(legacyLens, mix(baseLens, panelLens, smoothstep(0.55, 0.85, frost)), rimActive);
  let uvLens = center + (uv - center) * lens;

  var sharp = vec3f(0.0);
  sharp.x = sampleSrc(uvLens + off * 1.020).x;
  sharp.y = sampleSrc(uvLens + off * 1.000).y;
  sharp.z = sampleSrc(uvLens + off * 0.982).z;

  let blurRadius = mix(1.0, 12.0, frost * frost) * globals.full.z;
  let localBlur = blur13(uvLens, blurRadius);
  let midCol = sampleMidSoft(uvLens);
  let softCol = sampleSoft(uvLens);
  let blurred = mix(mix(localBlur, midCol, smoothstep(0.25, 0.65, frost)), softCol, smoothstep(0.68, 0.96, frost));

  let edgeRefractSrc = mix(sharp, sampleMidSoft(uvLens + off), smoothstep(0.55, 0.85, frost) * 0.55);
  let legacySharpWeight = 0.5 * smoothstep(0.0, 0.55, band) * (1.0 - frost);
  let rimSharpWeight = 0.5 * smoothstep(0.0, 0.55, band) * edgeOptics * mix(1.0, 0.62, smoothstep(0.55, 0.85, frost));
  let sharpWeight = mix(legacySharpWeight, rimSharpWeight, rimActive);
  var col = mix(blurred, mix(sharp, edgeRefractSrc, rimActive), sharpWeight);

  let dark = globals.env.x;
  var frostTint = mix(vec3f(0.97, 0.98, 1.0), vec3f(0.086, 0.094, 0.110), dark);
  let surfaceTint = globals.surface.xyz;
  frostTint = mix(mix(frostTint, surfaceTint, 0.65), surfaceTint, smoothstep(0.6, 0.85, frost));

  let legacyTint = frost * mix(0.73, 0.80, dark) + smoothstep(0.92, 1.0, frost) * mix(0.23, 0.16, dark);
  let bgLuma = luma(softCol);
  let lightBoost = clamp((0.45 - bgLuma) / 0.45, 0.0, 1.0) * 0.16;
  let darkBoost = clamp((bgLuma - 0.30) / 0.55, 0.0, 1.0) * 0.20;
  let adaptiveBoost = mix(lightBoost, darkBoost, dark);
  let balancedBase = mix(clamp(frost, 0.0, 0.92), clamp(frost * (0.76 / 0.72), 0.0, 0.92), dark);
  let balancedTint = clamp(balancedBase + adaptiveBoost, 0.0, 0.92);
  let tintAmount = mix(legacyTint, balancedTint, rimActive);
  col = mix(col, frostTint, tintAmount * (1.0 - band * 0.25 * edgeOptics));

  let hiGain = mix(1.0, 0.28, dark);
  col = mix(vec3f(luma(col)), col, mix(1.15, 0.55, dark));

  // 135° 对角线菲涅耳高光：由圆角矩形解析法线计算左上主反射与右下弱次级反射。
  let normal = sdRoundRectNormal(px, bpx, rpx);
  let lightDir = normalize(vec2f(-0.65, 0.76));
  let ndl = max(dot(normal, lightDir), 0.0);
  let ndlOpp = max(dot(normal, -lightDir), 0.0);
  let dirSpecular = 0.35 + 0.65 * (ndl * ndl) + 0.22 * (ndlOpp * ndlOpp * ndlOpp);
  let rimPx = max(mix(2.5, 4.5, rimActive) * globals.full.z, 0.001);
  let fresnelBase = clamp(1.0 - clamp(-d / rimPx, 0.0, 1.0), 0.0, 1.0);
  let fresnel = pow(max(fresnelBase, 0.0001), 2.2) * step(0.0001, fresnelBase);

  var topLit = smoothstep(bpx.y * 0.45, bpx.y, px.y);
  topLit = topLit * (1.0 - smoothstep(0.0, 3.0 * globals.full.z, -d));
  col = col + vec3f(1.0) * topLit * 0.18 * hiGain * clamp(in.shape.w, 0.0, 1.0) * edgeOptics;

  let rim = (1.0 - smoothstep(0.0, 2.0 * globals.full.z, -d)) * clamp(in.shape.w, 0.0, 2.0);
  let rimMasked = rim * inside;
  col = col + vec3f(1.0) * rimMasked * 0.35 * hiGain * (1.0 - frost);
  let fresnelMasked = fresnel * inside * clamp(in.shape.w, 0.0, 2.0);
  let fresnelExtra = max(edgeOptics - (1.0 - frost), 0.0);
  col = col + vec3f(1.0) * fresnelMasked * dirSpecular * 0.32 * hiGain * (fresnelExtra + (1.0 - frost) * 0.35 * rimActive);

  let gloss = smoothstep(12.0 * globals.full.z, 16.0 * globals.full.z, -d)
    * (1.0 - smoothstep(34.0 * globals.full.z, 40.0 * globals.full.z, -d));
  let glossMasked = gloss * smoothstep(bpx.y * 0.2, bpx.y, px.y);
  col = col + vec3f(0.85, 0.93, 1.0) * glossMasked * 0.10 * hiGain * edgeOptics;

  let bottom = 1.0 - smoothstep(-0.95, -0.35, px.y / max(bpx.y, 0.001));
  let thick = bottom * (1.0 - smoothstep(0.0, 10.0 * globals.full.z, -d));
  col = col * (1.0 - thick * 0.16 * edgeOptics);

  let alphaFloor = mix(0.32, 1.0, smoothstep(0.5, 0.75, frost));
  let rimAlpha = mix(alphaFloor, 1.0, rimActive * smoothstep(0.45, 0.60, frost));
  var alpha = inside * rimAlpha;
  alpha = alpha + rimMasked * 0.25 * hiGain
    + topLit * clamp(in.shape.w, 0.0, 1.0) * 0.12 * hiGain
    + glossMasked * 0.06 * hiGain * (1.0 - frost)
    + (fresnelMasked * dirSpecular * 0.18 + glossMasked * 0.06 * fresnelExtra) * hiGain * rimActive;
  alpha = clamp(alpha, 0.0, 1.0);
  // textureSample 必须处在统一控制流里，discard 放到所有采样之后。
  if (inside <= 0.002) {
    discard;
  }
  return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)) * alpha, alpha);
}
`

/** 一次待确认的纹理分配：validation scope 返回前旧纹理继续采样。 */
interface PendingTextureUpload {
  texture: GPUTexture
  width: number
  height: number
  captureWidth: number
  captureHeight: number
  /** 分配帧的 bbox：安装时据此对齐纹理内容，避免等待 validation 期间面板移动导致错位。 */
  bbox?: GlassBBox
  previous: GPUTexture | null
  settled: boolean
  error: GPUError | null
}

export class WebGpuGlassSurface implements GlassSurface {
  private canvas: HTMLCanvasElement | null = null
  private device: GPUDevice | null = null
  private context: GPUCanvasContext | null = null
  private pipeline: GPURenderPipeline | null = null
  private uniformBuffer: GPUBuffer | null = null
  private targetBuffer: GPUBuffer | null = null
  private bindGroup: GPUBindGroup | null = null
  private sourceTexture: GPUTexture | null = null
  private midSoftTexture: GPUTexture | null = null
  private midSoftTextureWidth = 1
  private midSoftTextureHeight = 1
  private softTexture: GPUTexture | null = null
  private softTextureWidth = 1
  private softTextureHeight = 1
  private sampler: GPUSampler | null = null
  private capture: GlassSourceCapture | null = null
  private scene: GlassSceneSource | null = null
  private format: GPUTextureFormat = 'bgra8unorm'
  private params: GlassParams = { ...GLASS_DOCK_PARAMS }
  private surfaceDark = false
  private surfaceRgb: [number, number, number] = [1, 1, 1]
  private themeObserver: MutationObserver | null = null
  private uploadFrozen = false
  private destroyed = false
  private frame = 0
  private cssWidth = 1
  private cssHeight = 1
  private textureUploaded = false
  private lastUploadAt = 0
  private uploadedBBox: GlassBBox | null = null
  private textureWidth = 1
  private textureHeight = 1
  private captureWidth = 1
  private captureHeight = 1
  /** 失败计数：只增不减，供探针与回归确认失败被记录而不是被静默吞掉。 */
  private readonly failures = { pipeline: 0, sourceTexture: 0, softTexture: 0 }
  /** 分配后等 validation scope 返回，通过才安装；未通过时旧纹理继续采样。 */
  private pendingSource: PendingTextureUpload | null = null
  private pendingMidSoft: PendingTextureUpload | null = null
  private pendingSoft: PendingTextureUpload | null = null
  /** setup 结果：false 表示 device/context/管线任一环节失败，调用方应回落旧路径。 */
  ready: Promise<boolean> = Promise.resolve(false)
  /** device 丢失时通知页面回落；调用后 surface 已自行 destroy。 */
  onLost: (() => void) | null = null

  /** 供探针读取的失败计数快照：只反映本实例，不参与渲染决策。 */
  readFailureCounts(): Readonly<{ pipeline: number, sourceTexture: number, softTexture: number }> {
    return this.failures
  }

  private errorHandler: ((event: GPUUncapturedErrorEvent) => void) | null = null
  private previousErrorHandler: ((event: GPUUncapturedErrorEvent) => void) | null = null

  private refreshSurfacePalette(): void {
    const state = readDocumentSurfaceRgb()
    this.surfaceDark = state.dark
    this.surfaceRgb = state.rgb
  }

  private observeSurfacePalette(): void {
    this.refreshSurfacePalette()
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined' || this.themeObserver) return
    this.themeObserver = new MutationObserver(() => {
      this.refreshSurfacePalette()
      this.writeGlobals()
    })
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-palette']
    })
  }

  mount(canvas: HTMLCanvasElement): void {
    if (this.destroyed || this.canvas) return
    this.canvas = canvas
    this.observeSurfacePalette()
    this.ready = this.setup(canvas)
      .catch(() => false)
      .then((ok) => {
        if (!ok) this.destroy()
        return ok
      })
  }

  /** 地图页在挂载前注入底图与目标提供者；每帧读取，元素可以随页面状态变化。 */
  setScene(scene: GlassSceneSource): void {
    this.scene = scene
    this.schedule()
  }

  setParams(params: Partial<GlassParams>): void {
    this.params = { ...this.params, ...params }
    this.writeGlobals()
    this.schedule()
  }

  /** 过渡期只冻结底图上传：目标四边形每帧重算，折射边缘继续跟手。 */
  setFrozen(paused: boolean): void {
    this.uploadFrozen = paused
    this.schedule()
  }

  resize(width: number, height: number, dpr: number): void {
    const canvas = this.canvas
    if (!canvas) return
    // 移动端 dpr 3 时整屏纹理已经够大，封顶 2，避免无谓的像素开销。
    const scale = Math.min(2, Math.max(1, dpr))
    this.cssWidth = Math.max(1, width)
    this.cssHeight = Math.max(1, height)
    const pixelWidth = Math.max(1, Math.round(this.cssWidth * scale))
    const pixelHeight = Math.max(1, Math.round(this.cssHeight * scale))
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight
    this.schedule()
  }

  destroy(): void {
    this.destroyed = true
    if (this.frame !== 0) {
      cancelAnimationFrame(this.frame)
      this.frame = 0
    }
    this.themeObserver?.disconnect()
    this.themeObserver = null
    this.context?.unconfigure()
    this.context = null
    this.sourceTexture?.destroy()
    this.sourceTexture = null
    this.midSoftTexture?.destroy()
    this.midSoftTexture = null
    this.softTexture?.destroy()
    this.softTexture = null
    this.sampler = null
    this.uniformBuffer?.destroy()
    this.uniformBuffer = null
    this.targetBuffer?.destroy()
    this.targetBuffer = null
    this.pendingSource?.texture.destroy()
    this.pendingSource = null
    this.pendingMidSoft?.texture.destroy()
    this.pendingMidSoft = null
    this.pendingSoft?.texture.destroy()
    this.pendingSoft = null
    this.bindGroup = null
    this.pipeline = null
    // device 是共享实例：只解绑自己的 handler，不能清掉其他模块挂的。
    if (this.device && this.errorHandler && this.device.onuncapturederror === this.errorHandler) {
      this.device.onuncapturederror = this.previousErrorHandler
    }
    this.errorHandler = null
    this.previousErrorHandler = null
    this.device = null
    this.onLost = null
    this.canvas = null
    this.scene = null
    this.capture = null
  }

  private async setup(canvas: HTMLCanvasElement): Promise<boolean> {
    const device = await getSharedDevice()
    if (!device || this.destroyed || this.canvas !== canvas) return false
    this.device = device
    if (import.meta.dev) {
      const previous = device.onuncapturederror
      this.previousErrorHandler = previous
      this.errorHandler = (event) => {
        // 开发期把未捕获的 WebGPU 错误留在画布上，探针与 DevTools 都能直接读到。
        this.canvas?.setAttribute('data-glass-error', event.error?.message ?? String(event))
        previous?.call(device, event)
      }
      device.onuncapturederror = this.errorHandler
    }
    void device.lost
      .then(() => {
        if (this.destroyed || this.device !== device) return
        const notify = this.onLost
        this.destroy()
        notify?.()
      })
      .catch(() => {})
    const context = canvas.getContext('webgpu') as GPUCanvasContext | null
    if (!context) return false
    this.context = context
    const gpu = navigator.gpu as unknown as { getPreferredCanvasFormat?: () => GPUTextureFormat }
    this.format = gpu.getPreferredCanvasFormat?.() ?? 'bgra8unorm'
    context.configure({ device, format: this.format, alphaMode: 'premultiplied' })
    // createRenderPipeline 可能返回无效句柄而不抛错，只有 validation scope 干净才算 ready；
    // 否则走既有 fallback 让页面回落到 CSS / WebGL2，而不是挂着一张空画布。
    device.pushErrorScope('validation')
    let pipelineReady: boolean
    try {
      this.createPlaceholderTexture(device)
      this.createUniformBuffer(device)
      this.createTargetBuffer(device)
      pipelineReady = await this.createPipeline(device)
      if (pipelineReady) pipelineReady = this.ensureBindGroup(device)
    } finally {
      const validationError = await device.popErrorScope()
      if (validationError) {
        pipelineReady = false
        this.failures.pipeline += 1
        this.canvas?.setAttribute('data-glass-error', 'pipeline: ' + validationError.message)
      }
    }
    if (!pipelineReady) return false
    this.capture = new GlassSourceCapture()
    this.resize(canvas.clientWidth || 1, canvas.clientHeight || 1, window.devicePixelRatio || 1)
    return true
  }

  private createPlaceholderTexture(device: GPUDevice): void {
    if (this.sourceTexture) return
    const texture = device.createTexture({
      size: [1, 1, 1],
      format: 'rgba8unorm',
      usage: TEXTURE_USAGE_SAMPLED
    })
    device.queue.writeTexture(
      { texture },
      new Uint8Array([196, 208, 220, 255]),
      { bytesPerRow: 4 },
      { width: 1, height: 1 }
    )
    this.sourceTexture = texture
    const midSoft = device.createTexture({
      size: [1, 1, 1],
      format: 'rgba8unorm',
      usage: TEXTURE_USAGE_SAMPLED
    })
    device.queue.writeTexture(
      { texture: midSoft },
      new Uint8Array([196, 208, 220, 255]),
      { bytesPerRow: 4 },
      { width: 1, height: 1 }
    )
    this.midSoftTexture = midSoft
    const soft = device.createTexture({
      size: [1, 1, 1],
      format: 'rgba8unorm',
      usage: TEXTURE_USAGE_SAMPLED
    })
    device.queue.writeTexture(
      { texture: soft },
      new Uint8Array([196, 208, 220, 255]),
      { bytesPerRow: 4 },
      { width: 1, height: 1 }
    )
    this.softTexture = soft
    this.sampler = device.createSampler({
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      magFilter: 'linear',
      minFilter: 'linear'
    })
  }

  private createUniformBuffer(device: GPUDevice): void {
    if (this.uniformBuffer) return
    this.uniformBuffer = device.createBuffer({ size: UNIFORM_SIZE, usage: BUFFER_USAGE_UNIFORM })
  }

  private createTargetBuffer(device: GPUDevice): void {
    if (this.targetBuffer) return
    this.targetBuffer = device.createBuffer({ size: TARGET_BUFFER_SIZE, usage: BUFFER_USAGE_STORAGE })
  }

  /** 异步建管线：编译失败会 reject，不再拿一个无效句柄当成功。 */
  private async createPipeline(device: GPUDevice): Promise<boolean> {
    if (this.pipeline) return true
    const module = device.createShaderModule({ code: GLASS_WGSL })
    try {
      this.pipeline = await device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: 'vs_main' },
        fragment: {
          module,
          entryPoint: 'fs_main',
          targets: [{ format: this.format }]
        },
        primitive: { topology: 'triangle-strip' }
      })
      return true
    } catch (error) {
      this.pipeline = null
      this.canvas?.setAttribute('data-glass-error', 'pipeline: ' + String(error))
      return false
    }
  }

  private ensureBindGroup(device: GPUDevice): boolean {
    if (this.bindGroup) return true
    if (!this.pipeline || !this.sourceTexture || !this.midSoftTexture || !this.softTexture || !this.sampler || !this.uniformBuffer || !this.targetBuffer) return false
    try {
      this.bindGroup = device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sourceTexture.createView() },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: { buffer: this.uniformBuffer } },
          { binding: 3, resource: { buffer: this.targetBuffer } },
          { binding: 4, resource: this.softTexture.createView() },
          { binding: 5, resource: this.midSoftTexture.createView() }
        ]
      })
      return true
    } catch (error) {
      this.bindGroup = null
      this.canvas?.setAttribute('data-glass-error', 'bind-group: ' + String(error))
      return false
    }
  }

  private writeGlobals(): void {
    const device = this.device
    const buffer = this.uniformBuffer
    const canvas = this.canvas
    const bbox = this.uploadedBBox
    if (!device || !buffer || !canvas || !bbox) return
    const dark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
    if (dark !== this.surfaceDark) this.refreshSurfacePalette()
    const dpr = Math.max(1, canvas.width / this.cssWidth)
    const data = new Float32Array(20)
    data[0] = canvas.width
    data[1] = canvas.height
    data[2] = dpr
    data[3] = 0
    // bbox 用左下原点的归一化坐标，和顶点/UV 的坐标系一致。
    data[4] = bbox.left / this.cssWidth
    data[5] = 1 - (bbox.top + bbox.height) / this.cssHeight
    data[6] = bbox.width / this.cssWidth
    data[7] = bbox.height / this.cssHeight
    data[8] = dark ? 1 : 0
    data[9] = 0
    data[10] = GLASS_REFRACT_STRENGTH * dpr
    data[11] = 0
    data[12] = this.textureWidth
    data[13] = this.textureHeight
    // 纹理可能比本次 capture 大：着色器只取左上角，需要 capture/纹理的 UV 比例。
    data[14] = this.captureWidth / Math.max(1, this.textureWidth)
    data[15] = this.captureHeight / Math.max(1, this.textureHeight)
    data[16] = this.surfaceRgb[0]
    data[17] = this.surfaceRgb[1]
    data[18] = this.surfaceRgb[2]
    data[19] = 0
    device.queue.writeBuffer(buffer, 0, data)
  }

  private writeTargets(quads: readonly GlassQuad[]): void {
    const device = this.device
    const buffer = this.targetBuffer
    if (!device || !buffer) return
    device.queue.writeBuffer(buffer, 0, packTargetUniformData(quads))
  }

  private schedule(): void {
    if (this.destroyed || this.frame !== 0) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.render()
      if (this.scene && this.canvas && !this.destroyed) this.schedule()
    })
  }

  /** 安装已完成 validation 校验的待替换纹理：与是否冻结新采集解耦，避免过渡期间滞留 1x1 占位纹理。 */
  private flushSettledUploads(): { sourceInstalled: boolean } {
    let sourceInstalled = false
    const pending = this.pendingSource
    if (pending?.settled) {
      this.pendingSource = null
      if (pending.error) {
        pending.texture.destroy()
        this.failures.sourceTexture += 1
        this.canvas?.setAttribute('data-glass-error', 'source-upload: ' + pending.error.message)
      } else {
        this.sourceTexture = pending.texture
        this.textureWidth = pending.width
        this.textureHeight = pending.height
        this.captureWidth = pending.captureWidth
        this.captureHeight = pending.captureHeight
        if (pending.bbox) this.uploadedBBox = pending.bbox
        this.bindGroup = null
        this.textureUploaded = true
        this.lastUploadAt = performance.now()
        pending.previous?.destroy()
        sourceInstalled = true
      }
    }

    const pendingMidSoft = this.pendingMidSoft
    if (pendingMidSoft?.settled) {
      this.pendingMidSoft = null
      if (pendingMidSoft.error) {
        pendingMidSoft.texture.destroy()
        this.failures.softTexture += 1
        this.canvas?.setAttribute('data-glass-error', 'mid-soft-upload: ' + pendingMidSoft.error.message)
      } else {
        this.midSoftTexture = pendingMidSoft.texture
        this.midSoftTextureWidth = pendingMidSoft.width
        this.midSoftTextureHeight = pendingMidSoft.height
        this.bindGroup = null
        pendingMidSoft.previous?.destroy()
      }
    }

    const pendingSoft = this.pendingSoft
    if (pendingSoft?.settled) {
      this.pendingSoft = null
      if (pendingSoft.error) {
        pendingSoft.texture.destroy()
        this.failures.softTexture += 1
        this.canvas?.setAttribute('data-glass-error', 'soft-upload: ' + pendingSoft.error.message)
      } else {
        this.softTexture = pendingSoft.texture
        this.softTextureWidth = pendingSoft.width
        this.softTextureHeight = pendingSoft.height
        this.bindGroup = null
        pendingSoft.previous?.destroy()
      }
    }

    return { sourceInstalled }
  }

  private upload(capture: GlassCapture, bbox: GlassBBox): boolean {
    const device = this.device
    if (!device) return false
    const { sourceInstalled } = this.flushSettledUploads()
    if (this.pendingSource) {
      // 上一轮分配还在等 validation 结果：继续用旧纹理，校验通过才安装。
      return false
    }
    if (sourceInstalled) {
      this.uploadMidSoft(capture)
      this.uploadSoft(capture)
      return true
    }
    const texture = this.sourceTexture
    // 只有放不下或明显过大时才换纹理；小幅抖动留在桶内，采样时按 capture/纹理比例缩回去。
    const tooSmall = this.textureWidth < capture.width || this.textureHeight < capture.height
    const oversized = this.textureWidth > Math.max(TEXTURE_BUCKET, capture.width * 2)
      || this.textureHeight > Math.max(TEXTURE_BUCKET, capture.height * 2)
    if (!texture || tooSmall || oversized) {
      const width = Math.max(TEXTURE_BUCKET, Math.ceil(capture.width / TEXTURE_BUCKET) * TEXTURE_BUCKET)
      const height = Math.max(TEXTURE_BUCKET, Math.ceil(capture.height / TEXTURE_BUCKET) * TEXTURE_BUCKET)
      let created: GPUTexture
      try {
        created = device.createTexture({
          size: [width, height, 1],
          format: 'rgba8unorm',
          usage: TEXTURE_USAGE_SAMPLED
        })
      } catch (error) {
        // 创建失败时保留旧纹理并停止采样，避免后续帧继续引用已销毁对象。
        this.failures.sourceTexture += 1
        this.canvas?.setAttribute('data-glass-error', 'source-texture: ' + String(error))
        this.textureUploaded = false
        return false
      }
      const previous = texture
      const pendingUpload: PendingTextureUpload = {
        texture: created,
        width,
        height,
        captureWidth: capture.width,
        captureHeight: capture.height,
        bbox,
        previous,
        settled: false,
        error: null
      }
      this.pendingSource = pendingUpload
      device.pushErrorScope('validation')
      try {
        device.queue.copyExternalImageToTexture(
          { source: capture.canvas },
          { texture: created },
          [capture.width, capture.height]
        )
      } catch (error) {
        void device.popErrorScope().catch(() => {})
        this.pendingSource = null
        created.destroy()
        this.failures.sourceTexture += 1
        this.canvas?.setAttribute('data-glass-error', 'source-upload: ' + String(error))
        return false
      }
      void device.popErrorScope().then((error) => {
        pendingUpload.error = error
        pendingUpload.settled = true
      }).catch(() => {
        pendingUpload.settled = true
      })
      return false
    }
    device.pushErrorScope('validation')
    try {
      device.queue.copyExternalImageToTexture(
        { source: capture.canvas },
        { texture },
        [capture.width, capture.height]
      )
    } catch (error) {
      void device.popErrorScope().catch(() => {})
      this.failures.sourceTexture += 1
      this.canvas?.setAttribute('data-glass-error', 'source-upload: ' + String(error))
      return false
    }
    void device.popErrorScope().then((error) => {
      if (error) {
        this.failures.sourceTexture += 1
        this.canvas?.setAttribute('data-glass-error', 'source-upload: ' + error.message)
      }
    }).catch(() => {})
    this.captureWidth = capture.width
    this.captureHeight = capture.height
    this.uploadedBBox = bbox
    this.textureUploaded = true
    this.lastUploadAt = performance.now()
    this.uploadMidSoft(capture)
    this.uploadSoft(capture)
    return true
  }

  /** 上传 1/6 中频缩略图：复用延迟 validation 安装管线，失败时保留旧纹理不黑屏。 */
  private uploadMidSoft(capture: GlassCapture): void {
    const device = this.device
    if (!device) return
    const midSoft = capture.midSoft
    const width = midSoft.width
    const height = midSoft.height
    if (this.pendingMidSoft) return
    const texture = this.midSoftTexture
    if (!texture || this.midSoftTextureWidth !== width || this.midSoftTextureHeight !== height) {
      let created: GPUTexture
      try {
        created = device.createTexture({
          size: [width, height, 1],
          format: 'rgba8unorm',
          usage: TEXTURE_USAGE_SAMPLED
        })
      } catch (error) {
        this.failures.softTexture += 1
        this.canvas?.setAttribute('data-glass-error', 'mid-soft-texture: ' + String(error))
        return
      }
      const previous = this.midSoftTexture
      const pendingUpload: PendingTextureUpload = {
        texture: created,
        width,
        height,
        captureWidth: width,
        captureHeight: height,
        previous,
        settled: false,
        error: null
      }
      this.pendingMidSoft = pendingUpload
      device.pushErrorScope('validation')
      try {
        device.queue.copyExternalImageToTexture(
          { source: midSoft.canvas },
          { texture: created },
          [width, height]
        )
      } catch (error) {
        void device.popErrorScope().catch(() => {})
        this.pendingMidSoft = null
        created.destroy()
        this.failures.softTexture += 1
        this.canvas?.setAttribute('data-glass-error', 'mid-soft-upload: ' + String(error))
        return
      }
      void device.popErrorScope().then((error) => {
        pendingUpload.error = error
        pendingUpload.settled = true
      }).catch(() => {
        pendingUpload.settled = true
      })
      return
    }
    device.pushErrorScope('validation')
    try {
      device.queue.copyExternalImageToTexture(
        { source: midSoft.canvas },
        { texture },
        [width, height]
      )
    } catch (error) {
      void device.popErrorScope().catch(() => {})
      this.failures.softTexture += 1
      this.canvas?.setAttribute('data-glass-error', 'mid-soft-upload: ' + String(error))
      return
    }
    void device.popErrorScope().then((error) => {
      if (error) {
        this.failures.softTexture += 1
        this.canvas?.setAttribute('data-glass-error', 'mid-soft-upload: ' + error.message)
      }
    }).catch(() => {})
  }

  /** 上传 1/20 缩略图：frost 用它做真正的低频平均，避免稀疏采样把路名/圆点混叠成方块。 */
  private uploadSoft(capture: GlassCapture): void {
    const device = this.device
    if (!device) return
    const soft = capture.soft
    const width = soft.width
    const height = soft.height
    if (this.pendingSoft) return
    const texture = this.softTexture
    if (!texture || this.softTextureWidth !== width || this.softTextureHeight !== height) {
      let created: GPUTexture
      try {
        created = device.createTexture({
          size: [width, height, 1],
          format: 'rgba8unorm',
          usage: TEXTURE_USAGE_SAMPLED
        })
      } catch (error) {
        // 建纹理失败时保留上一张可用软纹理，避免采样指向已销毁对象。
        this.failures.softTexture += 1
        this.canvas?.setAttribute('data-glass-error', 'soft-texture: ' + String(error))
        return
      }
      const previous = this.softTexture
      const pendingUpload: PendingTextureUpload = {
        texture: created,
        width,
        height,
        captureWidth: width,
        captureHeight: height,
        previous,
        settled: false,
        error: null
      }
      this.pendingSoft = pendingUpload
      device.pushErrorScope('validation')
      try {
        device.queue.copyExternalImageToTexture(
          { source: soft.canvas },
          { texture: created },
          [width, height]
        )
      } catch (error) {
        void device.popErrorScope().catch(() => {})
        this.pendingSoft = null
        created.destroy()
        this.failures.softTexture += 1
        this.canvas?.setAttribute('data-glass-error', 'soft-upload: ' + String(error))
        return
      }
      void device.popErrorScope().then((error) => {
        pendingUpload.error = error
        pendingUpload.settled = true
      }).catch(() => {
        pendingUpload.settled = true
      })
      return
    }
    device.pushErrorScope('validation')
    try {
      device.queue.copyExternalImageToTexture(
        { source: soft.canvas },
        { texture },
        [width, height]
      )
    } catch (error) {
      void device.popErrorScope().catch(() => {})
      this.failures.softTexture += 1
      this.canvas?.setAttribute('data-glass-error', 'soft-upload: ' + String(error))
      return
    }
    void device.popErrorScope().then((error) => {
      if (error) {
        this.failures.softTexture += 1
        this.canvas?.setAttribute('data-glass-error', 'soft-upload: ' + error.message)
      }
    }).catch(() => {})
  }

  private clear(): void {
    const device = this.device
    const context = this.context
    if (!device || !context) return
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: context.getCurrentTexture().createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 0 },
        loadOp: 'clear',
        storeOp: 'store'
      }]
    })
    pass.end()
    device.queue.submit([encoder.finish()])
  }

  private render(): void {
    const device = this.device
    const context = this.context
    const pipeline = this.pipeline
    const canvas = this.canvas
    if (!device || !context || !pipeline || !canvas) return
    const scene = this.scene
    if (!scene) {
      this.clear()
      return
    }
    const bounds = canvas.getBoundingClientRect()
    const viewport = {
      left: bounds.left,
      top: bounds.top,
      width: this.cssWidth,
      height: this.cssHeight
    }
    const quads = collectGlassQuads(scene.targets(), viewport)
    const quadIds = quads.map(quad => quad.id ?? '').filter(Boolean).join(',')
    if (this.canvas && this.canvas.getAttribute('data-glass-quads') !== quadIds) this.canvas.setAttribute('data-glass-quads', quadIds)
    if (this.canvas) this.canvas.setAttribute('data-glass-quad-params', quads.map(quad => `${quad.id}:${quad.frost.toFixed(2)}/${quad.strengthMul.toFixed(2)}/${quad.band.toFixed(1)}`).join(','))
    if (!quads.length) {
      this.clear()
      return
    }
    const bbox = computeGlassBBox(quads, viewport, glassBBoxPad(this.params.blur))
    if (!bbox) {
      this.clear()
      return
    }
    this.flushSettledUploads()
    const now = performance.now()
    const due = !this.textureUploaded || (!this.uploadFrozen && now - this.lastUploadAt >= GLASS_UPLOAD_INTERVAL_MS)
    if (due) {
      const source = scene.source()
      const capture = source ? this.capture?.capture(source, bbox, viewport) : null
      if (capture) this.upload(capture, bbox)
    }
    if (!this.textureUploaded || !this.uploadedBBox) {
      this.clear()
      return
    }
    this.ensureBindGroup(device)
    const bindGroup = this.bindGroup
    if (!bindGroup) {
      this.clear()
      return
    }
    this.writeGlobals()
    this.writeTargets(quads)
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: context.getCurrentTexture().createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 0 },
        loadOp: 'clear',
        storeOp: 'store'
      }]
    })
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, bindGroup)
    pass.draw(4, quads.length)
    pass.end()
    device.queue.submit([encoder.finish()])
  }
}
