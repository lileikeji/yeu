import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'

const read = (path: string): string => readFileSync(resolve(path), 'utf8')

const css = read('app/assets/css/main.css')
const dock = read('app/components/ShellDock.vue')
const tabs = read('app/components/ShellTabBar.vue')
const layout = read('app/layouts/default.vue')
const mapPage = read('app/pages/map/index.vue')
const judgePage = read('app/pages/judge/index.vue')

test('底部浮钮让位：不得写死 bottom-20，评委台选手按钮按 dock 实际高度计算', () => {
  // 80px 是 dock 瘦身前的旧值，带安全区的机型会被 96px 的 dock 盖住。
  assert.doesNotMatch(judgePage, /bottom-20/)
  assert.doesNotMatch(read('app/components/MapBusRoutePanel.vue'), /bottom-20/)
  assert.doesNotMatch(read('app/components/MapTransitPanel.vue'), /bottom-20/)
  // 评委台是 layout: false、没有底栏，混进 dock 变量只会造成「看起来在躲一个不存在的底栏」。
  assert.doesNotMatch(judgePage, /--mobile-nav-height|--mobile-dock-inset|--mobile-dock-extra/)
  assert.match(judgePage, /bottom-\[calc\(env\(safe-area-inset-bottom\)\+4\.625rem\)\]/)
})

test('地图与其他页面共用单行导航，搜索与导航互斥', () => {
  assert.ok(dock.includes('<ShellTabBar'))
  assert.ok(dock.includes('v-show="!searching"'))
  assert.ok(layout.includes('<ShellTabBar'))
  assert.ok(tabs.includes('<GlassTabBar'))
  assert.ok(tabs.includes('lens="liquid"'))
  assert.match(layout, /<ShellDock\s+v-if="mobileShell"/)
  assert.match(tabs, /class="shell-dock-fallback"/)
  assert.match(tabs, /@update:model-value="selectTab"/)
  assert.match(dock, /@search="toggleSearch\(true\)"/)
  assert.match(dock, /v-if="isMapDock && searching"/)
  assert.match(dock, /height: var\(--mobile-nav-height\)/)
  assert.match(dock, /env\(safe-area-inset-bottom\)/)
  assert.match(css, /--mobile-nav-height: 3\.5rem;/)
  assert.match(layout, /<LiquidSurface v-if="mobileShell" :live="isMapPage"/)
})

test('搜索行定位钮：只渲染不持逻辑，aria-pressed 跟共享态、点击发 locate 命令', () => {
  assert.match(dock, /class="shell-search-locate"/)
  assert.match(dock, /:aria-pressed="dockTracking \? 'true' : 'false'"/)
  assert.match(dock, /:aria-label="dockTracking \? '停止实时定位' : '开启实时定位'"/)
  assert.match(dock, /:disabled="dockLocating"/)
  assert.match(dock, /i-lucide-locate-fixed/)
  // dock 只发命令：locate 交给页面执行
  assert.match(dock, /kind: 'locate', seq: dockCommand\.value\.seq \+ 1/)
  assert.match(dock, /'shell-dock-tracking'/)
  assert.match(dock, /'shell-dock-locating'/)
  // 页面执行侧：tracking 时关、否则开，并把两个 ref 回流给 dock
  assert.match(mapPage, /if \(kind === 'locate'\) \{/)
  assert.match(mapPage, /if \(tracking\.value\) toggleTracking\(\)/)
  assert.match(mapPage, /else locateUser\(\)/)
  assert.match(mapPage, /watch\(tracking, \(value\) => \{/)
  assert.match(mapPage, /watch\(locating, \(value\) => \{/)
})

test('底部浮层和布局共用导航尺寸', () => {
  assert.match(layout, /label="移动端主导航"/)
  assert.match(layout, /ShellDock/)
  // 旧通栏导航的固定类不该再出现
  assert.doesNotMatch(layout, /grid h-\[var\(--mobile-nav-height\)\] grid-cols-5/)
  // 旧高度值（4.5625rem）全库清零
  assert.doesNotMatch(css, /4\.5625rem/)
  assert.match(layout, /site-header pointer-events-none fixed/)
  assert.match(layout, /map-page h-dvh/)
  assert.ok(layout.includes('pt-[var(--header-height)]'))
  for (const file of [
    'app/components/AppUpdateBanner.vue',
    'app/components/PwaUpdatePrompt.vue',
    // PlaceDetailsPanel 手机分支已删（T-028 A1），不再引用 dock 变量
    'app/pages/chat/index.vue',
    'app/pages/feedback.vue',
    'app/pages/guides/[slug].vue',
    'app/pages/checklist.vue',
    'app/components/student-rules/ZongceBonusCalculator.vue'
  ]) {
    const source = read(file)
    const needsDock = /(AppUpdateBanner|PwaUpdatePrompt|feedback|guides\/\[slug\])/.test(file)
    if (needsDock) {
      // 真正要躲开 dock 的浮层：必须同时用高度与内距两个变量，只写一个是旧写法。
      assert.match(source, /var\(--mobile-nav-height\)\s*\+\s*var\(--mobile-dock-inset\)/, file + ' 的下沉浮层必须同时用 --mobile-nav-height 与 --mobile-dock-inset')
    } else {
      // 吸顶 / 滚动锚点只跟顶栏有关，混进 dock 变量说明抄错了。
      assert.match(source, /var\(--header-height\)/, file + ' 应引用 --header-height')
      assert.doesNotMatch(source, /--mobile-dock-inset/, file + ' 不该依赖 dock 变量')
    }
  }
})

test('水合门：dock 的 sheet 类挂载前恒为 collapsed，SSR 与客户端首帧同态（T-033 R3）', () => {
  assert.match(dock, /const dockHydrated = ref\(false\)/)
  assert.match(dock, /dockHydrated\.value \? sheetState\.value : 'collapsed'/)
  assert.match(dock, /onMounted\(\(\) => \{\s*dockHydrated\.value = true/)
})

test('移动端底栏为 4 项（首页/地图/办事/生活），我的入口由顶栏右上角承接', () => {
  const at = layout.indexOf('const mobileNavigation')
  const block = layout.slice(at, layout.indexOf('\n]', at) + 2)
  const items = [...block.matchAll(/\{ key: '([^']+)', label: '([^']+)', to: '([^']+)'/g)]
    .map(match => [match[1], match[2], match[3]])
  assert.deepEqual(items, [
    ['home', '首页', '/'],
    ['map', '地图', '/map'],
    ['procedures', '办事', '/procedures'],
    ['life', '生活', '/guides']
  ])
  assert.doesNotMatch(dock, /mobileNavigation/)
  assert.match(layout, /:to="isAuthenticated \? '\/me' : '\/login'"/)
  assert.match(layout, /:aria-current="isMeSection \? 'page' : undefined"/)
})

test('搜索胶囊避开键盘，聚焦时只显示外层圆角焦点环', () => {
  assert.ok(dock.includes("window.visualViewport"))
  assert.ok(dock.includes("viewport.removeEventListener('resize', measure)"))
  assert.match(dock, /shell-dock-search input \{\s*outline: none/)
  assert.match(dock, /shell-dock-search:focus-within \{\s*outline: 2px solid var\(--map-accent\)/)
  assert.ok(tabs.includes("--bar-active: var(--map-accent)"))
  assert.ok(tabs.includes("--bar-highlight: var(--map-highlight)"))
})

test('F-42 之二：/login 也算「我的」，回跳登录页不丢选中（T-033 R7）', () => {
  assert.match(layout, /prefix: '\/login', key: 'me'/)
  assert.match(layout, /prefix: '\/me', key: 'me'/)
  assert.match(layout, /prefix: '\/feedback', key: 'me'/)
})

test('F-46a 桌面端清掉底部渐隐 mask（T-033 R8 · CR-1）', () => {
  // 手机仍要渐隐：基础规则原样保留
  assert.match(css, /^ {2}-webkit-mask-image: linear-gradient\(to bottom, #000 0, #000 calc\(100% - 84px\), transparent 100%\);$/m)
  assert.match(css, /@media \(min-width: 768px\) \{\n {2}\.shell-fade-bottom \{\n {4}-webkit-mask-image: none;\n {4}mask-image: none;\n {2}\}/)
  // 地图页的全关规则不能被顺手删掉
  assert.match(css, /\.shell-fade-bottom--map \{[^}]*-webkit-mask-image: none;/)
})

test('F-46b 输入法组词期间不发布中间态（T-033 R8 · CR-2）', () => {
  assert.match(dock, /const searchIsComposing = ref\(false\)/)
  assert.match(dock, /function onSearchCompositionStart\(\): void \{\n {2}searchIsComposing\.value = true/)
  assert.match(dock, /function onSearchCompositionEnd\(event: Event\): void \{\n {2}searchIsComposing\.value = false\n {2}onSearchInput\(event\)/)
  assert.match(dock, /function onSearchInput\(event: Event\): void \{\n {2}if \(searchIsComposing\.value\) return/)
  assert.match(dock, /function clearSearch\(\): void \{\n {2}searchQuery\.value = ''\n {2}searchIsComposing\.value = false/)
  assert.match(dock, /@compositionstart="onSearchCompositionStart"/)
  assert.match(dock, /@compositionend="onSearchCompositionEnd"/)
})

test('F-46c 展开态 dock 对键盘不可达（T-033 R8 · CR-3）', () => {
  // 状态源必须是水合门后的 dockSheetState，退回裸 sheetState 会再出 hydration mismatch
  assert.match(dock, /const dockInert = computed\(\(\) => isMapDock\.value && dockSheetState\.value !== 'collapsed'\)/)
  assert.doesNotMatch(dock, /dockInert = computed\(\(\) => isMapDock\.value && sheetState\.value === 'expanded'\)/)
  assert.match(dock, /:inert="dockInert"/)
  assert.match(dock, /:aria-hidden="dockInert \? 'true' : undefined"/)
  const inertAt = dock.indexOf('watch(dockInert')
  assert.ok(inertAt > 0, '缺少 dockInert 的焦点迁移 watch')
  const inertBlock = dock.slice(inertAt, inertAt + 240)
  assert.match(inertBlock, /document\.activeElement/)
  assert.match(inertBlock, /el\.closest\('\.shell-dock-root'\)/)
  assert.match(inertBlock, /\.blur\(\)/)
})

test('F-52 进页面默认收起不播动效：抬起钮只认真实手势，初始 half 不跑收起相位', () => {
  // 用户 2026-11-26「切换或者打开这个页面的时候面板不能呈现展开态或者收回去」：
  // ① 客户端导航进 /map 时，挂载把初始 half 落成 collapsed 会触发 watcher 播收起动效 —— 首帧先被钉成 326 再缩没；
  // ② dev 的画布工具会合成 click 打到 dock 的抬起钮（isTrusted=false），面板就自己弹开。
  const raiseAt = dock.indexOf('function raiseSheet(')
  assert.ok(raiseAt > 0, '缺少 raiseSheet')
  const raiseBody = dock.slice(raiseAt, raiseAt + 500)
  assert.match(raiseBody, /if \(ev && !ev\.isTrusted\) return/, '抬起钮只能被真实手势触发')
  assert.match(mapPage, /shellDockCommand.value.seq === dockCommandSeqOnMount[\s\S]{0,100}mobileSheetState.value = 'collapsed'[\s\S]{0,30}sheetHydrated.value = true/)
})
