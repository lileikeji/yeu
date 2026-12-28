import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const pageSource = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
const componentSource = readFileSync(resolve('app/components/MapBusRoutePanel.vue'), 'utf8')
const transitSource = readFileSync(resolve('app/composables/useMapTransit.ts'), 'utf8')

test('校车和活动视图跟随抽屉收起导航', () => {
  assert.ok(pageSource.includes("shellDockSheet.value = settings ? 'expanded' : state"))
  assert.ok(!pageSource.includes("data-detached-dock"))
})

test('D2 站列真能滚：overflow-y-auto + 隐藏滚动条 + 只在真溢出时给 12px 渐隐', () => {
  assert.match(componentSource, /class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-3 scrollbar-none"/)
  assert.match(componentSource, /class="relative -ml-2 grid min-h-full auto-rows-\[minmax\(32px,1fr\)\] pl-2 \[contain:layout\]"/)
  assert.match(componentSource, /:data-bus-stops-overflow="stopsOverflowing \? 'on' : 'off'"/)
  assert.match(componentSource, /el\.scrollHeight > el\.clientHeight \+ 1/)
  assert.match(componentSource, /new ResizeObserver\(\(\) => measureStopsOverflow\(\)\)/)
  assert.match(componentSource, /calc\(100% - 12px\), transparent/)
  assert.doesNotMatch(componentSource, /calc\(100% - 24px\)/, '写死的 24px 渐隐已换成按需 12px')
  assert.doesNotMatch(componentSource, /min-h-0 flex-1 overflow-hidden px-3/, '站列不能再是 overflow-hidden')
})

test('D4 跟车必须能停：关卡片 / 停止跟随 / 面板抬起 / canFollowVehicle 四道口子', () => {
  // ① 关浮窗顺带停跟（后置读取器，避开 setup 早期的 TDZ）
  assert.match(pageSource, /let vehicleFollowStopper: \(\(\) => void\) \| null = null/)
  assert.match(pageSource, /if \(closed\?\.kind === 'bus' \|\| closed\?\.kind === 'transit-vehicle'\) vehicleFollowStopper\?\.\(\)/)
  assert.match(pageSource, /vehicleFollowStopper = closeVehicleDetails/)
  assert.match(pageSource, /closeVehicleDetails\s*\n\} = useMapTransit\(/)
  // ② 车辆卡有「停止跟随」：校车卡 + 两处实时公交卡
  assert.equal((pageSource.match(/\{ key: 'follow-stop', label: '停止跟随', variant: 'ghost' \}/g) ?? []).length, 3)
  assert.match(pageSource, /if \(key === 'follow-stop'\) \{/)
  // ③ 面板一抬起来就收卡，收卡即停跟
  assert.match(pageSource, /watch\(mobileSheetState, \(state\) => \{\s*if \(state !== 'collapsed'\) closePinPopover\(\)/)
  // ④ composable 可注入护栏，两处 flyToPoint 之前都要问一句
  assert.match(transitSource, /canFollowVehicle\?: \(\) => boolean/)
  assert.match(transitSource, /const canFollowVehicle = options\.canFollowVehicle \?\? \(\(\) => true\)/)
  assert.equal((transitSource.match(/if \(!canFollowVehicle\(\)\) return/g) ?? []).length, 2)
})

test('D4 桌面端点面板里的车仍要跟：闸门不能把桌面一起掐死', () => {
  // 桌面分支先 focus 再从桌面 return，镜头完全靠 5s/20s 的 flyToPoint 带过去；
  // 闸门若只认「手机折叠态」，桌面点了车等于没反应。
  assert.match(pageSource, /canFollowVehicle: \(\) => panelIsDesktop\.value \|\| mobileSheetState\.value === 'collapsed'/)
  assert.doesNotMatch(pageSource, /canFollowVehicle: \(\) => mobileSheetState\.value === 'collapsed' && !panelIsDesktop\.value/)
})
