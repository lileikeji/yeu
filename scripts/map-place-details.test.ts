import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { mergePublicMapPlaces } from '../app/utils/public-catalog'
import { amapImportedPlaces } from '../data/seeds/amap-imported-places'
import { campusMapReferencePlaces } from '../data/seeds/preview-places'

const pageSource = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
// 选点后收起底部列表的行为搬进了 useMapPoi（selectPoi），断言跟着实现走。
const poiComposableSource = readFileSync(resolve('app/composables/useMapPoi.ts'), 'utf8')
const detailsSource = readFileSync(resolve('app/components/map/PlaceDetailsPanel.vue'), 'utf8')
// T-033：搜索行与胶囊都在 ShellDock 里，dock 相关断言改读它。
const shellDockSource = readFileSync(resolve('app/components/ShellDock.vue'), 'utf8')
const layoutSource = readFileSync(resolve('app/layouts/default.vue'), 'utf8')
const e2eFixtureSource = readFileSync(resolve('scripts/prepare-e2e-database.ts'), 'utf8')
// 展开/收起过渡期不暂停绘制、只冻结纹理上传；纹理降本都在这个 composable 里。

test('操场旁的 18 号共和教学楼和 32 号共和楼保留各自的地图编号和地点 ID', () => {
  const places = mergePublicMapPlaces(campusMapReferencePlaces, [], amapImportedPlaces)
  const gonghe = places.filter(p => p.name === '共和教学楼' || p.name === '共和楼')
  assert.deepEqual(gonghe.map(p => [p.name, p.officialPlanNumber, p.id]), [
    ['共和教学楼', '18', 'amap-import-row-009'],
    ['共和楼', '32', 'campus-map-32']
  ])
  assert.ok(gonghe[0]!.point)
})

test('map place details use compact mobile and desktop-only floating panels', () => {
  // 移动端详情进抽屉，桌面端保留浮卡；两个分支不能同时挂载。
  assert.ok(pageSource.includes("v-if=\"selectedPoi && !panelIsDesktop\""))
  assert.match(pageSource, /v-if="selectedPoi && panelIsDesktop && !campus3dActive"/)
  assert.match(pageSource, /const PANEL_DESKTOP_MEDIA_QUERY = '\(min-width: 768px\)'/)
  assert.ok(pageSource.includes("variant=\"mobile\""))
  assert.match(pageSource, /^\s+variant="desktop"$/m)
  assert.match(pageSource, /@copy="copyPoiLocation\(selectedPoi\)"/)
  assert.match(pageSource, /@plan-route="startWalkingRoute\(selectedPoi\.name, selectedPoi\.point\)"/)
  assert.match(poiComposableSource, /On mobile, free the bottom list sheet so the floating place card can show over the map/)
  assert.match(pageSource, /const initialSelectedPoiId = resolveInitialSelectedMapPoiId\(places\.value, initialPlace\)/)
  assert.match(pageSource, /ref<MobileSheetState>\(initialSelectedPoiId \? 'collapsed' : 'half'\)/)
  assert.ok(pageSource.includes(":desktop=\"panelIsDesktop\""))
  assert.ok(pageSource.includes("@snap=\"mobileSheetState = $event\""))
  assert.doesNotMatch(pageSource, /handleMobileSheetPointerDown|finishMobileSheetDrag/)
  assert.doesNotMatch(pageSource, /label="复制位置"/)
  assert.doesNotMatch(pageSource, /到这里前先确认/)

  assert.match(detailsSource, /place: PublicMapPlace/)
  assert.match(detailsSource, /variant: 'mobile' \| 'desktop'/)
  assert.match(detailsSource, /detailsTarget\?: RouteLocationRaw/)
  assert.match(detailsSource, /emit\('close'\)/)
  assert.match(detailsSource, /emit\('copy'\)/)
  assert.match(detailsSource, /emit\('planRoute'\)/)
  assert.match(detailsSource, /props\.variant === 'desktop'/)
  assert.match(detailsSource, /props\.place\.campusArea/)
  assert.match(detailsSource, /微信内可复制位置再搜/)
  assert.match(detailsSource, /grid grid-cols-2 gap-2/)
  assert.ok(
    detailsSource.indexOf('label="规划步行路线"')
    < detailsSource.indexOf('到这里前先确认')
  )
  assert.equal(detailsSource.match(/map-primary rounded-full/g)?.length, 2)
  // 结构性断言：桌面/移动各有「规划步行路线」，另有共用的「选起点规划」降级入口。
  assert.equal((detailsSource.match(/label="规划步行路线"/g) || []).length, 2)
  assert.equal((detailsSource.match(/label="选起点规划"/g) || []).length, 1)
  assert.ok(shellDockSource.includes("aria-label=\"展开我的地图\""))
  assert.match(pageSource, /class="desktop-map-search min-h-10(?:\s+dark:[^"\s]+)*\s+w-full(?:\s+dark:[^"\s]+)*\s+md:mt-1(?:\s+dark:[^"\s]+)*\s+md:min-h-11(?:\s+dark:[^"\s]+)*"/)
  assert.equal(pageSource.match(/map-option min-h-10 rounded-full px-3/g)?.length, 3)
  assert.doesNotMatch(detailsSource, /max-h-\[min\(56dvh,30rem\)\]/)
  assert.doesNotMatch(detailsSource, /md:hidden/)
  assert.match(detailsSource, /hidden md:absolute/)
  assert.doesNotMatch(detailsSource, /--mobile-nav-height/)
  assert.match(pageSource, /min-h-0 overflow-hidden bg-\[var\(--surface\)\]/)
  assert.doesNotMatch(pageSource, /min-h-\[34rem\]/)
  assert.match(layoutSource, /v-if="!isMapPage && !isSearchPage"/)
  assert.doesNotMatch(detailsSource, /useRoute|useRouter|createRuntimeMapProvider/)
  assert.match(e2eFixtureSource, /【到这里前先确认】\\n- 核对地点名称和入口标识。/)
})

test('map header keeps the same branding as other pages', () => {
  // 2026-11-07 用户要求地图页顶栏与其他页面统一：品牌 logo 始终渲染，
  // 不再有「地图页隐藏 logo、移动端显示选中地点名」的特判。
  assert.doesNotMatch(layoutSource, /v-if="!isMapPage"[^>]*aria-label="迎新指南首页"/)
  assert.doesNotMatch(layoutSource, /mapHeaderTitle/)
  assert.doesNotMatch(pageSource, /map-header-title/)
  assert.match(layoutSource, /aria-label="迎新指南首页"/)
})

test('mobile map search and controls use the compact interaction layout', () => {
  assert.ok(pageSource.includes('<MapSheet'))
  assert.match(pageSource, /class="mt-2 grid grid-cols-4 gap-1/)
  assert.match(pageSource, /class="min-h-9 min-w-0 justify-center/)
  assert.match(pageSource, /map-control-btn map-option size-10 rounded-full md:size-11/)
  // 右侧连体工具栏 3 个普通按钮必须带 justify-center：UButton 的 base 只有 items-center，
  // 方形按钮不加 justify-center 时图标会贴左侧。
  assert.equal((pageSource.match(/class="justify-center map-control-btn map-option size-10 rounded-full md:size-11"/g) || []).length, 3)
  assert.ok(pageSource.includes('map-rail'))
})

test('desktop place list keeps mouse and wheel control after mobile sheet collapse', () => {
  assert.match(pageSource, /class="map-sidebar [^"]*max-md:hidden"/)
  assert.ok(pageSource.includes(':inert="panelIsDesktop && (sidebarCollapsed || campus3dActive)"'))
  assert.match(
    pageSource,
    /mobileSheetState === 'collapsed'[\s\S]*?'hidden md:block' : 'block'/
  )
  assert.match(pageSource, /class="map-place-list(?:\s+dark:[^"\s]+)*\s+min-h-0(?:\s+dark:[^"\s]+)*\s+flex-1(?:\s+dark:[^"\s]+)*\s+overflow-y-auto(?:\s+dark:[^"\s]+)*\s+overscroll-y-contain(?:\s+dark:[^"\s]+)*\s+md:block(?:\s+dark:[^"\s]+)*"/)
  assert.match(pageSource, /@wheel\.stop/)
  assert.match(pageSource, /@touchmove\.stop/)
  assert.ok(pageSource.includes("flex-col overflow-hidden max-md:hidden"))
  assert.match(pageSource, /mobileSheetState === 'collapsed'[\s\S]*?'hidden md:block' : 'block'/)
})

test('mobile sheet no longer renders an in-panel search input', () => {
  assert.doesNotMatch(pageSource, /aria-label="面板里搜索地图地点"/)
  // dock 搜索胶囊与桌面搜索块保持不变
  assert.match(pageSource, /aria-label="搜索地图地点"/)
  assert.match(pageSource, /hidden md:block/)
})

// T-023 修正 01（用户手机截图）：面板里两条突兀横线 —— 桌面侧栏搜索块在移动端内层已隐藏，
// 外壳只剩 py-2 空白 + border-b（实测 17px 空条）；移动端整块不该出。滚动区竖向滚动条也要藏。
test('mobile sheet drops the empty desktop search strip and its border', () => {
  assert.doesNotMatch(
    pageSource,
    /searchQuery\.trim\(\) \|\| nativeSearchLoading \|\| mapFallbackMessage \? '' : 'hidden md:block'/
  )
  assert.match(
    pageSource,
    /class="hidden shrink-0 border-b border-\[var\(--line\)\] px-3 py-2 md:block md:px-4 md:py-2"/
  )
})

test('mobile sheet sections scroller hides the scrollbar', () => {
  assert.match(
    pageSource,
    // T-033：滚动容器多挂了底部隐化类，断言只钉滚动相关那串 class。
    /class="[^"]*scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-3 pb-3 pt-0 md:hidden"/
  )
})

test('favorite star keeps 3:1 against surface in both states', () => {
  // 非文本图标按 WCAG 1.4.11 要 3:1：amber-500 压纸白仅 2.13、zinc-400 仅 2.6
  assert.match(detailsSource, /text-amber-600 dark:text-amber-400/, '点亮态浅色需 amber-600')
  assert.match(detailsSource, /text-zinc-500 dark:text-zinc-400/, '未点亮态浅色需 zinc-500')
  assert.doesNotMatch(detailsSource, /text-amber-500/)
})

test('原生抽屉不叠加页面高度动画', () => {
  assert.doesNotMatch(pageSource, /transition-\[height\]/, '抽屉不再用 height 过渡触发布局重排')
  assert.equal(pageSource.match(/transition-all/g), null, '页面里不应出现 transition-all')
  assert.doesNotMatch(pageSource, /\[contain:layout_paint\]/, '面板用了 paint containment，圆角会被裁成直角')
})

test('sheet stays collapsed before hydration so mobile first paint never flashes open', () => {
  // 用户手机反馈：地图还在转圈时面板已经展开，hydration 完才收起。
  assert.match(pageSource, /const sheetHydrated = ref\(false\)/)
  assert.match(pageSource, /sheetHydrated\.value = true/)
  assert.ok(pageSource.includes("const panelIsDesktop = ref(true)"))
  assert.ok(pageSource.includes(":desktop=\"panelIsDesktop\""))
})

test('map chrome backdrop follows the palette instead of a fixed green grey', () => {
  // 固定 #e5ebe7/#1c231e 会让纸色/莓红等配色下地图底板透出灰绿，玻璃面板也跟着染色。
  assert.doesNotMatch(pageSource, /#e5ebe7/)
  assert.doesNotMatch(pageSource, /#1c231e/)
  assert.match(pageSource, /bg-\[var\(--page-bg\)\]/)
})
test('sheet category tap lands on the filtered place list', () => {
  // CR-7：分类点进去要看到地点（整表视图），且分类入口含「全部地点」，与注释一致。
  // 2026-11-23：热点分支插在整表之前，允许更长的函数体；整表仍是最终兜底
  assert.match(pageSource, /function openMapSheetCategory\(id: MapSheetCategoryId\): void \{[\s\S]{0,600}?mapSheetView\.value = 'all'/)
  assert.match(pageSource, /\{ id: 'all', label: '全部地点'/)
})

test('版权跟随原生弹簧实际高度，抽屉关闭时释放高度变量', () => {
  const source = readFileSync(resolve('app/components/map/Sheet.vue'), 'utf8')
  assert.ok(source.includes("observer.observe(frame)"))
  assert.ok(source.includes("removeProperty('--map-sheet-height')"))
})

test('mobile dock search expands the sheet from the committed query and renders results', () => {
  // CR-11：手机搜索要有加载态/结果列表并可点选。
  // CR-14：抬面板只能跟提交后的 searchQuery，不能跟原始 input —— 输入法组词期间 searchQuery 不变，
  // 若按原始 input 抬成半屏，dock 里的输入框会被 v-show 隐藏、组词直接断掉。
  assert.match(pageSource, /function onMobileDockSearchInput\(value: string\): void \{\s*onSearchQueryInput\(value\)\s*\}/)
  // 2026-11-24 用户：「在搜索框敲下任何字符都会呼出面板」——打字不再抬面板，抬升只走显式提交那条。
  assert.match(pageSource, /watch\(searchQuery, \(query\) => \{[\s\S]{0,1400}?if \(action === 'rise'\) return/)
  assert.match(pageSource, /function raiseMobileSheetForSearch\(\): void \{[\s\S]{0,160}?resolveDockSearchMobileSheetState/)
  assert.match(shellDockSource, /@input="onSearchInput"/)
  // T-033：输入口搬进 ShellDock，页面靠共享 state 收口到同一个 onMobileDockSearchInput。
  assert.match(pageSource, /watch\(shellDockSearch,/)
  assert.match(pageSource, /aria-label="地图搜索结果"/)
  assert.match(pageSource, /正在搜索地图里的地点…/)
  assert.match(pageSource, /找到 \{\{ nativeSearchResults\.length \}\} 个地点/)
})

test('mobile map header exposes the display settings entry without duplicating it in the sheet', () => {
  // 移动端显示设置入口外移到顶栏右侧，折叠态即可直达；半屏抽屉标题行不再保留重复按钮，
  // 避免同一屏出现两个「打开地图显示设置」触发器。
  assert.match(layoutSource, /aria-label="打开地图显示设置"[\s\S]{0,180}?@click="mapDisplaySettingsOpen = !mapDisplaySettingsOpen"/)
  assert.match(layoutSource, /:aria-expanded="mapDisplaySettingsOpen"/)
  assert.match(layoutSource, /useState<boolean>\('map:display-settings-open', \(\) => false\)/)
  assert.doesNotMatch(pageSource, /aria-label="打开地图显示设置"/, '半屏面板标题行不应再保留重复的移动端显示设置按钮')
  assert.match(pageSource, /<ShellPopover\s+v-if="panelIsDesktop"\s+v-model="displaySettingsOpen"\s+label="地图显示设置"/)
  assert.match(pageSource, /useState<boolean>\('map:display-settings-open', \(\) => false\)/)
  assert.match(pageSource, /\.map-workspace \.maplibregl-ctrl-top-right \.map-zoom-dock \{\s*margin-top: 3\.75rem;/)
})

test('page source keeps no multiple consecutive blank lines', () => {
  // CR-10：@stylistic/no-multiple-empty-lines。
  assert.doesNotMatch(pageSource, /\n[ \t]*\n[ \t]*\n/)
})

test('搜索结果位于抽屉滚动层，列表点击选点', () => {
  assert.match(pageSource, /<MapSheet[\s\S]*?aria-label="地图搜索结果"[\s\S]*?<\/MapSheet>/)
  // 结果条目仍然是 selectPoi 的入口，移出按钮后不许丢。
  assert.match(pageSource, /v-for="place in nativeSearchResults"[\s\S]{0,400}?@click="selectPoiFromSheet\(place\)"/)
})

test('mobile dock search input stays visible while searching', () => {
  assert.match(shellDockSource, /class="shell-dock-search"/)
  assert.match(shellDockSource, /v-if="isMapDock && searching"/)
  assert.doesNotMatch(shellDockSource, /v-show="mobileSheetState/)
  // 旧的在页内 dock 让位规则随合成块退场。
  assert.doesNotMatch(pageSource, /bottom-\[var\(--map-mobile-dock\)\]/)
})

test('native search widgets are hidden so only the custom clear button shows', () => {
  // F27：appearance:none 挡不住 ::-webkit-search-cancel-button，必须显式 display:none。
  assert.match(pageSource, /\.map-workspace input\[type='search'\]::-webkit-search-cancel-button,/)
  assert.match(pageSource, /\.map-workspace input\[type='search'\]::-webkit-search-decoration \{/)
  const rule = pageSource.match(/\.map-workspace input\[type='search'\]::-webkit-search-cancel-button,[\s\S]{0,200}?\{([\s\S]{0,120}?)\}/)
  assert.ok(rule, '取消钮与装饰伪元素应合并成一条规则')
  assert.match(rule![1], /display:\s*none/)
})

test('search result block only occupies space when it has content', () => {
  // F31：结果块是 flex-1，搜索中但没有 native 结果时仍占位，面板头部与列表之间空出一大块。
  assert.match(pageSource, /v-show="mapSheetSearching && \(nativeSearchLoading \|\| nativeSearchResults\.length > 0\)"/)
  // 空态交给下方的「地点列表」承载，结果块里不再留第二套空态文案。
  assert.doesNotMatch(pageSource, /没有找到匹配的地点/)
  assert.match(pageSource, /v-if="filteredPois\.length === 0"[\s\S]{0,600}?没有匹配的地点/)
})

test('map empty overlay separates "no match" from "no data"', () => {
  // F29：搜索筛掉全部地点时，覆盖层仍说「还没有可直接显示的地点」——把筛选无匹配说成数据缺失。
  assert.match(pageSource, /mapSheetSearching \? '没有匹配的地点' : '当前地图还没有可直接显示的地点'/)
})

test('clearing the search folds the mobile sheet so the dock stays reachable', () => {
  // F32：面板停在半屏、查询又被清空时，dock 的 v-show 两个条件都不成立，整条 dock 会连输入框一起消失。
  assert.match(pageSource, /function onClearSearch\(\): void \{[\s\S]{0,220}?mobileSheetState\.value = 'collapsed'/)
  assert.equal((pageSource.match(/@click="clearSearchQuery"/g) || []).length, 0)
  assert.equal((pageSource.match(/@click="onClearSearch"/g) || []).length, 1)
  // 合成块里的 × 走 ShellDock 的 clearSearch，页面 watch 到空串后收口到同一条 onClearSearch。
  assert.match(shellDockSource, /@click="clearSearch"/)
  assert.match(pageSource, /watch\(shellDockSearch, \(value\) => \{[\s\S]{0,160}?onMobileDockSearchInput\(value\)/)
})

test('mobile bus pill is gone: no dock offset rules left to collide with the search dock', () => {
  // 手机浮标删除后，T-026 的 data-mobile-dock 让位机制整体退场；搜索胶囊位置只看 data-sheet-state。
  assert.doesNotMatch(pageSource, /map-bus-dock/)
  assert.doesNotMatch(pageSource, /data-mobile-dock/)
  assert.doesNotMatch(pageSource, /\.map-mobile-dock/)
})

test('F-39 深色面板上沿用浅色 hairline：那 1px 不再用 --line 画（T-033 R5）', () => {
  const hairlineSites = pageSource.match(/border-t border-\[var\(--sheet-hairline\)\]/g) ?? []
  // 2026-11-23：活动视图页脚也加了一条同类 hairline（原来是 --line，深色下是黑边）
  assert.equal(hairlineSites.length, 1, '活动页脚继续使用主题边线')
  assert.doesNotMatch(pageSource, /border-t border-\[var\(--line\)\]/, '还有地方用 --line 画面板上沿，深色下就是黑边')
  const mainCss = readFileSync(resolve('app/assets/css/main.css'), 'utf8')
  assert.match(mainCss, /--sheet-hairline: rgb\(0 0 0 \/ 8%\);/)
  assert.match(mainCss, /html\.dark \{[\s\S]{0,600}?--sheet-hairline: rgb\(255 255 255 \/ 14%\);/)
})
