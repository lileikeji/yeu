/**
 * T-043 R1/R2/R3：WebGPU 玻璃骨架、局部 bbox 上传、过渡期上传冻结与探针守门。
 *
 * 只断言 R1 的接线契约：档位、回落、接口方法、管线骨架、调度行为、地图页默认 old。
 * 真实 GPU 渲染由 L3 手工/Playwright 验证，这里不 mock WebGPU。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { GLASS_LEVELS, resolveGlassLevel, selectGlassLevel } from '../app/gpu/glass/surface'
import { UNIFORM_SIZE, WebGpuGlassSurface, packTargetUniformData } from '../app/gpu/glass/webgpu'
import {
  GLASS_UPLOAD_INTERVAL_MS,
  GLASS_UPLOAD_SCALE,
  collectGlassQuads,
  computeGlassBBox,
  intersectGlassRect,
  midSoftSizeFor,
  resolveSurfaceRgb,
  softSizeFor,
  glassBBoxPad
} from '../app/gpu/glass/map-refraction'
import { collectGlassQuads as collectWebGlGlassQuads } from '../app/composables/useMapGlassRefraction'
import { parseMapDevQuery } from '../map/core/dev-probe'

const read = (path: string): string => readFileSync(resolve(path), 'utf8')

test('GLASS_LEVELS 增列 webgpu，CSS/flat 顺序不变', () => {
  assert.deepEqual([...GLASS_LEVELS], ['css', 'flat', 'webgpu'])
})

test('没有 navigator.gpu 时 WebGPU 档回落 css', async () => {
  // Node 没有 WebGPU 入口：两个选择函数都必须回落，而不是硬闯。
  assert.equal(selectGlassLevel('webgpu'), 'css')
  assert.equal(await resolveGlassLevel('webgpu'), 'css')
  // 明确请求 css/flat 时不被改写。
  assert.equal(selectGlassLevel('flat'), 'flat')
  assert.equal(selectGlassLevel('css'), 'css')
})

test('webgpu.ts 实现 GlassSurface 的五个方法', () => {
  const proto = WebGpuGlassSurface.prototype
  for (const method of ['mount', 'setParams', 'setFrozen', 'resize', 'destroy'] as const) {
    assert.equal(typeof proto[method], 'function', '缺少 ' + method)
  }
})

test('webgpu.ts 走共享 device 与全屏 quad 骨架', () => {
  const source = read('app/gpu/glass/webgpu.ts')
  assert.match(source, /getSharedDevice\(\)/)
  assert.match(source, /texture_2d<f32>/)
  assert.match(source, /pass\.draw\(4, quads\.length\)/)
  // R2：只传 bbox，并从 bbox UV 还原全屏 UV。
  assert.match(source, /copyExternalImageToTexture/)
  assert.match(source, /computeGlassBBox/)
  assert.match(source, /bbox\.xy/)
  assert.match(source, /halfTexel/)
  assert.match(source, /lastUploadAt.*GLASS_UPLOAD_INTERVAL_MS/)
  // R3：过渡期只冻结上传；纹理按桶分配，采样时缩回 capture 区域。
  assert.ok(source.includes('private uploadFrozen = false'))
  assert.ok(source.includes('!this.uploadFrozen && now - this.lastUploadAt >= GLASS_UPLOAD_INTERVAL_MS'))
  assert.ok(source.includes('const TEXTURE_BUCKET = 64'))
  assert.ok(source.includes('data[14] = this.captureWidth / Math.max(1, this.textureWidth)'))
  assert.ok(source.includes('let texScale = globals.tex.zw'))
  // discard 必须在所有 textureSample 之后，否则采样落在非统一控制流里。
  assert.ok(source.indexOf('if (inside <= 0.002)') > source.lastIndexOf('textureSample('))
  // 软纹理必须走整帧缩略图：bbox 先裁后缩会把亚像素相位带进上采样，面板整片偏色。
  assert.match(source, /textureSample\(softTexture, sourceSampler, clamp\(vec2f\(uvFull\.x, 1\.0 - uvFull\.y\)/)
  assert.ok(!source.includes('dataset.glassQuads'))
  const capture = read('app/gpu/glass/map-refraction.ts')
  assert.match(capture, /fullContext\.drawImage\(source, 0, 0, fullWidth, fullHeight\)/)
  assert.match(capture, /soft: \{ canvas: this\.softCanvas, width: softWidth, height: softHeight \}/)
  // 预乘输出必须钳到 [0,1]：超范围颜色会被合成器当透明，R2 实测过。
  assert.match(source, /clamp\(col, vec3f\(0\.0\), vec3f\(1\.0\)\) \* alpha, alpha/)
})

test('pending 纹理安装时提交分配帧 bbox，不再用安装帧覆盖', () => {
  const source = read('app/gpu/glass/webgpu.ts')
  assert.match(source, /bbox\?: GlassBBox/)
  assert.match(source, /if \(pending\.bbox\) this\.uploadedBBox = pending\.bbox/)
  assert.match(source, /private upload\(capture: GlassCapture, bbox: GlassBBox\): boolean/)
  assert.match(source, /if \(capture\) this\.upload\(capture, bbox\)/)
  // soft 是整帧缩略图，上传不带 bbox，安装时也不能顺手改 uploadedBBox。
  assert.match(source, /this\.uploadSoft\(capture\)/)
})

test('地图页玻璃段只认 dev 的显式 ?glass，缺省自动择优', () => {
  const page = read('app/pages/map/index.vue')
  assert.match(page, /const glassDevOverride = computed<GlassDevOverride>\(\(\) =>/)
  assert.match(page, /resolveGlassIntentDecision\(\{[\s\S]*?rolloutVariant: glassRollout\.variant,[\s\S]*?supportsWebGpu: glassRollout\.supportsWebGpu/)
  assert.match(page, /import\('~\/gpu\/glass\/webgpu'\)/)
  // R2：挂载前注入底图源与目标提供者。
  assert.match(page, /surface\.setScene\(/)
  assert.match(page, /targets: resolveGlassTargets/)
  // 目标参数按液态玻璃均衡通透口径注册，含双浮钮与底栏互斥 target。
  assert.match(page, /push\('dock', glassChipsElement\.value, 0\.5, 2, 0\.25\)/)
  assert.match(page, /push\('sheet', mobileSheetElement\.value, 0\.008, 3, 0\.72, 0\.55, 'top', 26, 24, 0\.85, getSheetGlassRect\)/)
  assert.match(page, /push\('float-left', floatLeftElement\.value, 0\.5, 2\.2, 0\.62, 0\.72, 'all', 22, 0, 0\.88\)/)
  assert.match(page, /push\('float-right', floatRightElement\.value, 0\.5, 2\.2, 0\.62, 0\.72, 'all', 22, 0, 0\.88\)/)
  assert.match(page, /push\('map-dock', panelElement\('map-dock'\), 0\.24, 2\.2, 0\.74, 0\.55, 'all', 24, 0, 0\.8\)/)
  assert.match(page, /push\('pin', pinPopoverElement\.value\?\.rootElement \?\? null, 0\.055, 2\.2, 0\.16, 1, 'all', 14\)/)
  assert.match(page, /push\('display-settings', panelElement\('display-settings'\), 0\.1, 1\.4, 0\.72, 0\.55, 'top', 8, 24, 0\.85\)/)
  assert.match(read('app/components/map/DisplaySettingsPanel.vue'), /data-glass-target="display-settings"/)
  assert.match(read('app/components/map/DisplaySettingsPanel.vue'), /top-\[calc\(env\(safe-area-inset-top\)\+58px\)\]/)
  assert.match(read('app/gpu/glass/webgpu.ts'), /setAttribute\('data-glass-quads'/)
  assert.match(read('app/composables/useMapGlassRefraction.ts'), /canvas\.dataset\.glassCanvas = 'webgl2'/)
  assert.match(read('app/composables/useMapGlassRefraction.ts'), /setAttribute\('data-glass-quads'/)
  assert.match(page, /detach: detachMapGlass/)
  assert.match(page, /detachMapGlass\(\)/)
  assert.match(page, /shouldRequestWebGpuGlass\(\{/)
  const intent = read('app/gpu/glass/intent.ts')
  assert.match(intent, /if \(input\.devGlass === 'old' \|\| input\.devGlass === 'css'\) return false/)
  assert.match(intent, /if \(!input\.hasGpu\) return false/)
  assert.match(intent, /input\.rolloutVariant === 'webgpu' && Boolean\(input\.deviceId\)/)
  assert.match(read('app/gpu/glass/webgpu.ts'), /const previous = this\.softTexture/)
  assert.match(read('app/gpu/glass/webgpu.ts'), /let created: GPUTexture/)
  assert.match(read('app/gpu/glass/webgpu.ts'), /创建失败时保留旧纹理并停止采样/)
  assert.doesNotMatch(read('app/gpu/glass/webgpu.ts'), /texture\?\.destroy\(\)\r?\n\s*const width/)
  assert.doesNotMatch(read('app/gpu/glass/webgpu.ts'), /this\.softTexture\?\.destroy\(\)\r?\n\s*this\.softTexture = device\.createTexture/)
  assert.match(read('app/components/MapTransitPanel.vue'), /data-glass-target="transit-panel"/)
  assert.match(read('app/components/MapBusRoutePanel.vue'), /data-glass-target="bus-panel"/)
  // R3：引擎档位要能从 DOM 读出来，device.lost 重试上限 3，两张画布层级固定。
  assert.match(page, /:data-glass-engine="glassEngine"/)
  assert.match(page, /const glassEngine = computed<'css' \| 'webgl2' \| 'webgpu'>/)
  assert.ok(page.includes('const WEBGPU_GLASS_MAX_RETRIES = 3'))
  assert.ok(page.includes('function shouldMountWebGpuGlass('))
  assert.equal(page.includes('previousCanvas'), false)
  assert.ok(page.includes('canvas.style.zIndex = \'1\''))
  assert.ok(page.includes('canvas.dataset.glassCanvas = \'webgpu\''))
  assert.match(page, /\} catch \{\r?\n\s*destroyWebGpuGlass\(\)/)
  // 回落路径必须先复查挂载许可，避免 await 期间关玻璃后还把旧画布拉起来。
  assert.match(page, /if \(level !== 'webgpu'\) \{\r?\n\s*\/\/[^\n]*\r?\n\s*if \(!shouldMountWebGpuGlass\(layer\)\) return/)
  assert.match(page, /if \(!shouldMountWebGpuGlass\(layer\)\) return\r?\n\s*glassRollout\.reportFallback\('device-lost'\)/)
  assert.match(page, /if \(shouldMountWebGpuGlass\(layer\)\) \{\r?\n\s*glassRollout\.reportFallback\('create-failed'\)/)
  assert.match(page, /if \(shouldMountWebGpuGlass\(layer\)\) \{\r?\n\s*glassRollout\.reportFallback\('mount-error'\)/)
  // device.lost 重试计数不能在挂载成功时清零，否则每次都从 0 开始，上限失效。
  assert.doesNotMatch(page, /webGpuGlassReady\.value = true\r?\n\s*webGpuGlassRetries = 0/)
  // 参数白名单与缺省值仍由 dev-probe 解析，页面不自己发明参数。
  assert.equal(parseMapDevQuery('').glass, 'old')
  assert.equal(parseMapDevQuery('?glass=new').glass, 'new')
  assert.equal(parseMapDevQuery('?glass=webgpu').glass, 'old')
  // ?glass 只切引擎，必须从相机参数里剔除，避免把探针页锁死在 zoom 16。
  assert.ok(page.includes('params.delete(\'glass\')'))
  assert.ok(page.includes('MAP_DEV_CAMERA_LOCK_MS = 30000'))
})

test('webgpu.ts 管线与纹理失败只记诊断计数，旧纹理继续可用', () => {
  const source = read('app/gpu/glass/webgpu.ts')
  // 问题1：createRenderPipeline 可能返回无效句柄，改异步创建并由 validation scope 判定成败。
  assert.match(source, /await device\.createRenderPipelineAsync\(/)
  assert.doesNotMatch(source, /device\.createRenderPipeline\(/)
  assert.match(source, /device\.pushErrorScope\('validation'\)/)
  assert.match(source, /const validationError = await device\.popErrorScope\(\)/)
  // 问题2：新纹理先挂 pending，validation 通过才安装，旧纹理销毁在安装之后。
  assert.match(source, /this\.sourceTexture = pending\.texture[\s\S]{0,400}pending\.previous\?\.destroy\(\)/)
  assert.match(source, /this\.failures\.sourceTexture \+= 1/)
  assert.match(source, /this\.failures\.softTexture \+= 1/)
  assert.match(source, /readFailureCounts\(\): Readonly<\{ pipeline: number, sourceTexture: number, softTexture: number \}>/)
})

test('玻璃目标带稳定 id，交通/叮叮车按视图替换 sheet', () => {
  const page = read('app/pages/map/index.vue')
  const surface = read('app/composables/useMapGlassRefraction.ts')
  // id 是探针与回执的点名依据，不能只靠数组下标。
  assert.match(surface, /id: string\r?\n\s*element: HTMLElement/)
  assert.match(page, /const panelElement = \(id: string\): HTMLElement \| null =>/)
  assert.match(page, /document\.querySelector<HTMLElement>\(`\[data-glass-target="\$\{id\}"\]`\)/)
  assert.match(page, /mapSheetView\.value === 'transit'/)
  assert.match(page, /mapSheetView\.value === 'bus'/)
  assert.match(page, /push\('transit-panel', mobileSheetElement\.value, 0\.008, 3, 0\.72, 0\.55, 'top', 26, 24, 0\.85, getSheetGlassRect\)/)
  assert.match(page, /push\('bus-panel', mobileSheetElement\.value, 0\.008, 3, 0\.72, 0\.55, 'top', 26, 24, 0\.85, getSheetGlassRect\)/)
  // 探针从 dev 查询参数直达指定面板，生产构建里恒为 null。
  assert.match(page, /const glassPanelParam = import\.meta\.dev && import\.meta\.client/)
  assert.match(page, /displaySettingsOpen = ref\(false\)/)
  assert.match(page, /onMounted\(\(\) => \{\s*if \(glassPanelParam === 'display'\) displaySettingsOpen\.value = true/)
  assert.match(page, /mapSheetView\.value = glassPanelParam/)
  // 面板必须出现在引擎 target 列表里，探针据此区分「已注册」与「只有 DOM」。
  assert.match(page, /const signature = targets\.map\(target => target\.id\)\.join\(','\)/)
  assert.match(page, /workspace\.setAttribute\('data-glass-targets', signature\)/)
  assert.match(page, /else workspace\.removeAttribute\('data-glass-targets'\)/)
  // css 档只在 dev 强制，用来给面板提供「改造前 CSS」基线。
  assert.match(page, /function isGlassCssForced\(\): boolean/)
  assert.match(page, /return import\.meta\.dev && glassDevOverride\.value === 'css'/)
  assert.match(page, /shouldRequestWebGpuGlass\(\{/)
  assert.doesNotMatch(page, /glass-engine-preference=|glass-web-gpu-supported=/)
  assert.match(page, /:glass-engine="glassEngine"/)
  // 引擎档必须摘掉 DOM backdrop，否则玻璃 quad 与 CSS 双绘。
  assert.match(read('app/components/map/DisplaySettingsPanel.vue'), /glassRefracting\s*\?\s*'bg-transparent backdrop-blur-none'/)
  assert.match(read('app/components/map/DisplaySettingsPanel.vue'), /'bg-\[color-mix\(in_srgb,var\(--surface\)_62%,transparent\)\] backdrop-blur-\[12px\] backdrop-saturate-115'/)
  assert.match(read('app/components/MapTransitPanel.vue'), /glassRefracting \? '' : 'backdrop-blur-\[3px\]'/)
  assert.doesNotMatch(read('app/components/MapBusRoutePanel.vue'), /glassEngine/)
})

function roundBBox(box: { left: number, top: number, width: number, height: number } | null): { left: number, top: number, width: number, height: number } | null {
  return box && { left: Math.round(box.left), top: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height) }
}

function fakeElement(rect: { left: number, top: number, width: number, height: number }): HTMLElement {
  return { getBoundingClientRect: () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top, toJSON: () => ({}) }) } as unknown as HTMLElement
}

test('目标量成左下原点矩形，radiusPx 与 band 原样带出', () => {
  const quads = collectGlassQuads([
    { element: fakeElement({ left: 20, top: 700, width: 350, height: 100 }), radius: 0.008, radiusPx: 26, strengthMul: 3, frost: 1, rim: 0, bandEdges: 'top', band: 16 }
  ], { left: 0, top: 0, width: 390, height: 844 })
  assert.equal(quads.length, 1)
  const quad = quads[0]!
  assert.equal(quad.x, 20 / 390)
  assert.equal(quad.y, 1 - 800 / 844)
  assert.equal(quad.w, 350 / 390)
  assert.equal(quad.h, 100 / 844)
  assert.equal(quad.radius, 26 / 100)
  assert.equal(quad.radiusPx, 26)
  assert.equal(quad.band, 16)
  assert.equal(quad.bandEdges, 'top')
})

test('bbox 取并集、按 blur/strength 外扩并裁到视口', () => {
  const quads = collectGlassQuads([
    { element: fakeElement({ left: 20, top: 700, width: 350, height: 100 }), radius: 0.5, strengthMul: 2, frost: 0.25, rim: 1 },
    { element: fakeElement({ left: 300, top: 20, width: 80, height: 60 }), radius: 0.055, radiusPx: 14, strengthMul: 2.2, frost: 0.16, rim: 1 }
  ], { left: 0, top: 0, width: 390, height: 844 })
  assert.equal(glassBBoxPad(18), 90)
  // 0.5× 上传与 33ms 节流是 R2 的性能契约。
  assert.equal(GLASS_UPLOAD_SCALE, 0.5)
  assert.equal(GLASS_UPLOAD_INTERVAL_MS, 33)
  const raw = computeGlassBBox(quads, { left: 0, top: 0, width: 390, height: 844 }, 0)
  assert.deepEqual(roundBBox(raw), { left: 20, top: 20, width: 360, height: 780 })
  const padded = computeGlassBBox(quads, { left: 0, top: 0, width: 390, height: 844 }, 90)
  assert.deepEqual(roundBBox(padded), { left: 0, top: 0, width: 390, height: 844 })
})

test('小于 2px 或完全出视口的目标被跳过', () => {
  const quads = collectGlassQuads([
    { element: fakeElement({ left: 0, top: 0, width: 1, height: 40 }), radius: 0.5, strengthMul: 1, frost: 0 },
    { element: fakeElement({ left: 0, top: 900, width: 100, height: 40 }), radius: 0.5, strengthMul: 1, frost: 0 }
  ], { left: 0, top: 0, width: 390, height: 844 })
  assert.equal(quads.length, 0)
})

test('ready 在 mount 前为 false，表示尚无可用管线', async () => {
  assert.equal(await new WebGpuGlassSurface().ready, false)
})

test('冻结只停上传，渲染调度继续', () => {
  // 只测调度契约：rAF 用 stub，不碰 GPU 与 DOM。
  const scheduled: number[] = []
  const cancelled: number[] = []
  const g = globalThis as {
    requestAnimationFrame?: (callback: () => void) => number
    cancelAnimationFrame?: (handle: number) => void
  }
  const previousRaf = g.requestAnimationFrame
  const previousCancel = g.cancelAnimationFrame
  g.requestAnimationFrame = () => {
    scheduled.push(scheduled.length + 1)
    return scheduled.length
  }
  g.cancelAnimationFrame = (handle: number) => {
    cancelled.push(handle)
  }
  try {
    const surface = new WebGpuGlassSurface()
    surface.setFrozen(true)
    surface.setParams({ rim: 80 })
    assert.equal(scheduled.length, 1)
    surface.destroy()
    assert.deepEqual(cancelled, [1])
  } finally {
    if (previousRaf) g.requestAnimationFrame = previousRaf
    else delete g.requestAnimationFrame
    if (previousCancel) g.cancelAnimationFrame = previousCancel
    else delete g.cancelAnimationFrame
  }
})

test('软纹理尺寸按 1/20 取整且不小于 4px', () => {
  assert.deepEqual(softSizeFor(780, 1600), { width: 39, height: 80 })
  assert.deepEqual(softSizeFor(1, 1), { width: 4, height: 4 })
  assert.deepEqual(softSizeFor(100, 59), { width: 5, height: 4 })
})

test('面板比较取 12 帧中位，避免单帧抖动拖走结论', async () => {
  const { medianOf } = await import('../scripts/probe-glass-parity.mjs')
  assert.equal(medianOf([]), 0)
  assert.equal(medianOf([4, 1, 3]), 3)
  assert.equal(medianOf([1, 2, 3, 10]), 2.5)
})

const panelFixture = (id: string) => ({
  id,
  label: id,
  query: `glassPanel=${id}`,
  oldEngine: 'webgl2',
  newEngine: 'webgpu',
  cssEngine: 'css',
  oldRect: { left: 10, top: 100, width: 300, height: 400 },
  newRect: { left: 10, top: 100, width: 300, height: 400 },
  cssRect: { left: 10, top: 100, width: 300, height: 400 },
  oldBackdropFilter: 'none',
  newBackdropFilter: 'none',
  cssBackdropFilter: 'blur(12px) saturate(1.15)',
  cssGlassCanvasCount: 0,
  cssInBounds: true,
  oldTargets: `dock,${id}`,
  oldQuads: `dock,${id}`,
  newTargets: `dock,${id}`,
  newQuads: `dock,${id}`,
  dockRect: id === 'display-settings' ? { left: 0, top: 52, width: 390, height: 42 } : null,
  rect: { left: 10, top: 100, width: 300, height: 400 },
  comparison: { mean: 0.5, diffPercent: 0.6 },
  oldFrames: 12,
  newFrames: 12,
  cssFrames: 12,
  oldErrors: [],
  newErrors: [],
  cssErrors: []
})

const parityRun = {
  panels: ['display-settings', 'transit-panel', 'bus-panel'].map(panelFixture),
  oldInfo: { engine: 'webgl2', scale: '100 m', mapCanvas: { width: 780, height: 1688, clientWidth: 390, clientHeight: 844 } },
  newInfo: { engine: 'webgpu', scale: '100 m', glassTargets: 'dock,transit-panel,bus-panel,pin,display-settings', mapCanvas: { width: 780, height: 1688, clientWidth: 390, clientHeight: 844 }, glassRect: { left: 0, top: 44, width: 390, height: 800 }, adapter: { fallback: false, software: false } },
  oldElapsedMs: 4200,
  newElapsedMs: 8100,
  negativeElapsedMs: 6500,
  negativeInfo: { engine: 'css', scale: '100 m', glassRect: { left: 0, top: 44, width: 390, height: 800 } },
  negative: { mean: 1.2, diffPercent: 3.4 },
  comparison: { mean: 0.5, diffPercent: 0.6 },
  canvasContribution: { mean: 0.6, diffPercent: 4.2 },
  oldErrors: [],
  newErrors: [],
  negativeErrors: []
}

test('parity 判据能识别档位、兜底适配器、负控与空画布', async () => {
  const { checkParity } = await import('../scripts/probe-glass-parity.mjs')
  assert.deepEqual(checkParity(parityRun), [])
  assert.match(checkParity({ ...parityRun, panels: parityRun.panels.map(panel => (panel.id === 'display-settings' ? { ...panel, newRect: { ...panel.newRect, top: 60 } } : panel)) }).join(' '), /面板与分类 chips 重叠/)
  assert.match(checkParity({ ...parityRun, panels: parityRun.panels.map(panel => (panel.id === 'transit-panel' ? { ...panel, newQuads: 'dock,pin' } : panel)) }).join(' '), /未进入新引擎实际 quad 列表/)
  assert.match(checkParity({ ...parityRun, panels: parityRun.panels.map(panel => (panel.id === 'display-settings' ? { ...panel, dockRect: { left: 0, top: 0, width: 0, height: 0 } } : panel)) }).join(' '), /缺少可见 dock 矩形/)
  assert.match(checkParity({ ...parityRun, panels: parityRun.panels.map(panel => (panel.id === 'transit-panel' ? { ...panel, newTargets: 'dock,pin' } : panel)) }).join(' '), /未进入新引擎 target 列表/)
  assert.match(checkParity({ ...parityRun, panels: parityRun.panels.map(panel => (panel.id === 'transit-panel' ? { ...panel, oldFrames: 3 } : panel)) }).join(' '), /帧数不足/)
  assert.match(checkParity({ ...parityRun, panels: parityRun.panels.map(panel => (panel.id === 'transit-panel' ? { ...panel, oldEngine: 'css' } : panel)) }).join(' '), /transit-panel 旧 GPU 基线应为 webgl2/)
  assert.match(checkParity({ ...parityRun, panels: parityRun.panels.map(panel => (panel.id === 'transit-panel' ? { ...panel, cssEngine: 'webgl2' } : panel)) }).join(' '), /transit-panel CSS 回落应为 css/)
  assert.match(checkParity({ ...parityRun, panels: parityRun.panels.map(panel => (panel.id === 'transit-panel' ? { ...panel, cssGlassCanvasCount: 1 } : panel)) }).join(' '), /CSS 回落仍挂着玻璃画布/)
  assert.match(checkParity({ ...parityRun, panels: parityRun.panels.map(panel => (panel.id === 'transit-panel' ? { ...panel, cssInBounds: false } : panel)) }).join(' '), /CSS 回落面板越出视口边界/)
  assert.match(checkParity({ ...parityRun, panels: parityRun.panels.map(panel => (panel.id === 'transit-panel' ? { ...panel, newBackdropFilter: 'blur(12px)' } : panel)) }).join(' '), /双绘/)
  assert.match(checkParity({ ...parityRun, panels: parityRun.panels.map(panel => (panel.id === 'transit-panel' ? { ...panel, cssBackdropFilter: 'none' } : panel)) }).join(' '), /CSS 档缺少 backdrop-filter/)
  assert.match(checkParity({ ...parityRun, oldInfo: { engine: 'webgl2' }, newInfo: { engine: 'webgl2' } }).join(' '), /new 档位应为 webgpu/)
  assert.match(checkParity({ ...parityRun, newInfo: { engine: 'webgpu', scale: '100 m', glassRect: { left: 0, top: 44, width: 390, height: 800 }, adapter: { fallback: true } } }).join(' '), /CPU 兜底/)
  assert.match(checkParity({ ...parityRun, newInfo: { ...parityRun.newInfo, adapter: { fallback: false, software: true } } }).join(' '), /CPU 兜底或软件渲染/)
  assert.match(checkParity({ ...parityRun, newInfo: { ...parityRun.newInfo, scale: '500 m' } }).join(' '), /地图视图不一致/)
  assert.match(checkParity({ ...parityRun, newInfo: { ...parityRun.newInfo, scale: null } }).join(' '), /地图视图不一致/)
  assert.match(checkParity({ ...parityRun, oldInfo: { ...parityRun.oldInfo, mapCanvas: { width: 780, height: 1600, clientWidth: 390, clientHeight: 800 } } }).join(' '), /底图 canvas 尺寸不一致/)
  assert.match(checkParity({ ...parityRun, newElapsedMs: 26000 }).join(' '), /超过相机锁安全窗口/)
  assert.match(checkParity({ ...parityRun, negativeElapsedMs: 26000 }).join(' '), /negative 页面采样 26000ms 超过相机锁安全窗口/)
  assert.match(checkParity({ ...parityRun, negativeInfo: { engine: 'webgl2', scale: '100 m', glassRect: { left: 0, top: 44, width: 390, height: 800 } } }).join(' '), /负控落回 webgl2/)
  assert.match(checkParity({ ...parityRun, negativeInfo: { engine: 'css', scale: '100 m', glassRect: null } }).join(' '), /负控没有 WebGPU 画布/)
  assert.match(checkParity({ ...parityRun, negativeInfo: { engine: 'css', scale: '500 m', glassRect: { left: 0, top: 44, width: 390, height: 800 } } }).join(' '), /负控视图与 new 不一致/)
  assert.match(checkParity({ ...parityRun, newErrors: [{ kind: 'console', level: 'error', text: 'boom' }] }).join(' '), /页面错误/)
  assert.deepEqual(checkParity({ ...parityRun, newErrors: [{ kind: 'console', level: 'error', text: 'Failed to load resource: the server responded with a status of 500 (Admin session secret is not configured)' }] }), [])
  assert.deepEqual(checkParity({ ...parityRun, newErrors: [{ kind: 'console', level: 'error', text: 'Failed to load resource: the server responded with a status of 500 (Internal Server Error)' }] }), [])
  assert.match(checkParity({ ...parityRun, newErrors: [{ kind: 'console', level: 'error', text: 'Failed to load resource: the server responded with a status of 404' }] }).join(' '), /页面错误/)
  assert.match(checkParity({ ...parityRun, newInfo: { ...parityRun.newInfo, glassRect: null } }).join(' '), /找不到新画布/)
  assert.match(checkParity({ ...parityRun, negative: { mean: Number.NaN, diffPercent: 0 } }).join(' '), /负控差异过小/)
  assert.match(checkParity({ ...parityRun, canvasContribution: { mean: 0, diffPercent: 0 } }).join(' '), /画布可能是空帧/)
  assert.match(checkParity({ ...parityRun, newErrors: [{ kind: 'pageerror', text: 'boom' }] }).join(' '), /页面错误/)
  assert.match(checkParity({ ...parityRun, panels: [] }).join(' '), /面板场景数量应为 3/)
  assert.match(checkParity({ ...parityRun, panels: parityRun.panels.map((panel, index) => index === 0 ? { ...panel, newEngine: 'webgl2' } : panel) }).join(' '), /display-settings 新档位应为 webgpu/)
  assert.match(checkParity({ ...parityRun, panels: parityRun.panels.map((panel, index) => index === 1 ? { ...panel, comparison: { mean: 4, diffPercent: 2 } } : panel) }).join(' '), /transit-panel 面板差异超预算/)
  assert.match(checkParity({ ...parityRun, panels: parityRun.panels.map((panel, index) => index === 2 ? { ...panel, newRect: { left: 20, top: 100, width: 300, height: 400 } } : panel) }).join(' '), /bus-panel webgl2\/webgpu 面板矩形不一致/)
  // 良性 console warning 不参与判据。
  assert.deepEqual(checkParity({ ...parityRun, newErrors: [{ kind: 'console', text: '[Vue warn] hydration' }] }), [])
  // 接线烟测：探针必须读 DOM 档位并保留双轨 G1（old/new GPU parity + css 回落校验）与负控 URL。
  const source = read('scripts/probe-glass-parity.mjs')
  assert.ok(source.includes('data-glass-engine'))
  assert.ok(source.includes('glassStrength=0'))
  assert.ok(source.includes('const MAP_VIEW = \'&lat=31.2304&lng=121.4737&zoom=16&bearing=0\''))
  assert.ok(source.includes('waitForStableMapScale'))
  assert.ok(source.includes('export const PANEL_SCENARIOS'))
  assert.ok(source.includes('glassPanel=display'))
  assert.ok(source.includes('panelCount'))
  assert.ok(source.includes('data-glass-targets'))
  assert.ok(source.includes('visibility: hidden !important'))
  assert.ok(source.includes('panels: (run?.panels ?? [])'))
  assert.match(source, /newQuads: panel\.newQuads/)
  assert.match(source, /dockRect: panel\.dockRect/)
  assert.ok(source.includes('panel.oldFrames !== FRAMES'))
  assert.ok(source.includes('export function medianOf'))
  assert.ok(source.includes(`metric: 'median'`))
  assert.ok(source.includes('glass=css'))
  assert.ok(source.includes('panelBackdropFilter'))
  assert.ok(source.includes(`panel.oldEngine !== 'webgl2'`))
  assert.ok(source.includes(`panel.cssEngine !== 'css'`))
  assert.ok(source.includes('panel.newBackdropFilter'))
  const { PANEL_SCENARIOS } = await import('../scripts/probe-glass-parity.mjs')
  assert.deepEqual(PANEL_SCENARIOS.map((panel: { id: string }) => panel.id), ['display-settings', 'transit-panel', 'bus-panel'])
})

const fpsScenarios = Object.fromEntries(['half-static', 'half-drag', 'expanded-static', 'expanded-drag'].map(name => [name, { frames: 12, fps: 240, frameCost: { maxGapMs: 5 } }]))
const fpsRun = {
  info: { engine: 'webgpu', adapter: { software: false, fallback: false } },
  scenarios: fpsScenarios,
  ratios: { 'half-static': 1, 'half-drag': 1, 'expanded-static': 1, 'expanded-drag': 1 },
  dragModes: { half: 'pointer', expanded: 'pointer' },
  dragMovement: { half: { moved: true }, expanded: { moved: true } },
  errors: []
}
const fpsBaseline = {
  info: { engine: 'webgl2' },
  scenarios: fpsScenarios,
  dragModes: { half: 'pointer', expanded: 'pointer' },
  dragMovement: { half: { moved: true }, expanded: { moved: true } }
}
const fpsSaturation = {
  info: { engine: 'webgpu' },
  aborted: false,
  scenarios: { 'expanded-static': fpsScenarios['expanded-static'], 'expanded-drag': fpsScenarios['expanded-drag'] },
  dragModes: { expanded: 'pointer' },
  dragMovement: { expanded: { moved: true } }
}

test('fps 判据能识别软件适配器、未位移拖拽、长帧与 old 基线缺失', async () => {
  const { buildG2, collectFpsProblems, computeScenarioRatios } = await import('../scripts/probe-fps.mjs')
  assert.deepEqual(collectFpsProblems(fpsRun, fpsBaseline, fpsSaturation), [])
  assert.match(collectFpsProblems({ ...fpsRun, info: { engine: 'webgpu', adapter: { software: true } } }, fpsBaseline, fpsSaturation).join(' '), /软件适配器/)
  assert.match(collectFpsProblems({ ...fpsRun, dragMovement: { half: { moved: false }, expanded: { moved: true } } }, fpsBaseline, fpsSaturation).join(' '), /half 拖拽位移不足/)
  assert.match(collectFpsProblems({ ...fpsRun, scenarios: { ...fpsRun.scenarios, 'half-static': { frames: 0, fps: 0 } } }, fpsBaseline, fpsSaturation).join(' '), /half-static 没有采到帧/)
  assert.match(collectFpsProblems({ ...fpsRun, scenarios: { ...fpsRun.scenarios, 'half-drag': { frames: 10, fps: 240, frameCost: { maxGapMs: 400 } } } }, fpsBaseline, fpsSaturation).join(' '), /长帧/)
  assert.match(collectFpsProblems({ ...fpsRun, errors: [{ kind: 'console', level: 'error', text: 'boom' }] }, fpsBaseline, fpsSaturation).join(' '), /页面错误/)
  assert.deepEqual(collectFpsProblems({ ...fpsRun, errors: [{ kind: 'console', level: 'error', text: 'Failed to load resource: the server responded with a status of 500 (Admin session secret is not configured)' }] }, fpsBaseline, fpsSaturation), [])
  assert.deepEqual(collectFpsProblems({ ...fpsRun, errors: [{ kind: 'console', level: 'error', text: 'Failed to load resource: the server responded with a status of 500 (Internal Server Error)' }] }, fpsBaseline, fpsSaturation), [])
  assert.deepEqual(collectFpsProblems({ ...fpsRun, errors: [{ kind: 'console', level: 'error', text: 'Failed to load resource: net::ERR_CONNECTION_CLOSED' }] }, fpsBaseline, fpsSaturation), [])
  assert.match(collectFpsProblems({ ...fpsRun, errors: [{ kind: 'console', level: 'error', text: 'Failed to load resource: the server responded with a status of 404' }] }, fpsBaseline, fpsSaturation).join(' '), /页面错误/)
  assert.match(collectFpsProblems(fpsRun, null, fpsSaturation).join(' '), /缺少 old 基线/)
  assert.match(collectFpsProblems(fpsRun, { ...fpsBaseline, info: { engine: 'webgpu' } }, fpsSaturation).join(' '), /old 基线引擎应为 webgl2/)
  assert.match(collectFpsProblems(fpsRun, { ...fpsBaseline, errors: [{ kind: 'pageerror', text: 'baseline boom' }] }, fpsSaturation).join(' '), /old 基线存在页面错误/)
  assert.match(collectFpsProblems({ ...fpsRun, scenarios: { ...fpsRun.scenarios, 'half-drag': { ...fpsScenarios['half-drag'], fps: 237.4 } } }, { ...fpsBaseline, scenarios: { ...fpsScenarios, 'half-drag': { ...fpsScenarios['half-drag'], fps: 250 } } }, fpsSaturation).join(' '), /低于 0.95/)
  assert.match(collectFpsProblems({ ...fpsRun, scenarios: { ...fpsRun.scenarios, 'half-static': { ...fpsScenarios['half-static'], fps: 40 } } }, fpsBaseline, fpsSaturation).join(' '), /低于 50/)
  assert.deepEqual(collectFpsProblems({ ...fpsRun, errors: [{ kind: 'requestfailed', url: 'https://example.test/font/OpenSans.woff2', text: 'net::ERR_FAILED' }] }, fpsBaseline, fpsSaturation), [])
  assert.match(collectFpsProblems({ ...fpsRun, errors: [{ kind: 'requestfailed', url: 'https://example.test/tiles/3/1/2.png', text: 'net::ERR_FAILED' }] }, fpsBaseline, fpsSaturation).join(' '), /页面错误/)
  assert.deepEqual(collectFpsProblems({ ...fpsRun, errors: [{ kind: 'requestfailed', url: 'https://tile.openstreetmap.org/16/1/2.png', text: 'net::ERR_ABORTED' }] }, fpsBaseline, fpsSaturation), [])
  assert.match(collectFpsProblems(fpsRun, fpsBaseline, { ...fpsSaturation, dragModes: { expanded: 'dom' } }).join(' '), /饱和场景拖拽没有命中真实地图画布/)
  assert.match(collectFpsProblems(fpsRun, fpsBaseline, { ...fpsSaturation, dragMovement: { expanded: { moved: false } } }).join(' '), /饱和场景展开拖拽位移不足/)
  assert.match(collectFpsProblems(fpsRun, fpsBaseline, null).join(' '), /缺少饱和场景/)
  assert.deepEqual(computeScenarioRatios(fpsRun.scenarios, { ...fpsScenarios, 'half-static': { ...fpsScenarios['half-static'], fps: 120 } }), { 'half-static': 2, 'half-drag': 1, 'expanded-static': 1, 'expanded-drag': 1 })
  const capped = buildG2({ 'half-static': 1.2, 'half-drag': 0.9496 }, { capped: true })
  assert.equal(capped.realDeviceOnly, true)
  assert.equal(capped.panelCapped, true)
  assert.equal(capped.minRatio, 0.9496)
  const uncapped = buildG2({ 'half-static': 1, 'half-drag': 0.96 }, { capped: false })
  assert.equal(uncapped.realDeviceOnly, true)
  assert.equal(uncapped.panelCapped, false)
  // 接线烟测：四场景名、合成拖拽兜底与饱和档仍在。
  const source = read('scripts/probe-fps.mjs')
  for (const name of ['half-static', 'half-drag', 'expanded-static', 'expanded-drag']) {
    assert.ok(source.includes(name), `缺少场景 ${name}`)
  }
  assert.ok(source.includes('dragCanvasSynthetic'))
  assert.ok(source.includes('fixture: \'pins200\''))
  assert.ok(source.includes('computeScenarioRatios'))
})

test('intersectGlassRect 覆盖完全包含、部分相交、无交集与非法边界', () => {
  const stage = { left: 10, top: 400, width: 370, height: 320 }
  assert.deepEqual(
    intersectGlassRect({ left: 30, top: 450, width: 200, height: 100 }, stage),
    { left: 30, top: 450, width: 200, height: 100 }
  )
  assert.deepEqual(
    intersectGlassRect({ left: 10, top: 300, width: 370, height: 300 }, stage),
    { left: 10, top: 400, width: 370, height: 200 }
  )
  assert.equal(intersectGlassRect({ left: 10, top: 100, width: 370, height: 200 }, stage), null)
  assert.equal(intersectGlassRect({ left: 10, top: 400, width: 0, height: 100 }, stage), null)
  assert.equal(intersectGlassRect({ left: 10, top: 400, width: -20, height: 100 }, stage), null)
  assert.equal(intersectGlassRect({ left: Number.NaN, top: 400, width: 100, height: 100 }, stage), null)
  assert.equal(intersectGlassRect(null, stage), null)
})

test('getRect 优先于 element.getBoundingClientRect，返回 null 时跳过目标', () => {
  const viewport = { left: 0, top: 0, width: 390, height: 844 }
  const stage = { left: 10, top: 500, width: 370, height: 300 }
  const elemRect = { left: 10, top: 200, width: 370, height: 600 }
  const gpuQuads = collectGlassQuads([
    {
      id: 'sheet',
      element: fakeElement(elemRect),
      getRect: () => intersectGlassRect(elemRect, stage),
      radius: 0.008,
      radiusPx: 26,
      strengthMul: 3,
      frost: 0.72,
      rim: 0.55,
      refractRim: 0.85
    },
    {
      id: 'hidden',
      element: fakeElement(elemRect),
      getRect: () => null,
      radius: 0.5,
      strengthMul: 1,
      frost: 0.2
    }
  ], viewport)
  assert.equal(gpuQuads.length, 1)
  assert.equal(gpuQuads[0]!.id, 'sheet')
  assert.equal(gpuQuads[0]!.h, 300 / 844)
  assert.equal(gpuQuads[0]!.y, 1 - 800 / 844)

  const glQuads = collectWebGlGlassQuads([
    {
      id: 'sheet',
      element: fakeElement(elemRect),
      getRect: () => intersectGlassRect(elemRect, stage),
      radius: 0.008,
      radiusPx: 26,
      strengthMul: 3,
      frost: 0.72,
      rim: 0.55,
      refractRim: 0.85
    },
    {
      id: 'hidden',
      element: fakeElement(elemRect),
      getRect: () => null,
      radius: 0.5,
      strengthMul: 1,
      frost: 0.2
    }
  ], viewport)
  assert.equal(glQuads.length, 1)
  assert.equal(glQuads[0]!.h, 300 / 844)
  assert.equal(glQuads[0]!.refractRim, 0.85)
})

test('resolveSurfaceRgb 精确解析四套色板浅深八态并对畸形值安全回落', () => {
  const approx = (actual: [number, number, number], expected: [number, number, number]) => {
    for (let i = 0; i < 3; i += 1) {
      assert.ok(Math.abs(actual[i]! - expected[i]!) < 1e-3, `${actual} !== ${expected}`)
    }
  }
  // paper / mist / cream / berry 浅深八态
  approx(resolveSurfaceRgb('#ffffff', false), [1, 1, 1])
  approx(resolveSurfaceRgb('#171717', true), [23 / 255, 23 / 255, 23 / 255])
  approx(resolveSurfaceRgb('#f8fbff', false), [248 / 255, 251 / 255, 1])
  approx(resolveSurfaceRgb('#121821', true), [18 / 255, 24 / 255, 33 / 255])
  approx(resolveSurfaceRgb('#fdf8ef', false), [253 / 255, 248 / 255, 239 / 255])
  approx(resolveSurfaceRgb('#201a14', true), [32 / 255, 26 / 255, 20 / 255])
  approx(resolveSurfaceRgb('#fdf5f7', false), [253 / 255, 245 / 255, 247 / 255])
  approx(resolveSurfaceRgb('#1e171b', true), [30 / 255, 23 / 255, 27 / 255])
  // 短 hex 与 rgb(...) 语法
  approx(resolveSurfaceRgb('#abc', false), [0xaa / 255, 0xbb / 255, 0xcc / 255])
  approx(resolveSurfaceRgb('rgb(248, 251, 255)', false), [248 / 255, 251 / 255, 1])
  approx(resolveSurfaceRgb('rgb(18 24 33 / 80%)', true), [18 / 255, 24 / 255, 33 / 255])
  // 畸形与缺失值回落
  for (const bad of ['', '   ', null, undefined, 'transparent', '#12', 'rgb(300, 0, 0)', 'rgb(-1, 2, 3)']) {
    approx(resolveSurfaceRgb(bad, false), [1, 1, 1])
    approx(resolveSurfaceRgb(bad, true), [0.0902, 0.0902, 0.0902])
  }
})

test('refractRim 默认 0 保持向后兼容，大于 0 时透传写入 edges.w', () => {
  const viewport = { left: 0, top: 0, width: 390, height: 844 }
  const quads = collectGlassQuads([
    { element: fakeElement({ left: 10, top: 700, width: 370, height: 100 }), radius: 0.08, strengthMul: 2, frost: 0.72 },
    { element: fakeElement({ left: 10, top: 500, width: 370, height: 120 }), radius: 0.08, strengthMul: 2, frost: 0.72, refractRim: 0.85 },
    { element: fakeElement({ left: 10, top: 100, width: 120, height: 40 }), radius: 0.5, strengthMul: 2, frost: 0.25, refractRim: 2.5 }
  ], viewport)
  assert.equal(quads.length, 3)
  assert.equal(quads[0]!.refractRim, 0)
  assert.equal(quads[1]!.refractRim, 0.85)
  assert.equal(quads[2]!.refractRim, 1)

  const packed = packTargetUniformData(quads)
  assert.equal(packed[11], 0)
  assert.ok(Math.abs(packed[12 + 11]! - 0.85) < 1e-6)
  assert.equal(packed[24 + 11], 1)

  const glQuads = collectWebGlGlassQuads([
    { id: 'default', element: fakeElement({ left: 10, top: 700, width: 370, height: 100 }), radius: 0.08, strengthMul: 2, frost: 0.72 },
    { id: 'panel', element: fakeElement({ left: 10, top: 500, width: 370, height: 120 }), radius: 0.08, strengthMul: 2, frost: 0.72, refractRim: 0.85 }
  ], viewport)
  assert.equal(glQuads[0]!.refractRim, 0)
  assert.equal(glQuads[1]!.refractRim, 0.85)
})

test('双 GPU 引擎对齐 13-tap 采样核、1/6 midSoft、135° 菲涅耳、非对称对比度护航与色板联动', () => {
  assert.equal(UNIFORM_SIZE, 80)
  assert.equal(UNIFORM_SIZE % 16, 0)
  assert.deepEqual(midSoftSizeFor(780, 1600), { width: 130, height: 267 })
  assert.deepEqual(midSoftSizeFor(1, 1), { width: 8, height: 8 })

  const wgsl = read('app/gpu/glass/webgpu.ts')
  const glsl = read('app/composables/useMapGlassRefraction.ts')

  for (const [label, src] of [['webgpu', wgsl], ['webgl2', glsl]] as const) {
    assert.doesNotMatch(src, /blur9\(/, `${label} 仍残留 169-tap blur9`)
    assert.doesNotMatch(src, /iy\s*=\s*-6/, `${label} 仍残留 13x13 循环`)
    assert.match(src, /blur13\(/, `${label} 缺少 13-tap 黄金角采样核`)
    assert.match(src, /sampleMidSoft\(/, `${label} 缺少 1/6 中频纹理采样`)
    assert.match(src, /sdRoundRectNormal\(/, `${label} 缺少圆角矩形解析法线`)
    assert.match(src, /-0\.65,\s*0\.76/, `${label} 缺少 135° 虚拟光源方向`)
    assert.match(src, /dirSpecular/, `${label} 缺少方向性切光计算`)
    assert.match(src, /adaptiveBoost/, `${label} 缺少非对称背景对比度自适应保护`)
    assert.match(src, /clamp\(\(bgLuma - 0\.30\) \/ 0\.55, 0\.0, 1\.0\) \* 0\.20/, `${label} 缺少升级后的暗色护航参数（0.30 阈值 / 0.20 增益）`)
    assert.match(src, /clamp\(balancedBase \+ adaptiveBoost, 0\.0, 0\.92\)/, `${label} 缺少 0.92 暗色护航封顶`)
    assert.match(src, /rimAlpha/, `${label} 缺少高雾化 refractRim 透明防漏算式`)
    assert.match(src, /MutationObserver/, `${label} 缺少根节点色板变更监听`)
    assert.match(src, /attributeFilter:\s*\['class',\s*'data-palette'\]/, `${label} 缺少 class 与 data-palette 监听`)
  }

  // WebGPU 专属：midSoft 绑定、uniform 对齐与延迟 validation 安装管线
  assert.match(wgsl, /@binding\(5\)\s*var midSoftTexture:\s*texture_2d<f32>/)
  assert.match(wgsl, /surface:\s*vec4f/)
  assert.match(wgsl, /private uploadMidSoft\(capture: GlassCapture\): void/)
  assert.match(wgsl, /this\.pendingMidSoft = pendingUpload/)

  // WebGL2 专属：midSoft 纹理、surfaceRgb / refractRim uniform 与 GLSL 保留字守卫
  assert.match(glsl, /uniform sampler2D uMidBlurScene;/)
  assert.match(glsl, /uniform vec3 uSurfaceRgb;/)
  assert.match(glsl, /uniform float uRefractRim\[MAX_GLASS\];/)
  const fragStart = glsl.indexOf('const FRAGMENT_SHADER =')
  const fragEnd = glsl.indexOf('interface GlassPipeline')
  const shaderCode = glsl.slice(fragStart, fragEnd)
  assert.doesNotMatch(shaderCode, /\b(?:float|vec2|vec3|vec4)\s+half(?:2|X)?\b/, 'GLSL 不能使用保留字 half 作为变量名')
})

test('WebGPU 纹理上传冻结期间仍安装已 validation 通过的替换纹理，校验失败保留旧纹理', () => {
  const wgsl = read('app/gpu/glass/webgpu.ts')
  assert.match(wgsl, /private flushSettledUploads\(\): \{ sourceInstalled: boolean \}/)
  // render() 必须在判定 due/uploadFrozen 之前先消费 settled 的替换纹理，避免过渡期滞留 1x1 占位
  const renderSection = wgsl.slice(wgsl.indexOf('private render(): void'))
  const flushIdx = renderSection.indexOf('this.flushSettledUploads()')
  const dueIdx = renderSection.indexOf('const due =')
  assert.ok(flushIdx > 0 && dueIdx > flushIdx, 'render() 应在检查 uploadFrozen/due 前调用 flushSettledUploads()')

  const surface = new WebGpuGlassSurface() as unknown as {
    midSoftTexture: { id: string, destroy: () => void }
    midSoftTextureWidth: number
    midSoftTextureHeight: number
    pendingMidSoft: {
      texture: { id: string, destroy: () => void }
      width: number
      height: number
      captureWidth: number
      captureHeight: number
      previous: { id: string, destroy: () => void } | null
      settled: boolean
      error: GPUError | null
    } | null
    bindGroup: unknown
    uploadFrozen: boolean
    failures: { softTexture: number }
    flushSettledUploads: () => { sourceInstalled: boolean }
  }

  let destroyedOld = false
  let destroyedFailed = false
  const oldTex = {
    id: 'old-mid',
    destroy: () => {
      destroyedOld = true
    }
  }
  const goodTex = { id: 'new-mid', destroy: () => {} }
  const badTex = {
    id: 'bad-mid',
    destroy: () => {
      destroyedFailed = true
    }
  }

  // 冻结期间，已 settled 且无错的 midSoft 必须安装并销毁旧纹理
  surface.uploadFrozen = true
  surface.midSoftTexture = oldTex
  surface.midSoftTextureWidth = 1
  surface.midSoftTextureHeight = 1
  surface.bindGroup = { existing: true }
  surface.pendingMidSoft = {
    texture: goodTex,
    width: 130,
    height: 267,
    captureWidth: 130,
    captureHeight: 267,
    previous: oldTex,
    settled: true,
    error: null
  }
  surface.flushSettledUploads()
  assert.equal(surface.midSoftTexture, goodTex)
  assert.equal(surface.midSoftTextureWidth, 130)
  assert.equal(surface.midSoftTextureHeight, 267)
  assert.equal(surface.bindGroup, null)
  assert.equal(destroyedOld, true)

  // 校验失败时销毁新纹理并保留上一张有效纹理
  surface.pendingMidSoft = {
    texture: badTex,
    width: 200,
    height: 300,
    captureWidth: 200,
    captureHeight: 300,
    previous: goodTex,
    settled: true,
    error: { message: 'validation failed' } as GPUError
  }
  surface.flushSettledUploads()
  assert.equal(surface.midSoftTexture, goodTex)
  assert.equal(destroyedFailed, true)
  assert.equal(surface.failures.softTexture, 1)
})
