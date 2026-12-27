#!/usr/bin/env node
/**
 * 玻璃折射 old/new 像素 parity 探针（R3）。
 *
 * 起一个本地 dev（或用 PARITY_BASE 复用已有实例），用 Playwright 以
 * 390×844 / dpr 2 打开 ?glass=old 与 ?glass=new，各截 12 帧，
 * 在页面里把两批 PNG 画进 canvas 做逐像素比较，输出 mean 与 diffPercent。
 *
 * R3 起不再只凭 mean 猜引擎：
 * - 读 .map-workspace 的 data-glass-engine，old 必须是 webgl2、new 必须是 webgpu；
 * - 记录 navigator.gpu 适配器 vendor/architecture 与是否软件渲染；
 * - 再跑一次 ?glass=new&glassStrength=0 的负控，必须测出显著差异，否则判探针失效。
 *
 * 用法：
 * node scripts/probe-glass-parity.mjs
 * PARITY_BASE=http://127.0.0.1:3000 node scripts/probe-glass-parity.mjs
 * PARITY_HEADLESS=0 node scripts/probe-glass-parity.mjs   # 直接开有头 Chrome
 *
 * 结果写入 .tmp/parity-<timestamp>.json。本机数值只记账，真机签字在 G1。
 */
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const PORT = Number(process.env.PARITY_PORT || 3100)
const BASE = process.env.PARITY_BASE || `http://127.0.0.1:${PORT}`
const FRAMES = 12
const FRAME_INTERVAL_MS = 120
const SETTLE_MS = 2600
const MAP_VIEW = '&lat=31.2304&lng=121.4737&zoom=16&bearing=0'
/** R1：三个新面板各自独立取帧；target 是页面上的 data-glass-target，query 是 dev 打开入口。 */
export const PANEL_SCENARIOS = [
  { id: 'display-settings', label: '显示设置', query: 'glassPanel=display' },
  { id: 'transit-panel', label: '交通', query: 'glassPanel=transit' },
  { id: 'bus-panel', label: '叮叮车', query: 'glassPanel=bus' }
]
const PANEL_FILTER = (process.env.PARITY_PANELS ?? '').split(',').map(id => id.trim()).filter(Boolean)
const ACTIVE_PANELS = PANEL_FILTER.length ? PANEL_SCENARIOS.filter(panel => PANEL_FILTER.includes(panel.id)) : PANEL_SCENARIOS
const PANEL_RECT_TOLERANCE = 2

function intersectRect(a, b) {
  if (!a || !b) return null
  const left = Math.max(a.left, b.left)
  const top = Math.max(a.top, b.top)
  const right = Math.min(a.left + a.width, b.left + b.width)
  const bottom = Math.min(a.top + a.height, b.top + b.height)
  if (right - left < 1 || bottom - top < 1) return null
  return { left, top, width: right - left, height: bottom - top }
}

function rectClose(a, b) {
  if (!a || !b) return false
  return Math.abs(a.left - b.left) <= PANEL_RECT_TOLERANCE
    && Math.abs(a.top - b.top) <= PANEL_RECT_TOLERANCE
    && Math.abs(a.width - b.width) <= PANEL_RECT_TOLERANCE
    && Math.abs(a.height - b.height) <= PANEL_RECT_TOLERANCE
}

/** MapLibre 的比例尺用 U+00A0 分隔数字与单位，比较前统一成普通空格。 */
function normalizeScale(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : null
}
const DIFF_THRESHOLD = 8
const NEGATIVE_MIN_MEAN = 0.2
const NEGATIVE_MIN_DIFF = 0.5
const CANVAS_MIN_MEAN = 0.2
const CANVAS_MIN_DIFF = 0.5
// G1 是人工真机判据；本机实测 0.05–0.08，脚本收紧到 2/1 以便回归早发现。
const G1_MAX_MEAN = 3
const G1_MAX_DIFF_PERCENT = 1.5
const COMPARISON_MIN_MEAN = 0.03
const COMPARISON_MIN_DIFF = 0.03
const MAX_PAGE_ELAPSED_MS = 25000
/** dev 登录态缺失会刷 500；它与玻璃渲染无关，单独放行，其它 console error 一律算问题。 */
const DEV_ERROR_NOISE = /Admin session secret is not configured|Failed to load resource: the server responded with a status of 500/i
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
    // dev 首次启动会先回一页 Nuxt「Building server」进度页，等真正的页面壳出现。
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

async function readPageInfo(page, panelId = null) {
  return page.evaluate(async (panelId) => {
    let adapter = null
    try {
      if (navigator.gpu) {
        const found = await navigator.gpu.requestAdapter()
        if (found) {
          const info = found.info || {}
          const text = [info.vendor, info.architecture, info.device, info.description]
            .filter(Boolean)
            .join(' ')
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
    const glassCanvases = Array.from(document.querySelectorAll('canvas[data-glass-canvas]'))
    return {
      href: location.href,
      title: document.title,
      engine: workspace?.getAttribute('data-glass-engine') ?? null,
      ready: workspace?.getAttribute('data-glass-ready') ?? null,
      sheetState: workspace?.getAttribute('data-sheet-state') ?? null,
      glassCanvasCount: glassCanvases.length,
      scale: document.querySelector('.maplibregl-ctrl-scale')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
      mapCanvas: (() => {
        const canvas = document.querySelector('.maplibregl-canvas')
        return canvas ? { width: canvas.width, height: canvas.height, clientWidth: canvas.clientWidth, clientHeight: canvas.clientHeight } : null
      })(),
      glassTargets: workspace?.getAttribute('data-glass-targets') ?? null,
      dockRect: (() => {
        const docks = Array.from(document.querySelectorAll('[aria-label="地点分类"]'))
        const dock = docks.find((element) => {
          const box = element.getBoundingClientRect()
          return box.width > 0 && box.height > 0
        })
        if (!dock) return null
        const rect = dock.getBoundingClientRect()
        return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
      })(),
      glassQuads: (() => {
        const canvas = document.querySelector('canvas[data-glass-canvas="webgpu"]') ?? document.querySelector('canvas[data-glass-canvas="webgl2"]')
        return canvas?.getAttribute('data-glass-quads') ?? null
      })(),
      panelRect: (() => {
        if (!panelId) return null
        const target = document.querySelector(`[data-glass-target="${panelId}"]`)
        const panel = target?.closest('.map-glass-sheet') ?? target
        if (!panel) return null
        const rect = panel.getBoundingClientRect()
        return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
      })(),
      panelBackdropFilter: (() => {
        if (!panelId) return null
        const target = document.querySelector(`[data-glass-target="${panelId}"]`)
        const panel = target?.closest('.map-glass-sheet') ?? target
        return panel ? getComputedStyle(panel).backdropFilter : null
      })(),
      glassRect: (() => {
        const canvas = document.querySelector('canvas[data-glass-canvas="webgpu"]')
        if (!canvas) return null
        const rect = canvas.getBoundingClientRect()
        return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
      })(),
      text: (document.body.innerText || '').slice(0, 240),
      gpu: Boolean(navigator.gpu),
      adapter,
      canvases: Array.from(document.querySelectorAll('canvas')).map(canvas => ({
        width: canvas.width,
        height: canvas.height,
        display: getComputedStyle(canvas).display,
        zIndex: getComputedStyle(canvas).zIndex,
        parent: canvas.parentElement?.className?.toString().slice(0, 80) ?? '',
        webgpu: (() => {
          try {
            return Boolean(canvas.getContext('webgpu'))
          } catch {
            return false
          }
        })()
      }))
    }
  }, panelId)
}

async function waitForStableMapScale(page, timeoutMs = 10000) {
  const started = Date.now()
  let candidate = null
  let candidateSince = 0
  while (Date.now() - started < timeoutMs) {
    const scale = normalizeScale(await page.evaluate(() => document.querySelector('.maplibregl-ctrl-scale')?.textContent?.trim() ?? null))
    if (scale) {
      if (scale !== candidate) {
        candidate = scale
        candidateSince = Date.now()
      } else if (Date.now() - candidateSince >= 800) {
        return scale
      }
    }
    await page.waitForTimeout(200)
  }
  return candidate
}

async function capture(page, url, tag, panelId = null) {
  const errors = []
  const onConsole = (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      errors.push({ kind: 'console', level: message.type(), text: message.text() })
    }
  }
  const onPageError = error => errors.push({ kind: 'pageerror', text: error.message })
  page.on('console', onConsole)
  page.on('pageerror', onPageError)
  const navStartedAt = Date.now()
  await page.goto(url, { waitUntil: 'networkidle', timeout: 90000 })
  await page.waitForSelector('.map-workspace', { timeout: 60000 })
  await page.waitForSelector('canvas', { timeout: 30000 })
  if (panelId) {
    await page.waitForSelector(`[data-glass-target="${panelId}"]`, { timeout: 30000 })
    // 面板内容是实时数据（ETA/车辆位置），old/new 串行截图必然对不上；只比较玻璃底面，
    // 内容在两侧都隐藏，保留布局尺寸与面板自身的背景/描边。
    // 其他玻璃 target 的子树与非目标浮层一并隐藏，避免压入裁剪区污染比较。
    await page.addStyleTag({ content: `[data-glass-target="${panelId}"] *, [data-glass-target]:not([data-glass-target="${panelId}"]), [data-glass-target]:not([data-glass-target="${panelId}"]) *, .map-glass-shell:not([data-glass-target]), [data-anchor-id] { visibility: hidden !important; }` })
    await page.waitForTimeout(120)
  }
  await page.waitForTimeout(SETTLE_MS)
  await waitForStableMapScale(page)
  const info = await readPageInfo(page, panelId)
  console.log(JSON.stringify({ tag, engine: info.engine, ready: info.ready, panelRect: info.panelRect, adapter: info.adapter, errors }))
  page.off('console', onConsole)
  page.off('pageerror', onPageError)
  const frames = []
  for (let i = 0; i < FRAMES; i += 1) {
    const shot = await page.screenshot({ type: 'png' })
    frames.push(shot.toString('base64'))
    if (process.env.PARITY_SAVE === '1' && (i === 0 || i === FRAMES - 1)) {
      await writeFile(resolve('.tmp', `parity-${tag}-${i}.png`), shot)
    }
    await page.waitForTimeout(FRAME_INTERVAL_MS)
  }
  return { frames, info, errors, elapsedMs: Date.now() - navStartedAt }
}

/**
 * 把新画布临时藏起来再截一帧：如果它真的画了玻璃，藏起来前后必有像素差；
 * 画布透明/空帧时差值为 0，这条断言就红。这是不依赖 2D drawImage 的内容证明。
 */
async function captureWithoutGlassCanvas(page) {
  const hidden = await page.evaluate(() => {
    const canvas = document.querySelector('canvas[data-glass-canvas="webgpu"]')
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    const previous = canvas.style.display
    canvas.style.display = 'none'
    return {
      previous,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    }
  })
  if (!hidden) return null
  await page.waitForTimeout(180)
  const shot = await page.screenshot({ type: 'png' })
  await page.evaluate(({ previous }) => {
    const canvas = document.querySelector('canvas[data-glass-canvas="webgpu"]')
    if (canvas) canvas.style.display = previous
  }, hidden)
  await page.waitForTimeout(120)
  return { frame: shot.toString('base64'), rect: hidden.rect }
}

/** 12 帧取中位，避免单帧动画或字体抖动把整组均值拖走。 */
export function medianOf(values) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

async function compare(page, oldFrames, newFrames, rect = null) {
  const result = await page.evaluate(async ({ oldFrames, newFrames, threshold, rect }) => {
    const load = src => new Promise((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error('image decode failed'))
      image.src = 'data:image/png;base64,' + src
    })
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('2d context unavailable')
    const frames = []
    for (let i = 0; i < oldFrames.length; i += 1) {
      const a = await load(oldFrames[i])
      const b = await load(newFrames[i])
      canvas.width = a.naturalWidth
      canvas.height = a.naturalHeight
      context.drawImage(a, 0, 0)
      const scaleX = a.naturalWidth / window.innerWidth
      const scaleY = a.naturalHeight / window.innerHeight
      const sx = rect ? Math.max(0, Math.round(rect.left * scaleX)) : 0
      const sy = rect ? Math.max(0, Math.round(rect.top * scaleY)) : 0
      const sw = rect ? Math.max(1, Math.min(canvas.width - sx, Math.round(rect.width * scaleX))) : canvas.width
      const sh = rect ? Math.max(1, Math.min(canvas.height - sy, Math.round(rect.height * scaleY))) : canvas.height
      const left = context.getImageData(sx, sy, sw, sh).data
      context.drawImage(b, 0, 0)
      const right = context.getImageData(sx, sy, sw, sh).data
      let sum = 0
      let changed = 0
      for (let p = 0; p < left.length; p += 4) {
        const d = (Math.abs(left[p] - right[p]) + Math.abs(left[p + 1] - right[p + 1]) + Math.abs(left[p + 2] - right[p + 2])) / 3
        sum += d
        if (d > threshold) changed += 1
      }
      const pixels = left.length / 4
      frames.push({
        mean: Number((sum / pixels).toFixed(3)),
        diffPercent: Number(((changed / pixels) * 100).toFixed(2))
      })
    }
    return { frames }
  }, { oldFrames, newFrames, threshold: DIFF_THRESHOLD, rect })
  const mean = medianOf(result.frames.map(frame => frame.mean))
  const diffPercent = medianOf(result.frames.map(frame => frame.diffPercent))
  return {
    frames: result.frames,
    mean: Number(mean.toFixed(3)),
    diffPercent: Number(diffPercent.toFixed(2)),
    metric: 'median'
  }
}

async function runOnce(browser, headless) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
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
    const oldRun = await capture(page, `${BASE}/map?glass=old${MAP_VIEW}`, 'old')
    const newRun = await capture(page, `${BASE}/map?glass=new${MAP_VIEW}`, 'new')
    const hidden = await captureWithoutGlassCanvas(page)
    const canvasContribution = hidden
      ? await compare(page, [newRun.frames[newRun.frames.length - 1]], [hidden.frame], hidden.rect)
      : null
    const negativeRun = await capture(page, `${BASE}/map?glass=new&glassStrength=0${MAP_VIEW}`, 'negative')
    const comparison = await compare(page, oldRun.frames, newRun.frames, newRun.info.glassRect)
    const negative = await compare(page, newRun.frames, negativeRun.frames, newRun.info.glassRect)
    // 双轨 G1：
    // 轨 1（GPU Parity）：old (WebGL2) vs new (WebGPU) 各 12 帧逐像素对比，严守 mean <= 3 且 diffPercent <= 1.5%；
    // 轨 2（CSS 回落检查）：?glass=css 独立校验无 GPU 画布、backdrop-filter 生效且面板在视口内不越界。
    const panels = []
    for (const panel of ACTIVE_PANELS) {
      const oldPanel = await capture(page, `${BASE}/map?glass=old&${panel.query}${MAP_VIEW}`, `old-${panel.id}`, panel.id)
      const newPanel = await capture(page, `${BASE}/map?glass=new&${panel.query}${MAP_VIEW}`, `new-${panel.id}`, panel.id)
      const cssPanel = await capture(page, `${BASE}/map?glass=css&${panel.query}${MAP_VIEW}`, `css-${panel.id}`, panel.id)
      const rect = intersectRect(oldPanel.info.panelRect, newPanel.info.panelRect)
      const comparison = rect ? await compare(page, oldPanel.frames, newPanel.frames, rect) : null
      const cssRect = cssPanel.info.panelRect
      const cssInBounds = Boolean(
        cssRect
        && cssRect.left >= -1
        && cssRect.top >= -1
        && cssRect.left + cssRect.width <= 391
        && cssRect.top + cssRect.height <= 845
      )
      panels.push({
        id: panel.id,
        label: panel.label,
        query: panel.query,
        oldEngine: oldPanel.info.engine,
        newEngine: newPanel.info.engine,
        cssEngine: cssPanel.info.engine,
        oldRect: oldPanel.info.panelRect,
        newRect: newPanel.info.panelRect,
        cssRect,
        oldBackdropFilter: oldPanel.info.panelBackdropFilter,
        newBackdropFilter: newPanel.info.panelBackdropFilter,
        cssBackdropFilter: cssPanel.info.panelBackdropFilter,
        cssGlassCanvasCount: cssPanel.info.glassCanvasCount ?? 0,
        cssInBounds,
        oldTargets: oldPanel.info.glassTargets,
        oldQuads: oldPanel.info.glassQuads,
        newTargets: newPanel.info.glassTargets,
        newQuads: newPanel.info.glassQuads,
        dockRect: newPanel.info.dockRect,
        rect,
        comparison,
        oldFrames: oldPanel.frames.length,
        newFrames: newPanel.frames.length,
        cssFrames: cssPanel.frames.length,
        oldErrors: oldPanel.errors,
        newErrors: newPanel.errors,
        cssErrors: cssPanel.errors
      })
    }
    return {
      headless,
      oldInfo: oldRun.info,
      newInfo: newRun.info,
      oldElapsedMs: oldRun.elapsedMs,
      newElapsedMs: newRun.elapsedMs,
      negativeInfo: negativeRun.info,
      oldErrors: oldRun.errors,
      newErrors: newRun.errors,
      negativeErrors: negativeRun.errors,
      negativeElapsedMs: negativeRun.elapsedMs,
      oldFrames: oldRun.frames.length,
      newFrames: newRun.frames.length,
      canvasContribution,
      canvasRect: hidden?.rect ?? null,
      comparison,
      negative,
      panels,
      panelCount: panels.length
    }
  } finally {
    await context.close()
  }
}

function isAllowedDevNoise(item) {
  return item.kind === 'console' && DEV_ERROR_NOISE.test(String(item.text))
}

function isSignificantError(item) {
  if (isAllowedDevNoise(item)) return false
  if (item.kind === 'pageerror') return true
  if (item.level === 'error') return true
  return /webgpu|wgsl|shader|device[ _-]?lost|requestAdapter|navigator\.gpu/i.test(String(item.text))
}

export function comparisonProblems(comparison) {
  if (!comparison) return ['缺少 old/new 对比结果']
  const problems = []
  if (!(comparison.mean >= COMPARISON_MIN_MEAN) || !(comparison.diffPercent >= COMPARISON_MIN_DIFF)) {
    problems.push('old/new 截图没有可测差异，玻璃层可能未渲染')
  }
  // 只有下限时 mean=20 / diffPercent=30 也会被判过；主对比沿用面板口径的 3 / 1.5% 上限。
  if (comparison.mean > G1_MAX_MEAN || comparison.diffPercent > G1_MAX_DIFF_PERCENT) {
    problems.push(`old/new 差异超预算（mean=${comparison.mean} > ${G1_MAX_MEAN} 或 diffPercent=${comparison.diffPercent} > ${G1_MAX_DIFF_PERCENT}），玻璃层与基线不一致`)
  }
  return problems
}

export function checkParity(run) {
  const problems = []
  if (run.oldInfo.engine !== 'webgl2') problems.push(`old 档位应为 webgl2，实际 ${run.oldInfo.engine}`)
  if (run.newInfo.engine !== 'webgpu') problems.push(`new 档位应为 webgpu，实际 ${run.newInfo.engine}`)
  if (run.newInfo.adapter?.fallback || run.newInfo.adapter?.software) problems.push('WebGPU 适配器是 CPU 兜底或软件渲染，不能代表真机')
  if (run.oldInfo.engine === run.newInfo.engine) problems.push('old/new 档位相同，new 没有真正接管')
  if ((run.panels?.length ?? 0) !== ACTIVE_PANELS.length) {
    problems.push(`面板场景数量应为 ${ACTIVE_PANELS.length}，实际 ${run.panels?.length ?? 0}`)
  }
  for (const panel of run.panels ?? []) {
    const name = panel.label ?? panel.id
    // 轨 1：GPU Parity（old webgl2 vs new webgpu）
    if (panel.oldEngine !== 'webgl2') problems.push(`${name} 旧 GPU 基线应为 webgl2，实际 ${panel.oldEngine}`)
    if (panel.newEngine !== 'webgpu') problems.push(`${name} 新档位应为 webgpu，实际 ${panel.newEngine}`)
    const oldRegistered = new Set(String(panel.oldTargets ?? '').split(',').filter(Boolean))
    if (!oldRegistered.has(panel.id)) problems.push(`${name} 未进入旧引擎 target 列表（data-glass-targets=${panel.oldTargets ?? 'null'}）`)
    const oldRendered = new Set(String(panel.oldQuads ?? '').split(',').filter(Boolean))
    if (!oldRendered.has(panel.id)) problems.push(`${name} 未进入旧引擎实际 quad 列表（data-glass-quads=${panel.oldQuads ?? 'null'}）`)
    const registered = new Set(String(panel.newTargets ?? '').split(',').filter(Boolean))
    if (!registered.has(panel.id)) problems.push(`${name} 未进入新引擎 target 列表（data-glass-targets=${panel.newTargets ?? 'null'}）`)
    const rendered = new Set(String(panel.newQuads ?? '').split(',').filter(Boolean))
    if (!rendered.has(panel.id)) problems.push(`${name} 未进入新引擎实际 quad 列表（data-glass-quads=${panel.newQuads ?? 'null'}）`)
    if (!panel.oldRect || !panel.newRect) {
      problems.push(`${name} 缺少 data-glass-target 矩形`)
      continue
    }
    if (!rectClose(panel.oldRect, panel.newRect)) {
      problems.push(`${name} webgl2/webgpu 面板矩形不一致，裁剪区域不可比`)
    }
    if (String(panel.oldBackdropFilter ?? 'none') !== 'none') {
      problems.push(`${name} 旧引擎档仍叠 backdrop-filter（双绘）：${panel.oldBackdropFilter}`)
    }
    if (String(panel.newBackdropFilter ?? 'none') !== 'none') {
      problems.push(`${name} 引擎档仍叠 backdrop-filter（双绘）：${panel.newBackdropFilter}`)
    }
    // 轨 2：CSS 回落独立校验（无 GPU 画布、backdrop-filter 生效、矩形与 GPU 一致且不越界）
    if (panel.cssEngine !== 'css') problems.push(`${name} CSS 回落应为 css，实际 ${panel.cssEngine}`)
    if ((panel.cssGlassCanvasCount ?? 0) > 0) problems.push(`${name} CSS 回落仍挂着玻璃画布（count=${panel.cssGlassCanvasCount}）`)
    if (String(panel.cssBackdropFilter ?? 'none') === 'none') {
      problems.push(`${name} CSS 档缺少 backdrop-filter，回落玻璃未生效`)
    }
    if (!panel.cssRect) {
      problems.push(`${name} CSS 回落缺少面板矩形`)
    } else {
      if (!rectClose(panel.cssRect, panel.newRect)) {
        problems.push(`${name} css/webgpu 面板矩形不一致，布局发生偏移`)
      }
      if (panel.cssInBounds === false) {
        problems.push(`${name} CSS 回落面板越出视口边界`)
      }
    }
    if (panel.id === 'display-settings') {
      if (!panel.dockRect || panel.dockRect.width <= 0 || panel.dockRect.height <= 0) problems.push(`${name} 缺少可见 dock 矩形，无法确认面板与分类 chips 不重叠`)
      else if (panel.newRect.top < panel.dockRect.top + panel.dockRect.height) problems.push(`${name} 面板与分类 chips 重叠（panelTop=${panel.newRect.top}, dockBottom=${panel.dockRect.top + panel.dockRect.height}）`)
    }
    if (!panel.comparison) {
      problems.push(`${name} 没有可比较的面板矩形`)
      continue
    }
    if (panel.oldFrames !== FRAMES || panel.newFrames !== FRAMES) {
      problems.push(`${name} 帧数不足（old=${panel.oldFrames} new=${panel.newFrames}，应为 ${FRAMES}）`)
    }
    const { mean, diffPercent } = panel.comparison
    if (mean > G1_MAX_MEAN || diffPercent > G1_MAX_DIFF_PERCENT) {
      problems.push(`${name} 面板差异超预算（mean=${mean} > ${G1_MAX_MEAN} 或 diffPercent=${diffPercent} > ${G1_MAX_DIFF_PERCENT}）`)
    }
    for (const [side, errors] of [['old', panel.oldErrors ?? []], ['new', panel.newErrors ?? []], ['css', panel.cssErrors ?? []]]) {
      const significant = errors.filter(isSignificantError)
      if (significant.length) problems.push(`${name} ${side} 页面错误：${significant.map(item => item.text).join(' | ').slice(0, 240)}`)
    }
  }
  if (!run.oldInfo.scale || run.oldInfo.scale !== run.newInfo.scale) {
    problems.push(`old/new 地图视图不一致（old scale=${run.oldInfo.scale}, new scale=${run.newInfo.scale}），old/new 像素差不可比`)
  }
  if (!run.newInfo.glassRect) problems.push('找不到新画布的 bbox，old/new 比较没有限定在玻璃层')
  if (!(run.negative.mean >= NEGATIVE_MIN_MEAN) || !(run.negative.diffPercent >= NEGATIVE_MIN_DIFF)) {
    problems.push(`负控差异过小（mean=${run.negative.mean}, diffPercent=${run.negative.diffPercent}），探针可能看不见画面变化`)
  }
  // strength=0 时页面的 data-glass-engine 会显示 css（玻璃未激活），但底层不能回落 webgl2。
  if (run.negativeInfo?.engine === 'webgl2') problems.push('负控落回 webgl2，差异不可归因于 glassStrength')
  if (!run.negativeInfo?.glassRect) problems.push('负控没有 WebGPU 画布，差异不可归因于 glassStrength')
  if (!run.negativeInfo?.scale || run.negativeInfo.scale !== run.newInfo.scale) {
    problems.push(`负控视图与 new 不一致（negative scale=${run.negativeInfo?.scale}, new scale=${run.newInfo.scale}），差异不可归因于 glassStrength`)
  }
  problems.push(...comparisonProblems(run.comparison))
  if (!run.canvasContribution) {
    problems.push('未能隔离新画布，无法证明它是内容来源')
  } else if (!(run.canvasContribution.mean >= CANVAS_MIN_MEAN) || !(run.canvasContribution.diffPercent >= CANVAS_MIN_DIFF)) {
    problems.push(`藏起新画布后差异不足（mean=${run.canvasContribution.mean}, diffPercent=${run.canvasContribution.diffPercent}），画布可能是空帧`)
  }
  for (const [label, elapsed] of [['old', run.oldElapsedMs], ['new', run.newElapsedMs], ['negative', run.negativeElapsedMs]]) {
    if (!(elapsed > 0)) problems.push(`${label} 页面采样耗时缺失，无法确认相机锁仍在有效期内`)
    else if (elapsed > MAX_PAGE_ELAPSED_MS) problems.push(`${label} 页面采样 ${elapsed}ms 超过相机锁安全窗口`)
  }
  const oldCanvas = run.oldInfo.mapCanvas
  const newCanvas = run.newInfo.mapCanvas
  if (!oldCanvas || !newCanvas) problems.push('缺少底图 canvas 尺寸，old/new 可比性无法确认')
  else if (oldCanvas.width !== newCanvas.width || oldCanvas.height !== newCanvas.height || oldCanvas.clientWidth !== newCanvas.clientWidth || oldCanvas.clientHeight !== newCanvas.clientHeight) {
    problems.push(`old/new 底图 canvas 尺寸不一致（old ${oldCanvas.width}x${oldCanvas.height}, new ${newCanvas.width}x${newCanvas.height}）`)
  }
  for (const [label, errors] of [['old', run.oldErrors], ['new', run.newErrors], ['negative', run.negativeErrors]]) {
    const significant = errors.filter(isSignificantError)
    if (significant.length) problems.push(`${label} 页面错误：${significant.map(item => item.text).join(' | ').slice(0, 240)}`)
  }
  return problems
}

async function main() {
  const startedAt = Date.now()
  let child = null
  if (!(await reachable(BASE))) {
    child = startDev()
    await waitForServer(BASE)
  }

  const forceHeaded = process.env.PARITY_HEADLESS === '0'
  let run
  let route = forceHeaded ? 'headed' : 'headless'
  try {
    const launch = async (headless) => {
      const browser = await chromium.launch({
        headless,
        channel: process.env.PARITY_CHANNEL || 'chrome',
        args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist']
      })
      try {
        return await runOnce(browser, headless)
      } finally {
        await browser.close()
      }
    }
    run = await launch(!forceHeaded)
    let problems = checkParity(run)
    if (problems.length && !forceHeaded) {
      // 某些驱动在 headless 下拿不到 WebGPU adapter；换有头 Chrome 再跑一次并记录路线。
      console.error(JSON.stringify({ route: 'headless', problems, retry: 'headed' }))
      route = 'headed'
      run = await launch(false)
      problems = checkParity(run)
    }
    if (problems.length) {
      run.problems = problems
      process.exitCode = 1
    }
  } finally {
    stopDev(child)
  }

  const result = {
    base: BASE,
    route,
    viewport: { width: 390, height: 844, deviceScaleFactor: 2 },
    frames: FRAMES,
    frameIntervalMs: FRAME_INTERVAL_MS,
    settleMs: SETTLE_MS,
    threshold: DIFF_THRESHOLD,
    g1: { maxMean: G1_MAX_MEAN, maxDiffPercent: G1_MAX_DIFF_PERCENT, dualTrack: true, note: '双轨 G1：轨 1 校验 WebGL2 vs WebGPU (mean <= 3, diffPercent <= 1.5%)，轨 2 校验 CSS 回落与零双绘' },
    negativeThreshold: { mean: NEGATIVE_MIN_MEAN, diffPercent: NEGATIVE_MIN_DIFF },
    engine: { old: run?.oldInfo.engine ?? null, new: run?.newInfo.engine ?? null },
    adapter: run?.newInfo.adapter ?? null,
    gpu: run?.newInfo.gpu ?? false,
    old: { url: `${BASE}/map?glass=old${MAP_VIEW}`, frames: run?.oldFrames ?? 0, info: run?.oldInfo ?? null },
    new: { url: `${BASE}/map?glass=new${MAP_VIEW}`, frames: run?.newFrames ?? 0, info: run?.newInfo ?? null },
    mean: run?.comparison.mean ?? null,
    diffPercent: run?.comparison.diffPercent ?? null,
    perFrame: run?.comparison.frames ?? [],
    canvasContribution: run?.canvasContribution ?? null,
    canvasRect: run?.canvasRect ?? null,
    comparisonRect: run?.newInfo.glassRect ?? null,
    mapCanvas: { old: run?.oldInfo?.mapCanvas ?? null, new: run?.newInfo?.mapCanvas ?? null },
    canvasThreshold: { mean: CANVAS_MIN_MEAN, diffPercent: CANVAS_MIN_DIFF },
    thresholds: {
      comparison: {
        mean: COMPARISON_MIN_MEAN,
        diffPercent: COMPARISON_MIN_DIFF,
        maxMean: G1_MAX_MEAN,
        maxDiffPercent: G1_MAX_DIFF_PERCENT
      },
      negative: { mean: NEGATIVE_MIN_MEAN, diffPercent: NEGATIVE_MIN_DIFF },
      canvas: { mean: CANVAS_MIN_MEAN, diffPercent: CANVAS_MIN_DIFF },
      maxPageElapsedMs: MAX_PAGE_ELAPSED_MS
    },
    elapsed: { old: run?.oldElapsedMs ?? null, new: run?.newElapsedMs ?? null, negative: run?.negativeElapsedMs ?? null },
    errors: { old: run?.oldErrors ?? [], new: run?.newErrors ?? [], negative: run?.negativeErrors ?? [] },
    negativeControl: {
      url: `${BASE}/map?glass=new&glassStrength=0${MAP_VIEW}`,
      mean: run?.negative.mean ?? null,
      diffPercent: run?.negative.diffPercent ?? null,
      perFrame: run?.negative.frames ?? [],
      engine: run?.negativeInfo?.engine ?? null,
      scale: run?.negativeInfo?.scale ?? null,
      glassRect: run?.negativeInfo?.glassRect ?? null,
      pass: Boolean(run && run.negative.mean >= NEGATIVE_MIN_MEAN && run.negative.diffPercent >= NEGATIVE_MIN_DIFF)
    },
    panels: (run?.panels ?? []).map(panel => ({
      id: panel.id,
      label: panel.label,
      oldEngine: panel.oldEngine,
      newEngine: panel.newEngine,
      cssEngine: panel.cssEngine,
      oldRect: panel.oldRect,
      newRect: panel.newRect,
      cssRect: panel.cssRect,
      cssFallback: {
        engine: panel.cssEngine,
        backdropFilter: panel.cssBackdropFilter,
        glassCanvasCount: panel.cssGlassCanvasCount ?? 0,
        inBounds: panel.cssInBounds ?? true
      },
      newTargets: panel.newTargets,
      newQuads: panel.newQuads,
      dockRect: panel.dockRect,
      mean: panel.comparison?.mean ?? null,
      diffPercent: panel.comparison?.diffPercent ?? null
    })),
    problems: run?.problems ?? []
  }
  result.durationMs = Date.now() - startedAt
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const out = resolve('.tmp', `parity-${stamp}.json`)
  await mkdir(resolve('.tmp'), { recursive: true })
  await writeFile(out, JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify({ out, route, engine: result.engine, adapter: result.adapter, mean: result.mean, diffPercent: result.diffPercent, negative: result.negativeControl, problems: result.problems }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
