import { expect, test } from '@playwright/test'

const isNarrow = (width: number | null | undefined): boolean => (width ?? 0) < 768

test('单行导航切换路由，地图搜索原位展开，抽屉展开后移出焦点', async ({ page }) => {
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
  await expect(page.getByLabel('搜索地点', { exact: true })).toBeFocused()
  const panel = page.getByRole('button', { name: '拉起点位面板' })
  await panel.click()
  await expect(page.locator('.map-workspace')).toHaveAttribute('data-sheet-state', 'half')
  await panel.click()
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
  expect(busBox!.y + busBox!.height).toBeLessThan(top)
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
  await expect(settings.locator('.liquid-surface')).toHaveAttribute('data-glass-ready', '')
  expect(await settings.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
})

test('真实 WebGL2 上下文只在高德容器内保留绘制缓冲', async ({ page }) => {
  await page.goto('/map')
  await expect(page.locator('.maplibregl-canvas')).toBeVisible()
  const buffers = await page.evaluate(() => {
    const container = document.createElement('div')
    container.className = 'amap-container'
    document.body.append(container)
    const attributes = [container, document.body].map((parent) => {
      const canvas = document.createElement('canvas')
      parent.append(canvas)
      const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: false })
      const preserve = gl?.getContextAttributes()?.preserveDrawingBuffer
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
      canvas.remove()
      return preserve
    })
    container.remove()
    return attributes
  })
  expect(buffers).toEqual([true, false])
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
