/**
 * T-043 R1：WebGPU 玻璃骨架与 dev 开关守门。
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
  assert.match(source, /pass\.draw\(4\)/)
})

test('地图页玻璃段只认 dev 的 ?glass=new，缺省 old', () => {
  const page = read('app/pages/map/index.vue')
  assert.match(page, /const MAP_GLASS_DEV_DEFAULT = 'old'/)
  assert.match(page, /import\.meta\.dev && \(mapDevQuery\.value\?\.glass \?\? MAP_GLASS_DEV_DEFAULT\) === 'new'/)
  assert.match(page, /import\('~\/gpu\/glass\/webgpu'\)/)
  // 参数白名单与缺省值仍由 dev-probe 解析，页面不自己发明参数。
  assert.equal(parseMapDevQuery('').glass, 'old')
  assert.equal(parseMapDevQuery('?glass=new').glass, 'new')
  assert.equal(parseMapDevQuery('?glass=webgpu').glass, 'old')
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
