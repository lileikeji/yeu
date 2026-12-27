export type AMapPosition = [number, number]

export interface AMapPixel {
  getX?(): number
  getY?(): number
}

export interface AMapLngLat {
  getLng(): number
  getLat(): number
}

export interface AMapBounds {
  getSouthWest(): AMapLngLat
  getNorthEast(): AMapLngLat
  /** 高德 JS API 2.0 的 Bounds 另带四向读取，返回 WGS84 数值。 */
  getNorth?(): number
  getSouth?(): number
  getEast?(): number
  getWest?(): number
}
export interface AMapMouseEvent {
  originEvent?: Event
  lnglat?: AMapLngLat
}

export interface AMapHotspotEvent extends AMapMouseEvent {
  id?: string
  name?: string
  lnglat?: AMapLngLat
}

export interface AMapMarkerClusterData {
  lnglat: AMapPosition
  weight?: number
  poiId: string
}

export interface AMapMarkerRenderContext {
  marker: AMapMarker
  data?: AMapMarkerClusterData | AMapMarkerClusterData[]
}

export interface AMapClusterRenderContext {
  count: number
  marker: AMapMarker
  clusterData?: AMapMarkerClusterData[]
}

export interface AMapMarkerClusterEvent extends AMapMouseEvent {
  clusterData?: AMapMarkerClusterData[]
}

export interface AMapMarker {
  on(event: 'click', handler: (event: AMapMouseEvent) => void): void
  off(event: 'click', handler: (event: AMapMouseEvent) => void): void
  setContent(content: HTMLElement): void
  setOffset(offset: AMapPixel): void
  setPosition(position: AMapPosition): void
}

export interface AMapPolygon {
  setMap(map: AMapMap | null): void
}

export interface AMapCircle {
  setMap(map: AMapMap | null): void
}

export interface AMapPolyline {
  on(event: 'click', handler: (event: AMapMouseEvent) => void): void
  off(event: 'click', handler: (event: AMapMouseEvent) => void): void
  setMap(map: AMapMap | null): void
  setOptions?(options: Record<string, unknown>): void
}

export interface AMapTileLayer {
  setMap(map: AMapMap | null): void
}

export interface AMapWalkingResult {
  routes?: Array<{
    distance?: number
    time?: number
    steps?: Array<{
      instruction?: unknown
      distance?: unknown
    }>
  }>
}

export interface AMapWalking {
  search(
    origin: AMapPosition,
    destination: AMapPosition,
    callback: (status: string, result: AMapWalkingResult | string) => void
  ): void
  clear(): void
}

export type AMapOverlay = AMapMarker | AMapPolygon | AMapPolyline | AMapTileLayer | AMapCircle

export interface AMapInfoWindow {
  setContent(content: HTMLElement): void
  open(map: AMapMap, position: AMapPosition): void
  close(): void
}

export interface AMapMarkerCluster {
  on(event: 'click', handler: (event: AMapMarkerClusterEvent) => void): void
  off(event: 'click', handler: (event: AMapMarkerClusterEvent) => void): void
  setData(data: AMapMarkerClusterData[]): void
  setMap(map: AMapMap | null): void
}

export interface AMapMap {
  on(event: 'click', handler: (event: AMapMouseEvent) => void): void
  off(event: 'click', handler: (event: AMapMouseEvent) => void): void
  on(event: 'hotspotclick', handler: (event: AMapHotspotEvent) => void): void
  off(event: 'hotspotclick', handler: (event: AMapHotspotEvent) => void): void
  add(overlays: AMapOverlay | AMapOverlay[]): void
  remove(overlays: AMapOverlay | AMapOverlay[]): void
  resize(): void
  destroy(): void
  getZoom(): number
  getCenter(): AMapLngLat
  /** 平移/缩放分开设置的旧口径（部分版本没有，用完兜底 setZoomAndCenter）。 */
  setCenter?(center: AMapPosition | AMapLngLat): void
  setZoom?(zoom: number): void
  setRotation?(rotation: number): void
  getRotation?(): number
  getBounds(): AMapBounds
  /** 高德 2.0 的 center 同时接受 LngLat 实例与 [lng, lat] 元组。 */
  setZoomAndCenter(zoom: number, center: AMapPosition | AMapLngLat): void
  setFitView(overlays?: AMapOverlay[], immediately?: boolean, avoid?: [top: number, bottom: number, left: number, right: number], maxZoom?: number): void
}

export interface AMapPlacePoi {
  id?: string
  name?: string
  address?: string
  type?: string
  location?: AMapLngLat
  distance?: number
}

export interface AMapPlaceSearchResult {
  poiList?: { pois?: AMapPlacePoi[] }
}

export interface AMapPlaceSearch {
  searchNearBy(
    keyword: string,
    center: AMapPosition,
    radius: number,
    callback: (status: string, result: AMapPlaceSearchResult | string) => void
  ): void
}

export interface AMapConvertResult {
  locations?: unknown
}

export interface AMapNamespace {
  Map: new (element: HTMLElement, options: Record<string, unknown>) => AMapMap
  Marker: new (options: Record<string, unknown>) => AMapMarker
  Polygon: new (options: Record<string, unknown>) => AMapPolygon
  Polyline: new (options: Record<string, unknown>) => AMapPolyline
  TileLayer: {
    Satellite: new (options?: Record<string, unknown>) => AMapTileLayer
    RoadNet: new (options?: Record<string, unknown>) => AMapTileLayer
  }
  InfoWindow: new (options?: Record<string, unknown>) => AMapInfoWindow
  Circle: new (options: Record<string, unknown>) => AMapCircle
  Pixel: new (x: number, y: number) => AMapPixel
  MarkerCluster: new (
    map: AMapMap,
    data: AMapMarkerClusterData[],
    options?: {
      gridSize?: number
      maxZoom?: number
      averageCenter?: boolean
      clusterByZoomChange?: boolean
      renderMarker?: (context: AMapMarkerRenderContext) => void
      renderClusterMarker?: (context: AMapClusterRenderContext) => void
    }
  ) => AMapMarkerCluster
  Walking: new (options: Record<string, unknown>) => AMapWalking
  PlaceSearch: new (options: Record<string, unknown>) => AMapPlaceSearch
  plugin(plugins: string[], callback: () => void): void
  convertFrom(
    points: AMapPosition | AMapPosition[],
    source: 'gps',
    callback: (status: string, result: AMapConvertResult) => void
  ): void
}
