import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { BUS_COLOR, pinsForColor } from '../app/gpu/overlay/levels'

// 探针是 .mjs 且不发布声明，运行时导入只为验证纯函数。
// @ts-expect-error .mjs 无类型声明
const probe = await import('../scripts/probe-overlay-parity.mjs')

function pin(id, x, y, visible = true, kind = 'poi') {
  return { kind, id, screenX: x, screenY: y, visible, size: 14 }
}

test('overlay parity: 完全一致时没有差异', () => {
  const oldList = [pin('a', 10, 10), pin('bus-1', 30, 30, true, 'bus')]
  const newList = [pin('a', 10, 10), pin('bus-1', 30, 30, true, 'bus')]
  const result = probe.compareElements(oldList, newList)
  assert.equal(result.summary.total, 0)
  assert.deepEqual(result.differences, [])
})

test('overlay parity: 坐标超过 1px 计入 coordinates', () => {
  const result = probe.compareElements([pin('a', 10, 10)], [pin('a', 12.5, 10)])
  assert.equal(result.summary.total, 1)
  assert.equal(result.differences[0].dimension, 'coordinates')
  assert.equal(result.differences[0].dx, 2.5)
})

test('overlay parity: 可见性翻转计入 visibility', () => {
  const result = probe.compareElements([pin('a', 10, 10)], [pin('a', 10, 10, false)])
  assert.equal(result.summary.total, 1)
  assert.equal(result.differences[0].dimension, 'visibility')
})

test('overlay parity: 缺失或多余图钉计入 count', () => {
  const missing = probe.compareElements([pin('a', 10, 10), pin('b', 20, 20)], [pin('a', 10, 10)])
  assert.equal(missing.summary.total, 1)
  assert.equal(missing.differences[0].new, 'missing')
  const extra = probe.compareElements([pin('a', 10, 10)], [pin('a', 10, 10), pin('c', 40, 40)])
  assert.equal(extra.summary.total, 1)
  assert.equal(extra.differences[0].old, 'missing')
})

test('overlay parity: 最近邻命中只在 7px 内成立', () => {
  const elements = [pin('a', 10, 10), pin('b', 30, 30)]
  assert.equal(probe.nearestId(elements, 13, 10), 'a')
  assert.equal(probe.nearestId(elements, 18, 18), null)
})

const page = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
const renderer = readFileSync(resolve('app/gpu/overlay/renderer.ts'), 'utf8')
const probeSource = readFileSync(resolve('scripts/probe-overlay-parity.mjs'), 'utf8')

test('overlay parity: 页面暴露实际覆盖物引擎并支持按颜色回读', () => {
  assert.match(page, /:data-overlay-engine="mapDevOverlayEngine"/)
  assert.match(page, /readPins: \(color\?: string\) => mapDevOverlay\?\.readPins\(color\)/)
  assert.match(page, /mapDevOverlayEngine\.value = renderer\.ready \? 'webgpu' : 'provider'/)
  assert.match(page, /renderer\.onLost = \(\) =>/)
  assert.match(renderer, /this\.onLost\?\.\(\)/)
  assert.match(renderer, /readPins\(color: string = PIN_COLOR\)/)
  assert.match(renderer, /buildPinVertices\(expected, PIN_RADIUS, color\)/)
  assert.match(renderer, /pinsForColor\(this\.pins, color\)/)
  assert.match(renderer, /\(center\.x \+ 0\.5\) \/ scale/)
})

test('overlay parity: 探针自证引擎并输出四项差异', () => {
  assert.match(probeSource, /export function judgeProblems/)
  assert.match(probeSource, /oldEngine !== 'provider'/)
  assert.match(probeSource, /newEngine !== 'webgpu'/)
  for (const dimension of ['count', 'coordinates', 'visibility', 'hit']) {
    assert.match(probeSource, new RegExp(`dimension: '${dimension}'`))
  }
  assert.match(probeSource, /overlay-parity-/)
  assert.match(probeSource, /server: result\.server/)
  assert.match(probeSource, /已有服务；设置 OVERLAY_BASE/)
  assert.match(probeSource, /!reused && EXTERNAL/)
})

test('overlay parity: 判据覆盖引擎/adapter/空列表', () => {
  const base = { oldEngine: 'provider', newEngine: 'webgpu', oldCount: 1, newCount: 1, adapter: { fallback: false }, gpuErrors: [] }
  assert.deepEqual(probe.judgeProblems(base), [])
  const bad = probe.judgeProblems({ ...base, oldEngine: 'webgpu', newEngine: null, oldCount: 0, newCount: 0, adapter: { fallback: true }, gpuErrors: ['gpu'] })
  assert.ok(bad.some(item => item.includes('旧档引擎')))
  assert.ok(bad.some(item => item.includes('新档引擎')))
  assert.ok(bad.some(item => item.includes('旧档没有')))
  assert.ok(bad.some(item => item.includes('新档没有')))
  assert.ok(bad.some(item => item.includes('fallback')))
  assert.ok(bad.some(item => item.includes('GPU 错误')))
  assert.ok(probe.judgeProblems({ ...base, adapter: { fallback: false, software: true } }).some(item => item.includes('软件实现')))
})

test('overlay parity: readbackElements 用实际质心并保留期望 id', () => {
  const elements = probe.readbackElements({ expected: [{ id: 'a', x: 10, y: 10 }], actual: [{ x: 12, y: 11 }] }, 'poi', { left: 0, top: 44, width: 390, height: 800 })
  assert.deepEqual(elements, [{ kind: 'poi', id: 'a', screenX: 12, screenY: 55, visible: true, size: 14 }])
})
test('overlay parity: 新档可见性以真实画布回读为准', () => {
  const rect = { left: 0, top: 44, width: 390, height: 800 }
  const expected = [{ id: 'a', x: 10, y: 10 }]
  const seen = probe.readbackElements({ expected, actual: [null] }, 'poi', rect, { actual: [{ x: 11, y: 12 }] })
  assert.equal(seen[0].visible, true)
  const missing = probe.readbackElements({ expected, actual: [null] }, 'poi', rect, { actual: [null] })
  assert.equal(missing[0].visible, false)
})

test('overlay parity: 图钉颜色过滤走纯函数且不共享对象', () => {
  const source = [
    { id: 'poi', x: 1, y: 1 },
    { id: 'bus', x: 2, y: 2, color: BUS_COLOR },
    { id: 'default', x: 3, y: 3 }
  ]
  assert.deepEqual(pinsForColor(source).map(pin => pin.id), ['poi', 'default'])
  assert.deepEqual(pinsForColor(source, BUS_COLOR).map(pin => pin.id), ['bus'])
  assert.notEqual(pinsForColor(source)[0], source[0])
})

test('overlay parity: 真实画布读回为空或质心偏差都判红', () => {
  const offscreen = { expected: [{ id: 'a', x: 10, y: 10 }], actual: [{ x: 10, y: 10 }] }
  const visible = { expected: [{ id: 'a', x: 10, y: 10 }], actual: [{ x: 10, y: 10 }] }
  assert.deepEqual(probe.visibleProblems({ poi: offscreen, bus: { expected: [], actual: [] }, visible: { poi: visible, bus: { expected: [], actual: [] } } }), [])
  const missing = probe.visibleProblems({ poi: offscreen, bus: { expected: [], actual: [] }, visible: { poi: { expected: [], actual: [] }, bus: { expected: [], actual: [] } } })
  assert.ok(missing.some(item => item.includes('真实画布没有图钉')))
  const shifted = probe.visibleProblems({ poi: offscreen, bus: { expected: [], actual: [] }, visible: { poi: { expected: [{ id: 'a', x: 10, y: 10 }], actual: [{ x: 13, y: 10 }] }, bus: { expected: [], actual: [] } } })
  assert.ok(shifted.some(item => item.includes('真实画布偏差')))
})

test('overlay parity: 重复 id 不折叠为一条', () => {
  const result = probe.compareElements([pin('a', 10, 10), pin('a', 20, 20)], [pin('a', 10, 10)])
  assert.equal(result.summary.byDimension.count, 1)
})

test('overlay parity: 近距离错位不能靠最近邻互判通过', () => {
  const oldList = [pin('a', 100, 100), pin('b', 100, 110)]
  const newList = [pin('a', 100, 110), pin('b', 100, 100)]
  const result = probe.compareElements(oldList, newList)
  assert.ok(result.differences.some(item => item.dimension === 'hit'), JSON.stringify(result.differences))
})

test('overlay parity: 可见性差异带两侧语义', () => {
  const result = probe.compareElements([pin('a', 10, 10)], [pin('a', 10, 10, false)])
  assert.equal(result.differences[0].oldSide, 'layer')
  assert.equal(result.differences[0].newSide, 'pixel')
})

test('overlay parity: 严格模式与外部服务闸门都有显式开关', () => {
  assert.match(probeSource, /OVERLAY_STRICT === '1'/)
  assert.match(probeSource, /ALLOW_UNVERIFIED/)
  assert.match(probeSource, /外部服务未验证代码版本/)
  assert.match(probeSource, /let browser = null/)
  assert.match(probeSource, /const viewportIn = result\.comparison/)
  assert.match(probeSource, /versionVerified: !reused/)
  assert.match(probeSource, /cameraProblems/)
  assert.match(probeSource, /skipSpatialKinds: STRICT_PARITY/)
})
test('overlay parity: 视口内期望在离屏与真实画布都缺失时判红', () => {
  const expected = [{ id: 'p1', x: 10, y: 10 }]
  const empty = { expected: [], actual: [] }
  const problems = probe.visibleProblems({
    poi: { expected, actual: [null] },
    bus: empty,
    visible: { poi: { expected, actual: [null], width: 390, height: 800 }, bus: { ...empty, width: 390, height: 800 } }
  })
  assert.ok(problems.some(item => item.includes('视口内期望未渲染')), JSON.stringify(problems))
})

test('overlay parity: 两档相机不一致会报出并可跳过空间比较', () => {
  const problems = probe.cameraProblems(
    { zoom: 16, bearing: 0, pitch: 0, center: { lat: 25, lng: 118 } },
    { zoom: 17, bearing: 0.2, pitch: 0, center: { lat: 25.001, lng: 118 } }
  )
  assert.ok(problems.some(item => item.includes('zoom')), JSON.stringify(problems))
  const result = probe.compareElements([pin('a', 10, 10)], [pin('a', 30, 30)], { skipSpatial: true })
  assert.equal(result.summary.byDimension.coordinates, 0)
  assert.equal(result.summary.byDimension.hit, 0)
})

test('overlay parity: strict 下校车可跳过空间维度', () => {
  const result = probe.compareElements(
    [pin('a', 10, 10), pin('bus-1', 20, 20, true, 'bus')],
    [pin('a', 10, 10), pin('bus-1', 40, 40, true, 'bus')],
    { skipSpatialKinds: ['bus'] }
  )
  assert.equal(result.summary.byDimension.coordinates, 0)
})
