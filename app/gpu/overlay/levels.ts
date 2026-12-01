/**
 * 覆盖物分级阈值（webgpu.md §5）：与 provider 内建 POI 的缩放分级保持一致，
 * 不引用 app/utils/map-presentation.ts（那里是类别、图标与面板高度，不是分级常量）。
 */
export const PIN_MIN_ZOOM = 15
export const LABEL_MIN_ZOOM = 16

/** 图钉半径（CSS px）与填充色：钉体必须是不透明纯色，N1/N2 的像素连通域按它分割。 */
export const PIN_RADIUS = 7
export const PIN_COLOR = '#e2452f'
export const LINE_COLOR = '#dc2626'
export const LINE_WIDTH = 2.5

/** 屏幕空间点（地图容器坐标，CSS px）。 */
export interface ScreenPoint {
  x: number
  y: number
}

export interface PinInstance extends ScreenPoint {
  id: string
}
