#!/usr/bin/env node
/**
 * WebGPU 玻璃四场景帧率探针（R3）。
 *
 * 场景：half-static / half-drag / expanded-static / expanded-drag。
 * 只测 rAF 帧率与页面 data-glass-engine，不做像素判断；引擎不是 webgpu 时非零退出。
 * 结果写入 .tmp/fps-<timestamp>.json，本机数值只记账，真机签字在 G1。
 *
 * 用法：
 * node scripts/probe-fps.mjs
 * FPS_BASE=http://127.0.0.1:3100 node scripts/probe-fps.mjs
 */
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const PORT = Number(process.env.FPS_PORT || 3100)
const BASE = process.env.FPS_BASE || `http://127.0.0.1:${PORT}`
const MEASURE_MS = Number(process.env.FPS_MEASURE_MS || 2000)
const SATURATION_MEASURE_MS = Number(process.env.FPS_SATURATION_MS || 4000)
const SATURATION_DPR = 3
const G2_MIN_FPS = 50
const G2_RATIO = 0.95
const HALF_UPLOAD_BUDGET_PERCENT = 40
const EXPANDED_UPLOAD_BUDGET_PERCENT = 60
const SETTLE_MS = 2600
// 拖拽后 32×64 灰度网格的平均变化率下限；低于它说明指针没真的把地图扫动。
const DRAG_MIN_SHIFT = 0.02
const DEBUG = process.env.FPS_DEBUG === '1'

function stage(name) {
  if (DEBUG) console.error(JSON.stringify({ stage: name, at: Date.now() }))
}
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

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

async function waitForServer(url, timeoutMs = 150000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await appReady(url)) return
    await new Promise(resolve => setTimeout(resolve, 1500))
  }
  throw new Error(`dev server not ready: ${url}`)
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

async function pageInfo(page) {
  return page.evaluate(async () => {
    let adapter = null
    try {
      if (navigator.gpu) {
        const found = await navigator.gpu.requestAdapter()
        if (found) {
          const info = found.info || {}
          const text = [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' ')
          adapter = {
            vendor: info.vendor ?? null,
            architecture: info.architecture ?? null,
            device: info.device ?? null,
            description: info.description ?? null,
            fallback: Boolean(found.isFallbackAdapter),
            software: /swiftshader|software|llvmpipe|warp/i.test(text)
          }
        }
      }
    } catch (error) {
      adapter = { error: String(error) }
    }
    const workspace = document.querySelector('.map-workspace')
    return {
      engine: workspace?.getAttribute('data-glass-engine') ?? null,
      ready: workspace?.getAttribute('data-glass-ready') ?? null,
      sheet: workspace?.getAttribute('data-sheet-state') ?? null,
      fps: workspace?.getAttribute('data-glass-fps') ?? null,
      quads: document.querySelector('[data-glass-canvas]')?.getAttribute('data-glass-quads') ?? null,
      gpu: Boolean(navigator.gpu),
      adapter
    }
  })
}

async function readUploadBudget(page) {
  return page.evaluate(() => {
    const workspace = document.querySelector('.map-workspace')
    const ids = (workspace?.getAttribute('data-glass-targets') ?? '').split(',').filter(Boolean)
    const selectors = {
      'dock': '[data-glass-target="dock"], .map-glass-shell[aria-label="地点分类"]',
      'source': '[data-glass-target="source"]',
      'sheet': '[data-glass-target="sheet"], .map-glass-sheet',
      'pin': '[data-glass-target="pin"], .pin-popover',
      'display-settings': '[data-glass-target="display-settings"]',
      'transit-panel': '[data-glass-target="transit-panel"], .map-glass-sheet',
      'bus-panel': '[data-glass-target="bus-panel"], .map-glass-sheet',
      'float-left': '[data-glass-target="float-left"]',
      'float-right': '[data-glass-target="float-right"]',
      'map-dock': '[data-glass-target="map-dock"]'
    }
    const viewportArea = innerWidth * innerHeight
    let cssArea = 0
    const targets = []
    const missing = []
    const hidden = []
    for (const id of ids) {
      const el = document.querySelector(selectors[id] ?? '[data-glass-target="' + id + '"]')
      if (!el) {
        missing.push(id)
        continue
      }
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) {
        hidden.push(id)
        continue
      }
      const width = Math.max(0, Math.min(rect.width, innerWidth))
      const height = Math.max(0, Math.min(rect.height, innerHeight))
      const area = Math.round(width * height)
      cssArea += area
      targets.push({ id, width: Math.round(width), height: Math.round(height), area })
    }
    const quads = (document.querySelector('[data-glass-canvas]')?.getAttribute('data-glass-quads') ?? '').split(',').filter(Boolean)
    return {
      targetCount: targets.length,
      quadCount: quads.length,
      missingTargets: missing,
      hiddenTargets: hidden,
      targets,
      cssArea: Math.round(cssArea),
      viewportArea: Math.round(viewportArea),
      cssCoveragePercent: Math.round(cssArea / viewportArea * 1000) / 10,
      uploadPercent: Math.round(cssArea * 0.25 / viewportArea * 1000) / 10
    }
  })
}

function safeMeasure(page, durationMs = MEASURE_MS) {
  return measure(page, durationMs).catch(error => ({ frames: 0, elapsed: 0, fps: 0, error: String(error) }))
}

async function measure(page, durationMs = MEASURE_MS) {
  return page.evaluate(({ durationMs }) => new Promise((resolve) => {
    let frames = 0
    let last = 0
    let gapTotal = 0
    const gapSamples = []
    let maxGap = 0
    let longFrames = 0
    const started = performance.now()
    const engineNode = document.querySelector('.map-workspace')
    const readEngine = () => engineNode?.getAttribute('data-glass-engine') ?? null
    const engineStart = readEngine()
    const engineChanges = []
    // 测窗内引擎从 webgpu 回落到 webgl2 会把两套渲染路径混进同一段帧率，必须能事后判样本作废。
    const engineObserver = engineNode && typeof MutationObserver === 'function'
      ? new MutationObserver((records) => {
          records.forEach((record, index) => {
            const next = index + 1 < records.length ? records[index + 1].oldValue : readEngine()
            if (record.oldValue !== next) {
              engineChanges.push({ from: record.oldValue, to: next, at: Math.round(performance.now() - started) })
            }
          })
        })
      : null
    if (engineObserver) {
      engineObserver.observe(engineNode, { attributes: true, attributeFilter: ['data-glass-engine'], attributeOldValue: true })
    }
    const step = (now) => {
      frames += 1
      if (last > 0) {
        const gap = now - last
        gapTotal += gap
        gapSamples.push(gap)
        maxGap = Math.max(maxGap, gap)
        if (gap > 22) longFrames += 1
      }
      last = now
      if (now - started < durationMs) {
        requestAnimationFrame(step)
        return
      }
      const elapsed = now - started
      const gaps = Math.max(1, frames - 1)
      const sortedGaps = [...gapSamples].sort((a, b) => a - b)
      const p95GapMs = sortedGaps.length ? sortedGaps[Math.min(sortedGaps.length - 1, Math.max(0, Math.ceil(sortedGaps.length * 0.95) - 1))] : 0
      const lastEngine = engineChanges.length ? engineChanges[engineChanges.length - 1].to : engineStart
      const engineEnd = readEngine()
      engineObserver?.disconnect()
      if (engineEnd !== lastEngine) {
        engineChanges.push({ from: lastEngine, to: engineEnd, at: Math.round(performance.now() - started) })
      }
      resolve({
        frames,
        engine: { start: engineStart, end: engineEnd, changes: engineChanges },
        elapsed: Math.round(elapsed),
        fps: Math.round((frames * 1000 / elapsed) * 10) / 10,
        frameCost: {
          avgGapMs: Math.round((gapTotal / gaps) * 100) / 100,
          maxGapMs: Math.round(maxGap * 100) / 100,
          longFrames,
          p95GapMs: Math.round(p95GapMs * 100) / 100,
          longFrameRatio: Math.round((longFrames / gaps) * 1000) / 1000
        }
      })
    }
    requestAnimationFrame(step)
  }), { durationMs })
}

async function mapPoint(page) {
  return page.evaluate(() => {
    const workspace = document.querySelector('.map-workspace')
    if (!workspace) return null
    const canvases = Array.from(workspace.querySelectorAll('canvas'))
      .filter(item => item.clientWidth > 0 && item.clientHeight > 0 && !item.closest('[data-glass-canvas]'))
      .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)
    const canvas = canvases[0]
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    const candidates = []
    // 展开态只留顶部窄条可见，从高到低找到第一块真正命中地图的点。
    for (const yRatio of [0.02, 0.03, 0.04, 0.06, 0.1, 0.14, 0.18, 0.22, 0.26, 0.32, 0.4]) {
      for (const xRatio of [0.5, 0.3, 0.7]) {
        candidates.push([rect.left + rect.width * xRatio, rect.top + rect.height * yRatio])
      }
    }
    for (const [x, y] of candidates) {
      const hit = document.elementFromPoint(x, y)
      if (hit === canvas || (hit && canvas.contains(hit))) return { x, y }
    }
    return null
  })
}

async function dragCanvasSynthetic(page, rounds) {
  return page.evaluate(({ rounds }) => {
    const workspace = document.querySelector('.map-workspace')
    if (!workspace) return false
    const canvas = Array.from(workspace.querySelectorAll('canvas'))
      .filter(item => item.clientWidth > 0 && item.clientHeight > 0 && !item.closest('[data-glass-canvas]'))
      .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]
    if (!canvas) return false
    const rect = canvas.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height * 0.2
    const fire = (type, cx, cy, buttons) => canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, clientX: cx, clientY: cy,
      pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, buttons
    }))
    fire('pointerdown', x, y, 1)
    for (let i = 0; i < rounds; i += 1) {
      fire('pointermove', x + (i % 2 === 0 ? 60 : -60), y - 20 + (i % 3) * 12, 1)
    }
    fire('pointerup', x, y, 0)
    return true
  }, { rounds })
}

async function mapFingerprint(page) {
  return page.evaluate(() => {
    const workspace = document.querySelector('.map-workspace')
    if (!workspace) return { hash: null, luma: null, transform: null, rect: null }
    const canvases = Array.from(workspace.querySelectorAll('canvas'))
      .filter(item => item.clientWidth > 0 && item.clientHeight > 0 && !item.closest('[data-glass-canvas]'))
      .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)
    const canvas = canvases[0]
    if (!canvas) return { hash: null, luma: null, transform: null, rect: null }
    let hash = null
    let luma = null
    try {
      const sample = document.createElement('canvas')
      sample.width = 32
      sample.height = 64
      const context = sample.getContext('2d', { willReadFrequently: true })
      if (context) {
        context.drawImage(canvas, 0, 0, sample.width, sample.height)
        const data = context.getImageData(0, 0, sample.width, sample.height).data
        let value = 2166136261
        for (let index = 0; index < data.length; index += 1) {
          value = Math.imul(value ^ data[index], 16777619) >>> 0
        }
        hash = value
        const sums = new Array(256).fill(0)
        const counts = new Array(256).fill(0)
        for (let pixel = 0; pixel < data.length / 4; pixel += 1) {
          const offset = pixel * 4
          const cell = Math.floor(pixel / sample.width / 4) * 16 + Math.floor((pixel % sample.width) / 2)
          sums[cell] += (data[offset] + data[offset + 1] + data[offset + 2]) / 3
          counts[cell] += 1
        }
        luma = sums.map((sum, cell) => (counts[cell] ? Math.round(sum / counts[cell]) : 0))
      }
    } catch {
      hash = null
    }
    const rect = canvas.getBoundingClientRect()
    const scene = workspace.querySelector('.yeu-wechat-offline-map-scene')
    return {
      hash,
      luma,
      transform: canvases.map(item => item.style.transform || '').join('|'),
      scene: scene instanceof HTMLElement ? scene.style.transform : null,
      rect: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)].join(',')
    }
  })
}

function pixelShiftOf(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after) || !before.length || before.length !== after.length) return null
  const total = before.reduce((sum, value, index) => sum + Math.abs(value - after[index]), 0)
  return Math.round((total / before.length / 255) * 10000) / 10000
}

function describeDisplacement(displacement) {
  if (!displacement) return '缺少位移数据'
  const shift = displacement.pixelShift === null ? 'unavailable' : displacement.pixelShift
  return `pixelShift=${shift} cameraMoved=${displacement.cameraMoved}`
}

async function dragMap(page, rounds = 8) {
  const before = await mapFingerprint(page)
  const point = await mapPoint(page)
  let mode = 'pointer'
  if (!point) {
    // 展开态可能只剩顶部窄条可命中；拿不到命中点时退回合成事件，但不假装走了真实输入。
    if (!(await dragCanvasSynthetic(page, rounds))) {
      throw new Error('map drag point is covered and no canvas is available for synthetic drag')
    }
    mode = 'synthetic'
  } else {
    await page.mouse.move(point.x, point.y)
    await page.mouse.down()
    for (let i = 0; i < rounds; i += 1) {
      await page.mouse.move(point.x + (i % 2 === 0 ? 60 : -60), point.y - 20 + (i % 3) * 12, { steps: 8 })
      await page.waitForTimeout(40)
    }
    await page.mouse.up()
  }
  await page.waitForTimeout(350)
  const after = await mapFingerprint(page)
  const pixelShift = pixelShiftOf(before.luma, after.luma)
  const cameraMoved = before.transform !== after.transform
    || before.scene !== after.scene
    || before.rect !== after.rect
  // 指针没真的扫过地图时，hash 也会被动画/浮层指标改动；以灰度网格实际位移为准，读不到像素才退回相机证据。
  const moved = pixelShift === null ? cameraMoved : pixelShift >= DRAG_MIN_SHIFT
  return {
    mode,
    moved,
    displacement: { pixelShift, cameraMoved, threshold: DRAG_MIN_SHIFT },
    before: { hash: before.hash, transform: before.transform, scene: before.scene, rect: before.rect },
    after: { hash: after.hash, transform: after.transform, scene: after.scene, rect: after.rect }
  }
}

async function sheetState(page) {
  return page.locator('.map-workspace').getAttribute('data-sheet-state')
}

async function ensureHalf(page) {
  if ((await sheetState(page)) === 'collapsed') {
    const raise = page.getByLabel('拉起点位面板')
    if (!(await raise.count())) throw new Error('sheet raise button not found')
    await raise.click()
    await page.waitForTimeout(700)
  }
  const state = await sheetState(page)
  if (state !== 'half') throw new Error(`sheet did not open half: ${state}`)
}

async function openExpanded(page) {
  await ensureHalf(page)
  const handle = page.locator('[data-sheet-drag-handle]').first()
  const box = await handle.boundingBox()
  if (!box) throw new Error('sheet drag handle not found')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y - 420, { steps: 14 })
  await page.mouse.up()
  await page.waitForTimeout(700)
  const state = await page.locator('.map-workspace').getAttribute('data-sheet-state')
  if (state !== 'expanded') throw new Error(`sheet did not expand: ${state}`)
}

async function runScenarios(browser, headless, options = {}) {
  const {
    glass = 'new',
    deviceScaleFactor = 2,
    measureMs = MEASURE_MS,
    fixture = '',
    expandedOnly = false
  } = options
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor,
    userAgent: DESKTOP_UA,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    extraHTTPHeaders: {
      'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"Windows"'
    }
  })
  try {
    const page = await context.newPage()
    page.on('crash', () => console.error(JSON.stringify({ stage: 'page-crash' })))
    const errors = []
    const serverErrors = new Set()
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') {
        errors.push({ kind: 'console', level: message.type(), text: message.text() })
      }
    })
    page.on('pageerror', error => errors.push({ kind: 'pageerror', text: error.message }))
    page.on('requestfailed', request => errors.push({ kind: 'requestfailed', url: request.url(), text: request.failure()?.errorText ?? 'request failed' }))
    page.on('response', (response) => {
      if (response.status() >= 500) serverErrors.add(`${response.status()} ${response.url()}`)
    })
    const query = new URLSearchParams({ glass })
    new URLSearchParams(process.env.FPS_EXTRA_QUERY ?? '').forEach((value, key) => query.set(key, value))
    if (fixture) query.set('fixture', fixture)
    await page.goto(`${BASE}/map?${query.toString()}`, { waitUntil: 'networkidle', timeout: 90000 })
    await page.waitForSelector('.map-workspace', { timeout: 60000 })
    await page.waitForSelector('canvas', { timeout: 30000 })
    await page.waitForTimeout(SETTLE_MS)
    const info = await pageInfo(page)
    const expectedEngine = glass === 'old' ? 'webgl2' : 'webgpu'
    if (info.engine !== expectedEngine) {
      return { headless, glass, deviceScaleFactor, measureMs, fixture, info, scenarios: {}, errors, serverErrors: [...serverErrors], aborted: true }
    }

    const scenarios = {}
    let halfDragMode = null
    let expandedDragMode = null
    if (!expandedOnly) {
      stage('half')
      await ensureHalf(page)
      scenarios['half-static'] = await safeMeasure(page, measureMs)
      scenarios['half-static'].budget = await readUploadBudget(page)
      const halfDragPromise = safeMeasure(page, measureMs)
      halfDragMode = await dragMap(page)
      scenarios['half-drag'] = await halfDragPromise
    }

    stage('expanded')
    await openExpanded(page)
    const expandedInfo = await pageInfo(page)
    scenarios['expanded-static'] = await safeMeasure(page, measureMs)
    scenarios['expanded-static'].budget = await readUploadBudget(page)
    const expandedDragPromise = safeMeasure(page, measureMs)
    // 展开态面板几乎盖满视口；临时让面板不接指针，保持布局不变，让真实鼠标落到地图画布。
    await page.evaluate(() => {
      const sheet = document.querySelector('.map-glass-sheet')
      if (sheet) sheet.style.pointerEvents = 'none'
    })
    expandedDragMode = await dragMap(page, 6)
    await page.evaluate(() => {
      const sheet = document.querySelector('.map-glass-sheet')
      if (sheet) sheet.style.pointerEvents = ''
    })
    scenarios['expanded-drag'] = await expandedDragPromise
    stage('done')
    const ignoredErrors = errors.filter(item => !isSignificantError(item))
    const noiseText = item => String(item.text ?? '')
    return {
      headless,
      glass,
      deviceScaleFactor,
      measureMs,
      fixture,
      info,
      expandedInfo,
      scenarios,
      dragModes: {
        half: halfDragMode?.mode ?? null,
        expanded: expandedDragMode?.mode ?? null
      },
      dragMovement: {
        half: halfDragMode ? { moved: halfDragMode.moved, displacement: halfDragMode.displacement, before: halfDragMode.before, after: halfDragMode.after } : null,
        expanded: expandedDragMode ? { moved: expandedDragMode.moved, displacement: expandedDragMode.displacement, before: expandedDragMode.before, after: expandedDragMode.after } : null
      },
      errors,
      serverErrors: [...serverErrors],
      errorsIgnored: ignoredErrors.length,
      errorsIgnoredByKind: {
        warnings: ignoredErrors.filter(item => item.kind === 'console' && item.level !== 'error').length,
        network: ignoredErrors.filter(item => item.kind === 'requestfailed' || DEV_NETWORK_NOISE.test(noiseText(item))).length,
        dev500: ignoredErrors.filter(item => item.kind === 'console' && /status of 500/i.test(noiseText(item))).length
      }
    }
  } finally {
    await context.close()
  }
}

const DEV_ERROR_NOISE = /Admin session secret is not configured|Failed to load resource: the server responded with a status of 500/i
// 只有字体等非关键资源才允许按 URL 忽略；地图瓦片、玻璃纹理、脚本与接口失败必须判红。
const FONT_RESOURCE = /\.(woff2?|ttf|otf|eot)(\?|#|$)/i
const DEV_NETWORK_NOISE = /Failed to load resource: net::ERR_/i

function isIgnorableResource(url) {
  return FONT_RESOURCE.test(url) || /\/fonts?\//i.test(url)
}

function isSignificantError(item) {
  if (item.kind === 'pageerror') return true
  if (item.kind === 'requestfailed') {
    if (/net::ERR_ABORTED/.test(String(item.text ?? ''))) return false
    return !isIgnorableResource(String(item.url ?? ''))
  }
  if (item.kind !== 'console') return false
  const text = String(item.text)
  if (DEV_ERROR_NOISE.test(text)) return false
  // console 的 net::ERR_ 没有 URL；URL 级判据交给 requestfailed，避免把瓦片/脚本失败当噪声。
  if (DEV_NETWORK_NOISE.test(text)) return false
  if (item.level === 'error') return true
  return /webgpu|wgsl|shader|device[ _-]?lost|requestAdapter|navigator\.gpu/i.test(text)
}

const SCENARIO_NAMES = ['half-static', 'half-drag', 'expanded-static', 'expanded-drag']

export function computeScenarioRatios(nextScenarios, baselineScenarios) {
  const ratios = {}
  for (const name of SCENARIO_NAMES) {
    const next = nextScenarios?.[name]?.fps
    const baseline = baselineScenarios?.[name]?.fps
    ratios[name] = typeof next === 'number' && typeof baseline === 'number' && baseline > 0
      ? Math.round((next / baseline) * 1000000) / 1000000
      : null
  }
  return ratios
}

async function runSaturation(browser, headless) {
  const raw = await runScenarios(browser, headless, {
    glass: 'new',
    deviceScaleFactor: SATURATION_DPR,
    measureMs: SATURATION_MEASURE_MS,
    fixture: 'pins200',
    expandedOnly: true
  })
  const measured = Object.values(raw.scenarios ?? {}).filter(item => item && item.fps > 0)
  const maxFps = measured.length ? Math.max(...measured.map(item => item.fps)) : 0
  const minAvgGapMs = measured.length
    ? Math.min(...measured.map(item => item.frameCost?.avgGapMs ?? Number.POSITIVE_INFINITY))
    : null
  const capped = Boolean(
    raw.info?.engine === 'webgpu'
    && measured.length
    && (maxFps >= 235 || (minAvgGapMs !== null && minAvgGapMs <= 4.5))
  )
  return {
    fixture: 'pins200',
    deviceScaleFactor: SATURATION_DPR,
    measureMs: SATURATION_MEASURE_MS,
    capped,
    maxFps,
    minAvgGapMs,
    aborted: Boolean(raw.aborted),
    info: raw.info ?? null,
    scenarios: raw.scenarios ?? {},
    dragModes: raw.dragModes ?? null,
    dragMovement: raw.dragMovement ?? null,
    serverErrors: raw.serverErrors ?? [],
    errorsIgnored: raw.errorsIgnored ?? null
  }
}

function flagEngineWindow(problems, label, scenario, requiredEngine) {
  const window = scenario?.engine
  if (!window) return
  const changes = Array.isArray(window.changes) ? window.changes : []
  const start = window.start ?? 'none'
  const end = window.end ?? 'none'
  // 稳定但引擎不对（例如 new 场景整段跑在 webgl2）同样作废：样本必须是要求的引擎。
  if (!changes.length && start === requiredEngine && end === requiredEngine) return
  const path = changes.length
    ? changes.map(change => `${change.from ?? 'none'}→${change.to ?? 'none'}`).join(' → ')
    : `${start} → ${end}`
  scenario.invalid = 'engine-changed'
  problems.push(`${label} 测窗内引擎变化 ${path}，样本作废`)
}

export function collectFpsProblems(run, baseline = null, saturation = null) {
  const problems = []
  if (!run?.info) return ['缺少页面信息']
  if (run.info.engine !== 'webgpu') problems.push(`引擎应为 webgpu，实际 ${run.info.engine}`)
  if (!run.info.adapter || run.info.adapter.error) problems.push('拿不到 WebGPU adapter 信息')
  else if (run.info.adapter.software || run.info.adapter.fallback) problems.push('WebGPU 跑在软件适配器上，帧率不能代表真机')
  const significant = (run.errors ?? []).filter(isSignificantError)
  if (significant.length) problems.push(`页面错误：${significant.map(item => item.text).join(' | ').slice(0, 240)}`)

  for (const name of SCENARIO_NAMES) {
    const scenario = run.scenarios?.[name]
    if (!scenario) problems.push(`缺少场景 ${name}`)
    else if (!(scenario.frames > 0) || !(scenario.fps > 0)) problems.push(`场景 ${name} 没有采到帧`)
    else if (scenario.fps < G2_MIN_FPS) problems.push(`场景 ${name} 帧率 ${scenario.fps.toFixed(1)} 低于 ${G2_MIN_FPS}`)
    if (scenario?.frameCost && scenario.frameCost.maxGapMs > 250) {
      problems.push(`场景 ${name} 出现 ${scenario.frameCost.maxGapMs}ms 长帧`)
    }
    if (scenario?.budget) {
      const missingTargets = Array.isArray(scenario.budget.missingTargets) ? scenario.budget.missingTargets : []
      if (missingTargets.length > 0) {
        problems.push(`场景 ${name} 存在未命中 DOM 的 glass target：${missingTargets.join(',')}`)
      }
      if (name === 'half-static' && typeof scenario.budget.uploadPercent === 'number' && scenario.budget.uploadPercent > HALF_UPLOAD_BUDGET_PERCENT) {
        problems.push(`半屏上传占比 ${scenario.budget.uploadPercent}% 超过 ${HALF_UPLOAD_BUDGET_PERCENT}% 上限`)
      }
      if (name === 'expanded-static' && typeof scenario.budget.uploadPercent === 'number' && scenario.budget.uploadPercent > EXPANDED_UPLOAD_BUDGET_PERCENT) {
        problems.push(`展开上传占比 ${scenario.budget.uploadPercent}% 超过 ${EXPANDED_UPLOAD_BUDGET_PERCENT}% 上限`)
      }
    }
    flagEngineWindow(problems, `场景 ${name}`, scenario, 'webgpu')
  }

  if (run.dragModes?.half !== 'pointer') problems.push('半屏拖拽没有命中真实地图画布')
  if (run.dragModes?.expanded !== 'pointer') problems.push('展开态拖拽没有命中真实地图画布')
  for (const key of ['half', 'expanded']) {
    const movement = run.dragMovement?.[key]
    if (!movement) problems.push(`缺少 ${key} 拖拽位移记录`)
    else if (!movement.moved) problems.push(`${key} 拖拽位移不足（${describeDisplacement(movement.displacement)}，阈值 ${DRAG_MIN_SHIFT}），画面负载未被验证`)
  }

  if (!baseline?.info) {
    problems.push('缺少 old 基线（?glass=old），无法比较 new/old 帧率')
  } else {
    if (baseline.info.engine !== 'webgl2') problems.push(`old 基线引擎应为 webgl2，实际 ${baseline.info.engine}`)
    const baselineErrors = (baseline.errors ?? []).filter(isSignificantError)
    if (baselineErrors.length) problems.push(`old 基线存在页面错误：${baselineErrors.map(item => String(item.text ?? '')).join(' | ').slice(0, 200)}`)
    for (const key of ['half', 'expanded']) {
      if (baseline.dragModes?.[key] !== 'pointer') problems.push(`old 基线 ${key} 拖拽没有命中真实地图画布`)
      const movement = baseline.dragMovement?.[key]
      if (!movement) problems.push(`old 基线缺少 ${key} 拖拽位移记录`)
      else if (!movement.moved) problems.push(`old 基线 ${key} 拖拽位移不足（${describeDisplacement(movement.displacement)}，阈值 ${DRAG_MIN_SHIFT}），基线负载未被验证`)
    }
    for (const name of SCENARIO_NAMES) {
      if (!baseline.scenarios?.[name]) problems.push(`old 基线缺少场景 ${name}`)
      flagEngineWindow(problems, `old 基线场景 ${name}`, baseline.scenarios?.[name], 'webgl2')
      const next = run.scenarios?.[name]?.fps
      const base = baseline.scenarios?.[name]?.fps
      const ratio = typeof next === 'number' && typeof base === 'number' && base > 0 ? next / base : null
      if (ratio === null) problems.push(`场景 ${name} 缺少 new/old 比值`)
      else if (ratio < G2_RATIO) problems.push(`场景 ${name} new/old 比值 ${ratio.toFixed(6)}（${(ratio * 100).toFixed(1)}%）低于 ${G2_RATIO}`)
    }
  }

  if (!saturation) {
    if (run.info.engine === 'webgpu') problems.push('缺少饱和场景（pins200 / DPR3 / 4s）')
  } else if (saturation.info?.engine !== 'webgpu' || saturation.aborted) {
    problems.push(`饱和场景没有跑在 webgpu 上：${saturation.info?.engine ?? 'unknown'}`)
  } else {
    for (const name of ['expanded-static', 'expanded-drag']) {
      const scenario = saturation.scenarios?.[name]
      if (!scenario || !(scenario.frames > 0) || !(scenario.fps > 0)) problems.push(`饱和场景缺少 ${name} 帧`)
      flagEngineWindow(problems, `饱和场景 ${name}`, scenario, 'webgpu')
    }
    if (saturation.dragModes?.expanded !== 'pointer') problems.push('饱和场景拖拽没有命中真实地图画布')
    const movement = saturation.dragMovement?.expanded
    if (!movement) problems.push('饱和场景缺少展开拖拽位移记录')
    else if (!movement.moved) problems.push(`饱和场景展开拖拽位移不足（${describeDisplacement(movement.displacement)}，阈值 ${DRAG_MIN_SHIFT}）`)
  }
  return problems
}

export function buildG2(ratios, saturation) {
  const ratioValues = Object.values(ratios ?? {}).filter(value => typeof value === 'number')
  const panelCapped = Boolean(saturation?.capped)
  return {
    thresholdRatio: G2_RATIO,
    minFps: G2_MIN_FPS,
    minRatio: ratioValues.length ? Math.min(...ratioValues) : null,
    panelCapped,
    realDeviceOnly: true,
    note: panelCapped
      ? '本机被面板刷新率钳住（capped），仅比值作回归；G2 绝对帧率必须在真机签字'
      : '本机未触发面板钳制，但绝对帧率仍只作回归；G2 必须在真机签字'
  }
}
async function main() {
  const startedAt = Date.now()
  let child = null
  if (!(await reachable(BASE))) {
    child = startDev()
    await waitForServer(BASE)
  }
  let route = 'headless'
  let bundle
  try {
    const launch = async (headless) => {
      const browser = await chromium.launch({
        headless,
        channel: process.env.FPS_CHANNEL || 'chrome',
        args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist']
      })
      try {
        const baseline = await runScenarios(browser, headless, { glass: 'old', expandedOnly: process.env.FPS_EXPANDED_ONLY === '1' })
        const run = await runScenarios(browser, headless, { glass: 'new', expandedOnly: process.env.FPS_EXPANDED_ONLY === '1' })
        const saturation = run.info.engine === 'webgpu' ? await runSaturation(browser, headless) : null
        return { baseline, run, saturation }
      } finally {
        await browser.close()
      }
    }
    bundle = await launch(true)
    if (bundle.run.info.engine !== 'webgpu') {
      console.error(JSON.stringify({ route: 'headless', engine: bundle.run.info.engine, retry: 'headed' }))
      route = 'headed'
      bundle = await launch(false)
    }
  } finally {
    stopDev(child)
  }

  const { baseline, run, saturation } = bundle
  const ratios = computeScenarioRatios(run.scenarios, baseline?.scenarios)
  run.ratios = ratios
  const g2 = buildG2(ratios, saturation)
  const problems = collectFpsProblems(run, baseline, saturation)
  if (problems.length) process.exitCode = 1

  const result = {
    base: BASE,
    route,
    viewport: { width: 390, height: 844, deviceScaleFactor: 2 },
    measureMs: MEASURE_MS,
    engine: run.info.engine,
    adapter: run.info.adapter,
    gpu: run.info.gpu,
    info: run.info,
    expandedInfo: run.expandedInfo ?? null,
    scenarios: run.scenarios,
    baseline: baseline
      ? {
          engine: baseline.info?.engine ?? null,
          info: baseline.info ?? null,
          scenarios: baseline.scenarios,
          dragModes: baseline.dragModes ?? null,
          dragMovement: baseline.dragMovement ?? null,
          errors: baseline.errors ?? [],
          errorsIgnored: baseline.errorsIgnored ?? null,
          errorsIgnoredByKind: baseline.errorsIgnoredByKind ?? null,
          serverErrors: baseline.serverErrors ?? []
        }
      : null,
    ratios,
    saturation,
    g2,
    dragModes: run.dragModes ?? null,
    dragMovement: run.dragMovement ?? null,
    errors: run.errors ?? [],
    errorsIgnored: run.errorsIgnored ?? null,
    errorsIgnoredByKind: run.errorsIgnoredByKind ?? null,
    serverErrors: run.serverErrors ?? [],
    purpose: 'regression-smoke',
    panelLimit: {
      note: 'headless 常被 240Hz 面板钳住，fps 绝对值只作无回归冒烟；判据看引擎、adapter、长帧、拖拽位移与 new/old 比值',
      maxObservedFps: Math.max(0, ...Object.values(run.scenarios ?? {}).map(item => Number(item?.fps) || 0))
    },
    problems,
    durationMs: Date.now() - startedAt
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const out = resolve('.tmp', `fps-${stamp}.json`)
  await mkdir(resolve('.tmp'), { recursive: true })
  await writeFile(out, JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify({ out, route, engine: result.engine, adapter: result.adapter, scenarios: result.scenarios, ratios, saturation: saturation?.capped ?? null, problems }))
}

if (globalThis.process?.argv?.[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
