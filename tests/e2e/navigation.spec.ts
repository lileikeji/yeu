import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Router } from 'vue-router'

/**
 * 一级导航与页面族的映射闸门（纯静态解析，不启动服务、不需要构建产物）。
 *
 * 断言三件事：
 * 1. 13 个页面族 → 一级项的映射与约定一致；
 * 2. 桌面 6 项 / 窄屏 4 项，窄屏缺「热点」时靠 sectionFallbacks 回落，「我的」族由顶栏右上角承接；
 * 3. 页头窄屏两行布局，分段器不再绝对定位居中（360px 重叠 34px 的根因）。
 */

const LAYOUT_PATH = 'app/layouts/default.vue'
const layoutSource = readFileSync(LAYOUT_PATH, 'utf8')

const tabsSource = readFileSync('app/components/ShellTabBar.vue', 'utf8')
const dockSource = readFileSync('app/components/ShellDock.vue', 'utf8')

function arrayBody(name: string): string {
  const match = layoutSource.match(new RegExp(`const ${name}[^=]*=\\s*\\[([\\s\\S]*?)\\n\\]`))
  if (!match) throw new Error(`${LAYOUT_PATH} 里找不到 ${name} 数组`)
  return match[1]
}

interface NavItem {
  key: string
  label: string
  to: string
}

function parseNavigation(name: string): NavItem[] {
  return [...arrayBody(name).matchAll(/\{ key: '([^']+)', label: '([^']+)', to: '([^']+)'/g)]
    .map(match => ({ key: match[1]!, label: match[2]!, to: match[3]! }))
}

function parseSections(): Array<{ prefix: string, key: string }> {
  return [...arrayBody('navigationSections').matchAll(/\{ prefix: '([^']+)', key: '([^']+)' \}/g)]
    .map(match => ({ prefix: match[1]!, key: match[2]! }))
}

function parseFallbacks(): Record<string, string> {
  const match = layoutSource.match(/const sectionFallbacks[^=]*=\s*\{([\s\S]*?)\n\}/)
  if (!match) throw new Error(`${LAYOUT_PATH} 里找不到 sectionFallbacks`)
  return Object.fromEntries([...match[1]!.matchAll(/(\w+): '(\w+)'/g)].map(item => [item[1]!, item[2]!]))
}

const desktop = parseNavigation('desktopNavigation')
const mobile = parseNavigation('mobileNavigation')
const sections = parseSections()
const fallbacks = parseFallbacks()

/** 13 个页面族 → 期望的一级项。 */
const EXPECTED_SECTION_KEYS: Record<string, string> = {
  '/checklist': 'procedures',
  '/clubs': 'life',
  '/transport': 'life',
  '/campus': 'life',
  '/dorms': 'life',
  '/nearby': 'map',
  '/search': 'map',
  '/me': 'me',
  '/panorama': 'map',
  '/student-rules': 'hot',
  '/sources': 'me',
  '/feedback': 'me',
  '/guides': 'life'
}

/** 与 default.vue 的 matchesSectionPath / resolveActiveKey 同构的镜像实现。 */
function matchesSectionPath(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`)
}

function resolveActiveKey(navKeys: string[], pathname: string): string | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  const section = sections.find(entry => matchesSectionPath(path, entry.prefix))
  if (!section) return null
  if (navKeys.includes(section.key)) return section.key
  return fallbacks[section.key] ?? null
}

test('13 个页面族 → 一级项的映射与约定一致', () => {
  const actual = Object.fromEntries(
    Object.keys(EXPECTED_SECTION_KEYS).map(family => [family, sections.find(entry => entry.prefix === family)?.key ?? null])
  )
  expect(actual).toEqual(EXPECTED_SECTION_KEYS)
})

test('选中判断实现与断言镜像一致', () => {
  expect(layoutSource).toContain('path === prefix || path.startsWith(`${prefix}/`)')
  expect(layoutSource).toContain('/\\/+$/')
})

test('一级项固定：桌面 6 项、窄屏 4 项，/transport 与 /discover 不在一级项里', () => {
  expect(desktop.map(item => item.to)).toEqual(['/', '/map', '/procedures', '/guides', '/hot', '/me'])
  expect(mobile.map(item => item.to)).toEqual(['/', '/map', '/procedures', '/guides'])
  const desktopRoutes = desktop.map(item => item.to)
  const mobileRoutes = mobile.map(item => item.to)
  // 桌面保留「热点」(/hot) 与「我的」(/me)；窄屏底栏保留 4 项主流程，「我的」移至顶栏右上角。
  expect(desktopRoutes, '/hot 是桌面一级项').toContain('/hot')
  expect(mobileRoutes, '窄屏不放 /hot').not.toContain('/hot')
  expect(mobileRoutes, '窄屏底栏不放 /me').not.toContain('/me')
  for (const route of ['/transport', '/discover', '/campus']) {
    expect(desktopRoutes, `${route} 不应是一级项`).not.toContain(route)
    expect(mobileRoutes, `${route} 不应是一级项`).not.toContain(route)
  }
})

test('窄屏页面族全部有选中承接（主流程落底栏，账号族落顶栏右上角）', () => {
  const mobileKeys = mobile.map(item => item.key)
  const accountFamilies = new Set(['/me', '/feedback', '/sources'])
  const unresolved = Object.keys(EXPECTED_SECTION_KEYS)
    .filter(family => !accountFamilies.has(family))
    .map(family => ({ family, key: resolveActiveKey(mobileKeys, family) }))
    .filter(entry => entry.key === null || !mobileKeys.includes(entry.key))
  expect(unresolved, `窄屏底栏没有选中项：${JSON.stringify(unresolved)}`).toEqual([])
  expect(resolveActiveKey(mobileKeys, '/campus')).toBe('life')
  expect(resolveActiveKey(mobileKeys, '/student-rules')).toBe('life')
  expect(resolveActiveKey(mobileKeys, '/hot')).toBe('life')
  // 账号族页面不再误亮底栏，改由顶栏右上角「我的」按钮挂载 aria-current="page"
  for (const route of ['/me', '/login', '/feedback', '/sources']) {
    expect(resolveActiveKey(mobileKeys, route), `${route} 不应误亮底栏`).toBeNull()
    expect(sections.find(entry => matchesSectionPath(route, entry.prefix))?.key, `${route} 应归属 me 页族`).toBe('me')
  }
})

test('桌面页面族全部有选中项', () => {
  const desktopKeys = desktop.map(item => item.key)
  const unresolved = Object.keys(EXPECTED_SECTION_KEYS)
    .map(family => ({ family, key: resolveActiveKey(desktopKeys, family) }))
    .filter(entry => entry.key === null || !desktopKeys.includes(entry.key))
  expect(unresolved, `桌面没有选中项：${JSON.stringify(unresolved)}`).toEqual([])
  expect(resolveActiveKey(desktopKeys, '/campus')).toBe('life')
  expect(resolveActiveKey(desktopKeys, '/student-rules')).toBe('hot')
  expect(resolveActiveKey(desktopKeys, '/hot')).toBe('hot')
})

test('二级路径、尾斜杠与相近路径都落在正确一级项', () => {
  const desktopKeys = desktop.map(item => item.key)
  expect(resolveActiveKey(desktopKeys, '/')).toBe('home')
  expect(resolveActiveKey(desktopKeys, '/guides/clubs')).toBe('life')
  expect(resolveActiveKey(desktopKeys, '/clubs/music-association')).toBe('life')
  expect(resolveActiveKey(desktopKeys, '/search')).toBe('map')
  expect(resolveActiveKey(desktopKeys, '/map/poi/3')).toBe('map')
  expect(resolveActiveKey(desktopKeys, '/me')).toBe('me')
  expect(resolveActiveKey(desktopKeys, '/feedback')).toBe('me')
  expect(resolveActiveKey(desktopKeys, '/mex')).toBeNull()
  expect(resolveActiveKey(desktopKeys, '/sources-legacy')).toBeNull()
})

test('导航 key 都在 NavigationKey 联合类型内', () => {
  const union = layoutSource.match(/type NavigationKey = ([^\n]+)/)?.[1] ?? ''
  const keys = [...union.matchAll(/'(\w+)'/g)].map(match => match[1]!)
  expect(keys.sort()).toEqual(['home', 'hot', 'life', 'map', 'me', 'procedures'])
  for (const item of [...desktop, ...mobile]) expect(keys).toContain(item.key)
  for (const section of sections) expect(keys).toContain(section.key)
  for (const key of Object.keys(fallbacks)) expect(keys).toContain(key)
})

test('窄屏底栏 4 列，底栏与顶栏账号入口都用 aria-current', () => {
  expect(tabsSource).toContain('<GlassTabBar')
  expect(tabsSource).toContain(':model-value="pendingKey ?? activeKey ?? null"')
  expect(dockSource).toContain('<ShellTabBar')
  expect(layoutSource).toContain(':items="desktopNavigation"')
  expect(layoutSource).toContain(':active-key="activeDesktopKey"')
  expect(layoutSource).toContain(':items="mobileNavigation"')
  expect(layoutSource).toContain('label="移动端主导航"')
  expect(layoutSource).toContain(':to="isAuthenticated ? \'/me\' : \'/login\'"')
  expect(layoutSource).toContain(':aria-label="isAuthenticated ? \'我的（个人中心）\' : \'我的（登录）\'"')
  expect(layoutSource).toContain(':aria-current="isMeSection ? \'page\' : undefined"')
})

test('窄屏首页使用单行顶栏并保留模式切换', () => {
  expect(layoutSource).toContain('切换到简洁首页')
  expect(readFileSync('app/pages/index.vue', 'utf8')).toContain('aria-label="首页显示模式"')
  expect(layoutSource).not.toContain('aria-label="首页显示模式"')
  expect(layoutSource).not.toMatch(/app-header-shell[^"]*flex-wrap/)
})

test('桌面三岛独立悬浮，跨路由主导航保持居中', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 768)
  await page.goto('/map')
  const bar = page.locator('.desktop-navigation .glass-tab-bar')
  await expect(bar).toBeVisible()
  await expect(page.locator('.app-header-shell > .liquid-surface')).toHaveCount(0)
  const initial = (await bar.boundingBox())!
  for (const [name, path] of [['首页', '/'], ['办事', '/procedures'], ['生活', '/guides'], ['热点', '/hot'], ['地图', '/map']] as const) {
    await bar.getByText(name, { exact: true }).click()
    await expect(page).toHaveURL(path)
    const box = (await bar.boundingBox())!
    expect(Math.abs(box.x - initial.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(box.x + box.width / 2 - page.viewportSize()!.width / 2)).toBeLessThanOrEqual(1)
  }
})

test('窄屏非首页保留分享入口，地图仍使用紧凑工具栏', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 768)
  for (const width of [375, 700]) {
    await page.setViewportSize({ width, height: 812 })
    for (const path of ['/feedback', '/map']) {
      await page.goto(path)
      const header = page.locator('.app-header-shell')
      if (path === '/feedback') {
        const menu = header.getByRole('button', { name: '打开菜单' })
        await expect(menu).toHaveAttribute('data-glass-host', '')
        await menu.click()
        await expect(page.getByRole('menuitem', { name: '分享当前页面' })).toBeVisible()
        await page.keyboard.press('Escape')
      } else {
        await expect(header.getByLabel('打开地图显示设置')).toBeVisible()
      }
      expect(await header.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
      const brand = (await header.locator('.brand-island').boundingBox())!
      const tools = (await header.locator('.header-tools').boundingBox())!
      expect(brand.x + brand.width).toBeLessThanOrEqual(tools.x)
      expect(Math.abs(brand.y + brand.height / 2 - tools.y - tools.height / 2)).toBeLessThan(1)
    }
  }
})

test('首页操作菜单可键盘关闭并切换模式', async ({ page }) => {
  const mobile = page.viewportSize()!.width < 768
  if (mobile) await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  const trigger = page.getByRole('button', { name: mobile ? '打开菜单' : '更多操作' })
  await expect(trigger).toHaveAttribute('data-glass-host', '')
  await trigger.press('Enter')
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  if (!mobile) {
    await trigger.click()
    await expect(menu).toBeVisible()
    await expect(menu.getByText(/切换到.*首页/)).toHaveCount(0)
    await page.keyboard.press('Escape')
    const modes = page.locator('[aria-label="首页显示模式"]')
    await modes.getByText('简洁').click()
    await expect(page.locator('.mhome__shell')).toBeHidden()
    await modes.getByText('完整').click()
    await expect(page.locator('.mhome__shell')).toBeVisible()
    return
  }
  await trigger.click()
  await menu.getByText('切换到简洁首页').click()
  await expect(page.locator('.mhome__shell')).toBeHidden()
  await trigger.click()
  await menu.getByText('切换到完整首页').click()
  await expect(page.locator('.mhome__shell')).toBeVisible()
})

test('桌面外观选择与公告列表支持 Escape 和焦点归还', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 768)
  await page.goto('/')
  const theme = page.getByRole('combobox', { name: /^外观主题/ })
  await expect(theme).toHaveAttribute('data-glass-host', '')
  await theme.click()
  await page.getByRole('option', { name: '深色' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await theme.press('Enter')
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(theme).toBeFocused()
  const notices = page.getByRole('button', { name: '查看公告' })
  await notices.click()
  const list = page.locator('[data-glass-popup] .notice-list')
  await expect(list).toBeVisible()
  expect(await list.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  await expect(notices.locator('.iconify')).toHaveCSS('opacity', '1')
  await page.keyboard.press('Escape')
  await expect(notices).toBeFocused()
})

test('延迟导航期间玻璃标签不回弹', async ({ page }) => {
  await page.goto('/')
  const nav = page.locator('.glass-tab-bar:visible')
  const target = nav.getByText('地图', { exact: true })
  await expect(target).toBeVisible()
  await page.evaluate(() => {
    const root = document.getElementById('__nuxt') as HTMLElement & {
      __vue_app__: { config: { globalProperties: { $router: Router } } }
    }
    root.__vue_app__.config.globalProperties.$router.beforeEach(() => new Promise<void>(resolve => setTimeout(resolve, 250)))
  })
  await nav.evaluate(el => {
    const record = () => {
      const active = el.querySelector('[aria-current="page"]')?.textContent?.trim()
      if (active) el.dataset.timeline = (el.dataset.timeline ?? '') + active + ','
    }
    new MutationObserver(record).observe(el, { subtree: true, attributeFilter: ['aria-current'] })
  })
  await target.click()
  await page.waitForTimeout(150)
  await expect(nav.locator('[aria-current="page"]')).toHaveText('地图', { timeout: 60 })
  await expect(page).toHaveURL(/\/map$/)
  await expect(nav.locator('[aria-current="page"]')).toHaveText('地图')
  expect(await nav.getAttribute('data-timeline')).toMatch(/^(地图,)+$/)
})

test('取消和重定向恢复实际栏目，快速连点只保留最后一次导航', async ({ page }) => {
  await page.goto('/')
  const nav = page.locator('.glass-tab-bar:visible')
  const current = nav.locator('[aria-current="page"]')
  const click = (label: string) => nav.getByText(label, { exact: true }).click()
  await expect(current).toHaveText('首页')
  await page.evaluate(() => {
    const root = document.getElementById('__nuxt') as HTMLElement & {
      __vue_app__: { config: { globalProperties: { $router: Router } } }
    }
    const router = root.__vue_app__.config.globalProperties.$router
    const wait = (name: string) => new Promise<void>(resolve => {
      root.dataset.guard = name
      window.addEventListener(name, () => resolve(), { once: true })
    })
    let attempts = 0
    router.beforeEach(async to => {
      if (to.path === '/map') {
        if (++attempts === 1) {
          await wait('cancel')
          return false
        }
        if (attempts === 2) return '/guides'
        await wait('first')
      }
      if (to.path === '/procedures') await wait('last')
    })
    router.afterEach((to, _, failure) => {
      if (failure && to.path === '/map' && attempts === 3) root.dataset.cancelled = 'true'
    })
  })
  const release = (name: string) => page.evaluate(event => window.dispatchEvent(new Event(event)), name)
  const root = page.locator('#__nuxt')
  await click('地图')
  await expect(root).toHaveAttribute('data-guard', 'cancel')
  await expect(current).toHaveText('地图')
  await release('cancel')
  await expect(current).toHaveText('首页')
  await expect(page).toHaveURL('/')
  await click('地图')
  await expect(page).toHaveURL('/guides')
  await expect(current).toHaveText('生活')
  await click('地图')
  await expect(root).toHaveAttribute('data-guard', 'first')
  await click('办事')
  await expect(root).toHaveAttribute('data-guard', 'last')
  await release('first')
  await expect(root).toHaveAttribute('data-cancelled', 'true')
  await expect(current).toHaveText('办事')
  await release('last')
  await expect(page).toHaveURL('/procedures')
  await expect(current).toHaveText('办事')
})
