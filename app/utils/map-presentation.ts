import type { MapArea, MapPoi } from '~~/map/core/types'
import type { MapDisplayOptions, MapLabelSize } from '~~/map/core/provider'
import { toMapPoi, type PublicMapPlace } from './public-catalog'
import { buildDetailFeedbackLink } from './feedback-context'
import { areaMatchesQuery, placeMatchesQuery } from './map-search'

export interface MapCategory {
  id: string
  label: string
  icon: string
}

export const MAP_LOAD_ERROR_MESSAGE = '可重试，或先看平面图与清单'

export type MapPoiStatusFields = Pick<
  PublicMapPlace,
  | 'pointIsVerified'
  | 'coordinateVerification'
  | 'coordinateSystem'
  | 'usesPreviewPoint'
  | 'referenceLabel'
  | 'category'
  | 'usageChecklist'
  | 'name'
  | 'campusArea'
  | 'address'
>

export const mapCategories: MapCategory[] = [
  { id: 'all', label: '全部', icon: 'i-lucide-layout-grid' },
  { id: 'campus-building', label: '教学', icon: 'i-lucide-school' },
  { id: 'dorm', label: '宿舍', icon: 'i-lucide-bed-single' },
  { id: 'food', label: '餐饮', icon: 'i-lucide-utensils' },
  { id: 'service', label: '服务', icon: 'i-lucide-landmark' },
  { id: 'express', label: '快递', icon: 'i-lucide-package' },
  { id: 'gate', label: '校门', icon: 'i-lucide-door-open' },
  { id: 'nearby', label: '周边', icon: 'i-lucide-store' }
]

export const mapCategoryIds = new Set(mapCategories.map(category => category.id))

export function resolveMapCategoryLabel(categoryId: string): string {
  return mapCategories.find(category => category.id === categoryId)?.label ?? '地点'
}

export function resolveMapCategoryIcon(categoryId: string): string {
  return mapCategories.find(category => category.id === categoryId)?.icon ?? 'i-lucide-map-pin'
}

export function resolveMapDataLabel(input: {
  publishedCount: number
  ownerMapCount: number
  hasPublicPlaceError: boolean
  activeScope: string | null | undefined
}): string {
  if (input.activeScope === 'nearby') return '周边生活'
  if (input.publishedCount) return '校园地点'
  if (input.ownerMapCount) return '校园地点'
  if (input.hasPublicPlaceError) return '地点清单'
  return '平面图地点'
}

export function resolveMapFallbackMessage(input: {
  ownerMapCount: number
  areaCount?: number
  hasPublicPlaceError: boolean
  activeScope: string | null | undefined
  publishedCount: number
}): string | null {
  if (input.ownerMapCount) {
    const areaText = input.areaCount ? `和 ${input.areaCount} 个区域` : ''
    return `可查找 ${input.ownerMapCount} 个地点${areaText}`
  }
  if (input.hasPublicPlaceError) {
    return '部分地点暂未显示'
  }
  if (input.activeScope === 'nearby' && !input.publishedCount) {
    return '附近地点较少'
  }
  if (!input.publishedCount) {
    return '可查平面图 47 个地点'
  }
  return null
}

export function buildMapPoiLocationCopyText(poi: Pick<MapPoiStatusFields, 'name' | 'referenceLabel' | 'campusArea' | 'address'>): string {
  return [
    poi.name,
    poi.referenceLabel,
    poi.campusArea,
    poi.address
  ].filter((value): value is string => Boolean(value)).join(' · ')
}

export function resolveMapPoiStatusText(poi: MapPoiStatusFields): string {
  if (poi.pointIsVerified) return '可直接导航'
  if (poi.coordinateVerification === 'owner-map-only') return '可先导航到附近 · 入口以现场为准'
  if (poi.coordinateVerification === 'native-map-session') return '地图搜索结果 · 只在本次显示'
  if (poi.coordinateVerification === 'verified' && poi.coordinateSystem) {
    return '已有位置 · 暂时无法在地图显示'
  }
  if (poi.usesPreviewPoint) return `${poi.referenceLabel ?? '平面图编号'} · 可按编号找方向`
  return '暂时没有地图位置'
}

export function buildMapPoiUseChecklist(poi: MapPoiStatusFields): string[] {
  if (poi.usageChecklist.length) return poi.usageChecklist

  if (poi.coordinateVerification === 'native-map-session') {
    return [
      '当前页面内的结果',
      '营业、价格、电话到店确认',
      '有帮助请提交反馈'
    ]
  }

  const checklist = poi.coordinateVerification === 'owner-map-only'
    ? [
        '可导航到附近，末段看门牌',
        '出发前再看学校通知',
        '偏差请走纠错入口'
      ]
    : poi.pointIsVerified
      ? [
          '可直达入口，现场看封路',
          '开放时间看部门通知',
          '入口变更请提交纠错'
        ]
      : [
          '平面图中按编号找方向',
          '到校再看楼名与门牌',
          '准确入口请提交纠错'
        ]

  if (poi.category === 'express') {
    checklist.push('取件码为准，品牌窗口不同')
  }
  if (poi.category === 'nearby') {
    checklist.push('营业与价格到店确认')
  }
  if (poi.category === 'food') {
    checklist.push('高峰排队，外卖看校门规则')
  }
  if (poi.category === 'dorm') {
    checklist.push('楼栋门禁问辅导员/宿管')
  }
  return checklist
}

export function formatMapAreaSquareMeters(value: number | null): string {
  if (value === null) return '面积还未整理'
  return value >= 10_000
    ? `${(value / 10_000).toFixed(2)} 公顷（${value.toLocaleString('zh-CN')} 平方米）`
    : `${value.toLocaleString('zh-CN')} 平方米`
}

export function formatMapPerimeter(value: number | null): string {
  if (value === null) return '边界长度还未整理'
  return value >= 1000 ? `${(value / 1000).toFixed(2)} 公里` : `${value.toLocaleString('zh-CN')} 米`
}

export function buildMapPlaceDetailsTarget(
  poi: Pick<PublicMapPlace, 'isApiPublished' | 'slug'>,
  fromPath: string
): { path: string, query: { from: string } } | undefined {
  if (!poi.isApiPublished || !poi.slug) return undefined
  return {
    path: `/places/${poi.slug}`,
    query: { from: fromPath }
  }
}

export function buildMapPlaceFeedbackTarget(
  poi: Pick<PublicMapPlace, 'isApiPublished' | 'id' | 'name'>,
  fromPath: string
) {
  if (!poi.isApiPublished) return undefined
  return buildDetailFeedbackLink({
    targetType: 'place',
    targetId: poi.id,
    targetName: poi.name,
    reasonType: 'place_error',
    from: fromPath
  })
}

export function resolveOfficialPlanNumber(
  poi: Pick<PublicMapPlace, 'officialPlanNumber'> | null | undefined
): string | null {
  return poi?.officialPlanNumber ?? null
}

export type MobileSheetState = 'collapsed' | 'half' | 'expanded'

export type MobileSheetAnchors = Record<MobileSheetState, number>

/**
 * 手机面板「返回一层」的动作。顺序写死在这一处：
 * 抽屉 → 视图 → 三态 → 交给浏览器。popstate 与桌面 Esc 共用这条判定。
 */
export type MapSheetBackAction = 'close-drawer' | 'to-sections' | 'collapse' | 'leave'

// T-029：手机面板只可能有这四个视图，收窄成联合后新增视图时编译期就会提醒补判定。
export type MapSheetBackView = 'sections' | 'all' | 'activity' | 'bus' | 'transit'

export type MapSheetHistorySync = 'push' | 'drop' | 'none'

/**
 * 守卫历史层：手机端任一非 collapsed 态都要有且仅有一层，收起到 collapsed 时撤掉。
 * drop 由页面调 history.back() 消费，否则会出现「第一次返回空转、第二次才离开」。
 */
export function resolveSheetHistorySync(input: { hasLayer: boolean, pushed: boolean }): MapSheetHistorySync {
  if (input.hasLayer) return input.pushed ? 'none' : 'push'
  return input.pushed ? 'drop' : 'none'
}

export function resolveSheetBackAction(input: {
  view: MapSheetBackView
  drawerOpen: boolean
  sheetState: MobileSheetState
}): MapSheetBackAction {
  if (input.drawerOpen) return 'close-drawer'
  if (input.view !== 'sections') return 'to-sections'
  if (input.sheetState !== 'collapsed') return 'collapse'
  return 'leave'
}

/**
 * Keep the draggable sheet aligned with the CSS height classes used by the
 * mobile map. The container height is preferred over the viewport so nested
 * layouts and safe-area insets do not let the sheet run past the map.
 */
export const MOBILE_SHEET_HALF_HEIGHT_PX = 326

export function resolveMobileSheetAnchors(
  containerHeight: number,
  viewportHeight: number
): MobileSheetAnchors {
  void viewportHeight
  const maxHeight = Math.max(0, containerHeight - 12)
  const halfHeight = Math.min(MOBILE_SHEET_HALF_HEIGHT_PX, Math.round(maxHeight * 0.65))
  return {
    collapsed: 0,
    half: halfHeight,
    expanded: maxHeight
  }
}

export function resolveMobileSheetStateFromHeight(
  height: number,
  anchors: MobileSheetAnchors
): MobileSheetState {
  const candidates: MobileSheetState[] = ['collapsed', 'half', 'expanded']
  const clampedHeight = Math.max(0, height)
  return candidates.reduce<MobileSheetState>((closest, state) => (
    Math.abs(anchors[state] - clampedHeight) < Math.abs(anchors[closest] - clampedHeight)
      ? state
      : closest
  ), 'collapsed')
}

/**
 * 叮叮车（校车实时）视图的三态高度：折叠 84 / 半屏 326 / 展开 ≤548。
 * 与地点列表共用同一块面板，但折叠态不是 h-0 —— 84px 折叠条本身要能点开，
 * 因此它和 resolveMobileSheetHeightClass 的 collapsed 互斥，由视图分支二选一。
 */
export function resolveBusSheetHeightClass(state: MobileSheetState): string {
  return ({
    collapsed: 'max-md:!h-[min(84px,max(0px,min(548px,calc(var(--map-workspace-h,100dvh)_-_5.75rem))))]',
    half: 'max-md:!h-[min(326px,max(0px,min(548px,calc(var(--map-workspace-h,100dvh)_-_5.75rem))))]',
    expanded: 'max-md:!h-[max(0px,min(548px,calc(var(--map-workspace-h,100dvh)_-_5.75rem)))]'
  } as const)[state]
}

/**
 * 叮叮车视图的拖拽锚点：折叠条 84 起拖，展开上限 548（再多就把地图压没了），
 * 且在独立浮卡态扣出底栏让位 80px，保证短屏下 collapsed <= half <= expanded 且不越出工作区。
 * 列表视图仍走 resolveMobileSheetAnchors，两者不互相污染。
 */
export function resolveBusSheetAnchors(fallback: MobileSheetAnchors): MobileSheetAnchors {
  const limit = Math.max(0, Math.min(548, fallback.expanded - 80))
  const collapsed = Math.min(84, limit)
  const half = Math.min(326, limit)
  return { collapsed, half, expanded: Math.max(half, limit) }
}

/**
 * 校外公交视图的半屏要比 326 高：头部 + 两张线路卡 + 方向条 + 在途车卡已经吃掉 156px，
 * 326 只剩 113px 站列，看不清样张里的「车卡 + 三站」。展开态仍与叮叮车同为 548 上限。
 */
export function resolveTransitSheetHeightClass(state: MobileSheetState): string {
  return ({
    collapsed: 'max-md:!h-0',
    half: 'max-md:!h-[min(400px,max(0px,min(548px,calc(var(--map-workspace-h,100dvh)_-_0.75rem))))]',
    expanded: 'max-md:!h-[max(0px,min(548px,calc(var(--map-workspace-h,100dvh)_-_0.75rem)))]'
  } as const)[state]
}

export function resolveTransitSheetAnchors(fallback: MobileSheetAnchors): MobileSheetAnchors {
  const limit = Math.max(0, Math.min(548, fallback.expanded))
  const half = Math.min(400, limit)
  return { collapsed: 0, half, expanded: Math.max(half, limit) }
}

/**
 * 近期活动视图：半屏 326、展开上限 548；它没有折叠残条（收起直接回 sections），
 * 所以 collapsed 锚点是 0，与 transit 同构。
 */
export function resolveActivitySheetAnchors(fallback: MobileSheetAnchors): MobileSheetAnchors {
  // 渲染侧的展开上限是容器高 - 5.75rem（底部浮卡让位 80px + 顶部 12px），拖拽锚点必须同口径：
  // fallback.expanded 是「容器高 - 12」，减掉两者差的 80px 就是渲染上限；否则小容器下展开比半屏还矮，
  // 拖到 548 也落不住。半屏同样不许超过这个上限，保证 collapsed ≤ half ≤ expanded。
  const limit = Math.max(0, Math.min(548, fallback.expanded - 80))
  const half = Math.min(326, limit)
  return { collapsed: 0, half, expanded: Math.max(half, limit) }
}

export function resolveMobileSheetHeightClass(state: MobileSheetState): string {
  return ({
    // Fully hide the list sheet on mobile so the map and floating place card stay usable.
    collapsed: 'h-0 overflow-hidden border-0 shadow-none pointer-events-none',
    // Keep settled heights aligned with workspace-derived snap anchors instead of content-sized stage percentages.
    half: 'h-[min(326px,max(0px,calc((var(--map-workspace-h,100dvh)_-_12px)_*_0.65)))]',
    expanded: 'h-[max(0px,calc(var(--map-workspace-h,100dvh)_-_12px))]'
  } as const)[state]
}

/**
 * 手机 dock 区的搜索框不在面板里：开始输入时如果面板是折叠的，就抬到半屏，
 * 结果列表才有地方出现；另外两态保持用户当前的展开程度。
 * 单独成函数而不是页面里就地写一句赋值，一是和 resolveSelectPoiMobileSheetState
 * 一样可以单测，二是把「为什么会自动抬起来」这个意图写在唯一一处。
 */
export function resolveDockSearchMobileSheetState(state: MobileSheetState): MobileSheetState {
  return state === 'collapsed' ? 'half' : state
}

export function filterPublicMapPlacesByScope<T extends Pick<PublicMapPlace, 'scope'>>(
  places: readonly T[],
  activeScope: string | null | undefined
): T[] {
  return places.filter(place => !activeScope || place.scope === activeScope)
}

export function filterOwnerMapPlacesInScope<T extends Pick<PublicMapPlace, 'scope' | 'coordinateVerification'>>(
  places: readonly T[],
  activeScope: string | null | undefined
): T[] {
  return places.filter(place => (
    place.coordinateVerification === 'owner-map-only'
    && (!activeScope || place.scope === activeScope)
  ))
}

export function filterPublicMapPlacesForMapList(
  places: readonly PublicMapPlace[],
  input: {
    query: string
    activeScope: string | null | undefined
    activeCategory: string
  }
): PublicMapPlace[] {
  const query = input.query.trim()
  const hasQuery = Boolean(query)

  return places.filter((poi) => {
    const matchesScope = !input.activeScope || poi.scope === input.activeScope
    // 「热点」不是地点分类，筛的是这段时间有活动的图钉（T-041）。
    const matchesCategory = hasQuery
      || input.activeCategory === 'all'
      || (input.activeCategory === 'hotspot' ? poi.hasActivities === true : poi.category === input.activeCategory)
    const matchesQuery = placeMatchesQuery(poi, query)
    return matchesScope && matchesCategory && matchesQuery
  })
}

export function filterMapAreasForMapSearch(
  areas: readonly MapArea[],
  input: {
    query: string
    activeScope: string | null | undefined
  }
): MapArea[] {
  const query = input.query.trim()
  if (!query || input.activeScope === 'nearby') return []
  return areas.filter(area => areaMatchesQuery(area, query))
}

export function resolveInitialMapViewMode(input: {
  activeScope: string | null | undefined
  publishedCount: number
  ownerMapCount: number
}): 'geographic' | 'official-plan' {
  // 默认一律先给可点的高德地图：平面图是一张图，点地标不会出详情，手机上尤其容易踩。
  void input.activeScope
  void input.publishedCount
  void input.ownerMapCount
  return 'geographic'
}

export type MapDisplayToggleKey = Exclude<keyof MapDisplayOptions, 'labelSize'>

export function toggleMapDisplayOption(
  options: MapDisplayOptions,
  option: MapDisplayToggleKey
): MapDisplayOptions {
  return {
    ...options,
    [option]: !options[option]
  }
}

export function withMapLabelSize(
  options: MapDisplayOptions,
  labelSize: MapLabelSize
): MapDisplayOptions {
  return { ...options, labelSize }
}

export function resolveMapUnsupportedBaseStyleMessage(): string {
  return '当前地图暂不支持这个显示选项'
}

export function filterMapAreasForProviderScope(
  areas: readonly MapArea[],
  activeScope: string | null | undefined
): MapArea[] {
  return activeScope === 'nearby' ? [] : [...areas]
}

export function resolveSelectedMapPoiId(
  filteredMapPois: readonly Pick<MapPoi, 'id'>[],
  selectedPoiId: string | null | undefined
): string | null {
  return filteredMapPois.find(poi => poi.id === selectedPoiId)?.id ?? null
}

export function resolveSelectedPublicMapPlace(input: {
  places: readonly PublicMapPlace[]
  selectedNativePlace: PublicMapPlace | null | undefined
  nativeSearchResults: readonly PublicMapPlace[]
  selectedPoiId: string | null | undefined
}): PublicMapPlace | null {
  const id = input.selectedPoiId
  if (!id) return null

  const fromPlaces = input.places.find(poi => poi.id === id)
  if (fromPlaces) return fromPlaces

  if (input.selectedNativePlace?.id === id) {
    return input.selectedNativePlace
  }

  return input.nativeSearchResults.find(poi => poi.id === id) ?? null
}

export function findPublicMapPlaceByOfficialPlanNumber(
  places: readonly PublicMapPlace[],
  mapNumber: string
): PublicMapPlace | undefined {
  return places.find(place => place.officialPlanNumber === mapNumber)
}

export type AutoSelectSearchDecision
  = | { action: 'clear-key' }
    | { action: 'noop' }
    | { action: 'select-poi', autoKey: string, target: PublicMapPlace }
    | { action: 'select-area', autoKey: string, targetArea: MapArea }

export function resolveAutoSelectSearchDecision(input: {
  query: string
  activeCategory: string
  lastAutoLocatedSearchKey: string
  visiblePois: readonly PublicMapPlace[]
  visibleAreas: readonly MapArea[]
  selectedAreaId: string | null | undefined
  selectedPoiId: string | null | undefined
  nativeSearchResults: readonly PublicMapPlace[]
}): AutoSelectSearchDecision {
  const query = input.query.trim()
  if (!query) return { action: 'clear-key' }

  const currentArea = input.visibleAreas.find(area => area.id === input.selectedAreaId)
  const currentPoi = input.visiblePois.find(poi => poi.id === input.selectedPoiId)
    ?? input.nativeSearchResults.find(poi => poi.id === input.selectedPoiId)
  // Prefer a native-search hit whose NAME matches the query over an arbitrary
  // first result: a core-name search ("串烧烤肉") can return several nearby
  // merchants, and selecting the first one may land on the wrong shop.
  const queryNameMatch = (poi: PublicMapPlace): boolean => {
    const normalized = poi.name.toLocaleLowerCase('zh-CN').replace(/\s+/g, '')
    const needle = query.toLocaleLowerCase('zh-CN').replace(/\s+/g, '')
    return needle.length >= 2 && normalized.includes(needle)
  }
  const nativeMatch = input.nativeSearchResults.find(poi => poi.point && queryNameMatch(poi))
    ?? input.nativeSearchResults.find(poi => poi.point)
  const target = currentArea
    ? null
    : currentPoi
      ?? input.visiblePois.find(poi => poi.point && queryNameMatch(poi))
      ?? (input.visiblePois.length && input.nativeSearchResults.length === 0 ? input.visiblePois[0] : null)
      ?? nativeMatch
      ?? input.visiblePois[0]
      ?? null
  const targetArea = currentArea ?? input.visibleAreas[0] ?? null
  if (!target && !targetArea) return { action: 'noop' }

  const autoKey = `${query}|${input.activeCategory}|${target?.id ?? ''}|${targetArea?.id ?? ''}`
  if (input.lastAutoLocatedSearchKey === autoKey) return { action: 'noop' }

  if (target) {
    return { action: 'select-poi', autoKey, target }
  }

  return { action: 'select-area', autoKey, targetArea: targetArea as MapArea }
}

export type MapViewMode = 'geographic' | 'official-plan'

export function canShowOfficialCampusPlan(activeScope: string | null | undefined): boolean {
  return activeScope !== 'nearby'
}

export function resolveSelectPoiMobileSheetState(_state: MobileSheetState): MobileSheetState {
  // Selecting a place on mobile should free the map for the floating detail card,
  // instead of expanding the bottom list sheet over the marker popup.
  return 'collapsed'
}

export function resolveSelectPoiMapViewMode(input: {
  usesPreviewPoint: boolean
  canShowOfficialPlan: boolean
  currentMode: MapViewMode
}): MapViewMode {
  // Selecting a place should not replace the active provider with the campus
  // plan. The map/plan switch is an explicit user choice; keeping the current
  // mode is especially important in embedded WeChat and QQ browsers where a
  // sudden plan overlay looks like AMap failed to load.
  void input.usesPreviewPoint
  void input.canShowOfficialPlan
  return input.currentMode
}

export type SelectPoiFlyAction = 'none' | 'fly-to-point' | 'fly-to-poi'

export function resolveSelectPoiFlyAction(
  poi: Pick<PublicMapPlace, 'point' | 'coordinateVerification'>
): SelectPoiFlyAction {
  if (!poi.point) return 'none'
  if (poi.coordinateVerification === 'native-map-session') return 'fly-to-point'
  return 'fly-to-poi'
}

export function resolveSelectPoiNativePlace(poi: PublicMapPlace): PublicMapPlace | null {
  return poi.coordinateVerification === 'native-map-session' ? poi : null
}

export function resolveSelectPoiProviderId(
  poi: Pick<PublicMapPlace, 'id' | 'point'>
): string | null {
  return poi.point ? poi.id : null
}

export interface SelectPoiUiDecision {
  mobileSheetState: MobileSheetState
  mapViewMode: MapViewMode
  selectedNativePlace: PublicMapPlace | null
  providerSelectedPoiId: string | null
  flyAction: SelectPoiFlyAction
}

export function resolveSelectPoiUiDecision(input: {
  poi: PublicMapPlace
  mobileSheetState: MobileSheetState
  mapViewMode: MapViewMode
  canShowOfficialPlan: boolean
}): SelectPoiUiDecision {
  const { poi } = input
  return {
    mobileSheetState: resolveSelectPoiMobileSheetState(input.mobileSheetState),
    mapViewMode: resolveSelectPoiMapViewMode({
      usesPreviewPoint: Boolean(poi.usesPreviewPoint),
      canShowOfficialPlan: input.canShowOfficialPlan,
      currentMode: input.mapViewMode
    }),
    selectedNativePlace: resolveSelectPoiNativePlace(poi),
    providerSelectedPoiId: resolveSelectPoiProviderId(poi),
    flyAction: resolveSelectPoiFlyAction(poi)
  }
}

export function resolveMapPoiClickSelection(input: {
  poi: Pick<MapPoi, 'id' | 'source'> | null
  nativePlaceId: string | null | undefined
}): {
  clearArea: boolean
  selectedPoiId: string | null
  expandSidebarAndScroll: boolean
} {
  const poi = input.poi
  if (!poi) {
    return {
      clearArea: false,
      selectedPoiId: null,
      expandSidebarAndScroll: false
    }
  }

  const isNative = poi.source === 'amap-native'
  const selectedPoiId = isNative ? input.nativePlaceId ?? null : poi.id
  return {
    clearArea: true,
    selectedPoiId,
    expandSidebarAndScroll: Boolean(selectedPoiId && !isNative)
  }
}

export function resolveInitialMapCategoryId(
  initialCategory: string | null | undefined,
  categoryIds: ReadonlySet<string> | Iterable<string>
): string {
  const set = categoryIds instanceof Set ? categoryIds : new Set(categoryIds)
  return initialCategory && set.has(initialCategory) ? initialCategory : 'all'
}

export function resolveInitialSelectedMapPoiId(
  places: readonly Pick<PublicMapPlace, 'id' | 'slug'>[],
  initialPlace: string | null | undefined
): string | null {
  if (!initialPlace) return null
  return places.find(poi => poi.slug === initialPlace || poi.id === initialPlace)?.id ?? null
}

export function buildFilteredMapPois(
  places: readonly PublicMapPlace[]
): MapPoi[] {
  return places.flatMap((place) => {
    const poi = toMapPoi(place)
    return poi ? [poi] : []
  })
}

export function shouldClearSelectedMapPoiOnListChange(input: {
  selectedPoiId: string | null | undefined
  filteredPlaces: readonly Pick<PublicMapPlace, 'id'>[]
  nativeSearchResults: readonly Pick<PublicMapPlace, 'id'>[]
  selectedNativePlaceId: string | null | undefined
}): boolean {
  const id = input.selectedPoiId
  if (!id) return false

  const selectedIsNative = input.nativeSearchResults.some(poi => poi.id === id)
  const selectedIsNativeDetail = input.selectedNativePlaceId === id
  if (selectedIsNative || selectedIsNativeDetail) return false

  return !input.filteredPlaces.some(poi => poi.id === id)
}

export function resolveOfficialPlanHotspotSelectionReset(): {
  searchQuery: ''
  activeCategory: 'all'
  sidebarCollapsed: false
} {
  return {
    searchQuery: '',
    activeCategory: 'all',
    sidebarCollapsed: false
  }
}

export function resolveAreaSelectedDecision(area: MapArea | null): {
  selectedArea: MapArea | null
  providerSelectedAreaId: string | null
  clearSelectedPoi: boolean
} {
  return {
    selectedArea: area,
    providerSelectedAreaId: area?.id ?? null,
    clearSelectedPoi: Boolean(area)
  }
}

export function resolveSelectAreaDecision(area: MapArea): {
  selectedArea: MapArea
  selectedPoiId: null
  selectedNativePlace: null
  providerSelectedPoiId: null
  providerSelectedAreaId: string
} {
  return {
    selectedArea: area,
    selectedPoiId: null,
    selectedNativePlace: null,
    providerSelectedPoiId: null,
    providerSelectedAreaId: area.id
  }
}

export function shouldScrollAfterAutoSelectPoi(
  poi: Pick<PublicMapPlace, 'coordinateVerification'>
): boolean {
  return poi.coordinateVerification !== 'native-map-session'
}

export type AutoSelectSearchApply
  = | { kind: 'clear-key' }
    | { kind: 'noop' }
    | {
      kind: 'select-poi'
      autoKey: string
      target: PublicMapPlace
      expandSidebar: true
      scrollToPoiId: string | null
    }
    | {
      kind: 'select-area'
      autoKey: string
      targetArea: MapArea
      expandSidebar: true
    }

export function resolveAutoSelectSearchApply(
  decision: AutoSelectSearchDecision
): AutoSelectSearchApply {
  if (decision.action === 'clear-key') return { kind: 'clear-key' }
  if (decision.action === 'noop') return { kind: 'noop' }
  if (decision.action === 'select-poi') {
    return {
      kind: 'select-poi',
      autoKey: decision.autoKey,
      target: decision.target,
      expandSidebar: true,
      scrollToPoiId: shouldScrollAfterAutoSelectPoi(decision.target)
        ? decision.target.id
        : null
    }
  }

  return {
    kind: 'select-area',
    autoKey: decision.autoKey,
    targetArea: decision.targetArea,
    expandSidebar: true
  }
}

export function resolveClosePoiDetailsDecision(): {
  selectedPoiId: null
  selectedNativePlace: null
  providerSelectedPoiId: null
} {
  return {
    selectedPoiId: null,
    selectedNativePlace: null,
    providerSelectedPoiId: null
  }
}

export function resolveCloseAreaDetailsDecision(): {
  selectedArea: null
  providerSelectedAreaId: null
} {
  return {
    selectedArea: null,
    providerSelectedAreaId: null
  }
}

export function resolveSetCategoryDecision(categoryId: string): {
  activeCategory: string
  selectedPoiId: null
  selectedNativePlace: null
  providerSelectedPoiId: null
} {
  return {
    activeCategory: categoryId,
    selectedPoiId: null,
    selectedNativePlace: null,
    providerSelectedPoiId: null
  }
}

export function resolveFitToVisiblePoisDecision(): {
  selectedPoiId: null
  selectedNativePlace: null
  selectedArea: null
  providerSelectedPoiId: null
  providerSelectedAreaId: null
  shouldFitToPois: true
} {
  return {
    selectedPoiId: null,
    selectedNativePlace: null,
    selectedArea: null,
    providerSelectedPoiId: null,
    providerSelectedAreaId: null,
    shouldFitToPois: true
  }
}

export function resolveSearchQueryChangeReset(input?: {
  mobileSheetState: MobileSheetState
}): {
  lastAutoLocatedSearchKey: ''
  selectedNativePlace: null
  mobileSheetState?: 'half'
} {
  // 移动端在收起地点卡时开始输入搜索：把底部列表弹到半屏，让结果可点选。
  return {
    lastAutoLocatedSearchKey: '',
    selectedNativePlace: null,
    ...(input?.mobileSheetState === 'collapsed' ? { mobileSheetState: 'half' as const } : {})
  }
}

export function resolveSelectPoiApplyDecision(input: {
  poi: PublicMapPlace
  mobileSheetState: MobileSheetState
  mapViewMode: MapViewMode
  canShowOfficialPlan: boolean
}): {
  selectedArea: null
  providerSelectedAreaId: null
  selectedPoiId: string
  mobileSheetState: MobileSheetState
  mapViewMode: MapViewMode
  selectedNativePlace: PublicMapPlace | null
  providerSelectedPoiId: string | null
  flyAction: SelectPoiFlyAction
} {
  const ui = resolveSelectPoiUiDecision(input)
  return {
    selectedArea: null,
    providerSelectedAreaId: null,
    selectedPoiId: input.poi.id,
    mobileSheetState: ui.mobileSheetState,
    mapViewMode: ui.mapViewMode,
    selectedNativePlace: ui.selectedNativePlace,
    providerSelectedPoiId: ui.providerSelectedPoiId,
    flyAction: ui.flyAction
  }
}

export function resolveMapPoiClickApply(input: {
  poi: Pick<MapPoi, 'id' | 'source'> | null
  nativePlace: PublicMapPlace | null
}): {
  clearArea: boolean
  selectedPoiId: string | null
  selectedNativePlace: PublicMapPlace | null
  providerSelectedPoiId: string | null
  expandSidebarAndScroll: boolean
  scrollToPoiId: string | null
} {
  const selection = resolveMapPoiClickSelection({
    poi: input.poi,
    nativePlaceId: input.nativePlace?.id
  })
  return {
    clearArea: selection.clearArea,
    selectedPoiId: selection.selectedPoiId,
    selectedNativePlace: input.nativePlace,
    providerSelectedPoiId: selection.selectedPoiId,
    expandSidebarAndScroll: selection.expandSidebarAndScroll,
    scrollToPoiId: selection.expandSidebarAndScroll
      ? selection.selectedPoiId
      : null
  }
}

export function resolveSelectOfficialPlanNumberDecision(
  places: readonly PublicMapPlace[],
  mapNumber: string
): null | {
  poi: PublicMapPlace
  searchQuery: ''
  activeCategory: 'all'
  sidebarCollapsed: false
} {
  const poi = findPublicMapPlaceByOfficialPlanNumber(places, mapNumber)
  if (!poi) return null
  return {
    poi,
    ...resolveOfficialPlanHotspotSelectionReset()
  }
}

export const defaultMapDisplayOptions: MapDisplayOptions = {
  showPois: true,
  showAreas: true,
  showLabels: true,
  autoCluster: false,
  labelSize: 'small'
}

export function canPlanMapWalkingRoute(
  activeMapProviderId: string | null | undefined,
  point: { lng: number, lat: number } | null | undefined
): boolean {
  return (activeMapProviderId === 'amap' || activeMapProviderId === 'offline') && Boolean(point)
}

export type MapRouteCameraAction
  = | { kind: 'fly-to-poi', poiId: string }
    | { kind: 'refocus-selected-area', areaId: string }
    | { kind: 'fit-to-pois' }
    | { kind: 'none' }

export function resolveMapRouteApplyDecision(input: {
  scope: string | null | undefined
  selectedPoiId: string | null
  selectedArea: MapArea | null
  places: readonly PublicMapPlace[]
  filteredPlaces: readonly Pick<PublicMapPlace, 'id'>[]
  filtersChanged: boolean
  /** 上一轮是「有选中」、这轮被关掉：只是关详情，不能顺手把视野拉回全校园。 */
  selectionCleared?: boolean
}): {
  forceGeographicView: boolean
  providerSelectedPoiId: string | null
  providerSelectedAreaId: string | null
  cameraAction: MapRouteCameraAction
  scrollToPoiId: string | null
} {
  const nextSelected = input.places.find(poi => poi.id === input.selectedPoiId) ?? null
  const selectionIsVisible = Boolean(
    nextSelected && input.filteredPlaces.some(poi => poi.id === nextSelected.id)
  )
  const providerSelectedPoiId = selectionIsVisible && nextSelected?.point
    ? nextSelected.id
    : null
  const providerSelectedAreaId = input.selectedArea?.id ?? null

  let cameraAction: MapRouteCameraAction
  if (selectionIsVisible && nextSelected?.point) {
    cameraAction = { kind: 'fly-to-poi', poiId: nextSelected.id }
  } else if (input.selectedArea) {
    cameraAction = { kind: 'refocus-selected-area', areaId: input.selectedArea.id }
  } else if (input.selectionCleared && !input.filtersChanged) {
    cameraAction = { kind: 'none' }
  } else if (
    input.filtersChanged
    || (!selectionIsVisible && !input.selectedArea)
    || !nextSelected?.point
  ) {
    cameraAction = { kind: 'fit-to-pois' }
  } else {
    cameraAction = { kind: 'none' }
  }

  return {
    forceGeographicView: input.scope === 'nearby',
    providerSelectedPoiId,
    providerSelectedAreaId,
    cameraAction,
    scrollToPoiId: selectionIsVisible && nextSelected ? nextSelected.id : null
  }
}

export type MapViewModeSwitchDecision = {
  mapViewMode: MapViewMode
  mobileSheetState: MobileSheetState | null
  providerSelectedPoiId: string | null
  cameraAction: 'fly-to-point' | 'fly-to-poi' | 'none'
  keepSelection: boolean
}

/** Keep the selected place panel/camera when users toggle 地图 / 平面图. */
export function resolveMapViewModeSwitchDecision(input: {
  nextMode: MapViewMode
  currentMode: MapViewMode
  selectedPoi: Pick<PublicMapPlace, 'id' | 'point' | 'usesPreviewPoint'> | null
  mobileSheetState: MobileSheetState
}): MapViewModeSwitchDecision {
  if (input.nextMode === input.currentMode) {
    return {
      mapViewMode: input.currentMode,
      mobileSheetState: null,
      providerSelectedPoiId: null,
      cameraAction: 'none',
      keepSelection: Boolean(input.selectedPoi)
    }
  }

  const selected = input.selectedPoi
  if (!selected) {
    return {
      mapViewMode: input.nextMode,
      mobileSheetState: null,
      providerSelectedPoiId: null,
      cameraAction: 'none',
      keepSelection: false
    }
  }

  // Free the list sheet so the floating detail card stays visible over either basemap.
  const mobileSheetState: MobileSheetState = 'collapsed'
  if (input.nextMode === 'geographic') {
    const hasPoint = Boolean(selected.point)
    return {
      mapViewMode: 'geographic',
      mobileSheetState,
      providerSelectedPoiId: selected.id,
      cameraAction: hasPoint ? 'fly-to-point' : 'fly-to-poi',
      keepSelection: true
    }
  }

  return {
    mapViewMode: 'official-plan',
    mobileSheetState,
    providerSelectedPoiId: null,
    cameraAction: 'none',
    keepSelection: true
  }
}

export type DockClearSheetAction = 'collapse' | 'rise' | 'none'

/**
 * 手机 dock 的搜索被改掉时，面板该怎么办（T-036 D2 / T-037 CR-8）。
 * next 非空 → 抬到半屏，结果块才有地方；next 空、previous 非空 → 收回折叠；
 * 其余（初始空串、无关重渲染、组词期间 searchQuery 不变）什么都不做。
 */
export function resolveDockClearSheetAction(previous: string, next: string): DockClearSheetAction {
  if (next.trim()) return 'rise'
  if (previous.trim()) return 'collapse'
  return 'none'
}

/** 同一点位「按下关窗 → click 又选中」的判定窗口（T-037 CR-4）。 */
export const PIN_DISMISS_TOGGLE_MS = 400

export interface PinDismissRecord {
  kind: string
  id: string
  at: number
}

export type PinReselectDecision = 'swallow' | 'expired' | 'other'

/**
 * light dismiss 关掉浮窗后紧接着的同一点位选中该怎么处理：
 * `swallow` = 400ms 内同 kind + id，保持关闭；`expired` = 超窗口，记录可作废；其余 `other`。
 */
export function resolvePinReselect(record: PinDismissRecord | null, selection: { kind: string, id: string } | null, now: number): PinReselectDecision {
  if (!record || !selection) return 'other'
  if (now - record.at > PIN_DISMISS_TOGGLE_MS) return 'expired'
  if (record.kind !== selection.kind || record.id !== selection.id) return 'other'
  return 'swallow'
}
