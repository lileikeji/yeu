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
const MAX_DIFFERENCES = 200
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const POI_LAYER_ID = 'yeu-preview-poi-pins'
const BUS_LAYER_IDS = ['yeu-bus-vehicle-icons', 'yeu-bus-vehicles']
const POI_COLOR = '#e2452f'
const BUS_COLOR = '#1a6cf5'
const STRICT_PARITY = process.env.OVERLAY_STRICT === '1'
const ALLOW_UNVERIFIED = process.env.OVERLAY_ALLOW_UNVERIFIED === '1'
const VISIBLE_TOLERANCE = 1

function round(value) {
  return Math.round(value * 100) / 100
}

function mapUrl(params) {
  const search = new URLSearchParams({ glass: 'old', ...MAP_VIEW })
  if (params.overlay) search.set('overlay', params.overlay)
  return `${BASE}/map?${search.toString()}`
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
      providerLayers: probe?.providerLayers ?? {},
      overlayRect: rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null
    }
  })
}

function layerVisible(layers, id) {
  if (id.startsWith('bus-')) return BUS_LAYER_IDS.some(layer => Boolean(layers[layer]))
  return Boolean(layers[POI_LAYER_ID])
}

function oldElements(probe) {
  const origin = probe.overlayRect ?? { left: 0, top: 0, width: VIEWPORT.width, height: VIEWPORT.height }
  return probe.pinExpected.map((pin) => {
    const kind = pin.id.startsWith('bus-') ? 'bus' : 'poi'
    return {
      kind,
      id: String(pin.id),
      screenX: round(origin.left + Number(pin.x)),
      screenY: round(origin.top + Number(pin.y)),
      visible: layerVisible(probe.providerLayers, String(pin.id)),
      size: PIN_SIZE
    }
  }).filter(pin => pin.screenX >= origin.left - PIN_SIZE && pin.screenX <= origin.left + origin.width + PIN_SIZE
    && pin.screenY >= origin.top - PIN_SIZE && pin.screenY <= origin.top + origin.height + PIN_SIZE)
}

async function readNewReadback(page, poiColor = POI_COLOR, busColor = BUS_COLOR) {
  return page.evaluate(async ({ poiColor, busColor }) => {
    const probe = window.__mapOverlayProbe
    if (!probe || typeof probe.readPins !== 'function') {
      return { error: '缺少 __mapOverlayProbe.readPins' }
    }
    const overlay = document.querySelector('[data-map-dev-overlay]')
    const rect = overlay?.getBoundingClientRect() ?? null
    try {
      const poi = await probe.readPins(poiColor)
      const bus = await probe.readPins(busColor)
      const poiVisible = await probe.readVisible(poiColor)
      const busVisible = await probe.readVisible(busColor)
      return {
        overlayRect: rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null,
        poi,
        bus,
        visible: { poi: poiVisible, bus: busVisible }
      }
    } catch (error) {
      return { error: String(error) }
    }
  }, { poiColor, busColor })
}

export function readbackElements(readback, kind, rect, visibleReadback = null) {
  const origin = rect ?? { left: 0, top: 0, width: VIEWPORT.width, height: VIEWPORT.height }
  const expected = readback?.expected ?? []
  const actual = readback?.actual ?? []
  return expected.map((pin, index) => {
    const seen = actual[index]
    const seenVisible = visibleReadback?.actual?.[index] ?? null
    const x = Number(seen?.x ?? pin?.x ?? 0)
    const y = Number(seen?.y ?? pin?.y ?? 0)
    return {
      kind,
      id: String(pin?.id ?? ''),
      screenX: round(origin.left + x),
      screenY: round(origin.top + y),
      visible: Boolean(seenVisible ?? seen),
      size: PIN_SIZE
    }
  }).filter(pin => pin.id && pin.screenX >= origin.left - PIN_SIZE && pin.screenX <= origin.left + origin.width + PIN_SIZE
    && pin.screenY >= origin.top - PIN_SIZE && pin.screenY <= origin.top + origin.height + PIN_SIZE)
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

async function runOnce(browser, headless) {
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
  const requestFailures = []
  page.on('pageerror', error => pageErrors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('requestfailed', (request) => {
    if (!/font/i.test(request.url())) requestFailures.push({ url: request.url(), error: request.failure()?.errorText ?? null, resourceType: request.resourceType() })
  })
  const problems = []

  try {
    await page.goto(mapUrl({}), { waitUntil: 'domcontentloaded', timeout: READY_TIMEOUT })
    await waitForProbe(page)
    await page.waitForTimeout(SETTLE_MS)
    const oldProbe = await readProbe(page)
    const oldList = oldElements(oldProbe)

    await page.goto(mapUrl({ overlay: 'webgpu' }), { waitUntil: 'domcontentloaded', timeout: READY_TIMEOUT })
    await waitForProbe(page)
    await waitForEngine(page, 'webgpu')
    await page.waitForTimeout(SETTLE_MS)
    const newProbe = await readProbe(page)
    const readback = await readNewReadback(page)
    const adapter = await readAdapter(page)

    let newList = []
    if (readback.error) {
      problems.push(`新档读回失败：${readback.error}`)
    } else {
      newList = [
        ...readbackElements(readback.poi, 'poi', readback.overlayRect ?? newProbe.overlayRect, readback.visible?.poi),
        ...readbackElements(readback.bus, 'bus', readback.overlayRect ?? newProbe.overlayRect, readback.visible?.bus)
      ]
      problems.push(...visibleProblems(readback))
    }

    const gpuErrors = [...pageErrors, ...consoleErrors].filter(text => /webgpu|wgsl|shader|device lost|requestadapter|gpu/i.test(text))
    problems.push(...judgeProblems({ oldEngine: oldProbe.engine, newEngine: newProbe.engine, oldCount: oldList.length, newCount: newList.length, adapter, gpuErrors }))
    for (const error of pageErrors) {
      if (!gpuErrors.includes(error)) problems.push(`页面未捕获异常：${error}`)
    }
    for (const failure of requestFailures) {
      if (failure.url.startsWith(BASE) && ['document', 'script', 'stylesheet', 'xhr', 'fetch'].includes(failure.resourceType)) {
        problems.push(`同源资源加载失败：${failure.url}`)
      }
    }

    const cameraIssues = cameraProblems(oldProbe.camera, newProbe.camera)
    problems.push(...cameraIssues)
    const comparison = compareElements(oldList, newList, {
      skipSpatial: cameraIssues.length > 0,
      skipSpatialKinds: STRICT_PARITY ? ['bus'] : []
    })
    const strictDimensions = ['count', 'coordinates', 'hit']
    const strictDifferences = strictDimensions.reduce((total, dimension) => total + (comparison.summary.byDimension[dimension] ?? 0), 0)
    if (STRICT_PARITY && strictDifferences > 0) problems.push(`parity 硬预算不通过：${strictDifferences} 项`)
    const parity = {
      enforced: STRICT_PARITY,
      cameraAligned: cameraIssues.length === 0,
      cameraIssues,
      total: comparison.summary.total,
      strictDimensions,
      strictDifferences,
      note: STRICT_PARITY ? '按 count/coordinates/hit 三项零差异执行' : 'R1 只报告差异，不据此判红；设置 OVERLAY_STRICT=1 可启用硬预算'
    }
    return {
      route: headless ? 'headless' : 'headed',
      engine: { old: oldProbe.engine, new: newProbe.engine },
      adapter,
      old: { href: oldProbe.href, pinCount: oldProbe.pinCount, camera: oldProbe.camera, mapRect: oldProbe.mapRect, overlayRect: oldProbe.overlayRect, firstPins: oldProbe.pinExpected.slice(0, 3), providerLayers: oldProbe.providerLayers, elements: oldList },
      new: { href: newProbe.href, pinCount: newProbe.pinCount, camera: newProbe.camera, mapRect: newProbe.mapRect, overlayRect: newProbe.overlayRect, firstPins: newProbe.pinExpected.slice(0, 3), providerLayers: newProbe.providerLayers, elements: newList, readback: readback.error ? { error: readback.error } : { poiExpected: readback.poi?.expected?.length ?? 0, poiActual: readback.poi?.actual?.filter(Boolean).length ?? 0, busExpected: readback.bus?.expected?.length ?? 0, busActual: readback.bus?.actual?.filter(Boolean).length ?? 0, visible: readback.visible ? { poiVisible: readback.visible.poi?.actual?.filter(Boolean).length ?? 0, busVisible: readback.visible.bus?.actual?.filter(Boolean).length ?? 0, width: readback.visible.poi?.width ?? 0, height: readback.visible.poi?.height ?? 0 } : null } },
      comparison,
      parity,
      problems,
      pageErrors,
      consoleErrors,
      requestFailures
    }
  } finally {
    await context.close()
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

function emptyResult(headless, error) {
  return {
    route: headless === null ? null : headless ? 'headless' : 'headed',
    engine: { old: null, new: null },
    adapter: null,
    old: { elements: [] },
    new: { elements: [] },
    comparison: emptyComparison(),
    parity: null,
    problems: [String(error)],
    pageErrors: [],
    consoleErrors: [],
    requestFailures: []
  }
}

async function main() {
  let child = null
  let result
  let server = null
  try {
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

    let last = null
    for (const headless of [true, false]) {
      let browser = null
      try {
        browser = await chromium.launch({
          headless,
          channel: process.env.OVERLAY_CHANNEL || 'chrome'
        })
        last = await runOnce(browser, headless).catch(error => emptyResult(headless, error))
      } catch (error) {
        last = emptyResult(headless, error)
      } finally {
        if (browser) await browser.close()
      }
      if (server.mode === 'external' && !ALLOW_UNVERIFIED) {
        last.problems.push('外部服务未验证代码版本；设置 OVERLAY_ALLOW_UNVERIFIED=1 仅用于本地自证')
      }
      if (last.engine.new === 'webgpu' && last.problems.length === 0) break
    }
    result = last
  } catch (error) {
    result = emptyResult(null, error)
  } finally {
    stopDev(child)
  }
  result.server = server

  const generatedAt = new Date().toISOString()
  const viewportIn = result.comparison?.summary?.oldCount ?? 0
  const viewportTotal = Math.max(result.old?.pinCount ?? 0, result.new?.pinCount ?? 0)
  const viewportOut = Math.max(0, viewportTotal - viewportIn)
  const payload = {
    generatedAt,
    route: result.route,
    base: BASE,
    server: result.server,
    viewport: { ...VIEWPORT, deviceScaleFactor: 2 },
    settleMs: SETTLE_MS,
    engine: result.engine,
    adapter: result.adapter,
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
      lines: '未回读，R2 再补',
      clusters: '未回读，R2 再补',
      hit: 'R1 为探针侧最近邻合成命中（7px），R2 再真实点击',
      visibility: '旧档取 provider 图层可见性布尔（oldSide=layer），新档取 GPU 像素命中（newSide=pixel）；两者语义不完全等价',
      viewportOnly: `两档元素均已裁剪到 390×800 覆盖层可见范围；视口内 ${viewportIn}、视口外 ${viewportOut}（共 ${viewportTotal}）个图钉（POI+校车）期望`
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
