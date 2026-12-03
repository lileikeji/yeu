import { chromium } from '@playwright/test'
import { writeFileSync } from 'node:fs'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3013'
const RUNS = Number(process.env.RUNS || 5)
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const results = { direct: [], internal: [], errors: [] }

async function newPage() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36', extraHTTPHeaders: { 'sec-ch-ua': '\'Chromium\';v=\'142\', \'Google Chrome\';v=\'142\', \'Not?A_Brand\';v=\'99\'', 'sec-ch-ua-mobile': '?0', 'sec-ch-ua-platform': '\'Windows\'' } })
  const page = await context.newPage()
  page.on('pageerror', error => results.errors.push(String(error)))
  await page.addInitScript(() => {
    globalThis.__mapLongtasks = []
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) globalThis.__mapLongtasks.push({ start: entry.startTime, duration: entry.duration })
    }).observe({ type: 'longtask', buffered: true })
  })
  return { context, page }
}

async function firstFrame(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

for (let run = 0; run < RUNS; run += 1) {
  const { context, page } = await newPage()
  await page.goto(BASE + '/map', { waitUntil: 'domcontentloaded' })
  const nav = await page.evaluate(() => {
    const entry = performance.getEntriesByType('navigation')[0]
    return { ttfb: entry.responseStart, dcl: entry.domContentLoadedEventEnd }
  })
  await page.waitForSelector('.map-workspace', { state: 'attached' })
  const mounted = await page.evaluate(() => performance.now())
  await firstFrame(page)
  const first = await page.evaluate(() => performance.now())
  await page.waitForTimeout(1500)
  const longtasks = await page.evaluate(() => globalThis.__mapLongtasks || [])
  results.direct.push({ ttfb: nav.ttfb, dcl: nav.dcl, mount: mounted, firstFrame: first, longtasks })
  await context.close()
}

for (let run = 0; run < RUNS; run += 1) {
  const { context, page } = await newPage()
  await page.goto(BASE + '/', { waitUntil: 'networkidle' })
  const link = page.locator('a[href="/map"]:visible').first()
  await link.waitFor({ state: 'visible' })
  const start = await page.evaluate(() => performance.now())
  await link.click()
  await page.waitForSelector('.map-workspace', { state: 'attached' })
  const mounted = await page.evaluate(() => performance.now())
  await firstFrame(page)
  const first = await page.evaluate(() => performance.now())
  await page.waitForTimeout(1500)
  const longtasks = await page.evaluate(() => globalThis.__mapLongtasks || [])
  results.internal.push({ mount: mounted - start, firstFrame: first - start, longtasks: longtasks.filter(item => item.start >= start) })
  await context.close()
}

await browser.close()
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const summarize = (rows) => {
  const longtasks = rows.flatMap(row => row.longtasks)
  return {
    ttfb: median(rows.map(row => row.ttfb).filter(Number.isFinite)),
    dcl: median(rows.map(row => row.dcl).filter(Number.isFinite)),
    mount: median(rows.map(row => row.mount).filter(Number.isFinite)),
    firstFrame: median(rows.map(row => row.firstFrame).filter(Number.isFinite)),
    longtaskCount: median(rows.map(row => row.longtasks.length)),
    longestTask: longtasks.length ? Math.max(...longtasks.map(item => item.duration)) : 0,
    over50: longtasks.filter(item => item.duration > 50).length
  }
}
const summary = { base: BASE, runs: RUNS, direct: summarize(results.direct), internal: summarize(results.internal), errors: results.errors }
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
writeFileSync('.tmp/map-entry-' + stamp + '.json', JSON.stringify({ summary, results }, null, 2))
console.log(JSON.stringify(summary, null, 2))
if (results.errors.length) process.exitCode = 1
