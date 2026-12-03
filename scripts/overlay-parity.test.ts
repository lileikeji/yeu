import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { samplePinPresence, samplePointPresence } from '../app/gpu/overlay/geometry'
import { BUS_COLOR, pinsForColor } from '../app/gpu/overlay/levels'
import { isStaleOverlayAttempt, nextOverlayRetry, OVERLAY_MAX_RETRIES, overlayFallbackNotice, resolveOverlayAvailability, shouldHideProviderLayers } from '../app/gpu/overlay/availability'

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
  assert.match(page, /if \(!renderer\.ready\) \{/)
  assert.match(page, /fallbackOverlayToProvider\('init', generation\)/)
  assert.match(page, /function fallbackOverlayToProvider\(reason: string, generation\?: number\)/)
  // DOM 接线只能读源码：模板宿主、data 属性与 onLost 回调由运行期绑定，纯函数断言不到。
  assert.match(page, /data-overlay-fallback-text/)
  assert.match(page, /mapDevOverlayEngine\.value = 'webgpu'/)
  assert.match(page, /renderer\.onLost = \(\) =>/)
  assert.match(renderer, /this\.onLost\?\.\(\)/)
  assert.match(renderer, /readPins\(color: string = PIN_COLOR\)/)
  assert.match(renderer, /buildPinVertices\(expected, PIN_RADIUS, color\)/)
  assert.match(renderer, /pinsForColor\(this\.pins, color\)/)
  assert.match(renderer, /\(center\.x \+ 0\.5\) \/ frame\.scale/)
})

test('overlay parity: 迟到挂载与回落文案由纯函数决定', () => {
  assert.equal(isStaleOverlayAttempt(undefined, 2), false)
  assert.equal(isStaleOverlayAttempt(2, 3), true)
  assert.equal(isStaleOverlayAttempt(3, 3), false)
  assert.equal(overlayFallbackNotice('lost'), '覆盖物渲染中断，已切回标准图层')
  assert.equal(overlayFallbackNotice('init'), '覆盖物暂时不可用，已切回标准图层')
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

test('overlay parity: 采样路径用实际像素坐标而非期望坐标', () => {
  const rect = { left: 0, top: 44, width: 390, height: 800 }
  const pins = probe.readbackElements({ expected: [{ id: 'a', x: 10, y: 10 }], actual: [] }, 'poi', rect, [{ id: 'a', visible: true, x: 12.4, y: 11.6 }])
  assert.deepEqual(pins, [{ kind: 'poi', id: 'a', screenX: 12.4, screenY: 55.6, visible: true, size: 14 }])
  const lines = probe.lineElements({ lineExpected: [{ id: 'l1', x: 10, y: 10 }] }, rect, [{ id: 'l1', visible: true, x: 11.2, y: 9.4 }])
  assert.deepEqual(lines, [{ kind: 'line', id: 'l1', screenX: 11.2, screenY: 53.4, visible: true, size: 2 }])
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
  assert.match(probeSource, /scenarioViewport/)
  assert.match(probeSource, /versionVerified: !reused/)
  assert.match(probeSource, /cameraProblems/)
  assert.doesNotMatch(probeSource, /skipSpatialKinds: STRICT_PARITY/)
  assert.match(probeSource, /strictDifferences > 0/)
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

test('overlay parity: strict 下校车同样比较坐标', () => {
  const result = probe.compareElements(
    [pin('a', 10, 10), pin('bus-1', 20, 20, true, 'bus')],
    [pin('a', 10, 10), pin('bus-1', 40, 40, true, 'bus')]
  )
  assert.ok(result.summary.byDimension.coordinates > 0)
})

test('overlay parity: 逐点采样要求中心与环同时命中', () => {
  const width = 100
  const height = 100
  const pixels = new Uint8Array(width * height * 4)
  const paint = (target, x, y) => {
    const index = (y * width + x) * 4
    target[index] = 226
    target[index + 1] = 69
    target[index + 2] = 47
    target[index + 3] = 255
  }
  for (let y = -12; y <= 12; y += 1) {
    for (let x = -12; x <= 12; x += 1) {
      if (x * x + y * y <= 144) paint(pixels, 60 + x, 60 + y)
    }
  }
  const [full, missing] = samplePinPresence(pixels, width, height, [
    { id: 'full', x: 30, y: 30 },
    { id: 'missing', x: 80, y: 80 }
  ], 2, '#e2452f')
  assert.equal(full.visible, true)
  assert.equal(full.centerHit, true)
  assert.ok(typeof full.x === 'number' && Math.abs(full.x - 30) <= 1)
  assert.ok(typeof full.y === 'number' && Math.abs(full.y - 30) <= 1)
  assert.ok(full.ringHits >= 7)
  assert.equal(missing.visible, false)

  const lone = new Uint8Array(width * height * 4)
  paint(lone, 60, 60)
  const [centerOnly] = samplePinPresence(lone, width, height, [{ id: 'lone', x: 30, y: 30 }], 2, '#e2452f')
  assert.equal(centerOnly.centerHit, true)
  assert.equal(centerOnly.ringHits, 0)
  assert.equal(centerOnly.visible, false)
})

test('overlay parity: 折线采样按最近像素距离判定', () => {
  const width = 100
  const height = 100
  const pixels = new Uint8Array(width * height * 4)
  const index = (61 * width + 60) * 4
  pixels[index] = 220
  pixels[index + 1] = 38
  pixels[index + 2] = 38
  pixels[index + 3] = 255
  const [near, far] = samplePointPresence(pixels, width, height, [
    { id: 'near', x: 30, y: 30 },
    { id: 'far', x: 10, y: 10 }
  ], 2, '#dc2626', 60, 2)
  assert.equal(near.visible, true)
  assert.equal(near.distance, 0.5)
  assert.equal(far.visible, false)
  assert.equal(far.distance, null)
})

test('overlay parity: 折线元素可见性取逐点采样覆盖期望', () => {
  const elements = probe.lineElements(
    { lineExpected: [{ id: 'line-1', x: 10, y: 20 }, { id: 'line-2', x: 30, y: 40 }] },
    { left: 0, top: 0, width: 390, height: 800 },
    [{ visible: false }, { visible: true }]
  )
  assert.equal(elements[0].visible, false)
  assert.equal(elements[1].visible, true)
  assert.equal(elements[1].screenY, 40)
})

test('overlay parity: 八个 fixture 场景与四维严格预算', () => {
  assert.equal(probe.SCENARIOS.length, 8)
  const source = readFileSync(resolve('scripts/probe-overlay-parity.mjs'), 'utf8')
  assert.match(source, /strictDimensions = \['count', 'coordinates', 'visibility', 'hit'\]/)
  assert.match(source, /fixture: 'line', zoom: '14'/)
  assert.match(source, /aggregateResults/)
  assert.match(source, /runs\.push\(await runOnce\(browser, headless, scenario\)/)
})

test('overlay parity: 视口边界含边缘、越界排除', () => {
  const rect = { left: 10, top: 20, width: 100, height: 50 }
  assert.equal(probe.inViewport(10, 20, rect), true)
  assert.equal(probe.inViewport(110, 70, rect), true)
  assert.equal(probe.inViewport(9.99, 20, rect), false)
  assert.equal(probe.inViewport(110.01, 20, rect), false)
  assert.equal(probe.inViewport(10, 70.01, rect), false)
})

test('overlay parity: 真实点击按档位区分 DOM 与 canvas 来源', () => {
  assert.match(page, /recordMapDevHit\(pin\.id, 'dom'\)/)
  assert.match(page, /recordMapDevHit\(hit, 'canvas'\)/)
  assert.match(page, /<template v-if="mapDevQuery && mapDevQuery\.active && !mapOverlayRequested">/)
  assert.match(page, /mapDevFixture !== 'none' \? 'pointer-events-auto' : ''/)
  assert.match(page, /lastHitSource: mapDevLastHitSource/)
  assert.match(probeSource, /source: window\.__mapProbe\?\.lastHitSource/)
  assert.match(probeSource, /clickPoint\?\.expectedId && oldClick\?\.source !== 'dom'/)
  assert.match(probeSource, /clickPoint\?\.expectedId && newClick\?\.source !== 'canvas'/)
})

test('overlay parity: 采样共用一帧并显式抓帧清帧', () => {
  assert.match(renderer, /private async ensureFrame\(\)/)
  assert.match(renderer, /async captureFrame\(\): Promise<boolean> \{[\s\S]*?this\.frame = null/)
  assert.match(renderer, /clearFrame\(\): void \{/)
  assert.match(renderer, /const frame = await this\.ensureFrame\(\)/)
  assert.match(page, /captureFrame: \(\) => mapDevOverlay\?\.captureFrame/)
  assert.match(page, /clearFrame: \(\) => \{ mapDevOverlay\?\.clearFrame/)
  assert.match(probeSource, /await probe\.captureFrame\(\)/)
  assert.match(probeSource, /probe\.clearFrame\(\)/)
  assert.match(probeSource, /newClick\?\.hit !== oldClick\?\.hit|oldClick\?\.hit !== newClick\?\.hit/)
})

test('overlay parity: 采样缺失计入坐标差异而不是回退期望值', () => {
  const result = probe.compareElements(
    [pin('a', 10, 10)],
    [{ ...pin('a', 10, 10), sampleMissing: true }]
  )
  assert.ok(result.summary.byDimension.coordinates > 0)
  assert.equal(result.summary.byDimension.visibility, 0)
})

test('overlay parity: 视口边界允许 1px 采样容差', () => {
  const rect = { left: 10, top: 20, width: 100, height: 50 }
  assert.equal(probe.inViewport(9.5, 20, rect, 1), true)
  assert.equal(probe.inViewport(8.9, 20, rect, 1), false)
  assert.equal(probe.inViewport(10, 70.5, rect, 1), true)
})

test('overlay parity: 旧档可见性来自 DOM 命中而不是硬编码', () => {
  const snapshot = {
    overlayRect: { left: 0, top: 0, width: 390, height: 800 },
    fixtureName: 'pins200',
    pinExpected: [{ id: '1', x: 10, y: 10 }, { id: '2', x: 20, y: 20 }],
    providerLayers: {},
    lineExpected: []
  }
  const elements = probe.oldElements(snapshot, [
    { id: '1', x: 10, y: 10, visible: true },
    { id: '2', x: 20, y: 20, visible: false }
  ])
  assert.deepEqual(elements.map(element => element.visible), [true, false])
})

test('overlay parity: 采样器能识别 2px 真实位移', () => {
  const width = 120
  const height = 120
  const pixels = new Uint8Array(width * height * 4)
  for (let y = 46; y <= 74; y += 1) {
    for (let x = 48; x <= 76; x += 1) {
      const index = (y * width + x) * 4
      pixels[index] = 0xe2
      pixels[index + 1] = 0x45
      pixels[index + 2] = 0x2f
      pixels[index + 3] = 0xff
    }
  }
  const [sample] = samplePinPresence(pixels, width, height, [{ id: 'shifted', x: 30, y: 30 }], 2, '#e2452f')
  assert.equal(sample.visible, true)
  assert.ok(Math.abs(member(sample.x) - 31.25) <= 0.5)
  assert.ok(Math.abs(member(sample.y) - 30.25) <= 0.5)
})

test('overlay parity: 密集邻钉只统计半径一半内的像素', () => {
  const width = 100
  const height = 100
  const pixels = new Uint8Array(width * height * 4)
  const paint = (x: number, y: number) => {
    const index = (y * width + x) * 4
    pixels[index] = 0xe2
    pixels[index + 1] = 0x45
    pixels[index + 2] = 0x2f
    pixels[index + 3] = 255
  }
  paint(20, 20)
  paint(14, 20)
  const [first] = samplePinPresence(pixels, width, height, [
    { id: 'a', x: 20, y: 20 },
    { id: 'b', x: 30, y: 20 }
  ], 1, '#e2452f')
  assert.ok(Math.abs(member(first.x) - 20) <= 0.5)
})
test('overlay parity: 画布边缘的图钉只用中心判可见', () => {
  const width = 100
  const height = 100
  const pixels = new Uint8Array(width * height * 4)
  for (let y = 37; y <= 43; y += 1) {
    for (let x = 1; x <= 7; x += 1) {
      const index = (y * width + x) * 4
      pixels[index] = 0xe2
      pixels[index + 1] = 0x45
      pixels[index + 2] = 0x2f
      pixels[index + 3] = 255
    }
  }
  const [edge] = samplePinPresence(pixels, width, height, [{ id: 'edge', x: 2, y: 20 }], 2, '#e2452f')
  assert.equal(edge.centerHit, true)
  assert.ok(edge.ringHits < 7)
  assert.equal(edge.visible, true)
})
test('overlay parity: GPU 点击、帧尺寸与渲染计数已接线', () => {
  assert.match(probeSource, /samplePoints\(\[\{ id: 'click'/)
  assert.match(probeSource, /clickPixel\?\.distance != null && clickPixel\.distance <= 1/)
  assert.match(probeSource, /elementFromPoint\(expectedX, expectedY\)/)
  assert.match(probeSource, /comparison\.rendered = rendered/)
  assert.match(renderer, /this\.frame\.width === this\.canvas\.width/)
  assert.match(probeSource, /finally \{\n {6}if \(typeof probe\.clearFrame === 'function'\)/)
})

test('overlay production: dev/prod/参数开关矩阵', () => {
  const resolve = (input: Record<string, unknown>) => resolveOverlayAvailability({
    dev: false,
    hasGpu: true,
    ...input
  })
  assert.equal(resolve({ dev: true }).engine, 'webgpu')
  assert.equal(resolve({ dev: true, search: '?overlay=old' }).engine, 'provider')
  assert.equal(resolve({ dev: false }).engine, 'provider')
  assert.equal(resolve({ dev: false, grayEnabled: true }).engine, 'webgpu')
  assert.equal(resolve({ dev: false, hasGpu: false, grayEnabled: true }).engine, 'provider')
  assert.equal(resolve({ dev: false, search: '?overlay=new' }).engine, 'webgpu')
  assert.equal(resolve({ dev: false, search: '?overlay=webgpu' }).engine, 'webgpu')
  assert.equal(resolve({ dev: false, search: '?overlay=provider' }).engine, 'provider')
  assert.equal(resolve({ dev: true, search: '?overlay=old' }).retryLimit, 0)
})

test('overlay production: 失败重试最多 3 次', () => {
  assert.equal(OVERLAY_MAX_RETRIES, 3)
  assert.deepEqual(nextOverlayRetry(0), { retry: true, retries: 1, delayMs: 250 })
  assert.deepEqual(nextOverlayRetry(2), { retry: true, retries: 3, delayMs: 750 })
  assert.deepEqual(nextOverlayRetry(3), { retry: false, retries: 3, delayMs: 0 })
})

test('overlay production: 页面接线与单一路径绘制', () => {
  assert.match(page, /resolveOverlayAvailability\(/)
  assert.match(page, /hasGpu: hasWebGpu\(\)/)
  assert.match(page, /const mapOverlayRequested = mapOverlayAvailability.enabled/)
  assert.match(page, /data-map-dev-overlay/)
  assert.doesNotMatch(page, /v-if="mapOverlayEnabled"/)
  assert.doesNotMatch(page, /v-if="mapOverlayRequested"/)
  assert.match(page, /if \(!canvas \|\| !mapOverlayRequested\) return/)
  assert.match(page, /shouldHideProviderLayers\(mapDevOverlayEngine.value, mapDevOverlay\?\.ready === true\)/)
  assert.equal(shouldHideProviderLayers('webgpu', true), true)
  assert.equal(shouldHideProviderLayers('webgpu', false), false)
  assert.equal(shouldHideProviderLayers('provider', true), false)
  assert.deepEqual(probe.visibleBusinessLayers({ 'yeu-preview-poi-pins': true, 'yeu-campus-boundary-line': true }), ['yeu-preview-poi-pins'])
  assert.deepEqual(probe.visibleBusinessLayers({ 'yeu-preview-poi-pins': false, 'yeu-bus-vehicles': false }), [])
  assert.match(page, /fallbackOverlayToProvider\('lost', generation\)/)
  assert.match(page, /fallbackOverlayToProvider\('init', generation\)/)
  assert.match(page, /setBusinessLayersVisible\?\.\(true\)/)
  // 恢复提供方图层前先解除细粒度覆盖，否则 POI / 聚合 / 校车一直缺在图上。
  assert.match(page, /function showProviderLayers\(\): void \{\r?\n {2}\/\/[^\n]*\r?\n {2}mapProvider\.value\?\.setOverlayCoveredLayers\?\.\(false\)/)
  // 覆盖层失效键必须带每个 pin 的 id 与坐标；只比数量与首末点会命中已不存在的 cluster id。
  assert.match(page, /const signature = pins\.map\(pin => pin\.id \+ ',' \+ pin\.x \+ ',' \+ pin\.y/)
  assert.match(page, /mapOverlayMountGeneration \+= 1/)
  assert.match(page, /const stale = \(\): boolean => generation !== mapOverlayMountGeneration/)
  assert.match(page, /if \(!mapDevLayersHidden\) return/)
  assert.match(page, /dataset\.overlayError/)
  assert.match(page, /mapOverlayMountGeneration \+= 1\r?\n {4}clearMapOverlayRetry\(\)\r?\n {4}stopCanvas\(\)/)
  assert.match(page, /:data-overlay-requested="mapOverlayClientReady && mapOverlayRequested \? '1' : '0'"/)
  assert.match(page, /:data-overlay-reason="mapOverlayClientReady \? mapOverlayAvailability\.reason : 'ssr'"/)
  assert.match(page, /ref="mapDevOverlayHost"/)
  assert.match(page, /handleMapOverlayClick/)
  assert.match(page, /filteredPois\.value\.find\(item => item\.id === hit\)/)
  // bus- 前缀不再直接 return：校车图钉命中要进既有 bus 卡，覆盖物接管后校车才点得开。
  assert.match(page, /handlePinFeatureSelected\(\{\r?\n {6}kind: 'bus'/)
  // 覆盖物自己聚出来的簇要桥接既有簇卡，否则 provider 聚合层被隐藏后点聚合没反应。
  assert.match(page, /handlePinFeatureSelected\(\{ kind: 'cluster', id: cluster\.id, point: cluster\.point, count: cluster\.count \}\)/)
  // 接管时只关覆盖层真正重绘的图层，站点 / 终点 / 校外公交留给 provider。
  assert.match(page, /if \(provider\.setOverlayCoveredLayers\) \{/)
  assert.match(page, /addEventListener\('click', handleMapOverlayClick\)/)
  assert.match(page, /if \(import\.meta\.dev\) \(window as unknown as Record<string, unknown>\)\.__mapOverlayProbe/)
  assert.doesNotMatch(page, /^ {4}mapOverlayRetries = 0$/m)
  assert.match(page, /clearMapOverlayRetry\(\)\r?\n {4}stopCanvas\(\)/)
  assert.match(page, /stopProvider\(\)\r?\n {2}\}\)\r?\n\}, \{ immediate: true \}\)/)
})

test('overlay production: 覆盖物接管后只隐藏它重绘的图层', () => {
  const maplibreProvider = readFileSync(resolve('map/providers/maplibre/provider.ts'), 'utf8')
  const coreProvider = readFileSync(resolve('map/core/provider.ts'), 'utf8')
  assert.match(coreProvider, /setOverlayCoveredLayers\?\(covered: boolean\): void/)
  assert.match(maplibreProvider, /const OVERLAY_COVERED_LAYER_IDS = \[/)
  assert.match(maplibreProvider, /setOverlayCoveredLayers\(covered: boolean\): void \{/)
  // 高德侧要留覆盖状态：重建聚合 / 标点时按它决定是否上屏，否则覆盖期间又被挂回来。
  const amapProvider = readFileSync(resolve('map/providers/amap/provider.ts'), 'utf8')
  assert.match(amapProvider, /private overlayCovered = false/)
  assert.match(amapProvider, /if \(this\.overlayCovered === covered\) return/)
  assert.match(amapProvider, /if \(!this\.businessLayersVisible \|\| this\.overlayCovered\) cluster\.setMap\(null\)/)
  assert.match(amapProvider, /if \(this\.businessLayersVisible && !this\.overlayCovered\) this\.map\.add\(marker\)/)
  assert.match(page, /provider\.setOverlayCoveredLayers\?\.\(false\)/)
})

test('overlay production: 双绘判定与 provider 的 OVERLAY_COVERED_LAYER_IDS 同源', () => {
  const maplibreProvider = readFileSync(resolve('map/providers/maplibre/provider.ts'), 'utf8')
  const layerIds = new Map(
    [...maplibreProvider.matchAll(/const ([A-Z_]+_LAYER_ID) = '([^']+)'/g)].map(match => [match[1]!, match[2]!])
  )
  const declaration = /export const OVERLAY_COVERED_LAYER_IDS = \[([\s\S]*?)\]/.exec(maplibreProvider)
  assert.ok(declaration, 'provider 必须导出 OVERLAY_COVERED_LAYER_IDS')
  const providerIds = declaration![1]!
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
    .map(name => layerIds.get(name))
  assert.deepEqual(providerIds, probe.OVERLAY_COVERED_LAYER_IDS)
  // transit 路线 / 站点 / 车辆是本 PR 有意留给 provider 的，不能算双绘。
  assert.deepEqual(probe.visibleBusinessLayers({
    'yeu-preview-poi-pins': true,
    'yeu-bus-vehicles': true,
    'yeu-transit-route-lines': true,
    'yeu-transit-terminals': true,
    'yeu-transit-vehicle-dots': true,
    'yeu-bus-stop-dots': true
  }), ['yeu-preview-poi-pins', 'yeu-bus-vehicles'])
})

test('overlay production: 探针旧档显式 old、新档走默认开关', () => {
  assert.match(probeSource, /mapUrl\(\{ fixture, zoom, overlay: 'old' \}\)/)
  assert.match(probeSource, /mapUrl\(\{ fixture, zoom \}\)/)
  assert.doesNotMatch(probeSource, /overlay: 'webgpu'/)
})

test('overlay production: console 5xx 只豁免已知本地噪声', () => {
  assert.deepEqual(probe.consoleProblems(['Failed to load resource: the server responded with a status of 500'], ['http://127.0.0.1:3100/api/public/track']), [])
  assert.deepEqual(probe.consoleProblems(['Failed to load resource: the server responded with a status of 500'], ['http://127.0.0.1:3100/api/public/bus-rt']), [])
  assert.equal(probe.consoleProblems(['Failed to load resource: the server responded with a status of 503'], ['http://127.0.0.1:3100/api/public/places']).length, 1)
  assert.equal(probe.consoleProblems(['Failed to load resource: the server responded with a status of 500'], ['https://evil.example/api/public/track']).length, 1)
  assert.equal(probe.consoleProblems(['Admin secret is not configured'], ['http://127.0.0.1:3100/api/admin/session']).length, 0)
  assert.equal(probe.consoleProblems(['Admin secret is not configured'], ['http://127.0.0.1:3100/api/public/track']).length, 1)
  assert.equal(probe.consoleProblems(['Admin secret is not configured'], ['']).length, 0)
  assert.equal(probe.consoleProblems(['Failed to load resource: the server responded with a status of 500'], ['']).length, 1)
  assert.equal(probe.consoleProblems(['Admin secret is not configured'], ['https://evil.example/api/admin/session']).length, 1)
  assert.equal(probe.consoleProblems(['WebGPU device lost'], []).length, 0)
})

function member(value: number | null): number {
  assert.notEqual(value, null)
  return value as number
}
