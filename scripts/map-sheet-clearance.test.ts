import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const pageSource = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
const sheet = readFileSync(resolve('app/components/map/Sheet.vue'), 'utf8')

test('桌面保留侧栏，移动抽屉的实际高度同步到地图版权区', () => {
  assert.ok(sheet.includes('<slot v-if="desktop" />'))
  assert.ok(sheet.includes('frame.getBoundingClientRect().height'))
  assert.ok(sheet.includes("workspace.style.removeProperty('--map-sheet-height')"))
  assert.ok(pageSource.includes('calc(var(--map-sheet-height, 0px) + 8px)'))
})

test('dock command guard compares the entry snapshot instead of a literal zero', () => {
  // T-033 R9（F-51）：seq 是布局级共享 state，跨访问累加；用进页面时的快照判断「本次访问有没有发过命令」。
  assert.ok(pageSource.includes('\nconst dockCommandSeqOnMount = shellDockCommand.value.seq'), '快照要在 setup 顶层取')
  // R12：这次收起改成块状写法（先置 skipInitialSheetCollapse，flush 后清掉），断言按块匹配。
  assert.match(pageSource, /if \(window\.innerWidth < 768 && shellDockCommand\.value\.seq === dockCommandSeqOnMount\) \{/)
  const guardAt = pageSource.indexOf('dockCommandSeqOnMount) {')
  assert.ok(guardAt > 0, '收起守卫必须存在')
  const guardBody = pageSource.slice(guardAt, guardAt + 400)
  assert.match(guardBody, /mobileSheetState\.value = 'collapsed'/, '守卫块内要落到 collapsed')
  assert.doesNotMatch(pageSource, /shellDockCommand\.value\.seq === 0\b/)
  // 水合前点过抬起钮（seq 已变）不能被产品默认收起覆盖：守卫块必须在 sheetHydrated 之前且只收一次。
  const hydratedAt = pageSource.indexOf('sheetHydrated.value = true')
  assert.notEqual(hydratedAt, -1)
  assert.ok(guardAt < hydratedAt, '先落 collapsed 再打开 sheetHydrated，否则面板会先张后收')
  assert.equal(guardBody.match(/mobileSheetState\.value = 'collapsed'/g)?.length, 1)
  assert.ok(!guardBody.includes('const dockCommandSeqOnMount'), '快照不能在 onMounted 里取')
})
