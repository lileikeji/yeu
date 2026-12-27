import type { GeoPoint, MapArea, MapBus, MapBusRoute, MapMountOptions, MapPoi, MapSpeedBump, MapTransitVehicle } from './types'

export function resolveMapFitPadding(width: number, height: number, inset: number) {
  const desktop = width >= 768
  const top = desktop ? 168 : 72
  const scale = Number.isFinite(height) ? Math.min(1, Math.max(0, height - 1) / (top + 72)) : 1
  return {
    top: Math.floor(top * scale),
    right: desktop ? 88 : 56,
    bottom: Math.floor(72 * scale),
    left: desktop && Number.isFinite(inset) && inset > 0 ? inset : 56
  }
}

export function mapFitPadding(element: HTMLElement | null) {
  const width = element?.clientWidth ?? 0
  const left = element && width >= 768 ? parseFloat(getComputedStyle(element).getPropertyValue('--map-fit-left')) : 56
  return resolveMapFitPadding(width, element?.clientHeight ?? NaN, left)
}

export type PointPickedHandler = (point: GeoPoint) => void
export type PoiSelectHandler = (poi: MapPoi | null) => void
export type AreaSelectHandler = (area: MapArea | null) => void
export type BusSelectHandler = (busId: string) => void
export type MapErrorHandler = (error: Error) => void

/** 地图要素（非 POI）被点：聚合簇 / 校车 / 校车站点 / 校外公交终点站 / 校外公交车辆。 */
export type MapFeatureKind = 'cluster' | 'bus' | 'bus-stop' | 'bus-terminal' | 'transit-terminal' | 'transit-vehicle'

export interface MapFeatureSelection {
  kind: MapFeatureKind
  id: string
  /** 要素自带显示名（站点 / 终点站），POI 之外的卡片标题用它。 */
  name?: string
  point: GeoPoint
  /** 聚合簇内的点位数量（kind === cluster 时有效）。 */
  count?: number
}

export type FeatureSelectHandler = (selection: MapFeatureSelection | null) => void
export type ViewportChangeHandler = () => void

/** 当前视野，旋转角度以顺时针为正。 */
export interface MapCamera {
  zoom: number
  bearing: number
  pitch: number
}

/** 直接设置视野，可单独缩放或回正。 */
export interface MapCameraTarget {
  center?: GeoPoint
  zoom?: number
  bearing?: number
  pitch?: number
}

export type MapProviderId = 'maplibre-dev' | 'amap' | 'offline'
export type MapBaseStyle = 'standard' | 'satellite'
export type MapLabelSize = 'extra-small' | 'small' | 'medium' | 'large'

export interface MapDisplayOptions {
  showPois: boolean
  showAreas: boolean
  showLabels: boolean
  autoCluster: boolean
  labelSize: MapLabelSize
}

/** 路口级步行指引的一条（高德 Walking step 摘要）。 */
export interface MapRouteStep {
  instruction: string
  distanceMeters: number
}

export interface RouteSummary {
  distanceMeters: number
  durationSeconds: number
  /** 转弯/沿路指引（可能为空：插件未返回或旧数据）。 */
  steps?: MapRouteStep[]
}

/** 用户实时位置（浏览器 geolocation 返回 WGS84）。 */
export interface MapUserLocation {
  point: GeoPoint
  /** 定位精度半径（米），用于绘制精度圈。 */
  accuracyMeters?: number
}

export type MapProviderMountOptions = MapMountOptions & { showNavigationControl?: boolean }

export interface MapProvider {
  readonly id: MapProviderId
  mount(element: HTMLElement, options?: MapProviderMountOptions): Promise<void>
  setPois(pois: MapPoi[]): void
  setAreas(areas: MapArea[]): void
  setDisplayOptions(options: MapDisplayOptions): void
  setBaseStyle(style: MapBaseStyle): boolean
  resize(): void
  fitToPois(): void
  enablePointPicker(handler: PointPickedHandler): void
  disablePointPicker(): void
  setSelectedPoi(id: string | null): void
  setSelectedArea(id: string | null): void
  flyToPoi(id: string): boolean
  flyToPoint(point: GeoPoint, zoom?: number): boolean
  /** 显示/更新「我的位置」蓝点与精度圈；传 null 清除。 */
  setUserLocation(location: MapUserLocation | null): void
  /** 显示/更新校车实时位置标点（动态图层，按 id 增量更新）；传空数组清除。 */
  setBuses(buses: MapBus[]): void
  /** 显示/更新校车线路（站点折线 + 起终点标注）；传空数组清除。 */
  setBusRoutes(routes: MapBusRoute[]): void
  /**
   * 显示/更新校外公交线路（K2/K6 这类静态线路，独立图层）。
   * 与校车的 5 s 轮询分开维护，互不覆盖；传空数组清除。
   * 未实现的 provider 由调用方跳过。
   */
  setTransitRoutes?(routes: MapBusRoute[]): void

  /** 校外公交在途车辆（可选能力；不实现就不显示车辆层）。 */
  setTransitVehicles?(vehicles: MapTransitVehicle[]): void
  /** 显示/隐藏底图自带的 POI 注记（高德底图 'point' 要素），关掉后只剩我们自己的标点。 */
  setBasemapLabels?(visible: boolean): void
  /** 校园减速带图标层（校车 ETA 的限速依据）。 */
  setSpeedBumps?(bumps: MapSpeedBump[]): void
  planWalkingRoute(origin: GeoPoint, destination: GeoPoint): Promise<RouteSummary>
  searchVisiblePois(query: string): Promise<MapPoi[]>
  /** 当前地图 zoom（跟车等连续镜头用它做「只放大不缩小」的保底）；provider 可不实现。 */
  getZoom?(): number
  /**
   * 业务经纬度（与 setBuses 同口径）→ 地图容器像素坐标，左上角为原点。
   * 供 DOM 覆盖层（例如贴在车上的 ETA 胶囊）贴着地图标注摆放；
   * 地图未就绪、点不可渲染时返回 null，调用方需判空跳过。provider 可不实现。
   */
  projectToScreen?(point: GeoPoint): { x: number, y: number } | null
  /** 只读相机，供调试探针断言「覆盖物没改写相机」；provider 可不实现。 */
  getCamera?(): MapCamera
  /** 各业务图层当前 visibility（键 = provider 自己的图层 id），探针读它出 providerLayers。 */
  getLayerVisibility?(): Record<string, boolean>
  /** 业务图层总开关：overlay=webgpu 时关掉 provider 自画的 POI / 校车 / 公交，避免双画；provider 可不实现。 */
  setBusinessLayersVisible?(visible: boolean): void
  /**
   * overlay 接管时的细粒度业务图层开关：只隐藏覆盖层真正重绘得出来的要素（POI、校车、聚合），
   * 站点 / 终点 / 校外公交继续由 provider 画——覆盖层没有这些要素，既不丢交互也不会双画。
   * provider 可不实现；未实现时调用方回退 setBusinessLayersVisible 的整组开关。
   */
  setOverlayCoveredLayers?(covered: boolean): void
  /** 相机直设，供 ?lat/?lng/?zoom/?bearing 调试参数落位；provider 可不实现。 */
  setCamera?(camera: MapCameraTarget): void
  clearRoute(): void
  onPoiSelect(handler: PoiSelectHandler): () => void
  /** 非 POI 要素（簇 / 车辆 / 站点）被点；provider 可不实现。 */
  onFeatureSelect?(handler: FeatureSelectHandler): () => void
  /** 视口变化（move / zoom / resize），供 DOM 覆盖层跟随；provider 可不实现。 */
  onViewportChange?(handler: ViewportChangeHandler): () => void

  /** 校内校车车标被点：回调车辆 id（MapBus.id），返回取消订阅。provider 可不实现。 */
  onBusSelect?(handler: BusSelectHandler): () => void
  onAreaSelect(handler: AreaSelectHandler): () => void
  onError(handler: MapErrorHandler): () => void
  destroy(): void
}
