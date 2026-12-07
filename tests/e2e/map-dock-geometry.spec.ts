import { expect, test } from '@playwright/test'

/**
 * T-033 底部 dock 的两态几何闸门（真浏览器，量 getBoundingClientRect）。
 *
 * 三条：顶栏 44px；其他页悬浮胶囊 52px；/map 合成块 100px（= 4 + 36 + 4 + 52）。
 * 两态互斥：/map 只有 .shell-dock--map，其他路由只有 .shell-dock。
 * Playwright 配置里 reducedMotion: 'reduce'，动效瞬切，量到的就是终态。
 * 桌面项目（≥768px）dock 整块 md:hidden，跳过。
 */
const isNarrow = (width: number | null | undefined): boolean => (width ?? 0) < 768

test('其他页是 52px 悬浮胶囊，/map 是 100px 合成块，两态互斥且导航行高度一致', async ({ page }) => {
  test.skip(!isNarrow(page.viewportSize()?.width), 'dock 只在窄屏断点以下渲染')

  await page.goto('/checklist')
  const pill = page.locator('nav.shell-dock')
  await expect(pill).toHaveCount(1)
  const pillBox = await pill.boundingBox()
  expect(pillBox?.height ?? 0, '其他页胶囊高 52px').toBeCloseTo(52, 0)
  expect(await page.locator('nav.shell-dock--map').count(), '/map 合成块不该出现').toBe(0)
  // 其他页没有搜索行（合成块才长搜索行）
  expect(await page.locator('nav.shell-dock .shell-dock-search').count(), '其他页不该有搜索行').toBe(0)

  const headerBox = await page.locator('header').first().boundingBox()
  expect(headerBox?.height ?? 0, '顶栏 44px').toBeCloseTo(44, 0)

  await page.goto('/map')
  const block = page.locator('nav.shell-dock--map')
  await expect(block).toHaveCount(1)
  // T-033 R4：dock 不再挂 WebGL 玻璃层（错采样会画出深灰带）
  expect(await block.evaluate(el => el.querySelector('.shell-dock-glass') === null), 'dock 里不该有折射画布').toBe(true)
  expect(await block.evaluate(el => el.classList.contains('shell-dock--glass')), 'dock 不该挂玻璃类').toBe(false)
  const blockBox = await block.boundingBox()
  expect(blockBox?.height ?? 0, '/map 合成块高 100px').toBeCloseTo(100, 0)
  expect(await page.locator('nav.shell-dock:not(.shell-dock--map)').count(), '胶囊不该同时出现').toBe(0)

  const mapHeaderBox = await page.locator('header').first().boundingBox()
  expect(mapHeaderBox?.height ?? 0, '地图页顶栏同为 44px').toBeCloseTo(44, 0)

  // 导航行两态一致：都是 52px（A3 零位移的几何前提）
  const navRow = await block.locator('.shell-dock-nav').boundingBox()
  expect(navRow?.height ?? 0, '合成块里的导航行仍 52px').toBeCloseTo(52, 0)

  // 搜索行 40px：只在 /map 出现
  const searchRow = await block.locator('.shell-dock-search').boundingBox()
  expect(searchRow?.height ?? 0, '搜索行 36px').toBeCloseTo(36, 0)
})

test('浮层让位量与合成块实际高度一致（不多留空档）', async ({ page }) => {
  test.skip(!isNarrow(page.viewportSize()?.width), 'dock 只在窄屏断点以下渲染')

  await page.goto('/map')
  const block = page.locator('nav.shell-dock--map')
  await expect(block).toHaveCount(1)
  const blockBox = await block.boundingBox()
  expect(blockBox).not.toBeNull()

  // 用与页面浮层相同的表达式量一条基准线：底边距 = nav + inset + extra
  const reserved = await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.cssText = 'position:fixed;bottom:calc(var(--mobile-nav-height) + var(--mobile-dock-inset) + var(--mobile-dock-extra, 0rem));left:0;width:1px;height:1px'
    document.body.append(probe)
    const y = probe.getBoundingClientRect().top
    probe.remove()
    return y
  })

  const dockTop = blockBox!.y
  const gap = dockTop - reserved
  expect(gap, `浮层基准线应紧贴 dock 上沿（dockTop=${dockTop}, reserved=${reserved}）`).toBeGreaterThanOrEqual(0)
  expect(gap, `让位量不该多留空档（dockTop=${dockTop}, reserved=${reserved}）`).toBeLessThanOrEqual(12)
})

test('窄屏底栏为 4 槽，/map 顶栏右侧为「外观 + 显示设置 + 我的（最右）」且零重叠', async ({ page }) => {
  test.skip(!isNarrow(page.viewportSize()?.width), '移动端顶栏精简布局只在窄屏断点以下验证')

  await page.goto('/map')
  const dockLinks = page.locator('nav.shell-dock--map .shell-dock-nav a')
  await expect(dockLinks).toHaveCount(4)
  const hrefs = await dockLinks.evaluateAll(nodes => nodes.map(node => node.getAttribute('href')))
  expect(hrefs).toEqual(['/', '/map', '/procedures', '/guides'])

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
  await expect(page.locator('nav.shell-dock .shell-dock-nav a[aria-current="page"]')).toHaveCount(0)
})
