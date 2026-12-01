/**
 * WebGPU 玻璃实现（P-017 glass.md §3.1）。
 *
 * 管线：采样底图（30Hz，copyExternalImageToTexture 预乘）→ 折射 UV → 两趟 Kawase（0.5×）
 * → fill 渐变着色 → rim + 颗粒 → 贴回控件 backing texture。
 *
 * 一块共享 device 来自 ../device；接口签名见 ./surface（块 1 已冻结，不改）。
 */
import { getSharedDevice, hasWebGpu } from '../device'
import type { GlassParams, GlassSource, GlassSurface } from './surface'
import { GLASS_DOCK_PARAMS } from './css'

const SAMPLE_INTERVAL_MS = 33

const WGSL = `
struct Params {
  fillTop: f32,
  fillBottom: f32,
  rim: f32,
  grain: f32,
  refract: f32,
  refractWidth: f32,
  width: f32,
  height: f32,
  dirX: f32,
  dirY: f32,
  time: f32,
};

@group(0) @binding(0) var srcTex: texture_2d<f32>;
@group(0) @binding(1) var srcSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;

struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs(@builtin(vertex_index) i: u32) -> VOut {
  var corners = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  let p = corners[i];
  var out: VOut;
  out.pos = vec4f(p, 0.0, 1.0);
  out.uv = vec2f((p.x + 1.0) * 0.5, (1.0 - p.y) * 0.5);
  return out;
}

fn kawase(uv: vec2f) -> vec4f {
  let d = vec2f(params.dirX, params.dirY) / vec2f(params.width, params.height);
  var color = textureSample(srcTex, srcSampler, uv).rgb * 4.0;
  color += textureSample(srcTex, srcSampler, uv + d).rgb;
  color += textureSample(srcTex, srcSampler, uv - d).rgb;
  color += textureSample(srcTex, srcSampler, uv + vec2f(d.x, -d.y)).rgb;
  color += textureSample(srcTex, srcSampler, uv - vec2f(d.x, -d.y)).rgb;
  return vec4f(color / 8.0, 1.0);
}

@fragment
fn blurFs(in: VOut) -> @location(0) vec4f {
  return kawase(in.uv);
}

@fragment
fn compositeFs(in: VOut) -> @location(0) vec4f {
  let uv = clamp(in.uv, vec2f(0.0), vec2f(1.0));
  let edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  let bend = smoothstep(0.0, max(params.refractWidth, 0.001), edge);
  let away = normalize(uv - vec2f(0.5) + vec2f(0.0001));
  let warp = away * (1.0 - bend) * params.refract * 0.06;
  let base = textureSample(srcTex, srcSampler, clamp(uv + warp, vec2f(0.0), vec2f(1.0))).rgb;
  let luma = dot(base, vec3f(0.299, 0.587, 0.114));
  let dark = select(0.0, 1.0, params.fillTop < 50.0);
 let bright = mix(1.06, 0.92, dark);
 let sat = mix(1.8, 1.5, dark);
 let vivid = mix(vec3f(luma), base * bright, sat);
  let alpha = mix(params.fillTop, params.fillBottom, uv.y) / 100.0;
  let tinted = mix(vivid, vec3f(0.96), alpha * 0.45);
  let rim = (1.0 - smoothstep(0.0, 0.02, edge)) * (params.rim / 100.0);
  let noise = (fract(sin(dot(uv * 1000.0 + params.time, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5) * (params.grain / 100.0);
  let color = clamp(tinted * (1.0 - alpha * 0.15) + vec3f(rim * 0.35 + noise), vec3f(0.0), vec3f(1.0));
  return vec4f(color * alpha, alpha);
}
`

export class WebGpuGlassSurface implements GlassSurface {
  private device: GPUDevice | null = null
  private context: GPUCanvasContext | null = null
  private canvas: HTMLCanvasElement | null = null
  private params: GlassParams = { ...GLASS_DOCK_PARAMS }
  private source: GlassSource = null
  private frozen = false
  private disposed = false
  private width = 1
  private height = 1
  private dpr = 1
  private frame = 0
  private lastSample = 0
  private blurPipeline: GPURenderPipeline | null = null
  private compositePipeline: GPURenderPipeline | null = null
  private sourceTexture: GPUTexture | null = null
  private texA: GPUTexture | null = null
  private texB: GPUTexture | null = null
  private uniformH: GPUBuffer | null = null
  private uniformV: GPUBuffer | null = null
  private uniformComposite: GPUBuffer | null = null
  private bindH: GPUBindGroup | null = null
  private bindV: GPUBindGroup | null = null
  private bindComposite: GPUBindGroup | null = null

  async mount(canvas: HTMLCanvasElement): Promise<void> {
    if (!hasWebGpu()) return
    this.canvas = canvas
    const device = await getSharedDevice()
    if (!device || this.disposed) return
    this.device = device
    const context = canvas.getContext('webgpu') as GPUCanvasContext | null
    if (!context) return
    this.context = context
    context.configure({ device, format: 'bgra8unorm', alphaMode: 'premultiplied' })
    this.createPipelines()
    this.resize(canvas.clientWidth || 1, canvas.clientHeight || 1, window.devicePixelRatio || 1)
    this.loop()
  }

  get ready(): boolean {
    return this.device !== null && this.context !== null
  }

  setSource(source: GlassSource): void {
    this.source = source
    if (source && this.device) {
      this.upload()
      this.draw()
    }
  }

  setParams(params: Partial<GlassParams>): void {
    this.params = { ...this.params, ...params }
    this.writeUniforms()
    this.draw()
  }

  setFrozen(paused: boolean): void {
    this.frozen = paused
  }

  resize(width: number, height: number, dpr: number): void {
    if (!this.device || !this.canvas) return
    const w = Math.max(1, Math.round(width * dpr))
    const h = Math.max(1, Math.round(height * dpr))
    if (w === this.width && h === this.height && dpr === this.dpr) return
    this.width = w
    this.height = h
    this.dpr = dpr
    this.canvas.width = w
    this.canvas.height = h
    this.createTargets()
    this.upload()
    this.draw()
  }

  destroy(): void {
    this.disposed = true
    if (this.frame) cancelAnimationFrame(this.frame)
    this.frame = 0
    this.sourceTexture?.destroy()
    this.texA?.destroy()
    this.texB?.destroy()
    this.uniformH?.destroy()
    this.uniformV?.destroy()
    this.uniformComposite?.destroy()
    this.context?.unconfigure()
    this.sourceTexture = this.texA = this.texB = null
    this.uniformH = this.uniformV = this.uniformComposite = null
    this.bindH = this.bindV = this.bindComposite = null
    this.device = null
    this.context = null
    this.canvas = null
  }

  private createPipelines(): void {
    const device = this.device!
    const module = device.createShaderModule({ code: WGSL })
    const blur: GPURenderPipelineDescriptor = {
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'blurFs', targets: [{ format: 'rgba8unorm' }] }
    }
    const composite: GPURenderPipelineDescriptor = {
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'compositeFs', targets: [{ format: 'bgra8unorm' }] }
    }
    this.blurPipeline = device.createRenderPipeline(blur)
    this.compositePipeline = device.createRenderPipeline(composite)
    // 与 GPUBufferUsage.UNIFORM | COPY_DST 等值；TS 6 的 DOM lib 未导出该常量对象。
    const usage = 0x40 | 0x8
    this.uniformH = device.createBuffer({ size: 48, usage })
    this.uniformV = device.createBuffer({ size: 48, usage })
    this.uniformComposite = device.createBuffer({ size: 48, usage })
    this.writeUniforms()
  }

  private createTargets(): void {
    const device = this.device!
    const halfW = Math.max(1, Math.floor(this.width / 2))
    const halfH = Math.max(1, Math.floor(this.height / 2))
    // RENDER_ATTACHMENT | TEXTURE_BINDING | COPY_DST | COPY_SRC（TS 6 DOM lib 未导出常量对象）。
    const usage = 0x10 | 0x4 | 0x8 | 0x1
    this.sourceTexture?.destroy()
    this.texA?.destroy()
    this.texB?.destroy()
    this.sourceTexture = device.createTexture({ size: [this.width, this.height], format: 'rgba8unorm', usage })
    this.texA = device.createTexture({ size: [halfW, halfH], format: 'rgba8unorm', usage })
    this.texB = device.createTexture({ size: [halfW, halfH], format: 'rgba8unorm', usage })
    const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
    const layout = this.blurPipeline!.getBindGroupLayout(0)
    this.bindH = device.createBindGroup({ layout, entries: [
      { binding: 0, resource: this.sourceTexture.createView() },
      { binding: 1, resource: sampler },
      { binding: 2, resource: { buffer: this.uniformH! } }
    ] })
    this.bindV = device.createBindGroup({ layout, entries: [
      { binding: 0, resource: this.texA.createView() },
      { binding: 1, resource: sampler },
      { binding: 2, resource: { buffer: this.uniformV! } }
    ] })
    this.bindComposite = device.createBindGroup({ layout: this.compositePipeline!.getBindGroupLayout(0), entries: [
      { binding: 0, resource: this.texB.createView() },
      { binding: 1, resource: sampler },
      { binding: 2, resource: { buffer: this.uniformComposite! } }
    ] })
  }

  private writeUniforms(): void {
    const device = this.device
    if (!device) return
    const base = [this.params.fillTop, this.params.fillBottom, this.params.rim, this.params.grain, this.params.refractStrength, this.params.refractWidth, this.width, this.height]
    const write = (buffer: GPUBuffer | null, dirX: number, dirY: number, time: number): void => {
      if (!buffer) return
      device.queue.writeBuffer(buffer, 0, new Float32Array([...base, dirX, dirY, time]))
    }
    const time = (typeof performance === 'undefined' ? 0 : performance.now()) / 1000
    write(this.uniformH, 1, 0, time)
    write(this.uniformV, 0, 1, time)
    write(this.uniformComposite, 0, 0, time)
  }

  private upload(): void {
    const device = this.device
    const source = this.source
    if (!device || !source || !this.sourceTexture) return
    device.queue.copyExternalImageToTexture(
      { source, flipY: true },
      { texture: this.sourceTexture, premultipliedAlpha: true },
      [this.width, this.height]
    )
  }

  private loop(): void {
    if (this.disposed) return
    const now = typeof performance === 'undefined' ? 0 : performance.now()
    if (!this.frozen && this.source && now - this.lastSample >= SAMPLE_INTERVAL_MS) {
      this.lastSample = now
      this.upload()
    }
    this.draw()
    this.frame = requestAnimationFrame(() => this.loop())
  }

  private draw(): void {
    const device = this.device
    const context = this.context
    if (!device || !context || !this.sourceTexture || !this.texA || !this.texB) return
    if (!this.bindH || !this.bindV || !this.bindComposite) this.createTargets()
    const encoder = device.createCommandEncoder()
    const h = encoder.beginRenderPass({ colorAttachments: [{ view: this.texA.createView(), loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 0 }, storeOp: 'store' }] })
    h.setPipeline(this.blurPipeline!)
    h.setBindGroup(0, this.bindH)
    h.draw(3)
    h.end()
    const v = encoder.beginRenderPass({ colorAttachments: [{ view: this.texB.createView(), loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 0 }, storeOp: 'store' }] })
    v.setPipeline(this.blurPipeline!)
    v.setBindGroup(0, this.bindV)
    v.draw(3)
    v.end()
    const out = encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 0 }, storeOp: 'store' }] })
    out.setPipeline(this.compositePipeline!)
    out.setBindGroup(0, this.bindComposite)
    out.draw(3)
    out.end()
    device.queue.submit([encoder.finish()])
  }
}
