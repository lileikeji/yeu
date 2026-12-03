import { getSharedDevice, hasWebGpu } from '../device'
import { buildLinesVertices, buildPinVertices, findPinCenters, matchPinCenters, parseHex, samplePinPresence, samplePointPresence, LINE_VERTEX_STRIDE, PIN_VERTEX_STRIDE, type PinSample, type PointSample } from './geometry'
import type { PinInstance, ScreenPoint } from './levels'
import { LINE_COLOR, LINE_WIDTH, PIN_COLOR, PIN_RADIUS, pinsForColor } from './levels'

/**
 * WebGPU 覆盖物管线（webgpu.md §5）：透明 canvas 上画屏幕空间折线与圆图钉。
 *
 * 只在视口变化时重画（静止零帧）；命中测试在 CPU 做。readPins() 用同一套管线把
 * 当前场景渲染到离屏纹理并读回像素，N1② 的「实际位置」只认这条 GPU readback。
 */
const MARGIN = 240
const SHADER = `
struct Size { width: f32, height: f32, offsetX: f32, offsetY: f32 };
@group(0) @binding(0) var<uniform> size: Size;

struct PinOut {
  @builtin(position) pos: vec4f,
  @location(0) local: vec2f,
  @location(1) color: vec3f,
};

@vertex
fn pinVs(
  @location(0) position: vec2f,
  @location(1) local: vec2f,
  @location(2) color: vec3f
) -> PinOut {
  var out: PinOut;
  out.pos = vec4f((position.x + size.offsetX) / size.width * 2.0 - 1.0, 1.0 - (position.y + size.offsetY) / size.height * 2.0, 0.0, 1.0);
  out.local = local;
  out.color = color;
  return out;
}

@fragment
fn pinFs(in: PinOut) -> @location(0) vec4f {
  let distance = length(in.local);
  if (distance > 1.0) { discard; }
  return vec4f(in.color, 1.0 - smoothstep(0.9, 1.0, distance));
}

struct SolidOut {
  @builtin(position) pos: vec4f,
  @location(0) color: vec3f,
};

@vertex
fn solidVs(@location(0) position: vec2f, @location(1) color: vec3f) -> SolidOut {
  var out: SolidOut;
  out.pos = vec4f((position.x + size.offsetX) / size.width * 2.0 - 1.0, 1.0 - (position.y + size.offsetY) / size.height * 2.0, 0.0, 1.0);
  out.color = color;
  return out;
}

@fragment
fn solidFs(in: SolidOut) -> @location(0) vec4f {
  return vec4f(in.color, 1.0);
}
`

interface PipelineSet {
  pins: GPURenderPipeline
  line: GPURenderPipeline
}

export interface OverlayReadback {
  expected: PinInstance[]
  actual: Array<PinInstance | null>
  width: number
  height: number
  margin: number
}

/** 全量内容签名：颜色与全部坐标都进哈希，字符数相同但内容不同也不会误跳过。 */
function sceneSignature(pins: readonly PinInstance[], lines: readonly (readonly ScreenPoint[])[]): string {
  let hash = 0x811c9dc5
  const feed = (text: string): void => {
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index)
      hash = Math.imul(hash, 0x01000193)
    }
  }
  for (const pin of pins) feed(pin.id + ',' + pin.x.toFixed(2) + ',' + pin.y.toFixed(2) + ',' + (pin.color ?? ''))
  feed('|')
  for (const line of lines) {
    feed(String(line.length) + ':')
    for (const point of line) feed(point.x.toFixed(1) + ',' + point.y.toFixed(1) + ';')
  }
  return pins.length + ':' + lines.length + ':' + (hash >>> 0).toString(16)
}

export class OverlayRenderer {
  /** device lost 时通知宿主，避免页面仍把 data 属性当 webgpu。 */
  onLost: (() => void) | null = null
  private canvas: HTMLCanvasElement | null = null
  private context: GPUCanvasContext | null = null
  private device: GPUDevice | null = null

  private pipelines = new Map<GPUTextureFormat, PipelineSet>()
  private uniform: GPUBuffer | null = null
  private pinBuffer: GPUBuffer | null = null
  private lineBuffer: GPUBuffer | null = null
  private canvasFormat: GPUTextureFormat = 'rgba8unorm'
  private width = 1
  private height = 1
  private dpr = 1
  private pins: PinInstance[] = []
  private lines: ScreenPoint[][] = []
  private pinVertexCount = 0
  private lineVertexCount = 0
  private signature = ''
  private disposed = false
  /** device lost 之后置位：ready 变 false，所有提交入口直接返回。 */
  private deviceLost = false

  /** readback 专用图钉顶点缓冲：与显示用的 pinBuffer 分开，readPins() 不再改写画面。 */
  private readPinBuffer: GPUBuffer | null = null

  private readTexture: GPUTexture | null = null
  private readBuffer: GPUBuffer | null = null
  private readWidth = 0
  private readHeight = 0
  private readBytesPerRow = 0
  private readQueue: Promise<unknown> = Promise.resolve()

  /** 一次性抓取真实画布：同帧内的多路采样共用同一份像素，避免反复取纹理读到空帧。 */
  private frame: { data: Uint8Array, width: number, height: number, scale: number } | null = null

  async mount(canvas: HTMLCanvasElement): Promise<void> {
    if (!hasWebGpu()) return
    this.canvas = canvas
    const device = await getSharedDevice()
    if (!device || this.disposed) return
    this.device = device
    this.deviceLost = false
    // device lost 后立刻退场：继续向 lost device 提交只会永久空白。
    void device.lost.then(() => {
      if (this.device === device) this.handleDeviceLost()
    })
    const context = canvas.getContext('webgpu') as GPUCanvasContext | null
    if (!context) return
    this.context = context
    this.canvasFormat = navigator.gpu.getPreferredCanvasFormat()
    context.configure({ device, format: this.canvasFormat, alphaMode: 'premultiplied' })
    this.pipelineFor(this.canvasFormat)
    this.uniform = device.createBuffer({ size: 16, usage: 0x40 | 0x8 })
    this.resize(canvas.clientWidth || 1, canvas.clientHeight || 1, window.devicePixelRatio || 1)
    // mount 前 setScene 可能已按签名跳过；挂载完成后强制补一次上传与绘制。
    this.signature = ''
    this.upload()
    this.drawCanvas()
  }

  get ready(): boolean {
    return this.device !== null && this.context !== null && !this.deviceLost
  }

  get pinPositions(): readonly PinInstance[] {
    return this.pins
  }

  get debugStats(): { pins: number, vertices: number, lines: number, width: number, height: number, dpr: number, ready: boolean, lost: boolean } {
    return { pins: this.pins.length, vertices: this.pinVertexCount, lines: this.lineVertexCount, width: this.width, height: this.height, dpr: this.dpr, ready: this.ready, lost: this.deviceLost }
  }

  /** 图钉与折线都是地图容器 CSS 坐标；内容（含颜色）没变就不重画（静止零帧）。 */
  setScene(pins: readonly PinInstance[], lines: readonly (readonly ScreenPoint[])[]): void {
    const signature = sceneSignature(pins, lines)
    this.pins = pins.map(pin => ({ ...pin }))
    this.lines = lines.map(line => line.map(point => ({ ...point })))
    if (signature === this.signature) return
    this.signature = signature
    this.upload()
    this.drawCanvas()
  }

  resize(width: number, height: number, dpr: number): void {
    if (!this.device || !this.canvas) return
    const w = Math.max(1, Math.round(width))
    const h = Math.max(1, Math.round(height))
    if (w === this.width && h === this.height && dpr === this.dpr) return
    this.width = w
    this.height = h
    this.dpr = dpr
    this.canvas.width = Math.max(1, Math.round(w * dpr))
    this.canvas.height = Math.max(1, Math.round(h * dpr))
    this.drawCanvas()
  }

  /** 强制重画一次（N1① 的 burst 用）。 */
  invalidate(): void {
    this.upload()
    this.drawCanvas()
  }

  /** GPU readback：同一套管线渲染到离屏纹理，扫描图钉色连通域质心。 */
  readPins(color: string = PIN_COLOR): Promise<OverlayReadback> {
    const expected = pinsForColor(this.pins, color)
    const run = () => this.readPinsNow(expected, color)
    const next = this.readQueue.then(run, run)
    this.readQueue = next.catch(() => undefined)
    return next
  }

  /** 抓取一次真实画布的像素；同一轮采样共用它，避免第二次取纹理读到空帧。 */
  private async ensureFrame(): Promise<{ data: Uint8Array, width: number, height: number, scale: number } | null> {
    if (this.frame && this.canvas && this.frame.width === this.canvas.width && this.frame.height === this.canvas.height) return this.frame
    if (!this.canvas) return null
    this.drawCanvas()
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const surface = new OffscreenCanvas(this.canvas.width, this.canvas.height)
    const context = surface.getContext('2d')
    if (!context) return null
    context.drawImage(this.canvas, 0, 0)
    const image = context.getImageData(0, 0, surface.width, surface.height)
    this.frame = {
      data: new Uint8Array(image.data.buffer),
      width: surface.width,
      height: surface.height,
      scale: this.width > 0 ? surface.width / this.width : 1
    }
    return this.frame
  }

  /** 抓一张新帧并缓存；采样前调用一次，之后 samplePins / samplePoints / readVisible 都读这份像素。 */
  async captureFrame(): Promise<boolean> {
    this.frame = null
    return Boolean(await this.ensureFrame())
  }

  /** 释放抓帧缓存，下一次采样重新取帧。 */
  clearFrame(): void {
    this.frame = null
  }

  /** 可见 canvas 采样：读用户实际看到的那张画布，证明 GPU 画出来的图钉就在期望位置。 */
  async readVisible(color: string = PIN_COLOR): Promise<OverlayReadback> {
    const expected = pinsForColor(this.pins, color)
    const empty = { expected, actual: expected.map(() => null), width: this.width, height: this.height, margin: 0 }
    const frame = await this.ensureFrame()
    if (!frame) return empty
    const centers = findPinCenters(frame.data, frame.width, frame.height, color, 12, 24)
      .map(center => ({ ...center, x: (center.x + 0.5) / frame.scale, y: (center.y + 0.5) / frame.scale }))
    return { expected, actual: matchPinCenters(expected, centers, 30), width: this.width, height: this.height, margin: 0 }
  }

  /** 逐枚图钉采样真实 canvas：圆心 + 半径环命中，密集重叠时不会像连通域那样合并。 */
  async samplePins(color: string = PIN_COLOR): Promise<PinSample[]> {
    const expected = pinsForColor(this.pins, color)
    const empty = expected.map(pin => ({ id: String(pin.id), visible: false, centerHit: false, ringHits: 0, nearest: null, x: null, y: null }))
    const frame = await this.ensureFrame()
    if (!frame) return empty
    return samplePinPresence(frame.data, frame.width, frame.height, expected, frame.scale, color)
  }

  /** 折线按期望点邻域采样真实 canvas，证明线确实画在这些点上。 */
  async samplePoints(points: readonly { id: string, x: number, y: number }[], color: string = LINE_COLOR): Promise<PointSample[]> {
    const empty = points.map(point => ({ id: point.id, visible: false, distance: null, x: null, y: null }))
    const frame = await this.ensureFrame()
    if (!frame) return empty
    return samplePointPresence(frame.data, frame.width, frame.height, points, frame.scale, color)
  }

  /** 诊断：统计真实 canvas 的非透明像素与包围盒。 */
  async canvasStats(): Promise<{ count: number, minX: number, minY: number, maxX: number, maxY: number } | null> {
    const frame = await this.ensureFrame()
    if (!frame) return null
    let count = 0
    let minX = frame.width
    let minY = frame.height
    let maxX = -1
    let maxY = -1
    for (let y = 0; y < frame.height; y += 1) {
      for (let x = 0; x < frame.width; x += 1) {
        if (frame.data[(y * frame.width + x) * 4 + 3]! > 0) {
          count += 1
          if (x < minX) minX = x
          if (y < minY) minY = y
          if (x > maxX) maxX = x
          if (y > maxY) maxY = y
        }
      }
    }
    return { count, minX, minY, maxX, maxY }
  }

  /** 诊断：读取 canvas 上某个 CSS 坐标的像素，返回 5×5 邻域 RGBA 与命中数。 */
  async pixelAt(x: number, y: number, color: string = PIN_COLOR): Promise<{ x: number, y: number, scale: number, center: number[], hits: number, samples: number[][] } | null> {
    const frame = await this.ensureFrame()
    if (!frame) return null
    const [cr, cg, cb] = parseHex(color)
    const tr = Math.round(cr * 255)
    const tg = Math.round(cg * 255)
    const tb = Math.round(cb * 255)
    const px = Math.round(x * frame.scale)
    const py = Math.round(y * frame.scale)
    const samples: number[][] = []
    let hits = 0
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        const sx = px + dx
        const sy = py + dy
        const inside = sx >= 0 && sy >= 0 && sx < frame.width && sy < frame.height
        const rgba = inside
          ? [frame.data[(sy * frame.width + sx) * 4]!, frame.data[(sy * frame.width + sx) * 4 + 1]!, frame.data[(sy * frame.width + sx) * 4 + 2]!, frame.data[(sy * frame.width + sx) * 4 + 3]!]
          : [0, 0, 0, 0]
        samples.push(rgba)
        if (rgba[3]! >= 200 && Math.abs(rgba[0]! - tr) <= 12 && Math.abs(rgba[1]! - tg) <= 12 && Math.abs(rgba[2]! - tb) <= 12) hits += 1
      }
    }
    return { x: px, y: py, scale: frame.scale, center: samples[12]!, hits, samples }
  }

  destroy(): void {
    this.disposed = true
    const canvas = this.canvas
    this.readTexture?.destroy()
    this.readBuffer?.destroy()
    this.readPinBuffer?.destroy()
    this.pinBuffer?.destroy()
    this.lineBuffer?.destroy()
    this.uniform?.destroy()
    this.context?.unconfigure()
    this.readTexture = null
    this.readBuffer = null
    this.readPinBuffer = null
    this.pinBuffer = null
    this.lineBuffer = null
    this.uniform = null
    this.context = null
    this.device = null
    this.canvas = null
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
  }

  private pipelineFor(format: GPUTextureFormat): PipelineSet {
    const cached = this.pipelines.get(format)
    if (cached) return cached
    const device = this.device!
    const module = device.createShaderModule({ code: SHADER })
    const pins: GPURenderPipelineDescriptor = {
      layout: 'auto',
      vertex: {
        module,
        entryPoint: 'pinVs',
        buffers: [{
          arrayStride: PIN_VERTEX_STRIDE * 4,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x2' },
            { shaderLocation: 1, offset: 8, format: 'float32x2' },
            { shaderLocation: 2, offset: 16, format: 'float32x3' }
          ]
        }]
      },
      fragment: { module, entryPoint: 'pinFs', targets: [{ format, blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
      } }] },
      primitive: { topology: 'triangle-list' }
    }
    const line: GPURenderPipelineDescriptor = {
      layout: 'auto',
      vertex: {
        module,
        entryPoint: 'solidVs',
        buffers: [{
          arrayStride: LINE_VERTEX_STRIDE * 4,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x2' },
            { shaderLocation: 1, offset: 8, format: 'float32x3' }
          ]
        }]
      },
      fragment: { module, entryPoint: 'solidFs', targets: [{ format, blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
      } }] },
      primitive: { topology: 'triangle-list' }
    }
    const set = { pins: device.createRenderPipeline(pins), line: device.createRenderPipeline(line) }
    this.pipelines.set(format, set)
    return set
  }

  private upload(pins: readonly PinInstance[] = this.pins): void {
    const device = this.device
    if (!device) return
    const pinData = buildPinVertices(pins, PIN_RADIUS, PIN_COLOR)
    const lineData = buildLinesVertices(this.lines, LINE_WIDTH, LINE_COLOR)
    this.pinVertexCount = pinData.length / PIN_VERTEX_STRIDE
    this.lineVertexCount = lineData.length / LINE_VERTEX_STRIDE
    if (!this.pinBuffer || this.pinBuffer.size < pinData.byteLength) {
      this.pinBuffer?.destroy()
      this.pinBuffer = null
      if (pinData.byteLength) this.pinBuffer = device.createBuffer({ size: pinData.byteLength, usage: 0x20 | 0x8 })
    }
    if (!this.lineBuffer || this.lineBuffer.size < lineData.byteLength) {
      this.lineBuffer?.destroy()
      this.lineBuffer = null
      if (lineData.byteLength) this.lineBuffer = device.createBuffer({ size: lineData.byteLength, usage: 0x20 | 0x8 })
    }
    if (pinData.byteLength) device.queue.writeBuffer(this.pinBuffer!, 0, pinData)
    if (lineData.byteLength) device.queue.writeBuffer(this.lineBuffer!, 0, lineData)
  }

  private encode(
    view: GPUTextureView,
    width: number,
    height: number,
    offsetX: number,
    format: GPUTextureFormat,
    pins: { buffer: GPUBuffer | null, count: number } = {
      buffer: this.pinBuffer,
      count: this.pinVertexCount
    }
  ): GPUCommandEncoder {
    const device = this.device!
    device.queue.writeBuffer(this.uniform!, 0, new Float32Array([width, height, offsetX, 0]))
    const set = this.pipelineFor(format)
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view, loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 0 }, storeOp: 'store' }]
    })
    if (this.lineBuffer) {
      pass.setPipeline(set.line)
      pass.setBindGroup(0, device.createBindGroup({
        layout: set.line.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: this.uniform! } }]
      }))
      pass.setVertexBuffer(0, this.lineBuffer)
      pass.draw(this.lineVertexCount)
    }
    if (pins.buffer) {
      pass.setPipeline(set.pins)
      pass.setBindGroup(0, device.createBindGroup({
        layout: set.pins.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: this.uniform! } }]
      }))
      pass.setVertexBuffer(0, pins.buffer)
      pass.draw(pins.count)
    }
    pass.end()
    return encoder
  }

  /** device 丢失：停掉后续提交，宿主重建 renderer 前 ready 恒 false。 */
  private handleDeviceLost(): void {
    this.deviceLost = true
    this.context = null
    this.device = null
    this.onLost?.()
  }

  private drawCanvas(): void {
    if (!this.device || !this.context) return
    const encoder = this.encode(this.context.getCurrentTexture().createView(), this.width, this.height, 0, this.canvasFormat)
    this.device.queue.submit([encoder.finish()])
  }

  private ensureReadTarget(width: number, height: number): void {
    const device = this.device!
    if (this.readTexture && this.readWidth === width && this.readHeight === height) return
    this.readTexture?.destroy()
    this.readBuffer?.destroy()
    this.readWidth = width
    this.readHeight = height
    this.readBytesPerRow = Math.ceil((width * 4) / 256) * 256
    this.readTexture = device.createTexture({
      size: { width, height },
      format: 'rgba8unorm',
      usage: 0x10 | 0x1
    })
    this.readBuffer = device.createBuffer({
      size: this.readBytesPerRow * height,
      usage: 0x1 | 0x8
    })
  }

  private async readPinsNow(expected: PinInstance[], color: string): Promise<OverlayReadback> {
    const device = this.device
    if (!device || !this.uniform) return { expected, actual: expected.map(() => null), width: this.width, height: this.height, margin: MARGIN }
    const width = this.width + MARGIN * 2
    const height = this.height
    this.ensureReadTarget(width, height)
    // 用调用开始时的快照画到独立缓冲：显示用的 pinBuffer 不能被 readback 改写，
    // 否则之后的 drawCanvas()/readVisible() 会拿 POI 子集冒充整张场景。
    const pinData = buildPinVertices(expected, PIN_RADIUS, color)
    if (pinData.byteLength) {
      if (!this.readPinBuffer || this.readPinBuffer.size < pinData.byteLength) {
        this.readPinBuffer?.destroy()
        this.readPinBuffer = device.createBuffer({ size: pinData.byteLength, usage: 0x20 | 0x8 })
      }
      device.queue.writeBuffer(this.readPinBuffer, 0, pinData)
    }
    const encoder = this.encode(this.readTexture!.createView(), width, height, MARGIN, 'rgba8unorm', {
      buffer: this.readPinBuffer,
      count: pinData.length / PIN_VERTEX_STRIDE
    })
    encoder.copyTextureToBuffer(
      { texture: this.readTexture! },
      { buffer: this.readBuffer!, bytesPerRow: this.readBytesPerRow },
      { width, height }
    )
    device.queue.submit([encoder.finish()])
    await this.readBuffer!.mapAsync(0x1)
    const padded = new Uint8Array(this.readBuffer!.getMappedRange())
    const pixels = new Uint8Array(width * height * 4)
    for (let y = 0; y < height; y += 1) {
      const rowStart = y * this.readBytesPerRow
      pixels.set(padded.subarray(rowStart, rowStart + width * 4), y * width * 4)
    }
    this.readBuffer!.unmap()
    const centers = findPinCenters(pixels, width, height, color, 12, 24)
      // findPinCenters 返回纹素索引；连续坐标取像素中心，补 +0.5 消除系统性 -0.5px 偏置。
      .map(center => ({ ...center, x: center.x + 0.5 - MARGIN, y: center.y + 0.5 - MARGIN }))
    const actual = matchPinCenters(expected, centers, 30)
    return { expected, actual, width: this.width, height: this.height, margin: MARGIN }
  }
}
