import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_RUBBER_BAND_RESISTANCE,
  FAST_COLLAPSE_VELOCITY_THRESHOLD,
  FLICK_VELOCITY_THRESHOLD,
  applyRubberBand,
  createSheetGestureController,
  createVelocityTracker,
  resolveSnapState,
  shouldHandoffScrollToSheetDrag,
  useSheetSpringGesture
} from '../app/composables/useSheetSpringGesture'
import { resolveBusSheetAnchors, resolveMobileSheetAnchors } from '../app/utils/map-presentation'

test('3 点 EMA 速度估计：恒速保真、方向反转及时响应、异常时间戳与 NaN 防护', () => {
  const tracker = createVelocityTracker()
  assert.equal(tracker.getVelocity(), 0)

  // 首点无速度
  assert.equal(tracker.pushSample(100, 0), 0)
  // 恒速向下 0.5 px/ms（10px / 20ms）
  assert.equal(tracker.pushSample(110, 20), 0.5)
  assert.equal(tracker.pushSample(120, 40), 0.5)
  assert.equal(tracker.pushSample(130, 60), 0.5)

  // 重复时间戳不产生 NaN 或 Infinity，保留既有速度
  assert.equal(tracker.pushSample(150, 60), 0.5)
  // NaN / Infinity 样本被忽略
  assert.equal(tracker.pushSample(Number.NaN, 80), 0.5)
  assert.equal(tracker.pushSample(140, Number.POSITIVE_INFINITY), 0.5)

  // 迅速反转向上：3 点窗口立即反映负速度
  const vReverse1 = tracker.pushSample(110, 80) // -1.0 px/ms
  assert.ok(vReverse1 < 0, `反转首帧应立刻转负，实得 ${vReverse1}`)
  const vReverse2 = tracker.pushSample(90, 100) // -1.0 px/ms
  assert.ok(Math.abs(vReverse2 - (-1.0)) < 1e-9, `连续两段恒速向上应收敛到 -1.0，实得 ${vReverse2}`)

  // 长时间停顿（> 120ms）视为重新起手，旧惯性清零
  assert.equal(tracker.pushSample(90, 300), 0)
  assert.equal(tracker.getVelocity(), 0)

  // 时间倒退同样重置，防止除零或负 dt 倒置方向
  assert.equal(tracker.pushSample(100, 320), 0.5)
  assert.equal(tracker.pushSample(120, 310), 0)

  tracker.reset()
  assert.equal(tracker.getVelocity(), 0)
})

test('对数橡皮筋阻尼：范围内原样返回、越界对称且严格单调递增、reducedMotion 硬夹取', () => {
  const min = 0
  const max = 832

  // 默认阻力档对齐 Q 弹手感（42）
  assert.equal(DEFAULT_RUBBER_BAND_RESISTANCE, 42)
  assert.equal(applyRubberBand(0, min, max), 0)
  assert.equal(applyRubberBand(326, min, max), 326)
  assert.equal(applyRubberBand(832, min, max), 832)

  // 越界按对数阻尼压缩：拉伸幅度显著小于原始超量
  const over50 = applyRubberBand(max + 50, min, max, 42)
  const expectedOver50 = max + 42 * Math.log1p(50 / 42)
  assert.ok(Math.abs(over50 - expectedOver50) < 1e-9)
  assert.ok(over50 > max && over50 < max + 50)

  // 上下越界完全对称
  const under50 = applyRubberBand(min - 50, min, max, 42)
  assert.ok(Math.abs((over50 - max) - (min - under50)) < 1e-9)

  // 全局严格单调递增
  const probes = [-200, -100, -20, -1, 0, 100, 326, 832, 833, 860, 950, 1200]
  const outputs = probes.map(v => applyRubberBand(v, min, max))
  for (let i = 1; i < outputs.length; i++) {
    assert.ok(outputs[i]! > outputs[i - 1]!, `单调性破坏于 index ${i}: ${outputs[i - 1]} -> ${outputs[i]}`)
  }

  // reducedMotion = true 跳过橡皮筋直接硬夹取
  assert.equal(applyRubberBand(max + 120, min, max, 42, true), max)
  assert.equal(applyRubberBand(min - 80, min, max, 42, true), min)
  assert.equal(applyRubberBand(326, min, max, 42, true), 326)

  // 极端输入防护（NaN / Infinity / 反转上下界 / 非正阻力）
  assert.equal(applyRubberBand(Number.NaN, min, max), min)
  assert.equal(applyRubberBand(500, max, min), 500)
  assert.equal(applyRubberBand(max + 40, min, max, 0), max)
  assert.equal(applyRubberBand(120, Number.NaN, 300), 120)
  assert.equal(applyRubberBand(420, Number.NaN, 300), 300)
  assert.equal(applyRubberBand(50, 100, Number.POSITIVE_INFINITY), 100)
  assert.equal(applyRubberBand(120, 100, Number.POSITIVE_INFINITY), 120)
  assert.equal(applyRubberBand(Number.NaN, Number.NaN, Number.NaN), 0)
  // 大幅越界仍严格有限且递增
  const hugeOver = applyRubberBand(max + 10_000, min, max, 42)
  assert.ok(Number.isFinite(hugeOver) && hugeOver > over50 && hugeOver < max + 300)
})

test('速度惯性吸附判定：快速上下滑翻档、极速直落、低速最近锚点与 reducedMotion 瞬时标记', () => {
  const anchors = resolveMobileSheetAnchors(844, 844)
  assert.deepEqual(anchors, { collapsed: 0, half: 326, expanded: 832 })
  assert.equal(FLICK_VELOCITY_THRESHOLD, 0.45)
  assert.equal(FAST_COLLAPSE_VELOCITY_THRESHOLD, 1.1)

  // 快速下划（0.45 < vy <= 1.1）：降一档
  const downFromExpanded = resolveSnapState(760, 0.6, anchors, 'expanded')
  assert.deepEqual(downFromExpanded, {
    state: 'half',
    targetHeight: 326,
    instant: false,
    reason: 'flick-down'
  })

  const downFromHalf = resolveSnapState(300, 0.55, anchors, 'half')
  assert.deepEqual(downFromHalf, {
    state: 'collapsed',
    targetHeight: 0,
    instant: false,
    reason: 'flick-down'
  })

  // 极速下划（vy > 1.1）：从 expanded 直达 collapsed
  const fastCollapse = resolveSnapState(790, 1.25, anchors, 'expanded')
  assert.deepEqual(fastCollapse, {
    state: 'collapsed',
    targetHeight: 0,
    instant: false,
    reason: 'fast-collapse'
  })

  // 快速上划（vy < -0.45）：升一档
  const upFromCollapsed = resolveSnapState(60, -0.6, anchors, 'collapsed')
  assert.deepEqual(upFromCollapsed, {
    state: 'half',
    targetHeight: 326,
    instant: false,
    reason: 'flick-up'
  })

  const upFromHalf = resolveSnapState(360, -0.75, anchors, 'half')
  assert.deepEqual(upFromHalf, {
    state: 'expanded',
    targetHeight: 832,
    instant: false,
    reason: 'flick-up'
  })

  // 低速松手：按最近锚点吸附
  assert.equal(resolveSnapState(80, 0.1, anchors, 'half').state, 'collapsed')
  assert.equal(resolveSnapState(280, -0.2, anchors, 'half').state, 'half')
  assert.equal(resolveSnapState(620, 0.05, anchors, 'expanded').state, 'expanded')
  assert.equal(resolveSnapState(280, 0.45, anchors, 'half').reason, 'nearest')

  // reducedMotion 标明瞬时落位
  const reducedSnap = resolveSnapState(360, -0.8, anchors, 'half', { reducedMotion: true })
  assert.equal(reducedSnap.state, 'expanded')
  assert.equal(reducedSnap.instant, true)

  // NaN / 矮视口边界防护
  const shortAnchors = resolveMobileSheetAnchors(360, 360)
  const nanSnap = resolveSnapState(Number.NaN, Number.NaN, shortAnchors, 'half')
  assert.equal(nanSnap.state, 'half')
  assert.equal(nanSnap.targetHeight, shortAnchors.half)

  // 非有限阈值（NaN / Infinity / <=0）回落默认值，不能穿透成全 false 或异常判定
  const nanThresholdSnap = resolveSnapState(300, 0.6, anchors, 'half', {
    flickThreshold: Number.NaN,
    fastCollapseThreshold: Number.POSITIVE_INFINITY
  })
  assert.equal(nanThresholdSnap.state, 'collapsed')
  assert.equal(nanThresholdSnap.reason, 'flick-down')

  // 退化锚点（极矮视口 half >= expanded）：从 expanded 中速下划直接落到 collapsed
  const degenerateAnchors = { collapsed: 0, half: 320, expanded: 320 }
  const degenerateSnap = resolveSnapState(310, 0.6, degenerateAnchors, 'expanded')
  assert.deepEqual(degenerateSnap, {
    state: 'collapsed',
    targetHeight: 0,
    instant: false,
    reason: 'flick-down'
  })
})

test('起手 scrollTop <= 0 下拉接力助手：仅顶部向下拉接力，非顶部与上滑交还原生滚动', () => {
  // 列表顶部向下拉：接力
  assert.equal(shouldHandoffScrollToSheetDrag(0, 12), true)
  // iOS 顶部橡皮筋负 scrollTop 向下拉：允许接力
  assert.equal(shouldHandoffScrollToSheetDrag(-4, 8), true)

  // 列表未到顶：绝不抢滚动
  assert.equal(shouldHandoffScrollToSheetDrag(1, 20), false)
  assert.equal(shouldHandoffScrollToSheetDrag(120, 40), false)

  // 向上滑或原地未动：不接力
  assert.equal(shouldHandoffScrollToSheetDrag(0, 0), false)
  assert.equal(shouldHandoffScrollToSheetDrag(0, -10), false)

  // 横向主导手势或未达死区阈值：不接力
  assert.equal(shouldHandoffScrollToSheetDrag(0, 8, 12), false)
  assert.equal(shouldHandoffScrollToSheetDrag(0, 5, 0, 6), false)
  assert.equal(shouldHandoffScrollToSheetDrag(0, 7, 2, 6), true)

  // 非有限数字防护（含 threshold 为 NaN / Infinity）
  assert.equal(shouldHandoffScrollToSheetDrag(Number.NaN, 10), false)
  assert.equal(shouldHandoffScrollToSheetDrag(0, Number.NaN), false)
  assert.equal(shouldHandoffScrollToSheetDrag(0, 10, 0, Number.NaN), true)
  assert.equal(shouldHandoffScrollToSheetDrag(0, 10, 0, Number.POSITIVE_INFINITY), true)
})

test('createSheetGestureController 与 composable 壳层在 SSR 环境下安全初始化并驱动完整拖拽生命周期', () => {
  assert.equal(typeof useSheetSpringGesture, 'function')

  const anchors = resolveMobileSheetAnchors(844, 844)
  let reduced = false
  const gesture = createSheetGestureController({ reducedMotion: () => reduced })

  assert.equal(gesture.snapshot().dragging, false)
  assert.equal(gesture.snapshot().dragHeight, null)

  // 普通模式：拉超展开上限触发橡皮筋，再极速下划直达折叠
  gesture.startDrag(400, anchors.expanded, 0)
  assert.equal(gesture.snapshot().dragging, true)
  const stretched = gesture.moveDrag(320, anchors, 16)
  assert.ok(stretched > anchors.expanded && stretched < anchors.expanded + 80)
  assert.equal(gesture.snapshot().moved, true)

  gesture.moveDrag(360, anchors, 32)
  gesture.moveDrag(420, anchors, 48)
  const snap = gesture.endDrag(anchors, 'expanded', 48)
  assert.equal(snap.state, 'collapsed')
  assert.equal(snap.instant, false)
  assert.equal(gesture.snapshot().dragging, false)
  assert.equal(gesture.snapshot().dragHeight, null)

  // reducedMotion 模式：硬夹取且瞬时吸附
  reduced = true
  gesture.startDrag(400, anchors.expanded, 100)
  const clamped = gesture.moveDrag(250, anchors, 116)
  assert.equal(clamped, anchors.expanded)
  const reducedSnap = gesture.endDrag(anchors, 'expanded', 116)
  assert.equal(reducedSnap.instant, true)
  assert.equal(gesture.shouldHandoffScroll(0, 10), true)
  assert.equal(gesture.shouldHandoffScroll(12, 10), false)

  // cancelDrag 清理状态
  gesture.startDrag(300, anchors.half, 200)
  gesture.cancelDrag()
  assert.equal(gesture.snapshot().dragging, false)
  assert.equal(gesture.snapshot().dragHeight, null)

  // 纯 Node 直接调用 composable 包装层（验证响应式状态同步与 Safari <14 matchMedia.addListener 兼容）
  const mountedCallbacks: Array<() => void> = []
  const unmountCallbacks: Array<() => void> = []
  const composable = useSheetSpringGesture({}, {
    onMounted: fn => mountedCallbacks.push(fn),
    onBeforeUnmount: fn => unmountCallbacks.push(fn)
  })
  assert.equal(composable.dragging.value, false)
  assert.equal(composable.dragHeight.value, null)
  composable.startDrag(400, anchors.half, 0)
  assert.equal(composable.dragging.value, true)
  const nextHeight = composable.moveDrag(320, anchors, 16)
  assert.ok(nextHeight > anchors.half)
  assert.equal(composable.moved.value, true)
  const decision = composable.endDrag(anchors, 'half', 16)
  assert.equal(decision.state, 'expanded')
  assert.equal(composable.dragging.value, false)
  assert.equal(composable.dragHeight.value, null)

  // Safari <14 matchMedia 仅暴露 addListener / removeListener 时不抛错且同步 reducedMotion
  const g = globalThis as { window?: unknown }
  const prevWindow = g.window
  let registeredListener: ((event: MediaQueryListEvent) => void) | null = null
  let removedListener: ((event: MediaQueryListEvent) => void) | null = null
  g.window = {
    matchMedia: () => ({
      matches: false,
      addListener: (fn: (event: MediaQueryListEvent) => void) => { registeredListener = fn },
      removeListener: (fn: (event: MediaQueryListEvent) => void) => { removedListener = fn }
    })
  }
  try {
    for (const fn of mountedCallbacks) fn()
    assert.ok(registeredListener, 'Safari <14 应回退注册 addListener')
    assert.equal(composable.reducedMotion.value, false)
    registeredListener!({ matches: true } as MediaQueryListEvent)
    assert.equal(composable.reducedMotion.value, true)
    for (const fn of unmountCallbacks) fn()
    assert.equal(removedListener, registeredListener, '卸载应回退调用 removeListener')
  } finally {
    if (prevWindow === undefined) delete g.window
    else g.window = prevWindow
  }
})

test('快滑后按住停顿超过 120ms 再松手应按最近锚点落位，及时松手仍保留 flick 折叠', () => {
  const anchors = resolveMobileSheetAnchors(844, 844)
  const gesture = createSheetGestureController({ reducedMotion: () => false })

  // 快滑向下后按住 200ms（> VELOCITY_MAX_GAP_MS）再松手：速度应归零，316px 吸附到最近的 half（326）
  gesture.startDrag(400, anchors.half, 0)
  gesture.moveDrag(410, anchors, 10)
  const afterHold = gesture.endDrag(anchors, 'half', 210)
  assert.equal(afterHold.reason, 'nearest')
  assert.equal(afterHold.state, 'half')

  // 同样速度但在 16ms 内及时松手：保留 flick 速度直达折叠
  gesture.startDrag(400, anchors.half, 300)
  gesture.moveDrag(410, anchors, 310)
  const promptRelease = gesture.endDrag(anchors, 'half', 318)
  assert.equal(promptRelease.state, 'collapsed')
})

test('短屏与退化叮叮车锚点下向上 flick 不得把抽屉拉矮，正常屏保留 326→548 过渡', () => {
  const normalBus = resolveBusSheetAnchors(resolveMobileSheetAnchors(800, 800))
  assert.deepEqual(normalBus, { collapsed: 84, half: 326, expanded: 548 })
  const upNormal = resolveSnapState(326, -0.8, normalBus, 'half')
  assert.equal(upNormal.state, 'expanded')
  assert.equal(upNormal.targetHeight, 548)

  const shortBus = resolveBusSheetAnchors(resolveMobileSheetAnchors(300, 300))
  assert.ok(shortBus.collapsed <= shortBus.half && shortBus.half <= shortBus.expanded)
  const upShort = resolveSnapState(shortBus.half, -0.8, shortBus, 'half')
  assert.ok(upShort.targetHeight >= shortBus.half)

  // 即使收到外部退化锚点（expanded < half），向上 flick 也不得选出更矮目标
  const inverted = resolveSnapState(326, -0.8, { collapsed: 84, half: 326, expanded: 288 }, 'half')
  assert.equal(inverted.state, 'half')
  assert.equal(inverted.targetHeight, 326)
})
