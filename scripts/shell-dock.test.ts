import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'

const read = (path: string): string => readFileSync(resolve(path), 'utf8')

const css = read('app/assets/css/main.css')
const dock = read('app/components/ShellDock.vue')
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
  assert.match(dock, /<GlassTabBar\s+v-if="GlassTabBar"\s+v-show="!searching"/)
  assert.match(layout, /<ShellDock\s+v-if="mobileShell"/)
  assert.match(dock, /class="shell-dock-fallback"/)
  assert.match(dock, /@update:model-value="selectTab"/)
  assert.match(dock, /@search="toggleSearch\(true\)"/)
  assert.match(dock, /v-if="isMapDock && searching"/)
  assert.match(dock, /height: var\(--mobile-nav-height\)/)
  assert.match(dock, /env\(safe-area-inset-bottom\)/)
  assert.match(css, /--mobile-nav-height: 3\.5rem;/)
  assert.match(layout, /<LiquidSurface v-if="mobileShell"/)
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
  // /map 地图铺到屏幕底：main.map-page 只减 header，不再减 nav/inset（否则 dock 下方留白条）
  assert.match(css, /main\.map-page \{\n {2}height: calc\(100vh - var\(--header-height\)\)/)
  assert.doesNotMatch(css, /calc\(100svh - var\(--header-height\) - var\(--mobile-nav-height\)/)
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

test('面板从按钮原点放大：无 clip-path、复用全局弹簧 token、仅过渡 transform 与 opacity', () => {
  assert.doesNotMatch(mapPage, /clip-path/, '不允许重新引入 clip-path')
  assert.doesNotMatch(mapPage, /height: 110px !important;/, '面板不靠钉高做 bloom')
  assert.match(
    mapPage,
    /\.map-workspace\[data-sheet-bloom='on'\] \.map-sheet-stage > aside\.map-glass-sheet \{[\s\S]{0,240}?transform-origin: var\(--sheet-origin-x, 50%\) var\(--sheet-origin-y, 100%\);[\s\S]{0,200}?transform: translate3d\(var\(--sheet-tx, 0px\), var\(--sheet-ty, 24px\), 0\) scale\(var\(--sheet-scale, 0\.74\), var\(--sheet-scale-y, 0\.68\)\);[\s\S]{0,120}?opacity: 0;[\s\S]{0,80}?transition: none;/,
    '首帧没有缩到按钮原点（origin/scale/opacity 不全）'
  )
  assert.match(
    mapPage,
    /\.map-workspace\[data-sheet-bloom='off'\] \.map-sheet-stage > aside\.map-glass-sheet \{[\s\S]{0,240}?transform: translate3d\(0, 0, 0\) scale\(1, 1\);[\s\S]{0,120}?opacity: 1;[\s\S]{0,220}?transform var\(--dur-spring-sheet, 440ms\) var\(--ease-sheet\),/,
    '放大相缺兜底档：linear() 不可用时还得有一条 cubic-bezier 过渡'
  )
  assert.match(
    mapPage,
    /@supports \(transition-timing-function: linear\(0, 1\)\) \{\s*\.map-workspace\[data-sheet-bloom='off'\] \.map-sheet-stage > aside\.map-glass-sheet \{\s*transition:\s*transform var\(--dur-spring-sheet, 440ms\) var\(--ease-spring-sheet\),\s*opacity 200ms var\(--ease-soft-fade\);/,
    '放大相必须走全局 --dur-spring-sheet / --ease-spring-sheet，且移除 border-radius 与 height 过渡'
  )
  assert.match(mapPage, /const sheetBlooming = ref\(false\)/)
  assert.match(mapPage, /:data-sheet-bloom="sheetBlooming \? 'on' : 'off'"/)
  const utilitiesBlocks = [...mapPage.matchAll(/@layer utilities \{[\s\S]*?\r?\n\}/g)].map(match => match[0])
  assert.ok(utilitiesBlocks.length > 0, '页面里找不到 @layer utilities 块')
  for (const block of utilitiesBlocks) {
    assert.doesNotMatch(block, /data-sheet-bloom/, 'bloom 规则不能进 utilities 层')
  }
  assert.match(mapPage, /if \(previous === 'collapsed' && state !== 'collapsed'\) \{/)
  assert.match(mapPage, /if \(Date\.now\(\) - sheetDragEndedAt < 240\) return/)
  assert.match(mapPage, /if \(mapSheetView\.value === 'bus'\) return/)
  assert.match(mapPage, /window\.matchMedia\?\.\('\(prefers-reduced-motion: reduce\)'\)/)
})

test('F-42 之二：/login 也算「我的」，回跳登录页不丢选中（T-033 R7）', () => {
  assert.match(layout, /prefix: '\/login', key: 'me'/)
  assert.match(layout, /prefix: '\/me', key: 'me'/)
  assert.match(layout, /prefix: '\/feedback', key: 'me'/)
})

test('收起＝一相 CSS 过渡：复用全局 liquid-out 曲线且移除 border-radius 过渡', () => {
  assert.match(mapPage, /type SheetCollapsePhase = 'off' \| 'on'/)
  assert.match(mapPage, /:data-sheet-collapse="sheetCollapsePhase"/)
  const at = mapPage.indexOf('[data-sheet-collapse=\'on\']')
  assert.ok(at > 0, '收起相位缺失：面板会直接塌掉')
  const rule = mapPage.slice(at, at + 640)
  assert.match(rule, /transform-origin: var\(--sheet-origin-x, 50%\) var\(--sheet-origin-y, 100%\);/)
  assert.match(rule, /scale\(var\(--sheet-exit-scale, 0\.12\), var\(--sheet-exit-scale-y, 0\.12\)\)/)
  assert.match(rule, /opacity: 0;/)
  assert.doesNotMatch(rule, /border-radius/, '收起相不再动画 border-radius')
  assert.match(
    mapPage,
    /@supports \(transition-timing-function: linear\(0, 1\)\) \{\s*\.map-workspace\[data-sheet-collapse='on'\] \.map-sheet-stage > aside\.map-glass-sheet \{\s*transition:\s*transform var\(--dur-liquid-out, 340ms\) var\(--ease-liquid-out\),\s*opacity 140ms linear 200ms;/,
    '收起相必须复用全局 --dur-liquid-out / --ease-liquid-out 且延后淡出'
  )
  assert.match(rule, /transform var\(--dur-liquid-out, 340ms\) var\(--ease-sheet\),/, '收起相缺旧内核兜底档')
  // 全局 main.css 收口弹簧曲线，地图页不再重复定义局部 --ease-spring-sheet
  assert.equal((mapPage.match(/--ease-spring-sheet:/g) ?? []).length, 0)
  assert.match(css, /--ease-spring-sheet: linear\(0, 0\.264 6%, /)
  assert.doesNotMatch(mapPage, /cubic-bezier\(0\.(22|36)/, '面板进出不留裸写贝塞尔曲线')
  assert.match(mapPage, /\[data-sheet-bloom='off'\]\[data-sheet-collapse='off'\] \.map-sheet-stage:not\(\[data-stage-closing='on'\]\) > aside\.map-glass-sheet \{\s*transition:[\s\S]{0,200}?transform var\(--dur-spring-sheet, 440ms\) var\(--ease-spring-sheet\),/)
  assert.doesNotMatch(rule, /height \d+ms var\(--ease-sheet\)/)
  assert.match(mapPage, /height: var\(--sheet-collapse-h, 326px\) !important;/)
  assert.match(mapPage, /@layer utilities \{[\s\S]{0,260}?\[data-sheet-collapse='on'\][\s\S]{0,120}?height: var\(--sheet-collapse-h, 326px\) !important;/)
  assert.doesNotMatch(mapPage, /sheetCollapseFrame|sheetCollapseTimer|teardownSheetCollapse/)
  assert.match(mapPage, /const sheetCollapseHeight = ref<number \| null>\(null\)/)
  assert.ok((mapPage.match(/prefers-reduced-motion: reduce/g) ?? []).length >= 2, '收起少了 reduce 短路')
  assert.match(mapPage, /mapSheetView\.value === 'bus'/)
  assert.match(mapPage, /Date\.now\(\) - sheetDragEndedAt < 240/)
})
test('F-47 面板动效原点跟着指针走：--sheet-origin-x / --sheet-scale / pointerdown 记录（T-046 R2）', () => {
  assert.match(mapPage, /const sheetMotionAnchor = shallowRef<\{ x: number, y: number \} \| null>\(null\)/)
  assert.match(mapPage, /function rememberSheetMotionAnchor\(event: PointerEvent\): void/)
  assert.match(mapPage, /window\.addEventListener\('pointerdown', rememberSheetMotionAnchor, \{ capture: true, passive: true \}\)/)
  assert.match(mapPage, /function syncSheetMotionOrigin\(anchor\?: \{ x: number, y: number \} \| null\): void/)
  // 收起原点改为纯 CSS 常量（右下角箭头中心），不再读最后一次指针位置（m06190）
  assert.match(mapPage, /syncSheetMotionOrigin\(sheetBloomAnchor\.value \?\? sheetMotionAnchor\.value\)/)
  // 原点/缩放从 workspace 变量下发，TS 常量与 CSS 变量同值
  assert.match(mapPage, /'--sheet-origin-x': sheetOriginCss, '--sheet-origin-y': sheetOriginYCss/)
  assert.match(mapPage, /'--sheet-scale': String\(SHEET_MOTION_SCALE\)/)
  // 只剩入场两态用它（收起改成纯 CSS 常量原点）
  assert.equal((mapPage.match(/transform-origin: var\(--sheet-origin-x, 50%\) var\(--sheet-origin-y, 100%\);/g) ?? []).length, 3)
  // 入场只在 bloom on 用一次（两轴缩放，0.9 / 0.82）；收起同样一次（0.12 / 0.12）
  assert.equal((mapPage.match(/scale\(var\(--sheet-scale, 0\.74\), var\(--sheet-scale-y, 0\.68\)\)/g) ?? []).length, 1)
  assert.equal((mapPage.match(/scale\(var\(--sheet-exit-scale, 0\.12\), var\(--sheet-exit-scale-y, 0\.12\)\)/g) ?? []).length, 1)
  // 旧写法（固定 84px origin + 0.86 缩放）必须清干净：缩放差只有 14%，用户读成「往底下沉」
  assert.doesNotMatch(mapPage, /transform-origin: 50% calc\(100% - 84px\);/)
  assert.doesNotMatch(mapPage, /transform: scale\(0\.86\);/)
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
  assert.match(dock, /const dockInert = computed\(\(\) => isMapDock\.value && dockSheetState\.value === 'expanded'\)/)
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
  assert.match(mapPage, /const skipInitialSheetCollapse = ref\(false\)/, '缺少首帧跳过收起相位的开关')
  const flagAt = mapPage.indexOf('skipInitialSheetCollapse.value = true')
  assert.ok(flagAt > 0, '挂载时没有设置首帧开关')
  assert.ok(flagAt < mapPage.indexOf('sheetHydrated.value = true', flagAt), '开关必须先于水合打开设好')
  assert.match(mapPage, /if \(skipInitialSheetCollapse\.value\) \{\r?\n\s+skipInitialSheetCollapse\.value = false\r?\n\s+return\r?\n\s+\}/, '收起 watcher 必须消费这个开关')
})
