import type { Ref } from 'vue'
import {
  resolveMobileSheetStateFromHeight,
  type MobileSheetAnchors,
  type MobileSheetState
} from '../utils/map-presentation'

/** 液态弹性橡皮筋默认阻力系数（px）：越界拖拽跟手并带明显缓冲回弹。 */
export const DEFAULT_RUBBER_BAND_RESISTANCE = 42
/** 快速上下划翻档阈值（px/ms，向下为正、向上为负）。 */
export const FLICK_VELOCITY_THRESHOLD = 0.45
/** 极速下划直达折叠态阈值（px/ms）。 */
export const FAST_COLLAPSE_VELOCITY_THRESHOLD = 1.1
/** 3 点 EMA 速度窗口的平滑权重与最大帧间隔（ms）。 */
export const VELOCITY_EMA_ALPHA = 0.6
export const VELOCITY_WINDOW_SIZE = 3
export const VELOCITY_MAX_GAP_MS = 120
export const DRAG_MOVE_THRESHOLD_PX = 6

export interface VelocitySample {
  y: number
  t: number
}

export interface VelocityTracker {
  pushSample: (y: number, t: number) => number
  getVelocity: () => number
  reset: () => void
}

export interface SheetSnapOptions {
  reducedMotion?: boolean
  flickThreshold?: number
  fastCollapseThreshold?: number
}

export type SheetSnapReason = 'fast-collapse' | 'flick-down' | 'flick-up' | 'nearest'

export interface SheetSnapDecision {
  state: MobileSheetState
  targetHeight: number
  instant: boolean
  reason: SheetSnapReason
}

export interface UseSheetSpringGestureOptions {
  resistance?: number
  flickThreshold?: number
  fastCollapseThreshold?: number
  reducedMotion?: () => boolean
}

export interface SheetGestureSnapshot {
  dragging: boolean
  moved: boolean
  dragHeight: number | null
  velocityY: number
}

/**
 * 3 点滑动窗口 EMA 速度估计器（px/ms，向下滑动 clientY 递增为正）。
 * 处理重复时间戳、时间倒退、非有限值以及超过最大间隔的停顿重置。
 */
export function createVelocityTracker(
  alpha = VELOCITY_EMA_ALPHA,
  maxGapMs = VELOCITY_MAX_GAP_MS
): VelocityTracker {
  const safeAlpha = Number.isFinite(alpha) && alpha > 0 && alpha <= 1 ? alpha : VELOCITY_EMA_ALPHA
  const safeMaxGap = Number.isFinite(maxGapMs) && maxGapMs > 0 ? maxGapMs : VELOCITY_MAX_GAP_MS
  let samples: VelocitySample[] = []
  let velocity = 0

  function computeWindowVelocity(points: readonly VelocitySample[]): number {
    if (points.length < 2) return 0
    let ema = 0
    for (let i = 1; i < points.length; i++) {
      const prev = points[i - 1]!
      const curr = points[i]!
      const dt = curr.t - prev.t
      if (dt <= 0) continue
      const segmentVy = (curr.y - prev.y) / dt
      ema = i === 1 ? segmentVy : safeAlpha * segmentVy + (1 - safeAlpha) * ema
    }
    return ema
  }

  function pushSample(y: number, t: number): number {
    if (!Number.isFinite(y) || !Number.isFinite(t)) {
      return velocity
    }
    const prev = samples[samples.length - 1]
    if (!prev) {
      samples = [{ y, t }]
      velocity = 0
      return velocity
    }

    const dt = t - prev.t
    if (dt === 0) {
      return velocity
    }
    if (dt < 0 || dt > safeMaxGap) {
      samples = [{ y, t }]
      velocity = 0
      return velocity
    }

    samples.push({ y, t })
    if (samples.length > VELOCITY_WINDOW_SIZE) {
      samples = samples.slice(-VELOCITY_WINDOW_SIZE)
    }
    velocity = computeWindowVelocity(samples)
    return velocity
  }

  function getVelocity(): number {
    return velocity
  }

  function reset(): void {
    samples = []
    velocity = 0
  }

  return {
    pushSample,
    getVelocity,
    reset
  }
}

/**
 * 对数橡皮筋阻尼：范围内原样返回，超出 [min, max] 按对数柔和拉伸。
 * reducedMotion 为 true 或阻力非正时退回硬夹取。
 */
export function applyRubberBand(
  value: number,
  min: number,
  max: number,
  resistance = DEFAULT_RUBBER_BAND_RESISTANCE,
  reducedMotion = false
): number {
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    if (!Number.isFinite(value)) {
      if (Number.isFinite(min)) return min
      if (Number.isFinite(max)) return max
      return 0
    }
    if (Number.isFinite(min)) return Math.max(min, value)
    if (Number.isFinite(max)) return Math.min(max, value)
    return value
  }
  const low = Math.min(min, max)
  const high = Math.max(min, max)
  if (!Number.isFinite(value)) {
    return low
  }
  if (value >= low && value <= high) {
    return value
  }
  if (reducedMotion || !Number.isFinite(resistance) || resistance <= 0) {
    return Math.min(high, Math.max(low, value))
  }
  if (value < low) {
    const excess = low - value
    return low - resistance * Math.log1p(excess / resistance)
  }
  const excess = value - high
  return high + resistance * Math.log1p(excess / resistance)
}

/**
 * 速度惯性吸附判定：
 * - 极速下划（vy > 1.1 px/ms）直达 collapsed；
 * - 快速下划（vy > 0.45 px/ms）降一档；
 * - 快速上划（vy < -0.45 px/ms）升一档；
 * - 低速松手按最近锚点落位；
 * - reducedMotion = true 标明瞬时落位（instant: true）。
 */
export function resolveSnapState(
  currentHeight: number,
  vy: number,
  anchors: MobileSheetAnchors,
  currentState: MobileSheetState,
  options: SheetSnapOptions = {}
): SheetSnapDecision {
  const safeVy = Number.isFinite(vy) ? vy : 0
  const safeHeight = Number.isFinite(currentHeight) ? currentHeight : anchors[currentState]
  const flickThreshold = Number.isFinite(options.flickThreshold) && (options.flickThreshold as number) > 0
    ? (options.flickThreshold as number)
    : FLICK_VELOCITY_THRESHOLD
  const fastCollapseThreshold = Number.isFinite(options.fastCollapseThreshold) && (options.fastCollapseThreshold as number) > 0
    ? (options.fastCollapseThreshold as number)
    : FAST_COLLAPSE_VELOCITY_THRESHOLD
  const instant = Boolean(options.reducedMotion)

  let state: MobileSheetState
  let reason: SheetSnapReason

  if (safeVy > fastCollapseThreshold) {
    state = 'collapsed'
    reason = 'fast-collapse'
  } else if (safeVy > flickThreshold) {
    // 退化锚点（极矮视口 half >= expanded）中速下划直接落到 collapsed，避免停在同高档位。
    state = currentState === 'expanded' && anchors.half < anchors.expanded ? 'half' : 'collapsed'
    reason = 'flick-down'
  } else if (safeVy < -flickThreshold) {
    // 向上快滑时严禁选出比当前锚点更矮的目标；若短屏下多档共享高度，则停在同高或更高档位。
    if (currentState === 'collapsed') {
      state = anchors.half > anchors.collapsed
        ? 'half'
        : (anchors.expanded > anchors.collapsed ? 'expanded' : 'collapsed')
    } else if (currentState === 'half') {
      state = anchors.expanded >= anchors.half ? 'expanded' : 'half'
    } else {
      state = 'expanded'
    }
    reason = 'flick-up'
  } else {
    state = resolveMobileSheetStateFromHeight(safeHeight, anchors)
    reason = 'nearest'
  }

  return {
    state,
    targetHeight: anchors[state],
    instant,
    reason
  }
}

/**
 * 滚动容器与抽屉下拉的接力判定：仅在起手位于列表顶部（scrollTop <= 0）且明确向下拉时接力，
 * 其余情况交还浏览器原生 pan-y 惯性滚动。
 */
export function shouldHandoffScrollToSheetDrag(
  scrollTop: number,
  deltaY: number,
  deltaX = 0,
  threshold = 0
): boolean {
  if (!Number.isFinite(scrollTop) || !Number.isFinite(deltaY) || !Number.isFinite(deltaX)) {
    return false
  }
  const safeThreshold = Number.isFinite(threshold) ? Math.max(0, threshold) : 0
  if (scrollTop > 0) return false
  if (deltaY <= safeThreshold) return false
  return Math.abs(deltaY) > Math.abs(deltaX)
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

/**
 * 无框架依赖的抽屉手势控制器：便于单测与非组件环境直接驱动完整拖拽生命周期。
 */
export function createSheetGestureController(options: UseSheetSpringGestureOptions = {}) {
  const resistance = options.resistance ?? DEFAULT_RUBBER_BAND_RESISTANCE
  const tracker = createVelocityTracker()

  let dragging = false
  let moved = false
  let dragHeight: number | null = null
  let velocityY = 0
  let lastSampleTimestamp: number | null = null
  let startY = 0
  let startHeight = 0

  function isReducedMotion(): boolean {
    return Boolean(options.reducedMotion?.())
  }

  function snapshot(): SheetGestureSnapshot {
    return { dragging, moved, dragHeight, velocityY }
  }

  function startDrag(pointerY: number, initialHeight: number, timestamp = nowMs()): SheetGestureSnapshot {
    startY = pointerY
    startHeight = initialHeight
    dragging = true
    moved = false
    dragHeight = initialHeight
    velocityY = 0
    lastSampleTimestamp = null
    tracker.reset()
    tracker.pushSample(pointerY, timestamp)
    return snapshot()
  }

  function moveDrag(
    pointerY: number,
    anchors: MobileSheetAnchors,
    timestamp = nowMs()
  ): number {
    if (!dragging) {
      return dragHeight ?? anchors.collapsed
    }
    if (Math.abs(pointerY - startY) > DRAG_MOVE_THRESHOLD_PX) {
      moved = true
    }
    velocityY = tracker.pushSample(pointerY, timestamp)
    lastSampleTimestamp = timestamp
    const rawHeight = startHeight + (startY - pointerY)
    const nextHeight = applyRubberBand(
      rawHeight,
      anchors.collapsed,
      anchors.expanded,
      resistance,
      isReducedMotion()
    )
    dragHeight = nextHeight
    return nextHeight
  }

  function endDrag(
    anchors: MobileSheetAnchors,
    currentState: MobileSheetState,
    timestamp = nowMs()
  ): SheetSnapDecision {
    const height = dragHeight ?? startHeight
    const staleVelocity = lastSampleTimestamp === null
      || !Number.isFinite(timestamp)
      || timestamp < lastSampleTimestamp
      || timestamp - lastSampleTimestamp > VELOCITY_MAX_GAP_MS
    const effectiveVelocity = staleVelocity ? 0 : velocityY
    const decision = resolveSnapState(height, effectiveVelocity, anchors, currentState, {
      reducedMotion: isReducedMotion(),
      flickThreshold: options.flickThreshold,
      fastCollapseThreshold: options.fastCollapseThreshold
    })
    dragging = false
    dragHeight = null
    velocityY = 0
    lastSampleTimestamp = null
    tracker.reset()
    return decision
  }

  function cancelDrag(): void {
    dragging = false
    moved = false
    dragHeight = null
    velocityY = 0
    lastSampleTimestamp = null
    tracker.reset()
  }

  return {
    snapshot,
    startDrag,
    moveDrag,
    endDrag,
    cancelDrag,
    shouldHandoffScroll: shouldHandoffScrollToSheetDrag
  }
}

export interface SheetGestureLifecycleHooks {
  onMounted?: (fn: () => void) => void
  onBeforeUnmount?: (fn: () => void) => void
}

/**
 * 移动端抽屉弹簧手势 Composable（SSR / 纯 Node 安全）：
 * 封装速度跟踪、对数橡皮筋拉伸、速度惯性吸附与 reduced-motion 适配。
 * 遵循仓库 pnpm 严格依赖约束（Nuxt 运行期由 unimport 注入 vue 响应式原语，纯 Node 单测走轻量回落）。
 */
export function useSheetSpringGesture(
  options: UseSheetSpringGestureOptions = {},
  hooks: SheetGestureLifecycleHooks = {}
) {
  const createRef = <T>(initial: T): Ref<T> => (
    typeof ref === 'function' ? ref(initial) as Ref<T> : ({ value: initial } as Ref<T>)
  )
  const toReadonly = <T>(source: Ref<T>): Readonly<Ref<T>> => (
    typeof readonly === 'function' ? readonly(source) as Readonly<Ref<T>> : source
  )
  const dragging = createRef(false)
  const moved = createRef(false)
  const dragHeight = createRef<number | null>(null)
  const velocityY = createRef(0)
  const prefersReducedMotion = createRef(false)

  let mediaQuery: MediaQueryList | null = null

  function handleMediaChange(event: MediaQueryListEvent): void {
    prefersReducedMotion.value = event.matches
  }

  const controller = createSheetGestureController({
    ...options,
    reducedMotion: () => (options.reducedMotion ? options.reducedMotion() : prefersReducedMotion.value)
  })

  function syncState(): void {
    const next = controller.snapshot()
    dragging.value = next.dragging
    moved.value = next.moved
    dragHeight.value = next.dragHeight
    velocityY.value = next.velocityY
  }

  const registerMounted = hooks.onMounted ?? (typeof onMounted === 'function' ? onMounted : null)
  const registerBeforeUnmount = hooks.onBeforeUnmount ?? (typeof onBeforeUnmount === 'function' ? onBeforeUnmount : null)

  registerMounted?.(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    prefersReducedMotion.value = mediaQuery.matches
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleMediaChange)
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleMediaChange)
    }
  })

  registerBeforeUnmount?.(() => {
    if (mediaQuery) {
      if (typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', handleMediaChange)
      } else if (typeof mediaQuery.removeListener === 'function') {
        mediaQuery.removeListener(handleMediaChange)
      }
      mediaQuery = null
    }
  })

  function startDrag(pointerY: number, initialHeight: number, timestamp?: number): void {
    controller.startDrag(pointerY, initialHeight, timestamp)
    syncState()
  }

  function moveDrag(
    pointerY: number,
    anchors: MobileSheetAnchors,
    timestamp?: number
  ): number {
    const nextHeight = controller.moveDrag(pointerY, anchors, timestamp)
    syncState()
    return nextHeight
  }

  function endDrag(
    anchors: MobileSheetAnchors,
    currentState: MobileSheetState,
    timestamp?: number
  ): SheetSnapDecision {
    const decision = controller.endDrag(anchors, currentState, timestamp)
    syncState()
    return decision
  }

  function cancelDrag(): void {
    controller.cancelDrag()
    syncState()
  }

  return {
    dragging: toReadonly(dragging),
    moved: toReadonly(moved),
    dragHeight: toReadonly(dragHeight),
    velocityY: toReadonly(velocityY),
    reducedMotion: toReadonly(prefersReducedMotion),
    startDrag,
    moveDrag,
    endDrag,
    cancelDrag,
    shouldHandoffScroll: shouldHandoffScrollToSheetDrag
  }
}
