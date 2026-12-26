<script setup lang="ts">
import type { GeoPoint, MapArea, MapPoi } from '~~/map/core/types'
import type {
  MapBaseStyle,
  MapDisplayOptions,
  MapLabelSize,
  MapProvider,
  MapProviderId
} from '~~/map/core/provider'
import type { MapDevProbeSnapshot, MapDevQuery } from '~~/map/core/dev-probe'
import { officialSources } from '~~/data/seeds/public-content'
import { haversineMeters } from '~~/shared/utils/bus-route-progress'
import { gcj02ToWgs84 } from '~~/shared/utils/coordinate-convert'
import { safeExternalHref } from '~/utils/safe-external-href'
import { markPanelOriginFromPoint, readTriggerPoint } from '~/utils/panel-origin'
import { parsePublicPhoneContacts } from '~/utils/public-phone-contact'
import { hasWebGpu } from '~/gpu/device'
import { isStaleOverlayAttempt, nextOverlayRetry, overlayFallbackNotice, resolveOverlayAvailability, shouldHideProviderLayers } from '~/gpu/overlay/availability'
import { campusMapReferencePlaces } from '~~/data/seeds/preview-places'
import { amapImportedPlaces } from '~~/data/seeds/amap-imported-places'
import { amapImportedAreas } from '~~/data/seeds/amap-imported-areas'
import type { PublicMapPlace } from '~/utils/public-catalog'
import type { Campus3dSelection } from '~/utils/campus3d-map'
import { mergeAmapImportedPlacesWithDrafts, mergePublicMapPlaces } from '~/utils/public-catalog'
import { mapQueryValue, mapRouteScope } from '~/utils/map-route-state'
import {
  filterOwnerMapPlacesInScope,
  filterPublicMapPlacesByScope,
  formatMapAreaSquareMeters,
  formatMapPerimeter,
  MAP_LOAD_ERROR_MESSAGE,
  canPlanMapWalkingRoute,
  defaultMapDisplayOptions,
  canShowOfficialCampusPlan,
  resolveMapViewModeSwitchDecision,
  resolveAutoSelectSearchDecision,
  resolveAutoSelectSearchApply,
  resolveSheetBackAction,
  resolveSheetHistorySync,
  resolveDockClearSheetAction,
  resolvePinReselect,
  resolveSearchQueryChangeReset,
  resolveInitialMapViewMode,
  resolveInitialSelectedMapPoiId,
  resolveMapUnsupportedBaseStyleMessage,
  resolveDockSearchMobileSheetState,
  toggleMapDisplayOption,
  withMapLabelSize,
  type MapDisplayToggleKey,
  type MapSheetBackAction,
  type MobileSheetState
} from '~~/app/utils/map-presentation'

useSeoMeta({
  title: '校园地图',
  description: '查找教学楼、宿舍、食堂、服务点与校园周边地点。',
  robots: 'noindex, nofollow'
})

useHead({
  link: [{ rel: 'preconnect', href: 'https://cdn.huiliyill.cn', crossorigin: '' }]
})

const route = useRoute()
// Temporarily keep the official floor-plan data available without exposing a
// public entry point. Re-enable this switch when the plan is ready to return.
const OFFICIAL_PLAN_ENTRY_VISIBLE = false
const initialPlace = mapQueryValue(route.query.place)
const { data: publicPlaceResponse, error: publicPlaceError } = await usePublicPlaceList()
const { data: amapOwnerDraftResponse } = await usePublicAmapOwnerDraftPlaces()
interface MapActivityHotspot {
  placeId: string
  title: string
  startsAt: string
  endsAt: string | null
  /** 该地点的在期活动总数：接口每个地点只给前 6 条，界面上的场次必须用这个真值。 */
  placeTotal: number
}

const { data: activityPlaceResponse } = await useFetch<{
  placeIds: string[]
  hotspots: MapActivityHotspot[]
}>(
  '/api/public/activity-place-markers',
  { key: 'public-activity-place-markers' }
)
const activityPlaceIds = computed(() => new Set(activityPlaceResponse.value?.placeIds ?? []))
const geoCipherKey = __GEO_CIPHER_KEY__
const ownerMapSeeds = computed(() => mergeAmapImportedPlacesWithDrafts(
  amapImportedPlaces,
  amapOwnerDraftResponse.value?.items,
  geoCipherKey
))
const catalogPlaces = computed(() => mergePublicMapPlaces(
  campusMapReferencePlaces,
  publicPlaceResponse.value?.items ?? [],
  ownerMapSeeds.value,
  geoCipherKey
).map(place => activityPlaceIds.value.has(place.id)
  ? { ...place, hasActivities: true }
  : place
))
const places = computed(() => catalogPlaces.value)
const activeScope = computed(() => mapRouteScope(route.query))
const publishedPlacesInScope = computed(() => filterPublicMapPlacesByScope(
  publicPlaceResponse.value?.items ?? [],
  activeScope.value
))
const ownerMapPlacesInScope = computed(() => filterOwnerMapPlacesInScope(
  places.value,
  activeScope.value
))
const initialSelectedPoiId = resolveInitialSelectedMapPoiId(places.value, initialPlace)
const canShowOfficialPlan = computed(() => OFFICIAL_PLAN_ENTRY_VISIBLE
  && canShowOfficialCampusPlan(activeScope.value))
const mapViewMode = ref<'geographic' | 'official-plan'>(
  canShowOfficialPlan.value
    ? resolveInitialMapViewMode({
        activeScope: activeScope.value,
        publishedCount: publishedPlacesInScope.value.length,
        ownerMapCount: ownerMapPlacesInScope.value.length
      })
    : 'geographic'
)
const MapCampus3dView = defineAsyncComponent(() => import('~/components/map/Campus3dView.vue'))
const campus3dActive = ref(mapQueryValue(route.query.view) === '3d')
const campus3dMounted = ref(campus3dActive.value)
// 手机端一进来先把地点栏收起来：半屏面板会把地图压到两百多像素，
// 楼栋图标全在面板底下，点了当然没反应。收起来后地图全屏可点，列表往上拖就有。
// SSR 拿不到 window，先按桌面给 half；挂载后再在手机端收起（见 onMounted），
// 否则 SSR 出来的半屏会被 hydration 原样保留，地图只剩两百多像素高。
const mobileSheetState = ref<MobileSheetState>(initialSelectedPoiId ? 'collapsed' : 'half')
const sheetHydrated = ref(false)
const mapWorkspaceElement = ref<HTMLElement | null>(null)
/** T-031 B4：胶囊层 DOM 句柄，逐帧定位器直接写 style，不再走 Vue patch。 */
const busEtaLayerElement = ref<HTMLElement | null>(null)
const sidebarCollapsed = ref(false)
const displaySettingsOpen = ref(false)
const sharedDisplaySettingsOpen = useState<boolean>('map:display-settings-open', () => false)
const sharedDisplaySettingsOrigin = useState<{ x: number, y: number } | null>('map:display-settings-origin', () => null)
// 面板「从按钮长出来」需要按钮现场几何，所以在打开那一刻把触发点坐标记下来。
const displaySettingsTriggerPoint = shallowRef<{ x: number, y: number } | null>(null)

function toggleDisplaySettings(event?: MouseEvent): void {
  const nextOpen = !displaySettingsOpen.value
  if (nextOpen && event) displaySettingsTriggerPoint.value = readTriggerPoint(event.currentTarget as Element)
  displaySettingsOpen.value = nextOpen
  if (nextOpen) mobileSheetState.value = 'collapsed'
}

watch(sharedDisplaySettingsOpen, (open) => {
  if (open && sharedDisplaySettingsOrigin.value) {
    displaySettingsTriggerPoint.value = sharedDisplaySettingsOrigin.value
  }
  if (displaySettingsOpen.value !== open) {
    displaySettingsOpen.value = open
  }
  if (open) mobileSheetState.value = 'collapsed'
})

watch(displaySettingsOpen, (open) => {
  if (sharedDisplaySettingsOpen.value !== open) {
    sharedDisplaySettingsOpen.value = open
  }
  if (!open) sharedDisplaySettingsOrigin.value = null
})

/** 显示设置面板的入场原点 = 刚才那个齿轮按钮。 */
function applyDisplaySettingsOrigin(element: Element): void {
  markPanelOriginFromPoint(element, displaySettingsTriggerPoint.value, { horizontal: true })
}
const mapBaseStyle = ref<MapBaseStyle>('standard')
const mapDisplayOptions = ref<MapDisplayOptions>({ ...defaultMapDisplayOptions })
const mapElement = ref<HTMLElement | null>(null)
const mapProvider = shallowRef<MapProvider | null>(null)

function resolveMobileSourceSummary(): string {
  const parts = [activeMapProviderId.value === 'amap' ? '高德' : '参考底图']
  if (transitLinesOpen.value) parts.push('公交')
  if (speedBumpsVisible.value) parts.push('减速带 27')
  return parts.join(' · ')
}

const activeMapProviderId = ref<MapProviderId | null>(null)
const mapStatus = ref<'loading' | 'ready' | 'error'>('loading')
const mapErrorMessage = ref(MAP_LOAD_ERROR_MESSAGE)
const selectedPoiId = ref<string | null>(initialSelectedPoiId)
const selectedArea = ref<MapArea | null>(null)
const selectedNativePlace = ref<PublicMapPlace | null>(null)
const {
  categories,
  categoryIds,
  deepLinkSearchQuery,
  searchQuery,
  activeCategory,
  filteredPois,
  filteredMapPois,
  filteredAreas,
  providerAreas,
  mapDataLabel,
  mapFallbackMessage,
  onSearchQueryInput,
  onSearchCompositionStart,
  onSearchCompositionEnd,
  clearSearchQuery,
  setCategory,
  fitToVisiblePois
} = useMapFilter({
  places,
  activeScope,
  publishedPlacesInScope,
  ownerMapPlacesInScope,
  hasPublicPlaceError: computed(() => Boolean(publicPlaceError.value)),
  selectedPoiId,
  selectedNativePlace,
  selectedArea,
  mapProvider
})
const deepLinkAutoSelectFired = ref(false)

const toast = useToast()
const manualStartPick = ref<{ destinationName: string, destination: MapPoi['point'] } | null>(null)
const manualStartOpen = computed({
  get: () => manualStartPick.value !== null,
  set: (open: boolean) => {
    if (!open) manualStartPick.value = null
  }
})
const routeStepsOpen = ref(false)
/** 手动起点锚点：校门与公交/交通站是最自然的“出发点”。 */
const startAnchors = computed(() => {
  const categories = new Set(['gate', 'transit-stop'])
  return places.value.filter(poi => categories.has(poi.category)).slice(0, 8)
})
const {
  locating,
  routePlanning,
  routeSummary,
  routeSteps,
  routeDestinationName,
  routeSummaryText,
  tracking,
  following,
  remainingSummary,
  userLocation,
  locateUser,
  startLocateDisplay,
  startWalkingRoute,
  startWalkingRouteFrom,
  clearWalkingRoute,
  toggleTracking,
  toggleFollowing
} = useMapGeolocation({
  mapProvider,
  activeMapProviderId,
  notify: notice => toast.add(notice),
  onWalkingRouteLocationFailed: (destinationName, destination) => {
    if (!destination) return
    manualStartPick.value = { destinationName, destination }
  }
})

function openManualStartPicker(): void {
  const place = selectedPoi.value
  if (!place?.point) return
  manualStartPick.value = { destinationName: place.name, destination: place.point }
}

function planFromAnchor(anchorName: string, anchorPoint: MapPoi['point'] | null): void {
  if (!anchorPoint) return
  const pick = manualStartPick.value
  if (!pick) return
  manualStartPick.value = null
  routeStepsOpen.value = false
  startWalkingRouteFrom(anchorName, anchorPoint, pick.destinationName, pick.destination)
}
const {
  nativeSearchResults,
  nativeSearchLoading,
  queueNativeSearch,
  cancelNativeSearch
} = useMapNativeSearch({
  mapProvider,
  mapViewMode,
  activeScope,
  searchQuery,
  catalogPlaces,
  onResultsReady: maybeAutoSelectDeepLink
})
const { copyText, isWechat } = useShareActions()
let lastAutoLocatedSearchKey = ''

const {
  selectedPoi,
  selectedMapPoiId,
  selectedAreaId,
  returnPath,
  selectPoi,
  clearPoi,
  handlePoiSelected,
  handleAreaSelected,
  selectArea,
  closeAreaDetails,
  categoryLabel,
  categoryIcon,
  poiStatusText,
  poiUseChecklist,
  copyPoiLocation,
  placeDetailsTarget,
  placeFeedbackTarget,
  selectedOfficialPlanNumber,
  selectOfficialPlanNumber,
  poiRowRef,
  scrollToPoi
} = useMapPoi({
  places,
  activeScope,
  filteredPois,
  filteredMapPois,
  nativeSearchResults,
  searchQuery,
  activeCategory,
  selectedPoiId,
  selectedNativePlace,
  selectedArea,
  mapProvider,
  mapViewMode,
  canShowOfficialPlan,
  mobileSheetState,
  sidebarCollapsed,
  copyText
})

// 地点详情面板只挂一份：variant 跟着 md 断点切换，避免同一个地点把整棵面板渲染两遍。
const PANEL_DESKTOP_MEDIA_QUERY = '(min-width: 768px)'
const panelMediaQuery: MediaQueryList | null = import.meta.client
  ? window.matchMedia(PANEL_DESKTOP_MEDIA_QUERY)
  : null
// 服务端和客户端首帧都渲染桌面详情，水合后再按视口切换点位浮窗。
const panelIsDesktop = ref(true)
function syncPanelVariant(event?: MediaQueryListEvent): void {
  panelIsDesktop.value = event ? event.matches : Boolean(panelMediaQuery?.matches)
}
onMounted(() => {
  syncPanelVariant()
  panelMediaQuery?.addEventListener('change', syncPanelVariant)
})
onBeforeUnmount(() => {
  panelMediaQuery?.removeEventListener('change', syncPanelVariant)
})

function toggleDisplayOption(option: MapDisplayToggleKey): void {
  mapDisplayOptions.value = toggleMapDisplayOption(mapDisplayOptions.value, option)
}

function setLabelSize(size: MapLabelSize): void {
  mapDisplayOptions.value = withMapLabelSize(mapDisplayOptions.value, size)
}

function setMapBaseStyle(style: MapBaseStyle): void {
  if (!mapProvider.value?.setBaseStyle(style)) {
    toast.add({ title: resolveMapUnsupportedBaseStyleMessage(), color: 'warning' })
    return
  }
  mapBaseStyle.value = style
}

function formatAreaSquareMeters(value: number | null): string {
  return formatMapAreaSquareMeters(value)
}

function formatPerimeter(value: number | null): string {
  return formatMapPerimeter(value)
}

function setMapViewMode(nextMode: 'geographic' | 'official-plan') {
  if (nextMode === 'official-plan' && !canShowOfficialPlan.value) return

  const decision = resolveMapViewModeSwitchDecision({
    nextMode,
    currentMode: mapViewMode.value,
    selectedPoi: selectedPoi.value,
    mobileSheetState: mobileSheetState.value
  })
  mapViewMode.value = decision.mapViewMode
  if (decision.mobileSheetState) {
    // 手机端不回到半屏：半屏会把地图压到两百多像素，楼栋全被面板盖住、点不动。
    mobileSheetState.value = window.innerWidth < 768 && decision.mobileSheetState === 'half'
      ? 'collapsed'
      : decision.mobileSheetState
  }
  if (decision.keepSelection && selectedPoi.value) {
    // Keep the floating place panel open; re-sync geographic selection when returning to map.
    if (decision.mapViewMode === 'geographic') {
      mapProvider.value?.setSelectedPoi(decision.providerSelectedPoiId ?? selectedPoi.value.id)
      if (decision.cameraAction === 'fly-to-point' && selectedPoi.value.point) {
        mapProvider.value?.flyToPoint(selectedPoi.value.point, 18)
      } else if (decision.cameraAction === 'fly-to-poi') {
        mapProvider.value?.flyToPoi(selectedPoi.value.id)
      }
    }
  }
}

const campus3dCatalog = computed(() => ({
  places: places.value,
  visiblePlaces: filteredPois.value,
  nativePlaces: nativeSearchResults.value,
  areas: providerAreas.value,
  visibleAreas: searchQuery.value.trim() ? filteredAreas.value : providerAreas.value,
  selectedPoi: selectedPoi.value,
  selectedArea: selectedArea.value
}))

function selectCampus3dItem({ kind, id }: Campus3dSelection): void {
  if (kind === 'area') {
    const area = providerAreas.value.find(item => item.id === id)
    if (area) selectArea(area)
    return
  }
  const place = mapPlaceLookup.value.get(id)
    ?? nativeSearchResults.value.find(item => item.id === id)
    ?? (selectedNativePlace.value?.id === id ? selectedNativePlace.value : null)
  if (place) selectPoi(place)
}

function clearCampus3dItem(): void {
  if (selectedPoi.value) clearPoi()
  if (selectedArea.value) closeAreaDetails()
}

function setCampus3dActive(next: boolean): void {
  if (next) {
    campus3dMounted.value = true
    campus3dActive.value = true
    displaySettingsOpen.value = false
    mobileSheetState.value = 'collapsed'
    return
  }
  if (!campus3dActive.value) return
  campus3dActive.value = false
  void nextTick(() => {
    mapProvider.value?.resize()
  })
}

function maybeAutoSelectDeepLink(): void {
  if (!deepLinkSearchQuery || deepLinkAutoSelectFired.value) return
  deepLinkAutoSelectFired.value = true
  autoSelectSearchResult()
}

function autoSelectSearchResult(): void {
  const decision = resolveAutoSelectSearchDecision({
    query: searchQuery.value,
    activeCategory: activeCategory.value,
    lastAutoLocatedSearchKey,
    visiblePois: filteredPois.value,
    visibleAreas: filteredAreas.value,
    selectedAreaId: selectedAreaId.value,
    selectedPoiId: selectedPoiId.value,
    nativeSearchResults: nativeSearchResults.value
  })
  const apply = resolveAutoSelectSearchApply(decision)

  if (apply.kind === 'clear-key') {
    lastAutoLocatedSearchKey = ''
    return
  }
  if (apply.kind === 'noop') return

  lastAutoLocatedSearchKey = apply.autoKey
  if (apply.expandSidebar) sidebarCollapsed.value = false
  if (apply.kind === 'select-poi') {
    selectPoi(apply.target)
    if (apply.scrollToPoiId) {
      const scrollToPoiId = apply.scrollToPoiId
      void nextTick(() => scrollToPoi(scrollToPoiId))
    }
    return
  }

  selectArea(apply.targetArea)
}

function openBusSheet(): void {
  mapSheetView.value = 'bus'
  mobileSheetState.value = 'half'
}


// 只在「从空到有」的那一次重置面板；逐字输入时不再改面板状态，否则手机端每敲一个字布局就跳一次。
let searchWasEmpty = !searchQuery.value.trim()
watch(searchQuery, (value) => {
  const nowEmpty = !value.trim()
  if (searchWasEmpty && !nowEmpty) {
    const reset = resolveSearchQueryChangeReset({ mobileSheetState: mobileSheetState.value })
    lastAutoLocatedSearchKey = reset.lastAutoLocatedSearchKey
    selectedNativePlace.value = reset.selectedNativePlace
    // 不要再顺手改 mobileSheetState：手机端一改就会重建浮层，
    // 正在输入的 input 被销毁，表现为「打一个字就被清空」。
  }
  searchWasEmpty = nowEmpty
  queueNativeSearch()
})
watch(mapViewMode, queueNativeSearch)
const mapLayoutSignal = computed(() => [
  sidebarCollapsed.value ? 'sidebar-collapsed' : 'sidebar-open',
  mobileSheetState.value,
  mapViewMode.value
].join(':'))
const { mountMap } = useMapProviderLifecycle({
  mapElement,
  mapProvider,
  activeMapProviderId,
  mapStatus,
  mapErrorMessage,
  displayOptions: mapDisplayOptions,
  baseStyle: mapBaseStyle,
  areas: providerAreas,
  pois: filteredMapPois,
  selectedPoiId: selectedMapPoiId,
  selectedAreaId,
  resizeSignal: mapLayoutSignal,
  onPoiSelected: handlePoiSelected,
  onAreaSelected: handleAreaSelected,
  beforeMount: clearWalkingRoute,
  onReady: () => {
    queueNativeSearch()
    // 分享/直达链接带 ?q= 时：地图就绪后再自动定位一次
    maybeAutoSelectDeepLink()
  }
})

/* ---- 地图点位浮窗（T-028）----
 * 图钉 / 车辆 / 站点都在 canvas 图层里，没有 DOM 可挂 anchor-name：
 * 用 projectToScreen(point) 把业务坐标换成容器像素，喂给 MapPinPopover 的 0 尺寸锚点宿主。
 * guide: hovercard / position-aware-tooltips（不抢焦点、light dismiss、翻转换箭头）。
 */
interface PinSelection {
  kind: 'poi' | 'cluster' | 'bus' | 'bus-stop' | 'bus-terminal' | 'transit-terminal' | 'transit-vehicle'
  id: string
  /** 要素自带显示名（provider 从图层属性带出来），标题优先用它。 */
  name?: string
  /** 平面图编号地点没有坐标：这时不指图钉，贴着地图下沿居中显示。 */
  point?: GeoPoint
  count?: number
}

const pinSelection = shallowRef<PinSelection | null>(null)
const pinAnchor = shallowRef<{ x: number, y: number } | null>(null)

// ---------------------------------------------------------------------------
// dev-only 调试探针（webgpu.md §8 N0 / §8.1）：参数白名单 + ?fixture=pins200 + ?measure=dom。
// 生产构建 import.meta.dev 为 false，整段不执行，window.__mapProbe 也不会创建。
// ---------------------------------------------------------------------------
type MapDevProbeModule = typeof import('~~/map/core/dev-probe')
const mapDevProbe = shallowRef<MapDevProbeModule | null>(null)
const mapDevQuery = shallowRef<MapDevQuery | null>(null)
if (import.meta.dev && typeof window !== 'undefined') {
  // 探针实现只在 dev 里按需拉取：静态 import 会把它整段打进生产首页 chunk。
  void import('~~/map/core/dev-probe').then((module) => {
    mapDevProbe.value = module
    mapDevQuery.value = module.parseMapDevQuery(window.location.search)
  })
}
type MapDevFixture = 'none' | 'pins200' | 'cluster' | 'bus' | 'line'
const mapDevFixture: MapDevFixture = (() => {
  if (!import.meta.dev || typeof window === 'undefined') return 'none'
  const value = new URLSearchParams(window.location.search).get('fixture')
  return value === 'pins200' || value === 'cluster' || value === 'bus' || value === 'line' ? value : 'none'
})()
let mapDevLastHit: string | null = null
let mapDevLastHitSource: 'dom' | 'canvas' | null = null
interface MapDevPin { id: string, x: number, y: number, color?: string }
const mapDevPins = shallowRef<MapDevPin[]>([])
const mapDevClusters = shallowRef<MapDevCluster[]>([])
const mapDevLine = shallowRef('')
const mapDevOverlayCanvas = ref<HTMLCanvasElement | null>(null)
const mapDevOverlayHost = ref<HTMLElement | null>(null)
const mapDevOverlayEngine = ref<'provider' | 'webgpu'>('provider')
const mapOverlayAvailability = resolveOverlayAvailability({
  dev: import.meta.dev,
  search: import.meta.client ? window.location.search : '',
  hasGpu: hasWebGpu()
})
const mapOverlayRequested = mapOverlayAvailability.enabled
const mapOverlayEnabled = computed(() => mapOverlayRequested || Boolean(mapDevQuery.value?.active))
const mapOverlayMountNonce = ref(0)
const mapOverlayClientReady = ref(false)
let mapOverlayRetries = 0
let mapOverlayRetryTimer: ReturnType<typeof setTimeout> | null = null
let mapOverlayMountGeneration = 0
const mapOverlayFallbackNotice = ref('')
let mapDevOverlay: import('~/gpu/overlay/renderer').OverlayRenderer | null = null
let mapDevGeometry: typeof import('~/gpu/overlay/geometry') | null = null
const mapDevMarks = computed(() => (mapDevProbe.value?.DEV_ANCHORS ?? []).map(anchor => ({
  id: anchor.id,
  x: mapDevProbe.value?.DEV_ANCHOR_SCREEN[anchor.id]?.x ?? 0,
  y: mapDevProbe.value?.DEV_ANCHOR_SCREEN[anchor.id]?.y ?? 0
})))
let mapDevFrame = 0
let mapDevRefreshQueued = 0
/** dev 探针相机锁只覆盖采样窗口，避免自动取景把比例尺拉走；超时后交还用户操作。 */
const MAP_DEV_CAMERA_LOCK_MS = 30000
/** 仅覆盖物探针需要锁定取景。 */
const mapDevCameraProbe = import.meta.dev && import.meta.client
  && (() => {
    const params = new URLSearchParams(window.location.search)
    return params.has('fixture') || params.has('overlay')
  })()
let mapDevViewportChanges = 0
let mapDevSignature = ''
let mapDevLayersHidden = false
interface MapDevBusLike { busId: string, lng: number, lat: number }
interface MapDevRouteLike { routeId: string, polyline?: Array<{ lng: number, lat: number }> }
const mapDevTransit = shallowRef<{ routes: MapDevRouteLike[], buses: MapDevBusLike[] }>({ routes: [], buses: [] })

const mapDevFixturePins = computed(() => {
  const query = mapDevQuery.value
  const probe = mapDevProbe.value
  if (!query || !probe) return []
  const center = { lng: query.lng, lat: query.lat, crs: 'WGS84' as const }
  const points = mapDevFixture === 'pins200' || mapDevFixture === 'cluster' || mapDevFixture === 'bus'
    ? probe.buildPinFixture(center)
    : []
  if (mapDevFixture === 'pins200') return points
  // 两簇各 4 点 / 3 点：同簇取网格相邻位，才能覆盖真实聚集而非稀疏抽样。
  if (mapDevFixture === 'cluster' || mapDevFixture === 'bus') {
    return probe.resolveFixturePinIndices(mapDevFixture).flat().map(index => points[index]!).filter(Boolean)
  }
  return []
})
const mapDevFixtureLine = computed(() => {
  const query = mapDevQuery.value
  const probe = mapDevProbe.value
  if (!query || !probe) return []
  if (mapDevFixture !== 'pins200' && mapDevFixture !== 'line') return []
  return probe.buildFixturePolyline({ lng: query.lng, lat: query.lat, crs: 'WGS84' })
})

/** 同一份数据挂到 window：探针只读它，不反过来调页面函数。 */
function publishMapDevProbe(payload: MapDevProbeSnapshot): void {
  const globalKey = mapDevProbe.value?.DEV_PROBE_GLOBAL
  if (!globalKey) return
  ;(window as unknown as Record<string, unknown>)[globalKey] = payload
}

const round2 = (value: number): number => Math.round(value * 100) / 100

function recordMapDevHit(id: string | null, source: 'dom' | 'canvas'): void {
  mapDevLastHit = id
  mapDevLastHitSource = source
  const probe = (window as unknown as Record<string, { lastHit?: string | null, lastHitSource?: string | null }>).__mapProbe
  if (probe) {
    probe.lastHit = id
    probe.lastHitSource = source
  }
}

function handleMapDevMapClick(event: MouseEvent): void {
  const query = mapDevQuery.value
  const element = mapElement.value
  if (!element || !query?.active || !mapOverlayRequested || mapDevFixture === 'none') return
  const rect = element.getBoundingClientRect()
  const hit = mapDevGeometry?.hitTestPins(mapDevPins.value, event.clientX - rect.left, event.clientY - rect.top, 7) ?? null
  recordMapDevHit(hit, 'canvas')
}

/** 覆盖物自己接管命中：provider 业务层隐藏后，按 GPU 图钉位置回选真实 POI。 */
function handleMapOverlayClick(event: MouseEvent): void {
  const element = mapElement.value
  if (!element || mapDevFixture !== 'none' || mapDevOverlayEngine.value !== 'webgpu' || mapDevOverlay?.ready !== true) return
  const rect = element.getBoundingClientRect()
  const hit = mapDevGeometry?.hitTestPins(mapDevPins.value, event.clientX - rect.left, event.clientY - rect.top, 7) ?? null
  if (!hit) return
  // 聚合图钉回落到既有簇卡：与 provider 命中走同一条选择路径，能展开也能「查看这 N 个」。
  const cluster = mapDevClusters.value.find(item => item.id === hit)
  if (cluster) {
    handlePinFeatureSelected({ kind: 'cluster', id: cluster.id, point: cluster.point, count: cluster.count })
    return
  }
  // bus- 命中也是 provider 的业务要素：直接开既有校车卡，不再吞掉点击。
  if (hit.startsWith('bus-')) {
    const busId = hit.slice('bus-'.length)
    const bus = mapDevTransit.value.buses.find(item => item.busId === busId)
    handlePinFeatureSelected({
      kind: 'bus',
      id: busId,
      point: bus ? { lng: bus.lng, lat: bus.lat, crs: 'WGS84' } : undefined
    })
    return
  }
  const poi = filteredPois.value.find(item => item.id === hit)
  if (poi) selectPoi(poi)
}

/** overlay 聚类格边长（CSS px）：与 provider 聚合半径观感对齐，接管后聚合要由覆盖层自己表达。 */
const OVERLAY_CLUSTER_CELL = 44

interface MapDevCluster {
  id: string
  count: number
  point: GeoPoint
}

/**
 * 屏幕点按格聚类：单点保留原 id，多点塌成一个簇图钉并记住成员数 / 中心坐标。
 * provider 的聚合层在覆盖物接管后是关的，聚合只有覆盖层自己画出来，点它才能走既有簇卡。
 */
function clusterOverlayPins(
  candidates: Array<{ id: string, x: number, y: number, point: GeoPoint }>
): { pins: MapDevPin[], clusters: MapDevCluster[] } {
  const cells = new Map<string, Array<{ id: string, x: number, y: number, point: GeoPoint }>>()
  for (const candidate of candidates) {
    const key = Math.round(candidate.x / OVERLAY_CLUSTER_CELL) + ':' + Math.round(candidate.y / OVERLAY_CLUSTER_CELL)
    const bucket = cells.get(key)
    if (bucket) bucket.push(candidate)
    else cells.set(key, [candidate])
  }
  const pins: MapDevPin[] = []
  const clusters: MapDevCluster[] = []
  for (const bucket of cells.values()) {
    if (bucket.length === 1) {
      const single = bucket[0]!
      pins.push({ id: single.id, x: round2(single.x), y: round2(single.y) })
      continue
    }
    let sumX = 0
    let sumY = 0
    let sumLng = 0
    let sumLat = 0
    for (const item of bucket) {
      sumX += item.x
      sumY += item.y
      sumLng += item.point.lng
      sumLat += item.point.lat
    }
    const id = 'cluster-' + clusters.length
    pins.push({ id, x: round2(sumX / bucket.length), y: round2(sumY / bucket.length) })
    clusters.push({
      id,
      count: bucket.length,
      point: { lng: sumLng / bucket.length, lat: sumLat / bucket.length, crs: bucket[0]!.point.crs }
    })
  }
  return { pins, clusters }
}

/** 逐帧重算覆盖物：POI / 校车 / 折线 / 三点锚 / 图层 visibility 一次性写进 window.__mapProbe。 */
function refreshMapDevOverlay(): void {
  const query = mapDevQuery.value
  const provider = mapProvider.value
  const element = mapElement.value
  if ((!query?.active && !mapOverlayRequested) || !provider || !element) return
  const project = (point: GeoPoint): { x: number, y: number } | null => provider.projectToScreen?.(point) ?? null
  const hideProviderLayers = shouldHideProviderLayers(mapDevOverlayEngine.value, mapDevOverlay?.ready === true)
  if (hideProviderLayers) {
    if (provider.setOverlayCoveredLayers) {
      // 细粒度：只关覆盖层真正重绘的 POI / 校车 / 聚合；站点、终点、校外公交留给 provider，不会双画。
      if (!mapDevLayersHidden) provider.setOverlayCoveredLayers(true)
    } else {
      const visibility = provider.getLayerVisibility?.() ?? {}
      const leaking = Object.keys(visibility).some(id => visibility[id] && /(poi|bus|transit|cluster)/.test(id))
      if (leaking || !mapDevLayersHidden) provider.setBusinessLayersVisible?.(false)
    }
  } else if (mapDevLayersHidden) {
    provider.setOverlayCoveredLayers?.(false)
    provider.setBusinessLayersVisible?.(true)
  }
  mapDevLayersHidden = hideProviderLayers
  const pins: MapDevPin[] = []
  const clusters: MapDevCluster[] = []
  const lines: MapDevPin[][] = []
  if (mapDevFixture !== 'none') {
    for (let index = 0; index < mapDevFixturePins.value.length; index += 1) {
      const screen = project(mapDevFixturePins.value[index]!)
      const id = mapDevFixture === 'cluster' ? 'cluster-' + index : mapDevFixture === 'bus' ? 'bus-' + index : String(index)
      const color = mapDevFixture === 'bus' ? '#1a6cf5' : undefined
      if (screen) {
        pins.push({ id, x: round2(screen.x), y: round2(screen.y), color })
        if (mapDevFixture === 'cluster') clusters.push({ id, count: mapDevFixturePins.value.length, point: mapDevFixturePins.value[index]! })
      }
    }
    const fixtureLine: MapDevPin[] = []
    for (let index = 0; index < mapDevFixtureLine.value.length; index += 1) {
      const screen = project(mapDevFixtureLine.value[index]!)
      if (screen) fixtureLine.push({ id: 'line-' + index, x: round2(screen.x), y: round2(screen.y) })
    }
    if (fixtureLine.length > 1) lines.push(fixtureLine)
  } else {
    const poiCandidates: Array<{ id: string, x: number, y: number, point: GeoPoint }> = []
    for (const poi of filteredPois.value) {
      if (!poi.point) continue
      const screen = project(poi.point)
      if (screen) poiCandidates.push({ id: poi.id, x: screen.x, y: screen.y, point: poi.point })
    }
    const clustered = clusterOverlayPins(poiCandidates)
    pins.push(...clustered.pins)
    clusters.push(...clustered.clusters)
    for (const bus of mapDevTransit.value.buses) {
      const screen = project({ lng: bus.lng, lat: bus.lat, crs: 'WGS84' })
      if (screen) pins.push({ id: 'bus-' + bus.busId, x: round2(screen.x), y: round2(screen.y), color: '#1a6cf5' })
    }
    for (const route of mapDevTransit.value.routes) {
      const routeLine: MapDevPin[] = []
      for (let index = 0; index < (route.polyline?.length ?? 0); index += 1) {
        const point = route.polyline![index]!
        const screen = project({ lng: point.lng, lat: point.lat, crs: 'WGS84' })
        if (screen) routeLine.push({ id: route.routeId + '-' + index, x: round2(screen.x), y: round2(screen.y) })
      }
      if (routeLine.length > 1) lines.push(routeLine)
    }
  }
  // 失效键要覆盖每个 pin 的身份与坐标：只比数量与首末点，中间聚合换成员时签名不变，
  // mapDevPins 会停在旧簇上，点击命中已不存在的 cluster id。场景真没变时字符串相等，快路径仍在。
  const lineSignature = lines.map(line => line.map(point => point.x + ',' + point.y).join(' ')).join(' ')
  const signature = pins.map(pin => pin.id + ',' + pin.x + ',' + pin.y + ',' + (pin.color ?? '')).join(';') + '|' + lineSignature
  if (signature !== mapDevSignature) {
    mapDevSignature = signature
    mapDevPins.value = pins
    mapDevLine.value = lineSignature
  }
  mapDevClusters.value = clusters
  if (hideProviderLayers) mapDevOverlay?.setScene(pins, lines)
  if (!query?.active) return
  const desiredVisible = provider.getLayerVisibility?.() ?? {}
  const lineExpected = mapDevFixture === 'line'
    ? lines.flatMap(line => line.map(point => ({ id: point.id, x: point.x, y: point.y, kind: 'line' as const, visible: true, size: 2 })))
    : []
  const snapshot = {
    provider: provider.id,
    camera: provider.getCamera?.() ?? { zoom: 0, bearing: 0, pitch: 0 },
    providerLayers: desiredVisible,
    overlay: query.overlay,
    fixture: mapDevFixture,
    measure: query.measure,
    pinCount: pins.length,
    pinExpected: pins.map(pin => ({ id: pin.id, x: pin.x, y: pin.y })),
    anchors: mapDevProbe.value?.measureDevAnchors(project) ?? [],
    viewportChanges: mapDevViewportChanges,
    viewport: { width: element.clientWidth, height: element.clientHeight },
    fixtureName: mapDevFixture,
    lineExpected,
    lastHit: mapDevLastHit,
    lastHitSource: mapDevLastHitSource
  } as Parameters<typeof publishMapDevProbe>[0] & { fixture: MapDevFixture, fixtureName: MapDevFixture, lineExpected: typeof lineExpected, lastHit: string | null }
  publishMapDevProbe(snapshot)
}

/** 单发刷新：tick 与视口回调都只排一次，避免每帧重入。 */
function scheduleMapDevRefresh(): void {
  if ((!mapDevQuery.value?.active && !mapOverlayRequested) || mapDevRefreshQueued) return
  mapDevRefreshQueued = requestAnimationFrame(() => {
    mapDevRefreshQueued = 0
    refreshMapDevOverlay()
  })
}

let mapDevDprQuery: MediaQueryList | null = null
let mapDevDprListener: (() => void) | null = null

/**
 * 只换 DPR（拖窗到另一块屏、系统缩放变化）时 CSS 尺寸不变，ResizeObserver 不会触发，
 * 背衬尺寸还停在旧 DPR 上，画面会糊。按当前 DPR 挂一次性监听，命中后重建并重新武装。
 */
function watchMapDevDpr(canvas: HTMLCanvasElement): void {
  stopMapDevDpr()
  const query = window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)')
  const onChange = (): void => {
    mapDevOverlay?.resize(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1)
    refreshMapDevOverlay()
    watchMapDevDpr(canvas)
  }
  query.addEventListener('change', onChange, { once: true })
  mapDevDprQuery = query
  mapDevDprListener = onChange
}

function stopMapDevDpr(): void {
  if (!mapDevDprQuery || !mapDevDprListener) return
  mapDevDprQuery.removeEventListener('change', mapDevDprListener)
  mapDevDprQuery = null
  mapDevDprListener = null
}

watch(mapElement, (element, _previous, cleanup) => {
  if (!element) return
  element.addEventListener('click', handleMapOverlayClick)
  cleanup(() => element.removeEventListener('click', handleMapOverlayClick))
  if (!import.meta.dev) return
  element.addEventListener('click', handleMapDevMapClick)
  cleanup(() => element.removeEventListener('click', handleMapDevMapClick))
}, { immediate: true })

function clearMapOverlayRetry(): void {
  if (mapOverlayRetryTimer === null) return
  clearTimeout(mapOverlayRetryTimer)
  mapOverlayRetryTimer = null
}

function showProviderLayers(): void {
  // 覆盖层接管时摘下的是细粒度图层，setBusinessLayersVisible(true) 对已打开的开关是空操作，救不回来。
  mapProvider.value?.setOverlayCoveredLayers?.(false)
  if (!mapDevLayersHidden) return
  mapDevLayersHidden = false
  mapProvider.value?.setBusinessLayersVisible?.(true)
}

function scheduleMapOverlayRetry(): void {
  const decision = nextOverlayRetry(mapOverlayRetries, mapOverlayAvailability.retryLimit)
  if (!decision.retry) return
  mapOverlayRetries = decision.retries
  mapOverlayRetryTimer = setTimeout(() => {
    mapOverlayRetryTimer = null
    mapOverlayMountNonce.value += 1
  }, decision.delayMs)
}

/** device.lost / 初始化失败 / 重试耗尽：先恢复 provider 图层，再退避重建，页面始终有图。 */
function fallbackOverlayToProvider(reason: string, generation?: number): void {
  if (isStaleOverlayAttempt(generation, mapOverlayMountGeneration)) return
  mapDevOverlay?.destroy()
  mapDevOverlay = null
  mapDevOverlayEngine.value = 'provider'
  showProviderLayers()
  if (mapDevOverlayHost.value) mapDevOverlayHost.value.dataset.overlayFallback = reason
  mapOverlayFallbackNotice.value = overlayFallbackNotice(reason)
  if (mapOverlayRequested) scheduleMapOverlayRetry()
}

watch([mapDevQuery, mapOverlayEnabled], ([state, enabled], _outerPrevious, cleanup) => {
  if (!enabled) return
  if (state?.active && !mapDevGeometry) {
    void import('~/gpu/overlay/geometry')
      .then((module) => { mapDevGeometry = module })
      .catch((error) => {
        if (mapDevOverlayHost.value) {
          mapDevOverlayHost.value.dataset.geometryError = error instanceof Error ? error.message : String(error)
        }
      })
  }
  const stopCanvas = watch(mapDevOverlayCanvas, async (canvas, _previous, cleanup) => {
    const generation = ++mapOverlayMountGeneration
    const stale = (): boolean => generation !== mapOverlayMountGeneration || !canvas?.isConnected
    if (!canvas || !mapOverlayRequested) return
    const [rendererModule, geometryModule] = await Promise.all([
      import('~/gpu/overlay/renderer'),
      import('~/gpu/overlay/geometry')
    ])
    mapDevGeometry = geometryModule
    if (stale()) return
    const renderer = new rendererModule.OverlayRenderer()
    mapDevOverlay = renderer
    renderer.onLost = () => {
      if (mapDevOverlay === renderer && generation === mapOverlayMountGeneration) fallbackOverlayToProvider('lost', generation)
    }
    try {
      await renderer.mount(canvas)
    } catch (error) {
      if (mapDevOverlayHost.value) {
        mapDevOverlayHost.value.dataset.overlayError = error instanceof Error ? error.message : String(error)
      }
      if (mapDevOverlay === renderer) {
        mapDevOverlay = null
        renderer.destroy()
        fallbackOverlayToProvider('init', generation)
      } else {
        renderer.destroy()
      }
      return
    }
    if (stale()) {
      renderer.destroy()
      return
    }
    if (!renderer.ready) {
      if (mapDevOverlay === renderer && generation === mapOverlayMountGeneration) fallbackOverlayToProvider('init', generation)
      else renderer.destroy()
      return
    }
    mapDevOverlayEngine.value = 'webgpu'
    mapOverlayFallbackNotice.value = ''
    if (mapDevOverlayHost.value) delete mapDevOverlayHost.value.dataset.overlayError
    clearMapOverlayRetry()
    renderer.resize(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1)
    refreshMapDevOverlay()
    const observer = new ResizeObserver(() => {
      renderer.resize(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1)
      refreshMapDevOverlay()
    })
    observer.observe(canvas)
    watchMapDevDpr(canvas)
    cleanup(() => {
      clearMapOverlayRetry()
      stopMapDevDpr()
      observer.disconnect()
      renderer.destroy()
      if (mapDevOverlay === renderer) {
        mapDevOverlay = null
        showProviderLayers()
        mapDevOverlayEngine.value = 'provider'
      }
    })
  }, { immediate: true })
  if (import.meta.dev) (window as unknown as Record<string, unknown>).__mapOverlayProbe = {
    readPins: (color?: string) => mapDevOverlay?.readPins(color) ?? null,
    readVisible: (color?: string) => mapDevOverlay?.readVisible(color) ?? null,
    samplePins: (color?: string) => mapDevOverlay?.samplePins(color) ?? [],
    samplePoints: (points: Array<{ id: string, x: number, y: number }>, color?: string) => mapDevOverlay?.samplePoints(points, color) ?? [],
    pixelAt: (x: number, y: number, color?: string) => mapDevOverlay?.pixelAt(x, y, color) ?? null,
    canvasStats: () => mapDevOverlay?.canvasStats() ?? null,
    debugStats: () => mapDevOverlay?.debugStats ?? null,
    captureFrame: () => mapDevOverlay?.captureFrame() ?? Promise.resolve(false),
    clearFrame: () => { mapDevOverlay?.clearFrame() },
    redraw: () => { mapDevOverlay?.invalidate() },
    hitTest: (x: number, y: number) => mapDevGeometry?.hitTestPins(mapDevPins.value, x, y, 7) ?? null,
    get pinCount() { return mapDevPins.value.length }
  }
  const stopProvider = watch([mapDevQuery, mapProvider], ([query, provider], _previous, cleanup) => {
    if (!provider || !query?.active) return
    const desired = {
      center: { lng: query.lng, lat: query.lat, crs: 'WGS84' as const },
      zoom: query.zoom,
      bearing: query.bearing
    }
    const cameraLockUntil = performance.now() + (mapDevCameraProbe ? MAP_DEV_CAMERA_LOCK_MS : 0)
    const tick = (): void => {
      mapDevFrame = 0
      const current = mapProvider.value
      if (!current) return
      const camera = current.getCamera?.()
      if (camera && (Math.abs(camera.zoom - desired.zoom) > 0.001 || Math.abs(camera.bearing - desired.bearing) > 0.001)) {
        current.setCamera?.(desired)
      }
      scheduleMapDevRefresh()
      if (performance.now() < cameraLockUntil) mapDevFrame = requestAnimationFrame(tick)
    }
    const stop = provider.onViewportChange?.(() => {
      mapDevViewportChanges += 1
      scheduleMapDevRefresh()
    })
    mapDevFrame = requestAnimationFrame(tick)
    cleanup(() => {
      stop?.()
      if (mapDevFrame) cancelAnimationFrame(mapDevFrame)
      if (mapDevRefreshQueued) cancelAnimationFrame(mapDevRefreshQueued)
      mapDevFrame = 0
      mapDevRefreshQueued = 0
    })
  }, { immediate: true })
  cleanup(() => {
    mapOverlayMountGeneration += 1
    clearMapOverlayRetry()
    stopCanvas()
    stopProvider()
  })
}, { immediate: true })

watch([mapProvider, mapOverlayEnabled], ([provider, enabled], _previous, cleanup) => {
  if (!provider || !enabled) return
  const stopViewport = provider.onViewportChange?.(() => scheduleMapDevRefresh())
  scheduleMapDevRefresh()
  cleanup(() => stopViewport?.())
}, { immediate: true })

watch([filteredPois, mapDevTransit], () => scheduleMapDevRefresh())
onMounted(() => {
  mapOverlayClientReady.value = true
})
onBeforeUnmount(() => clearMapOverlayRetry())

/** 锚点是合成的（地点没有坐标 / 地图未就绪）：不画箭头。 */
const pinDetached = shallowRef(false)
let pinAnchorRaf = 0

/** 图钉是按 WGS84 画上去的（provider 建 feature 前统一换算），投影也必须先归一化。 */
function pinProjectionPoint(point: GeoPoint): GeoPoint {
  if (point.crs !== 'GCJ-02') return point
  const wgs = gcj02ToWgs84(point.lng, point.lat)
  return { lng: wgs.longitude, lat: wgs.latitude, crs: 'WGS84' }
}

/**
 * 车辆会移动：锚点重投影必须取最新坐标，否则浮窗会停在点击时那个点。
 * 实时数据来自 useMapTransit（在本文件更下方初始化），这里用可后置挂载的读取器，
 * 避免 setup 早期（深链的 immediate watch）就摸到还没初始化的 const。
 */
let pinLivePointReader: ((selection: PinSelection) => GeoPoint | undefined) | null = null

// 跟车没有别的出口（T-028 删掉手机车辆卡后）：关闭叮叮车 / 校外公交卡时要能顺带停跟。
// 用「后可置挂载的读取器」：closePinPopover 在 setup 早期就会被 immediate watch 调到，
// 那时 useMapTransit 还没调用（解构在文件后半段），直接引用会踩 TDZ。
let vehicleFollowStopper: (() => void) | null = null

function pinSelectionPoint(selection: PinSelection): GeoPoint | undefined {
  return pinLivePointReader?.(selection) ?? selection.point
}

function refreshPinAnchor(): void {
  const selection = pinSelection.value
  if (!selection) {
    pinAnchor.value = null
    pinDetached.value = false
    return
  }
  const point = pinSelectionPoint(selection)
  const projected = point
    ? mapProvider.value?.projectToScreen?.(pinProjectionPoint(point)) ?? null
    : null
  const box = mapElement.value?.getBoundingClientRect()
  // 投影点落在可视地图之外（相机没跟过去）时不能把卡片甩到屏幕外，退回贴底居中。
  const onScreen = projected && box
    ? projected.x >= 0 && projected.y >= 0 && projected.x <= box.width && projected.y <= box.height
    : false
  if (projected && onScreen) {
    pinDetached.value = false
    pinAnchor.value = projected
    return
  }
  // 没有坐标、地图还没就绪或锚点在图外：卡片贴着地图下沿居中，箭头隐藏
  pinDetached.value = true
  pinAnchor.value = box
    ? { x: Math.round(box.width / 2), y: Math.round(box.height - 108) }
    : { x: 180, y: 560 }
}

/** 地图在动（飞相机 / 拖拽 / 缩放）时锚点必须跟着重投影，否则卡片会停在老位置。 */
let pinFollowRaf = 0
function stopPinFollow(): void {
  if (!pinFollowRaf) return
  cancelAnimationFrame(pinFollowRaf)
  pinFollowRaf = 0
}
function startPinFollow(): void {
  if (pinFollowRaf) return
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return
  const step = (): void => {
    if (!pinSelection.value) {
      pinFollowRaf = 0
      return
    }
    refreshPinAnchor()
    pinFollowRaf = window.requestAnimationFrame(step)
  }
  pinFollowRaf = window.requestAnimationFrame(step)
}
watch(pinSelection, (selection) => {
  if (selection) startPinFollow()
  else stopPinFollow()
})

function schedulePinAnchorRefresh(): void {
  if (pinAnchorRaf) return
  pinAnchorRaf = requestAnimationFrame(() => {
    pinAnchorRaf = 0
    refreshPinAnchor()
  })
}

function closePinPopover(): void {
  const closed = pinSelection.value
  pinSelection.value = null
  pinAnchor.value = null
  // 关掉车辆卡等于「不再跟随」：镜头每 5s / 20s 抢回去的源头就是这份 focus。
  if (closed?.kind === 'bus' || closed?.kind === 'transit-vehicle') vehicleFollowStopper?.()
}

/** CR-4：浮窗刚被 light dismiss 关掉时记一笔 —— 紧接着的 marker click 不该把它又开回来。 */
let pinDismissedToggle: { kind: string, id: string, at: number } | null = null

/**
 * 同一点位连点：pointerdown 先被 light dismiss 关掉浮窗，松手后的 click 又选中同一点位，
 * 400ms 内保持关闭并清记录；窗口外或换了点位就是正常打开。
 */
function swallowDismissedPinSelection(selection: PinSelection): boolean {
  const record = pinDismissedToggle
  if (!record) return false
  const decision = resolvePinReselect(record, selection, Date.now())
  if (decision === 'expired') {
    pinDismissedToggle = null
    return false
  }
  if (decision !== 'swallow') return false
  pinDismissedToggle = null
  if (pinSelection.value) return false
  closePinPopover()
  return true
}
function handlePinFeatureSelected(selection: PinSelection | null): void {
  // CR-4：light dismiss 刚关掉的同一点位，这次选中要吞掉，否则一按一放就是「关了又开」。
  if (selection && swallowDismissedPinSelection(selection)) return
  // 桌面沿用左下详情卡与两块大面板：点位浮窗只在手机分支出现。
  if (panelIsDesktop.value) {
    closePinPopover()
    return
  }
  if (!selection) {
    closePinPopover()
    return
  }
  const current = pinSelection.value
  if (current && current.kind === selection.kind && current.id === selection.id) {
    closePinPopover()
    return
  }
  pinSelection.value = selection
  refreshPinAnchor()
}

watch(pinSelection, () => {
  void nextTick(refreshPinAnchor)
})
watch(mapProvider, (provider) => {
  if (!provider) {
    closePinPopover()
    return
  }
  // 换过 provider 就是一张新地图：让它重新隐藏一次覆盖层接管的要素。
  mapDevLayersHidden = false
  // 深链进来时 pinSelection 在 setup 阶段就定了，那时候 provider 还没准备好，
  // refreshPinAnchor 只能拿到空锚点。provider 到位后补投影，并给地图首帧留几次重试。
  if (pinSelection.value && !pinAnchor.value) {
    refreshPinAnchor()
    for (const delay of [120, 300, 700, 1200]) {
      window.setTimeout(() => {
        if (pinSelection.value && !pinAnchor.value) refreshPinAnchor()
      }, delay)
    }
  }
  provider.onFeatureSelect?.((selection) => {
    handlePinFeatureSelected(selection as unknown as PinSelection | null)
  })
  provider.onViewportChange?.(() => {
    schedulePinAnchorRefresh()
  })
}, { immediate: true })

// 深链首屏和窗口跨断点时，已选地点也要跟随面板切换。
watch([selectedPoi, panelIsDesktop], ([poi, desktop]) => {
  if (desktop) {
    if (pinSelection.value) closePinPopover()
    return
  }
  if (!poi) {
    if (pinSelection.value?.kind === 'poi') closePinPopover()
    return
  }
  pinSelection.value = { kind: 'poi', id: poi.id, point: poi.point ?? undefined }
  refreshPinAnchor()
}, { immediate: true })

// 面板一抬起来就收浮窗（进 sheet / 看全线 / 看实时都走这条路）
watch(mobileSheetState, (state) => {
  if (state !== 'collapsed') closePinPopover()
})

interface PinCardModel {
  kind: string
  tone: 'place' | 'gate' | 'cluster' | 'bus' | 'transit'
  icon: string
  title: string
  subtitle?: string
  chips: { label: string, icon?: string }[]
  rows: { badge?: string, label: string, meta?: string, href?: string }[]
  eta?: { value: string, caption: string, progress?: number, from?: string, to?: string } | null
  actions: { key: string, label: string, icon?: string, variant?: 'primary' | 'ghost' | 'icon' }[]
  meta?: string
  metaAction?: string
}

/** 米数：<1 km 用整数米，超出用一位小数公里。 */
function pinMetersText(meters: number): string {
  return meters >= 1000 ? (meters / 1000).toFixed(1) + ' km' : Math.round(meters) + ' m'
}

/** 距我多远：没有定位就不写，不猜。 */
function pinDistanceText(point?: { lng: number, lat: number } | null): string {
  const origin = userLocation.value
  if (!origin || !point) return ''
  return pinMetersText(haversineMeters(origin, point))
}

/** GPS 年龄：校外公交是拉取时间，校内校车是快照时间。 */
function pinAgeText(iso?: string | null): string {
  const at = Date.parse(iso ?? '')
  if (!Number.isFinite(at)) return ''
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000))
  return seconds < 60 ? seconds + ' 秒前定位' : Math.round(seconds / 60) + ' 分钟前定位'
}

// 地图点位（MapPoi）没有 usageChecklist 字段，这里补空数组走兜底文案，
// 否则 buildMapPoiUseChecklist 会读 undefined.length 直接抛错。
function pinPoiChecklist(poi: object): string[] {
  const usage = (poi as { usageChecklist?: string[] }).usageChecklist
  const checklist = Array.isArray(usage) ? usage : []
  return poiUseChecklist({ ...poi, usageChecklist: checklist } as unknown as PublicMapPlace)
}

/** 地点浮窗的电话入口：复用公共电话解析，多号只显示第一个，其余折成「等 N 个」。 */
function pinPhoneRows(phone?: string | null): PinCardModel['rows'] {
  const contacts = parsePublicPhoneContacts(phone)
  const first = contacts[0]
  if (!first) return []
  // parsePublicPhoneContacts 已给出 tel: 链接，这里再兜一层，避免上游改格式后变死链
  const href = first.href.startsWith('tel:') ? first.href : `tel:${first.href.replace(/[^\d+]/g, '')}`
  return [{
    badge: '电话',
    label: first.label,
    href,
    meta: contacts.length > 1 ? `等 ${contacts.length} 个` : undefined
  }]
}

/**
 * 浮窗指向的地点有两种来源：地图图钉（catalog 或高德原生搜索）与完整地点（带 slug / phone）。
 * 原生搜索结果不进 catalog，只能靠 selectedPoi / nativeSearchResults 兜住，
 * 否则点自己的搜索结果会退化成一张没有详情、没有导航的通用「地点」卡。
 */
function resolvePinPlace(selection: PinSelection): { poi?: MapPoi, place?: PublicMapPlace } {
  const poi = filteredMapPois.value.find(item => item.id === selection.id)
  const place = poi
    ? catalogPlaces.value.find(item => item.id === poi.id)
    : (selectedPoi.value?.id === selection.id
        ? selectedPoi.value
        : nativeSearchResults.value.find(item => item.id === selection.id))
  return { poi, place }
}

const pinCard = computed<PinCardModel | null>(() => {
  if (campus3dActive.value) return null
  const selection = pinSelection.value
  if (!selection) return null

  if (selection.kind === 'poi') {
    const { poi, place } = resolvePinPlace(selection)
    if (!poi && !place) {
      return { kind: 'poi', tone: 'place', icon: 'i-lucide-map-pin', title: '地点', chips: [], rows: [], actions: [], meta: '' }
    }
    const name = poi?.name ?? place!.name
    const category = poi?.category ?? place!.category
    const point = poi?.point ?? place!.point
    const detail = (poi ?? place!) as unknown as PublicMapPlace
    const distance = pinDistanceText(point)
    // 未发布的地点没有详情页（slug 为空），别摆一个点了会跳首页的入口。
    const detailsTarget = place ? placeDetailsTarget(place) : undefined
    return {
      kind: 'poi',
      tone: category === 'gate' ? 'gate' : 'place',
      icon: categoryIcon(category),
      title: name,
      subtitle: [
        categoryLabel(category),
        distance,
        // 有图钉就不写「暂时没有地图位置」，否则和箭头所指的图钉自相矛盾。
        point ? '' : poiStatusText(detail)
      ].filter(Boolean).join(' · '),
      chips: pinPoiChecklist(detail).slice(0, 3).map(label => ({ label })),
      rows: place ? pinHotspotRows(place.id, place.name, place.phone) : pinPhoneRows(undefined),
      actions: [
        { key: 'route', label: '导航', icon: 'i-lucide-navigation', variant: 'primary' },
        { key: 'favorite', label: '', icon: 'i-lucide-star', variant: 'icon' }
      ],
      // 未发布的地点没有详情页，别摆一个点了会跳首页的入口。
      meta: detailsTarget ? '详情' : undefined,
      metaAction: detailsTarget ? 'details' : undefined
    }
  }

  if (selection.kind === 'cluster') {
    const count = selection.count ?? 0
    return {
      kind: 'cluster',
      tone: 'cluster',
      icon: 'i-lucide-layers',
      title: count ? '这一带 ' + count + ' 个地点' : '这一带的地点',
      subtitle: '点开放大后逐个查看',
      chips: [],
      rows: [],
      actions: [
        { key: 'cluster-all', label: count ? '查看这 ' + count + ' 个' : '查看全部', icon: 'i-lucide-list', variant: 'primary' },
        { key: 'cluster-zoom', label: '', icon: 'i-lucide-zoom-in', variant: 'icon' }
      ]
    }
  }

  if (selection.kind === 'bus') {
    const bus = busVehicles.value.find(item => item.busId === selection.id)
    const route = bus?.routeId ? busRoutes.value.find(item => item.routeId === bus.routeId) : undefined
    const stops = route?.stops ?? []
    const stopIndex = bus ? stops.findIndex(stop => stop.siteId === bus.siteId) : -1
    const remaining = stopIndex >= 0 ? Math.max(0, stops.length - 1 - stopIndex) : null
    const pill = busEtaPills.value.find(item => item.id === bus?.busId)
    const etaMinutes = pill?.etaMinutes ?? 0
    return {
      kind: 'bus',
      tone: 'bus',
      icon: 'i-lucide-tram-front',
      title: bus?.busName || '叮叮车',
      subtitle: [
        bus?.routeName || route?.routeName || '',
        bus?.isAtSite ? '已到站' : '在途',
        remaining !== null ? '还剩 ' + remaining + ' 站' : ''
      ].filter(Boolean).join(' · '),
      chips: [],
      rows: [],
      eta: etaMinutes > 0
        ? {
            value: '约 ' + etaMinutes + ' 分',
            caption: pill?.label ? '到 ' + pill.label.replace(/^到/, '') : '到下一站',
            progress: stopIndex >= 0 && stops.length > 1 ? stopIndex / (stops.length - 1) : undefined,
            from: stops[0]?.siteName,
            to: stops[stops.length - 1]?.siteName
          }
        : null,
      actions: [
        { key: 'bus-route', label: '看全线', icon: 'i-lucide-route', variant: 'primary' },
        { key: 'follow-stop', label: '停止跟随', variant: 'ghost' }
      ],
      meta: pinAgeText(bus?.updatedAt)
    }
  }

  if (selection.kind === 'bus-stop' || selection.kind === 'bus-terminal') {
    const matched = busRoutes.value
      .map(route => ({ route, index: route.stops.findIndex(stop => stop.siteId === selection.id) }))
      .filter(item => item.index >= 0)
    const first = matched[0]
    const stop = first ? first.route.stops[first.index] : undefined
    return {
      kind: selection.kind,
      tone: 'bus',
      icon: 'i-lucide-tram-front',
      title: stop?.siteName || selection.name || selection.id,
      subtitle: [
        first ? '第 ' + (first.index + 1) + ' 站 / 共 ' + first.route.stops.length + ' 站' : '',
        stop ? pinDistanceText({ lng: stop.lng, lat: stop.lat }) : ''
      ].filter(Boolean).join(' · '),
      chips: [],
      rows: matched.slice(0, 2).map(({ route, index }) => ({
        badge: route.isBack ? '回程' : '去程',
        label: '往 ' + (route.stops[route.stops.length - 1]?.siteName || route.routeName),
        meta: '第 ' + (index + 1) + ' 站'
      })),
      actions: [{ key: 'bus-route', label: '看全线', icon: 'i-lucide-route', variant: 'primary' }],
      meta: stop?.isOrigin ? '起点站' : stop?.isDestination ? '终点站' : ''
    }
  }

  if (selection.kind === 'transit-terminal') {
    const terminalName = selection.name || selection.id
    const matched = transitDirections.value.filter(direction => direction.stops.some(stop => stop.name === terminalName))
    const name = terminalName
    return {
      kind: 'transit-terminal',
      tone: 'transit',
      icon: 'i-lucide-bus-front',
      title: name + ' · 校外公交',
      subtitle: matched.length + ' 条线路',
      chips: [],
      rows: matched.slice(0, 2).map(direction => ({
        badge: direction.line,
        label: '往 ' + direction.to
      })),
      actions: [{ key: 'transit-live', label: '看实时', icon: 'i-lucide-activity', variant: 'primary' }],
      meta: ''
    }
  }

  const live = transitLive.value
  for (const direction of live?.directions ?? []) {
    const vehicle = (direction.vehicles as unknown as { id?: string, plate?: string, nextStation?: string, distanceToNext?: number }[])
      .find(item => item.id === selection.id || item.plate === selection.id)
    if (vehicle) {
      return {
        kind: 'transit-vehicle',
        tone: 'transit',
        icon: 'i-lucide-bus',
        title: direction.line + ' · ' + (vehicle.plate || selection.id),
        subtitle: [
          '开往 ' + direction.to,
          vehicle.nextStation ? '下一站 ' + vehicle.nextStation : ''
        ].filter(Boolean).join(' · '),
        chips: [],
        rows: vehicle.nextStation
          ? [{
              badge: direction.line,
              label: '距 ' + vehicle.nextStation + (vehicle.distanceToNext ? ' 还有 ' + pinMetersText(vehicle.distanceToNext) : ''),
              meta: pinAgeText(live?.fetchedAt)
            }]
          : [],
        actions: [
          { key: 'transit-live', label: '看线路', icon: 'i-lucide-route', variant: 'primary' },
          { key: 'follow-stop', label: '停止跟随', variant: 'ghost' }
        ],
        meta: vehicle.nextStation || ''
      }
    }
  }

  // 车辆没匹配到实时帧（刚开走 / 还没定位）：只给标题与在途状态。
  if (selection.kind === 'transit-vehicle') {
    return {
      kind: 'transit-vehicle',
      tone: 'transit',
      icon: 'i-lucide-bus',
      title: selection.id || '车辆',
      subtitle: '在途',
      chips: [],
      rows: [],
      actions: [
        { key: 'transit-live', label: '看线路', variant: 'primary' },
        { key: 'follow-stop', label: '停止跟随', variant: 'ghost' }
      ],
      meta: ''
    }
  }

  return null
})

function handlePinAction(key: string): void {
  const selection = pinSelection.value
  if (!selection) return

  if (key === 'details' && selection.kind === 'poi') {
    // 手机端详情卡已由浮窗取代，详情动作直接进地点详情页（与桌面卡「详情」同一个目标）。
    // 目标按「这张卡指向的地点」算，不读 selectedPoi：原生搜索选中的卡也能跳。
    const { place } = resolvePinPlace(selection)
    const target = place ? placeDetailsTarget(place) : undefined
    if (target) void navigateTo(target)
    return
  }
  if (key === 'cluster-all') {
    mobileSheetState.value = 'half'
    mapSheetView.value = 'all'
    return
  }
  if (key === 'cluster-zoom') {
    const zoom = mapProvider.value?.getZoom?.() ?? 12
    if (selection.point) mapProvider.value?.flyToPoint(selection.point, zoom + 2)
    closePinPopover()
    return
  }
  if (key === 'follow-stop') {
    // 停止跟随：清掉 focus（后续轮询不再 flyToPoint），再把卡收掉。
    vehicleFollowStopper?.()
    closePinPopover()
    return
  }

  if (key === 'bus-route') {
    openBusSheet()
    return
  }
  if (key === 'transit-live') {
    mapSheetView.value = 'transit'
    mobileSheetState.value = 'half'
    return
  }
  if (key === 'route' && selection.kind === 'poi') {
    const { poi, place } = resolvePinPlace(selection)
    const point = poi?.point ?? place?.point
    if (point) startWalkingRoute(poi?.name ?? place!.name, point)
    return
  }
  if (key === 'favorite' && selection.kind === 'poi') {
    const { place } = resolvePinPlace(selection)
    toggleFavorite(place?.id ?? selection.id)
  }
}

/** 关窗后把焦点收回地图容器（tabindex=-1）：卡片里的按钮还在就不抢。 */
function restoreMapFocus(): void {
  if (typeof document === 'undefined') return
  const active = document.activeElement as HTMLElement | null
  // 卡片里的按钮（关闭叉、动作按钮）随之卸载，焦点不能留在原地；其余触发者还在原位时不抢焦点。
  const insideCard = Boolean(active?.closest?.('.pin-popover'))
  const lostFocus = !active || active === document.body || active.offsetParent === null || insideCard
  if (!lostFocus) return
  // 原生 popover 关闭后浏览器会把焦点还给「打开前」的元素，晚一帧再收焦点到地图容器。
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      // CR-5：这两帧之间用户可能已经在 dock 里打字；输入框/可编辑区拿到焦点就不抢。
      const activeNow = document.activeElement as HTMLElement | null
      if (
        activeNow instanceof HTMLInputElement
        || activeNow instanceof HTMLTextAreaElement
        || activeNow?.isContentEditable
      ) return
      mapElement.value?.focus({ preventScroll: true })
    })
  })
}/** 浮窗被 Esc / 点空白关掉时，焦点不回任何按钮。 */
/** 保留最后一份点位浮窗内容供离散退场过渡渲染，彻底避免 v-if 瞬时卸载。 */
const lastPinCard = shallowRef<PinCardModel | null>(null)
const lastPinKind = ref<string>('poi')
const lastPinAnchor = shallowRef<{ x: number, y: number } | null>(null)
// post 刷新：pinCard 依赖后置初始化的公交与活动热点状态，避免 setup 同步求值触发 TDZ。
watchEffect(() => {
  const card = pinCard.value
  if (card) {
    lastPinCard.value = card
    if (pinSelection.value?.kind) lastPinKind.value = pinSelection.value.kind
  }
  const anchor = pinAnchor.value
  if (anchor) lastPinAnchor.value = anchor
}, { flush: 'post' })
const displayPinCard = computed(() => pinCard.value ?? lastPinCard.value)
const displayPinAnchor = computed(() => pinAnchor.value ?? lastPinAnchor.value)
const displayPinKind = computed(() => pinSelection.value?.kind ?? lastPinKind.value)

function handlePinPopoverClosed(): void {
  // CR-4：记下被关掉的那一个点位，给紧接着的 click 用；其它关闭路径不写记录。
  const dismissed = pinSelection.value
  if (dismissed) pinDismissedToggle = { kind: dismissed.kind, id: dismissed.id, at: Date.now() }
  closePinPopover()
  restoreMapFocus()
}
/** Esc 只关浮窗：先收起卡片并把焦点交回地图，面板三态保持原样。 */
function dismissPinPopover(): void {
  if (!pinSelection.value) return
  closePinPopover()
  restoreMapFocus()
}

/** 手机列表点行：先把面板收起来，再选中并弹浮窗（桌面照旧）。 */
function selectPoiFromSheet(poi: PublicMapPlace): void {
  if (panelIsDesktop.value) {
    selectPoi(poi)
    return
  }
  mobileSheetState.value = 'collapsed'
  void nextTick(() => {
    // 同一个地点再点一次（卡片已被 Esc 关掉）也要把卡弹回来：
    // selectedPoiId 没变就不重跑飞镜头，只补回浮窗选择。
    if (selectedPoiId.value === poi.id) {
      if (pinSelection.value?.kind !== 'poi' || pinSelection.value.id !== poi.id)
        pinSelection.value = { kind: 'poi', id: poi.id, point: poi.point ?? undefined }
      return
    }
    selectPoi(poi)
  })
  // 面板收起时地图容器在变尺寸，首帧投影可能拿不到值；补齐几次重投影，箭头才对得准。
  // 只补投影、不重放选中：用户在这几百毫秒里换了地点，旧回调不能把新选择顶掉。
  for (const delay of [120, 300, 700, 1200]) {
    window.setTimeout(() => {
      if (pinSelection.value?.kind !== 'poi' || pinSelection.value.id !== poi.id) return
      if (pinDetached.value) refreshPinAnchor()
    }, delay)
  }
}

/** 面板里点车：面板收到半屏，浮窗贴到车上（桌面面板保持原行为）。 */
function handleTransitVehicleFocusFromPanel(payload: { plate: string, point: [number, number], nextStation: string, distanceToNext?: number }): void {
  focusTransitVehicleFromPanel(payload)
  if (panelIsDesktop.value) return
  mobileSheetState.value = 'half'
  void nextTick(() => {
    pinSelection.value = {
      kind: 'transit-vehicle',
      id: payload.plate,
      // 校外公交车辆坐标是从接口原样带过来的 GCJ-02，标成 WGS84 会让锚点整体偏几十米。
      point: { lng: payload.point[0], lat: payload.point[1], crs: 'GCJ-02' }
    }
    refreshPinAnchor()
  })
}

// 面板撤层还要让路由同步闭嘴：那次 popstate 只是把 URL 退回压层前的样子。
let ignoreRouteApplyAfterDrop = false
const { cancelMapRouteSync } = useMapRouteSync({
  consumeSelfNavigation: () => {
    if (!ignoreRouteApplyAfterDrop) return false
    ignoreRouteApplyAfterDrop = false
    return true
  },
  categoryIds,
  places,
  areas: amapImportedAreas,
  filteredPois,
  mapProvider,
  mapViewMode,
  searchQuery,
  activeCategory,
  selectedPoiId,
  selectedArea,
  selectedAreaId,
  scrollToPoi
})

// 校车/校外公交图层：线路、实时车位置、减速带与底图注记的状态和逻辑都在 useMapTransit。
const {
  busSelectedRouteId,
  busPanelOpen,
  busRoutes,
  busVehicles,
  busFetchedAt,
  transitLinesOpen,
  transitPanelOpen,
  transitLoading,
  transitDirections,
  transitFetchedAt,
  transitLive,
  transitDepartures,
  transitLiveError,
  transitSelectedDirection,
  transitVehicleFocus,
  transitMyLocation,
  speedBumpsVisible,
  basemapLabelsVisible,
  toggleBasemapLabels,
  toggleSpeedBumps,
  toggleTransitLines,
  changeTransitLine,
  changeTransitDirection,
  focusTransitStop,
  focusTransitVehicleFromPanel,
  startTransitLive,
  stopTransitLive,
  closeVehicleDetails
} = useMapTransit({
  mapProvider,
  userLocation,
  notify: notice => toast.add(notice),
  // 桌面分支保持跟车（点面板里的车全靠轮询把镜头带过去）；手机只在面板折叠时跟，一抬起就让位。
  canFollowVehicle: () => panelIsDesktop.value || mobileSheetState.value === 'collapsed'
})

// N2：真实校车线路 / 车标投影要等 useMapTransit 初始化后才能读到，dev 层用这个 ref 后置接线。
watch([mapDevQuery, busRoutes, busVehicles], ([query, routes, buses]) => {
  if (!query?.active && !mapOverlayRequested) return
  mapDevTransit.value = { routes, buses }
  scheduleMapDevRefresh()
}, { immediate: true })

// 跟车停跟的真实落点：上面那份读取器在这里拿到实现。
vehicleFollowStopper = closeVehicleDetails

// 校车给的是插值显示位（没有自己的 crs，沿用点击时那份）；校外公交给实时 GCJ-02 GPS 点。
pinLivePointReader = (selection) => {
  if (selection.kind === 'bus') {
    const bus = busVehicles.value.find(item => item.busId === selection.id)
    return bus ? { lng: bus.lng, lat: bus.lat, crs: selection.point?.crs ?? 'WGS84' } : undefined
  }
  if (selection.kind === 'transit-vehicle') {
    for (const direction of transitLive.value?.directions ?? []) {
      for (const vehicle of direction.vehicles) {
        const id = `${direction.line}-${direction.direction}-${vehicle.plate}`
        if (id === selection.id || vehicle.plate === selection.id || vehicle.plate === selection.name)
          return { lng: vehicle.point[0], lat: vehicle.point[1], crs: 'GCJ-02' }
      }
    }
  }
  return undefined
}

// 折叠态地图上的校车 ETA 胶囊：位置来自 provider.projectToScreen 投影 seam。
// 拖动 / 高度过渡期间冻结 ETA：文本与首帧位移都不再随 150ms 车辆 tick 重算，
// 避免响应式 patch 插进拖动帧。松手或过渡结束 frozen 转 false，立刻回到实时值。
const sheetInteractionActive = computed(() => !panelIsDesktop.value && (displaySettingsOpen.value || mobileSheetState.value !== 'collapsed'))

// 折叠态地图上的校车 ETA 胶囊：位置来自 provider.projectToScreen 投影 seam。
const busEtaPills = useMapBusEta({
  buses: busVehicles,
  routes: busRoutes,
  provider: mapProvider,
  activeRouteId: busSelectedRouteId,
  frozen: sheetInteractionActive
})

// T-031 B4：胶囊位移改为 rAF 逐帧直写 style.transform（不经过 Vue patch），
// 拖动地图时与车点同帧；旧实现只在 150ms 车辆 tick 上挪一次，实测落后 64.9px。
// 定位器接管后模板不再绑 :style，否则每次重渲染都会用冻结快照把逐帧写入覆盖回去。
const busEtaLayerVisible = computed(() => mobileSheetState.value === 'collapsed')
const busEtaPositionerActive = ref(false)
const busEtaPositioner = useMapBusEtaPositioner({
  layer: busEtaLayerElement,
  pills: busEtaPills,
  buses: busVehicles,
  provider: mapProvider,
  enabled: busEtaLayerVisible
})
watch(busEtaLayerVisible, (visible) => {
  if (!visible) {
    busEtaPositionerActive.value = false
    busEtaPositioner.stop()
    return
  }
  busEtaPositionerActive.value = true
  nextTick(() => {
    busEtaPositioner.syncOnce()
    busEtaPositioner.start()
  })
}, { immediate: true })
onBeforeUnmount(() => busEtaPositioner.stop())
onBeforeUnmount(() => stopPinFollow())

// 个人定位接入校车定位：进图即静默显示「我的位置」蓝点（不飞相机）
onMounted(() => {
  // R8：水合完成前用户点过 dock 的抬起钮时，watcher 已把手机面板抬到半屏（属性要等水合后才反映）。
  // 这里的产品默认收起不能覆盖掉这次抬起：只有本次访问还没收到任何 dock 命令时才按默认收起。
  // R9（F-51）：比较的是 mount 时记下的快照，不是字面量 0（seq 跨访问累加）。
  // 顺序很关键：先把状态落成 collapsed 再打开 sheetHydrated。反过来的话，hydrated=true 那一帧面板会按
  // half 渲染出 326px，下一帧状态才变 collapsed，用户看到的就是「一进页面面板张开又收回去」。
  if (window.innerWidth < 768 && shellDockCommand.value.seq === dockCommandSeqOnMount) {
    mobileSheetState.value = 'collapsed'
  }
  sheetHydrated.value = true
  if (transitLinesOpen.value) startTransitLive()
  startLocateDisplay()
  // 手机上公交列表默认收起，免得和校车浮层叠在一起
  if (window.innerWidth < 768) transitPanelOpen.value = false
  refreshActivityClock()
  document.addEventListener('visibilitychange', handleActivityVisibility)
  window.addEventListener('popstate', handleSheetPopState)
  window.addEventListener('keydown', handleSheetKeydown)
})
watch(mapProvider, (provider, previous) => {
  if (provider && !previous && userLocation.value) {
    provider.setUserLocation({ point: userLocation.value })
  }
})

onBeforeUnmount(() => {
  stopTransitLive()
  cancelMapRouteSync()
  cancelNativeSearch()
  clearWalkingRoute()
  if (activityClockTimer) clearTimeout(activityClockTimer)
  activityClockTimer = null
  document.removeEventListener('visibilitychange', handleActivityVisibility)
  window.removeEventListener('popstate', handleSheetPopState)
  window.removeEventListener('keydown', handleSheetKeydown)
  displaySettingsOpen.value = false
  sharedDisplaySettingsOpen.value = false
  sharedDisplaySettingsOrigin.value = null
  sheetHistoryPushed = false
  suppressNextPop = false
})

// ── P-002/impl/04：抽屉首屏 = 收藏 / 最近去过 / 分类；98 个地点列表降级为「全部地点」二级视图 ──
type MapSheetView = 'sections' | 'all' | 'activity' | 'bus' | 'transit' | 'results'
const mapSheet = useTemplateRef('mapSheet')
const mapSheetView = ref<MapSheetView>('sections')
const dockSearching = useState('map:searching', () => false)
const suggestions = computed(() => (nativeSearchResults.value.length ? nativeSearchResults.value : filteredPois.value).slice(0, 5))

const activeSuggestion = useState('map:active-suggestion', () => -1)
watch([dockSearching, searchQuery], () => { activeSuggestion.value = -1 })
watch(() => suggestions.value.length, length => {
  if (activeSuggestion.value >= length) activeSuggestion.value = length - 1
})

// 底栏进入 inert 时会卸载入口，保留入口标识以便关闭后找到新按钮。
let sheetOpener = ''
watch(sheetInteractionActive, (active) => {
  if (!active) return
  const trigger = document.activeElement?.closest<HTMLElement>('[data-sheet-opener]')
  sheetOpener = trigger?.dataset.sheetOpener ?? (displaySettingsOpen.value ? 'settings'
    : mapSheetView.value === 'bus' || mapSheetView.value === 'activity' ? mapSheetView.value : 'overview')
}, { flush: 'sync' })

async function restoreSheetFocus(): Promise<void> {
  await nextTick()
  // 原生对话框退出顶层后，浏览器才允许焦点离开弹窗。
  requestAnimationFrame(() => {
    if (sheetInteractionActive.value || panelIsDesktop.value || !sheetOpener) return
    const target = document.querySelector<HTMLElement>('[data-sheet-opener="' + sheetOpener + '"]')
    sheetOpener = ''
    if (target?.getClientRects().length && !target.closest('[inert]')) target.focus({ preventScroll: true })
  })
}

function closeMapSheet(): void {
  if (displaySettingsOpen.value) {
    displaySettingsOpen.value = false
    return
  }
  transitDrawerOpen.value = false
  mobileSheetState.value = 'collapsed'
}

watch(mobileSheetState, (state) => {
  if (state === 'collapsed') mapSheetView.value = 'sections'
  else dockSearching.value = false
})

watch(dockSearching, (open) => {
  if (open) closePinPopover()
})
// T-029：校外公交面板里的「时刻表」抽屉，展开时也是返回栈的一层。
const transitDrawerOpen = ref(false)
// 返回栈是否已经在浏览器历史里压过一层（popstate 与桌面 Esc 共用 handleSheetBack）。
let sheetHistoryPushed = false
// 自己撤层时置位：紧随其后的那次 popstate 是撤层回弹，不能当成用户按返回。
let suppressNextPop = false
const {
  favorites,
  recent,
  isFavorite,
  toggleFavorite,
  touchRecent,
  clearRecent
} = useMapShortcuts()

const mapPlaceLookup = computed(() => new Map(places.value.map(place => [place.id, place])))
const favoritePois = computed<PublicMapPlace[]>(() => favorites.value
  .map(id => mapPlaceLookup.value.get(id))
  .filter((place): place is PublicMapPlace => Boolean(place))
  .slice(0, 6))
const recentPois = computed<PublicMapPlace[]>(() => recent.value
  .map(entry => mapPlaceLookup.value.get(entry.id))
  .filter((place): place is PublicMapPlace => Boolean(place))
  .slice(0, 8))

// 打开任意地点详情就记一条最近访问：地图点选与列表点选都收敛到 selectedPoiId 这一条状态
watch(selectedPoiId, (id) => {
  if (id) touchRecent(id)
})

const mapSheetSearching = computed(() => panelIsDesktop.value ? Boolean(searchQuery.value.trim()) : mapSheetView.value === 'results')
/**
 * T-036 D2：dock 的 × 或退格把词清干净后，把手机面板收回折叠（T-026 定下的「清空搜索回折叠」）。
 * T-037 CR-8：判定抽到 map-presentation 的 resolveDockClearSheetAction；previous 的推进放到
 * 桌面早退之前，否则「桌面输入 → 切回手机 → 清空」会被看成空→空，面板收不回去。
 */
let lastDockSearchQuery = ''

watch(searchQuery, (query) => {
  const previous = lastDockSearchQuery
  lastDockSearchQuery = query
  if (panelIsDesktop.value) return
  const action = resolveDockClearSheetAction(previous, query)
  // 搜索只在显式提交时抬起面板，输入法组词期间保持焦点。
  if (action === 'rise') return
  if (action === 'collapse' && mapSheetView.value === 'results') mobileSheetState.value = 'collapsed'
})

function onMobileDockSearchInput(value: string): void {
  onSearchQueryInput(value)
}

function raiseMobileSheetForSearch(): void {
  if (panelIsDesktop.value || !searchQuery.value.trim()) return
  mapSheetView.value = 'results'
  mobileSheetState.value = resolveDockSearchMobileSheetState(mobileSheetState.value)
}

const shellDockSheet = useState<MobileSheetState>('shell-dock-sheet', () => 'collapsed')
const floatBandVisible = computed(() =>
  sheetHydrated.value && mobileSheetState.value === 'collapsed' && !displaySettingsOpen.value && !dockSearching.value && !campus3dActive.value
)
const shellDockSearch = useState<string>('shell-dock-search', () => deepLinkSearchQuery)
// T-033 R2：定位钮的只读态回流给 dock（dock 只渲染）。
const shellDockTracking = useState<boolean>('shell-dock-tracking', () => false)
const shellDockLocating = useState<boolean>('shell-dock-locating', () => false)
const shellDockCommand = useState<{ kind: 'idle' | 'raise-sheet' | 'search-submit' | 'locate', seq: number }>(
  'shell-dock-command',
  () => ({ kind: 'idle', seq: 0 })
)

watch([mobileSheetState, displaySettingsOpen], ([state, settings]) => {
  shellDockSheet.value = settings ? 'expanded' : state
  if (settings) {
    dockSearching.value = false
    closePinPopover()
  }
}, { immediate: true })

watch(shellDockSearch, (value) => {
  if (value !== searchQuery.value) onMobileDockSearchInput(value)
})

// R8：反向镜像 —— 深链 q、页面内改词与清空都要回到 dock 输入框。
// dock 先于本页 setup 注册同一个 useState 键（默认空串），本页的初值会被覆盖，
// 所以必须 immediate 再灌一次；等值护栏保证与上面那条不成回环。
watch(searchQuery, (value) => {
  if (value !== shellDockSearch.value) shellDockSearch.value = value
}, { immediate: true })

// R9（F-51）：dock 命令是布局级的 useState，一条 seq 贯穿整个应用会话；进页面时记下当时的值，
// 之后只跟这个快照比 —— 否则在别的页面点过一次定位，再回到 /map 就永远不按产品默认收起。
const dockCommandSeqOnMount = shellDockCommand.value.seq

// 定位钮的按下态与加载态：本页 ref 是唯一真相，dock 只读。
watch(tracking, (value) => {
  shellDockTracking.value = value
}, { immediate: true })

watch(locating, (value) => {
  shellDockLocating.value = value
}, { immediate: true })

// 明确提交搜索才展示结果，地图上的入口始终回到总览。
watch(() => shellDockCommand.value.seq, () => {
  const kind = shellDockCommand.value.kind
  if (kind === 'locate') {
    if (tracking.value) toggleTracking()
    else locateUser()
    return
  }
  // 2026-11-24：搜索框回车/搜索键才算提交，输入期不抬面板（见上面 watch(searchQuery)）。
  if (kind === 'search-submit') {
    raiseMobileSheetForSearch()
    return
  }
  if (kind !== 'raise-sheet') return
  if (panelIsDesktop.value) return
  mapSheetView.value = 'sections'
  if (searchQuery.value) clearSearchQuery()
  mobileSheetState.value = mobileSheetState.value === 'half' ? 'expanded' : 'half'
})

onBeforeUnmount(() => {
  activeSuggestion.value = -1
  dockSearching.value = false
  shellDockSheet.value = 'collapsed'
  shellDockSearch.value = ''
  shellDockTracking.value = false
  shellDockLocating.value = false
})

const mapSheetShowsSections = computed(() => mobileSheetState.value !== 'collapsed'
  && mapSheetView.value === 'sections')
const mapSheetShowsFullList = computed(() => {
  if (panelIsDesktop.value) return true
  if (mobileSheetState.value === 'collapsed') return false
  if (mapSheetSearching.value) return nativeSearchResults.value.length === 0
  return mapSheetView.value === 'all'
})

function backToMapSections(): void {
  mapSheetView.value = 'sections'
  mobileSheetState.value = 'half'
}

// ── T-029：手机面板里的「校外公交」视图（桌面浮层行为保持不变）──
// 面板内还有抽屉、half、collapsed 三层，一次浏览器返回只退一层，所以要自己维护一层守卫历史。
function sheetHasBackLayer(): boolean {
  return displaySettingsOpen.value || mapSheetView.value === 'transit' || transitDrawerOpen.value || mobileSheetState.value !== 'collapsed'
}

function pushSheetHistoryLayer(): void {
  if (typeof window === 'undefined' || sheetHistoryPushed || !sheetHasBackLayer()) return
  window.history.pushState({ mapSheet: mapSheetView.value === 'transit' ? 'transit' : 'sheet' }, '')
  sheetHistoryPushed = true
}

/** 用户自己把面板收起来时撤掉守卫层；这次 history.back() 的 popstate 由 suppressNextPop 吞掉。 */
function dropSheetHistoryLayer(): void {
  if (typeof window === 'undefined' || !sheetHistoryPushed) return
  sheetHistoryPushed = false
  suppressNextPop = true
  ignoreRouteApplyAfterDrop = true
  window.history.back()
}

/** 半屏 / 展开 / transit / 抽屉：任一非折叠态都保持恰好一层守卫；收起到 collapsed 就撤层。 */
function syncSheetHistoryGuard(): void {
  if (panelIsDesktop.value) return
  const action = resolveSheetHistorySync({ hasLayer: sheetHasBackLayer(), pushed: sheetHistoryPushed })
  if (action === 'push') pushSheetHistoryLayer()
  else if (action === 'drop') dropSheetHistoryLayer()
}

// 首屏 half、拖到半屏/展开、进 transit、拉开抽屉都会走到这里，不只在 openTransitSheet 里压层。
watch([mobileSheetState, mapSheetView, transitDrawerOpen, displaySettingsOpen], () => {
  syncSheetHistoryGuard()
})

function openTransitSheet(): void {
  if (!transitLinesOpen.value) toggleTransitLines()
  // 手机上面板内已经有 transit 视图；原浮层是 absolute z-50，留着会把地图整块盖住。
  if (!panelIsDesktop.value) transitPanelOpen.value = false
  mapSheetView.value = 'transit'
  mobileSheetState.value = 'half'
  transitDrawerOpen.value = false
  if (transitLinesOpen.value && !transitLive.value) startTransitLive()
  pushSheetHistoryLayer()
}

/** popstate 与桌面 Esc 共用这一条判定：关抽屉 → 回 sections → 收 collapsed → 离开页面。 */
function handleSheetBack(): MapSheetBackAction {
  if (transitPanelOpen.value && panelIsDesktop.value) {
    transitPanelOpen.value = false
    return 'leave'
  }

  const action = resolveSheetBackAction({
    view: mapSheetView.value,
    drawerOpen: transitDrawerOpen.value,
    sheetState: mobileSheetState.value
  })

  if (action === 'close-drawer') {
    transitDrawerOpen.value = false
  } else if (action === 'to-sections') {
    mapSheetView.value = 'sections'
    mobileSheetState.value = 'half'
    transitDrawerOpen.value = false
  } else if (action === 'collapse') {
    mapSheetView.value = 'sections'
    mobileSheetState.value = 'collapsed'
    transitDrawerOpen.value = false
  } else {
    sheetHistoryPushed = false
  }
  return action
}

function handleSheetPopState(): void {
  if (suppressNextPop) {
    suppressNextPop = false
    syncSheetHistoryGuard()
    return
  }
  if (!sheetHistoryPushed) {
    // 层丢了但面板还开着（例如撤层回弹与再次抬起撞在一起）：补齐，别让下一次返回直接离开。
    syncSheetHistoryGuard()
    return
  }
  sheetHistoryPushed = false
  if (displaySettingsOpen.value) {
    displaySettingsOpen.value = false
    return
  }
  const action = handleSheetBack()
  if (action !== 'leave') pushSheetHistoryLayer()
}

function handleSheetKeydown(event: KeyboardEvent): void {
  // 别的控件（手动起点弹层、显示设置、输入法组词）先吃掉 Esc 时不再连带收面板。
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
  if (manualStartOpen.value || displaySettingsOpen.value) return
  // 点位浮窗优先吃掉 Esc：否则面板会被抬回半屏，卡片随 watcher 直接消失且焦点丢在 body。
  if (pinSelection.value) {
    event.preventDefault()
    dismissPinPopover()
    return
  }
  handleSheetBack()
}

// 离开地图页时把守卫层标记作废：SPA 删不掉已压入的历史条目，但可以让它退化成一条普通记录，
// 下次回到地图不会被当成「面板已经压过一层」，否则每来一次都会再压一条同 URL 的记录。
onBeforeRouteLeave(() => {
  displaySettingsOpen.value = false
  sharedDisplaySettingsOpen.value = false
  sharedDisplaySettingsOrigin.value = null
  if (!sheetHistoryPushed) return
  sheetHistoryPushed = false
  suppressNextPop = false
  if (typeof window !== 'undefined') window.history.replaceState({ ...window.history.state, mapSheet: 'consumed' }, '')
})

/** 点地图空白只关抽屉：面板与地图是兄弟节点，点面板不会走到这里。 */
const transitDrawerRaised = ref(false)

function handleTransitDrawerChange(open: boolean): void {
  transitDrawerOpen.value = open
}

// 抽屉被返回键 / 点地图关掉时也要把面板放回半屏。
watch(transitDrawerOpen, (open) => {
  if (!open && transitDrawerRaised.value) {
    transitDrawerRaised.value = false
    mobileSheetState.value = 'half'
  }
})

function handleMapSurfaceClick(): void {
  if (transitDrawerOpen.value) transitDrawerOpen.value = false
}

function onClearSearch(): void {
  clearSearchQuery()
  if (panelIsDesktop.value || mobileSheetState.value === 'collapsed') return
  mobileSheetState.value = 'collapsed'
}

const sheetQuickShortcuts = computed<Array<{ kind: 'favorite' | 'recent', place: PublicMapPlace }>>(() => {
  const items: Array<{ kind: 'favorite' | 'recent', place: PublicMapPlace }> = []
  const seen = new Set<string>()
  for (const place of favoritePois.value) {
    if (items.length >= 4) break
    seen.add(place.id)
    items.push({ kind: 'favorite', place })
  }
  for (const place of recentPois.value) {
    if (items.length >= 4) break
    if (seen.has(place.id)) continue
    seen.add(place.id)
    items.push({ kind: 'recent', place })
  }
  return items
})

const sheetContextHero = computed(() => {
  if (nextBusEtaMinutes.value !== null) {
    return {
      kind: 'bus' as const,
      icon: 'i-lucide-bus-front',
      title: '叮叮车在途',
      subtitle: '实时查看最近车辆与到站位置',
      badge: `${nextBusEtaMinutes.value}′`,
      ariaLabel: '查看叮叮车实时追踪'
    }
  }
  const leadActivity = activityHotspots.value[0]
  if (leadActivity) {
    return {
      kind: 'activity' as const,
      icon: 'i-lucide-flame',
      title: leadActivity.title,
      subtitle: `${hotspotDayLabel(leadActivity.startsAt)} ${hotspotTimeLabel(leadActivity.startsAt)} · ${hotspotPlaceName(leadActivity.placeId)}`,
      badge: `${activityHotspots.value.length} 场`,
      ariaLabel: '查看近期校园活动'
    }
  }
  return {
    kind: 'transit' as const,
    icon: 'i-lucide-tram-front',
    title: '校外公交实时查询',
    subtitle: 'K2 · K6 在途车辆与发车时刻',
    badge: 'K2 · K6',
    ariaLabel: '查看校外公交实时查询'
  }
})

function openSheetContextHero(): void {
  const kind = sheetContextHero.value.kind
  if (kind === 'bus') {
    openBusSheet()
    return
  }
  if (kind === 'activity') {
    openActivitySheet()
    return
  }
  openTransitSheet()
}

// 分类入口：全部地点、热点与校园主分类（横向滚动芯片带）
const mapSheetCategoryEntries = [
  { id: 'all', label: '全部地点', icon: 'i-lucide-layout-list' },
  { id: 'hotspot', label: '热点', icon: 'i-lucide-flame' },
  { id: 'campus-building', label: '教学', icon: 'i-lucide-school' },
  { id: 'dorm', label: '宿舍', icon: 'i-lucide-bed-single' },
  { id: 'food', label: '食堂', icon: 'i-lucide-utensils' },
  { id: 'service', label: '服务', icon: 'i-lucide-landmark' },
  { id: 'nearby', label: '周边', icon: 'i-lucide-store' }
] as const

type MapSheetCategoryId = (typeof mapSheetCategoryEntries)[number]['id']

// ── 近期活动（T-040）──
// 图钉红点仍只认 placeIds；hotspots 只是同一批活动的可展示条目，用来填热点带、展开列表与浮窗。
const activityHotspots = computed(() => [...(activityPlaceResponse.value?.hotspots ?? [])].sort((a, b) => a.startsAt.localeCompare(b.startsAt)))
const hotspotsByPlaceId = computed(() => {
  const grouped = new Map<string, MapActivityHotspot[]>()
  for (const hotspot of activityHotspots.value) {
    const list = grouped.get(hotspot.placeId)
    if (!list) {
      grouped.set(hotspot.placeId, [hotspot])
      continue
    }
    // 单地点最多 3 条：卡片与浮窗都放得下，首条永远最早开始（服务端已按 startsAt 升序）。
    if (list.length < 3) list.push(hotspot)
  }
  return grouped
})
// 每个地点只列 6 条预览，场次标签用服务端给的地点真值，不能数列表行数。
const hotspotTotalByPlaceId = computed(() => {
  const totals = new Map<string, number>()
  for (const hotspot of activityHotspots.value) {
    totals.set(hotspot.placeId, hotspot.placeTotal || 1)
  }
  return totals
})
/** 在期活动总数（按地点去重累加）：列表可能被 6 条/地点的预览截断，这是真值。 */
const activityTotalCount = computed(() => {
  let total = 0
  for (const placeTotal of hotspotTotalByPlaceId.value.values()) total += placeTotal
  return total
})
const activityListTruncated = computed(() => activityHotspots.value.length < activityTotalCount.value)
const HOTSPOT_SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000
const HOTSPOT_DAY_MS = 24 * 60 * 60 * 1000
// 跨上海午夜后「今天 / 明天」得自己翻页：computed 读不到时间就不会失效，所以给它一个响应式的 now。
const activityNow = ref(Date.now())
let activityClockTimer: ReturnType<typeof setTimeout> | null = null
function scheduleActivityClock(): void {
  if (activityClockTimer) clearTimeout(activityClockTimer)
  if (typeof window === 'undefined') return
  const dayStart = Math.floor((activityNow.value + HOTSPOT_SHANGHAI_OFFSET_MS) / HOTSPOT_DAY_MS) * HOTSPOT_DAY_MS
  const nextMidnight = dayStart + HOTSPOT_DAY_MS - HOTSPOT_SHANGHAI_OFFSET_MS
  activityClockTimer = setTimeout(refreshActivityClock, Math.max(1000, nextMidnight - activityNow.value + 1000))
}
function refreshActivityClock(): void {
  activityNow.value = Date.now()
  scheduleActivityClock()
}
function handleActivityVisibility(): void {
  if (document.visibilityState === 'visible') refreshActivityClock()
}
// 活动时间是服务端 UTC ISO；徽标与分组一律按 Asia/Shanghai 算，换浏览器时区不该换天。
function hotspotShanghai(startsAt: string) {
  const shifted = new Date(Date.parse(startsAt) + HOTSPOT_SHANGHAI_OFFSET_MS)
  return {
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hours: shifted.getUTCHours(),
    minutes: shifted.getUTCMinutes(),
    dayIndex: Math.floor((Date.parse(startsAt) + HOTSPOT_SHANGHAI_OFFSET_MS) / HOTSPOT_DAY_MS)
  }
}
function hotspotDayDiff(startsAt: string): number {
  const todayIndex = Math.floor((activityNow.value + HOTSPOT_SHANGHAI_OFFSET_MS) / HOTSPOT_DAY_MS)
  return hotspotShanghai(startsAt).dayIndex - todayIndex
}
function hotspotDayLabel(startsAt: string): string {
  const diff = hotspotDayDiff(startsAt)
  if (diff === 0) return '今天'
  if (diff === 1) return '明天'
  const parts = hotspotShanghai(startsAt)
  return `${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
}
function hotspotTimeLabel(startsAt: string): string {
  const parts = hotspotShanghai(startsAt)
  return `${String(parts.hours).padStart(2, '0')}:${String(parts.minutes).padStart(2, '0')}`
}
function hotspotPlaceName(placeId: string): string {
  return catalogPlaces.value.find(place => place.id === placeId)?.name ?? '校园地点'
}
const nextBusEtaMinutes = computed(() => {
  const values = busEtaPills.value
    .map(pill => pill.etaMinutes)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  return values.length ? Math.min(...values) : null
})
// ── T-041：近期活动独立视图（半屏 326 / 展开 548），收起直接回 sections ──
const activityFilter = ref<'all' | 'today' | 'week' | 'later'>('all')
const activityFilterCounts = computed(() => {
  let today = 0
  let week = 0
  let later = 0
  for (const hotspot of activityHotspots.value) {
    const diff = hotspotDayDiff(hotspot.startsAt)
    if (diff <= 0) today += 1
    else if (diff <= 7) week += 1
    else later += 1
  }
  return { all: activityHotspots.value.length, today, week, later }
})
const activityFilterOptions = computed(() => [
  { id: 'all' as const, label: '全部', count: activityFilterCounts.value.all },
  { id: 'today' as const, label: '今天', count: activityFilterCounts.value.today },
  { id: 'week' as const, label: '本周', count: activityFilterCounts.value.week },
  { id: 'later' as const, label: '之后', count: activityFilterCounts.value.later }
])
const filteredActivityHotspots = computed(() => {
  if (activityFilter.value === 'all') return activityHotspots.value
  return activityHotspots.value.filter((hotspot) => {
    const diff = hotspotDayDiff(hotspot.startsAt)
    if (activityFilter.value === 'today') return diff <= 0
    if (activityFilter.value === 'week') return diff > 0 && diff <= 7
    return diff > 7
  })
})
function activityGroupLabel(startsAt: string): '今天' | '明天' | '本周' | '之后' {
  const diff = hotspotDayDiff(startsAt)
  if (diff <= 0) return '今天'
  if (diff === 1) return '明天'
  return diff <= 7 ? '本周' : '之后'
}
const activityGroups = computed(() => {
  const groups = [
    { label: '今天' as const, items: [] as MapActivityHotspot[] },
    { label: '明天' as const, items: [] as MapActivityHotspot[] },
    { label: '本周' as const, items: [] as MapActivityHotspot[] },
    { label: '之后' as const, items: [] as MapActivityHotspot[] }
  ]
  for (const hotspot of filteredActivityHotspots.value) {
    const group = groups.find(item => item.label === activityGroupLabel(hotspot.startsAt))
    if (group) group.items.push(hotspot)
  }
  return groups.filter(group => group.items.length)
})
function openActivitySheet(): void {
  if (!activityHotspots.value.length) return
  mapSheetView.value = 'activity'
  mobileSheetState.value = 'half'
}
function hideActivitySheet(): void {
  mapSheetView.value = 'sections'
  mobileSheetState.value = 'collapsed'
}
function openActivitySheetRow(hotspot: MapActivityHotspot): void {
  // 地点下架时不能先把浮卡收掉再什么都不发生。
  if (!catalogPlaces.value.some(item => item.id === hotspot.placeId)) return
  hideActivitySheet()
  openHotspotPlace(hotspot.placeId)
}
function openHotspotPlace(placeId: string, keepHalf = false): void {
  const place = catalogPlaces.value.find(item => item.id === placeId)
  if (!place) return
  // 复用图钉选中链路：selectPoi 在手机上会强制收面板，卡片要留在半屏看地图，这里再兜回半屏。
  selectPoi(place)
  if (keepHalf && !panelIsDesktop.value) mobileSheetState.value = 'half'
}
function pinHotspotRows(placeId: string, placeName: string, phone?: string | null): NonNullable<PinCardModel['rows']> {
  const phoneRows = pinPhoneRows(phone)
  const hotspots = hotspotsByPlaceId.value.get(placeId) ?? []
  if (!hotspots.length) return phoneRows
  const rows: NonNullable<PinCardModel['rows']> = hotspots.slice(0, 2).map(hotspot => ({
    badge: `${hotspotDayLabel(hotspot.startsAt)} ${hotspotTimeLabel(hotspot.startsAt)}`,
    label: hotspot.title,
    meta: placeName
  }))
  return [...rows, ...phoneRows]
}
function openMapSheetCategory(id: MapSheetCategoryId): void {
  // 「热点」走同一套分类通道：filteredPois 按 hasActivities 筛图钉。
  setCategory(id)
  // 用户 2026-11-23：点「热点」不该掉进「全部地点」整表（那时看到的是所有地点，不是活动）。
  // 有活动就直接进活动视图；一条活动都没有才退回整表，避免空面板。
  if (id === 'hotspot' && activityHotspots.value.length) {
    mapSheetView.value = 'activity'
    mobileSheetState.value = 'half'
    return
  }
  // CR-7：其它分类要真的看到该分类的地点，直接切整表视图；「全部地点」走 setCategory('all') 清分类。
  mapSheetView.value = 'all'
  mobileSheetState.value = 'half'
}
</script>

<template>
  <div
    ref="mapWorkspaceElement"
    class="map-workspace relative h-full min-h-0 overflow-hidden bg-[var(--surface)] overscroll-none md:grid md:grid-rows-1"
    :class="sidebarCollapsed ? 'md:grid-cols-1' : 'md:grid-cols-[18rem_minmax(0,1fr)]'"
    :data-campus-3d="campus3dActive ? 'on' : 'off'"
    :data-sheet-state="sheetHydrated ? mobileSheetState : 'collapsed'"
    :data-sheet-view="mapSheetView"
    :data-settings-open="displaySettingsOpen"
    :data-searching="dockSearching"
  >
    <MapSheet
      ref="mapSheet"
      :desktop="panelIsDesktop"
      :workspace="mapWorkspaceElement"
      :view="mapSheetView"
      :settings="displaySettingsOpen"
      :state="mobileSheetState"
      :place-id="selectedPoi?.id"
      @closed="restoreSheetFocus"
      @close="closeMapSheet"
      @snap="mobileSheetState = $event"
    >
      <template #settings>
        <MapDisplaySettingsPanel
          :base-style="mapBaseStyle"
          :display-options="mapDisplayOptions"
          :source-summary="resolveMobileSourceSummary()"
          @set-base-style="setMapBaseStyle"
          @toggle-option="toggleDisplayOption"
          @set-label-size="setLabelSize"
        />
      </template>
      <aside
        class="map-sidebar relative flex h-full w-full min-h-0 min-w-0 flex-col overflow-hidden max-md:hidden md:bg-[var(--map-glass)] md:order-1"
        :class="{ 'md:hidden': sidebarCollapsed }"
      >
        <LiquidSurface v-if="panelIsDesktop" class="hidden md:block" />
        <template v-if="mapSheetView !== 'bus'">
          <!-- F23：搜索结果块移出「展开/收起」按钮，与头部行同级——按钮里不能再套按钮。 -->
          <div
            v-show="mapSheetSearching && (nativeSearchLoading || nativeSearchResults.length > 0)"
            class="map-sheet-results min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-3 pb-2 md:hidden"
            aria-label="地图搜索结果"
          >
            <p
              v-if="nativeSearchLoading"
              class="mt-2 text-xs text-zinc-500 dark:text-zinc-400"
              role="status"
            >
              正在搜索地图里的地点…
            </p>
            <template v-else-if="nativeSearchResults.length">
              <p
                class="mt-2 text-xs text-zinc-500 dark:text-zinc-400"
                role="status"
              >
                找到 {{ nativeSearchResults.length }} 个地点
              </p>
              <ul class="mt-1 space-y-0.5">
                <li
                  v-for="place in nativeSearchResults"
                  :key="place.id"
                >
                  <button
                    type="button"
                    class="flex min-h-11 w-full items-center gap-2 rounded-xl px-2 text-left text-[13px] text-zinc-900 dark:text-zinc-100"
                    @click="selectPoiFromSheet(place)"
                  >
                    <UIcon
                      name="i-lucide-map-pin"
                      class="size-3.5 shrink-0 text-green-700 dark:text-green-400"
                    />
                    <span class="min-w-0 truncate">{{ place.name }}</span>
                  </button>
                </li>
              </ul>
            </template>
          </div>
          <div
            class="hidden shrink-0 border-b border-[var(--line)] px-3 py-2 md:block md:px-5 md:py-4"
          >
            <!-- 桌面端的搜索框与分类栏留在侧栏里（现状不变）；移动端这两块搬到顶部浮层，见下方 md:hidden 的浮层。 -->
            <div class="hidden md:block">
              <div class="hidden items-start justify-between gap-3 md:flex">
                <div class="min-w-0">
                  <p class="text-xs font-semibold text-green-700 dark:text-green-400">
                    校园地图
                  </p>
                  <h1 class="mt-1 text-lg font-bold text-zinc-950 dark:text-zinc-100">
                    校园与周边
                  </h1>
                </div>
                <div class="flex items-center gap-1">
                  <UBadge
                    color="warning"
                    variant="soft"
                    size="sm"
                  >
                    {{ mapDataLabel }}
                  </UBadge>
                  <UTooltip text="收起地点栏">
                    <UButton
                      icon="i-lucide-panel-left-close"
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      class="justify-center hidden size-11 md:inline-flex"
                      aria-label="收起地点栏"
                      @click="() => { sidebarCollapsed = true }"
                    />
                  </UTooltip>
                </div>
              </div>

              <UInput
                :model-value="searchQuery"
                size="md"
                class="desktop-map-search min-h-10 w-full md:mt-3 md:min-h-11"
                :ui="{ base: 'min-h-10 md:min-h-11' }"
                icon="i-lucide-search"
                placeholder="搜索地点或附近商家"
                aria-label="搜索地图地点"
                @update:model-value="onSearchQueryInput"
                @compositionstart="onSearchCompositionStart"
                @compositionend="onSearchCompositionEnd"
              >
                <!-- 清空按钮不能按需挂载：第一个字出现时插槽一变，UInput 会把内部 input 重建，
               手机端焦点和值一起丢，表现就是「打一个字母就被清空」。这里常驻、只切可见性。 -->
                <template #trailing>
                  <UButton
                    icon="i-lucide-x"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    :class="searchQuery ? '' : 'pointer-events-none opacity-0'"
                    :aria-hidden="searchQuery ? undefined : 'true'"
                    :tabindex="searchQuery ? undefined : -1"
                    aria-label="清空搜索"
                    @click="onClearSearch"
                  />
                </template>
              </UInput>

              <div
                class="mt-2 grid grid-cols-4 gap-1 md:mt-3 md:flex md:overflow-x-auto scrollbar-none md:py-1"
                :class="mobileSheetState === 'collapsed' ? 'hidden md:flex' : ''"
                aria-label="地点分类"
              >
                <UButton
                  v-for="category in categories"
                  :key="category.id"
                  :icon="category.icon"
                  :label="category.label"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  class="min-h-9 min-w-0 justify-center map-option rounded-full px-1 text-[11px] md:min-h-11 md:shrink-0 md:basis-[calc((100%-0.75rem)/4)] md:text-xs"
                  :aria-pressed="activeCategory === category.id"
                  @click="setCategory(category.id)"
                />
              </div>
            </div>

            <p
              v-if="mapFallbackMessage"
              class="map-sheet-hint mt-2 text-xs leading-5 text-[var(--map-accent)]"
              role="status"
            >
              {{ mapFallbackMessage }}
            </p>
            <p
              v-if="nativeSearchLoading"
              class="mt-2 text-xs text-zinc-500 dark:text-zinc-400"
              role="status"
            >
              正在搜索地图里的地点…
            </p>
            <ul
              v-else-if="searchQuery.trim() && nativeSearchResults.length"
              class="mt-2 max-h-48 space-y-0.5 overflow-y-auto"
              role="status"
              aria-label="地图搜索找到的附近地点，点击查看"
            >
              <li
                v-for="place in nativeSearchResults"
                :key="place.id"
              >
                <button
                  type="button"
                  class="flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-left text-xs leading-5 text-zinc-600 dark:text-zinc-300 transition-colors hover:bg-green-50 dark:hover:bg-green-950/60 hover:text-green-800 dark:hover:text-green-200"
                  @click="selectPoiFromSheet(place)"
                >
                  <UIcon
                    name="i-lucide-map-pin"
                    class="size-3.5 shrink-0 text-green-700 dark:text-green-400"
                  />
                  <span class="min-w-0 truncate">{{ place.name }}</span>
                </button>
              </li>
            </ul>
          </div>

          <div
            v-if="mapSheetShowsSections"
            class="shell-fade-bottom shell-fade-bottom--map scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-3 pb-3 pt-0 md:hidden"
            aria-label="收藏、最近去过与分类"
          >
            <MapPlaceDetailsPanel
              v-if="selectedPoi && !panelIsDesktop"
              variant="mobile"
              :place="selectedPoi"
              :category-label="categoryLabel(selectedPoi.category)"
              :category-icon="categoryIcon(selectedPoi.category)"
              :status-text="poiStatusText(selectedPoi)"
              :checklist="poiUseChecklist(selectedPoi)"
              :details-target="placeDetailsTarget(selectedPoi)"
              :feedback-target="placeFeedbackTarget(selectedPoi)"
              :return-path="returnPath"
              :route-planning="routePlanning"
              :can-plan-route="canPlanMapWalkingRoute(activeMapProviderId, selectedPoi.point)"
              :is-wechat="isWechat"
              :favorite="isFavorite(selectedPoi.id)"
              @close="clearPoi"
              @toggle-favorite="toggleFavorite(selectedPoi.id)"
              @copy="copyPoiLocation(selectedPoi)"
              @plan-route="startWalkingRoute(selectedPoi.name, selectedPoi.point)"
              @plan-route-manual="openManualStartPicker"
            />
            <section
              id="map-sheet-category"
              class="map-sheet-overview"
              aria-label="实时情境与快捷入口"
            >
              <button
                type="button"
                class="map-sheet-hero"
                :data-tone="sheetContextHero.kind"
                :aria-label="sheetContextHero.ariaLabel"
                @click="openSheetContextHero"
              >
                <span
                  class="map-sheet-hero__icon"
                  aria-hidden="true"
                >
                  <UIcon
                    :name="sheetContextHero.icon"
                    class="size-4"
                  />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="map-sheet-hero__title">{{ sheetContextHero.title }}</span>
                  <span class="map-sheet-hero__sub">{{ sheetContextHero.subtitle }}</span>
                </span>
                <span class="map-sheet-hero__badge">{{ sheetContextHero.badge }}</span>
                <UIcon
                  name="i-lucide-chevron-right"
                  class="size-4 shrink-0 text-[var(--muted-ink)]"
                />
              </button>

              <div
                v-if="sheetQuickShortcuts.length"
                class="map-sheet-quick-rail"
                role="region"
                aria-label="快捷直达地点"
              >
                <button
                  v-for="item in sheetQuickShortcuts"
                  :key="item.place.id"
                  type="button"
                  class="map-sheet-quick-pill"
                  :aria-label="(item.kind === 'favorite' ? '打开收藏地点 ' : '打开最近地点 ') + item.place.name"
                  @click="selectPoiFromSheet(item.place)"
                >
                  <UIcon
                    :name="item.kind === 'favorite' ? 'i-lucide-star' : 'i-lucide-history'"
                    class="size-3.5 shrink-0"
                    :class="item.kind === 'favorite' ? 'text-amber-600 dark:text-amber-400' : 'text-[var(--muted-ink)]'"
                  />
                  <span class="truncate">{{ item.place.name }}</span>
                </button>
              </div>
              <button
                v-else
                type="button"
                class="map-sheet-quick-empty"
                aria-label="浏览全部地点"
                @click="openMapSheetCategory('all')"
              >
                <UIcon
                  name="i-lucide-compass"
                  class="size-3.5 shrink-0 text-[var(--muted-ink)]"
                />
                <span class="min-w-0 flex-1 truncate">点任意地点可收藏或加入最近记录</span>
                <span class="shrink-0 font-medium text-green-700 dark:text-green-400">全部地点</span>
              </button>

              <div class="map-sheet-feature-pair">
                <button
                  type="button"
                  class="map-sheet-transport map-sheet-feature-card map-sheet-feature-card--transit"
                  aria-label="打开校外公交"
                  @click="openTransitSheet"
                >
                  <UIcon
                    name="i-lucide-tram-front"
                    class="size-4 shrink-0"
                  />
                  <span class="min-w-0 flex-1 text-left">
                    <span class="block truncate text-[13px] font-semibold">校外公交</span>
                    <span class="block truncate text-[11px] text-[var(--muted-ink)]">K2 · K6 实时</span>
                  </span>
                </button>
                <button
                  type="button"
                  class="map-sheet-feature-card map-sheet-feature-card--activity"
                  aria-label="打开近期活动"
                  @click="activityHotspots.length ? openActivitySheet() : openMapSheetCategory('hotspot')"
                >
                  <span
                    class="map-sheet-feature-dot"
                    aria-hidden="true"
                  />
                  <span class="min-w-0 flex-1 text-left">
                    <span class="block truncate text-[13px] font-semibold">近期活动</span>
                    <span class="block truncate text-[11px] text-[var(--muted-ink)]">{{ activityHotspots.length ? `${activityHotspots.length} 场在期` : '查看校园热点' }}</span>
                  </span>
                </button>
              </div>

              <div
                class="map-sheet-categories"
                role="group"
                aria-label="地点分类筛选"
              >
                <button
                  v-for="entry in mapSheetCategoryEntries"
                  :key="entry.id"
                  type="button"
                  class="map-sheet-cat-chip"
                  :class="entry.id === 'hotspot' ? 'map-sheet-cat-chip--hotspot' : ''"
                  :aria-label="'筛选分类 ' + entry.label"
                  @click="openMapSheetCategory(entry.id)"
                >
                  <span
                    v-if="entry.id === 'hotspot'"
                    class="size-2 shrink-0 rounded-full bg-rose-500"
                    aria-hidden="true"
                  />
                  <UIcon
                    v-else
                    :name="entry.icon"
                    class="size-3.5 shrink-0"
                  />
                  <span>{{ entry.label }}</span>
                </button>
              </div>
            </section>
            <section
              id="map-sheet-favorites"
              aria-labelledby="map-sheet-favorites-title"
            >
              <div class="flex items-center justify-between">
                <h2
                  id="map-sheet-favorites-title"
                  class="text-[13px] font-medium text-[var(--glass-muted-ink,var(--muted-ink))]"
                >
                  收藏
                </h2>
                <span class="text-[11px] text-[var(--glass-muted-ink,var(--muted-ink))]">{{ favorites.length }} 个</span>
              </div>
              <p
                v-if="favoritePois.length === 0"
                class="mt-2 text-xs leading-5 text-[var(--glass-muted-ink,var(--muted-ink))]"
              >
                还没有收藏 · 在地点详情点 ★ 收藏
              </p>
              <ul
                v-else
                class="mt-2 grid grid-cols-2 gap-1.5"
              >
                <li
                  v-for="poi in favoritePois"
                  :key="poi.id"
                >
                  <button
                    type="button"
                    class="flex min-h-11 w-full items-center gap-2 rounded-md border border-[var(--line)] px-2 text-left active:bg-zinc-50 dark:active:bg-zinc-800"
                    :aria-label="'打开收藏地点 ' + poi.name"
                    @click="selectPoiFromSheet(poi)"
                  >
                    <UIcon
                      :name="categoryIcon(poi.category)"
                      class="size-4 shrink-0 text-[var(--glass-muted-ink,var(--muted-ink))]"
                    />
                    <span class="min-w-0 truncate text-[13px] font-medium text-[var(--ink)]">{{ poi.name }}</span>
                  </button>
                </li>
              </ul>
            </section>

            <section
              id="map-sheet-recent"
              class="mt-4"
              aria-labelledby="map-sheet-recent-title"
            >
              <div class="flex items-center justify-between">
                <h2
                  id="map-sheet-recent-title"
                  class="text-[13px] font-medium text-[var(--glass-muted-ink,var(--muted-ink))]"
                >
                  最近去过
                </h2>
                <button
                  v-if="recentPois.length > 0"
                  type="button"
                  class="rounded-md px-1.5 py-1 text-[11px] text-[var(--glass-muted-ink,var(--muted-ink))] active:bg-zinc-100 dark:active:bg-zinc-800"
                  aria-label="清空最近去过"
                  @click="clearRecent"
                >
                  清空
                </button>
              </div>
              <p
                v-if="recentPois.length === 0"
                class="mt-2 text-xs leading-5 text-[var(--glass-muted-ink,var(--muted-ink))]"
              >
                还没有记录 · 打开任意地点就会出现在这里
              </p>
              <ul
                v-else
                class="mt-2 space-y-1"
              >
                <li
                  v-for="poi in recentPois"
                  :key="poi.id"
                >
                  <button
                    type="button"
                    class="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left active:bg-zinc-50 dark:active:bg-zinc-800"
                    :aria-label="'打开最近地点 ' + poi.name"
                    @click="selectPoiFromSheet(poi)"
                  >
                    <UIcon
                      :name="categoryIcon(poi.category)"
                      class="size-4 shrink-0 text-[var(--glass-muted-ink,var(--muted-ink))]"
                    />
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-[13px] font-medium text-[var(--ink)]">{{ poi.name }}</span>
                      <span class="block truncate text-[11px] text-[var(--glass-muted-ink,var(--muted-ink))]">{{ categoryLabel(poi.category) }}</span>
                    </span>
                  </button>
                </li>
              </ul>
            </section>
          </div>

          <div
            class="hidden items-center justify-between border-b border-[var(--line)] px-3 py-1 text-xs text-zinc-500 dark:text-zinc-400 md:flex md:px-5 md:py-2"
          >
            <span>{{ filteredPois.length }} 个地点</span>
            <button
              class="min-h-9 min-w-11 px-2 font-medium text-green-700 dark:text-green-400 hover:text-green-800 dark:hover:text-green-300 md:min-h-11"
              type="button"
              @click="fitToVisiblePois"
            >
              查看全部
            </button>
          </div>

          <div
            v-show="mapSheetShowsFullList && mapSheetView === 'all' && !mapSheetSearching"
            class="flex shrink-0 items-center justify-between border-b border-[var(--line)] px-3 py-1 md:hidden"
          >
            <button
              type="button"
              class="inline-flex min-h-11 items-center gap-1 rounded-md pr-2 text-[13px] font-medium text-green-700 active:bg-green-50 dark:text-green-400 dark:active:bg-green-950"
              aria-label="返回收藏、最近去过与分类"
              @click="backToMapSections"
            >
              <UIcon
                name="i-lucide-chevron-left"
                class="size-4"
              />
              返回
            </button>
            <span class="text-[13px] text-[var(--glass-muted-ink,var(--muted-ink))]">{{ filteredPois.length }} 个地点</span>
          </div>

          <div
            v-show="mapSheetShowsFullList"
            class="map-place-list min-h-0 flex-1 overflow-y-auto overscroll-y-contain md:block"
            :class="mobileSheetState === 'collapsed' ? 'hidden md:block' : 'block'"
            aria-label="地点列表"
            @wheel.stop
            @touchmove.stop
          >
            <button
              v-for="poi in filteredPois"
              :key="poi.id"
              :ref="poiRowRef(poi.id)"
              type="button"
              class="flex w-full items-center gap-2.5 border-b border-zinc-100 dark:border-zinc-800 px-3 py-2 text-left transition hover:bg-zinc-50 dark:hover:bg-zinc-800/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-green-700 md:gap-3 md:px-5 md:py-3"
              :class="selectedPoiId === poi.id ? 'bg-[var(--map-highlight)]' : ''"
              @click="selectPoiFromSheet(poi)"
            >
              <span
                class="grid size-8 shrink-0 place-items-center rounded-md md:size-9"
                :class="selectedPoiId === poi.id ? 'bg-[var(--map-highlight)] text-[var(--map-accent)]' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'"
              >
                <UIcon
                  :name="categoryIcon(poi.category)"
                  class="size-4"
                />
              </span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">{{ poi.name }}</span>
                <span class="mt-0.5 block text-xs text-[var(--glass-muted-ink,var(--muted-ink))]">{{ categoryLabel(poi.category) }} · {{ poiStatusText(poi) }}</span>
              </span>
              <UIcon
                name="i-lucide-chevron-right"
                class="size-4 shrink-0 text-zinc-400 dark:text-zinc-500"
              />
            </button>

            <div
              v-if="filteredPois.length === 0"
              class="grid min-h-32 place-items-center p-6 text-center"
            >
              <div>
                <UIcon
                  name="i-lucide-map-pin-off"
                  class="mx-auto size-6 text-zinc-400 dark:text-zinc-500"
                />
                <p class="mt-2 text-sm font-medium text-zinc-700 dark:text-zinc-200">
                  没有匹配的地点
                </p>
              </div>
            </div>
          </div>
        </template>
        <div
          v-if="mapSheetView === 'activity'"
          class="flex min-h-0 flex-1 flex-col md:hidden"
          data-sheet-view="activity"
        >
          <div class="flex h-11 shrink-0 items-center justify-between gap-2 px-3">
            <p class="flex min-w-0 flex-1 items-baseline gap-1.5">
              <span class="truncate text-[15px] font-semibold text-zinc-900 dark:text-zinc-100">近期活动</span>
              <span class="shrink-0 text-[12px] tabular-nums text-zinc-500 dark:text-zinc-400">{{ activityHotspots.length }}<template v-if="activityListTruncated"> / {{ activityTotalCount }}</template> 个</span>
            </p>
            <button
              type="button"
              class="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium text-zinc-600 active:bg-zinc-100 dark:text-zinc-300 dark:active:bg-zinc-800"
              aria-label="收起活动面板"
              @click="hideActivitySheet"
            >
              收起
            </button>
          </div>
          <div
            class="flex shrink-0 gap-1.5 overflow-x-auto px-3 pb-2 scrollbar-none"
            role="group"
            aria-label="活动时间筛选"
          >
            <button
              v-for="chip in activityFilterOptions"
              :key="chip.id"
              type="button"
              class="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[12px] font-medium transition-colors"
              :class="activityFilter === chip.id
                ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200'
                : 'border-zinc-200 text-zinc-600 active:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:active:bg-zinc-800'"
              :aria-pressed="activityFilter === chip.id"
              @click="activityFilter = chip.id"
            >
              <span>{{ chip.label }}</span>
              <span class="tabular-nums text-[11px] opacity-70">{{ chip.count }}</span>
            </button>
          </div>
          <div
            class="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-3 pb-2 scrollbar-none"
            aria-label="近期活动列表"
          >
            <div
              v-if="!filteredActivityHotspots.length"
              class="grid min-h-24 place-items-center text-[12px] text-[var(--glass-muted-ink,var(--muted-ink))]"
            >
              这个时间段没有活动
            </div>
            <template
              v-for="group in activityGroups"
              :key="group.label"
            >
              <h3 class="flex items-baseline justify-between px-1 pb-0.5 pt-1.5 text-[12px] font-medium text-[var(--glass-muted-ink,var(--muted-ink))]">
                <span>{{ group.label }}</span>
                <span class="tabular-nums">{{ group.items.length }} 场</span>
              </h3>
              <button
                v-for="hotspot in group.items"
                :key="`${hotspot.placeId}-${hotspot.startsAt}-${hotspot.title}`"
                type="button"
                class="flex h-14 w-full items-center gap-3 rounded-xl px-1 text-left active:bg-zinc-100 dark:active:bg-zinc-800"
                @click="openActivitySheetRow(hotspot)"
              >
                <span class="flex w-11 shrink-0 flex-col items-start">
                  <span
                    class="text-[13px] font-semibold tabular-nums"
                    :class="hotspotDayDiff(hotspot.startsAt) <= 0 ? 'text-[var(--rose-600,#be123c)] dark:text-rose-300' : 'text-[var(--ink)]'"
                  >{{ hotspotTimeLabel(hotspot.startsAt) }}</span>
                  <span class="text-[11px] text-[var(--glass-muted-ink,var(--muted-ink))]">{{ hotspotDayLabel(hotspot.startsAt) }}</span>
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-[13px] font-medium text-[var(--ink)]">{{ hotspot.title }}</span>
                  <span class="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--glass-muted-ink,var(--muted-ink))]">
                    <span
                      class="h-[4.5px] w-[4.5px] shrink-0 rounded-full bg-rose-500"
                      aria-hidden="true"
                    />
                    <span class="min-w-0 truncate">{{ hotspotPlaceName(hotspot.placeId) }}</span>
                    <span
                      v-if="(hotspotTotalByPlaceId.get(hotspot.placeId) ?? 0) > 1"
                      class="shrink-0 tabular-nums"
                    >· {{ hotspotTotalByPlaceId.get(hotspot.placeId) }} 场活动</span>
                  </span>
                </span>
                <UIcon
                  name="i-lucide-chevron-right"
                  class="size-4 shrink-0 text-zinc-400"
                />
              </button>
            </template>
            <p
              v-if="activityListTruncated"
              class="px-1 py-2 text-center text-[11px] text-[var(--glass-muted-ink,var(--muted-ink))]"
            >
              每个地点最多列出 6 场，共 {{ activityTotalCount }} 场在期活动
            </p>
          </div>
          <p
            v-if="mobileSheetState === 'expanded'"
            class="shrink-0 border-t border-[var(--sheet-hairline)] px-3 py-2 text-center text-[11px] text-[var(--glass-muted-ink,var(--muted-ink))]"
          >
            共 {{ activityTotalCount }} 个活动 · 点任意一条在地图上定位
          </p>
        </div>
        <div
          v-if="mapSheetView === 'transit'"
          class="flex min-h-0 flex-1 flex-col md:hidden"
        >
          <LazyMapTransitPanel
            variant="sheet"
            @vue:mounted="mapSheet?.focusView()"
            :open="false"
            :directions="transitDirections"
            :fetched-at="transitFetchedAt"
            :live="transitLive"
            :departures="transitDepartures"
            :live-error="transitLiveError"
            :selected-direction="transitSelectedDirection"
            :location="transitMyLocation"
            :drawer-open="transitDrawerOpen"
            @back="handleSheetBack()"
            @update:drawer-open="handleTransitDrawerChange($event)"
            @focus-stop="focusTransitStop($event)"
            @focus-vehicle="handleTransitVehicleFocusFromPanel($event)"
            @select-direction="changeTransitDirection($event)"
            @change-line="changeTransitLine"
          />
        </div>
        <template v-if="mapSheetView === 'bus'">
          <LazyMapBusRoutePanel
            v-if="mapSheetView === 'bus'"
            variant="sheet"
            :state="mobileSheetState"
            :open="false"
            :routes="busRoutes"
            :buses="busVehicles"
            :fetched-at="busFetchedAt"
            class="md:hidden"
            @sheet-expand="mobileSheetState = 'expanded'"
            @sheet-collapse="mobileSheetState = 'half'"
            @sheet-back="mapSheetView = 'sections'"
          />
          <div
            v-if="transitVehicleFocus?.source === 'campus'"
            class="shrink-0 border-t border-zinc-100 px-4 pb-2 pt-2 dark:border-zinc-800"
          >
            <MapBusMomentsSection
              :bus-name="transitVehicleFocus.plate"
              :route-name="transitVehicleFocus.routeName ?? ''"
            />
          </div>
        </template>
      </aside>
    </MapSheet>

    <section
      class="absolute inset-0 isolate min-h-0 min-w-0 overflow-hidden bg-[var(--page-bg)] md:relative md:inset-auto md:order-2"
      aria-label="校园地图"
      @click="handleMapSurfaceClick"
    >
      <div
        v-show="mapViewMode === 'geographic'"
        class="absolute inset-0"
      >
        <div
          ref="mapElement"
          tabindex="-1"
          class="h-full w-full outline-none"
        />
      </div>
      <!-- 覆盖物宿主恒渲染；dev-only 内容仅在 ?fixture / ?measure 命中时挂载，生产由开关决定是否启用。 -->
      <div
        ref="mapDevOverlayHost"
        class="pointer-events-none absolute inset-0 z-[var(--z-glass-top)]"
        aria-hidden="true"
        data-map-dev-overlay
        :data-overlay-engine="mapDevOverlayEngine"
        :data-overlay-requested="mapOverlayClientReady && mapOverlayRequested ? '1' : '0'"
        :data-overlay-reason="mapOverlayClientReady ? mapOverlayAvailability.reason : 'ssr'"
      >
        <canvas
          :key="mapOverlayMountNonce"
          ref="mapDevOverlayCanvas"
          class="pointer-events-none absolute inset-0 h-full w-full"
          data-map-dev-overlay-canvas
        />
        <template v-if="mapDevQuery && mapDevQuery.active && !mapOverlayRequested">
          <svg
            class="absolute inset-0 h-full w-full"
            fill="none"
          >
            <polyline
              :points="mapDevLine"
              stroke="rgb(220, 38, 38)"
              stroke-width="1.5"
            />
          </svg>
          <span
            v-for="pin in mapDevPins"
            :key="pin.id"
            :class="['absolute left-0 top-0 size-3.5 rounded-full', mapDevFixture !== 'none' ? 'pointer-events-auto' : '']"
            :style="{ transform: `translate3d(${pin.x}px, ${pin.y}px, 0)`, backgroundColor: pin.color ?? '#e2452f', marginLeft: '-7px', marginTop: '-7px' }"
            :data-pin-at="pin.id"
            @click.stop="mapDevFixture !== 'none' ? recordMapDevHit(pin.id, 'dom') : undefined"
          >
            <i
              v-if="mapDevQuery.measure === 'dom'"
              class="absolute left-1/2 top-1/2 block size-px opacity-0"
              :data-pin-id="pin.id"
            />
          </span>
        </template>
        <span
          v-for="mark in mapDevMarks"
          :key="`mark-${mark.id}`"
          class="absolute left-0 top-0 size-2 bg-[#dc2626]"
          :style="{ transform: `translate3d(${mark.x}px, ${mark.y}px, 0)`, marginLeft: '-4px', marginTop: '-4px' }"
          :data-anchor-id="mark.id"
        />
      </div>

      <p
        v-if="mapOverlayFallbackNotice"
        data-overlay-fallback-text
        role="status"
        class="pointer-events-none absolute inset-x-0 bottom-24 z-[var(--z-overlay)] mx-auto w-fit max-w-[calc(100vw-2rem)] rounded-md border border-zinc-200 bg-[var(--page-bg)]/95 px-3 py-1.5 text-center text-xs text-zinc-700 shadow-sm dark:border-zinc-800 dark:text-zinc-200"
      >
        {{ mapOverlayFallbackNotice }}
      </p>

      <!-- 校车 ETA 胶囊：只在折叠态浮在地图上方；位置由投影 seam 给出，半屏/展开不显示。 -->
      <div
        v-if="mobileSheetState === 'collapsed'"
        v-show="!campus3dActive"
        ref="busEtaLayerElement"
        class="pointer-events-none absolute inset-0 z-[var(--z-glass-top)] md:hidden"
        data-bus-eta-layer
      >
        <MapBusEtaPill
          v-for="pill in busEtaPills"
          :key="pill.id"
          :pill-id="pill.id"
          :label="pill.label"
          :eta-minutes="pill.etaMinutes"
          :style="busEtaPositionerActive ? undefined : { transform: pill.transform }"
        />
      </div>

      <!-- T-040：地图层浮钮带，只在面板收起时出现；接入液态透镜并在抽屉抬起/收起时错峰退入场。 -->
      <div
        :data-visible="floatBandVisible ? 'on' : 'off'"
        :inert="!floatBandVisible"
        :aria-hidden="!floatBandVisible ? 'true' : undefined"
        class="map-float-band pointer-events-none absolute inset-x-3 z-[var(--z-glass-top)] flex items-end justify-between md:hidden"
      >
        <button
          v-if="activityHotspots.length && mapSheetView !== 'bus'"
          type="button"
          class="map-float-pill map-float-pill--left mb-[52px] pointer-events-auto inline-flex h-11 items-center gap-1.5 rounded-full border border-white/70 px-3.5 text-[13px] font-medium text-[var(--ink)] shadow-lg dark:border-white/15"
          data-sheet-opener="activity"
          aria-label="查看附近活动"
          @click="openActivitySheet"
        >
          <LiquidSurface />
          <span
            class="size-1.5 rounded-full bg-rose-500"
            aria-hidden="true"
          />
          附近 {{ activityHotspots.length }} 个活动
        </button>
        <button
          type="button"
          class="map-float-pill map-float-pill--right pointer-events-auto ml-auto inline-flex h-11 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold text-[var(--ink)]"
          data-sheet-opener="bus"
          aria-label="打开叮叮车"
          @click="openBusSheet"
        >
          <LiquidSurface />
          <UIcon
            name="i-lucide-bus-front"
            class="size-4 shrink-0"
          />
          {{ nextBusEtaMinutes === null ? '叮叮车' : `叮叮车 ${nextBusEtaMinutes}′` }}
        </button>
      </div>
      <!-- 点位浮窗：常驻渲染由 open 驱动原生 popover 离散进退场，压在 ETA 胶囊与玻璃层之上 -->
      <MapPinPopover
        :open="Boolean(pinCard && pinAnchor)"
        :anchor="displayPinAnchor"
        :arrow="!pinDetached"
        :kind="displayPinKind"
        :tone="displayPinCard?.tone ?? 'place'"
        :icon="displayPinCard?.icon ?? ''"
        :title="displayPinCard?.title ?? ''"
        :subtitle="displayPinCard?.subtitle ?? ''"
        :chips="displayPinCard?.chips ?? []"
        :rows="displayPinCard?.rows ?? []"
        :eta="displayPinCard?.eta ?? null"
        :actions="displayPinCard?.actions ?? []"
        :meta="displayPinCard?.meta ?? ''"
        :meta-action="displayPinCard?.metaAction ?? ''"
        @action="handlePinAction"
        @close="handlePinPopoverClosed"
      />
      <section
        v-if="dockSearching"
        id="map-suggestions"
        role="listbox"
        aria-label="地点建议"
        class="map-suggestions"
      >
        <LiquidSurface />
        <template v-if="searchQuery.trim()">
          <p class="px-3 text-sm font-semibold" role="status">
            {{ suggestions.length ? '匹配地点' : nativeSearchLoading ? '正在搜索…' : '暂无匹配地点' }}
          </p>
          <button
            v-for="(place, index) in suggestions"
            :key="place.id"
            :id="'map-suggestion-' + index"
            role="option"
            tabindex="-1"
            :aria-selected="activeSuggestion === index"
            type="button"
            class="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-sm"
            @click="dockSearching = false; selectPoiFromSheet(place)"
          >
            <UIcon name="i-lucide-map-pin" class="shrink-0" />
            <span class="truncate">{{ place.name }}</span>
          </button>
        </template>
        <template v-else>
          <p class="px-2 text-sm font-semibold">按分类探索</p>
          <div class="mt-2 grid grid-cols-3 gap-2">
            <button
              v-for="(category, index) in categories.slice(1, 7)"
              :key="category.id"
              :id="'map-suggestion-' + index"
              role="option"
              tabindex="-1"
              :aria-selected="activeSuggestion === index"
              type="button"
              class="map-option min-h-11 rounded-full bg-[var(--map-highlight)] text-sm"
              @click="dockSearching = false; setCategory(category.id)"
            >
              {{ category.label }}
            </button>
          </div>
        </template>
      </section>
      <div
        class="map-categories pointer-events-none absolute inset-x-0 top-0 z-[var(--z-overlay)] flex items-center gap-2 px-[10px] pt-2 md:hidden"
        :class="campus3dActive ? 'campus-3d-switch-layer' : ''"
      >
        <div
          v-show="mobileSheetState === 'collapsed' && !campus3dActive"
          class="map-category-scroll pointer-events-auto flex min-w-0 flex-1 gap-1 overflow-x-auto overscroll-x-contain rounded-full p-1"
          aria-label="地点分类"
        >
          <button
            v-for="category in categories"
            :key="category.id"
            type="button"
            class="map-option flex h-[34px] shrink-0 items-center justify-center gap-1 rounded-full text-[13px] font-medium"
            :aria-pressed="activeCategory === category.id"
            @click="setCategory(category.id)"
          >
            <span
              v-if="activeCategory === category.id"
              class="size-1.5 shrink-0 rounded-full bg-current"
              aria-hidden="true"
            />
            {{ category.label }}
          </button>
        </div>

        <div class="shrink-0 ml-auto">
          <button
            v-show="(!displaySettingsOpen && mobileSheetState === 'collapsed') || campus3dActive"
            type="button"
            class="map-option map-campus-entry pointer-events-auto ml-auto flex min-h-9 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold shadow-sm"
            :aria-label="campus3dActive ? '返回 2D 地图' : '切换到 3D 校园'"
            :aria-pressed="campus3dActive"
            @click="setCampus3dActive(!campus3dActive)"
          >
            <UIcon
              :name="campus3dActive ? 'i-lucide-map' : 'i-lucide-globe'"
              class="size-3.5 shrink-0"
            />
            {{ campus3dActive ? '返回 2D' : '3D 校园' }}
          </button>
        </div>
      </div>

      <LazyMapOfficialCampusPlan
        v-if="canShowOfficialPlan && mapViewMode === 'official-plan'"
        :selected-map-number="selectedOfficialPlanNumber(selectedPoi)"
        :selected-reference-label="selectedPoi?.referenceLabel"
        :selected-place-name="selectedPoi?.name"
        @select-number="selectOfficialPlanNumber"
      />

      <MapCampus3dView
        v-if="campus3dMounted"
        v-show="campus3dActive"
        :active="campus3dActive"
        :catalog="campus3dCatalog"
        @select="selectCampus3dItem"
        @clear="clearCampus3dItem"
        @close="setCampus3dActive(false)"
      />

      <!-- 徽章区：移动端左上角竖排不动；桌面端右下角，flex-col-reverse 使「长在下短在上」、底部对齐 -->
      <!-- 移动端不再显示这排徽章：新浮层里的「来源条」已经报了同样三条信息（高德 / 公交 / 减速带），
           两处并存会在 390px 宽度下压住搜索胶囊（实测徽章 top=12 与搜索框 top=61 重叠）。
           桌面端位置与内容保持原样。 -->
      <div
        v-show="!campus3dActive"
        class="pointer-events-none absolute inset-x-3 top-3 z-[var(--z-overlay)] hidden flex-col items-start md:inset-x-auto md:right-4 md:top-auto md:bottom-14 md:flex md:items-end"
      >
        <div class="map-provider-badges flex flex-col items-start gap-1.5 md:flex-col-reverse md:items-end">
          <!-- 桌面端 DOM 顺序按实测宽度从长到短排列：reverse 后视觉上短在上、长在下 -->
          <div
            v-if="mapViewMode === 'geographic' && transitLinesOpen"
            class="app-bar pointer-events-auto flex items-center gap-2.5 rounded-md border border-zinc-200/90 px-2.5 py-1.5 text-xs font-medium text-zinc-700 shadow-sm dark:border-zinc-700 dark:text-zinc-200"
          >
            <span class="flex items-center gap-1">
              <i class="size-2 rounded-full bg-[#1a6cf5]" />
              K2
            </span>
            <span class="flex items-center gap-1">
              <i class="size-2 rounded-full bg-[#e8590c]" />
              K6
            </span>
            <span class="text-zinc-500 dark:text-zinc-400">校外公交</span>
          </div>
          <UBadge
            color="neutral"
            variant="solid"
            class="pointer-events-auto shadow-sm"
          >
            <UIcon
              :name="mapViewMode === 'official-plan'
                ? 'i-lucide-image'
                : activeMapProviderId === 'amap'
                  ? 'i-lucide-map'
                  : 'i-lucide-flask-conical'"
              class="mr-1 size-3.5"
            />
            {{ mapViewMode === 'official-plan'
              ? '学校平面图'
              : activeMapProviderId === 'amap'
                ? '高德地图'
                : '校园范围参考底图' }}
          </UBadge>
          <UBadge
            v-if="mapViewMode === 'geographic' && activeMapProviderId !== 'amap'"
            color="success"
            variant="solid"
            class="pointer-events-auto shadow-sm"
          >
            <UIcon
              name="i-lucide-pentagon"
              class="mr-1 size-3.5"
            />
            校园范围参考
          </UBadge>
          <div
            v-if="mapViewMode === 'geographic' && speedBumpsVisible"
            class="app-bar pointer-events-auto flex items-center gap-1.5 rounded-md border border-zinc-200/90 px-2.5 py-1.5 text-xs font-medium text-zinc-700 shadow-sm dark:border-zinc-700 dark:text-zinc-200"
          >
            <i class="h-2.5 w-4 rounded-sm border border-zinc-500 bg-[repeating-linear-gradient(135deg,#facc15_0_3px,#18181b_3px_6px)]" />
            减速带 27
          </div>
        </div>
      </div>

      <!-- 展开地点栏：侧栏收起后桌面的唯一入口，固定在左上角（不放右下角徽章堆里） -->
      <div class="pointer-events-none absolute left-3 top-3 z-[var(--z-overlay)] hidden md:left-4 md:top-4 md:block">
        <UTooltip
          v-if="sidebarCollapsed"
          text="展开地点栏"
        >
          <UButton
            icon="i-lucide-panel-left-open"
            color="neutral"
            variant="solid"
            class="justify-center pointer-events-auto size-11 shadow-sm"
            aria-label="展开地点栏"
            @click="() => { sidebarCollapsed = false }"
          />
        </UTooltip>
      </div>

      <!-- 视图切换 + 右侧工具栏：保持在顶部一行（工具栏靠右） -->
      <div class="campus-3d-switch-layer pointer-events-none absolute inset-x-3 top-3 z-[var(--z-overlay)] flex items-start justify-end gap-3 md:inset-x-4 md:top-4">
        <div
          v-show="!campus3dActive"
          class="map-mode pointer-events-auto absolute left-1/2 top-0 hidden -translate-x-1/2 rounded-full p-1 md:flex"
          role="group"
          aria-label="地图显示模式"
        >
          <UButton
            icon="i-lucide-map"
            label="地图"
            size="sm"
            variant="ghost"
            class="map-option min-h-10 rounded-full px-3"
            :aria-pressed="!campus3dActive && mapViewMode === 'geographic'"
            @click="setCampus3dActive(false); setMapViewMode('geographic')"
          />
          <UButton
            v-if="canShowOfficialPlan"
            icon="i-lucide-image"
            label="平面图"
            size="sm"
            variant="ghost"
            class="map-option min-h-10 rounded-full px-3"
            :aria-pressed="!campus3dActive && mapViewMode === 'official-plan'"
            @click="setCampus3dActive(false); setMapViewMode('official-plan')"
          />
          <UButton
            icon="i-lucide-globe"
            label="3D 校园"
            size="sm"
            variant="ghost"
            class="map-option min-h-10 rounded-full px-3"
            :aria-pressed="campus3dActive"
            @click="setCampus3dActive(true)"
          />
        </div>
        <div
          v-if="mapViewMode === 'geographic' && !campus3dActive"
          class="map-rail pointer-events-auto hidden flex-col rounded-full p-0.5 md:flex"
        >
          <UTooltip :text="transitLinesOpen ? '隐藏 K2 / K6 校外公交线路' : '显示 K2 / K6 校外公交线路'">
            <UButton
              icon="i-lucide-bus-front"
              color="neutral"
              variant="ghost"
              :loading="transitLoading"
              class="justify-center map-control-btn map-option size-10 rounded-full md:size-11"
              aria-label="显示 K2 / K6 校外公交线路"
              :aria-pressed="transitLinesOpen"
              @click="toggleTransitLines"
            />
          </UTooltip>
          <UTooltip :text="speedBumpsVisible ? '隐藏校园减速带（27 处）' : '显示校园减速带（27 处）'">
            <UButton
              icon="i-lucide-triangle-alert"
              color="neutral"
              variant="ghost"
              class="justify-center map-control-btn map-option size-10 rounded-full md:size-11"
              aria-label="显示校园减速带"
              :aria-pressed="speedBumpsVisible"
              @click="toggleSpeedBumps"
            />
          </UTooltip>
          <UTooltip :text="basemapLabelsVisible ? '底图注记：全部显示（含校内）' : '底图注记：只显示校外'">
            <UButton
              icon="i-lucide-type"
              color="neutral"
              variant="ghost"
              class="justify-center map-control-btn map-option size-10 rounded-full md:size-11"
              aria-label="切换底图注记显示范围"
              :aria-pressed="basemapLabelsVisible"
              @click="toggleBasemapLabels"
            />
          </UTooltip>
          <UTooltip text="地图显示设置">
            <UButton
              icon="i-lucide-layers-3"
              color="neutral"
              variant="ghost"
              class="justify-center map-control-btn map-option size-10 rounded-full md:size-11"
              aria-label="地图显示设置"
              :aria-expanded="displaySettingsOpen"
              @click="toggleDisplaySettings($event)"
            />
          </UTooltip>
          <UTooltip text="显示全部地点">
            <UButton
              icon="i-lucide-scan"
              color="neutral"
              variant="ghost"
              class="justify-center map-control-btn map-option size-10 rounded-full md:size-11"
              aria-label="显示全部地点"
              @click="fitToVisiblePois"
            />
          </UTooltip>
          <UTooltip :text="tracking ? '停止实时定位' : '开启实时定位'">
            <UButton
              :icon="tracking ? 'i-lucide-locate-fixed' : 'i-lucide-locate'"
              color="neutral"
              variant="ghost"
              :loading="locating"
              class="justify-center map-control-btn map-option size-10 rounded-full md:size-11"
              :aria-label="tracking ? '停止实时定位' : '开启实时定位'"
              :aria-pressed="tracking"
              @click="tracking ? toggleTracking() : locateUser()"
            />
          </UTooltip>
          <UTooltip :text="following ? '暂停相机跟随' : '相机跟随我的位置'">
            <UButton
              icon="i-lucide-crosshair"
              color="neutral"
              variant="ghost"
              :disabled="!tracking"
              class="justify-center map-control-btn map-option size-10 rounded-full md:size-11"
              aria-label="相机跟随我的位置"
              :aria-pressed="following"
              @click="toggleFollowing"
            />
          </UTooltip>
        </div>
      </div>

      <Transition
        name="pv-origin"
        @before-enter="applyDisplaySettingsOrigin"
      >
        <MapDisplaySettingsPanel
          v-if="panelIsDesktop && !campus3dActive && mapViewMode === 'geographic' && displaySettingsOpen"
          panel-is-desktop
          :base-style="mapBaseStyle"
          :display-options="mapDisplayOptions"
          :source-summary="resolveMobileSourceSummary()"
          @close="displaySettingsOpen = false"
          @set-base-style="setMapBaseStyle"
          @toggle-option="toggleDisplayOption"
          @set-label-size="setLabelSize"
        />
      </Transition>

      <div
        v-if="!campus3dActive && mapViewMode === 'geographic' && routeSummary"
        class="app-bar absolute left-1/2 z-[var(--z-overlay)] flex -translate-x-1/2 items-center gap-3 rounded-md border border-green-200 dark:border-green-800 px-4 py-3 shadow-lg md:bottom-14"
        :class="selectedPoi
          ? 'bottom-[calc(var(--mobile-nav-height)+var(--mobile-dock-inset)+env(safe-area-inset-bottom)+min(56dvh,30rem)+1rem)]'
          : 'bottom-[calc(var(--mobile-nav-height)+var(--mobile-dock-inset)+env(safe-area-inset-bottom)+5.5rem)]'"
        role="status"
      >
        <UIcon
          name="i-lucide-route"
          class="size-5 shrink-0 text-green-700 dark:text-green-400"
        />
        <button
          type="button"
          class="flex min-w-0 items-center gap-2 whitespace-nowrap text-left"
          :aria-expanded="routeStepsOpen"
          :aria-label="routeSteps.length ? '展开路口级步行指引' : undefined"
          @click="routeStepsOpen = !routeStepsOpen"
        >
          <span class="min-w-0">
            <span class="block max-w-48 truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              步行至 {{ routeDestinationName }}
            </span>
            <span class="mt-0.5 block text-xs text-zinc-600 dark:text-zinc-300">
              <template v-if="tracking && remainingSummary">
                距目的地 {{ routeSummaryText(remainingSummary) }}
                <span class="text-zinc-400 dark:text-zinc-500">（实时）</span>
              </template>
              <template v-else>
                {{ routeSummaryText(routeSummary) }}
              </template>
            </span>
          </span>
          <UIcon
            v-if="routeSteps.length"
            name="i-lucide-chevron-up"
            class="size-4 shrink-0 text-zinc-400 transition-transform dark:text-zinc-500"
            :class="routeStepsOpen ? '' : 'rotate-180'"
          />
        </button>
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="清除步行路线"
          @click="clearWalkingRoute"
        />
      </div>

      <!-- 手动选起点（定位被拒/不可用时的降级） -->
      <UModal
        v-model:open="manualStartOpen"
        title="选择出发地点"
        :ui="{ content: 'w-[calc(100vw-1rem)] sm:max-w-md' }"
      >
        <template #body>
          <ul class="space-y-1">
            <li
              v-for="anchor in startAnchors"
              :key="anchor.id"
            >
              <button
                type="button"
                class="flex min-h-11 w-full items-center gap-2.5 rounded-md border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-left transition hover:border-green-300 dark:hover:border-green-700 hover:bg-green-50 dark:hover:bg-green-950/60"
                @click="planFromAnchor(anchor.name, anchor.point)"
              >
                <UIcon
                  :name="categoryIcon(anchor.category)"
                  class="size-4 shrink-0 text-green-700 dark:text-green-400"
                />
                <span class="min-w-0">
                  <span class="block truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">{{ anchor.name }}</span>
                  <span class="block text-[11px] text-zinc-500 dark:text-zinc-400">设为起点，步行至 {{ manualStartPick?.destinationName }}</span>
                </span>
                <UIcon
                  name="i-lucide-chevron-right"
                  class="ml-auto size-4 shrink-0 text-zinc-400 dark:text-zinc-500"
                />
              </button>
            </li>
          </ul>
        </template>
      </UModal>

      <!-- 路口级步行指引（点路线条展开） -->
      <div
        v-if="!campus3dActive && mapViewMode === 'geographic' && routeSummary && routeStepsOpen && routeSteps.length"
        class="app-bar absolute left-1/2 z-[var(--z-overlay)] w-72 max-w-[calc(100vw-2rem)] -translate-x-1/2 overflow-hidden rounded-md border border-green-200 dark:border-green-800 shadow-lg md:bottom-14"
        :class="selectedPoi
          ? 'bottom-[calc(var(--mobile-nav-height)+var(--mobile-dock-inset)+env(safe-area-inset-bottom)+min(56dvh,30rem)+3.5rem)]'
          : 'bottom-[calc(var(--mobile-nav-height)+var(--mobile-dock-inset)+env(safe-area-inset-bottom)+8rem)]'"
        role="list"
        aria-label="步行指引分段"
      >
        <ol class="max-h-52 overflow-y-auto">
          <li
            v-for="(step, index) in routeSteps"
            :key="index"
            class="flex items-start gap-2 border-b border-zinc-100 dark:border-zinc-800 px-3 py-2 text-xs leading-5 last:border-b-0"
          >
            <UIcon
              name="i-lucide-corner-down-right"
              class="mt-0.5 size-3.5 shrink-0 text-green-700 dark:text-green-400"
            />
            <span class="min-w-0 flex-1 text-zinc-700 dark:text-zinc-200">{{ step.instruction }}</span>
            <span class="shrink-0 text-zinc-400 dark:text-zinc-500">{{ step.distanceMeters >= 1000 ? (step.distanceMeters / 1000).toFixed(1) + ' 公里' : Math.round(step.distanceMeters) + ' 米' }}</span>
          </li>
        </ol>
      </div>

      <div
        v-if="!campus3dActive && mapViewMode === 'geographic' && mapStatus !== 'ready'"
        class="absolute inset-0 z-10 grid place-items-start p-4 pt-32 text-center md:place-items-center md:p-6"
        :class="mapStatus === 'loading' ? 'pointer-events-auto bg-[var(--page-bg)]/95' : 'pointer-events-none'"
        :role="mapStatus === 'loading' ? 'status' : 'alert'"
      >
        <div v-if="mapStatus === 'loading'">
          <UIcon
            name="i-lucide-loader-circle"
            class="mx-auto size-7 animate-spin text-green-700 dark:text-green-400"
          />
          <p class="mt-3 text-sm font-semibold text-zinc-800 dark:text-zinc-100">
            正在载入地图
          </p>
        </div>
        <div
          v-else
          class="app-bar pointer-events-auto max-w-sm rounded-lg border border-zinc-200 dark:border-zinc-800 p-5 shadow-lg"
        >
          <UIcon
            name="i-lucide-map-pin-off"
            class="mx-auto size-8 text-zinc-500 dark:text-zinc-400"
          />
          <p class="mt-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            地图画面暂时没有显示出来
          </p>
          <p class="mt-1 text-xs leading-5 text-zinc-500 dark:text-zinc-400">
            {{ mapErrorMessage }}
          </p>
          <div class="mt-4 flex flex-wrap justify-center gap-2">
            <UButton
              icon="i-lucide-refresh-cw"
              label="重新试一次"
              color="neutral"
              variant="outline"
              size="sm"
              class="min-h-11"
              @click="mountMap"
            />
            <UButton
              v-if="canShowOfficialPlan"
              icon="i-lucide-map"
              label="查看学校平面图"
              color="neutral"
              variant="ghost"
              size="sm"
              class="min-h-11"
              @click="setMapViewMode('official-plan')"
            />
          </div>
        </div>
      </div>

      <div
        v-else-if="!campus3dActive && mapViewMode === 'geographic' && filteredMapPois.length === 0"
        class="pointer-events-none absolute inset-x-4 top-32 z-10 flex justify-center md:top-20"
        role="status"
      >
        <div class="app-bar max-w-sm border border-zinc-200 dark:border-zinc-800 px-4 py-3 text-center shadow-sm">
          <UIcon
            name="i-lucide-map-pin-off"
            class="mx-auto size-5 text-zinc-500 dark:text-zinc-400"
          />
          <p class="mt-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {{ mapSheetSearching ? '没有匹配的地点' : '当前地图还没有可直接显示的地点' }}
          </p>
          <UButton
            v-if="canShowOfficialPlan"
            :to="safeExternalHref(officialSources.campusMap.url) || undefined"
            target="_blank"
            rel="noopener noreferrer"
            icon="i-lucide-external-link"
            label="查看学校平面图"
            color="neutral"
            variant="outline"
            size="sm"
            class="pointer-events-auto mt-3"
          />
        </div>
      </div>

      <section
        v-if="selectedArea && !campus3dActive"
        class="absolute left-3 z-[var(--z-sheet)] w-[min(22rem,calc(100%-1.5rem))] rounded-lg border border-zinc-200 dark:border-zinc-800 bg-[var(--surface)] p-4 shadow-xl md:bottom-12 md:left-4"
        :class="mobileSheetState === 'collapsed' || selectedPoi
          ? 'bottom-[calc(var(--mobile-nav-height)+var(--mobile-dock-inset)+env(safe-area-inset-bottom)+0.75rem)] md:bottom-12'
          : 'bottom-[calc(44%+1rem)] md:bottom-12'"
        aria-live="polite"
      >
        <div class="flex items-start justify-between gap-3">
          <div>
            <div class="flex items-center gap-2 text-xs font-medium text-green-700 dark:text-green-400">
              <UIcon
                name="i-lucide-pentagon"
                class="size-4"
              />
              地图范围
            </div>
            <h2 class="mt-1 text-base font-bold text-zinc-950 dark:text-zinc-100">
              {{ selectedArea.name }}
            </h2>
          </div>
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            size="xs"
            aria-label="关闭区域详情"
            @click="closeAreaDetails"
          />
        </div>
        <dl class="mt-3 grid grid-cols-2 gap-3 border-t border-zinc-100 dark:border-zinc-800 pt-3 text-xs">
          <div>
            <dt class="text-zinc-400 dark:text-zinc-500">
              面积
            </dt>
            <dd class="mt-1 font-medium text-zinc-800 dark:text-zinc-100">
              {{ formatAreaSquareMeters(selectedArea.areaSquareMeters) }}
            </dd>
          </div>
          <div>
            <dt class="text-zinc-400 dark:text-zinc-500">
              周长
            </dt>
            <dd class="mt-1 font-medium text-zinc-800 dark:text-zinc-100">
              {{ formatPerimeter(selectedArea.perimeterMeters) }}
            </dd>
          </div>
        </dl>
      </section>

      <MapPlaceDetailsPanel
        v-if="selectedPoi && panelIsDesktop && !campus3dActive"
        variant="desktop"
        :place="selectedPoi"
        :category-label="categoryLabel(selectedPoi.category)"
        :category-icon="categoryIcon(selectedPoi.category)"
        :status-text="poiStatusText(selectedPoi)"
        :checklist="poiUseChecklist(selectedPoi)"
        :details-target="placeDetailsTarget(selectedPoi)"
        :feedback-target="placeFeedbackTarget(selectedPoi)"
        :return-path="returnPath"
        :route-planning="routePlanning"
        :can-plan-route="canPlanMapWalkingRoute(activeMapProviderId, selectedPoi.point)"
        :is-wechat="isWechat"
        :favorite="isFavorite(selectedPoi.id)"
        @close="clearPoi"
        @toggle-favorite="toggleFavorite(selectedPoi.id)"
        @copy="copyPoiLocation(selectedPoi)"
        @plan-route="startWalkingRoute(selectedPoi.name, selectedPoi.point)"
        @plan-route-manual="openManualStartPicker"
      />
    </section>

    <!-- 掌上公交式校车面板：线路总览 + 车辆进度 + 预计距离 -->
    <div v-show="!campus3dActive">
      <LazyMapBusRoutePanel
        v-model:open="busPanelOpen"
        :routes="busRoutes"
        :buses="busVehicles"
        :fetched-at="busFetchedAt"
        :left-offset="sidebarCollapsed ? '1rem' : '19rem'"
        :user-location="userLocation"
        @select-route="busSelectedRouteId = $event"
      />
    </div>

    <!-- 校外公交面板：K2/K6 方向可展开看站序 -->

    <div v-show="!campus3dActive">
      <LazyMapTransitPanel
        v-if="transitLinesOpen && panelIsDesktop"
        v-model:open="transitPanelOpen"
        :directions="transitDirections"
        :fetched-at="transitFetchedAt"
        :live="transitLive"
        :departures="transitDepartures"
        :live-error="transitLiveError"
        :selected-direction="transitSelectedDirection"
        :location="transitMyLocation"
        :left-offset="sidebarCollapsed ? '1rem' : '19rem'"
        @focus-stop="focusTransitStop"
        @focus-vehicle="focusTransitVehicleFromPanel"
        @select-direction="changeTransitDirection"
        @change-line="changeTransitLine"
      />
    </div>
  </div>
</template>

<style>
.map-workspace {
  height: 100%;
  min-height: 0;
  overscroll-behavior: none;
  contain: layout paint;
}

.map-workspace .maplibregl-map {
  position: absolute;
  inset: 0;
}

.map-workspace .maplibregl-ctrl-bottom-left,
.map-workspace .maplibregl-ctrl-bottom-right {
  bottom: 0.5rem;
}

/*
 * 缩放/指南针控件（.map-zoom-dock，挂 top-right）。
 * 桌面端下移到右侧工具栏正下方：工具栏 top-4(16px) 起、7×44px + 6×1px ≈ 310px，
 * 21rem(336px) = 16 + 310 + 10px 间隙；margin-right 1rem 让右边缘与工具栏对齐。
 */
.map-workspace .maplibregl-ctrl-top-right .map-zoom-dock {
  margin-top: 21rem;
  margin-right: 1rem;
  overflow: hidden;
  border-radius: 24px;
  background: var(--map-glass);
  backdrop-filter: blur(15px) saturate(1.35);
  box-shadow: var(--map-shine);
}

.map-workspace .maplibregl-ctrl-top-right .map-zoom-dock button {
  width: 44px;
  height: 44px;
  background-color: transparent;
  border-color: var(--sheet-hairline);
}

html.dark .map-zoom-dock .maplibregl-ctrl-icon {
  filter: invert(1);
}

@media (max-width: 767px) {
  /*
   * 移动端缩放组留在单行分类栏下方。
   */
  .map-workspace .maplibregl-ctrl-top-right .map-zoom-dock {
    margin-top: 3.75rem;
    margin-right: 12px;
  }
}

/*
 * 宽 ≥768 但视口矮：桌面规则把 dock 顶边推到 409、底边 541，
 * 视口高 < 541 时会被地图 overflow 裁掉，844×390 下 visibleRatio 实测为 0。
 * 退回「贴右上、靠工具栏左侧」：桌面工具栏 right-4(16px) + 宽 46px → 左边缘 W−62，
 * 留 8px 间隙 → dock 右边缘 W−70 → margin-right 4.375rem。
 * 34.375rem(550px) 的由来：桌面 dock 底边 541 + 9px 余量，且不会误伤 1366×768 这类桌面。
 * 与下面的窄屏兜底块媒体条件互斥（min-width 768 vs max-width 767），互不覆盖。
 */
@media (min-width: 768px) and (max-height: 34.375rem) {
  .map-workspace .maplibregl-ctrl-top-right .map-zoom-dock {
    margin-top: 0.75rem;
    margin-right: 4.375rem;
  }
}

/* 窄屏横屏矮视口：已无右侧工具栏，缩放控件继续贴合分类 chips 下方并右对齐。 */
@media (max-width: 767px) and (max-height: 34.9375rem) {
  .map-workspace .maplibregl-ctrl-top-right .map-zoom-dock {
    margin-top: 3.75rem;
    margin-right: 0.75rem;
  }
}

/* 地图版权与比例尺竖排，共用左下角安全区。 */
.map-workspace .maplibregl-ctrl-scale {
  background: color-mix(in srgb, var(--surface) 84%, transparent);
  color: var(--ink);
  border-color: color-mix(in srgb, var(--ink) 45%, transparent);
}

.map-workspace .maplibregl-ctrl-attrib {
  margin: 0;
  background: color-mix(in srgb, var(--surface) 82%, transparent);
  color: var(--ink);
}

.map-workspace .maplibregl-ctrl-attrib a {
  color: var(--ink);
}

html.dark .map-workspace .maplibregl-ctrl-scale {
  background: color-mix(in srgb, var(--surface) 86%, transparent);
  color: var(--ink);
  border-color: color-mix(in srgb, var(--ink) 38%, transparent);
}

html.dark .map-workspace .maplibregl-ctrl-attrib {
  background: color-mix(in srgb, var(--surface) 86%, transparent);
  color: var(--ink);
}

html.dark .map-workspace .maplibregl-ctrl-attrib-button {
  filter: invert(1);
}

html.dark .map-workspace .maplibregl-ctrl-attrib a {
  color: var(--ink);
}

.map-workspace .maplibregl-ctrl-bottom-left {
  display: flex;
  flex-direction: column-reverse;
  align-items: flex-start;
  gap: 4px;
}

@media (min-width: 768px) {
  .map-workspace .map-sidebar {
    border-radius: 0 24px 24px 0;
    box-shadow: var(--map-shine);
    z-index: 1;
  }

  .map-workspace :is(.map-mode, .map-rail, .map-provider-badges > *) {
    background: var(--map-glass);
    backdrop-filter: blur(16px);
    box-shadow: var(--map-shine);
    color: var(--ink);
  }

  .map-workspace .map-provider-badges > * {
    border: 0;
    border-radius: 999px;
  }

  .map-workspace button.map-option:focus-visible {
    outline: 2px solid var(--map-accent);
    outline-offset: -2px;
  }
}

.map-workspace .maplibregl-canvas:focus-visible {
  outline: 2px solid var(--color-green-600);
  outline-offset: -2px;
}

.map-workspace .map-place-list {
  overscroll-behavior-y: contain;
  -webkit-overflow-scrolling: touch;
  scrollbar-gutter: stable;
  touch-action: pan-y;
}

.map-workspace :deep(.map-float-btn),
.map-workspace :deep(button.map-float-btn) {
  background: var(--surface) !important;
  background-color: var(--surface) !important;
  color: var(--ink) !important;
  border: 1px solid var(--line) !important;
  box-shadow: 0 2px 12px rgb(0 0 0 / 18%) !important;
  --ui-bg: var(--surface);
  --ui-text: var(--ink);
  --ui-border: var(--line);
}

.map-workspace :deep(.map-float-btn:hover),
.map-workspace :deep(button.map-float-btn:hover) {
  background: var(--surface-sunken) !important;
  background-color: var(--surface-sunken) !important;
}

.map-workspace :deep(.map-float-btn:disabled),
.map-workspace :deep(button.map-float-btn:disabled) {
  background: var(--surface) !important;
  opacity: 0.75;
}

.map-workspace :deep(.map-float-btn .iconify),
.map-workspace :deep(.map-float-btn svg),
.map-workspace :deep(.map-float-btn [class*="i-lucide"]) {
  color: var(--ink) !important;
  opacity: 1 !important;
}

/* At 320px the provider badge and centered view switch share the same row. */
@media (max-width: 359px) {
  .map-workspace .map-provider-badges {
    padding-top: 3.25rem;
  }
}

@media (max-width: 767px) {
  .map-workspace {
    --map-credit-bottom: calc(var(--mobile-nav-height) + var(--mobile-dock-inset) + env(safe-area-inset-bottom) + 8px);
  }

  /* 地图延伸到悬浮顶栏下方，抽屉的测量范围仍从顶栏下沿开始。 */
  main.map-page:has(.map-workspace[data-campus-3d='off']) {
    margin-top: calc(-1 * var(--header-height));
    padding-top: var(--header-height);
    height: 100dvh;
  }

  .map-workspace[data-campus-3d='off'] {
    contain: layout;
    overflow: visible;
  }

  .map-workspace[data-campus-3d='off'] > section {
    top: calc(-1 * var(--header-height));
  }

  .map-categories,
  .map-workspace .maplibregl-ctrl-top-right {
    top: var(--header-height);
  }

  .map-workspace:not([data-sheet-state='collapsed']) .map-zoom-dock,
  .map-workspace[data-settings-open=true] :is(.map-zoom-dock, .map-categories),
  .map-workspace[data-searching=true] :is(.map-zoom-dock, .map-categories) {
    display: none;
  }

  .map-native-sheet aside {
    display: flex;
  }

  .map-suggestions [aria-selected=true] {
    outline: 2px solid var(--map-accent);
    background: var(--map-highlight);
  }

  .map-suggestions {
    position: absolute;
    z-index: var(--z-overlay);
    inset: calc(var(--map-visible-top, 0px) + var(--header-height) + 72px) 10px auto;
    max-width: 26rem;
    max-height: calc(var(--map-visible-height, 100dvh) - var(--header-height) - 9rem);
    margin: auto;
    padding: 14px;
    overflow-y: auto;
    scrollbar-width: none;
    border-radius: 22px;
    color: var(--ink);
    background: var(--map-glass);
    box-shadow: var(--map-shine);
  }

  .map-workspace .maplibregl-ctrl-bottom-left {
    left: 10px;
    display: grid;
    justify-items: start;
    gap: 3px;
  }

  .map-workspace .maplibregl-ctrl-bottom-left .maplibregl-ctrl {
    margin: 0;
    padding: 0 6px;
    line-height: 17px;
    font-size: 10px;
    background: var(--map-glass);
    backdrop-filter: blur(10px);
    border-radius: 8px;
  }

  .map-workspace .maplibregl-ctrl-scale {
    border-width: 0 1px 2px;
    text-align: center;
  }

  .map-workspace .maplibregl-ctrl-bottom-left .maplibregl-ctrl-attrib {
    box-sizing: border-box;
    min-height: 20px;
    padding-block: 0;
  }

  .map-workspace .maplibregl-ctrl-attrib-button {
    width: 20px;
    height: 20px;
    background-size: 20px;
  }

  .map-workspace .maplibregl-ctrl-bottom-left > .maplibregl-ctrl-attrib.maplibregl-compact-show {
    padding: 0 8px 0 22px;
  }

  .map-workspace .maplibregl-ctrl-attrib-inner {
    line-height: 20px;
  }

  .map-category-scroll,
  .map-campus-entry {
    background: color-mix(in srgb, var(--surface) 86%, transparent);
    backdrop-filter: blur(14px);
    box-shadow: 0 3px 12px rgb(0 0 0 / 10%);
  }

  .map-category-scroll {
    scroll-snap-type: x mandatory;
    scroll-padding-inline: 4px;
    scrollbar-width: none;
  }

  .map-category-scroll > button {
    flex: 0 0 calc((100% - 12px) / 4);
    scroll-snap-align: start;
  }

  .map-float-band {
    bottom: var(--map-credit-bottom);
  }

  .map-float-pill {
    position: relative;
    isolation: isolate;
  }

  .map-native-sheet[data-dragging] [data-bus-stops-fade] {
    mask-image: none !important;
    -webkit-mask-image: none !important;
  }

  .map-workspace input[aria-label='搜索地图地点']::placeholder {
    color: color-mix(in srgb, var(--muted-ink) 82%, transparent);
  }

  /* 折叠态双浮钮：液态透镜直通（零双绘）+ 抽屉抬起/收起错峰退入场。 */
  .map-workspace .map-float-pill {
    transition:
      transform var(--dur-spring-snappy, 320ms) var(--ease-spring-snappy, var(--ease-sheet)),
      opacity 180ms var(--ease-soft-fade);
  }

  .map-workspace .map-float-pill--right {
    transition-delay: 35ms;
  }

  .map-workspace .map-float-band[data-visible='off'] .map-float-pill {
    opacity: 0;
    pointer-events: none;
    transform: translate3d(0, 12px, 0) scale(0.92);
  }

  .map-workspace .map-float-band[data-visible='off'] .map-float-pill--left {
    transition-delay: 25ms;
  }

  .map-workspace .map-float-band[data-visible='off'] .map-float-pill--right {
    transition-delay: 0ms;
  }

  /* 移动端半屏首屏新排布：情境主条 + 横向直达轨道 + 非对称双功能卡 + 原生横滑分类芯片带。 */
  .map-workspace .map-sheet-overview {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding-bottom: 0.75rem;
  }

  .map-workspace .map-sheet-hero {
    display: flex;
    width: 100%;
    min-height: 56px;
    align-items: center;
    gap: 0.625rem;
    border-radius: 18px;
    border: 1px solid var(--sheet-hairline);
    background: color-mix(in srgb, var(--surface) 72%, transparent);
    padding: 0.5rem 0.75rem;
    text-align: left;
  }

  .map-workspace .map-sheet-hero[data-tone='bus'] {
    border-color: var(--bus-accent-line);
    background: color-mix(in srgb, var(--bus-accent) 10%, color-mix(in srgb, var(--surface) 72%, transparent));
  }

  .map-workspace .map-sheet-hero__icon {
    display: grid;
    width: 34px;
    height: 34px;
    flex: none;
    place-items: center;
    border-radius: 12px;
    background: color-mix(in srgb, var(--surface) 84%, transparent);
    color: var(--ink);
  }

  .map-workspace .map-sheet-hero[data-tone='bus'] .map-sheet-hero__icon {
    color: var(--bus-accent);
  }

  .map-workspace .map-sheet-hero[data-tone='activity'] .map-sheet-hero__icon {
    color: #e11d48;
  }

  .map-workspace .map-sheet-hero[data-tone='transit'] .map-sheet-hero__icon {
    color: #1a6cf5;
  }

  .map-workspace .map-sheet-hero__title {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13.5px;
    font-weight: 600;
    line-height: 1.25;
    color: var(--ink);
  }

  .map-workspace .map-sheet-hero__sub {
    display: block;
    margin-top: 2px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11.5px;
    line-height: 1.25;
    color: var(--muted-ink);
  }

  .map-workspace .map-sheet-hero__badge {
    flex: none;
    border-radius: 999px;
    background: color-mix(in srgb, var(--ink) 8%, transparent);
    padding: 0.1875rem 0.5rem;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--ink);
  }

  .map-workspace .map-sheet-hero[data-tone='bus'] .map-sheet-hero__badge {
    background: var(--bus-accent);
    color: var(--bus-accent-ink);
  }

  .map-workspace .map-sheet-quick-rail {
    display: flex;
    gap: 0.375rem;
    overflow-x: auto;
    scroll-snap-type: x proximity;
    scrollbar-width: none;
    -ms-overflow-style: none;
  }

  .map-workspace .map-sheet-quick-rail::-webkit-scrollbar,
  .map-workspace .map-sheet-categories::-webkit-scrollbar {
    display: none;
    width: 0;
    height: 0;
  }

  .map-workspace .map-sheet-quick-pill {
    display: inline-flex;
    height: 36px;
    max-width: 11rem;
    flex: none;
    scroll-snap-align: start;
    align-items: center;
    gap: 0.375rem;
    border-radius: 999px;
    border: 1px solid var(--sheet-hairline);
    background: color-mix(in srgb, var(--surface) 72%, transparent);
    padding: 0 0.75rem;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--ink);
  }

  .map-workspace .map-sheet-quick-empty {
    display: flex;
    width: 100%;
    height: 36px;
    align-items: center;
    gap: 0.5rem;
    border-radius: 12px;
    border: 1px solid var(--sheet-hairline);
    background: color-mix(in srgb, var(--surface) 72%, transparent);
    padding: 0 0.75rem;
    text-align: left;
    font-size: 12px;
    color: var(--muted-ink);
  }

  .map-workspace .map-sheet-feature-pair {
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
    gap: 0.5rem;
  }

  .map-workspace .map-sheet-feature-card {
    display: flex;
    min-height: 52px;
    align-items: center;
    gap: 0.5rem;
    border-radius: 16px;
    border: 1px solid var(--sheet-hairline);
    background: color-mix(in srgb, var(--surface) 72%, transparent);
    padding: 0.5rem 0.75rem;
    color: var(--ink);
  }

  .map-workspace .map-sheet-feature-card--transit {
    border-color: color-mix(in srgb, #1d4ed8 35%, transparent);
    background: color-mix(in srgb, #1d4ed8 8%, color-mix(in srgb, var(--surface) 74%, transparent));
    color: #1d4ed8;
  }

  html.dark .map-workspace .map-sheet-feature-card--transit {
    border-color: color-mix(in srgb, #93c5fd 35%, transparent);
    background: color-mix(in srgb, #60a5fa 12%, color-mix(in srgb, var(--surface) 74%, transparent));
    color: #93c5fd;
  }

  .map-workspace .map-sheet-feature-dot {
    width: 8px;
    height: 8px;
    flex: none;
    border-radius: 999px;
    background: #e11d48;
  }

  .map-workspace .map-sheet-categories {
    display: flex;
    gap: 0.375rem;
    overflow-x: auto;
    scroll-snap-type: x proximity;
    padding-bottom: 0.25rem;
    scrollbar-width: none;
    -ms-overflow-style: none;
  }

  .map-workspace .map-sheet-cat-chip {
    display: inline-flex;
    height: 36px;
    flex: 0 0 calc((100% - 1.125rem) / 4);
    justify-content: center;
    white-space: nowrap;
    scroll-snap-align: start;
    align-items: center;
    gap: 0.25rem;
    border-radius: 999px;
    border: 1px solid var(--sheet-hairline);
    background: color-mix(in srgb, var(--surface) 72%, transparent);
    padding: 0;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--ink);
  }

  @media (width < 360px) {
    .map-workspace .map-sheet-cat-chip {
      flex-basis: calc((100% - 0.75rem) / 3);
    }
  }

  .map-workspace .map-sheet-cat-chip--hotspot {
    border-color: color-mix(in srgb, #e11d48 34%, transparent);
    background: color-mix(in srgb, #e11d48 10%, color-mix(in srgb, var(--surface) 72%, transparent));
    color: #be123c;
  }

  html.dark .map-workspace .map-sheet-cat-chip--hotspot {
    color: #fda4af;
  }

  /* 原生 search 的取消钮与自绘「清空搜索」会并成两个 ×；appearance:none 挡不住伪元素，只能显式隐藏。 */
  /* dock 的输入框在 layout 里（不在 .map-workspace 内），同样会多出一个原生叉，一起收进这条规则。 */
  .shell-dock-search input[type='search']::-webkit-search-cancel-button,
  .shell-dock-search input[type='search']::-webkit-search-decoration,
  .map-workspace input[type='search']::-webkit-search-cancel-button,
  .map-workspace input[type='search']::-webkit-search-decoration {
    display: none;
  }

  /* 地图供应商会注入行内定位，版权与比例尺共用一条安全基线。 */
  .map-workspace .amap-logo,
  .map-workspace .amap-copyright,
  .map-workspace .maplibregl-ctrl-bottom-left,
  .map-workspace .maplibregl-ctrl-bottom-right {
    bottom: var(--map-credit-bottom) !important;
  }

  .map-workspace[data-searching='true'] {
    --map-credit-bottom: calc(env(safe-area-inset-bottom, 0px) + 8px);
  }

  .map-workspace:not([data-sheet-state='collapsed']),
  .map-workspace[data-settings-open=true] {
    --map-credit-bottom: calc(var(--map-sheet-height, 0px) + 8px);
  }

  .map-workspace .map-sheet-hint {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .map-workspace .map-float-pill {
    transition: none;
  }
}

.map-workspace .campus-3d-switch-layer {
  z-index: calc(var(--z-overlay) + 2);
}

@media (max-width: 767px), (pointer: coarse) and (max-height: 560px) {
  header:has(+ main.map-page .map-workspace[data-campus-3d='on']),
  body:has(.map-workspace[data-campus-3d='on']) .shell-dock-root,
  .map-workspace[data-campus-3d='on'] .campus-3d-switch-layer {
    display: none;
  }

  main.map-page:has(.map-workspace[data-campus-3d='on']) {
    height: 100dvh;
  }

  .map-workspace[data-campus-3d='on'] {
    grid-template-columns: 1fr;
  }

  .map-workspace[data-campus-3d='on'] .campus-3d-layer {
    inset: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  }
}
</style>
