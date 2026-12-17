import type { GeoPoint, MapArea } from '../../map/core/types'
import { gcj02ToWgs84 } from '../../shared/utils/coordinate-convert'
import type { PublicMapPlace } from './public-catalog'

type Position = [number, number]
export type Campus3dSelection = { kind: 'poi' | 'area', id: string }

function wgsPoint(point: GeoPoint): Position | null {
  if (point.crs === 'WGS84') return [point.lng, point.lat]
  if (point.crs !== 'GCJ-02') return null
  const { longitude, latitude } = gcj02ToWgs84(point.lng, point.lat)
  return [longitude, latitude]
}

function areaPaths(area: MapArea): Position[][] {
  if (area.geometrySource === 'wia-bounding-box') {
    const sw = wgsPoint(area.bounds.southWest)
    const ne = wgsPoint(area.bounds.northEast)
    return sw && ne ? [[sw, [ne[0], sw[1]], ne, [sw[0], ne[1]], sw]] : []
  }
  return area.paths.map(path => path.map(wgsPoint)).filter((path): path is Position[] => path.every(p => p !== null))
}

// 用地图已经合并的公开目录。只投递可克隆的展示字段，不把 Vue 响应式对象传入 iframe。
export function buildCampus3dCatalog(input: {
  places: PublicMapPlace[]
  visiblePlaces: PublicMapPlace[]
  nativePlaces: PublicMapPlace[]
  areas: MapArea[]
  visibleAreas: MapArea[]
  selectedPoi: PublicMapPlace | null
  selectedArea: MapArea | null
}) {
  const { selectedPoi, selectedArea } = input
  const all = new Map(input.places.map(p => [p.id, p]))
  for (const p of input.nativePlaces) all.set(p.id, p)
  if (selectedPoi) all.set(selectedPoi.id, selectedPoi)
  const visible = new Set(input.visiblePlaces.map(p => p.id))
  const areas = new Set(input.visibleAreas.map(a => a.id))
  const selected: Campus3dSelection | null = selectedPoi
    ? { kind: 'poi', id: selectedPoi.id }
    : selectedArea ? { kind: 'area', id: selectedArea.id } : null
  const items = [
    ...Array.from(all.values(), p => ({
      kind: 'poi' as const,
      id: p.id,
      name: p.name,
      category: p.category,
      number: p.officialPlanNumber,
      searchText: p.searchText,
      summary: p.summary,
      address: p.address,
      campusArea: p.campusArea,
      scope: p.scope,
      hasActivities: p.hasActivities === true,
      point: p.point && wgsPoint(p.point),
      visible: visible.has(p.id) || p.coordinateVerification === 'native-map-session'
    })),
    ...input.areas.map(a => ({
      kind: 'area' as const,
      id: a.id,
      name: a.name,
      category: 'area',
      summary: a.description ?? '',
      paths: areaPaths(a),
      visible: areas.has(a.id)
    }))
  ]
  return { items, selected }
}

export type Campus3dCatalog = ReturnType<typeof buildCampus3dCatalog>
