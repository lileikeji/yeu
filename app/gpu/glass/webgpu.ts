/**
 * WebGPU 玻璃引擎骨架（T-043 W1 R1）。
 *
 * R1 只打通「共享 device → 全屏 quad → 采样源纹理 → 画到 canvas」这条链路：
 * 源纹理暂时是 1×1 占位色，strength / radius / level 已经进 uniform；
 * 底图回读与浮层折射几何留到 R2。
 */
import type { GlassParams, GlassSurface } from './surface'
import { GLASS_DOCK_PARAMS } from './css'
import { getSharedDevice } from '../device'

// TS 6 DOM lib 不导出 GPUBufferUsage / GPUTextureUsage 常量对象，按 WebGPU 规范位值写。
const BUFFER_USAGE_UNIFORM = 0x40 | 0x8 // UNIFORM | COPY_DST
const TEXTURE_USAGE_SAMPLED = 0x4 | 0x2 // TEXTURE_BINDING | COPY_DST
const UNIFORM_SIZE = 32

const GLASS_WGSL = `
struct GlassUniforms {
  fillTop: f32,
  fillBottom: f32,
  rim: f32,
  grain: f32,
  strength: f32,
  radius: f32,
  level: f32,
  pad: f32,
}

@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> glass: GlassUniforms;

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vs_main(@builtin(vertex_index) vertexIndex: u32) -> VertexOut {
  // triangle-strip：(-1,-1) (1,-1) (-1,1) (1,1)，一次 draw(4) 铺满屏幕。
  var corners = array<vec2f, 4>(
    vec2f(-1.0, -1.0),
    vec2f(1.0, -1.0),
    vec2f(-1.0, 1.0),
    vec2f(1.0, 1.0)
  );
  let corner = corners[vertexIndex];
  var out: VertexOut;
  out.position = vec4f(corner, 0.0, 1.0);
  out.uv = vec2f((corner.x + 1.0) * 0.5, (1.0 - corner.y) * 0.5);
  return out;
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4f {
  let uv = clamp(in.uv, vec2f(0.0), vec2f(1.0));
  let source = textureSample(sourceTexture, sourceSampler, uv);
  // R1 的折射骨架：按离边缘的距离做一条内侧色带，强度 / 边宽 / 档位都从 uniform 来。
  let edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  let band = 1.0 - smoothstep(0.0, max(glass.radius, 0.001), edge);
  let tint = mix(vec3f(0.96, 0.98, 1.0), vec3f(0.88, 0.93, 0.99), clamp(glass.level, 0.0, 1.0));
  let rgb = mix(source.rgb, tint, band * clamp(glass.strength, 0.0, 1.0));
  let alpha = clamp(glass.fillTop / 100.0, 0.0, 1.0);
  return vec4f(rgb * alpha, alpha);
}
`

export class WebGpuGlassSurface implements GlassSurface {
  private canvas: HTMLCanvasElement | null = null
  private device: GPUDevice | null = null
  private context: GPUCanvasContext | null = null
  private pipeline: GPURenderPipeline | null = null
  private uniformBuffer: GPUBuffer | null = null
  private bindGroup: GPUBindGroup | null = null
  private sourceTexture: GPUTexture | null = null
  private sampler: GPUSampler | null = null
  private params: GlassParams = { ...GLASS_DOCK_PARAMS }
  private frozen = false
  private destroyed = false
  private frame = 0
  /** setup 结果：false 表示 device/context/管线任一环节失败，调用方应回落旧路径。 */
  ready: Promise<boolean> = Promise.resolve(false)

  mount(canvas: HTMLCanvasElement): void {
    if (this.destroyed || this.canvas) return
    this.canvas = canvas
    this.ready = this.setup(canvas)
      .catch(() => false)
      .then((ok) => {
        if (!ok) this.destroy()
        return ok
      })
  }

  setParams(params: Partial<GlassParams>): void {
    this.params = { ...this.params, ...params }
    this.writeUniforms()
    this.requestFrame()
  }

  setFrozen(paused: boolean): void {
    this.frozen = paused
    if (!paused) this.requestFrame()
  }

  resize(width: number, height: number, dpr: number): void {
    const canvas = this.canvas
    if (!canvas) return
    // 移动端 dpr 3 时整屏纹理已经够大，骨架阶段封顶 2，避免无谓的像素开销。
    const scale = Math.min(2, Math.max(1, dpr))
    const pixelWidth = Math.max(1, Math.round(width * scale))
    const pixelHeight = Math.max(1, Math.round(height * scale))
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight
    this.requestFrame()
  }

  destroy(): void {
    this.destroyed = true
    if (this.frame !== 0) {
      cancelAnimationFrame(this.frame)
      this.frame = 0
    }
    this.context?.unconfigure()
    this.context = null
    this.sourceTexture?.destroy()
    this.sourceTexture = null
    this.sampler = null
    this.uniformBuffer?.destroy()
    this.uniformBuffer = null
    this.bindGroup = null
    this.pipeline = null
    this.device = null
    this.canvas = null
  }

  private async setup(canvas: HTMLCanvasElement): Promise<boolean> {
    const device = await getSharedDevice()
    if (!device || this.destroyed || this.canvas !== canvas) return false
    this.device = device
    const context = canvas.getContext('webgpu') as GPUCanvasContext | null
    if (!context) return false
    this.context = context
    context.configure({ device, format: 'bgra8unorm', alphaMode: 'premultiplied' })
    this.createPlaceholderTexture(device)
    this.createUniformBuffer(device)
    this.createPipeline(device)
    this.ensureBindGroup(device)
    this.writeUniforms()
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
    // R1 的源纹理就是这一颗浅灰蓝占位像素；R2 换成整张底图。
    device.queue.writeTexture(
      { texture },
      new Uint8Array([196, 208, 220, 255]),
      { bytesPerRow: 4 },
      { width: 1, height: 1 }
    )
    this.sourceTexture = texture
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
  }

  private createUniformBuffer(device: GPUDevice): void {
    if (this.uniformBuffer) return
    this.uniformBuffer = device.createBuffer({ size: UNIFORM_SIZE, usage: BUFFER_USAGE_UNIFORM })
  }

  private createPipeline(device: GPUDevice): void {
    if (this.pipeline) return
    const module = device.createShaderModule({ code: GLASS_WGSL })
    this.pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs_main' },
      fragment: {
        module,
        entryPoint: 'fs_main',
        targets: [{ format: 'bgra8unorm' }]
      },
      primitive: { topology: 'triangle-strip' }
    })
  }

  private ensureBindGroup(device: GPUDevice): void {
    if (this.bindGroup || !this.pipeline || !this.sourceTexture || !this.sampler || !this.uniformBuffer) return
    this.bindGroup = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.sourceTexture.createView() },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: { buffer: this.uniformBuffer } }
      ]
    })
  }

  private writeUniforms(): void {
    const device = this.device
    const buffer = this.uniformBuffer
    if (!device || !buffer) return
    const params = this.params
    const data = new Float32Array([
      params.fillTop,
      params.fillBottom,
      params.rim,
      params.grain,
      params.refractStrength,
      params.refractWidth,
      // R1 只有 webgpu 一档走到这里；css/flat 由各自的实现负责，不走这个 uniform。
      1,
      0
    ])
    device.queue.writeBuffer(buffer, 0, data)
  }

  private requestFrame(): void {
    if (this.destroyed || this.frozen || this.frame !== 0) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.render()
    })
  }

  private render(): void {
    const device = this.device
    const context = this.context
    const pipeline = this.pipeline
    if (!device || !context || !pipeline) return
    this.ensureBindGroup(device)
    const bindGroup = this.bindGroup
    if (!bindGroup) return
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
    pass.draw(4)
    pass.end()
    device.queue.submit([encoder.finish()])
  }
}
