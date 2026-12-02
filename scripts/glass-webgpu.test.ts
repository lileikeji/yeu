/**
 * T-043 R1/R2：WebGPU 玻璃骨架、局部 bbox 上传与 dev 开关守门。
 *
 * 只断言 R1 的接线契约：档位、回落、接口方法、管线骨架、调度行为、地图页默认 old。
 * 真实 GPU 渲染由 L3 手工/Playwright 验证，这里不 mock WebGPU。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { GLASS_LEVELS, resolveGlassLevel, selectGlassLevel } from '../app/gpu/glass/surface'
import { WebGpuGlassSurface } from '../app/gpu/glass/webgpu'
import {
  GLASS_UPLOAD_INTERVAL_MS,
  GLASS_UPLOAD_SCALE,
  collectGlassQuads,
  computeGlassBBox,
  glassBBoxPad
} from '../app/gpu/glass/map-refraction'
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
  // discard 必须在所有 textureSample 之后，否则采样落在非统一控制流里。
  assert.ok(source.indexOf('if (inside <= 0.002)') > source.lastIndexOf('textureSample('))
  // 预乘输出必须钳到 [0,1]：超范围颜色会被合成器当透明，R2 实测过。
  assert.match(source, /clamp\(col, vec3f\(0\.0\), vec3f\(1\.0\)\) \* alpha, alpha/)
})

test('地图页玻璃段只认 dev 的 ?glass=new，缺省 old', () => {
  const page = read('app/pages/map/index.vue')
  assert.match(page, /const MAP_GLASS_DEV_DEFAULT = 'old'/)
  assert.match(page, /import\.meta\.dev && \(mapDevQuery\.value\?\.glass \?\? MAP_GLASS_DEV_DEFAULT\) === 'new'/)
  assert.match(page, /import\('~\/gpu\/glass\/webgpu'\)/)
  // R2：挂载前注入底图源与目标提供者。
  assert.match(page, /surface\.setScene\(/)
  assert.match(page, /targets: resolveGlassTargets/)
  // 三目标参数原样接线，不许在页面里二次发明数值。
  assert.match(page, /push\(glassChipsElement\.value, 0\.5, 2, 0\.25\)/)
  assert.match(page, /push\(mobileSheetElement\.value, 0\.008, 3, 1, 0, 'top', 26, 16\)/)
  assert.match(page, /0\.055, 2\.2, 0\.16, 1, 'all', 14/)
  // 参数白名单与缺省值仍由 dev-probe 解析，页面不自己发明参数。
  assert.equal(parseMapDevQuery('').glass, 'old')
  assert.equal(parseMapDevQuery('?glass=new').glass, 'new')
  assert.equal(parseMapDevQuery('?glass=webgpu').glass, 'old')
})

function roundBBox(box: { left: number; top: number; width: number; height: number } | null): { left: number; top: number; width: number; height: number } | null {
  return box && { left: Math.round(box.left), top: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height) }
}

function fakeElement(rect: { left: number; top: number; width: number; height: number }): HTMLElement {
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

test('冻结不排帧，解冻排一次，destroy 取消已排帧', () => {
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
    assert.equal(scheduled.length, 0)
    surface.setFrozen(false)
    surface.setParams({ rim: 81 })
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
