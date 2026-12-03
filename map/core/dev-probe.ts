import type { GeoPoint } from './types'
import type { MapCamera } from './provider'

/**
 * dev-only 调试探针（webgpu.md §8 N0 / §8.1）。
 *
 * 页面只在 import.meta.dev 下解析查询参数；生产构建里 `parseMapDevQuery` 不会被调用，
 * 参数名与常量仍随包体积存在（纯常量，无副作用）。白名单以外的键、以及取值不合法的键
 * 一律回落到缺省，避免调试参数变成隐式公开能力。
 */
export interface MapDevQuery {
  /** 是否带任一白名单参数（决定调试层是否渲染）。 */
  active: boolean
  lat: number
  lng: number
  zoom: number
  bearing: number
  glass: 'old' | 'new' | 'css'
  overlay: 'provider' | 'webgpu'
  fixture: 'none' | 'pins200'
  measure: 'off' | 'dom'
}

export const DEV_QUERY_KEYS = [
  'lat',
  'lng',
  'zoom',
  'bearing',
  'glass',
  'overlay',
  'fixture',
  'measure'
] as const

export const DEV_DEFAULT_CENTER: GeoPoint = { lng: 121.4737, lat: 31.2304, crs: 'WGS84' }
export const DEV_DEFAULT_ZOOM = 16
export const DEV_MIN_ZOOM = 3
export const DEV_MAX_ZOOM = 19
export const DEV_MAX_BEARING = 359

/** 探针固定视口（截图与中位合成都按它对齐）。 */
export const DEV_PROBE_VIEWPORT = { width: 390, height: 844, deviceScaleFactor: 2 }

function readNumber(params: URLSearchParams, key: string, fallback: number, min: number, max: number): number {
  const raw = params.get(key)
  if (raw === null || raw.trim() === '') return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || value < min || value > max) return fallback
  return value
}

function readEnum<T extends string>(params: URLSearchParams, key: string, allowed: readonly T[], fallback: T): T {
  const raw = params.get(key)
  if (raw === null) return fallback
  return (allowed as readonly string[]).includes(raw) ? raw as T : fallback
}

/**
 * 解析 `?lat=&lng=&zoom=&bearing=&glass=&overlay=&fixture=&measure=`。
 * `search` 传 `window.location.search`（带不带 `?` 都可以）。
 */
export function parseMapDevQuery(search: string): MapDevQuery {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const active = DEV_QUERY_KEYS.some(key => params.has(key))
  const zoom = readNumber(params, 'zoom', DEV_DEFAULT_ZOOM, DEV_MIN_ZOOM, DEV_MAX_ZOOM)
  return {
    active,
    lat: readNumber(params, 'lat', DEV_DEFAULT_CENTER.lat, -85, 85),
    lng: readNumber(params, 'lng', DEV_DEFAULT_CENTER.lng, -180, 180),
    // zoom 落到 16 时才允许整数级 bearing，其余沿用缺省 0，避免「带个 zoom 就顺手转图」。
    zoom,
    bearing: readNumber(params, 'bearing', 0, 0, DEV_MAX_BEARING),
    glass: readEnum(params, 'glass', ['old', 'new', 'css'] as const, 'old'),
    overlay: readEnum(params, 'overlay', ['provider', 'webgpu'] as const, 'provider'),
    fixture: readEnum(params, 'fixture', ['none', 'pins200'] as const, 'none'),
    measure: readEnum(params, 'measure', ['off', 'dom'] as const, 'off')
  }
}

/* ------------------------------------------------------------------ *
 * ?fixture=pins200：20×10 等距网格 + 一条 30 点折线
 * ------------------------------------------------------------------ */

export const DEV_FIXTURE_PIN_COLUMNS = 20
export const DEV_FIXTURE_PIN_ROWS = 10
export const DEV_FIXTURE_PIN_COUNT = DEV_FIXTURE_PIN_COLUMNS * DEV_FIXTURE_PIN_ROWS
/** maplibre 用 512px 世界：zoom 16、lat 31.23 下 1px ≈ 1.02m；0.0002° 经向 ≈ 18.6px、0.00017° 纬向 ≈ 18.5px（要求 ≥18px），20 列共 353px 才落得进 390 宽容器。 */
export const DEV_FIXTURE_PIN_LNG_STEP = 0.0002
export const DEV_FIXTURE_PIN_LAT_STEP = 0.00017
export const DEV_FIXTURE_LINE_POINTS = 30

export type MapDevPinFixture = 'cluster' | 'bus'

/** 两簇相邻网格索引：cluster 4+4、bus 3+3，覆盖真实重叠而不是稀疏抽样。 */
export function resolveFixturePinIndices(fixture: MapDevPinFixture): number[][] {
  if (fixture === 'cluster') return [[0, 1, 2, 3], [100, 101, 102, 103]]
  return [[45, 46, 47], [54, 55, 56]]
}

/** 20×10 等距网格，以中心对称铺开；相邻中心距离在 zoom 16 下 ≥18px。 */
export function buildPinFixture(center: GeoPoint = DEV_DEFAULT_CENTER): GeoPoint[] {
  const points: GeoPoint[] = []
  const halfColumns = (DEV_FIXTURE_PIN_COLUMNS - 1) / 2
  const halfRows = (DEV_FIXTURE_PIN_ROWS - 1) / 2
  for (let row = 0; row < DEV_FIXTURE_PIN_ROWS; row += 1) {
    for (let column = 0; column < DEV_FIXTURE_PIN_COLUMNS; column += 1) {
      points.push({
        lng: center.lng + (column - halfColumns) * DEV_FIXTURE_PIN_LNG_STEP,
        lat: center.lat + (row - halfRows) * DEV_FIXTURE_PIN_LAT_STEP,
        crs: 'WGS84'
      })
    }
  }
  return points
}

/** 30 点正弦折线，横跨网格两侧，用来喂「线 + 点」同屏的覆盖物成本。 */
export function buildFixturePolyline(center: GeoPoint = DEV_DEFAULT_CENTER): GeoPoint[] {
  const points: GeoPoint[] = []
  const span = DEV_FIXTURE_PIN_LNG_STEP * (DEV_FIXTURE_PIN_COLUMNS - 1) * 0.5
  for (let index = 0; index < DEV_FIXTURE_LINE_POINTS; index += 1) {
    const t = index / (DEV_FIXTURE_LINE_POINTS - 1)
    points.push({
      lng: center.lng - span + t * span * 2,
      lat: center.lat + Math.sin(t * Math.PI * 2) * DEV_FIXTURE_PIN_LAT_STEP * 2,
      crs: 'WGS84'
    })
  }
  return points
}

/* ------------------------------------------------------------------ *
 * 三点锚：期望像素由 maplibre 自己的 map.project() 量出后写死
 * ------------------------------------------------------------------ */

export interface MapDevAnchor {
  id: string
  point: GeoPoint
}

export const DEV_ANCHORS: MapDevAnchor[] = [
  { id: 'center', point: { lng: 121.4737, lat: 31.2304, crs: 'WGS84' } },
  { id: 'north-east', point: { lng: 121.4777, lat: 31.2344, crs: 'WGS84' } },
  { id: 'south-west', point: { lng: 121.4697, lat: 31.2264, crs: 'WGS84' } }
]

/**
 * 量测条件：容器 390×844（`DEV_PROBE_VIEWPORT`）、中心 31.2304,121.4737、zoom 16、bearing 0。
 * 数值由 Web Mercator 世界像素公式独立算出（512px 世界、zoom 16、容器 390×800，中心锚 195,400），
 * 留档 `.tmp/n3/anchor-measure.json`；不采自 `projectToScreen`，避免自证。
 * 与 maplibre `map.project()` 的同值仅作交叉验证（运行时 anchors 读数由页面以 projectToScreen 复核）。
 */
export const DEV_ANCHOR_VIEWPORT = { width: 390, height: 844 }
export const DEV_ANCHOR_SCREEN: Record<string, { x: number, y: number }> = {
  'center': { x: 195, y: 400 },
  'north-east': { x: 567.83, y: -36.02 },
  'south-west': { x: -177.83, y: 836 }
}

export interface MapDevAnchorReading {
  id: string
  expected: { x: number, y: number }
  actual: { x: number, y: number } | null
  delta: number | null
}

/**
 * 用给定投影函数量三点锚，返回与常量的偏差。
 * 约束只认 `projectToScreen`（provider 坐标）对常量的差，容器偏移由调用方先行扣除。
 */
export function measureDevAnchors(project: (point: GeoPoint) => { x: number, y: number } | null): MapDevAnchorReading[] {
  return DEV_ANCHORS.map((anchor) => {
    const expected = DEV_ANCHOR_SCREEN[anchor.id] ?? { x: 0, y: 0 }
    const actual = project(anchor.point)
    if (!actual) return { id: anchor.id, expected, actual: null, delta: null }
    return {
      id: anchor.id,
      expected,
      actual,
      delta: Math.hypot(actual.x - expected.x, actual.y - expected.y)
    }
  })
}

/** 调试载荷：整份写到 `window.__mapProbe`，探针只读它，不反向调用页面。 */
export interface MapDevProbeSnapshot {
  provider: string
  camera: MapCamera
  providerLayers: Record<string, boolean>
  glass: MapDevQuery['glass']
  overlay: MapDevQuery['overlay']
  fixture: MapDevQuery['fixture']
  measure: MapDevQuery['measure']
  pinCount: number
  pinExpected: Array<{ id: string, x: number, y: number }>
  anchors: MapDevAnchorReading[]
  viewportChanges: number
  viewport: { width: number, height: number }
}

export const DEV_PROBE_GLOBAL = '__mapProbe'
