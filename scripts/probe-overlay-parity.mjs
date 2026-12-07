import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = Number(process.env.OVERLAY_PORT || 3100)
const BASE = process.env.OVERLAY_BASE || `http://127.0.0.1:${PORT}`
const EXTERNAL = Boolean(process.env.OVERLAY_BASE)
const VIEWPORT = { width: 390, height: 844 }
const MAP_VIEW = { lat: '25.1121', lng: '118.6074', zoom: '16', bearing: '0' }
const SETTLE_MS = 2600
const READY_TIMEOUT = 30000
const ENGINE_TIMEOUT = 15000
const PIN_SIZE = 14
const HIT_RADIUS = 7
const VIEWPORT_EPSILON = 1
const MAX_DIFFERENCES = 200
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const POI_LAYER_ID = 'yeu-preview-poi-pins'
const BUS_LAYER_IDS = ['yeu-bus-vehicle-icons', 'yeu-bus-vehicles']
const POI_COLOR = '#e2452f'
const BUS_COLOR = '#1a6cf5'
const LINE_COLOR = '#dc2626'
const STRICT_PARITY = process.env.OVERLAY_STRICT === '1'
const ALLOW_UNVERIFIED = process.env.OVERLAY_ALLOW_UNVERIFIED === '1'
const VISIBLE_TOLERANCE = 1

function round(value) {
  return Math.round(value * 100) / 100
}

export const SCENARIOS = [
  { fixture: 'pins200', zoom: '17', label: 'pins200-near' },
  { fixture: 'pins200', zoom: '15', label: 'pins200-far' },
  { fixture: 'cluster', zoom: '17', label: 'cluster-near' },
  { fixture: 'cluster', zoom: '14', label: 'cluster-far' },
  { fixture: 'bus', zoom: '17', label: 'bus-near' },
  { fixture: 'bus', zoom: '15', label: 'bus-far' },
  { fixture: 'line', zoom: '17', label: 'line-near' },
  { fixture: 'line', zoom: '14', label: 'line-far' }
]

function mapUrl(params) {
  const search = new URLSearchParams({ glass: 'old', ...MAP_VIEW })
  if (params.zoom) search.set('zoom', String(params.zoom))
  if (params.fixture && params.fixture !== 'none') search.set('fixture', params.fixture)
  if (params.overlay) search.set('overlay', params.overlay)
  return `${BASE}/map?${search.toString()}`
}

function elementKind(id) {
  if (id.startsWith('bus-')) return 'bus'
  if (id.startsWith('cluster-')) return 'cluster'
  if (id.startsWith('line-')) return 'line'
  return 'poi'
}

async function reachable(url) {
  try {
    const response = await fetch(url, { redirect: 'manual' })
    return response.status > 0
  } catch {
    return false
  }
}

async function appReady(url) {
  try {
    const response = await fetch(url, { redirect: 'manual' })
    if (response.status !== 200) return false
    const html = await response.text()
    return html.includes('map-workspace') || html.includes('校园地图')
  } catch {
    return false
  }
}

function startDev() {
  const command = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const child = spawn(command, ['run', 'dev', '--', '--port', String(PORT), '--host', '127.0.0.1'], {
    cwd: resolve('.'),
    env: { ...process.env, NUXT_TELEMETRY_DISABLED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32'
  })
  child.stdout.on('data', () => {})
  child.stderr.on('data', () => {})
  return child
}

function stopDev(child) {
  if (!child || child.exitCode !== null) return
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    return
  }
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    child.kill('SIGTERM')
  }
}

async function waitForServer() {
  const deadline = Date.now() + 120000
  while (Date.now() < deadline) {
    if (await appReady(`${BASE}/map`)) return
    await new Promise(done => setTimeout(done, 1000))
  }
  throw new Error(`dev server 未就绪：${BASE}`)
}

async function readAdapter(page) {
  return page.evaluate(async () => {
    if (!navigator.gpu) return null
    try {
      const adapter = await navigator.gpu.requestAdapter()
      if (!adapter) return null
      const info = adapter.info || {}
      const text = [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' ')
      return {
        vendor: info.vendor ?? null,
        architecture: info.architecture ?? null,
        device: info.device ?? null,
        description: info.description ?? null,
        fallback: Boolean(adapter.isFallbackAdapter),
        software: /swiftshader|software|llvmpipe|warp/i.test(text)
      }
    } catch (error) {
      return { error: String(error) }
    }
  })
}

async function waitForProbe(page) {
  await page.waitForFunction(() => {
    const probe = window.__mapProbe
    const overlay = document.querySelector('[data-map-dev-overlay]')
    return Boolean(probe && overlay && Array.isArray(probe.pinExpected))
  }, { timeout: READY_TIMEOUT })
}

async function waitForEngine(page, engine) {
  await page.waitForFunction((expected) => {
    const overlay = document.querySelector('[data-map-dev-overlay]')
    return overlay?.getAttribute('data-overlay-engine') === expected
  }, engine, { timeout: ENGINE_TIMEOUT }).catch(() => {})
}

async function readProbe(page) {
  return page.evaluate(() => {
    const overlay = document.querySelector('[data-map-dev-overlay]')
    const rect = overlay?.getBoundingClientRect() ?? null
    const probe = window.__mapProbe
    return {
      href: location.href,
      engine: overlay?.getAttribute('data-overlay-engine') ?? null,
      pinCount: probe?.pinCount ?? null,
      camera: probe?.camera ?? null,
      mapRect: (() => {
        const canvas = document.querySelector('.maplibregl-canvas')
        if (!canvas) return null
        const box = canvas.getBoundingClientRect()
        return { left: box.left, top: box.top, width: box.width, height: box.height }
      })(),
      pinExpected: Array.isArray(probe?.pinExpected) ? probe.pinExpected : [],
      lineExpected: Array.isArray(probe?.lineExpected) ? probe.lineExpected : [],
      fixtureName: probe?.fixtureName ?? probe?.fixture ?? 'none',
      lastHit: probe?.lastHit ?? null,
      providerLayers: probe?.providerLayers ?? {},
      overlayRect: rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null
    }
  })
}

async function readLastHit(page) {
  return page.evaluate(() => ({
    hit: window.__mapProbe?.lastHit ?? null,
    source: window.__mapProbe?.lastHitSource ?? null
  }))
}

/**
 * 与 map/providers/maplibre/provider.ts 的 OVERLAY_COVERED_LAYER_IDS 保持一致：
 * 只有覆盖层真正重绘的图层算双绘。校车站点、终点与校外公交是本 PR 有意留给 provider 的。
 */
export const OVERLAY_COVERED_LAYER_IDS = [
  'yeu-preview-clusters',
  'yeu-preview-cluster-count',
  'yeu-preview-poi-pins',
  'yeu-preview-poi-labels',
  'yeu-preview-selected-poi-label',
  'yeu-bus-route-lines',
  'yeu-bus-vehicles',
  'yeu-bus-vehicle-icons'
]

/** WebGPU ready 后覆盖层已重绘的图层必须隐藏；transit 路线 / 站点 / 车辆不在其中。 */
export function visibleBusinessLayers(layers = {}) {
  return OVERLAY_COVERED_LAYER_IDS.filter(id => Boolean(layers[id]))
}

function layerVisible(layers, id) {
  if (id.startsWith('bus-')) return BUS_LAYER_IDS.some(layer => Boolean(layers[layer]))
  return Boolean(layers[POI_LAYER_ID])
}

export async function readOldDomPins(page, rect) {
  return page.evaluate(({ rect: bounds }) => {
    const probe = window.__mapProbe
    const pins = Array.isArray(probe?.pinExpected) ? probe.pinExpected : []
    return pins.map((pin) => {
      const id = String(pin.id)
      const expectedX = bounds.left + Number(pin.x)
      const expectedY = bounds.top + Number(pin.y)
      const hit = document.elementFromPoint(expectedX, expectedY)?.closest?.('[data-pin-at]') ?? null
      const node = hit ?? document.querySelector(`[data-pin-at="${id}"]`)
      const box = node?.getBoundingClientRect?.()
      const x = box && box.width > 0 ? box.left + box.width / 2 : expectedX
      const y = box && box.height > 0 ? box.top + box.height / 2 : expectedY
      return { id, x, y, visible: Boolean(hit) && hit.getAttribute('data-pin-at') === id }
    })
  }, { rect })
}

export function oldElements(probe, domPins = null) {
  const origin = probe.overlayRect ?? { left: 0, top: 0, width: VIEWPORT.width, height: VIEWPORT.height }
  const fixture = probe.fixtureName ?? 'none'
  const source = Array.isArray(domPins) && domPins.length > 0
    ? domPins
    : probe.pinExpected.map(pin => ({ id: String(pin.id), x: origin.left + Number(pin.x), y: origin.top + Number(pin.y), visible: fixture !== 'none' ? true : layerVisible(probe.providerLayers, String(pin.id)) }))
  const pins = source.map((pin) => {
    const id = String(pin.id)
    return {
      kind: elementKind(id),
      id,
      screenX: round(Number(pin.x)),
      screenY: round(Number(pin.y)),
      visible: Boolean(pin.visible),
      size: PIN_SIZE
    }
  })
  const lines = (probe.lineExpected ?? []).map(point => ({
    kind: 'line',
    id: String(point.id),
    screenX: round(origin.left + Number(point.x)),
    screenY: round(origin.top + Number(point.y)),
    visible: point.visible !== false,
    size: Number(point.size ?? 2)
  }))
  return [...pins, ...lines].filter(pin => inViewport(pin.screenX, pin.screenY, origin, VIEWPORT_EPSILON))
}

async function readNewReadback(page, poiColor = POI_COLOR, busColor = BUS_COLOR) {
  const result = await page.evaluate(async ({ poiColor, busColor, lineColor }) => {
    const probe = window.__mapOverlayProbe
    if (!probe || typeof probe.readPins !== 'function' || typeof probe.samplePins !== 'function') {
      return { error: '缺少 __mapOverlayProbe.readPins/samplePins' }
    }
    const overlay = document.querySelector('[data-map-dev-overlay]')
    const rect = overlay?.getBoundingClientRect() ?? null
    try {
      if (typeof probe.captureFrame === 'function') await probe.captureFrame()
      const poi = await probe.readPins(poiColor)
      const bus = await probe.readPins(busColor)
      const poiSamples = await probe.samplePins(poiColor)
      const busSamples = await probe.samplePins(busColor)
      const poiVisible = await probe.readVisible(poiColor)
      const busVisible = await probe.readVisible(busColor)
      const lineExpected = (window.__mapProbe?.lineExpected ?? []).map(point => ({ id: String(point.id), x: Number(point.x), y: Number(point.y) }))
      const lineSamples = lineExpected.length && typeof probe.samplePoints === 'function'
        ? await probe.samplePoints(lineExpected, lineColor)
        : null
      const matched = (poiVisible?.actual ?? []).map((actual, index) => actual
        ? {
            index,
            actual: { x: Number(actual.x), y: Number(actual.y) },
            expected: { x: Number(poiVisible?.expected?.[index]?.x ?? 0), y: Number(poiVisible?.expected?.[index]?.y ?? 0) }
          }
        : null).filter(Boolean).slice(0, 8)
      const canvas = document.querySelector('[data-map-dev-overlay] canvas')
      const canvasInfo = canvas ? { width: canvas.width, height: canvas.height, cssWidth: canvas.clientWidth, cssHeight: canvas.clientHeight, dpr: window.devicePixelRatio } : null
      const sampleDebug = poiSamples.filter(sample => sample?.visible).slice(0, 12).map((sample) => {
        const expected = poiVisible?.expected?.find(item => String(item.id) === String(sample?.id))
        return {
          id: sample?.id ?? null,
          visible: sample?.visible ?? false,
          centerHit: sample?.centerHit ?? false,
          ringHits: sample?.ringHits ?? 0,
          nearest: sample?.nearest ?? null,
          x: sample?.x ?? null,
          y: sample?.y ?? null,
          expected: expected ? { x: Number(expected.x), y: Number(expected.y) } : null
        }
      })
      const pixelDebug = poiVisible?.expected?.[5]
        ? await probe.pixelAt(Number(poiVisible.expected[5].x), Number(poiVisible.expected[5].y), poiColor)
        : null
      const busPixel = busVisible?.expected?.[0]
        ? await probe.pixelAt(Number(busVisible.expected[0].x), Number(busVisible.expected[0].y), busColor)
        : null
      const stats = typeof probe.canvasStats === 'function' ? await probe.canvasStats() : null
      const rendererStats = typeof probe.debugStats === 'function' ? probe.debugStats() : null
      return {
        overlayRect: rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null,
        poi,
        bus,
        visible: { poi: poiVisible, bus: busVisible },
        samples: { poi: poiSamples, bus: busSamples, line: lineSamples },
        matched,
        canvasInfo,
        sampleDebug,
        pixelDebug,
        busPixel,
        stats,
        rendererStats
      }
    } catch (error) {
      return { error: String(error) }
    } finally {
      if (typeof probe.clearFrame === 'function') probe.clearFrame()
    }
  }, { poiColor, busColor, lineColor: LINE_COLOR })
  result.sampleStats = {
    poi: summarizeSamples(result.samples?.poi),
    bus: summarizeSamples(result.samples?.bus),
    line: summarizeSamples(result.samples?.line)
  }
  return result
}

export function readbackElements(readback, kindHint, rect, samples = null) {
  const origin = rect ?? { left: 0, top: 0, width: VIEWPORT.width, height: VIEWPORT.height }
  const expected = readback?.expected ?? []
  const actual = readback?.actual ?? []
  const sampleList = Array.isArray(samples) ? samples : null
  return expected.map((pin, index) => {
    const sample = sampleList?.[index] ?? null
    const seen = actual[index]
    const seenVisible = sampleList ? null : samples?.actual?.[index] ?? null
    const id = String(pin?.id ?? '')
    const x = sample ? Number(sample.x ?? pin?.x ?? 0) : Number(seen?.x ?? pin?.x ?? 0)
    const y = sample ? Number(sample.y ?? pin?.y ?? 0) : Number(seen?.y ?? pin?.y ?? 0)
    const sampleMissing = Boolean(sample && (sample.x === null || sample.y === null))
    return {
      kind: kindHint === 'auto' ? elementKind(id) : kindHint,
      id,
      screenX: round(origin.left + x),
      screenY: round(origin.top + y),
      visible: sample ? Boolean(sample.visible) : Boolean(seenVisible ?? seen),
      ...(sampleMissing ? { sampleMissing: true } : {}),
      size: PIN_SIZE
    }
  }).filter(pin => pin.id && inViewport(pin.screenX, pin.screenY, origin, VIEWPORT_EPSILON))
}

export function lineElements(probe, rect, samples = null) {
  const origin = rect ?? { left: 0, top: 0, width: VIEWPORT.width, height: VIEWPORT.height }
  return (probe?.lineExpected ?? []).map((point, index) => {
    const sample = samples?.[index]
    const sampled = Boolean(sample) && sample.x !== null && sample.y !== null
    return {
      kind: 'line',
      id: String(point.id),
      screenX: round(origin.left + Number(sample?.x ?? point.x)),
      screenY: round(origin.top + Number(sample?.y ?? point.y)),
      // 没有采样点就没有证据证明这条线画在画布上，不能拿投影坐标默认它可见。
      visible: sampled ? Boolean(sample.visible) : false,
      ...(sampled ? {} : { sampleMissing: true }),
      size: Number(point.size ?? 2)
    }
  }).filter(point => point.id && inViewport(point.screenX, point.screenY, origin, VIEWPORT_EPSILON))
}

export function nearestId(elements, x, y) {
  let best = null
  let bestDistance = Infinity
  for (const element of elements) {
    const distance = Math.hypot(element.screenX - x, element.screenY - y)
    if (distance < bestDistance) {
      bestDistance = distance
      best = element.id
    }
  }
  return bestDistance <= HIT_RADIUS ? best : null
}

export function judgeProblems({ oldEngine, newEngine, oldCount, newCount, adapter, gpuErrors } = {}) {
  const problems = []
  if (oldEngine !== 'provider') problems.push(`旧档引擎应为 provider，实际 ${oldEngine}`)
  if (newEngine !== 'webgpu') problems.push(`新档引擎应为 webgpu，实际 ${newEngine}`)
  if (!oldCount) problems.push('旧档没有可比较的图钉')
  if (!newCount) problems.push('新档没有可比较的图钉')
  if (!adapter) problems.push('无法取得 WebGPU adapter')
  if (adapter?.error) problems.push(`adapter 读取失败：${adapter.error}`)
  if (adapter?.fallback) problems.push('WebGPU adapter 为 fallback')
  if (adapter?.software) problems.push('WebGPU adapter 为软件实现')
  if (gpuErrors?.length) problems.push(`页面出现 GPU 错误：${gpuErrors.join(' | ')}`)
  return problems
}

const IGNORED_CONSOLE_PATHS = [/\/api\/public\/track\b/, /\/api\/public\/bus-rt\b/, /\/api\/admin\b/]

/** 收紧 console 500：只豁免当前 BASE 下已知的 track/bus-rt 噪声。 */
export function consoleProblems(errors = [], locations = []) {
  const problems = []
  errors.forEach((text, index) => {
    const adminSecret = /admin secret/i.test(text)
    if (!adminSecret && !/status of 5\d\d|internal server error/i.test(text)) return
    const url = locations[index] ?? ''
    const local = url === '' || url.startsWith(BASE)
    if (local && adminSecret) {
      if (!url || /\/api\/admin\b/.test(url)) return
      problems.push(`控制台 5xx：${url || text}`)
      return
    }
    if (local && IGNORED_CONSOLE_PATHS.some(pattern => pattern.test(url))) return
    problems.push(`控制台 5xx：${url || text}`)
  })
  return problems
}

export function visibleProblems({ poi, bus, visible } = {}) {
  const problems = []
  for (const kind of ['poi', 'bus']) {
    const readback = kind === 'poi' ? poi : bus
    const seen = visible?.[kind]
    if (!seen || !Array.isArray(seen.actual)) {
      problems.push(`${kind} 真实画布未回读`)
      continue
    }
    const expected = seen.expected ?? []
    const actual = seen.actual ?? []
    const offscreen = readback?.actual ?? []
    let visibleCount = 0
    expected.forEach((pin, index) => {
      const inViewport = (pin?.x ?? -1) >= 0 && (pin?.x ?? -1) <= (seen.width ?? Infinity) && (pin?.y ?? -1) >= 0 && (pin?.y ?? -1) <= (seen.height ?? Infinity)
      if (!inViewport) return
      const pixel = actual[index]
      const offscreenPin = offscreen[index]
      if (pixel) visibleCount += 1
      if (!offscreenPin) {
        if (!pixel) problems.push(`${kind}:${pin?.id ?? index} 视口内期望未渲染（离屏与真实画布都没有）`)
        return
      }
      if (!pixel) {
        problems.push(`${kind}:${pin?.id ?? index} 离屏读回有、真实画布无`)
        return
      }
      const distance = Math.hypot(pixel.x - offscreenPin.x, pixel.y - offscreenPin.y)
      if (distance > VISIBLE_TOLERANCE) problems.push(`${kind}:${pin?.id ?? index} 真实画布偏差 ${distance.toFixed(2)}px`)
    })
    if (!visibleCount && offscreen.some(Boolean)) problems.push(`${kind} 真实画布没有图钉`)
  }
  return problems
}

const CAMERA_EPSILON = { zoom: 1e-3, bearing: 0.05, pitch: 0.05, lat: 1e-6, lng: 1e-6 }

function cameraValue(camera, key) {
  if (!camera) return null
  if (key === 'lat') return camera.center?.lat ?? camera.lat ?? null
  if (key === 'lng') return camera.center?.lng ?? camera.lng ?? null
  const value = camera[key]
  return typeof value === 'number' ? value : null
}

/** 两档相机必须落在同一机位，否则坐标/hit 的全量差异只是相机漂移。 */
export function cameraProblems(oldCamera, newCamera, epsilon = CAMERA_EPSILON) {
  const problems = []
  for (const key of Object.keys(epsilon)) {
    const oldValue = cameraValue(oldCamera, key)
    const newValue = cameraValue(newCamera, key)
    if (oldValue === null || newValue === null) continue
    if (Math.abs(oldValue - newValue) > epsilon[key]) {
      problems.push(`两档相机 ${key} 不一致（old=${oldValue}, new=${newValue}）`)
    }
  }
  return problems
}

export function inViewport(screenX, screenY, rect, epsilon = 0) {
  return screenX >= rect.left - epsilon && screenX <= rect.left + rect.width + epsilon && screenY >= rect.top - epsilon && screenY <= rect.top + rect.height + epsilon
}

export function compareElements(oldList, newList, { skipSpatial = false, skipSpatialKinds = [] } = {}) {
  const group = (list) => {
    const grouped = new Map()
    for (const element of list) {
      const key = `${element.kind}:${element.id}`
      const bucket = grouped.get(key)
      if (bucket) bucket.push(element)
      else grouped.set(key, [element])
    }
    return grouped
  }
  const oldGroups = group(oldList)
  const newGroups = group(newList)
  const differences = []
  let differenceTotal = 0
  const byDimension = { count: 0, coordinates: 0, visibility: 0, hit: 0 }
  const byKind = { poi: 0, bus: 0 }
  const add = (difference) => {
    differenceTotal += 1
    byDimension[difference.dimension] = (byDimension[difference.dimension] ?? 0) + 1
    byKind[difference.kind] = (byKind[difference.kind] ?? 0) + 1
    if (differences.length < MAX_DIFFERENCES) differences.push(difference)
  }

  const oldVisible = oldList.filter(element => element.visible)
  const newVisible = newList.filter(element => element.visible)
  const keys = new Set([...oldGroups.keys(), ...newGroups.keys()])
  for (const key of keys) {
    const olds = oldGroups.get(key) ?? []
    const news = newGroups.get(key) ?? []
    const total = Math.max(olds.length, news.length)
    for (let index = 0; index < total; index += 1) {
      const oldElement = olds[index]
      const newElement = news[index]
      if (!oldElement) {
        add({ dimension: 'count', kind: newElement.kind, id: newElement.id, old: 'missing', new: 'present' })
        continue
      }
      if (!newElement) {
        add({ dimension: 'count', kind: oldElement.kind, id: oldElement.id, old: 'present', new: 'missing' })
        continue
      }
      if (oldElement.visible !== newElement.visible) {
        add({ dimension: 'visibility', kind: oldElement.kind, id: oldElement.id, old: oldElement.visible, new: newElement.visible, oldSide: 'layer', newSide: 'pixel' })
      }
      if (newElement.sampleMissing) {
        add({ dimension: 'coordinates', kind: oldElement.kind, id: oldElement.id, old: [oldElement.screenX, oldElement.screenY], new: 'sample-missing' })
        continue
      }
      const dx = round(newElement.screenX - oldElement.screenX)
      const dy = round(newElement.screenY - oldElement.screenY)
      const compareSpatial = !skipSpatial && !skipSpatialKinds.includes(oldElement.kind)
      if (compareSpatial && (Math.abs(dx) > 1 || Math.abs(dy) > 1)) {
        add({ dimension: 'coordinates', kind: oldElement.kind, id: oldElement.id, old: [oldElement.screenX, oldElement.screenY], new: [newElement.screenX, newElement.screenY], dx, dy })
      }
      if (compareSpatial && oldElement.visible && newElement.visible) {
        const direct = Math.hypot(newElement.screenX - oldElement.screenX, newElement.screenY - oldElement.screenY)
        if (direct <= HIT_RADIUS) continue
        const oldHit = nearestId(oldVisible, newElement.screenX, newElement.screenY)
        const newHit = nearestId(newVisible, oldElement.screenX, oldElement.screenY)
        if (oldHit !== oldElement.id || newHit !== oldElement.id) {
          add({ dimension: 'hit', kind: oldElement.kind, id: oldElement.id, old: oldHit, new: newHit })
        }
      }
    }
  }

  return {
    differences,
    summary: {
      total: differenceTotal,
      listed: differences.length,
      truncated: differenceTotal > differences.length,
      byDimension,
      byKind,
      oldCount: oldList.length,
      newCount: newList.length
    }
  }
}

export function pickClickPoint(elements) {
  const visible = elements.filter(element => element.visible)
  const pin = visible.find(element => element.kind !== 'line') ?? visible[0] ?? elements[0] ?? null
  if (!pin) return null
  return {
    x: pin.screenX,
    y: pin.screenY,
    kind: pin.kind,
    expectedId: pin.kind === 'line' ? null : pin.id
  }
}

function isolatedOrder(elements) {
  const pins = elements.filter(element => element.kind !== 'line')
  return pins.map((element) => {
    let nearest = Number.POSITIVE_INFINITY
    for (const other of pins) {
      if (other === element) continue
      nearest = Math.min(nearest, Math.hypot(other.screenX - element.screenX, other.screenY - element.screenY))
    }
    return { element, nearest }
  }).sort((left, right) => right.nearest - left.nearest).map(item => item.element)
}

async function pickClickPointOnPage(page, elements, rect) {
  const origin = rect ?? { top: 0, height: VIEWPORT.height }
  const pool = isolatedOrder(elements).filter(element => element.visible
    && element.screenY > origin.top + 80
    && element.screenY < origin.top + origin.height - 60)
  if (!pool.length) return pickClickPoint(elements)
  const candidates = pool.slice(0, 8).map(element => ({ id: element.id, x: element.screenX, y: element.screenY }))
  const found = await page.evaluate((points) => {
    for (const point of points) {
      const element = document.elementFromPoint(point.x, point.y)
      const pin = element?.closest?.('[data-pin-at]')
      if (pin?.getAttribute('data-pin-at') === point.id) return point
    }
    return null
  }, candidates)
  if (found) return { x: found.x, y: found.y, kind: elementKind(found.id), expectedId: found.id }
  const fallback = pickClickPoint(elements)
  return fallback?.expectedId ? fallback : null
}

async function clickAndReadHit(page, point) {
  if (!point) return null
  await page.mouse.click(point.x, point.y)
  await page.waitForTimeout(150)
  const lastHit = await readLastHit(page)
  return {
    x: point.x,
    y: point.y,
    kind: point.kind,
    expectedId: point.expectedId,
    hit: lastHit.hit,
    source: lastHit.source
  }
}

async function readClickPixel(page, point, rect) {
  if (!point) return null
  const color = point.kind === 'bus' ? BUS_COLOR : POI_COLOR
  return page.evaluate(async ({ x, y, color: pinColor }) => {
    const probe = window.__mapOverlayProbe
    if (!probe || typeof probe.samplePoints !== 'function') return null
    const [sample] = await probe.samplePoints([{ id: 'click', x, y }], pinColor)
    return sample ?? null
  }, { x: point.x - rect.left, y: point.y - rect.top, color })
}

async function runOnce(browser, headless, scenario = null) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    userAgent: DESKTOP_UA,
    timezoneId: 'Asia/Shanghai',
    extraHTTPHeaders: {
      'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"Windows"'
    }
  })
  const page = await context.newPage()
  const pageErrors = []
  const consoleErrors = []
  const consoleErrorLocations = []
  const requestFailures = []
  page.on('pageerror', error => pageErrors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    consoleErrors.push(message.text())
    consoleErrorLocations.push(message.location()?.url ?? '')
  })
  page.on('requestfailed', (request) => {
    if (!/font/i.test(request.url())) requestFailures.push({ url: request.url(), error: request.failure()?.errorText ?? null, resourceType: request.resourceType() })
  })
  const problems = []
  const fixture = scenario?.fixture ?? 'none'
  const zoom = scenario?.zoom ?? MAP_VIEW.zoom
  const label = scenario?.label ?? 'default'

  try {
    await page.goto(mapUrl({ fixture, zoom, overlay: 'old' }), { waitUntil: 'domcontentloaded', timeout: READY_TIMEOUT })
    await waitForProbe(page)
    await page.waitForTimeout(SETTLE_MS)
    const oldProbe = await readProbe(page)
    const domPins = await readOldDomPins(page, oldProbe.overlayRect ?? { left: 0, top: 0, width: VIEWPORT.width, height: VIEWPORT.height })
    if (fixture !== 'none' && fixture !== 'line' && domPins.length === 0) {
      problems.push(`旧档 DOM 图钉未读到：fixture=${fixture}`)
    }
    const oldList = oldElements(oldProbe, domPins)
    const pickedClick = await pickClickPointOnPage(page, oldList, oldProbe.overlayRect)
    const clickPoint = pickedClick?.expectedId ? pickedClick : null
    const oldClick = await clickAndReadHit(page, clickPoint)

    await page.goto(mapUrl({ fixture, zoom }), { waitUntil: 'domcontentloaded', timeout: READY_TIMEOUT })
    await waitForProbe(page)
    await waitForEngine(page, 'webgpu')
    await page.waitForTimeout(SETTLE_MS)
    const newProbe = await readProbe(page)
    const readback = await readNewReadback(page)
    const adapter = await readAdapter(page)
    const newClick = await clickAndReadHit(page, clickPoint)
    const clickPixel = clickPoint ? await readClickPixel(page, clickPoint, newProbe.overlayRect ?? { left: 0, top: 0, width: VIEWPORT.width, height: VIEWPORT.height }) : null

    let newList = []
    if (readback.error) {
      problems.push(`新档读回失败：${readback.error}`)
    } else {
      newList = [
        ...readbackElements(readback.poi, 'auto', readback.overlayRect ?? newProbe.overlayRect, readback.samples?.poi),
        ...readbackElements(readback.bus, 'auto', readback.overlayRect ?? newProbe.overlayRect, readback.samples?.bus),
        ...lineElements(newProbe, readback.overlayRect ?? newProbe.overlayRect, readback.samples?.line)
      ]
      problems.push(...visibleProblems({ poi: readback.poi, bus: readback.bus, visible: readback.visible }))
    }

    const providerLeaks = newProbe.engine === 'webgpu' ? visibleBusinessLayers(newProbe.providerLayers) : []
    if (providerLeaks.length) problems.push(`双绘：provider 业务图层仍可见 ${providerLeaks.join(',')}`)
    const gpuErrors = [...pageErrors, ...consoleErrors].filter(text => /webgpu|wgsl|shader|device lost|requestadapter|gpu/i.test(text))
    problems.push(...judgeProblems({ oldEngine: oldProbe.engine, newEngine: newProbe.engine, oldCount: oldList.length, newCount: newList.length, adapter, gpuErrors }))
    for (const error of pageErrors) {
      if (!gpuErrors.includes(error)) problems.push(`页面未捕获异常：${error}`)
    }
    problems.push(...consoleProblems(consoleErrors, consoleErrorLocations))
    for (const failure of requestFailures) {
      if (failure.url.startsWith(BASE) && ['document', 'script', 'stylesheet', 'xhr', 'fetch'].includes(failure.resourceType)) {
        problems.push(`同源资源加载失败：${failure.url}`)
      }
    }

    const click = {
      point: clickPoint,
      old: oldClick,
      new: newClick,
      pixel: clickPixel
    }
    if (clickPoint && oldClick?.hit !== newClick?.hit) {
      problems.push(`真实点击命中不一致：${clickPoint.kind}:${clickPoint.expectedId ?? '(无)'} 旧档=${oldClick?.hit ?? 'null'} 新档=${newClick?.hit ?? 'null'}`)
    }
    if (clickPoint?.expectedId && oldClick?.hit !== clickPoint.expectedId) {
      problems.push(`真实点击未命中期望：${clickPoint.kind}:${clickPoint.expectedId} 实际=${oldClick?.hit ?? 'null'}`)
    }
    if (clickPoint?.expectedId && oldClick?.source !== 'dom') {
      problems.push(`旧档点击来源不是 DOM：${clickPoint.kind}:${clickPoint.expectedId} 来源=${oldClick?.source ?? 'null'}`)
    }
    if (clickPoint?.expectedId && newClick?.source !== 'canvas') {
      problems.push(`新档点击未落到 canvas：${clickPoint.kind}:${clickPoint.expectedId} 来源=${newClick?.source ?? 'null'}`)
    }
    if (clickPoint?.expectedId && !(clickPixel?.distance != null && clickPixel.distance <= 1)) {
      problems.push(`新档点击位置没有 GPU 图钉像素：${clickPoint.kind}:${clickPoint.expectedId} 距离=${clickPixel?.distance ?? 'null'}`)
    }

    const lineEvidence = {
      expected: newProbe.lineExpected?.length ?? 0,
      sampled: newList.filter(element => element.kind === 'line' && !element.sampleMissing).length,
      missing: newList.filter(element => element.kind === 'line' && element.sampleMissing).map(element => element.id),
      strict: STRICT_PARITY
    }
    if (STRICT_PARITY && lineEvidence.missing.length) {
      problems.push(`line 采样缺失 ${lineEvidence.missing.length} 个（${lineEvidence.missing.slice(0, 5).join(',')}），严格模式下按缺证判失败`)
    }

    const cameraIssues = cameraProblems(oldProbe.camera, newProbe.camera)
    problems.push(...cameraIssues)
    const comparison = compareElements(oldList, newList, {
      skipSpatial: cameraIssues.length > 0
    })
    const rendered = {
      old: oldList.filter(element => element.kind !== 'line' && element.visible).length,
      new: newList.filter(element => element.kind !== 'line' && element.visible).length
    }
    if (rendered.old !== rendered.new) problems.push(`渲染数量不一致：旧档=${rendered.old} 新档=${rendered.new}`)
    comparison.rendered = rendered
    const strictDimensions = ['count', 'coordinates', 'visibility', 'hit']
    const strictDifferences = strictDimensions.reduce((total, dimension) => total + (comparison.summary.byDimension[dimension] ?? 0), 0)
    if (STRICT_PARITY && strictDifferences > 0) problems.push(`parity 硬预算不通过：${strictDifferences} 项`)
    const parity = {
      enforced: STRICT_PARITY,
      cameraAligned: cameraIssues.length === 0,
      cameraIssues,
      total: comparison.summary.total,
      strictDimensions,
      strictDifferences,
      note: STRICT_PARITY ? '按 count/coordinates/visibility/hit 四项零差异执行' : 'R2 逐 fixture 报告差异；设置 OVERLAY_STRICT=1 可启用硬预算'
    }
    return {
      route: headless ? 'headless' : 'headed',
      scenario: { label, fixture, zoom },
      engine: { old: oldProbe.engine, new: newProbe.engine },
      adapter,
      old: { href: oldProbe.href, pinCount: oldProbe.pinCount, camera: oldProbe.camera, mapRect: oldProbe.mapRect, overlayRect: oldProbe.overlayRect, firstPins: oldProbe.pinExpected.slice(0, 3), providerLayers: oldProbe.providerLayers, elements: oldList },
      new: { href: newProbe.href, pinCount: newProbe.pinCount, camera: newProbe.camera, mapRect: newProbe.mapRect, overlayRect: newProbe.overlayRect, firstPins: newProbe.pinExpected.slice(0, 3), providerLayers: newProbe.providerLayers, elements: newList, readback: readback.error ? { error: readback.error } : { poiExpected: readback.poi?.expected?.length ?? 0, poiActual: readback.poi?.actual?.filter(Boolean).length ?? 0, busExpected: readback.bus?.expected?.length ?? 0, busActual: readback.bus?.actual?.filter(Boolean).length ?? 0, visible: readback.visible ? { poiVisible: readback.visible.poi?.actual?.filter(Boolean).length ?? 0, busVisible: readback.visible.bus?.actual?.filter(Boolean).length ?? 0, width: readback.visible.poi?.width ?? 0, height: readback.visible.poi?.height ?? 0 } : null, samples: { poi: summarizeSamples(readback.samples?.poi), bus: summarizeSamples(readback.samples?.bus), line: summarizeSamples(readback.samples?.line) }, matched: readback.matched ?? [], canvasInfo: readback.canvasInfo ?? null, sampleDebug: readback.sampleDebug ?? [], pixelDebug: readback.pixelDebug ?? null, busPixel: readback.busPixel ?? null, stats: readback.stats ?? null, rendererStats: readback.rendererStats ?? null } },
      comparison,
      parity,
      lineEvidence,
      click,
      problems,
      pageErrors,
      consoleErrors,
      requestFailures
    }
  } finally {
    await context.close()
  }
}

export function summarizeSamples(list) {
  const samples = Array.isArray(list) ? list : []
  return {
    total: samples.length,
    visible: samples.filter(sample => sample?.visible).length,
    centerHit: samples.filter(sample => sample?.centerHit).length,
    ringHits7: samples.filter(sample => Number(sample?.ringHits ?? 0) >= 7).length,
    nearest: samples.slice(0, 12).map(sample => sample?.nearest ?? null),
    first: samples.slice(0, 3)
  }
}

function emptyComparison() {
  return {
    differences: [],
    summary: {
      total: 0,
      listed: 0,
      truncated: false,
      byDimension: { count: 0, coordinates: 0, visibility: 0, hit: 0 },
      byKind: { poi: 0, bus: 0 },
      oldCount: 0,
      newCount: 0
    }
  }
}

function emptyResult(headless, error, scenario = null) {
  return {
    route: headless === null ? null : headless ? 'headless' : 'headed',
    scenario: scenario ? { label: scenario.label, fixture: scenario.fixture, zoom: scenario.zoom } : null,
    engine: { old: null, new: null },
    adapter: null,
    old: { elements: [] },
    new: { elements: [] },
    comparison: emptyComparison(),
    parity: null,
    click: null,
    problems: [String(error)],
    pageErrors: [],
    consoleErrors: [],
    requestFailures: []
  }
}

export function aggregateResults(results) {
  const runs = results.filter(Boolean)
  const byDimension = { count: 0, coordinates: 0, visibility: 0, hit: 0 }
  const byKind = { poi: 0, bus: 0, cluster: 0, line: 0 }
  const differences = []
  let total = 0
  let oldCount = 0
  let newCount = 0
  for (const run of runs) {
    const summary = run.comparison?.summary
    total += summary?.total ?? 0
    oldCount += summary?.oldCount ?? 0
    newCount += summary?.newCount ?? 0
    for (const dimension of Object.keys(byDimension)) byDimension[dimension] += summary?.byDimension?.[dimension] ?? 0
    for (const [kind, count] of Object.entries(summary?.byKind ?? {})) byKind[kind] = (byKind[kind] ?? 0) + count
    for (const difference of run.comparison?.differences ?? []) {
      differences.push({ ...difference, scenario: run.scenario?.label ?? 'default' })
    }
  }
  const cameraIssues = runs.flatMap(run => run.parity?.cameraIssues ?? [])
  const strictDifferences = runs.reduce((sum, run) => sum + (run.parity?.strictDifferences ?? 0), 0)
  const problems = runs.flatMap(run => (run.problems ?? []).map(problem => `[${run.scenario?.label ?? 'default'}] ${problem}`))
  const allProvider = runs.length > 0 && runs.every(run => run.engine?.old === 'provider')
  const allWebgpu = runs.length > 0 && runs.every(run => run.engine?.new === 'webgpu')
  return {
    route: runs[0]?.route ?? null,
    engine: { old: allProvider ? 'provider' : null, new: allWebgpu ? 'webgpu' : null },
    adapter: runs[0]?.adapter ?? null,
    old: { elements: runs.flatMap(run => run.old?.elements ?? []) },
    new: { elements: runs.flatMap(run => run.new?.elements ?? []) },
    comparison: {
      differences,
      summary: {
        total,
        listed: differences.length,
        truncated: total > differences.length,
        byDimension,
        byKind,
        oldCount,
        newCount
      }
    },
    parity: {
      enforced: STRICT_PARITY,
      scenarios: runs.length,
      cameraAligned: cameraIssues.length === 0,
      cameraIssues,
      total,
      strictDimensions: ['count', 'coordinates', 'visibility', 'hit'],
      strictDifferences,
      note: STRICT_PARITY ? '按 count/coordinates/visibility/hit 四项零差异执行' : 'R2 逐 fixture 报告差异；设置 OVERLAY_STRICT=1 可启用硬预算'
    },
    scenarios: runs,
    clicks: runs.map(run => ({ scenario: run.scenario?.label ?? 'default', click: run.click ?? null })),
    problems,
    pageErrors: runs.flatMap(run => run.pageErrors ?? []),
    consoleErrors: runs.flatMap(run => run.consoleErrors ?? []),
    requestFailures: runs.flatMap(run => run.requestFailures ?? [])
  }
}

export function selectScenarios(raw = process.env.OVERLAY_SCENARIOS) {
  if (raw === undefined || raw === null) return SCENARIOS
  const labels = String(raw).split(',').map(label => label.trim()).filter(Boolean)
  const known = SCENARIOS.map(scenario => scenario.label).join(',')
  if (!labels.length) throw new Error(`OVERLAY_SCENARIOS 为空；可用标签：${known}`)
  const unknown = labels.filter(label => !SCENARIOS.some(scenario => scenario.label === label))
  if (unknown.length) throw new Error(`OVERLAY_SCENARIOS 含未知标签 ${unknown.join(',')}；可用标签：${known}`)
  return SCENARIOS.filter(scenario => labels.includes(scenario.label))
}

async function runScenarios(browser, headless, selected) {
  const runs = []
  for (const scenario of selected) {
    runs.push(await runOnce(browser, headless, scenario).catch(error => emptyResult(headless, error, scenario)))
  }
  return runs
}

async function main() {
  let child = null
  let result
  let server = null
  let selected
  try {
    selected = selectScenarios()
    const reused = await reachable(BASE)
    if (reused && !EXTERNAL) {
      throw new Error(`端口 ${PORT} 已有服务；设置 OVERLAY_BASE=${BASE} 显式复用，避免对着旧代码跑 parity`)
    }
    if (!reused && EXTERNAL) {
      throw new Error(`OVERLAY_BASE 不可达：${BASE}`)
    }
    if (!reused) {
      child = startDev()
      await waitForServer()
    } else if (!(await appReady(`${BASE}/map`))) {
      await waitForServer()
    }
    server = { base: BASE, mode: reused ? 'external' : 'spawned', reused, versionVerified: !reused, unverifiedAllowed: ALLOW_UNVERIFIED }

    let runs = []
    for (const headless of [true, false]) {
      let browser = null
      try {
        browser = await chromium.launch({
          headless,
          channel: process.env.OVERLAY_CHANNEL || 'chrome'
        })
        runs = await runScenarios(browser, headless, selected)
      } catch (error) {
        runs = selected.map(scenario => emptyResult(headless, error, scenario))
      } finally {
        if (browser) await browser.close()
      }
      if (server.mode === 'external' && !ALLOW_UNVERIFIED) {
        for (const run of runs) run.problems.push('外部服务未验证代码版本；设置 OVERLAY_ALLOW_UNVERIFIED=1 仅用于本地自证')
      }
      const passed = runs.length > 0 && runs.every(run => run.engine.old === 'provider' && run.engine.new === 'webgpu' && run.problems.length === 0)
      if (passed) break
    }
    result = aggregateResults(runs)
  } catch (error) {
    // 标签校验失败时 selected 仍是 undefined：用一个无场景的失败样本收口，不要退回全量 SCENARIOS，否则同一条配置错误会被复制成 8 条。
    const failing = selected ?? [null]
    result = aggregateResults(failing.map(scenario => emptyResult(null, error, scenario)))
  } finally {
    stopDev(child)
  }
  result.server = server

  const generatedAt = new Date().toISOString()
  const scenarioViewport = (result.scenarios ?? []).map((run) => {
    const summary = run.comparison?.summary
    const scenario = run.scenario ?? {}
    return `${scenario.label ?? 'default'}(${scenario.fixture ?? '?'}@${scenario.zoom ?? '?'}): 视口内旧 ${summary?.oldCount ?? 0}/新 ${summary?.newCount ?? 0}`
  }).join('；')
  const clickSummary = (result.clicks ?? []).map(({ scenario, click }) => `${scenario}:${click?.old?.hit ?? 'null'}@${click?.old?.source ?? 'null'}/${click?.new?.hit ?? 'null'}@${click?.new?.source ?? 'null'}`).join('；')
  const payload = {
    generatedAt,
    route: result.route,
    base: BASE,
    server: result.server,
    viewport: { ...VIEWPORT, deviceScaleFactor: 2 },
    settleMs: SETTLE_MS,
    engine: result.engine,
    adapter: result.adapter,
    scenarioCount: result.scenarios?.length ?? 0,
    scenarios: result.scenarios ?? [],
    clicks: result.clicks ?? [],
    old: result.old,
    new: result.new,
    comparison: result.comparison,
    parity: result.parity ?? null,
    problems: result.problems,
    pageErrors: result.pageErrors,
    consoleErrors: result.consoleErrors,
    requestFailures: result.requestFailures,
    coverage: {
      pins: 'POI + 校车；旧档用 provider.projectToScreen 期望坐标，新档用 GPU readback 质心',
      lines: '30 点折线按页面 lineExpected 投影坐标对齐（非 GPU 像素回读）',
      clusters: 'cluster fixture 以 cluster-* 独立图钉回读，不做聚合语义重算',
      hit: `真实点击：同一点分别点旧档 DOM 与新档 canvas，比较 lastHit；本轮 ${clickSummary}`,
      visibility: '旧档取 provider 图层可见性布尔（oldSide=layer），新档取 GPU 像素命中（newSide=pixel）；两者语义不完全等价',
      viewportOnly: `两档元素均已裁剪到 390×800 覆盖层可见范围；${scenarioViewport}`
    }
  }
  const stamp = generatedAt.replace(/[:.]/g, '-')
  const output = resolve('.tmp', `overlay-parity-${stamp}.json`)
  await mkdir(resolve('.tmp'), { recursive: true })
  await writeFile(output, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  console.log(JSON.stringify({
    output,
    route: payload.route,
    engine: payload.engine,
    adapter: payload.adapter,
    oldCount: payload.comparison.summary.oldCount,
    newCount: payload.comparison.summary.newCount,
    differences: payload.comparison.summary.total,
    byDimension: payload.comparison.summary.byDimension,
    problems: payload.problems
  }, null, 2))
  if (payload.problems.length) process.exitCode = 1
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isEntry) {
  main().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
