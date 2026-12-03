import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  DEV_ANCHORS,
  DEV_ANCHOR_SCREEN,
  DEV_DEFAULT_CENTER,
  DEV_FIXTURE_LINE_POINTS,
  DEV_FIXTURE_PIN_COLUMNS,
  DEV_FIXTURE_PIN_COUNT,
  DEV_FIXTURE_PIN_LAT_STEP,
  DEV_FIXTURE_PIN_LNG_STEP,
  DEV_FIXTURE_PIN_ROWS,
  DEV_PROBE_GLOBAL,
  DEV_PROBE_VIEWPORT,
  buildFixturePolyline,
  buildPinFixture,
  measureDevAnchors,
  parseMapDevQuery,
  resolveFixturePinIndices
} from '../map/core/dev-probe'

/** zoom 16 下 Web Mercator 每度对应多少屏幕像素（maplibre 512px 世界，bearing 0、无 pitch）。 */
function pixelsPerDegree(zoom: number, lat: number, axis: 'lng' | 'lat'): number {
  const worldPixels = 512 * Math.pow(2, zoom)
  const perDegreeLng = worldPixels / 360
  if (axis === 'lng') return perDegreeLng
  return perDegreeLng / Math.cos((lat * Math.PI) / 180)
}

test('空查询串：不激活调试层，全部回落缺省值', () => {
  const query = parseMapDevQuery('')
  assert.equal(query.active, false)
  assert.equal(query.lat, 31.2304)
  assert.equal(query.lng, 121.4737)
  assert.equal(query.zoom, 16)
  assert.equal(query.bearing, 0)
  assert.equal(query.glass, 'old')
  assert.equal(query.overlay, 'provider')
  assert.equal(query.fixture, 'none')
  assert.equal(query.measure, 'off')
})

test('只有白名单键才激活；白名单外的键被忽略', () => {
  assert.equal(parseMapDevQuery('?foo=1&bar=2').active, false)
  assert.equal(parseMapDevQuery('?fixture=pins200').active, true)
  assert.equal(parseMapDevQuery('?glass=new').active, true)
  // 拼错的键不参与解析，也不激活调试层。
  const typo = parseMapDevQuery('?fixure=pins200&measur=dom')
  assert.equal(typo.active, false)
  assert.equal(typo.fixture, 'none')
  assert.equal(typo.measure, 'off')
})

test('枚举只认白名单值，越界回落缺省', () => {
  const query = parseMapDevQuery('?glass=blue&overlay=canvas&fixture=pins400&measure=canvas')
  assert.equal(query.active, true)
  assert.equal(query.glass, 'old')
  assert.equal(query.overlay, 'provider')
  assert.equal(query.fixture, 'none')
  assert.equal(query.measure, 'off')

  const accepted = parseMapDevQuery('?glass=new&overlay=webgpu&fixture=pins200&measure=dom')
  assert.equal(accepted.glass, 'new')
  assert.equal(accepted.overlay, 'webgpu')
  assert.equal(accepted.fixture, 'pins200')
  assert.equal(accepted.measure, 'dom')
})

test('数值参数校验区间：zoom 3–19、bearing 0–359、lat ±85、lng ±180', () => {
  assert.equal(parseMapDevQuery('?zoom=3').zoom, 3)
  assert.equal(parseMapDevQuery('?zoom=19').zoom, 19)
  assert.equal(parseMapDevQuery('?zoom=2').zoom, 16)
  assert.equal(parseMapDevQuery('?zoom=25').zoom, 16)
  assert.equal(parseMapDevQuery('?bearing=359').bearing, 359)
  assert.equal(parseMapDevQuery('?bearing=360').bearing, 0)
  assert.equal(parseMapDevQuery('?lat=90').lat, 31.2304)
  assert.equal(parseMapDevQuery('?lng=181').lng, 121.4737)
  assert.equal(parseMapDevQuery('?lat=31.2344&lng=121.4777').lat, 31.2344)
  assert.equal(parseMapDevQuery('?lat=31.2344&lng=121.4777').lng, 121.4777)
  assert.equal(parseMapDevQuery('?zoom=abc').zoom, 16)
})

test('?fixture=pins200：20×10 等距网格，相邻中心 ≥18px', () => {
  const pins = buildPinFixture()
  assert.equal(pins.length, DEV_FIXTURE_PIN_COUNT)
  assert.equal(DEV_FIXTURE_PIN_COUNT, 200)
  assert.equal(DEV_FIXTURE_PIN_COLUMNS, 20)
  assert.equal(DEV_FIXTURE_PIN_ROWS, 10)

  const lngPixels = pixelsPerDegree(16, DEV_DEFAULT_CENTER.lat, 'lng') * DEV_FIXTURE_PIN_LNG_STEP
  const latPixels = pixelsPerDegree(16, DEV_DEFAULT_CENTER.lat, 'lat') * DEV_FIXTURE_PIN_LAT_STEP
  assert.ok(lngPixels >= 18, '经向相邻间距 ' + lngPixels.toFixed(2) + 'px 应 ≥18px')
  assert.ok(latPixels >= 18, '纬向相邻间距 ' + latPixels.toFixed(2) + 'px 应 ≥18px')

  // 首行逐列等距；列间距在两点间恒定。
  const firstRowGaps = pins.slice(1, DEV_FIXTURE_PIN_COLUMNS).map((pin, index) => pin.lng - pins[index]!.lng)
  for (const gap of firstRowGaps) assert.ok(Math.abs(gap - DEV_FIXTURE_PIN_LNG_STEP) < 1e-12)

  // 网格以中心对称：包围盒中心即 DEV_DEFAULT_CENTER。
  const lngs = pins.map(pin => pin.lng)
  const lats = pins.map(pin => pin.lat)
  const midLng = (Math.min(...lngs) + Math.max(...lngs)) / 2
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2
  assert.ok(Math.abs(midLng - DEV_DEFAULT_CENTER.lng) < 1e-9)
  assert.ok(Math.abs(midLat - DEV_DEFAULT_CENTER.lat) < 1e-9)
})

test('?fixture=cluster/bus 由 dev-probe 解析两簇相邻网格，页面不自抄索引', () => {
  const page = readFileSync(new URL('../app/pages/map/index.vue', import.meta.url), 'utf8')
  assert.match(page, /probe\.resolveFixturePinIndices\(mapDevFixture\)/)
  assert.doesNotMatch(page, /\[0, 1, 2, 3\], \[100, 101, 102, 103\]/)
  const pins = buildPinFixture()
  const expectedTotals = { cluster: 8, bus: 6 } as const
  for (const name of ['cluster', 'bus'] as const) {
    const groups = resolveFixturePinIndices(name)
    assert.equal(groups.length, 2, name + ' 应有两簇')
    assert.equal(new Set(groups.flat()).size, groups.flat().length, name + ' 索引不得重复')
    assert.ok(groups.flat().length >= expectedTotals[name], name + ' 总计数不得退化')
    const centers: Array<{ lng: number, lat: number }> = []
    for (const indices of groups) {
      assert.ok(indices.length >= 3, name + ' 每簇至少 3 个元素')
      const cluster = indices.map(index => pins[index]!)
      assert.ok(cluster.every(Boolean), name + ' 索引必须落在 fixture 内')
      const lngs = cluster.map(pin => pin.lng)
      const lats = cluster.map(pin => pin.lat)
      assert.ok(Math.max(...lngs) - Math.min(...lngs) <= DEV_FIXTURE_PIN_LNG_STEP * 4)
      assert.ok(Math.max(...lats) - Math.min(...lats) <= DEV_FIXTURE_PIN_LAT_STEP * 4)
      centers.push({ lng: lngs.reduce((a, b) => a + b, 0) / lngs.length, lat: lats.reduce((a, b) => a + b, 0) / lats.length })
    }
    assert.ok(Math.abs(centers[0]!.lng - centers[1]!.lng) > DEV_FIXTURE_PIN_LNG_STEP * 5
      || Math.abs(centers[0]!.lat - centers[1]!.lat) > DEV_FIXTURE_PIN_LAT_STEP * 2, name + ' 两簇必须分离')
  }
})

test('?fixture=pins200 折线：30 点、横跨网格、纬度有振幅', () => {
  const line = buildFixturePolyline()
  assert.equal(line.length, DEV_FIXTURE_LINE_POINTS)
  assert.equal(DEV_FIXTURE_LINE_POINTS, 30)
  for (let index = 1; index < line.length; index += 1) {
    assert.ok(line[index]!.lng > line[index - 1]!.lng, '折线经度应单调递增')
  }
  const lats = line.map(point => point.lat)
  assert.ok(Math.max(...lats) - Math.min(...lats) > 0, '折线应有纬度振幅')
})

test('三点锚常量：中心/东北/西南，zoom 16 bearing 0', () => {
  assert.deepEqual(DEV_ANCHORS.map(anchor => anchor.id), ['center', 'north-east', 'south-west'])
  assert.deepEqual(DEV_ANCHORS[0]!.point, { lng: 121.4737, lat: 31.2304, crs: 'WGS84' })
  assert.deepEqual(DEV_ANCHORS[1]!.point, { lng: 121.4777, lat: 31.2344, crs: 'WGS84' })
  assert.deepEqual(DEV_ANCHORS[2]!.point, { lng: 121.4697, lat: 31.2264, crs: 'WGS84' })
  assert.deepEqual(DEV_PROBE_VIEWPORT, { width: 390, height: 844, deviceScaleFactor: 2 })
  assert.equal(DEV_PROBE_GLOBAL, '__mapProbe')
})

test('measureDevAnchors：命中常量时 delta 为 0，偏移 1.5px 时超阈值', () => {
  const exact = measureDevAnchors((point) => {
    const matched = DEV_ANCHORS.find(anchor => anchor.point.lng === point.lng && anchor.point.lat === point.lat)
    if (!matched) return null
    return DEV_ANCHOR_SCREEN[matched.id] ?? null
  })
  assert.equal(exact.length, 3)
  for (const reading of exact) {
    assert.ok(reading.actual !== null)
    assert.equal(reading.delta, 0)
  }

  const shifted = measureDevAnchors((point) => {
    const matched = DEV_ANCHORS.find(anchor => anchor.point.lng === point.lng && anchor.point.lat === point.lat)
    const base = matched ? DEV_ANCHOR_SCREEN[matched.id] : null
    if (!base) return null
    return { x: base.x + 1.5, y: base.y }
  })
  for (const reading of shifted) assert.ok((reading.delta ?? 0) > 1)
})

test('measureDevAnchors：投影失败返回 null，不伪造 0', () => {
  const readings = measureDevAnchors(() => null)
  assert.equal(readings.length, 3)
  for (const reading of readings) {
    assert.equal(reading.actual, null)
    assert.equal(reading.delta, null)
  }
})
