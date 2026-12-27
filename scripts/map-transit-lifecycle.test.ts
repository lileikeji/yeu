import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { registerHooks } from 'node:module'
import type { MapSheetBackView, MobileSheetState } from '../app/utils/map-presentation'
import type { MapProvider } from '../map/core/provider'

// 与应用使用同一份运行时，避免依赖包管理器提升传递依赖。
const runtime = import.meta.resolve('nuxt')
const hook = registerHooks({
  resolve(id, context, next) {
    return next(id, id === 'vue' ? { ...context, parentURL: runtime } : context)
  }
})
const { createRenderer, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } = await import('vue')
const { useMapBusPositions } = await import('../app/composables/useMapBusPositions')
const { useMapTransit } = await import('../app/composables/useMapTransit')
hook.deregister()

// 无 DOM 的真实组件挂载和卸载。只控制网络响应的到达顺序，计时器仍由组合函数创建与清除。
const { createApp } = createRenderer({
  createComment: () => ({}), createElement: () => ({}), createText: () => ({}),
  insert() {}, remove() {}, patchProp() {}, setText() {}, setElementText() {},
  parentNode: () => null, nextSibling: () => null
})

const lines = { fetchedAt: '2026-01-01', lines: [
  { id: '1', line: 'K2', from: '校门', to: '车站', stops: [], polyline: [] as number[][] }
] }
function snapshot(second: number) {
  const vehicle = { plate: 'K2-1', point: [118.6, 25 + second / 1000], nextStation: '站' + second }
  return { fetchedAt: new Date(second * 1000).toISOString(), directions: [
    { line: 'K2', direction: 0, from: '校门', to: '车站', vehicles: [vehicle] }
  ] }
}

function mountTransit(t: TestContext) {
  const paused = ref(false)
  const mapSheetView = ref<MapSheetBackView>('sections')
  const mobileSheetState = ref<MobileSheetState>('collapsed')
  const route = Promise.withResolvers<typeof lines>()
  const requests: ReturnType<typeof Promise.withResolvers<ReturnType<typeof snapshot>>>[] = []
  const departures = t.mock.fn(() => new Promise(() => {}))
  const buses: ReturnType<typeof Promise.withResolvers<unknown>>[] = []
  const flyToPoint = t.mock.fn()
  const setTransitRoutes = t.mock.fn()
  const setTransitVehicles = t.mock.fn()
  const scheduled = t.mock.method(globalThis, 'setInterval')
  const cleared = t.mock.method(globalThis, 'clearInterval')
  const pending = () => scheduled.mock.calls.filter(call =>
    !cleared.mock.calls.some(clear => clear.arguments[0] === call.result))
  Object.assign(globalThis, {
    onMounted, onBeforeUnmount, useMapBusPositions,
    plainFetch() {
      const response = Promise.withResolvers<unknown>()
      buses.push(response)
      return response.promise
    },
    fetchTransit(path: string) {
      if (path.endsWith('/lines')) return route.promise
      if (path.endsWith('/departures')) return departures()
      assert.equal(path, '/api/public/transit/live')
      const response = Promise.withResolvers<ReturnType<typeof snapshot>>()
      requests.push(response)
      return response.promise
    }
  })
  let transit!: ReturnType<typeof useMapTransit>
  const app = createApp({
    setup() {
      transit = useMapTransit({
        paused, userLocation: ref(null), notify: t.mock.fn(),
        mapSheetView, mobileSheetState,
        mapProvider: shallowRef({ flyToPoint, setTransitRoutes, setTransitVehicles, fitToPois() {}, setBusRoutes() {}, setBuses() {} } as unknown as MapProvider)
      })
      return () => null
    }
  })
  app.mount({})
  let mounted = true
  function unmount() {
    if (mounted) app.unmount()
    mounted = false
  }
  t.after(() => {
    unmount()
    for (const timer of pending()) clearInterval(timer.result)
  })
  return {
    transit, unmount, paused, route, requests, buses, departures, flyToPoint, setTransitVehicles, pending, scheduled,
    mapSheetView, mobileSheetState, setTransitRoutes
  }
}

for (const action of ['退回分区', '收起抽屉', '桌面关闭浮层']) {
  test('公交首包等待期间' + action + '，只绘制线路，不重开面板或移动镜头', async t => {
    const { transit, route, flyToPoint, setTransitRoutes, mapSheetView, mobileSheetState } = mountTransit(t)
    const opening = transit.toggleTransitLines()
    if (action === '桌面关闭浮层') {
      transit.transitPanelOpen.value = false
    } else {
      mapSheetView.value = 'transit'
      mobileSheetState.value = 'half'
      await nextTick()
      if (action === '退回分区') mapSheetView.value = 'sections'
      else mobileSheetState.value = 'collapsed'
    }
    route.resolve({ ...lines, lines: [{ ...lines.lines[0]!, polyline: [[118.5, 25]] }] })
    await opening
    assert.equal(transit.transitLinesOpen.value, true)
    assert.equal(setTransitRoutes.mock.calls.at(-1)?.arguments[0][0].id, 'transit-1')
    assert.equal(transit.transitPanelOpen.value, false)
    assert.equal(flyToPoint.mock.callCount(), 0)
  })
}

test('首包等待期间切后台，恢复后只打开并聚焦一次，后续恢复不抢镜头', async t => {
  const { transit, paused, route, flyToPoint } = mountTransit(t)
  const opening = transit.toggleTransitLines()
  paused.value = true
  route.resolve({ ...lines, lines: [{ ...lines.lines[0]!, polyline: [[118.5, 25], [118.7, 25]] }] })
  await opening
  assert.equal(transit.transitPanelOpen.value, false)
  assert.equal(flyToPoint.mock.callCount(), 0)
  paused.value = false
  await nextTick()
  assert.equal(transit.transitPanelOpen.value, true)
  assert.equal(flyToPoint.mock.callCount(), 1)
  assert.equal(flyToPoint.mock.calls[0]!.arguments[1], 12)
  transit.transitPanelOpen.value = false
  paused.value = true
  paused.value = false
  await nextTick()
  assert.equal(transit.transitPanelOpen.value, false)
  assert.equal(flyToPoint.mock.callCount(), 1)
})

test('首包等待期间切入三维收起面板，返回二维仅恢复线路', async t => {
  const { transit, paused, route, flyToPoint } = mountTransit(t)
  const opening = transit.toggleTransitLines()
  paused.value = true
  transit.closeTransitPanel()
  route.resolve({ ...lines, lines: [{ ...lines.lines[0]!, polyline: [[118.5, 25]] }] })
  await opening
  paused.value = false
  await nextTick()
  assert.equal(transit.transitFetchedAt.value, lines.fetchedAt)
  assert.equal(transit.transitPanelOpen.value, false)
  assert.equal(flyToPoint.mock.callCount(), 0)
})

test('线路首包在页面卸载后到达，不能打开图层或重启定时器', async t => {
  const { transit, unmount, route, scheduled, pending } = mountTransit(t)
  const opening = transit.toggleTransitLines()
  unmount()
  const count = scheduled.mock.callCount()
  route.resolve(lines)
  await opening
  assert.deepEqual(pending().map(call => call.arguments[1]), [])
  assert.equal(scheduled.mock.callCount(), count)
  assert.equal(transit.transitLinesOpen.value, false)
  assert.equal(transit.transitFetchedAt.value, null)
})

test('线路请求中暂停或关闭，迟到的首包不能启动轮询，重新打开只轮询一次', async t => {
  const { transit, paused, route, requests, pending } = mountTransit(t)
  const opening = transit.toggleTransitLines()
  paused.value = true
  route.resolve(lines)
  await opening
  assert.equal(transit.transitFetchedAt.value, null)
  assert.equal(pending().length, 0)
  paused.value = false
  await transit.toggleTransitLines()
  assert.equal(transit.transitFetchedAt.value, null)
  assert.equal(requests.length, 0)
  await transit.toggleTransitLines()
  assert.equal(transit.transitFetchedAt.value, lines.fetchedAt)
  assert.equal(requests.length, 1)
  assert.equal(pending().filter(call => call.arguments[1] === 20_000).length, 1)
})

for (const result of ['成功', '失败']) {
  test('暂停恢复前的旧请求迟到' + result + '不能回写实时快照或触发跟车', async t => {
    const { transit, paused, route, requests, flyToPoint, setTransitVehicles, pending } = mountTransit(t)
    route.resolve(lines)
    await transit.toggleTransitLines()
    transit.focusTransitVehicleFromPanel({ plate: 'K2-1', point: [118.6, 25], nextStation: '校门' })
    paused.value = true
    await nextTick()
    assert.equal(pending().length, 0)
    paused.value = false
    await nextTick()
    assert.equal(requests.length, 2)
    const latest = snapshot(2)
    requests[1]!.resolve(latest)
    await nextTick()
    assert.equal(transit.transitVehicleFocus.value?.nextStation, '站2')
    const moves = flyToPoint.mock.callCount()
    const paints = setTransitVehicles.mock.callCount()
    if (result === '成功') requests[0]!.resolve(snapshot(1))
    else requests[0]!.reject(new Error('过期请求失败'))
    await nextTick()
    assert.deepEqual(transit.transitLive.value, latest)
    assert.equal(transit.transitLiveError.value, '')
    assert.equal(transit.transitVehicleFocus.value?.updatedAt, latest.fetchedAt)
    assert.equal(flyToPoint.mock.callCount(), moves)
    assert.equal(setTransitVehicles.mock.callCount(), paints)
  })
}

test('同轮刷新、关闭重开、卸载后迟到的车辆请求均失效', async t => {
  const { transit, route, requests, unmount, pending, departures } = mountTransit(t)
  route.resolve(lines)
  await transit.toggleTransitLines()
  transit.startTransitLive()
  assert.equal(departures.mock.callCount(), 1)
  requests[1]!.reject(new Error('当前请求失败'))
  await nextTick()
  requests[0]!.resolve(snapshot(1))
  await nextTick()
  assert.equal(transit.transitLiveError.value, '当前请求失败')
  assert.equal(transit.transitLive.value, null)
  transit.startTransitLive()
  await transit.toggleTransitLines()
  await transit.toggleTransitLines()
  requests[3]!.resolve(snapshot(4))
  await nextTick()
  requests[2]!.reject(new Error('旧图层失败'))
  await nextTick()
  assert.equal(transit.transitLiveError.value, '')
  transit.startTransitLive()
  unmount()
  requests[4]!.resolve(snapshot(5))
  await nextTick()
  assert.deepEqual(transit.transitLive.value, snapshot(4))
  assert.equal(pending().length, 0)
})

test('校车位置在同一轮内乱序返回和卸载后均不能倒灌', async t => {
  const { transit, buses, unmount, scheduled } = mountTransit(t)
  const poll = scheduled.mock.calls.find(call => call.arguments[1] === 5000)!
  poll.arguments[0]()
  const response = { buses: [], routes: [], coordinateSystem: 'GCJ02' }
  buses[1]!.resolve({ ...response, fetchedAt: '最新' })
  await nextTick()
  buses[0]!.resolve({ ...response, fetchedAt: '旧' })
  await nextTick()
  assert.equal(transit.busFetchedAt.value, '最新')
  poll.arguments[0]()
  unmount()
  buses[2]!.resolve({ ...response, fetchedAt: '迟到' })
  await nextTick()
  assert.equal(transit.busFetchedAt.value, null)
})

for (const interval of [5000, 20000]) {
  test(`请求持续耗时 ${interval + 200}ms 时，连续五轮仍能更新且暂停会丢弃在途结果`, async t => {
    t.mock.timers.enable({ apis: ['setInterval'] })
    const { transit, buses, requests, route, paused } = mountTransit(t)
    const campus = interval === 5000
    if (!campus) {
      route.resolve(lines)
      await transit.toggleTransitLines()
    }
    const fetchedAt = () => campus ? transit.busFetchedAt.value : transit.transitLive.value?.fetchedAt
    const deliver = (i: number) => {
      const data = snapshot(i + 1)
      if (campus) buses[i]!.resolve({ buses: [], routes: [], coordinateSystem: 'GCJ02', fetchedAt: data.fetchedAt })
      else requests[i]!.resolve(data)
      return data.fetchedAt
    }
    let last
    for (let i = 0; i < 5; i++) {
      t.mock.timers.tick(i ? interval : interval + 200)
      assert.equal((campus ? buses : requests).length, i + 2)
      last = deliver(i)
      await nextTick()
      assert.equal(fetchedAt(), last)
    }
    paused.value = true
    deliver(5)
    await nextTick()
    assert.equal(fetchedAt(), last)
  })
}
