#!/usr/bin/env node
/**
 * 玻璃折射 old/new 像素 parity 探针。
 *
 * 起一个本地 dev（或用 PARITY_BASE 复用已有实例），用 Playwright 以
 * 390×844 / dpr 2 打开 ?glass=old 与 ?glass=new，各截 12 帧，
 * 在页面里把两批 PNG 画进 canvas 做逐像素比较，输出 mean 与 diffPercent。
 *
 * 用法：
 *   node scripts/probe-glass-parity.mjs
 *   PARITY_BASE=http://127.0.0.1:3000 node scripts/probe-glass-parity.mjs
 *
 * 结果写入 .tmp/parity-<timestamp>.json。本机数值只记账，真机签字在 G1。
 */
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'

const PORT = Number(process.env.PARITY_PORT || 3100)
const BASE = process.env.PARITY_BASE || `http://127.0.0.1:${PORT}`
const FRAMES = 12
const FRAME_INTERVAL_MS = 120
const SETTLE_MS = 2600
const DIFF_THRESHOLD = 8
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

async function capture(page, url, tag) {
  const errors = []
  const onConsole = (message) => { if (message.type() === 'error' || message.type() === 'warning') errors.push(message.type() + ': ' + message.text()) }
  const onPageError = (error) => errors.push(error.message)
  page.on('console', onConsole)
  page.on('pageerror', onPageError)
  await page.goto(url, { waitUntil: 'networkidle', timeout: 90000 })
  await page.waitForSelector('.map-workspace', { timeout: 60000 })
  await page.waitForSelector('canvas', { timeout: 30000 })
  await page.waitForTimeout(SETTLE_MS)
  const info = await page.evaluate(() => ({
    href: location.href,
    title: document.title,
    ready: document.querySelector('.map-workspace')?.getAttribute('data-glass-ready') ?? null,
    text: (document.body.innerText || '').slice(0, 240),
    gpu: Boolean(navigator.gpu),
    canvases: Array.from(document.querySelectorAll('canvas')).map((canvas) => ({
      width: canvas.width,
      height: canvas.height,
      display: getComputedStyle(canvas).display,
      parent: canvas.parentElement?.className?.toString().slice(0, 80) ?? '',
      webgpu: (() => { try { return Boolean(canvas.getContext('webgpu')) } catch { return false } })()
    }))
  }))
  console.log(JSON.stringify({ tag, info, errors: errors.slice(0, 8) }))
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
  return frames
}

async function compare(page, oldFrames, newFrames) {
  return page.evaluate(async ({ oldFrames, newFrames, threshold }) => {
    const load = (src) => new Promise((resolve, reject) => {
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
      const left = context.getImageData(0, 0, canvas.width, canvas.height).data
      context.drawImage(b, 0, 0)
      const right = context.getImageData(0, 0, canvas.width, canvas.height).data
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
    const mean = frames.reduce((acc, frame) => acc + frame.mean, 0) / frames.length
    const diffPercent = frames.reduce((acc, frame) => acc + frame.diffPercent, 0) / frames.length
    return {
      frames,
      mean: Number(mean.toFixed(3)),
      diffPercent: Number(diffPercent.toFixed(2))
    }
  }, { oldFrames, newFrames, threshold: DIFF_THRESHOLD })
}

async function main() {
  const startedAt = Date.now()
  let child = null
  if (!(await reachable(BASE))) {
    child = startDev()
    await waitForServer(BASE)
  }

  // Playwright 自带的 headless shell 没有 WebGPU 适配器；用本机 Chrome 的新无头模式。
  const browser = await chromium.launch({ headless: true, channel: process.env.PARITY_CHANNEL || 'chrome' })
  const result = {
    base: BASE,
    viewport: { width: 390, height: 844, deviceScaleFactor: 2 },
    frames: FRAMES,
    frameIntervalMs: FRAME_INTERVAL_MS,
    settleMs: SETTLE_MS,
    threshold: DIFF_THRESHOLD
  }
  try {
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
    const page = await context.newPage()
    const oldFrames = await capture(page, `${BASE}/map?glass=old`, 'old')
    const newFrames = await capture(page, `${BASE}/map?glass=new`, 'new')
    const comparison = await compare(page, oldFrames, newFrames)
    result.old = { url: `${BASE}/map?glass=old`, frames: oldFrames.length }
    result.new = { url: `${BASE}/map?glass=new`, frames: newFrames.length }
    result.mean = comparison.mean
    result.diffPercent = comparison.diffPercent
    result.perFrame = comparison.frames
    // 两路都画空时 mean 也会是 0；显式失败，避免低 mean 被当成 parity 通过。
    if (!(comparison.mean > 0.01) || !(comparison.diffPercent > 0)) {
      result.error = 'old/new 截图没有可测差异，玻璃层可能未渲染'
      process.exitCode = 1
    }
    await context.close()
  } finally {
    await browser.close()
    stopDev(child)
  }
  result.durationMs = Date.now() - startedAt
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const out = resolve('.tmp', `parity-${stamp}.json`)
  await mkdir(resolve('.tmp'), { recursive: true })
  await writeFile(out, JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify({ out, mean: result.mean, diffPercent: result.diffPercent, frames: result.frames }))
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
