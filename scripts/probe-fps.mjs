#!/usr/bin/env node
/**
 * 真 Chrome 帧探针（webgpu.md §8.1 的 N0 版）。
 *
 * 用法：先用调试端口起 Chrome，再跑本脚本。
 *   chrome --remote-debugging-port=9222 --user-data-dir=.tmp/chrome-profile
 *   node scripts/probe-fps.mjs --url "http://localhost:3016/map?measure=dom&fixture=pins200&lat=31.2304&lng=121.4737&zoom=16&bearing=0" --label n0-base
 *
 * 产物：.tmp/n3/fps-<label>.json、.tmp/n3/shots/<label>.png（median-frames.py 拿三张做中位合成）。
 * 只读页面：不注入业务代码，数据全部来自 window.__mapProbe 与 DOM rect。
 */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const argv = process.argv.slice(2)
function arg(name, fallback) {
  const index = argv.indexOf('--' + name)
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback
}

const URL_TARGET = arg('url', 'http://localhost:3013/map?overlay=webgpu&measure=off&fixture=pins200&lat=31.2304&lng=121.4737&zoom=16&bearing=0')
const PORT = Number(arg('port', '9222'))
const LABEL = arg('label', 'n0')
const DURATION = Number(arg('duration', '3000'))
const DRAG = arg('drag', 'on') === 'on'
const BURST = arg('burst', 'none')
const PINS_SAMPLE = arg('pins', 'auto')
const OUT_DIR = resolve(arg('out', '.tmp/n3'))
const WIDTH = Number(arg('width', '390'))
const HEIGHT = Number(arg('height', '844'))
const DPR = Number(arg('dpr', '2'))
const LAUNCH = arg('launch', 'auto')

const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
]
let launchedChrome = null
let launchedProfile = null

async function portAlive() {
  try {
    await fetch('http://127.0.0.1:' + PORT + '/json/version')
    return true
  } catch {
    return false
  }
}

/** 端口不通时自己起一个 headless Chrome；退出时由 finally 关进程树并删专属 profile。 */
async function launchChrome() {
  if (await portAlive()) return
  if (LAUNCH === 'off') throw new Error('调试端口 ' + PORT + ' 不通且 --launch off')
  const executable = process.env.CHROME_PATH || CHROME_CANDIDATES.find(candidate => existsSync(candidate))
  if (!executable) throw new Error('找不到 Chrome：设置 CHROME_PATH，或先手动起调试端口')
  launchedProfile = resolve(OUT_DIR, 'chrome-' + LABEL + '-' + process.pid)
  await mkdir(launchedProfile, { recursive: true })
  launchedChrome = spawn(executable, [
    '--headless=new',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + launchedProfile,
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--enable-unsafe-webgpu',
    '--use-webgpu-adapter=swiftshader',
    '--user-agent=Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36'
  ], { stdio: 'ignore', detached: process.platform !== 'win32' })
  launchedChrome.on('error', () => {
    launchedChrome = null
  })
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    if (await portAlive()) return
    await new Promise(res => setTimeout(res, 300))
  }
  throw new Error('Chrome 已启动但调试端口 30s 内未就绪')
}

async function closeLaunchedChrome() {
  if (!launchedChrome) return
  const pid = launchedChrome.pid
  const child = launchedChrome
  launchedChrome = null
  if (!pid) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    // 启动器进程可能先退出，真正的浏览器子进程仍挂在 profile 上，按 profile 路径补杀一次。
    const escapedProfile = launchedProfile ? launchedProfile.replace(/\\/g, '\\\\') : ''
    if (escapedProfile) {
      const script = 'Get-CimInstance Win32_Process -Filter "Name=\'chrome.exe\'" | Where-Object { $_.CommandLine -like \'*' + escapedProfile + '*\' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }'
      spawnSync('pwsh', ['-NoProfile', '-Command', script], { stdio: 'ignore' })
    }
  } else {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch (error) {
      console.error('[probe-fps] kill(-' + pid + ') failed: ' + (error && error.message ? error.message : error))
    }
  }
  await new Promise((resolveExit) => {
    if (child.exitCode !== null || child.signalCode) {
      resolveExit()
      return
    }
    const timer = setTimeout(resolveExit, 3000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolveExit()
    })
  })
  if (launchedProfile) {
    // Windows 上 crashpad 仍占用 profile 文件，退出后要重试几次才能删干净。
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const removed = await rm(launchedProfile, { recursive: true, force: true }).then(
        () => true,
        (error) => {
          if (attempt === 2) console.error('[probe-fps] remove profile failed: ' + (error && error.message ? error.message : error))
          return false
        }
      )
      if (removed) break
      await new Promise(resolveWait => setTimeout(resolveWait, 400))
    }
    launchedProfile = null
  }
}

class Cdp {
  constructor(socket) {
    this.socket = socket
    this.nextId = 1
    this.pending = new Map()
  }

  rejectPending(reason) {
    for (const slot of this.pending.values()) slot.reject(new Error(reason))
    this.pending.clear()
  }

  static async connect(wsUrl) {
    const socket = new WebSocket(wsUrl)
    await new Promise((res, rej) => {
      socket.onopen = res
      socket.onerror = () => rej(new Error('ws error ' + wsUrl))
    })
    const cdp = new Cdp(socket)
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data)
      if (!message.id) {
        if (message.method === 'Runtime.consoleAPICalled' && message.params && message.params.type === 'error') {
          const text = (message.params.args || []).map(arg => (arg && arg.value !== undefined ? String(arg.value) : (arg && arg.description) || '')).join(' ')
          if (text.includes('[probe-fps]')) console.error(text)
        }
        return
      }
      const slot = cdp.pending.get(message.id)
      if (!slot) return
      cdp.pending.delete(message.id)
      if (message.error) slot.reject(new Error(message.error.message))
      else slot.resolve(message.result)
    }
    socket.onclose = (event) => {
      cdp.rejectPending('CDP socket closed (' + (event.code || 'no code') + '): ' + (event.reason || 'no reason'))
    }
    socket.onerror = () => {
      cdp.rejectPending('CDP socket error: ' + wsUrl)
    }
    return cdp
  }

  send(method, params = {}, timeoutMs = 15000) {
    const id = this.nextId++
    return new Promise((ok, no) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return
        this.pending.delete(id)
        no(new Error('CDP request timeout after ' + timeoutMs + 'ms: ' + method))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          ok(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          no(error)
        }
      })
      try {
        this.socket.send(JSON.stringify({ id, method, params }))
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        no(error)
      }
    })
  }

  close() {
    this.socket.close()
  }
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: false })
  if (result.exceptionDetails) throw new Error('evaluate failed: ' + JSON.stringify(result.exceptionDetails).slice(0, 400))
  return result.result.value
}

async function waitFor(cdp, expression, timeoutMs = 20000, intervalMs = 120) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await evaluate(cdp, expression)) return true
    await new Promise(res => setTimeout(res, intervalMs))
  }
  return false
}

const MEASURE_BODY = [
  'window.__probeResult = null',
  'const startedAt = performance.now()',
  'const sampleEnabled = SAMPLE_PINS',
  'const deltas = []',
  'const pinMeanSamples = []',
  'const pinFrameStats = []',
  'const pinFrames = []',
  'const pct = (values, ratio) => {',
  '  const sorted = values.slice().sort((a, b) => a - b)',
  '  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(ratio * (sorted.length - 1))))]',
  '}',
  'let frames = 0',
  'let inFlight = false',
  'let inFlightPromise = null',
  'let pinSampleErrors = 0',
  'let last = startedAt',
  'const expectedByPin = () => {',
  '  const snapshot = window.__mapProbe',
  '  const map = new Map()',
  '  if (!snapshot || !Array.isArray(snapshot.pinExpected)) return map',
  '  for (const pin of snapshot.pinExpected) map.set(pin.id, pin)',
  '  return map',
  '}',
  'const overlayOrigin = () => {',
  '  const node = document.querySelector("[data-map-dev-overlay]") || document.querySelector("canvas")',
  '  if (!node) return { x: 0, y: 0 }',
  '  const rect = node.getBoundingClientRect()',
  '  return { x: rect.left, y: rect.top }',
  '}',
  'const sampleDomPins = () => {',
  '  const expected = expectedByPin()',
  '  const origin = overlayOrigin()',
  '  const nodes = document.querySelectorAll("[data-pin-id]")',
  '  if (!nodes.length || !expected.size) return',
  '  const distances = []',
  '  let sum = 0',
  '  let max = 0',
  '  let count = 0',
  '  for (const node of nodes) {',
  '    const pin = expected.get(node.dataset.pinId)',
  '    if (!pin) continue',
  '    const rect = node.getBoundingClientRect()',
  '    const distance = Math.hypot(rect.left - origin.x - pin.x, rect.top - origin.y - pin.y)',
  '    distances.push(distance)',
  '    sum += distance',
  '    if (distance > max) max = distance',
  '    count += 1',
  '  }',
  '  if (!count) return',
  '  pinMeanSamples.push(sum / count)',
  '  pinFrameStats.push({ frames: frames, p95: pct(distances, 0.95), max: max, mean: sum / count, count: count })',
  '  pinFrames.push({ frames: frames, distances: distances })',
  '}',
  'const finite = (value) => typeof value === "number" && Number.isFinite(value)',
  'let previousOverlay = null',
  'const sampleOverlayPins = async (now) => {',
  '  const overlayProbe = window.__mapOverlayProbe',
  '  if (!overlayProbe || typeof overlayProbe.readPins !== "function") return',
  '  const readback = await overlayProbe.readPins()',
  '  if (!readback || !Array.isArray(readback.expected)) return',
  '  const distances = []',
  '  const moved = []',
  '  let missing = 0',
  '  const current = new Map()',
  '  for (let index = 0; index < readback.expected.length; index += 1) {',
  '    const pin = readback.expected[index]',
  '    const actual = readback.actual ? readback.actual[index] : null',
  '    if (!actual) { missing += 1; continue }',
  '    current.set(pin.id, actual)',
  '    if (finite(pin.x) && finite(pin.y)) distances.push(Math.hypot(actual.x - pin.x, actual.y - pin.y))',
  '    const previous = previousOverlay && previousOverlay.get(pin.id)',
  '    if (previous) moved.push(Math.hypot(actual.x - previous.x, actual.y - previous.y))',
  '  }',
  '  previousOverlay = current',
  '  const mean = distances.length ? distances.reduce((sum, value) => sum + value, 0) / distances.length : null',
  '  const stats = {',
  '    frames: frames,',
  '    at: Number((now - startedAt).toFixed(1)),',
  '    count: distances.length,',
  '    missing: missing,',
  '    p95: distances.length ? pct(distances, 0.95) : null,',
  '    max: distances.length ? Math.max(...distances) : null,',
  '    mean: mean,',
  '    displacementMax: moved.length ? Math.max(...moved) : null,',
  '    displacementP95: moved.length ? pct(moved, 0.95) : null',
  '  }',
  '  if (distances.length) pinMeanSamples.push(mean)',
  '  if (distances.length || missing) pinFrameStats.push(stats)',
  '  if (distances.length) pinFrames.push({ frames: frames, distances: distances })',
  '}',
  'const samplePins = async (now) => {',
  '  const snapshot = window.__mapProbe || {}',
  '  if (snapshot.overlay === "webgpu" && window.__mapOverlayProbe) {',
  '    await sampleOverlayPins(now)',
  '    return',
  '  }',
  '  sampleDomPins()',
  '}',
  'const tick = async (now) => {',
  '  const running = now - startedAt < LIMIT_MS',
  '  if (running) requestAnimationFrame(tick)',
  '  deltas.push(now - last)',
  '  last = now',
  '  frames += 1',
  '  if (sampleEnabled && !inFlight) {',
  '    inFlight = true',
  '    inFlightPromise = samplePins(now)',
  '      .catch((error) => {',
  '        pinSampleErrors += 1',
  '        console.error("[probe-fps] pin sample failed: " + (error && error.message ? error.message : error))',
  '      })',
  '      .finally(() => { inFlight = false; inFlightPromise = null })',
  '  }',
  '  if (running) return',
  '  const snapshot = window.__mapProbe || {}',
  '  const origin = overlayOrigin()',
  '  if (inFlightPromise) {',
  '    try {',
  '      await inFlightPromise',
  '    } catch (error) {',
  '      console.error("[probe-fps] wait pending sample failed: " + (error && error.message ? error.message : error))',
  '    }',
  '  }',
  '  let overlayReadback = null',
  '  if (snapshot.overlay === "webgpu" && window.__mapOverlayProbe) {',
  '    try {',
  '      overlayReadback = await window.__mapOverlayProbe.readPins()',
  '    } catch (error) {',
  '      pinSampleErrors += 1',
  '      console.error("[probe-fps] final pin readback failed: " + (error && error.message ? error.message : error))',
  '    }',
  '  }',
  '  const gpuPinMode = Boolean(overlayReadback && Array.isArray(overlayReadback.expected) && overlayReadback.expected.length > 0 && Array.isArray(overlayReadback.actual) && overlayReadback.actual.some(value => value !== null))',
  '  window.__probeResult = {',
  '    durationMs: now - startedAt,',
  '    frames: frames,',
  '    pinSampleErrors: pinSampleErrors,',
  '    deltas: deltas,',
  '    pinMeanSamples: pinMeanSamples,',
  '    pinFrameStats: pinFrameStats,',
  '    pinFrameCount: pinFrameStats.length,',
  '    pinFrames: pinFrames.slice(-3),',
  '    viewportChanges: snapshot.viewportChanges === undefined ? null : snapshot.viewportChanges,',
  '    providerLayers: snapshot.providerLayers || null,',
  '    camera: snapshot.camera || null,',
  '    overlay: snapshot.glass ? { glass: snapshot.glass, overlay: snapshot.overlay, fixture: snapshot.fixture, measure: snapshot.measure } : null,',
  '    pinCount: snapshot.pinCount || 0,',
  '    pinMode: gpuPinMode ? "gpu-readback" : "dom-rect",',
  '    anchors: snapshot.anchors || null,',
  '    marks: Array.from(document.querySelectorAll("[data-anchor-id]")).map(node => { const rect = node.getBoundingClientRect(); return { id: node.dataset.anchorId, x: rect.left + rect.width / 2 - origin.x, y: rect.top + rect.height / 2 - origin.y } })',
  '  }',
  '}',
  'requestAnimationFrame(tick)',
  'true'
].join('\n')

function measureExpression(durationMs) {
  const sample = PINS_SAMPLE === 'on' || (PINS_SAMPLE !== 'off' && (DRAG || BURST !== 'none'))
  return '(function () {' + MEASURE_BODY.replace('LIMIT_MS', String(durationMs)).replace('SAMPLE_PINS', String(sample)) + '})()'
}

function percentile(values, ratio) {
  if (!values.length) return null
  const sorted = values.slice().sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round(ratio * (sorted.length - 1))))
  return sorted[index]
}

async function main() {
  await mkdir(resolve(OUT_DIR, 'shots'), { recursive: true })
  await launchChrome()
  const version = await (await fetch('http://127.0.0.1:' + PORT + '/json/version')).json()
  const tab = await (await fetch('http://127.0.0.1:' + PORT + '/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT' })).json()
  const cdp = await Cdp.connect(tab.webSocketDebuggerUrl)
  try {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: DPR, mobile: false })
    await cdp.send('Page.navigate', { url: URL_TARGET })
    const ready = await waitFor(cdp, 'Boolean(window.__mapProbe)', 60000)
    if (!ready) throw new Error('window.__mapProbe 未出现：页面没进 dev 调试层（参数被忽略？）')
    await new Promise(res => setTimeout(res, 1500))

    const container = await evaluate(cdp, '(() => { const node = document.querySelector("[data-map-dev-overlay]") || document.querySelector("canvas"); if (!node) return null; const rect = node.getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height } })()')
    await evaluate(cdp, measureExpression(DURATION))
    // 拖拽会平移地图，锚点必须在拖拽前采一次基线；burst 时间戳也要和 rAF 起始对齐。
    const measureStart = await evaluate(cdp, 'performance.now()')
    const baseline = await evaluate(cdp, '(() => { const probe = window.__mapProbe || {}; return { camera: probe.camera, anchors: probe.anchors, pinCount: probe.pinCount, viewportChanges: probe.viewportChanges, providerLayers: probe.providerLayers } })()')

    let burstAt = null
    const burstPromise = (async () => {
      if (BURST !== 'theme' && BURST !== 'resize') return
      const wait = (DURATION / 2) - ((await evaluate(cdp, 'performance.now()')) - measureStart)
      if (wait > 0) await new Promise(res => setTimeout(res, wait))
      burstAt = Number(((await evaluate(cdp, 'performance.now()')) - measureStart).toFixed(1))
      if (BURST === 'theme') {
        await evaluate(cdp, 'document.documentElement.classList.toggle("dark")')
        await evaluate(cdp, 'window.__mapOverlayProbe && window.__mapOverlayProbe.redraw()')
      } else {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH + 1, height: HEIGHT, deviceScaleFactor: DPR, mobile: false })
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: DPR, mobile: false })
      }
    })()

    const drag = { enabled: DRAG, start: null, end: null, steps: 0, startedAt: null, endedAt: null, durationMs: null }
    if (DRAG && container) {
      const startX = Math.round(container.left + container.width / 2)
      const startY = Math.round(container.top + container.height / 2)
      const endX = startX + 200
      drag.start = { x: startX, y: startY }
      drag.end = { x: endX, y: startY }
      drag.startedAt = Number(((await evaluate(cdp, 'performance.now()')) - measureStart).toFixed(1))
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: startX, y: startY, button: 'left', clickCount: 1 })
      // 按实际时钟把 20 步铺满测量窗（每步一次 CDP 往返，固定延时会被往返开销拖长或截短）。
      const dragClock = Date.now()
      for (let step = 1; step <= 20; step += 1) {
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: Math.round(startX + ((endX - startX) * step) / 20),
          y: startY,
          button: 'left',
          buttons: 1
        })
        drag.steps = step
        const targetOffset = (DURATION / 20) * step
        const remaining = targetOffset - (Date.now() - dragClock)
        if (remaining > 0) await new Promise(res => setTimeout(res, remaining))
      }
    }
    if (DRAG && drag.start) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: drag.end.x, y: drag.end.y, button: 'left', clickCount: 1 })
      drag.endedAt = Number(((await evaluate(cdp, 'performance.now()')) - measureStart).toFixed(1))
      drag.durationMs = Number((drag.endedAt - drag.startedAt).toFixed(1))
    }
    await burstPromise

    const finished = await waitFor(cdp, 'Boolean(window.__probeResult)', DURATION + 20000, 150)
    if (!finished) throw new Error('探针未在超时内产出结果')
    const measured = await evaluate(cdp, 'window.__probeResult')

    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    const shotPath = resolve(OUT_DIR, 'shots', LABEL + '.png')
    await writeFile(shotPath, Buffer.from(shot.data, 'base64'))

    const deltas = measured.deltas.slice(1)
    const total = deltas.reduce((sum, value) => sum + value, 0)
    const avg = deltas.length ? Number((total / deltas.length).toFixed(2)) : null
    const p95 = deltas.length ? Number(percentile(deltas, 0.95).toFixed(2)) : null
    const burstIndex = burstAt === null ? -1 : Math.floor((burstAt / measured.durationMs) * deltas.length)
    const burstWindow = burstIndex >= 0 ? deltas.slice(burstIndex, burstIndex + 6) : []
    const pinSamples = measured.pinMeanSamples
    const baselineViewportChanges = baseline.viewportChanges
    const viewportChangesDelta = measured.viewportChanges === null || baselineViewportChanges === undefined || baselineViewportChanges === null
      ? null
      : Math.max(0, measured.viewportChanges - baselineViewportChanges)
    const afterBurst = burstAt === null
      ? []
      : measured.pinFrameStats.filter(item => typeof item.at === 'number' && item.at >= burstAt).slice(0, 3)

    const report = {
      label: LABEL,
      url: URL_TARGET,
      viewport: { width: WIDTH, height: HEIGHT, dpr: DPR },
      frames: measured.frames,
      pinSampleErrors: measured.pinSampleErrors || 0,
      avg: avg,
      p95: p95,
      fps: Number((measured.frames / (measured.durationMs / 1000)).toFixed(1)),
      durationMs: Number(measured.durationMs.toFixed(1)),
      drag: drag,
      paintBurst: burstWindow.length ? Number(Math.max.apply(null, burstWindow).toFixed(2)) : null,
      burstAt: burstAt,
      baseline: baseline,
      viewportChanges: viewportChangesDelta,
      viewportChangesTotal: measured.viewportChanges,
      viewportChangesBaseline: baselineViewportChanges === undefined ? null : baselineViewportChanges,
      pinTrack: {
        measured: measured.pinCount > 0,
        mode: measured.pinMode,
        pinCount: measured.pinCount,
        afterBurst: afterBurst,
        afterBurstMaxDisplacement: afterBurst.length
          ? Number(Math.max.apply(null, afterBurst.map(item => item.displacementMax === null ? 0 : item.displacementMax)).toFixed(4))
          : null,
        frames: measured.pinFrameCount,
        pinP95: pinSamples.length ? Number(percentile(pinSamples, 0.95).toFixed(2)) : null,
        maxPinP95: measured.pinFrameStats.length ? Number(Math.max.apply(null, measured.pinFrameStats.map(item => item.p95)).toFixed(4)) : null,
        maxDisplacement: measured.pinFrameStats.length ? Number(Math.max.apply(null, measured.pinFrameStats.map(item => item.max)).toFixed(4)) : null,
        perFrame: measured.pinFrameStats,
        lastFrame: measured.pinFrames
      },
      marks: measured.marks,
      providerLayers: measured.providerLayers,
      overlay: measured.overlay,
      camera: measured.camera,
      anchors: measured.anchors,
      browser: { product: version.Browser || null, protocolVersion: version['Protocol-Version'] || null }
    }

    const jsonPath = resolve(OUT_DIR, 'fps-' + LABEL + '.json')
    await writeFile(jsonPath, JSON.stringify(report, null, 2) + '\n')
    console.log(JSON.stringify({ jsonPath: jsonPath, shotPath: shotPath, frames: report.frames, avg: report.avg, p95: report.p95, fps: report.fps, viewportChanges: report.viewportChanges, pinMode: report.pinTrack.mode, pinP95: report.pinTrack.pinP95, afterBurstMaxDisplacement: report.pinTrack.afterBurstMaxDisplacement }, null, 2))
  } finally {
    cdp.close()
    await fetch('http://127.0.0.1:' + PORT + '/json/close/' + tab.id).catch(() => {})
    await closeLaunchedChrome()
  }
}

main().catch((error) => {
  console.error('[probe-fps] ' + (error && error.message ? error.message : error))
  process.exit(1)
})
