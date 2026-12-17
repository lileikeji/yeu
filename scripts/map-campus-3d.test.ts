import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { buildCampus3dCatalog } from '../app/utils/campus3d-map'
import { createNativeMapPlace } from '../app/utils/map-native-search'
import { mergePublicMapPlaces } from '../app/utils/public-catalog'
import { amapImportedAreas } from '../data/seeds/amap-imported-areas'
import { amapImportedPlaces } from '../data/seeds/amap-imported-places'
import { campusMapReferencePlaces } from '../data/seeds/preview-places'
import { gcj02ToWgs84 } from '../shared/utils/coordinate-convert'

const view = readFileSync('app/components/map/Campus3dView.vue', 'utf8')
const viewer = readFileSync('scripts/campus-3d-src/viewer.js', 'utf8')

test('地图默认进入精细校园，实时叮叮车使用同一 iframe 切换到原车道模型', () => {
  assert.match(view, /transitActive = ref\(false\)/)
  assert.match(view, /transitActive\.value\s*\? '\/campus-3d\/\?v=[^']+&embed=1'\s*: '\/campus-3d\/v8\/\?embed=1'/)
  assert.equal(view.match(/<iframe\b/g)?.length, 1)
  assert.match(view, /:key="iframeSrc"/)
  assert.match(view, /event\.source !== frameRef\.value\?\.contentWindow/)
  assert.match(view, /event\.origin !== window\.location\.origin/)
  assert.match(view, /campus3d:ready[\s\S]*?postToFrame\(\{ type: 'campus3d:transit' \}\)/)
  assert.match(view, /campus3d:campus/)
})

test('叮叮车使用原有跟车入口，支持暂停、返回精细校园和退出到 2D', () => {
  assert.match(viewer, /campus3d:transit[\s\S]*?\$\('#ride'\)\.click\(\)/)
  assert.match(viewer, /campus3d:campus/)
  assert.match(viewer, /\$\('#journey #head'\)/)
  assert.match(viewer, /campus3d:close/)
  assert.match(viewer, /trip\?\.setPaused\(!activeState\)/)
})

test('南门天桥、养正和学生街定位到各自机位，不把新区学生街带到旧区', () => {
  const window = {} as { southViewFor: (name: string) => string | undefined }
  runInNewContext(readFileSync('scripts/campus-3d-src/south-places.js', 'utf8'), { window })
  assert.equal(window.southViewFor('仰恩大学旧区学生街'), 'street')
  assert.equal(window.southViewFor('第一教学区南门'), 'gate')
  assert.equal(window.southViewFor('旧区南门天桥'), 'bridge')
  assert.equal(window.southViewFor('养正便利店'), 'steps')
  assert.equal(window.southViewFor('新区学生街'), undefined)
  assert.equal(window.southViewFor('第二教学区南门'), undefined)
})

test('三维校园和地图用同一份目录与选中 ID，不再按同名地点去重', () => {
  assert.match(view, /type: 'campus3d:catalog'/)
  assert.match(view, /campus3d:select/)
  assert.match(view, /campus3d:clear/)
  assert.doesNotMatch(view, /lastSentFocus|focusPlaceName/)
  const source = readFileSync('app/pages/map/index.vue', 'utf8')
  assert.doesNotMatch(source, /\bbuildCampus3dCatalog\b/)
  assert.match(view, /buildCampus3dCatalog\(props\.catalog\)/)
  assert.match(source, /:catalog="campus3dCatalog"/)
  assert.match(source, /@select="selectCampus3dItem"/)
  assert.match(source, /@clear="clearCampus3dItem"/)
  assert.match(source, /selectPoi\(place\)/)
  assert.match(source, /selectArea\(area\)/)
})

test('真实地图目录完整保留同名区域和无坐标地点，按 ID 筛选并转换 WGS84', () => {
  const places = mergePublicMapPlaces(campusMapReferencePlaces, [], amapImportedPlaces)
  const gate = places.find(p => p.id === 'amap-import-row-004')!
  const preview = places.find(p => p.point === null)!
  const fields = amapImportedAreas.filter(a => a.name === '操场')
  assert.ok(fields.length >= 2)
  const field = fields[1]!
  assert.equal(field.geometrySource, 'wia-shape-batch')
  const result = buildCampus3dCatalog({
    places, visiblePlaces: [gate], nativePlaces: [], areas: amapImportedAreas, visibleAreas: [field],
    selectedPoi: null, selectedArea: field
  })
  assert.deepEqual(structuredClone(result), result)
  assert.equal(result.items.length, places.length + amapImportedAreas.length)
  assert.deepEqual(result.selected, { kind: 'area', id: field.id })
  assert.deepEqual(result.items.filter(p => p.visible).map(p => p.id), [gate.id, field.id])
  const mapped = result.items.find(p => p.id === field.id)!
  const vertex = field.paths[0]![0]!
  const wgs = gcj02ToWgs84(vertex.lng, vertex.lat)
  assert.ok(mapped.kind === 'area')
  assert.deepEqual(mapped.paths[0]![0], [wgs.longitude, wgs.latitude])
  const pin = result.items.find(p => p.id === gate.id)!
  assert.ok(pin.kind === 'poi' && pin.point)
  assert.equal(gate.point?.crs, 'GCJ-02')
  const gps = gcj02ToWgs84(gate.point.lng, gate.point.lat)
  assert.deepEqual(pin.point, [gps.longitude, gps.latitude])
  assert.equal(pin.searchText, gate.searchText)
  const reference = result.items.find(p => p.id === preview.id)!
  assert.ok(reference.kind === 'poi')
  assert.equal(reference.point, null)
  assert.equal(reference.number, preview.officialPlanNumber)
})

test('临时搜索点在结果收起后仍可选，清空和同名重选会产生独立选中状态', () => {
  const places = mergePublicMapPlaces(campusMapReferencePlaces, [], amapImportedPlaces)
  const native = createNativeMapPlace({ ...amapImportedPlaces[0]!, id: 'session', source: 'amap-native' }, null)
  const input = {
    places, visiblePlaces: [], nativePlaces: [native], areas: [], visibleAreas: [],
    selectedPoi: native, selectedArea: null
  }
  const found = buildCampus3dCatalog(input)
  const pinned = buildCampus3dCatalog({ ...input, nativePlaces: [] })
  assert.deepEqual(found, pinned)
  assert.equal(found.items.filter(p => p.id === native.id).length, 1)
  assert.equal(found.items.filter(p => p.name === native.name).length, 2)
  assert.equal(found.items.find(p => p.id === native.id)?.visible, true)
  assert.deepEqual(pinned.selected, { kind: 'poi', id: native.id })
  assert.equal(buildCampus3dCatalog({ ...input, selectedPoi: null }).selected, null)
  assert.deepEqual(buildCampus3dCatalog(input).selected, found.selected)
  const published = { ...places[0]!, hasActivities: true, point: amapImportedPlaces[0]!.point }
  const result = buildCampus3dCatalog({ ...input, places: [published], selectedPoi: published })
  const point = result.items[0]!
  assert.ok(point.kind === 'poi')
  assert.equal(point.hasActivities, true)
  assert.equal(published.point.crs, 'WGS84')
  assert.deepEqual(point.point, [published.point.lng, published.point.lat])
})
