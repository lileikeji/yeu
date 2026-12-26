import { expect, test } from '@playwright/test'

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
  await expect(arrow).toBeVisible()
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
  const before = (await background.boundingBox())!
  expect(before.y).toBeGreaterThan(await credits.evaluate(el => el.getBoundingClientRect().bottom))
  expect(await scroll.evaluate(el => (el.scrollTop = el.scrollHeight, el.scrollTop))).toBeGreaterThan(0)
  expect((await background.boundingBox())!.y).toBeCloseTo(before.y, 0)
  await expect(settings.getByText('极小', { exact: true })).toBeInViewport({ ratio: 1 })
  await expect(settings.getByText(/人看过/)).toBeInViewport()
  expect((await button.boundingBox())!.height).toBe(64)
})

test('桌面导航、地图模式、工具栏与设置随主题变化，版权和缩放组互不遮挡', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  await page.goto('/map')
  await expect(page.locator('.shell-dock-root')).toHaveCount(0)
  await expect(page.locator('.map-zoom-dock')).toBeVisible()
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
  await page.evaluate(() => { document.documentElement.dataset.palette = 'mist' })
  const current = page.locator('.app-header-shell nav [aria-current=page]')
  const color = await current.evaluate(el => getComputedStyle(el).color)
  for (const selector of ['.map-mode', '.map-sidebar', '#map-display-settings-panel']) {
    await expect(page.locator(selector + ' [aria-pressed=true]').first()).toHaveCSS('color', color)
  }
  await expect(page.locator('.map-rail [aria-expanded=true]')).toHaveCSS('color', color)
  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }]
  })
  await expect(page.locator('.app-header-shell .liquid-surface')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})

test('玻璃分包阻断时桌面导航和移动抽屉依然可用', async ({ page }) => {
  test.skip(isNarrow(page.viewportSize()?.width))
  const { readdirSync, readFileSync } = await import('node:fs')
  const bundle = '.output/public/_nuxt'
  const chunk = readdirSync(bundle).find(file =>
    file.endsWith('.js') && readFileSync(bundle + '/' + file, 'utf8').includes('as GlassTabBar'))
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
  await expect(page.locator('.shell-dock-root')).toHaveCount(0)
  await page.getByRole('navigation', { name: '主导航', exact: true }).getByText('办事').click()
  await expect(page).toHaveURL(/\/procedures$/)
  await page.setViewportSize({ width: 375, height: 812 })
  const fallback = page.locator('.shell-dock-fallback')
  await expect(fallback.getByRole('button')).toHaveCount(4)
  const failed = page.waitForEvent('requestfailed', request => request.url().endsWith('/' + chunk))
  release()
  await failed
  await fallback.getByRole('button', { name: '地图' }).click()
  await expect(page).toHaveURL(/\/map$/)
  await page.getByRole('button', { name: '展开我的地图' }).click()
  await expect(page.locator('.map-sheet-fallback')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.map-sheet-fallback')).toHaveCount(0)
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(page.locator('.shell-dock-root')).toHaveCount(0)
  await page.getByRole('button', { name: '地图显示设置', exact: true }).click()
  await expect(page.getByRole('button', { name: '卫星地图' })).toBeVisible()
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
  await expect(page.getByRole('region', { name: '地点建议' }).getByText('图书馆').first()).toBeVisible()
  const panel = page.getByRole('button', { name: '拉起点位面板' })
  await panel.click()
  await expect(page.locator('.map-workspace')).toHaveAttribute('data-sheet-state', 'half')
  await page.locator('.glass-sheet-handle').click()
  await expect(page.locator('.map-workspace')).toHaveAttribute('data-sheet-state', 'expanded')
  await expect(page.locator('.shell-dock-root')).toHaveAttribute('inert', '')
  await expect(panel).toHaveCount(0)
  expect(await page.locator('.shell-dock-root').evaluate(el => el.contains(document.activeElement))).toBe(false)
})

test('搜索页可点当前地图标签返回地图，拖动透镜可切换到办事', async ({ page }) => {
  test.skip(!isNarrow(page.viewportSize()?.width))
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
  for (const palette of ['mist', 'cream', 'berry', 'paper']) {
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
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('button', { name: '打开地图显示设置' }).click()
  const settings = page.locator('#map-display-settings-panel')
  await expect(settings).toContainText(/高德|参考底图/)
  await expect(page.locator('.glass-sheet-surface[data-glass-ready]')).toBeVisible()
  const selected = settings.getByRole('button', { name: '标准地图' })
  const inactive = settings.getByRole('button', { name: '卫星地图' })
  await expect(selected).toHaveAttribute('aria-pressed', 'true')
  await expect(selected).not.toHaveCSS('background-color', await inactive.evaluate(el => getComputedStyle(el).backgroundColor))
  expect(await settings.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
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
  const dockLinks = page.locator('.glass-tab-bar .bar-item')
  await expect(dockLinks).toHaveText(['首页', '地图', '办事', '生活'])
  await expect(dockLinks.nth(1)).toHaveAttribute('aria-current', 'page')

  const actions = page.locator('header [data-map-header-actions="compact"]')
  await expect(actions).toHaveCount(1)
  const visibleControls = actions.locator('a, button').filter({ visible: true })
  await expect(visibleControls).toHaveCount(3)

  const brand = page.locator('header a[aria-label="迎新指南首页"]')
  const themeBtn = actions.locator('button[aria-label^="外观主题"]')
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
