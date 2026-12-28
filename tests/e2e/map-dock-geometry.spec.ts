import { BUS_POSITIONS_API_PATH } from '../../shared/constants/server'
import { THEME_PALETTE_IDS } from '../../app/utils/theme-mode'
import { loadClientManifest } from '../../scripts/check-client-bundle-budget'
import { expect, test, type Locator } from '@playwright/test'

const isNarrow = (width: number | null | undefined): boolean => (width ?? 0) < 768

for (const bottom of [0, 34]) {
  test(`全展开时版权完整留在顶栏与抽屉之间，底部安全区 ${bottom}px`, async ({ page }) => {
    test.skip(!isNarrow(page.viewportSize()?.width))
    await page.setViewportSize({ width: 375, height: 812 })
    const client = await page.context().newCDPSession(page)
    const top = bottom ? 44 : 0
    await client.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, bottom } })
    await page.goto('/map')
    const credits = page.locator('.maplibregl-ctrl-bottom-left')
    await expect(credits).toBeVisible()
    await page.getByRole('button', { name: '展开我的地图' }).click()
    const handle = page.locator('.glass-sheet-handle')
    await expect(handle).toBeVisible()
    await handle.click()
    await expect(page.locator('.shell-dock-root')).toHaveAttribute('inert', '')
    await expect(page.locator('.map-workspace')).toHaveAttribute('data-sheet-state', 'expanded')
    const header = (await page.locator('.app-header-shell').boundingBox())!
    const sheet = (await page.locator('.glass-sheet-frame').boundingBox())!
    expect(header.y).toBeCloseTo(top + 8, 0)
    expect(sheet.y + sheet.height).toBeCloseTo(812, 0)
    expect(await page.locator('.glass-sheet-frame').evaluate(el => getComputedStyle(el).paddingBottom)).toBe(bottom + 'px')
    const box = (await credits.boundingBox())!
    expect(box.y).toBeGreaterThan(header.y + header.height)
    expect(box.y + box.height).toBeLessThan(sheet.y)
  })
}

test('减少透明度时玻璃就绪后仍有实色表面和点位箭头', async ({ page }) => {
  test.skip(!isNarrow(page.viewportSize()?.width))
  const hydrationErrors: string[] = []
  page.on('console', message => {
    if (/hydration.*mismatch/i.test(message.text())) hydrationErrors.push(message.text())
  })
  const client = await page.context().newCDPSession(page)
  await page.goto('/map?place=e2e-verified-service-point')
  const arrow = page.locator('.pin-popover__arrow')
  await expect(arrow).toBeVisible({ timeout: 15000 })
  expect(hydrationErrors).toEqual([])
  await expect(arrow).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await client.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }]
  })
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches)).toBe(true)
  const surface = await page.evaluate(() => {
    const sample = document.createElement('span')
    sample.style.backgroundColor = 'var(--surface)'
    document.body.append(sample)
    const color = getComputedStyle(sample).backgroundColor
    sample.remove()
    return color
  })
  expect(surface).not.toBe('rgba(0, 0, 0, 0)')
  for (const selector of ['.app-header-shell', '.pin-popover']) {
    const layer = page.locator(selector + ' .liquid-surface[data-glass-ready]')
    await expect(layer).toHaveCSS('background-color', surface)
    await expect(layer.locator('> canvas').first()).toBeHidden()
  }
  await expect(arrow).toHaveCSS('background-color', surface)
})

test('短屏滚动设置时玻璃不移动，合并附近标记保持单行', async ({ page }) => {
  test.skip(!isNarrow(page.viewportSize()?.width))
  await page.setViewportSize({ width: 375, height: 550 })
  await page.goto('/map')
  await page.getByRole('button', { name: '打开地图显示设置' }).click()
  const settings = page.locator('#map-display-settings-panel')
  const background = page.locator('.glass-sheet-surface')
  await expect(background).toBeVisible()
  const button = settings.getByRole('button', { name: '合并附近标记' })
  const scroll = page.locator('.glass-sheet-body')
  await expect(scroll).toBeVisible()
  await expect(page.locator('.map-category-scroll')).toBeHidden()
  await expect(page.locator('.shell-locate')).toBeHidden()
  const credits = page.locator('.maplibregl-ctrl-bottom-left')
  await expect(credits).toBeVisible()
  const size = settings.getByRole('combobox', { name: '文字大小' })
  await size.click()
  const smallest = page.getByRole('option', { name: '极小' })
  await expect(smallest).toBeInViewport({ ratio: 1 })
  await smallest.click()
  await expect(size).toContainText('极小')
  // 两列选择器在 550px 高的屏幕内已完整显示，再缩短视口验证抽屉滚动。
  await page.setViewportSize({ width: 375, height: 480 })
  await expect.poll(() => scroll.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0)
  // 缩短视口时原生弹簧会重新吸附，溢出先于玻璃稳定出现。
  await (await background.elementHandle()).waitForElementState('stable')
  const before = (await background.boundingBox())!
  expect(before.y).toBeGreaterThan(await credits.evaluate(el => el.getBoundingClientRect().bottom))
  expect(await scroll.evaluate(el => (el.scrollTop = el.scrollHeight, el.scrollTop))).toBeGreaterThan(0)
  expect((await background.boundingBox())!.y).toBeCloseTo(before.y, 0)
  await expect(settings.getByText(/人看过/)).toBeInViewport()
  expect((await button.boundingBox())!.height).toBe(64)
})

test('收起和展开地点栏时地图始终铺满视口，顶栏外可直接操作底图', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  await page.goto('/map')
  const sidebar = page.locator('.map-sidebar')
  const canvas = page.locator('.maplibregl-canvas')
  const header = page.locator('.site-header')
  await expect(canvas).toBeVisible()
  await expect(page.getByText('正在载入地图', { exact: true })).toBeHidden({ timeout: 15000 })
  await expect(page.getByText('地图画面暂时没有显示出来')).toBeHidden()
  for (const width of [1280, 820, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    for (const collapsed of [true, false]) {
      const button = page.getByRole('button', { name: collapsed ? '收起地点栏' : '展开地点栏' })
      await button.click()
      await expect(sidebar).toBeVisible({ visible: !collapsed })
      await expect(canvas).toBeInViewport({ ratio: 1 })
      await expect.poll(() => canvas.boundingBox()).toEqual({ x: 0, y: 0, width, height: 800 })
      await expect(page.locator('.map-rail')).toBeInViewport({ ratio: 1 })
      await expect(header).toHaveCSS('position', 'fixed')
      await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      expect(await page.evaluate(() => document.elementFromPoint(2, 2)?.closest('.maplibregl-map') !== null)).toBe(true)
      const next = page.getByRole('button', { name: collapsed ? '展开地点栏' : '收起地点栏' })
      if (collapsed) await expect(next).toBeFocused()
      else await expect(page.getByLabel('搜索地图地点')).toBeFocused()
      await next.click({ trial: true })
      const credits = page.locator('.maplibregl-ctrl-bottom-left')
      await expect.poll(async () => (await credits.boundingBox())!.x).toBe(collapsed ? 16 : (width < 1024 ? 288 : 328) + 28)
      const inset = await canvas.evaluate(el => getComputedStyle(el).getPropertyValue('--map-fit-left'))
      expect(inset).toBe((collapsed ? 56 : (width < 1024 ? 288 : 328) + 68) + 'px')
      const bus = (await page.getByRole('button', { name: '展开校车线路总览' }).boundingBox())!
      const mode = (await page.locator('.map-mode').boundingBox())!
      expect(bus.x + bus.width <= mode.x || bus.y >= mode.y + mode.height).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
  }
})

test('浅色宿主直入三维夜景时，更多按钮首次展开前已有深底和亮色三点', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  test.slow()
  await page.emulateMedia({ colorScheme: 'light' })
  const more = page.locator('.campus-actions button[data-glass-host]')
  await page.route('https://api.open-meteo.com/v1/forecast**', async route => {
    // 让昼夜信号在浅色玻璃挂载后抵达，覆盖触发器已拍过底板的情形。
    await expect(more).toHaveAttribute('data-glass-ready', '')
    await route.fulfill({ json: { current: {
      time: Math.floor(Date.now() / 1000), is_day: 0, weather_code: 0,
      temperature_2m: 10, apparent_temperature: 10, relative_humidity_2m: 50,
      cloud_cover: 0, precipitation: 0, wind_speed_10m: 0, wind_direction_10m: 0
    } } })
  })
  await page.goto('/map?view=3d')
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
  await expect(page.locator('.campus-actions')).toHaveAttribute('data-glass-tone', 'dark', { timeout: 20000 })
  await expect(more).toHaveAttribute('data-glass-tone', 'dark')
  await expect(more).toHaveAttribute('data-glass-ready', '')
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  // 读取最终合成截图，透明按钮的计算样式无法反映玻璃画布的实际底色。
  const png = await more.screenshot({ scale: 'css' })
  const { background, dots } = await page.evaluate(async src => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + src
    await image.decode()
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.drawImage(image, 0, 0)
    const luminance = (x: number, y: number) => {
      const [r, g, b] = Array.from(ctx.getImageData(x, y, 1, 1).data, byte => {
        const c = byte / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const x = image.width / 2
    const y = image.height / 2
    return { background: luminance(x, y - 6), dots: [-6, 0, 6].map(dx => luminance(x + dx, y)) }
  }, png.toString('base64'))
  expect(background).toBeLessThan(0.18)
  expect(Math.min(...dots)).toBeGreaterThan(0.7)
  expect((Math.min(...dots) + 0.05) / (background + 0.05)).toBeGreaterThanOrEqual(3)
  const islands = page.locator('.site-header :is(.brand-island, .desktop-navigation, .header-tools)')
  await expect(islands).toHaveCount(3)
  await islands.evaluateAll(nodes => nodes.forEach(node => node.querySelector('[data-glass-host]')
    ?.addEventListener('glass-refresh', () => node.setAttribute('data-sampled', ''), { once: true })))
  await page.locator('.desktop-navigation').getByText('首页', { exact: true }).click()
  await expect(page).toHaveURL('/')
  await expect(page.locator('.campus-3d-layer')).toHaveCount(0)
  for (const island of await islands.all()) {
    await expect(island).toHaveAttribute('data-sampled', '')
    await expect(island.locator('[data-glass-host]').first()).toHaveAttribute('data-glass-tone', 'light')
    const capture = await island.screenshot({ scale: 'css' })
    const mean = await page.evaluate(async src => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + src
      await image.decode()
      const ctx = document.createElement('canvas').getContext('2d')!
      ctx.canvas.width = image.width
      ctx.drawImage(image, 0, 0)
      const { data } = ctx.getImageData(6, 6, image.width - 12, image.height - 12)
      return data.reduce((sum, value, i) => i % 4 === 3 ? sum : sum + value, 0) / (data.length * 0.75)
    }, capture.toString('base64'))
    expect(mean).toBeGreaterThan(175)
  }
})

test('独立三维校园保留原始顶栏与画布布局', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/campus-3d/v8/')
  await expect(page.locator('#head')).toHaveCSS('position', 'relative')
  await expect(page.locator('#brand')).toBeVisible()
  await expect(page.locator('#return2d')).toBeHidden()
  await expect(page.locator('.pin').first()).toBeAttached({ timeout: 20000 })
  const head = (await page.locator('#head').boundingBox())!
  expect((await page.locator('#workspace').boundingBox())!.y).toBeGreaterThanOrEqual(head.y + head.height)
  expect(errors).toEqual([])
})

test('从夜景进入叮叮车再返回白天，宿主同步新场景的初始昼夜', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  test.slow()
  await page.route('https://api.open-meteo.com/v1/forecast**', route => route.abort())
  await page.goto('/map?view=3d')
  const frame = page.frameLocator('.campus-3d-frame')
  const more = page.getByRole('button', { name: '校园更多操作' })
  await expect(more).toBeVisible({ timeout: 20000 })
  if (!await frame.locator('body[data-night]').count()) {
    await frame.locator('#tools [data-act=evening]').evaluate(el => (el as HTMLButtonElement).click())
  }
  await expect(page.locator('.campus-actions')).toHaveClass(/night/)
  await more.click()
  await page.getByRole('menuitem', { name: '叮叮车' }).click()
  // 叮叮车模型独立部署。从实际载入的同源子窗口发送就绪和返回消息，重建精细校园。
  await frame.locator('#ride').evaluate(() => {
    window.parent.postMessage({ type: 'campus3d:ready' }, location.origin)
    window.parent.postMessage({ type: 'campus3d:campus' }, location.origin)
  })
  await expect(more).toBeVisible({ timeout: 20000 })
  await expect(frame.locator('body')).not.toHaveAttribute('data-night')
  await expect(page.locator('.campus-actions')).not.toHaveClass(/night/)
})

test('地点详情滚动时标题与玻璃外框固定', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  await page.goto('/map')
  await page.locator('.map-place-list button').first().click()
  const scroll = page.locator('.place-details-scroll')
  const title = page.locator('.place-details h2')
  const glass = page.locator('.place-details .liquid-surface')
  await expect(glass).toHaveAttribute('data-glass-ready', '')
  await title.click({ trial: true })
  const bounds = () => Promise.all([title.boundingBox(), glass.boundingBox()])
  const before = await bounds()
  await scroll.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  expect(await bounds()).toEqual(before)
  expect(await scroll.evaluate(el => el.scrollWidth === el.clientWidth)).toBe(true)
})

test('三维全景控制条展开路线，夜间弹窗常态与悬停态保持中性高对比', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  test.slow()
  await page.goto('/map?view=3d')
  const frame = page.frameLocator('.campus-3d-frame')
  const controls = page.locator('.campus-controls')
  await expect(controls).toBeVisible({ timeout: 20000 })
  const evening = frame.locator('#tools [data-act=evening]')
  const toggleTime = () => evening.evaluate(el => (el as HTMLButtonElement).click())
  if (!await frame.locator('body[data-night]').count()) await toggleTime()
  await expect(frame.locator('#glassLens')).toHaveCount(0)
  await expect(controls).toHaveAttribute('data-glass-tone', 'dark')
  // iframe 处理切换并回传选区后，宿主才会更新按下状态。
  async function selectArea(label: string) {
    const button = controls.getByText(label, { exact: true })
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 })
  }
  await selectArea('新区')
  const tours = controls.locator('[data-glass-drop]')
  await expect(tours).toHaveAttribute('inert', '')
  await expect(tours).toHaveCSS('opacity', '0')
  const canvas = controls.locator('canvas')
  await expect(canvas).toBeVisible()
  const compactGlass = (await canvas.boundingBox())!
  const compact = (await controls.boundingBox())!
  await selectArea('全校')
  await expect(tours).not.toHaveAttribute('inert', '')
  await expect.poll(async () => (await canvas.boundingBox())!.width, { timeout: 15000 })
    .toBeGreaterThan(compactGlass.width + 40)
  const expanded = (await controls.boundingBox())!
  expect(expanded.width).toBeGreaterThan(compact.width + 40)
  expect(expanded.x + expanded.width).toBeLessThan((await frame.locator('#nav').boundingBox())!.x)
  const modal = frame.locator('#modal')
  const close = async () => {
    await modal.press('Escape')
    await expect(modal).toBeHidden()
  }
  async function checkColors(button: Locator) {
    await expect(button).toBeVisible()
    for (const hover of [false, true]) {
      if (hover) await button.hover()
      else await page.mouse.move(5, 5)
      await expect.poll(() => button.evaluate(el => {
        const style = getComputedStyle(el)
        const ctx = document.createElement('canvas').getContext('2d')!
        const luma = (color: string) => {
          ctx.fillStyle = color
          ctx.fillRect(0, 0, 1, 1)
          const rgb = Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3))
          if (Math.max(...rgb) - Math.min(...rgb) > 2) return NaN
          return ((rgb[1]! / 255 + 0.055) / 1.055) ** 2.4
        }
        luma(style.getPropertyValue('--surface'))
        const bg = luma(style.backgroundColor)
        const fg = luma(style.color)
        return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05)
      })).toBeGreaterThanOrEqual(4.5)
    }
  }
  await tours.click()
  await checkColors(modal.locator('.tourCard strong').first())
  await close()
  const more = page.getByRole('button', { name: '校园更多操作' })
  await more.click()
  await page.getByRole('menuitem').first().focus()
  await toggleTime()
  await expect(more).toBeFocused()
  await toggleTime()
  await expect(page.locator('.campus-actions')).toHaveClass(/night/)
  for (const [name, selector] of [['操作帮助', '.primary'], ['模型说明与依据', '.sourceList a']] as const) {
    await more.click()
    await page.getByRole('menuitem', { name }).click()
    await checkColors(modal.locator(selector).first())
    await close()
  }
  await controls.getByRole('button', { name: '校园目录' }).click()
  await checkColors(modal.locator('.indexNav').first())
  await close()
  await frame.locator('#searchOpen').click()
  await checkColors(modal.locator('.searchPills button').first())
  await close()
  await frame.locator('#tools [data-act=album]').click()
  await checkColors(modal.locator('.panes button.active'))
  await checkColors(modal.locator('.photoNext'))
  await close()
  await controls.getByRole('button', { name: '地面漫游' }).click()
  await expect(controls).toBeHidden()
  await frame.locator('.miniCampus[data-act=journey]').click()
  await checkColors(modal.locator('.walkList button').first())
})

test('三维校园独占全屏，主题同步后返回二维保留地点栏状态', async ({ page }) => {
  test.slow()
  // 分享缩略图使用本次构建产物，避免本地地图验收依赖线上域名。
  await page.route('https://yx.huiliyill.cn/icons/app-icon-512.png*', route =>
    route.fulfill({ path: '.output/public/icons/app-icon-512.png' }))
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.location().url.includes(BUS_POSITIONS_API_PATH) && message.text().includes('503 (Bus positions service not configured)')) {
      test.info().annotations.push({ type: '未配置校车服务', description: message.text() })
      return
    }
    if (message.type() === 'error' || /hydration.*mismatch/i.test(message.text())) errors.push(message.text())
  })
  const mobile = isNarrow(page.viewportSize()?.width)
  await page.setViewportSize(mobile ? { width: 375, height: 812 } : { width: 1280, height: 800 })
  let busRequests = 0
  page.on('request', request => {
    if (request.url().includes(BUS_POSITIONS_API_PATH)) busRequests++
  })
  await page.goto('/map')
  await expect.poll(() => busRequests).toBeGreaterThan(0)
  await page.getByRole('button', { name: /3D 校园/ }).click()
  const pausedCount = busRequests
  const frame = page.frameLocator('.campus-3d-frame')
  const back = mobile ? frame.locator('#return2d') : page.locator('.campus-back')
  await expect(back).toBeVisible({ timeout: 20000 })
  await expect(page.locator('.map-sidebar')).toBeHidden()
  await expect(frame.locator('#workspace')).toHaveCSS('height', mobile ? '812px' : '800px')
  await expect(frame.locator('#head')).toHaveCSS('position', 'fixed')
  const header = (await page.locator('.app-header-shell').boundingBox())!
  expect((await frame.locator('#head').boundingBox())!.y).toBeGreaterThan(header.y + header.height)
  await expect(frame.locator('#head')).toHaveCSS('pointer-events', 'none')
  await expect(frame.locator('#head')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(page.locator('.maplibregl-canvas').locator('xpath=ancestor::*[@inert]').first()).toHaveCount(1)
  await expect(page.locator('.maplibregl-canvas')).toBeHidden()
  if (mobile) {
    for (const id of ['transitLink', 'desktopDownload', 'playLaunch', 'helpBtn', 'baseInfo']) {
      await frame.locator('#' + id).click({ trial: true })
    }
  } else {
    const more = page.getByRole('button', { name: '校园更多操作' })
    await expect(more).toHaveAttribute('data-glass-host', '')
    await expect(frame.locator('#return2d')).toBeHidden()
    await expect(frame.locator('#upper')).toBeHidden()
    const controls = page.locator('.campus-controls')
    await expect(controls).toHaveAttribute('data-glass-ready', '')
    await expect(back).toHaveAttribute('data-glass-ready', '')
    const tops = await frame.locator('#nav, #rightHead').evaluateAll(els => els.map(el => el.getBoundingClientRect().top))
    tops.push((await more.boundingBox())!.y, (await back.boundingBox())!.y, (await controls.boundingBox())!.y)
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1)
    const right = (await frame.locator('#rightHead').boundingBox())!
    expect(right.x + right.width).toBeLessThan((await more.boundingBox())!.x)
    await expect(page.locator('.header-tools [aria-label="搜索"]')).toHaveCount(0)
    await more.click()
    const items = page.locator('[data-glass-popup] [role="menuitem"]')
    await expect(items).toHaveText(['叮叮车', '校园游戏', '电脑版下载', '模型说明与依据', '操作帮助'])
    await expect(items.locator('.iconify')).toHaveCount(5)
    for (const icon of await items.locator('.iconify').all()) await expect(icon).toBeVisible()
    const compass = (await frame.locator('#tools .disc').boundingBox())!
    const menu = page.locator('[data-glass-popup]:has(.campus-action-item)')
    await expect(menu).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(menu).toHaveCSS('box-shadow', 'none')
    await expect.poll(() => menu.evaluate(el => {
      const canvas = el.querySelector('canvas')
      const shadow = el.querySelector('[data-glass-card-shadow]')
      return !!canvas?.clientWidth || (!!shadow && getComputedStyle(shadow).backgroundColor !== 'rgba(0, 0, 0, 0)'
        && Number(getComputedStyle(shadow).opacity) > 0.9)
    })).toBe(true)
    await expect.poll(() => menu.evaluate(el => el.getBoundingClientRect().right)).toBeLessThan(compass.x)
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
    await frame.locator('#rightHead .weatherButton').click()
    const weather = frame.locator('#campusWeather')
    await expect(weather).toBeVisible()
    const box = (await weather.boundingBox())!
    expect(box.x + box.width).toBeLessThan(compass.x)
    await page.keyboard.press('Escape')
    await expect(weather).toBeHidden()
    for (const trigger of [more, page.locator('.header-menu button'), page.locator('.theme-toggle-root button'), page.locator('.header-tools .shell-popover > button')]) {
      await trigger.click()
      await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      await frame.locator('#scene').click({ position: { x: 600, y: 400 } })
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    }
    await more.click()
    await items.last().click()
    await expect(frame.locator('#modal')).toBeVisible()
    await page.keyboard.press('Escape')
  }
  const evening = frame.locator('#tools [data-act=evening]')
  const toggleTime = () => evening.evaluate(el => (el as HTMLButtonElement).click())
  if (!await frame.locator('body[data-night]').count()) await toggleTime()
  await expect(frame.locator('body')).toHaveAttribute('data-night', '')
  const nightInk = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--night-ink').trim())
  expect(nightInk).toBe('#fafafa')
  await expect(back).toHaveCSS('color', 'rgb(250, 250, 250)')
  await expect(frame.locator('#playLaunch')).toHaveCSS('color', 'rgb(250, 250, 250)')
  await expect.poll(() => frame.locator('.pin .stem').first().evaluate(el => getComputedStyle(el, '::after').backgroundColor)).toBe('rgb(250, 250, 250)')
  await expect(page.locator('.campus-actions')).toHaveClass(/night/)
  await (mobile ? frame.locator('#upper [data-act=index]') : page.getByRole('button', { name: '校园目录' })).click()
  const tours = frame.locator('#modal .indexNav').first()
  await expect(tours).toHaveCSS('color', 'rgb(250, 250, 250)')
  await tours.click()
  await expect(frame.locator('#modal .tourCard strong').first()).toHaveCSS('color', 'rgb(250, 250, 250)')
  await page.keyboard.press('Escape')
  await expect(frame.locator('#modal')).toBeHidden()
  await toggleTime()
  await expect(page.locator('.campus-actions')).not.toHaveClass(/night/)
  const campusControls = mobile
    ? frame.locator('#upper .group button, #upper .beginWalk')
    : page.locator('.campus-controls :is([aria-pressed],[aria-label="地面漫游"])')
  await expect(campusControls).toHaveCount(4)
  for (const control of await campusControls.all()) await control.click({ trial: true })
  await expect(page.locator('.glass-sheet-frame')).toBeHidden()
  for (const dark of [true, false]) {
    await page.evaluate(value => document.documentElement.classList.toggle('dark', value), dark)
    await expect(frame.locator('html')).toHaveCSS('color-scheme', dark ? 'dark' : 'light')
    const ink = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ink').trim())
    await expect.poll(() => frame.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--ink').trim())).toBe(ink)
    if (dark) {
      await frame.locator('#searchOpen').click()
      const result = frame.locator('#modal .listHit').first()
      await expect(result).toBeVisible()
      await expect(result).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(result).toHaveCSS('color', await frame.locator('#modal').evaluate(el => getComputedStyle(el).color))
      await page.keyboard.press('Escape')
      await expect(frame.locator('#modal')).toBeHidden()
    }
  }
  if (!mobile) {
    await page.setViewportSize({ width: 820, height: 900 })
    await expect(frame.locator('#workspace')).toHaveCSS('height', '900px')
    await expect(frame.locator('#nav')).toBeInViewport({ ratio: 1 })
    await page.setViewportSize({ width: 375, height: 812 })
    await expect(frame.locator('#workspace')).toHaveCSS('height', '812px')
    await expect(page.locator('.glass-sheet-frame')).toBeHidden()
    await page.setViewportSize({ width: 1280, height: 800 })
  }
  expect(busRequests).toBe(pausedCount)
  await back.click()
  await expect.poll(() => busRequests).toBeGreaterThan(pausedCount)
  await expect(page.locator('.campus-3d-frame')).toBeHidden()
  await expect(page.locator('.map-sidebar')).toBeVisible({ visible: !mobile })
  await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 15000 })
  await expect(page.getByText('地图画面暂时没有显示出来')).toBeHidden()
  expect(errors).toEqual([])
})

test('三维剖面和室内漫游的面板、小地图与控制组互不遮挡', async ({ page }) => {
  test.slow()
  const mobile = isNarrow(page.viewportSize()?.width)
  await page.setViewportSize(mobile ? { width: 375, height: 812 } : { width: 1280, height: 800 })
  await page.goto('/map?view=3d')
  const frame = page.frameLocator('.campus-3d-frame')
  const back = mobile ? frame.locator('#return2d') : page.locator('.campus-back')
  await expect(back).toBeVisible({ timeout: 20000 })
  for (const [mode, panel] of [['section', '#floorRail'], ['room', '#roomHUD']] as const) {
    const tab = frame.locator('#nav [data-key="' + mode + '"]')
    await tab.click()
    await expect(tab).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 })
    await expect(frame.locator(panel)).toBeVisible({ timeout: 15000 })
    await expect(page.locator('.campus-hud')).toBeHidden()
    await expect(frame.locator('#dock')).toBeVisible()
    const groups = frame.locator('#return2d, #campusActions, #nav, #rightHead, #upper .crumbCard, #tools, #mini, #dock, #panel, #floorRail, #roomHUD, #stick')
    await expect.poll(() => groups.evaluateAll(elements => {
      const boxes = elements.filter(el => el.getClientRects().length).map(el => ({
        name: el.id || el.className, rect: el.getBoundingClientRect()
      }))
      return boxes.flatMap(({ name, rect: a }, i) => boxes.slice(i + 1)
        .filter(({ rect: b }) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
        .map(b => [name, b.name]))
    })).toEqual([])
  }
})

test('桌面玻璃轨道支持重选、方向键、回车和拖动透镜切换栏目', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/search')
  const nav = page.getByRole('navigation', { name: '主导航', exact: true })
  const tabs = nav.locator('.bar-item')
  await expect(tabs).toHaveText(['首页', '地图', '办事', '生活', '热点', '我的'])
  await expect(nav.locator('.bar-lens')).toHaveCount(1)
  await expect(tabs.nth(1)).toHaveAttribute('aria-current', 'page')
  await tabs.nth(1).click()
  await expect(page).toHaveURL(/\/map$/)
  await tabs.nth(1).press('ArrowRight')
  await expect(tabs.nth(2)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/procedures$/)
  await tabs.nth(2).press('Tab')
  await expect(tabs.nth(3)).toBeFocused()
  const from = (await tabs.nth(2).boundingBox())!
  const to = (await tabs.nth(3).boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 })
  await expect(nav.locator('.bar-track')).toHaveAttribute('data-glass-preview', 'life')
  await expect.poll(() => nav.locator('.bar-lens').evaluate(el => Number(getComputedStyle(el).opacity))).toBeGreaterThan(0)
  await page.mouse.up()
  await expect(page).toHaveURL(/\/guides$/)
  await tabs.nth(4).click()
  await expect(page).toHaveURL(/\/hot$/)
  await tabs.first().click()
  await expect(page).toHaveURL(/\/$/)
  await tabs.last().click()
  await expect(page).toHaveURL(/\/(me|login)(\?|$)/)
})

test('桌面导航、地图模式、工具栏与设置随主题变化，版权和缩放组互不遮挡', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  await page.goto('/map')
  await expect(page.locator('.shell-dock-root')).toHaveCount(0)
  await expect(page.locator('.map-zoom-dock')).toBeVisible()
  await expect(page.locator('.maplibregl-ctrl-zoom-in, .maplibregl-ctrl-compass')).toHaveCount(0)
  for (const [width, height] of [[1280, 800], [1440, 900]] as const) {
    await page.setViewportSize({ width, height })
    const [header, sidebar, scale, rail, zoom] = await Promise.all(
      ['.app-header-shell', '.map-sidebar', '.maplibregl-ctrl-scale', '.map-rail', '.map-zoom-dock']
        .map(selector => page.locator(selector).boundingBox())
    )
    expect(header!.y + header!.height).toBeLessThan(sidebar!.y)
    expect(sidebar!.x + sidebar!.width).toBeLessThan(scale!.x)
    expect(rail!.y + rail!.height).toBeLessThan(zoom!.y)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
  await page.getByRole('button', { name: '地图显示设置', exact: true }).click()
  for (const width of [768, 820, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    const panel = page.locator('#map-display-settings-panel')
    await expect(panel).toBeVisible()
    const mode = (await page.locator('.map-mode').boundingBox())!
    await expect.poll(async () => {
      const box = (await panel.boundingBox())!
      return box.y >= mode.y + mode.height || box.x >= mode.x + mode.width
    }).toBe(true)
    const sidebar = (await page.locator('.map-sidebar').boundingBox())!
    await expect.poll(async () => (await panel.boundingBox())!.x).toBeGreaterThan(sidebar.x + sidebar.width)
  }
  for (const palette of THEME_PALETTE_IDS) {
    await page.evaluate(id => { document.documentElement.dataset.palette = id }, palette)
    const current = page.locator('.app-header-shell nav [aria-current=page]')
    const color = await current.evaluate(el => getComputedStyle(el).color)
    for (const selector of ['.map-mode', '.map-sidebar', '#map-display-settings-panel']) {
      await expect(page.locator(selector + ' [aria-pressed=true]').first()).toHaveCSS('color', color)
    }
    await expect(page.locator('.map-rail [aria-expanded=true]')).toHaveCSS('color', color)
  }
  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }]
  })
  await expect(page.locator('.brand-island .liquid-surface')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})

test('平板顶栏玻璃挂载后核心页面无横向溢出', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  for (const path of ['/', '/map', '/search', '/guides', '/procedures']) {
    await page.goto(path)
    await expect(page.locator('.app-header-shell .glass-tab-bar')).toBeVisible()
    if (['/', '/guides', '/procedures'].includes(path)) {
      const content = page.locator('.mhome__shell, .mgal__shell, .mpro__shell')
      await expect(page.locator('main')).toHaveCSS('background-color', await content.evaluate(el => getComputedStyle(el).backgroundColor))
    }
    for (const width of [768, 820, 900, 1023]) {
      await page.setViewportSize({ width, height: 800 })
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), { message: path }).toBe(true)
      if (path !== '/map') {
        const title = page.locator('main h1:visible').first()
        await expect(title).toBeVisible()
        const shell = (await page.locator('.app-header-shell').boundingBox())!
        expect((await title.boundingBox())!.y, path).toBeGreaterThanOrEqual(shell.y + shell.height)
      }
    }
  }
})

for (const action of ['返回', '点击建议', '提交后关闭']) {
  test('搜索' + action + '再打开我的地图始终显示总览', async ({ page }) => {
    test.skip(!isNarrow(page.viewportSize()?.width))
    await page.goto('/map')
    await page.getByRole('button', { name: '搜索地图' }).click()
    const input = page.getByLabel('搜索地点', { exact: true })
    await input.fill('图书馆')
    const suggestion = page.locator('.map-suggestions button').first()
    await expect(suggestion).toContainText('图书馆')
    if (action === '返回') await page.getByRole('button', { name: '返回导航' }).click()
    else if (action === '点击建议') await suggestion.click()
    else {
      await input.press('Enter')
      await expect(page.locator('.glass-sheet-title')).toHaveText('搜索结果')
      await page.getByRole('button', { name: '收起地点面板' }).click()
      await expect(page.getByRole('button', { name: '展开我的地图' })).toBeFocused()
    }
    await page.getByRole('button', { name: '展开我的地图' }).click()
    await expect(page.locator('.glass-sheet-title')).toHaveText('我的地图')
    await expect(page.getByLabel('收藏、最近去过与分类', { exact: true })).toBeVisible()
  })
}

test('原生抽屉关闭恢复触发按钮焦点，切换公交视图焦点留在抽屉内', async ({ page }) => {
  test.skip(!isNarrow(page.viewportSize()?.width))
  const { dependencies } = await loadClientManifest('.output')
  const id = 'components/MapTransitPanel.vue'
  const chunk = dependencies[id]?.preload?.[id]?.file
  expect(chunk).toBeTruthy()
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/_nuxt/' + chunk, async route => {
    await pending
    await route.continue()
  })
  await page.goto('/map')
  const overview = page.getByRole('button', { name: '展开我的地图' })
  const bus = page.getByRole('button', { name: '打开叮叮车' })
  const close = page.getByRole('button', { name: '收起地点面板' })
  await overview.click()
  await expect(close).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(overview).toBeFocused()
  await bus.click()
  await expect(page.locator('.map-native-sheet[data-view=bus]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(bus).toBeFocused()
  await overview.click()
  await page.getByRole('button', { name: '查看校外公交实时查询' }).click()
  await expect(page.locator('.map-native-sheet[data-view=transit] .map-sheet-content')).toBeFocused()
  release()
  const back = page.getByRole('button', { name: '返回我的地图' })
  await expect(back).toBeFocused()
  await back.click()
  await expect(page.locator('.map-native-sheet :focus')).toBeVisible()
  await close.click()
  await expect(overview).toBeFocused()
  await overview.click()
  await expect(close).toBeVisible()
  await page.mouse.click(10, 150)
  await expect(overview).toBeFocused()
})

test('设置面板先消费浏览器返回并将焦点归还顶栏', async ({ page }) => {
  test.skip(!isNarrow(page.viewportSize()?.width))
  await page.goto('/map')
  const settings = page.getByRole('button', { name: '打开地图显示设置' })
  await settings.click()
  await expect(page.locator('.glass-sheet-surface')).toBeVisible()
  await expect(page.locator('#map-display-settings-panel .liquid-surface')).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(/\/map$/)
  await expect(settings).toBeFocused()
})

test('搜索框键盘遍历建议并回车选中，版权距视口底部 8px', async ({ page }) => {
  test.skip(!isNarrow(page.viewportSize()?.width))
  await page.goto('/map')
  await page.getByRole('button', { name: '搜索地图' }).click()
  const input = page.getByRole('combobox', { name: '搜索地点' })
  await expect(input).toHaveAttribute('aria-expanded', 'true')
  await expect(input).toHaveAttribute('aria-controls', 'map-suggestions')
  const options = page.getByRole('listbox', { name: '地点建议' }).getByRole('option')
  await input.press('ArrowDown')
  await expect(options.first()).toHaveAttribute('aria-selected', 'true')
  await input.press('ArrowUp')
  await expect(options.last()).toHaveAttribute('aria-selected', 'true')
  const credits = page.locator('.maplibregl-ctrl-bottom-left')
  await expect(credits).toBeVisible()
  await expect.poll(() => credits.evaluate(el => Math.round(innerHeight - el.getBoundingClientRect().bottom))).toBe(8)
  // 刷新同一条地点记录的名称，等待建议实际重绘而非只等防抖计时器。
  await input.fill('E2E')
  await expect(options.first()).toContainText('E2E')
  await input.press('ArrowDown')
  await expect(input).toHaveAttribute('aria-activedescendant', 'map-suggestion-0')
  await page.context().route(url => url.pathname === '/api/public/places', async route => {
    const response = await route.fetch()
    const json = await response.json()
    const place = json.items.find((item: { id: string }) => item.id === 'e2e-published-place')
    place.name = 'E2E 更新服务点'
    await route.fulfill({ json })
  })
  await page.evaluate(async () => {
    type App = { $nuxt: { callHook(name: string, keys: string[]): Promise<void> } }
    const root = document.getElementById('__nuxt') as HTMLElement & { __vue_app__: App }
    await root.__vue_app__.$nuxt.callHook('app:data:refresh', ['public-places-all'])
  })
  await expect(options.first()).toHaveText('E2E 更新服务点')
  await expect(input).toHaveAttribute('aria-activedescendant', 'map-suggestion-0')
  await expect(options.first()).toHaveAttribute('aria-selected', 'true')
  await expect(input).toBeFocused()
  await input.fill('图书馆')
  await expect(options.first()).toContainText('图书馆')
  await expect(input).not.toHaveAttribute('aria-activedescendant')
  await input.press('ArrowDown')
  await expect(input).toHaveAttribute('aria-activedescendant', 'map-suggestion-0')
  await expect(options.first()).toHaveAttribute('aria-selected', 'true')
  await expect(input).toBeFocused()
  await input.press('Enter')
  await expect(page.locator('.pin-popover')).toBeVisible()
  await expect(page.locator('.map-workspace')).toHaveAttribute('data-sheet-state', 'collapsed')
  await expect(page.getByRole('button', { name: '搜索地图' })).toBeFocused()
  await expect(page.locator('.map-native-sheet')).toBeHidden()
})

test('玻璃分包阻断时桌面导航和移动抽屉依然可用', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  const { dependencies } = await loadClientManifest('.output')
  const moduleId = Object.keys(dependencies).find(id => id.endsWith('/@thegw/liquidglass-vue/dist-lib/liquidglass-vue.js'))
  const chunk = moduleId && dependencies[moduleId]?.preload?.[moduleId]?.file
  expect(chunk).toBeTruthy()
  let requested = false
  let release!: () => void
  const pending = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/_nuxt/' + chunk, async (route) => {
    requested = true
    await pending
    await route.abort()
  })
  await page.goto('/checklist', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading').first()).toBeVisible()
  await expect.poll(() => requested).toBe(true)
  await expect(page.locator('.brand-island div.liquid-surface')).toHaveCount(1)
  await expect(page.locator('div.liquid-surface:is([live],[blur],[tint],[surface],[optics],[except])')).toHaveCount(0)
  await expect(page.locator('.shell-dock-root')).toHaveCount(0)
  await page.getByRole('navigation', { name: '主导航', exact: true }).getByText('办事').click()
  await expect(page).toHaveURL(/\/procedures$/)
  await page.setViewportSize({ width: 375, height: 812 })
  const fallback = page.locator('.shell-dock-fallback')
  await expect(fallback.getByRole('link')).toHaveCount(4)
  const failed = page.waitForEvent('requestfailed', request => request.url().endsWith('/' + chunk))
  release()
  await failed
  const mapLink = fallback.getByRole('link', { name: '地图' })
  await expect(mapLink).toHaveAttribute('href', '/map')
  for (const modifier of ['Control', 'Meta'] as const) {
    const prevented = page.evaluate(() => new Promise<boolean>(resolve => {
      window.addEventListener('click', event => {
        resolve(event.defaultPrevented)
        event.preventDefault()
      }, { once: true })
    }))
    await mapLink.click({ modifiers: [modifier] })
    expect(await prevented).toBe(false)
  }
  await mapLink.click()
  await expect(page).toHaveURL(/\/map$/)
  const overview = page.getByRole('button', { name: '展开我的地图' })
  const dialog = page.locator('.map-sheet-fallback')
  const checkDialog = async (height: number) => {
    await expect(dialog).toBeVisible()
    await expect(dialog).toHaveCSS('width', '375px')
    await expect(dialog).toHaveCSS('height', height + 'px')
    const credits = page.locator('.maplibregl-ctrl-bottom-left')
    await expect(credits).toBeVisible()
    await expect.poll(() => credits.evaluate(el =>
      Math.round(document.querySelector('dialog')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom)
    )).toBe(8)
  }
  await overview.click()
  await checkDialog(352)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(overview).toBeFocused()
  await overview.click()
  await page.getByRole('button', { name: '查看校外公交实时查询' }).click()
  await checkDialog(400)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveAttribute('data-view', 'sections')
  await checkDialog(352)
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(overview).toBeFocused()
  const settings = page.getByRole('button', { name: '打开地图显示设置' })
  await settings.click()
  await checkDialog(540)
  await page.keyboard.press('Escape')
  await expect(settings).toBeFocused()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(page.locator('.shell-dock-root')).toHaveCount(0)
  await page.getByRole('button', { name: '地图显示设置', exact: true }).click()
  const style = page.getByRole('combobox', { name: '地图样式' })
  await expect(style).toBeVisible()
  await expect(style.locator('option')).toHaveText(['标准地图', '卫星地图'])
  await page.keyboard.press('Escape')
  const notices = page.getByRole('button', { name: '查看公告' })
  await notices.click()
  await expect(page.locator('.notice-list')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(notices).toBeFocused()
  const theme = page.locator('.theme-toggle-root select')
  await theme.selectOption('dark')
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.getByRole('button', { name: '更多操作' }).click()
  await expect(page.getByText('分享当前页面', { exact: true })).toBeVisible()
})

test('从主地图拖动把手切档，收起后可以再次进入校车面板', async ({ page }) => {
  test.skip(!isNarrow(page.viewportSize()?.width))
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/map')
  await page.getByRole('button', { name: '展开我的地图' }).click()
  const handle = page.locator('.glass-sheet-handle')
  const map = page.locator('.map-workspace')
  await expect(handle).toBeVisible()
  await expect(map).toHaveAttribute('data-sheet-state', 'half')
  const drag = async (y: number) => {
    const box = (await handle.boundingBox())!
    const x = box.x + box.width / 2
    await page.mouse.move(x, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(x, y, { steps: 20 })
    await page.mouse.up()
  }
  await drag(130)
  await expect(map).toHaveAttribute('data-sheet-state', 'expanded')
  await drag(808)
  await expect(map).toHaveAttribute('data-sheet-state', 'collapsed')
  await page.getByRole('button', { name: '打开叮叮车' }).click()
  await expect(page.locator('.map-native-sheet[data-view="bus"]')).toBeVisible()
  await page.getByRole('button', { name: '收起叮叮车面板' }).click()
  await expect(map).toHaveAttribute('data-sheet-state', 'collapsed')
})

test('单行导航切换路由，搜索焦点环在胶囊外层，展开后移出焦点', async ({ page }) => {
  test.skip(!isNarrow(page.viewportSize()?.width))
  await page.goto('/checklist')
  const dock = page.getByRole('navigation', { name: '移动端主导航' })
  await expect(dock).toBeVisible()
  const height = (await dock.boundingBox())!.height
  expect(height).toBe(56)
  await dock.getByRole('button', { name: '地图' }).click()
  await expect(page).toHaveURL(/\/map(?:\?|$)/)
  const search = dock.getByRole('button', { name: '搜索地图' })
  await expect(search).toBeVisible()
  expect((await dock.boundingBox())!.height).toBe(height)
  await search.click()
  const input = page.getByLabel('搜索地点', { exact: true })
  await expect(input).toBeFocused()
  await expect(input).toHaveCSS('outline-style', 'none')
  await expect(page.locator('.shell-dock-search')).toHaveCSS('outline-style', 'solid')
  await page.setViewportSize({ width: 375, height: 440 })
  await expect(input).toBeInViewport({ ratio: 1 })
  expect((await input.boundingBox())!.y).toBeLessThan(120)
  await input.fill('图书馆')
  await expect(page.getByRole('listbox', { name: '地点建议' }).getByText('图书馆').first()).toBeVisible()
  const panel = page.getByRole('button', { name: '拉起点位面板' })
  await panel.click()
  await expect(page.locator('.map-workspace')).toHaveAttribute('data-sheet-state', 'half')
  await expect(page.locator('.glass-sheet-title')).toHaveText('搜索结果')
  await page.locator('.glass-sheet-handle').click()
  await expect(page.locator('.map-workspace')).toHaveAttribute('data-sheet-state', 'expanded')
  await expect(page.locator('.shell-dock-root')).toHaveAttribute('inert', '')
  await expect(panel).toHaveCount(0)
  expect(await page.locator('.shell-dock-root').evaluate(el => el.contains(document.activeElement))).toBe(false)
})

test('搜索页可点当前地图标签返回地图，拖动透镜可切换到办事', async ({ page }) => {
  test.skip(!isNarrow(page.viewportSize()?.width))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/search')
  const dock = page.getByRole('navigation', { name: '移动端主导航' })
  const map = dock.getByRole('button', { name: '地图', exact: true })
  await expect(map).toHaveAttribute('aria-current', 'page')
  await map.click()
  await expect(page).toHaveURL(/\/map$/)
  await expect(dock.getByRole('button', { name: '搜索地图' })).toBeVisible()
  const from = (await map.boundingBox())!
  const to = (await dock.getByRole('button', { name: '办事' }).boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 })
  await expect(dock.locator('.bar-track')).toHaveAttribute('data-glass-preview', 'procedures')
  await expect.poll(() => dock.locator('.bar-lens').evaluate(el => Number(getComputedStyle(el).opacity))).toBeGreaterThan(0)
  await page.mouse.up()
  await expect(page).toHaveURL(/\/procedures$/)
})

test('版权、浮钮和统计不压在地图导航下', async ({ page }) => {
  test.skip(!isNarrow(page.viewportSize()?.width))
  await page.goto('/map')
  const dock = page.locator('.glass-tab-bar')
  await expect(dock).toBeVisible()
  const categories = page.locator('.map-category-scroll')
  await expect(categories).toBeVisible()
  expect(await categories.evaluate(el => {
    const right = el.getBoundingClientRect().right
    return [...el.children].filter(child => child.getBoundingClientRect().left < right - 0.5)
      .map(child => child.getBoundingClientRect().right <= right)
  })).toEqual([true, true, true, true])
  const map = page.locator('.maplibregl-canvas')
  await expect(map).toBeVisible()
  expect((await map.boundingBox())!.y).toBe(0)
  expect(await map.evaluate(el => document.elementsFromPoint(2, 4).includes(el))).toBe(true)
  const top = (await dock.boundingBox())!.y
  const bus = page.getByRole('button', { name: '打开叮叮车' })
  const locate = page.getByRole('button', { name: '开启实时定位' })
  await expect(bus).toBeVisible()
  await expect(locate).toBeVisible()
  const [busBox, locateBox] = await Promise.all([bus.boundingBox(), locate.boundingBox()])
  expect(locateBox!.y + locateBox!.height).toBeLessThan(busBox!.y)
  expect(top - busBox!.y - busBox!.height).toBeCloseTo(8, 0)
  const creditBox = (await page.locator('.maplibregl-ctrl-bottom-left').boundingBox())!
  expect(top - creditBox.y - creditBox.height).toBeCloseTo(8, 0)
  expect(creditBox.height).toBeLessThanOrEqual(44)
  const active = page.locator('.map-category-scroll [aria-pressed=true]')
  const tab = page.locator('.glass-tab-bar button[aria-current=page]')
  for (const palette of THEME_PALETTE_IDS) {
    await page.evaluate(value => { document.documentElement.dataset.palette = value }, palette)
    const color = await page.evaluate(() => {
      const node = document.createElement('span')
      node.style.color = 'var(--color-green-700)'
      document.body.append(node)
      const value = getComputedStyle(node).color
      node.remove()
      return value
    })
    await expect(tab).toHaveCSS('color', color)
    await expect(active).toHaveCSS('color', color)
  }
  const credits = page.locator('.amap-logo, .amap-copyright, .maplibregl-ctrl-attrib, .maplibregl-ctrl-scale')
  await expect(credits.first()).toBeVisible()
  for (const el of await credits.all()) {
    expect(await el.evaluate(node => node.getBoundingClientRect().bottom)).toBeLessThan(top)
  }
  await expect(page.getByText(/人看过/)).not.toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true)
  await page.getByRole('button', { name: '打开地图显示设置' }).click()
  const settings = page.locator('#map-display-settings-panel')
  await expect(settings).toContainText(/高德|参考底图/)
  await expect(page.locator('.glass-sheet-surface[data-glass-ready]')).toBeVisible()
  const style = settings.getByRole('combobox', { name: '地图样式' })
  await expect(style).toContainText('标准地图')
  await style.click()
  await expect(page.getByRole('option', { name: '卫星地图' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(style).toBeFocused()
  expect(await settings.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
})

test('每块玻璃采样时只跳过自己的直属容器，避免重复绘制图标', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  await page.addInitScript(() => {
    // 记录采样器实际命中的选择器，保留浏览器原生匹配结果。
    const matches = Element.prototype.matches
    Element.prototype.matches = function (selector) {
      const hit = matches.call(this, selector)
      if (hit && selector.includes('[data-surface-id=') && !this.hasAttribute('data-sampled-except')) {
        this.setAttribute('data-sampled-except', selector)
      }
      return hit
    }
  })
  await page.goto('/map')
  const hosts = page.locator('.brand-island, .header-tools, .map-mode, .map-rail, .map-zoom-dock')
  await expect(hosts.locator(':scope > .liquid-surface[data-glass-ready]')).toHaveCount(5)
  for (const host of await hosts.all()) {
    const id = await host.locator(':scope > .liquid-surface').getAttribute('data-surface-id')
    expect(id).toMatch(/^[\w-]+$/)
    const selector = `:has(> [data-surface-id="${id}"])`
    await expect(host).toHaveAttribute('data-sampled-except', selector)
    await expect(page.locator(selector)).toHaveCount(1)
  }
})

test('真实 WebGL2 上下文只给高德和 MapLibre 地图保留绘制缓冲', async ({ page }) => {
  await page.goto('/map')
  await expect(page.locator('.maplibregl-canvas')).toBeVisible()
  const buffers = await page.evaluate(() => {
    const container = document.createElement('div')
    container.className = 'amap-container'
    document.body.append(container)
    const attributes = [container, document.body, null].map((parent) => {
      const canvas = document.createElement('canvas')
      parent?.append(canvas)
      const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: false })
      const preserve = gl?.getContextAttributes()?.preserveDrawingBuffer
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
      canvas.remove()
      return preserve
    })
    container.remove()
    const map = document.querySelector<HTMLCanvasElement>('.maplibregl-canvas')!
    return [...attributes, map.getContext('webgl2')?.getContextAttributes()?.preserveDrawingBuffer]
  })
  expect(buffers).toEqual([true, false, false, true])
})

test('窄屏底栏为 4 槽，/map 顶栏右侧为「外观 + 显示设置 + 我的（最右）」且零重叠', async ({ page }) => {
  test.skip(!isNarrow(page.viewportSize()?.width), '移动端顶栏精简布局只在窄屏断点以下验证')

  await page.goto('/map')
  const categories = (await page.locator('.map-categories').boundingBox())!
  const zoom = page.locator('.map-zoom-dock')
  await expect(zoom).toBeVisible()
  expect((await zoom.boundingBox())!.y).toBeGreaterThan(categories.y + categories.height)
  const dockLinks = page.locator('.glass-tab-bar .bar-item')
  await expect(dockLinks).toHaveText(['首页', '地图', '办事', '生活'])
  await expect(dockLinks.nth(1)).toHaveAttribute('aria-current', 'page')

  const actions = page.locator('header [data-map-header-actions="compact"]')
  await expect(actions).toHaveCount(1)
  const visibleControls = actions.locator('a, button').filter({ visible: true })
  await expect(visibleControls).toHaveCount(3)

  const brand = page.locator('header a[aria-label="迎新指南首页"]')
  const themeBtn = actions.getByRole('combobox', { name: /^外观主题/ })
  const settingsBtn = actions.locator('button[aria-label="打开地图显示设置"]')
  const accountLink = actions.locator('a[aria-label^="我的（"]')

  const [brandBox, themeBox, settingsBox, accountBox] = await Promise.all([
    brand.boundingBox(),
    themeBtn.boundingBox(),
    settingsBtn.boundingBox(),
    accountLink.boundingBox()
  ])
  expect(brandBox).not.toBeNull()
  expect(themeBox).not.toBeNull()
  expect(settingsBox).not.toBeNull()
  expect(accountBox).not.toBeNull()

  for (const [label, box] of [['外观', themeBox!], ['显示设置', settingsBox!], ['我的', accountBox!]] as const) {
    expect(box.width, `${label}按钮宽至少 40px`).toBeGreaterThanOrEqual(39.5)
    expect(box.height, `${label}按钮高至少 40px`).toBeGreaterThanOrEqual(39.5)
  }
  expect(brandBox!.x + brandBox!.width, '品牌区与右侧按钮不得重叠').toBeLessThanOrEqual(themeBox!.x)
  expect(themeBox!.x + themeBox!.width, '外观应在显示设置左侧且不重叠').toBeLessThanOrEqual(settingsBox!.x + 0.5)
  expect(settingsBox!.x + settingsBox!.width, '显示设置应在我的左侧且不重叠').toBeLessThanOrEqual(accountBox!.x + 0.5)

  // 点击右上角「我的」可直达登录或个人中心，并在个人/账号页族保持 aria-current="page"
  await accountLink.click()
  await expect(page).toHaveURL(/\/(?:login|me)(?:\?.*)?$/)
  const currentAccount = page.locator('header a[aria-label^="我的（"]')
  await expect(currentAccount).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.glass-tab-bar button[aria-current="page"]')).toHaveCount(0)
})

test('桌面地图选择器在气泡内独立选站与关闭', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  const stops = ['南门', '图书馆', '体育馆'].map((siteName, i) => ({
    siteId: String(i), siteName, lng: 118.612 + i * 0.001, lat: 25.046, isOrigin: i === 0, isDestination: i === 2
  }))
  await page.route('**' + BUS_POSITIONS_API_PATH + '*', route => route.fulfill({
    json: {
      coordinateSystem: 'GCJ02', fetchedAt: new Date().toISOString(), buses: [],
      routes: [{ routeId: 'campus', routeName: '校内线', isBack: false, stops }]
    }
  }))
  await page.goto('/map')
  const settings = page.getByRole('button', { name: '地图显示设置', exact: true })
  await expect(settings).toHaveAttribute('data-glass-host', '')
  await expect(page.locator('.map-sidebar [aria-label="地点分类"] button')).toHaveCount(8)
  const list = page.locator('.map-place-list')
  expect(await list.evaluate(el => el.offsetWidth - el.clientWidth)).toBeLessThanOrEqual(6)
  expect(await list.evaluate(el => getComputedStyle(el, '::-webkit-scrollbar-button').display)).toBe('none')
  await settings.click()
  await expect(settings.locator('.iconify')).toHaveCSS('opacity', '1')
  await expect(settings).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  for (const selector of ['.map-place-list', '#map-display-settings-panel > div']) {
    const scroller = page.locator(selector).first()
    await expect(scroller).toBeVisible()
    expect(await scroller.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  }
  const size = page.getByRole('combobox', { name: '文字大小' })
  await size.click()
  await page.getByRole('option', { name: '大', exact: true }).click()
  await expect(size).toContainText('大')
  await page.keyboard.press('Escape')
  await expect(settings).toBeFocused()
  const bus = page.getByRole('button', { name: '展开校车线路总览' })
  await bus.click()
  await page.locator('[data-glass-popup] summary').filter({ hasText: '两站查询' }).click()
  expect(await page.locator('.map-popup').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  for (const [label, stop] of [['起点', '图书馆'], ['终点', '南门']] as const) {
    const select = page.getByRole('combobox', { name: label })
    await select.click()
    await page.getByRole('option', { name: stop }).click()
    await expect(select).toContainText(stop)
    await select.click()
    await page.keyboard.press('Escape')
    await expect(select).toBeFocused()
  }
  await page.keyboard.press('Escape')
  await expect(bus).toBeFocused()
})

test('校外公交气泡支持收起、重新打开和焦点归还', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  await page.goto('/map')
  await page.getByRole('button', { name: '显示 K2 / K6 校外公交线路' }).click()
  const trigger = page.getByRole('button', { name: '公交线路', exact: true })
  const panel = page.locator('[data-glass-popup] [aria-label="校外公交线路"]')
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await trigger.click()
  await expect(panel).toBeVisible()
  await expect(panel.getByText('K6', { exact: true }).first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(trigger).toBeFocused()
})
