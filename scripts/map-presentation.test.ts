import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import {
  buildMapPlaceDetailsTarget,
  buildMapPlaceFeedbackTarget,
  buildMapPoiLocationCopyText,
  buildMapPoiUseChecklist,
  filterMapAreasForMapSearch,
  filterOwnerMapPlacesInScope,
  filterPublicMapPlacesByScope,
  filterPublicMapPlacesForMapList,
  formatMapAreaSquareMeters,
  formatMapPerimeter,
  MAP_LOAD_ERROR_MESSAGE,
  mapCategories,
  resolveInitialMapViewMode,
  resolveMapCategoryIcon,
  resolveMapRouteApplyDecision,
  resolveMapCategoryLabel,
  resolveMapDataLabel,
  resolveMapFallbackMessage,
  resolveMapPoiStatusText,
  resolveBusSheetAnchors,
  resolveDockSearchMobileSheetState,
  resolveMobileSheetAnchors,
  resolveMobileSheetHeightClass,
  resolveMobileSheetStateFromHeight,
  resolveTransitSheetAnchors,
  resolveOfficialPlanNumber,
  filterMapAreasForProviderScope,
  findPublicMapPlaceByOfficialPlanNumber,
  resolveAutoSelectSearchDecision,
  resolveMapUnsupportedBaseStyleMessage,
  resolveSelectedMapPoiId,
  resolveSelectedPublicMapPlace,
  buildFilteredMapPois,
  canShowOfficialCampusPlan,
  defaultMapDisplayOptions,
  resolveInitialMapCategoryId,
  resolveInitialSelectedMapPoiId,
  resolveMapPoiClickSelection,
  resolveOfficialPlanHotspotSelectionReset,
  resolveSelectPoiFlyAction,
  resolveSelectPoiMapViewMode,
  resolveSelectPoiMobileSheetState,
  resolveSelectPoiUiDecision,
  shouldClearSelectedMapPoiOnListChange,
  resolveAreaSelectedDecision,
  resolveSelectAreaDecision,
  shouldScrollAfterAutoSelectPoi,
  resolveAutoSelectSearchApply,
  resolveClosePoiDetailsDecision,
  resolveCloseAreaDetailsDecision,
  resolveSetCategoryDecision,
  resolveFitToVisiblePoisDecision,
  resolveSearchQueryChangeReset,
  resolveSelectPoiApplyDecision,
  resolveMapPoiClickApply,
  resolveSelectOfficialPlanNumberDecision,
  toggleMapDisplayOption,
  withMapLabelSize,
  resolveMapViewModeSwitchDecision
} from '../app/utils/map-presentation'
import type { MapPoiStatusFields } from '../app/utils/map-presentation'
import type { MapArea } from '../map/core/types'
import type { PublicMapPlace } from '../app/utils/public-catalog'

const pageSource = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
const utilSource = readFileSync(resolve('app/utils/map-presentation.ts'), 'utf8')
const placeDetailsPanelSource = readFileSync(resolve('app/components/map/PlaceDetailsPanel.vue'), 'utf8')
const officialPlanSource = readFileSync(resolve('app/components/map/OfficialCampusPlan.vue'), 'utf8')
// 地图页拆分后实现换了归属：POI/详情/平面图相关在 useMapPoi，筛选与兜底文案在 useMapFilter。
// 断言跟着实现走，页面侧只校验「注入调用」与「不得内联实现体」，强度不变。
const busRoutePanelSource = readFileSync(resolve('app/components/MapBusRoutePanel.vue'), 'utf8')
const poiComposableSource = readFileSync(resolve('app/composables/useMapPoi.ts'), 'utf8')
const filterComposableSource = readFileSync(resolve('app/composables/useMapFilter.ts'), 'utf8')

function samplePoi(overrides: Partial<MapPoiStatusFields> = {}): MapPoiStatusFields {
  return {
    name: '旧区1号楼',
    referenceLabel: '编号 12',
    campusArea: '旧区',
    address: '马甲镇',
    pointIsVerified: false,
    coordinateVerification: 'owner-map-only',
    coordinateSystem: null,
    usesPreviewPoint: false,
    category: 'dorm',
    usageChecklist: [],
    ...overrides
  }
}

test('map page is a thin shell over map-presentation util for labels and checklists', () => {
  assert.match(pageSource, /from ['"]~~\/app\/utils\/map-presentation['"]/)
  // 这些函数在地图页拆分时搬进了 composable：页面只留注入后的调用名，实现体归 composable。
  assert.match(pageSource, /useMapPoi\(/)
  assert.match(pageSource, /useMapFilter\(/)
  assert.match(poiComposableSource, /buildMapPoiUseChecklist/)
  assert.match(poiComposableSource, /resolveMapPoiStatusText/)
  assert.match(poiComposableSource, /buildMapPlaceDetailsTarget/)
  assert.match(poiComposableSource, /buildMapPlaceFeedbackTarget/)
  assert.match(poiComposableSource, /resolveOfficialPlanNumber/)
  assert.match(filterComposableSource, /resolveMapFallbackMessage/)
  assert.match(filterComposableSource, /filterPublicMapPlacesForMapList/)
  assert.match(filterComposableSource, /filterMapAreasForMapSearch/)
  // 原来的断言只看「页面出现过函数名」；拆分后改成「页面禁止内联实现体 + composable 必须实现」。
  assert.doesNotMatch(pageSource, /function (?:buildMapPoiUseChecklist|resolveMapPoiStatusText|buildMapPlaceDetailsTarget|buildMapPlaceFeedbackTarget|resolveOfficialPlanNumber|resolveMapFallbackMessage)\(/)
  assert.match(pageSource, /resolveMobileSheetHeightClass/)
  assert.match(pageSource, /resolveInitialMapViewMode/)
  assert.match(pageSource, /resolveMapViewModeSwitchDecision/)
  assert.match(pageSource, /setMapViewMode/)
  assert.match(utilSource, /export function resolveMapViewModeSwitchDecision/)
  // mapCategories 的列表也归 useMapFilter（页面只拿返回值渲染分类栏）。
  assert.match(filterComposableSource, /mapCategories/)
  assert.doesNotMatch(pageSource, /const categories: MapCategory\[\] = \[/)
  assert.doesNotMatch(pageSource, /这个点来自你提供的高德地图标点，可以先导航到附近/)
  assert.match(utilSource, /export function buildMapPoiUseChecklist/)
  assert.match(utilSource, /export function resolveMapPoiStatusText/)
  assert.match(utilSource, /export function filterPublicMapPlacesForMapList/)
  assert.match(utilSource, /export function resolveMobileSheetHeightClass/)
  assert.match(utilSource, /export const mapCategories/)
  assert.match(pageSource, /搜索地点或附近商家/)
  assert.match(pageSource, /地图搜索找到/)
  assert.match(pageSource, /校园范围参考/)
  assert.doesNotMatch(pageSource, /错误标点|高德绘制区域|用户授权的高德地图绘制/)
  assert.doesNotMatch(pageSource, /官网文字索引|当前地图还没有可展示的已确认地点/)
  assert.doesNotMatch(utilSource, /文字目录|官网文字索引|47 个编号/)
})

test('all map categories remain visible in a two-row mobile grid', () => {
  assert.match(pageSource, /class="mt-2(?:\s+dark:[^"\s]+)*\s+grid(?:\s+dark:[^"\s]+)*\s+grid-cols-4(?:\s+dark:[^"\s]+)*\s+gap-1(?:\s+dark:[^"\s]+)*\s+md:mt-3(?:\s+dark:[^"\s]+)*\s+md:flex(?:\s+dark:[^"\s]+)*\s+md:overflow-x-auto(?:\s+dark:[^"\s]+)*\s+md:pb-1(?:\s+dark:[^"\s]+)*"/)
  assert.match(pageSource, /class="min-h-9 min-w-0 justify-center px-1 text-\[11px\] md:min-h-11/)
  assert.equal(mapCategories.length, 8)
})

test('map bus dock clears the top switcher row and keeps its own expand entry', () => {
  // 桌面收起条与展开面板都从 top-16 起排：顶部 44px 那行留给居中的「地图 / 平面图」切换器。
  // 否则 768–1180px 宽度下，19rem 起、20rem 宽的横条会压住切换按钮，且 z-30 让按钮点不到。
  assert.match(busRoutePanelSource, /md:bottom-auto md:right-auto md:top-16 md:left-\[var\(--bus-left,19rem\)\]/)
  assert.match(busRoutePanelSource, /md:top-16 md:bottom-auto md:right-auto md:left-\[var\(--bus-left,19rem\)\]/)
  assert.doesNotMatch(busRoutePanelSource, /md:top-4/)
  // 展开地点栏的入口固定在左上角独立容器里，不混进右下角徽章堆（侧栏收起后它是唯一入口）。
  assert.match(pageSource, /<div class="pointer-events-none absolute left-3 top-3 z-\[var\(--z-overlay\)\] hidden md:left-4 md:top-4 md:block">[\s\S]{0,400}?展开地点栏/)
  assert.match(pageSource, /class="justify-center pointer-events-auto size-11 shadow-sm"[\s\S]{0,80}?aria-label="展开地点栏"/)
  assert.equal(pageSource.split('aria-label="展开地点栏"').length - 1, 1)
})

test('map data labels and fallback messages follow scope and data readiness', () => {
  assert.equal(MAP_LOAD_ERROR_MESSAGE, '可重试，或先看平面图与清单')
  assert.match(pageSource, /地图画面暂时没有显示出来/)
  assert.match(pageSource, /label="重新试一次"/)
  assert.match(pageSource, /label="查看学校平面图"/)
  assert.match(pageSource, /@click="setMapViewMode\('official-plan'\)"/)
  assert.match(officialPlanSource, /class="group absolute grid size-11/)
  assert.match(officialPlanSource, /class="grid size-5[\s\S]*?sm:size-7/)
  assert.doesNotMatch(pageSource, /button\[aria-label\^="平面图 "\]::before/)
  assert.match(pageSource, /class="map-provider-badges flex flex-col items-start gap-1\.5 md:flex-col-reverse md:items-end"/)
  assert.match(
    pageSource,
    /@media \(max-width: 359px\)[\s\S]*?\.map-workspace \.map-provider-badges[\s\S]*?padding-top: 3\.25rem/
  )
  assert.match(pageSource, /z-10 grid place-items-start[^"]*pt-32[^"]*md:place-items-center/)
  assert.match(pageSource, /!bg-green-800 !text-white/)
  assert.doesNotMatch(pageSource, /地图暂时无法载入|label="重新载入"/)
  assert.match(placeDetailsPanelSource, /v-if="props\.canPlanRoute \|\| safeNavigationUrl"/)
  assert.match(placeDetailsPanelSource, /label="返回上一页"/)
  assert.doesNotMatch(placeDetailsPanelSource, /label="返回来源"/)
  assert.match(
    placeDetailsPanelSource,
    /平面图可看，暂不能导航/
  )

  assert.equal(resolveMapDataLabel({
    publishedCount: 2,
    ownerMapCount: 0,
    hasPublicPlaceError: false,
    activeScope: null
  }), '校园地点')
  assert.equal(resolveMapDataLabel({
    publishedCount: 0,
    ownerMapCount: 3,
    hasPublicPlaceError: false,
    activeScope: null
  }), '校园地点')
  assert.equal(resolveMapDataLabel({
    publishedCount: 0,
    ownerMapCount: 0,
    hasPublicPlaceError: true,
    activeScope: null
  }), '地点清单')
  assert.equal(resolveMapDataLabel({
    publishedCount: 0,
    ownerMapCount: 0,
    hasPublicPlaceError: false,
    activeScope: 'nearby'
  }), '周边生活')
  assert.equal(resolveMapDataLabel({
    publishedCount: 4,
    ownerMapCount: 0,
    hasPublicPlaceError: false,
    activeScope: 'nearby'
  }), '周边生活')
  assert.equal(resolveMapDataLabel({
    publishedCount: 0,
    ownerMapCount: 0,
    hasPublicPlaceError: false,
    activeScope: null
  }), '平面图地点')

  assert.equal(resolveMapFallbackMessage({
    ownerMapCount: 76,
    areaCount: 8,
    hasPublicPlaceError: false,
    activeScope: null,
    publishedCount: 0
  }), '可查找 76 个地点和 8 个区域')
  assert.equal(resolveMapFallbackMessage({
    ownerMapCount: 0,
    hasPublicPlaceError: true,
    activeScope: null,
    publishedCount: 0
  }), '部分地点暂未显示')
  assert.equal(resolveMapFallbackMessage({
    ownerMapCount: 0,
    hasPublicPlaceError: false,
    activeScope: 'nearby',
    publishedCount: 0
  }), '附近地点较少')
  assert.equal(resolveMapFallbackMessage({
    ownerMapCount: 0,
    hasPublicPlaceError: false,
    activeScope: null,
    publishedCount: 0
  }), '可查平面图 47 个地点')
  assert.equal(resolveMapFallbackMessage({
    ownerMapCount: 0,
    hasPublicPlaceError: false,
    activeScope: null,
    publishedCount: 4
  }), null)
})

test('map poi checklist status and formatters stay student-facing', () => {
  assert.equal(mapCategories.length, 8)
  assert.equal(resolveMapCategoryLabel('express'), '快递')
  assert.equal(resolveMapCategoryIcon('food'), 'i-lucide-utensils')
  assert.equal(resolveMapCategoryLabel('unknown'), '地点')

  assert.equal(resolveMapPoiStatusText(samplePoi({ pointIsVerified: true })), '可直接导航')
  assert.equal(resolveMapPoiStatusText(samplePoi()), '可先导航到附近 · 入口以现场为准')
  assert.match(resolveMapPoiStatusText(samplePoi({
    coordinateVerification: 'native-map-session'
  })), /只在本次显示/)

  const provided = ['现场先看指示牌']
  assert.deepEqual(buildMapPoiUseChecklist(samplePoi({ usageChecklist: provided })), provided)

  const owner = buildMapPoiUseChecklist(samplePoi())
  assert.match(owner[0]!, /导航到附近/)
  assert.match(owner.join('\n'), /宿管|辅导员/)
  assert.match(owner[2]!, /纠错入口/)
  assert.doesNotMatch(owner.join('\n'), /两次现场确认/)

  const express = buildMapPoiUseChecklist(samplePoi({ category: 'express' }))
  assert.match(express.join('\n'), /取件码/)

  const native = buildMapPoiUseChecklist(samplePoi({
    coordinateVerification: 'native-map-session',
    category: 'nearby'
  }))
  assert.match(native[0]!, /当前页面/)

  const preview = samplePoi({
    coordinateVerification: 'preview',
    usesPreviewPoint: true,
    referenceLabel: '平面图编号 29'
  })
  assert.equal(resolveMapPoiStatusText(preview), '平面图编号 29 · 可按编号找方向')
  assert.match(buildMapPoiUseChecklist(preview)[0]!, /按编号找方向/)
  assert.doesNotMatch(buildMapPoiUseChecklist(preview).join('\n'), /精确导航|文字方位/)

  assert.equal(buildMapPoiLocationCopyText(samplePoi()), '旧区1号楼 · 编号 12 · 旧区 · 马甲镇')
  assert.equal(formatMapAreaSquareMeters(null), '面积还未整理')
  assert.match(formatMapAreaSquareMeters(12500), /1\.25 公顷/)
  assert.equal(formatMapPerimeter(null), '边界长度还未整理')
  assert.match(formatMapPerimeter(2500), /2\.50 公里/)
  assert.match(formatMapPerimeter(800), /800/)
})

test('buildMapPlaceDetailsTarget only returns published place detail routes', () => {
  assert.deepEqual(
    buildMapPlaceDetailsTarget({ isApiPublished: true, slug: 'nanmen' }, '/map'),
    { path: '/places/nanmen', query: { from: '/map' } }
  )
  assert.equal(
    buildMapPlaceDetailsTarget({ isApiPublished: false, slug: 'nanmen' }, '/map'),
    undefined
  )
  assert.equal(
    buildMapPlaceDetailsTarget({ isApiPublished: true, slug: '' }, '/map'),
    undefined
  )
})

test('buildMapPlaceFeedbackTarget and official plan number stay pure', () => {
  assert.equal(
    buildMapPlaceFeedbackTarget({ isApiPublished: false, id: 'p1', name: '南门' }, '/map'),
    undefined
  )
  assert.deepEqual(
    buildMapPlaceFeedbackTarget({ isApiPublished: true, id: 'p1', name: '南门' }, '/map'),
    {
      path: '/feedback',
      query: {
        targetType: 'place',
        targetId: 'p1',
        targetName: '南门',
        type: 'place_error',
        from: '/map'
      }
    }
  )
  assert.equal(resolveOfficialPlanNumber(null), null)
  assert.equal(resolveOfficialPlanNumber({ officialPlanNumber: '12' }), '12')
  assert.equal(resolveOfficialPlanNumber({ officialPlanNumber: null }), null)
})

test('map list filtering and mobile sheet helpers stay pure', () => {
  function samplePlace(overrides: Partial<import('../app/utils/public-catalog').PublicMapPlace> & Pick<import('../app/utils/public-catalog').PublicMapPlace, 'id' | 'name' | 'scope' | 'category'>): import('../app/utils/public-catalog').PublicMapPlace {
    return {
      id: overrides.id,
      slug: overrides.slug ?? overrides.id,
      name: overrides.name,
      scope: overrides.scope,
      category: overrides.category,
      summary: overrides.summary ?? '',
      body: overrides.body ?? '',
      address: overrides.address ?? null,
      campusArea: overrides.campusArea ?? null,
      openingHours: overrides.openingHours ?? null,
      phone: overrides.phone ?? null,
      usageChecklist: overrides.usageChecklist ?? [],
      point: overrides.point ?? null,
      pointIsVerified: overrides.pointIsVerified ?? false,
      usesPreviewPoint: overrides.usesPreviewPoint ?? false,
      referenceLabel: overrides.referenceLabel ?? null,
      officialPlanNumber: overrides.officialPlanNumber ?? null,
      coordinateVerification: overrides.coordinateVerification ?? 'preview',
      coordinateSystem: overrides.coordinateSystem ?? null,
      navigationUrl: overrides.navigationUrl ?? null,
      isApiPublished: overrides.isApiPublished ?? false,
      searchText: overrides.searchText ?? overrides.name
    }
  }

  const campus = samplePlace({ id: 'c1', name: '南门', scope: 'campus', category: 'gate' })
  const nearby = samplePlace({ id: 'n1', name: '洗衣店', scope: 'nearby', category: 'nearby', searchText: '洗衣店 洗衣' })
  const ownerOnly = samplePlace({
    id: 'o1',
    name: '旧区商业区',
    scope: 'campus',
    category: 'service',
    coordinateVerification: 'owner-map-only'
  })

  assert.deepEqual(
    filterPublicMapPlacesByScope([campus, nearby], 'campus').map(p => p.id),
    ['c1']
  )
  assert.deepEqual(
    filterOwnerMapPlacesInScope([campus, ownerOnly], 'campus').map(p => p.id),
    ['o1']
  )
  assert.deepEqual(
    filterPublicMapPlacesForMapList([campus, nearby, ownerOnly], {
      query: '',
      activeScope: 'campus',
      activeCategory: 'gate'
    }).map(p => p.id),
    ['c1']
  )
  assert.deepEqual(
    filterPublicMapPlacesForMapList([campus, nearby], {
      query: '洗衣',
      activeScope: null,
      activeCategory: 'gate'
    }).map(p => p.id),
    ['n1']
  )

  const area = {
    id: 'a1',
    name: '旧区商业区',
    description: '商铺集中',
    category: 'commercial',
    tags: ['商业'],
    polygon: [
      { lng: 118.9, lat: 25.1 },
      { lng: 118.91, lat: 25.1 },
      { lng: 118.91, lat: 25.11 }
    ],
    center: { lng: 118.905, lat: 25.105 },
    areaSquareMeters: 1000,
    perimeterMeters: 400
  } as import('../map/core/types').MapArea

  assert.deepEqual(
    filterMapAreasForMapSearch([area], { query: '', activeScope: 'campus' }),
    []
  )
  assert.deepEqual(
    filterMapAreasForMapSearch([area], { query: '商业', activeScope: 'nearby' }),
    []
  )
  assert.equal(
    filterMapAreasForMapSearch([area], { query: '商业', activeScope: 'campus' }).length,
    1
  )

  assert.equal(
    resolveMobileSheetHeightClass('collapsed'),
    'h-0 overflow-hidden border-0 shadow-none pointer-events-none'
  )
  assert.equal(
    resolveMobileSheetHeightClass('half'),
    'h-[min(326px,max(0px,calc((var(--map-sheet-space,100dvh)_-_12px)_*_0.65)))]'
  )
  assert.equal(
    resolveMobileSheetHeightClass('expanded'),
    'h-[max(0px,calc(var(--map-sheet-space,100dvh)_-_12px))]'
  )

  assert.deepEqual(resolveMobileSheetAnchors(708, 812, 34), { collapsed: 0, half: 326, expanded: 566 })
  const anchors = resolveMobileSheetAnchors(800, 800)
  assert.deepEqual(anchors, { collapsed: 0, half: 326, expanded: 692 })
  assert.equal(resolveMobileSheetStateFromHeight(40, anchors), 'collapsed')
  assert.equal(resolveMobileSheetStateFromHeight(300, anchors), 'half')
  assert.equal(resolveMobileSheetStateFromHeight(700, anchors), 'expanded')
  assert.deepEqual(resolveBusSheetAnchors(anchors), { collapsed: 84, half: 326, expanded: 548 })
  assert.deepEqual(resolveTransitSheetAnchors(anchors), { collapsed: 0, half: 400, expanded: 548 })

  const standardPhoneAnchors = resolveMobileSheetAnchors(844, 844)
  assert.deepEqual(standardPhoneAnchors, { collapsed: 0, half: 326, expanded: 736 })
  assert.ok(standardPhoneAnchors.collapsed < standardPhoneAnchors.half && standardPhoneAnchors.half < standardPhoneAnchors.expanded)

  const shortViewportAnchors = resolveMobileSheetAnchors(420, 420)
  assert.deepEqual(shortViewportAnchors, { collapsed: 0, half: 203, expanded: 312 })
  assert.ok(shortViewportAnchors.collapsed < shortViewportAnchors.half && shortViewportAnchors.half < shortViewportAnchors.expanded)

  const ultraShortViewportAnchors = resolveMobileSheetAnchors(240, 240)
  assert.deepEqual(ultraShortViewportAnchors, { collapsed: 0, half: 86, expanded: 132 })
  assert.ok(ultraShortViewportAnchors.collapsed < ultraShortViewportAnchors.half && ultraShortViewportAnchors.half < ultraShortViewportAnchors.expanded)
  assert.deepEqual(resolveBusSheetAnchors(resolveMobileSheetAnchors(300, 300)), { collapsed: 84, half: 112, expanded: 112 })
  assert.deepEqual(resolveTransitSheetAnchors(resolveMobileSheetAnchors(300, 300)), { collapsed: 0, half: 192, expanded: 192 })

  assert.deepEqual(resolveMobileSheetAnchors(0, 0), { collapsed: 0, half: 0, expanded: 0 })
  // dock 搜索抬起面板是显式意图（折叠态才会抬），不是 POI 选中那条「强制折叠」的反面。
  assert.equal(resolveDockSearchMobileSheetState('collapsed'), 'half')
  assert.equal(resolveDockSearchMobileSheetState('half'), 'half')
  assert.equal(resolveDockSearchMobileSheetState('expanded'), 'expanded')

  assert.equal(resolveInitialMapViewMode({
    activeScope: 'nearby',
    publishedCount: 0,
    ownerMapCount: 0
  }), 'geographic')
  // 手机端一进来就要能点楼栋看详情，平面图是图片、点不了，所以一律给地图。
  assert.equal(resolveInitialMapViewMode({
    activeScope: null,
    publishedCount: 0,
    ownerMapCount: 0
  }), 'geographic')
  assert.equal(resolveInitialMapViewMode({
    activeScope: null,
    publishedCount: 2,
    ownerMapCount: 0
  }), 'geographic')
})

const sampleArea: MapArea = {
  id: 'a1',
  name: 'A',
  strokeColor: '#176f46',
  fillColor: '#176f46',
  areaSquareMeters: null,
  perimeterMeters: null,
  paths: [],
  geometrySource: 'wia-shape-batch'
}

const areaFixture2: MapArea = {
  id: 'area-1',
  name: 'Area',
  strokeColor: '#176f46',
  fillColor: '#176f46',
  areaSquareMeters: null,
  perimeterMeters: null,
  paths: [],
  geometrySource: 'wia-shape-batch'
}

function partialPlace(overrides: Partial<PublicMapPlace> & Pick<PublicMapPlace, 'id' | 'name'>): PublicMapPlace {
  return {
    slug: null,
    scope: 'campus',
    category: 'service',
    summary: '',
    body: '',
    address: null,
    campusArea: null,
    openingHours: null,
    phone: null,
    usageChecklist: [],
    point: null,
    pointIsVerified: false,
    usesPreviewPoint: false,
    referenceLabel: null,
    officialPlanNumber: null,
    coordinateVerification: 'preview',
    coordinateSystem: null,
    navigationUrl: null,
    isApiPublished: false,
    searchText: overrides.name,
    ...overrides
  }
}

test('map selection, display options and auto-select decisions stay pure', () => {
  const source = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
  const utilSource = readFileSync(resolve('app/utils/map-presentation.ts'), 'utf8')

  assert.match(source, /resolveAutoSelectSearchDecision/)
  // resolveSelectedPublicMapPlace 与平面图编号决策在拆分时搬进 useMapPoi；
  // filterMapAreasForProviderScope 搬进 useMapFilter，断言目标改成各自归属文件。
  assert.match(poiComposableSource, /resolveSelectedPublicMapPlace/)
  assert.match(source, /toggleMapDisplayOption/)
  assert.match(source, /withMapLabelSize/)
  assert.match(filterComposableSource, /filterMapAreasForProviderScope/)
  assert.match(poiComposableSource, /resolveSelectOfficialPlanNumberDecision/)
  assert.doesNotMatch(source, /function (?:resolveSelectedPublicMapPlace|resolveSelectOfficialPlanNumberDecision|filterMapAreasForProviderScope)\(/)
  assert.match(source, /class="absolute inset-0 isolate min-h-0 min-w-0 overflow-hidden/)
  assert.match(utilSource, /export function findPublicMapPlaceByOfficialPlanNumber/)
  assert.match(utilSource, /export function resolveAutoSelectSearchDecision/)
  assert.match(utilSource, /export function toggleMapDisplayOption/)
  // 标签样式已从 map/index.vue 的 .map-workspace 规则迁到 provider 的内联样式
  // （marker 内容是运行时 DOM，无法用页面级 CSS 命中选中态）。这里改为断言
  // provider 真的把「showLabels 控制显隐」和「选中态改边框/字重」写进了样式。
  const amapSource = readFileSync(resolve('map/providers/amap/provider.ts'), 'utf8')
  assert.match(amapSource, /yeu-amap-poi-label-selected/)
  assert.match(amapSource, /yeu-amap-area-label-selected/)
  assert.match(amapSource, /display:\$\{this\.displayOptions\.showLabels \? 'block' : 'none'\}/)
  // 名字改成无白底的紧凑文字：不加边框、不铺背景，只靠白色描边保可读。
  assert.match(amapSource, /background:transparent/)
  assert.match(amapSource, /text-shadow:0 0 2px #fff/)
  assert.match(amapSource, /top:44px/)
  assert.doesNotMatch(amapSource, /border:1px solid \$\{selected \? '#176f46'/)
  assert.match(amapSource, /areaLabelStyle\(/)
  assert.doesNotMatch(source, /\.map-workspace \.yeu-amap-poi-label/)
  assert.equal(defaultMapDisplayOptions.labelSize, 'small')

  const toggled = toggleMapDisplayOption({
    showPois: true,
    showAreas: true,
    showLabels: true,
    autoCluster: true,
    labelSize: 'medium'
  }, 'showLabels')
  assert.equal(toggled.showLabels, false)
  assert.equal(withMapLabelSize(toggled, 'large').labelSize, 'large')
  assert.equal(resolveMapUnsupportedBaseStyleMessage(), '当前地图暂不支持这个显示选项')

  const areas: MapArea[] = [sampleArea]
  assert.deepEqual(filterMapAreasForProviderScope(areas, 'nearby'), [])
  assert.equal(filterMapAreasForProviderScope(areas, 'campus').length, 1)

  assert.equal(resolveSelectedMapPoiId([{ id: 'p1' }, { id: 'p2' }], 'p2'), 'p2')
  assert.equal(resolveSelectedMapPoiId([{ id: 'p1' }], 'missing'), null)

  const placeA = partialPlace({ id: 'p1', name: 'A', officialPlanNumber: '12' })
  const placeB = partialPlace({ id: 'native-1', name: 'B', coordinateVerification: 'native-map-session' })
  assert.equal(resolveSelectedPublicMapPlace({
    places: [placeA],
    selectedNativePlace: placeB,
    nativeSearchResults: [],
    selectedPoiId: 'p1'
  })?.id, 'p1')
  assert.equal(resolveSelectedPublicMapPlace({
    places: [],
    selectedNativePlace: placeB,
    nativeSearchResults: [],
    selectedPoiId: 'native-1'
  })?.id, 'native-1')
  assert.equal(findPublicMapPlaceByOfficialPlanNumber([placeA], '12')?.id, 'p1')
  assert.equal(findPublicMapPlaceByOfficialPlanNumber([placeA], '99'), undefined)

  assert.equal(resolveAutoSelectSearchDecision({
    query: '  ',
    activeCategory: 'all',
    lastAutoLocatedSearchKey: 'x',
    visiblePois: [placeA],
    visibleAreas: [],
    selectedAreaId: null,
    selectedPoiId: null,
    nativeSearchResults: []
  }).action, 'clear-key')

  const selectPoi = resolveAutoSelectSearchDecision({
    query: 'A',
    activeCategory: 'all',
    lastAutoLocatedSearchKey: '',
    visiblePois: [placeA],
    visibleAreas: [],
    selectedAreaId: null,
    selectedPoiId: null,
    nativeSearchResults: []
  })
  assert.equal(selectPoi.action, 'select-poi')
  if (selectPoi.action === 'select-poi') {
    assert.equal(selectPoi.target.id, 'p1')
    assert.equal(selectPoi.autoKey, 'A|all|p1|')
  }

  const sameKey = resolveAutoSelectSearchDecision({
    query: 'A',
    activeCategory: 'all',
    lastAutoLocatedSearchKey: 'A|all|p1|',
    visiblePois: [placeA],
    visibleAreas: [],
    selectedAreaId: null,
    selectedPoiId: null,
    nativeSearchResults: []
  })
  assert.equal(sameKey.action, 'noop')

  const area = areaFixture2
  const selectArea = resolveAutoSelectSearchDecision({
    query: 'Area',
    activeCategory: 'all',
    lastAutoLocatedSearchKey: '',
    visiblePois: [],
    visibleAreas: [area],
    selectedAreaId: null,
    selectedPoiId: null,
    nativeSearchResults: []
  })
  assert.equal(selectArea.action, 'select-area')
  if (selectArea.action === 'select-area') {
    assert.equal(selectArea.targetArea.id, 'area-1')
  }
})

test('selectPoi and map click selection decisions stay pure', () => {
  const source = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
  const utilSrc = readFileSync(resolve('app/utils/map-presentation.ts'), 'utf8')

  // selectPoi/地图点击的决策函数在拆分时搬进 useMapPoi，页面只剩调用，实现体禁止内联。
  assert.match(poiComposableSource, /resolveSelectPoiApplyDecision/)
  assert.match(poiComposableSource, /resolveMapPoiClickApply/)
  assert.match(source, /canShowOfficialCampusPlan/)
  assert.doesNotMatch(source, /function (?:resolveSelectPoiApplyDecision|resolveMapPoiClickApply)\(/)
  assert.match(utilSrc, /export function resolveSelectPoiUiDecision/)
  assert.match(utilSrc, /export function resolveMapPoiClickSelection/)
  assert.match(utilSrc, /export function resolveSelectPoiApplyDecision/)
  assert.match(utilSrc, /export function resolveMapPoiClickApply/)
  assert.doesNotMatch(source, /if \(mobileSheetState\.value === 'collapsed'\) mobileSheetState\.value = 'half'/)
  assert.doesNotMatch(source, /if \(poi\.usesPreviewPoint && canShowOfficialPlan\.value\) mapViewMode\.value = 'official-plan'/)
  assert.doesNotMatch(source, /poi\.coordinateVerification === 'native-map-session' \? poi : null/)

  assert.equal(canShowOfficialCampusPlan('nearby'), false)
  assert.equal(canShowOfficialCampusPlan('campus'), true)
  assert.equal(resolveSelectPoiMobileSheetState('collapsed'), 'collapsed')
  assert.equal(resolveSelectPoiMobileSheetState('half'), 'collapsed')
  assert.equal(resolveSelectPoiMobileSheetState('expanded'), 'collapsed')
  assert.equal(resolveSelectPoiMapViewMode({
    usesPreviewPoint: true,
    canShowOfficialPlan: true,
    currentMode: 'geographic'
  }), 'geographic')
  assert.equal(resolveSelectPoiMapViewMode({
    usesPreviewPoint: true,
    canShowOfficialPlan: false,
    currentMode: 'geographic'
  }), 'geographic')
  assert.equal(resolveSelectPoiMapViewMode({
    usesPreviewPoint: false,
    canShowOfficialPlan: true,
    currentMode: 'geographic'
  }), 'geographic')

  const previewPlace = partialPlace({
    id: 'preview-1',
    name: 'Preview',
    usesPreviewPoint: true,
    point: { lng: 118.5, lat: 25.1 },
    coordinateVerification: 'owner-map-only'
  })
  const nativePlace = partialPlace({
    id: 'native-2',
    name: 'Native',
    usesPreviewPoint: false,
    point: { lng: 118.6, lat: 25.2 },
    coordinateVerification: 'native-map-session'
  })
  const noPoint = partialPlace({
    id: 'nopoint',
    name: 'NoPoint',
    point: null,
    usesPreviewPoint: false
  })

  assert.equal(resolveSelectPoiFlyAction(previewPlace), 'fly-to-poi')
  assert.equal(resolveSelectPoiFlyAction(nativePlace), 'fly-to-point')
  assert.equal(resolveSelectPoiFlyAction(noPoint), 'none')

  const ui = resolveSelectPoiUiDecision({
    poi: previewPlace,
    mobileSheetState: 'collapsed',
    mapViewMode: 'geographic',
    canShowOfficialPlan: true
  })
  assert.equal(ui.mobileSheetState, 'collapsed')
  assert.equal(ui.mapViewMode, 'geographic')
  assert.equal(ui.selectedNativePlace, null)
  assert.equal(ui.providerSelectedPoiId, 'preview-1')
  assert.equal(ui.flyAction, 'fly-to-poi')

  const uiNative = resolveSelectPoiUiDecision({
    poi: nativePlace,
    mobileSheetState: 'expanded',
    mapViewMode: 'geographic',
    canShowOfficialPlan: true
  })
  assert.equal(uiNative.mobileSheetState, 'collapsed')
  assert.equal(uiNative.mapViewMode, 'geographic')
  assert.equal(uiNative.selectedNativePlace?.id, 'native-2')
  assert.equal(uiNative.flyAction, 'fly-to-point')

  assert.deepEqual(resolveMapPoiClickSelection({ poi: null, nativePlaceId: null }), {
    clearArea: false,
    selectedPoiId: null,
    expandSidebarAndScroll: false
  })
  assert.deepEqual(resolveMapPoiClickSelection({
    poi: { id: 'catalog-1', source: 'catalog' as never },
    nativePlaceId: null
  }), {
    clearArea: true,
    selectedPoiId: 'catalog-1',
    expandSidebarAndScroll: true
  })
  assert.deepEqual(resolveMapPoiClickSelection({
    poi: { id: 'amap-x', source: 'amap-native' as never },
    nativePlaceId: 'native-resolved'
  }), {
    clearArea: true,
    selectedPoiId: 'native-resolved',
    expandSidebarAndScroll: false
  })
})

test('map initial selection, filtered map pois and list-change clear stay pure', () => {
  const source = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
  const utilSrc = readFileSync(resolve('app/utils/map-presentation.ts'), 'utf8')

  // 初始分类/过滤结果/列表变更清空在拆分时分别搬进 useMapFilter 与 useMapPoi。
  assert.match(filterComposableSource, /resolveInitialMapCategoryId/)
  assert.match(source, /resolveInitialSelectedMapPoiId/)
  assert.match(filterComposableSource, /buildFilteredMapPois/)
  assert.match(poiComposableSource, /shouldClearSelectedMapPoiOnListChange/)
  assert.match(poiComposableSource, /resolveSelectOfficialPlanNumberDecision/)
  assert.doesNotMatch(source, /function (?:resolveInitialMapCategoryId|buildFilteredMapPois|shouldClearSelectedMapPoiOnListChange)\(/)
  assert.match(utilSrc, /export function resolveOfficialPlanHotspotSelectionReset/)
  assert.match(utilSrc, /export function shouldClearSelectedMapPoiOnListChange/)
  assert.doesNotMatch(source, /categoryIds\.has\(initialCategory\) \? initialCategory : 'all'/)
  assert.doesNotMatch(source, /selectedIsNativeDetail/)
  assert.doesNotMatch(source, /filteredPois\.value\.flatMap/)

  assert.equal(resolveInitialMapCategoryId('dorm', new Set(['all', 'dorm'])), 'dorm')
  assert.equal(resolveInitialMapCategoryId('missing', new Set(['all', 'dorm'])), 'all')
  assert.equal(resolveInitialMapCategoryId(null, new Set(['all'])), 'all')

  const places = [
    partialPlace({ id: 'p1', name: 'A', slug: 'place-a' }),
    partialPlace({ id: 'p2', name: 'B', slug: 'place-b' })
  ]
  assert.equal(resolveInitialSelectedMapPoiId(places, 'place-b'), 'p2')
  assert.equal(resolveInitialSelectedMapPoiId(places, 'p1'), 'p1')
  assert.equal(resolveInitialSelectedMapPoiId(places, 'nope'), null)
  assert.equal(resolveInitialSelectedMapPoiId(places, null), null)

  const withPoint = partialPlace({
    id: 'geo-1',
    name: 'Geo',
    point: { lng: 118.5, lat: 25.1, crs: 'WGS84' as const },
    pointIsVerified: true,
    coordinateVerification: 'verified',
    coordinateSystem: 'WGS84'
  })
  const withoutPoint = partialPlace({ id: 'no-geo', name: 'NoGeo', point: null })
  const mapPois = buildFilteredMapPois([withPoint, withoutPoint])
  assert.equal(mapPois.length, 1)
  assert.equal(mapPois[0]?.id, 'geo-1')

  assert.equal(shouldClearSelectedMapPoiOnListChange({
    selectedPoiId: null,
    filteredPlaces: places,
    nativeSearchResults: [],
    selectedNativePlaceId: null
  }), false)
  assert.equal(shouldClearSelectedMapPoiOnListChange({
    selectedPoiId: 'p1',
    filteredPlaces: places,
    nativeSearchResults: [],
    selectedNativePlaceId: null
  }), false)
  assert.equal(shouldClearSelectedMapPoiOnListChange({
    selectedPoiId: 'gone',
    filteredPlaces: places,
    nativeSearchResults: [],
    selectedNativePlaceId: null
  }), true)
  assert.equal(shouldClearSelectedMapPoiOnListChange({
    selectedPoiId: 'native-x',
    filteredPlaces: places,
    nativeSearchResults: [{ id: 'native-x' }],
    selectedNativePlaceId: null
  }), false)
  assert.equal(shouldClearSelectedMapPoiOnListChange({
    selectedPoiId: 'native-detail',
    filteredPlaces: places,
    nativeSearchResults: [],
    selectedNativePlaceId: 'native-detail'
  }), false)

  assert.deepEqual(resolveOfficialPlanHotspotSelectionReset(), {
    searchQuery: '',
    activeCategory: 'all',
    sidebarCollapsed: false
  })
})

test('area selected / select area / auto-select apply stay pure', () => {
  const source = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
  const utilSrc = readFileSync(resolve('app/utils/map-presentation.ts'), 'utf8')

  // 区域选中/选择区域的决策在拆分时搬进 useMapPoi；自动选中的应用仍在页面。
  assert.match(poiComposableSource, /resolveAreaSelectedDecision/)
  assert.match(poiComposableSource, /resolveSelectAreaDecision/)
  assert.match(source, /resolveAutoSelectSearchApply/)
  assert.doesNotMatch(source, /function (?:resolveAreaSelectedDecision|resolveSelectAreaDecision)\(/)
  assert.match(utilSrc, /export function resolveAreaSelectedDecision/)
  assert.match(utilSrc, /export function resolveSelectAreaDecision/)
  assert.match(utilSrc, /export function shouldScrollAfterAutoSelectPoi/)
  assert.match(utilSrc, /export function resolveAutoSelectSearchApply/)
  assert.doesNotMatch(source, /shouldScrollAfterAutoSelectPoi/)
  assert.doesNotMatch(source, /coordinateVerification !== 'native-map-session'/)

  const area = areaFixture2

  assert.deepEqual(resolveAreaSelectedDecision(null), {
    selectedArea: null,
    providerSelectedAreaId: null,
    clearSelectedPoi: false
  })
  assert.deepEqual(resolveAreaSelectedDecision(area), {
    selectedArea: area,
    providerSelectedAreaId: 'area-1',
    clearSelectedPoi: true
  })
  assert.deepEqual(resolveSelectAreaDecision(area), {
    selectedArea: area,
    selectedPoiId: null,
    selectedNativePlace: null,
    providerSelectedPoiId: null,
    providerSelectedAreaId: 'area-1'
  })

  assert.equal(shouldScrollAfterAutoSelectPoi({
    coordinateVerification: 'verified'
  }), true)
  assert.equal(shouldScrollAfterAutoSelectPoi({
    coordinateVerification: 'native-map-session'
  }), false)

  const catalog = partialPlace({ id: 'c1', name: 'Catalog', coordinateVerification: 'verified' })
  const native = partialPlace({
    id: 'n1',
    name: 'Native',
    coordinateVerification: 'native-map-session'
  })

  assert.deepEqual(resolveAutoSelectSearchApply({ action: 'clear-key' }), { kind: 'clear-key' })
  assert.deepEqual(resolveAutoSelectSearchApply({ action: 'noop' }), { kind: 'noop' })
  assert.deepEqual(resolveAutoSelectSearchApply({
    action: 'select-poi',
    autoKey: 'q|all|c1',
    target: catalog
  }), {
    kind: 'select-poi',
    autoKey: 'q|all|c1',
    target: catalog,
    expandSidebar: true,
    scrollToPoiId: 'c1'
  })
  assert.deepEqual(resolveAutoSelectSearchApply({
    action: 'select-poi',
    autoKey: 'q|all|n1',
    target: native
  }), {
    kind: 'select-poi',
    autoKey: 'q|all|n1',
    target: native,
    expandSidebar: true,
    scrollToPoiId: null
  })
  assert.deepEqual(resolveAutoSelectSearchApply({
    action: 'select-area',
    autoKey: 'q|all|area-1',
    targetArea: area
  }), {
    kind: 'select-area',
    autoKey: 'q|all|area-1',
    targetArea: area,
    expandSidebar: true
  })
})

test('close / category / fit / search-reset decisions stay pure', () => {
  const source = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
  const utilSrc = readFileSync(resolve('app/utils/map-presentation.ts'), 'utf8')

  // 关闭详情/分类切换/适配视野在拆分时分别搬进 useMapPoi 与 useMapFilter；搜索重置仍在页面。
  assert.match(poiComposableSource, /resolveClosePoiDetailsDecision/)
  assert.match(poiComposableSource, /resolveCloseAreaDetailsDecision/)
  assert.match(filterComposableSource, /resolveSetCategoryDecision/)
  assert.match(filterComposableSource, /resolveFitToVisiblePoisDecision/)
  assert.match(source, /resolveSearchQueryChangeReset/)
  assert.doesNotMatch(source, /function (?:resolveClosePoiDetailsDecision|resolveCloseAreaDetailsDecision|resolveSetCategoryDecision|resolveFitToVisiblePoisDecision)\(/)
  assert.match(utilSrc, /export function resolveClosePoiDetailsDecision/)
  assert.match(utilSrc, /export function resolveCloseAreaDetailsDecision/)
  assert.match(utilSrc, /export function resolveSetCategoryDecision/)
  assert.match(utilSrc, /export function resolveFitToVisiblePoisDecision/)
  assert.match(utilSrc, /export function resolveSearchQueryChangeReset/)
  assert.doesNotMatch(source, /activeCategory\.value = categoryId\s*\r?\n\s*closePoiDetails\(\)/)
  assert.doesNotMatch(source, /closePoiDetails\(\)\s*\r?\n\s*closeAreaDetails\(\)\s*\r?\n\s*mapProvider\.value\?\.fitToPois\(\)/)
  assert.doesNotMatch(source, /lastAutoLocatedSearchKey = ''\s*\r?\n\s*selectedNativePlace\.value = null\s*\r?\n\s*queueNativeSearch\(\)/)

  assert.deepEqual(resolveClosePoiDetailsDecision(), {
    selectedPoiId: null,
    selectedNativePlace: null,
    providerSelectedPoiId: null
  })
  assert.deepEqual(resolveCloseAreaDetailsDecision(), {
    selectedArea: null,
    providerSelectedAreaId: null
  })
  assert.deepEqual(resolveSetCategoryDecision('food'), {
    activeCategory: 'food',
    selectedPoiId: null,
    selectedNativePlace: null,
    providerSelectedPoiId: null
  })
  assert.deepEqual(resolveFitToVisiblePoisDecision(), {
    selectedPoiId: null,
    selectedNativePlace: null,
    selectedArea: null,
    providerSelectedPoiId: null,
    providerSelectedAreaId: null,
    shouldFitToPois: true
  })
  assert.deepEqual(resolveSearchQueryChangeReset(), {
    lastAutoLocatedSearchKey: '',
    selectedNativePlace: null
  })
})

test('selectPoi apply / map click apply / official plan number decisions stay pure', () => {
  const source = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
  const utilSrc = readFileSync(resolve('app/utils/map-presentation.ts'), 'utf8')

  // selectPoi 应用/点击应用/平面图编号三个决策在拆分时搬进 useMapPoi，页面禁止内联实现体。
  assert.match(poiComposableSource, /resolveSelectPoiApplyDecision/)
  assert.match(poiComposableSource, /resolveMapPoiClickApply/)
  assert.match(poiComposableSource, /resolveSelectOfficialPlanNumberDecision/)
  assert.doesNotMatch(source, /function (?:resolveSelectPoiApplyDecision|resolveMapPoiClickApply|resolveSelectOfficialPlanNumberDecision)\(/)
  assert.match(utilSrc, /export function resolveSelectPoiApplyDecision/)
  assert.match(utilSrc, /export function resolveMapPoiClickApply/)
  assert.match(utilSrc, /export function resolveSelectOfficialPlanNumberDecision/)
  assert.doesNotMatch(source, /selectedArea\.value = null\s*\r?\n\s*mapProvider\.value\?\.setSelectedArea\(null\)\s*\r?\n\s*const decision = resolveSelectPoiUiDecision/)
  assert.doesNotMatch(source, /resolveMapPoiClickSelection\(\{/)
  assert.doesNotMatch(source, /findPublicMapPlaceByOfficialPlanNumber\(places\.value/)
  assert.doesNotMatch(source, /resolveOfficialPlanHotspotSelectionReset\(\)/)

  const catalogPoi = partialPlace({
    id: 'place-demo',
    name: 'Demo Building',
    point: { lng: 118.5, lat: 25.1 },
    usesPreviewPoint: false,
    pointIsVerified: true,
    coordinateVerification: 'owner-map-only',
    officialPlanNumber: '08'
  })

  const apply = resolveSelectPoiApplyDecision({
    poi: catalogPoi,
    mobileSheetState: 'collapsed',
    mapViewMode: 'geographic',
    canShowOfficialPlan: true
  })
  assert.equal(apply.selectedArea, null)
  assert.equal(apply.providerSelectedAreaId, null)
  assert.equal(apply.selectedPoiId, 'place-demo')
  assert.equal(apply.selectedNativePlace, null)
  assert.equal(apply.providerSelectedPoiId, 'place-demo')
  assert.equal(apply.mobileSheetState, 'collapsed')
  assert.equal(apply.mapViewMode, 'geographic')
  assert.equal(apply.flyAction, 'fly-to-poi')

  const click = resolveMapPoiClickApply({
    poi: { id: 'place-demo', source: 'catalog' },
    nativePlace: null
  })
  assert.equal(click.clearArea, true)
  assert.equal(click.selectedPoiId, 'place-demo')
  assert.equal(click.selectedNativePlace, null)
  assert.equal(click.providerSelectedPoiId, 'place-demo')
  assert.equal(click.expandSidebarAndScroll, true)
  assert.equal(click.scrollToPoiId, 'place-demo')

  const clickClear = resolveMapPoiClickApply({ poi: null, nativePlace: null })
  assert.equal(clickClear.clearArea, false)
  assert.equal(clickClear.selectedPoiId, null)
  assert.equal(clickClear.expandSidebarAndScroll, false)
  assert.equal(clickClear.scrollToPoiId, null)

  const planHit = resolveSelectOfficialPlanNumberDecision([catalogPoi], '08')
  assert.ok(planHit)
  assert.equal(planHit!.poi.id, 'place-demo')
  assert.equal(planHit!.searchQuery, '')
  assert.equal(planHit!.activeCategory, 'all')
  assert.equal(planHit!.sidebarCollapsed, false)

  const planMiss = resolveSelectOfficialPlanNumberDecision([catalogPoi], '99')
  assert.equal(planMiss, null)
})

test('map/plan mode switch keeps selection and focuses the basemap', () => {
  const withPoint = {
    id: 'p1',
    point: { lng: 118.8, lat: 25.1 },
    usesPreviewPoint: false
  }
  const withoutPoint = {
    id: 'p2',
    point: null,
    usesPreviewPoint: true
  }

  assert.deepEqual(
    resolveMapViewModeSwitchDecision({
      nextMode: 'geographic',
      currentMode: 'geographic',
      selectedPoi: withPoint,
      mobileSheetState: 'half'
    }),
    {
      mapViewMode: 'geographic',
      mobileSheetState: null,
      providerSelectedPoiId: null,
      cameraAction: 'none',
      keepSelection: true
    }
  )

  assert.deepEqual(
    resolveMapViewModeSwitchDecision({
      nextMode: 'official-plan',
      currentMode: 'geographic',
      selectedPoi: withPoint,
      mobileSheetState: 'half'
    }),
    {
      mapViewMode: 'official-plan',
      mobileSheetState: 'collapsed',
      providerSelectedPoiId: null,
      cameraAction: 'none',
      keepSelection: true
    }
  )

  assert.deepEqual(
    resolveMapViewModeSwitchDecision({
      nextMode: 'geographic',
      currentMode: 'official-plan',
      selectedPoi: withPoint,
      mobileSheetState: 'full'
    }),
    {
      mapViewMode: 'geographic',
      mobileSheetState: 'collapsed',
      providerSelectedPoiId: 'p1',
      cameraAction: 'fly-to-point',
      keepSelection: true
    }
  )

  assert.deepEqual(
    resolveMapViewModeSwitchDecision({
      nextMode: 'geographic',
      currentMode: 'official-plan',
      selectedPoi: withoutPoint,
      mobileSheetState: 'half'
    }),
    {
      mapViewMode: 'geographic',
      mobileSheetState: 'collapsed',
      providerSelectedPoiId: 'p2',
      cameraAction: 'fly-to-poi',
      keepSelection: true
    }
  )

  assert.deepEqual(
    resolveMapViewModeSwitchDecision({
      nextMode: 'official-plan',
      currentMode: 'geographic',
      selectedPoi: null,
      mobileSheetState: 'half'
    }),
    {
      mapViewMode: 'official-plan',
      mobileSheetState: null,
      providerSelectedPoiId: null,
      cameraAction: 'none',
      keepSelection: false
    }
  )
})

test('关闭地点详情不触发重新适配视野', () => {
  const base = {
    scope: 'map',
    selectedPoiId: null,
    selectedArea: null,
    places: [],
    filteredPlaces: [],
    filtersChanged: false
  }
  const cleared = resolveMapRouteApplyDecision({ ...base, selectionCleared: true })
  assert.equal(cleared.cameraAction.kind, 'none')

  const fresh = resolveMapRouteApplyDecision({ ...base })
  assert.equal(fresh.cameraAction.kind, 'fit-to-pois')

  const filtered = resolveMapRouteApplyDecision({ ...base, selectionCleared: true, filtersChanged: true })
  assert.equal(filtered.cameraAction.kind, 'fit-to-pois')
})
