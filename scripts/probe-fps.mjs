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
const SETTLE_MS = 2600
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
    await new Promise((resolve) => setTimeout(resolve, 1500))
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
      gpu: Boolean(navigator.gpu),
      adapter
    }
  })
}

function safeMeasure(page) {
  return measure(page).catch((error) => ({ frames: 0, elapsed: 0, fps: 0, error: String(error) }))
}

async function measure(page, durationMs = MEASURE_MS) {
  return page.evaluate(({ durationMs }) => new Promise((resolve) => {
    let frames = 0
    let last = 0
    let gapTotal = 0
    let maxGap = 0
    let longFrames = 0
    const started = performance.now()
    const step = (now) => {
      frames += 1
      if (last > 0) {
        const gap = now - last
        gapTotal += gap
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
      resolve({
        frames,
        elapsed: Math.round(elapsed),
        fps: Math.round((frames * 1000 / elapsed) * 10) / 10,
        frameCost: {
          avgGapMs: Math.round((gapTotal / gaps) * 100) / 100,
          maxGapMs: Math.round(maxGap * 100) / 100,
          longFrames,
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
      .filter((item) => item.clientWidth > 0 && item.clientHeight > 0 && !item.closest('[data-glass-canvas]'))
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
      .filter((item) => item.clientWidth > 0 && item.clientHeight > 0 && !item.closest('[data-glass-canvas]'))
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
    if (!workspace) return { hash: null, transform: null, rect: null }
    const canvases = Array.from(workspace.querySelectorAll('canvas'))
      .filter((item) => item.clientWidth > 0 && item.clientHeight > 0 && !item.closest('[data-glass-canvas]'))
      .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)
    const canvas = canvases[0]
    if (!canvas) return { hash: null, transform: null, rect: null }
    let hash = null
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
      }
    } catch {
      hash = null
    }
    const rect = canvas.getBoundingClientRect()
    const scene = workspace.querySelector('.yeu-wechat-offline-map-scene')
    return {
      hash,
      transform: canvases.map((item) => item.style.transform || '').join('|'),
      scene: scene instanceof HTMLElement ? scene.style.transform : null,
      rect: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)].join(',')
    }
  })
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
  const moved = Boolean(before.hash !== null && after.hash !== null && before.hash !== after.hash)
    || before.transform !== after.transform
    || before.scene !== after.scene
    || before.rect !== after.rect
  return { mode, moved, before, after }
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

async function runScenarios(browser, headless) {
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
    page.on('crash', () => console.error(JSON.stringify({ stage: 'page-crash' })))
    const errors = []
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') {
        errors.push({ kind: 'console', level: message.type(), text: message.text() })
      }
    })
    page.on('pageerror', (error) => errors.push({ kind: 'pageerror', text: error.message }))
    await page.goto(`${BASE}/map?glass=new`, { waitUntil: 'networkidle', timeout: 90000 })
    await page.waitForSelector('.map-workspace', { timeout: 60000 })
    await page.waitForSelector('canvas', { timeout: 30000 })
    await page.waitForTimeout(SETTLE_MS)
    const info = await pageInfo(page)
    if (info.engine !== 'webgpu') {
      return { headless, info, scenarios: {}, errors, aborted: true }
    }

    stage('half')
    await ensureHalf(page)
    const halfStatic = await safeMeasure(page)
    const halfDragPromise = safeMeasure(page)
    const halfDragMode = await dragMap(page)
    const halfDrag = await halfDragPromise

    stage('expanded')
    await openExpanded(page)
    const expandedInfo = await pageInfo(page)
    const expandedStatic = await safeMeasure(page)
    const expandedDragPromise = safeMeasure(page)
    // 展开态面板几乎盖满视口；临时让面板不接指针，保持布局不变，让真实鼠标落到地图画布。
    await page.evaluate(() => {
      const sheet = document.querySelector('.map-glass-sheet')
      if (sheet) sheet.style.pointerEvents = 'none'
    })
    const expandedDragMode = await dragMap(page, 6)
    await page.evaluate(() => {
      const sheet = document.querySelector('.map-glass-sheet')
      if (sheet) sheet.style.pointerEvents = ''
    })
    const expandedDrag = await expandedDragPromise
    stage('done')

    return {
      headless,
      info,
      expandedInfo,
      scenarios: {
        'half-static': halfStatic,
        'half-drag': halfDrag,
        'expanded-static': expandedStatic,
        'expanded-drag': expandedDrag
      },
      dragModes: { half: halfDragMode.mode, expanded: expandedDragMode.mode },
      dragMovement: {
        half: { moved: halfDragMode.moved, before: halfDragMode.before, after: halfDragMode.after },
        expanded: { moved: expandedDragMode.moved, before: expandedDragMode.before, after: expandedDragMode.after }
      },
      errors,
      errorsIgnored: errors.filter((item) => !isSignificantError(item)).length
    }
  } finally {
    await context.close()
  }
}

const DEV_ERROR_NOISE = /Admin session secret is not configured|Failed to load resource: the server responded with a status of 500/i

function isAllowedDevNoise(item) {
  return item.kind === 'console' && DEV_ERROR_NOISE.test(String(item.text))
}

function isSignificantError(item) {
  if (isAllowedDevNoise(item)) return false
  if (item.kind === 'pageerror') return true
  if (item.level === 'error') return true
  return /webgpu|wgsl|shader|device[ _-]?lost|requestAdapter|navigator\.gpu/i.test(String(item.text))
}

export function collectFpsProblems(run) {
  const problems = []
  if (!run?.info) return ['缺少页面信息']
  if (run.info.engine !== 'webgpu') problems.push(`引擎应为 webgpu，实际 ${run.info.engine}`)
  if (run.dragModes?.half !== 'pointer') problems.push('半屏拖拽没有命中真实地图画布')
  if (!run.dragModes?.expanded) problems.push('展开态拖拽没有执行')
  if (!run.info.adapter || run.info.adapter.error) problems.push('拿不到 WebGPU adapter 信息')
  else if (run.info.adapter.software || run.info.adapter.fallback) problems.push('WebGPU 跑在软件适配器上，帧率不能代表真机')
  const significant = (run.errors ?? []).filter(isSignificantError)
  if (significant.length) problems.push(`页面错误：${significant.map((item) => item.text).join(' | ').slice(0, 240)}`)
  for (const name of ['half-static', 'half-drag', 'expanded-static', 'expanded-drag']) {
    const scenario = run.scenarios?.[name]
    if (!scenario) problems.push(`缺少场景 ${name}`)
    else if (!(scenario.frames > 0) || !(scenario.fps > 0)) problems.push(`场景 ${name} 没有采到帧`)
    else if (scenario.frameCost && scenario.frameCost.maxGapMs > 250) {
      problems.push(`场景 ${name} 出现 ${scenario.frameCost.maxGapMs}ms 长帧`)
    }
  }
  for (const key of ['half', 'expanded']) {
    const movement = run.dragMovement?.[key]
    if (!movement) problems.push(`缺少 ${key} 拖拽位移记录`)
    else if (!movement.moved) problems.push(`${key} 拖拽没有产生地图位移，画面负载未被验证`)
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
  let route = 'headless'
  let run = null
  try {
    const launch = async (headless) => {
      const browser = await chromium.launch({
        headless,
        channel: process.env.FPS_CHANNEL || 'chrome',
        args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist']
      })
      try {
        return await runScenarios(browser, headless)
      } finally {
        await browser.close()
      }
    }
    run = await launch(true)
    if (run.info.engine !== 'webgpu') {
      console.error(JSON.stringify({ route: 'headless', engine: run.info.engine, retry: 'headed' }))
      route = 'headed'
      run = await launch(false)
    }
  } finally {
    stopDev(child)
  }

  const problems = collectFpsProblems(run)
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
    dragModes: run.dragModes ?? null,
    dragMovement: run.dragMovement ?? null,
    errors: run.errors ?? [],
    errorsIgnored: run.errorsIgnored ?? null,
    purpose: 'regression-smoke',
    panelLimit: {
      note: 'headless 常被 240Hz 面板钳住，fps 绝对值只作无回归冒烟；判据看引擎、adapter、长帧与拖拽位移',
      maxObservedFps: Math.max(0, ...Object.values(run.scenarios ?? {}).map((item) => Number(item?.fps) || 0))
    },
    problems,
    durationMs: Date.now() - startedAt
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const out = resolve('.tmp', `fps-${stamp}.json`)
  await mkdir(resolve('.tmp'), { recursive: true })
  await writeFile(out, JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify({ out, route, engine: result.engine, adapter: result.adapter, scenarios: result.scenarios, problems }))
}

if (globalThis.process?.argv?.[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
