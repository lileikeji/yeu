import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import {
  buildHomeEssentialActions,
  findGuideSummary,
  homeMoreEntries,
  homeTimelineStages
} from '../app/utils/home-presentation'

const pageSource = readFileSync(resolve('app/pages/index.vue'), 'utf8')
const utilSource = readFileSync(resolve('app/utils/home-presentation.ts'), 'utf8')
const compactHomeSource = readFileSync(resolve('app/components/home/HomeCompactWechatGuide.vue'), 'utf8')

test('home page keeps home-presentation wiring through the mobile shell and compact guide', () => {
  assert.match(pageSource, /from ['"]~~\/app\/utils\/home-presentation['"]/)
  assert.match(pageSource, /buildHomeSearchTarget/)
  assert.match(pageSource, /useFreshmanChecklist/)
  assert.match(pageSource, /\/checklist/)
  assert.match(pageSource, /<IntroOverlay/)
  assert.match(pageSource, /<HomeCompactWechatGuide/)
  // T-042 移动端重构：首页正文自绘后，三组 home-presentation 数据由紧凑首页消费。
  assert.match(compactHomeSource, /from ['"]~~\/app\/utils\/home-presentation['"]/)
  assert.match(compactHomeSource, /buildHomeEssentialActions/)
  assert.match(compactHomeSource, /homeTimelineStages/)
  assert.match(compactHomeSource, /homeMoreEntries/)
  assert.match(utilSource, /export function buildHomeEssentialActions/)
  assert.match(utilSource, /export function buildHomeSearchTarget/)
  // 「学生整理 · 非官方」标识与届次标记属于首页的信任展示，不随孤儿代码清理一起消失。
  assert.match(pageSource, /class="mhome__meta"/)
  assert.match(pageSource, /currentCohortLabel/)
  assert.match(pageSource, /学生整理/)
})

test('home bar, menu and stage links keep comfortable tap targets on mobile', () => {
  assert.match(pageSource, /\.mhome__bar \{[^}]*height:\s*44px/)
  assert.match(pageSource, /\.mhome__menu \{[^}]*width:\s*40px/)
  assert.match(pageSource, /\.mhome__menu \{[^}]*height:\s*40px/)
  assert.match(pageSource, /\.mhome__navlink \{[^}]*min-height:\s*44px/)
  assert.match(pageSource, /class="mhome__menu"/)
  assert.match(pageSource, /:aria-expanded="menuOpen"/)
  assert.match(pageSource, /:to="item\.to"/)
  assert.match(pageSource, /class="mhome__navlink"/)
  assert.match(pageSource, /v-model="placeQuery"/)
  assert.match(pageSource, /variant="home"/)
  assert.match(pageSource, /placeholder="搜索地点、办事、指南"/)
})

test('home essential actions and timeline keep freshman-first copy', () => {
  const actions = buildHomeEssentialActions([
    { slug: 'campus-card-network', summary: 'API 校园卡摘要' },
    { slug: 'express-delivery', summary: 'API 快递摘要' }
  ])
  assert.deepEqual(actions.map(item => item.title), [
    '报到安排',
    '校园地图',
    '校园一卡通与网络',
    '快递与外卖'
  ])
  assert.deepEqual(
    actions.map(item => [item.featureKey, item.to]),
    [
      ['home.essential.arrival', '/procedures/arrival'],
      ['home.essential.map', '/map'],
      ['home.essential.network', '/procedures/campus-network'],
      ['home.essential.delivery', '/guides/express-delivery']
    ]
  )
  assert.equal(actions[2]?.description, '查看校园网、校园卡和连接问题')
  // Delivery/arrival descriptions hydrate from the passed DB guide summaries;
  // the network card has no matching guide so it keeps its fallback copy.
  assert.equal(actions[3]?.description, 'API 快递摘要')
  assert.equal(findGuideSummary([], 'missing', 'fallback'), 'fallback')
  assert.deepEqual(buildHomeEssentialActions([]).map(item => item.description), [
    '查询报到时间、地点与流程',
    '查找宿舍、教学楼和校园服务点',
    '查看校园网、校园卡和连接问题',
    '查看取件站点、外卖送达和取餐说明'
  ])
  assert.equal(homeTimelineStages.length, 3)
  assert.equal(homeTimelineStages[0]?.to, '/procedures/arrival')
  assert.equal(homeMoreEntries.length, 10)
  assert.equal(homeMoreEntries[0]?.to, '/checklist')
  assert.equal(homeMoreEntries[0]?.description, '勾选到校前和第一周事项')
  assert.equal(homeMoreEntries[1]?.to, '/guides/safety-health')
  assert.equal(homeMoreEntries[1]?.description, '保存校园 110')
  assert.equal(homeMoreEntries[3]?.title, '学生社团')
  assert.equal(homeMoreEntries[4]?.title, '校内部门')
  assert.equal(homeMoreEntries[5]?.description, '学生街、马甲周边与泉州市区吃喝玩乐攻略')
  assert.equal(homeMoreEntries[6]?.title, '到校与离校交通')
  assert.equal(homeMoreEntries[6]?.to, '/transport')
  assert.equal(homeMoreEntries[7]?.title, '全景云游校园')
  assert.equal(homeMoreEntries[7]?.to, '/panorama')
  assert.equal(homeMoreEntries[8]?.title, '宿舍实拍')
  assert.equal(homeMoreEntries[8]?.to, '/dorms')
  assert.equal(homeMoreEntries[9]?.title, 'WeLearn 学习工具')
  assert.equal(homeMoreEntries[9]?.to, 'https://dz.lileikeji.top/uploads/releases/download.php')
  assert.equal(homeMoreEntries[9]?.external, true)
  assert.doesNotMatch(JSON.stringify(homeMoreEntries), /线索/)
  // 自绘首页的三块正文：非对称顶区与脉搏微卡、今日必办、主次活动画廊与今日公告。
  assert.match(pageSource, /class="mhome__hero"/)
  assert.match(pageSource, /class="mhome__pulse"/)
  assert.match(pageSource, /to="\/map"/)
  assert.match(pageSource, /checklistProgressPercent/)
  assert.match(pageSource, /class="mhome__title"[\s\S]*?今天先办三件事/)
  assert.match(pageSource, /checklistSummary\.remainingCount/)
  assert.match(pageSource, /currentCohortLabel/)
  assert.match(pageSource, /今日必办/)
  assert.match(pageSource, /mhome__card--lead/)
  assert.match(pageSource, /\.mhome__card--lead \{[\s\S]*?flex: 0 0 216px;/)
  assert.match(pageSource, /\.mhome__card \{[\s\S]*?flex: 0 0 152px;/)
  assert.match(pageSource, /scroll-snap-type: x proximity;/)
  assert.match(pageSource, /font-variant-numeric: tabular-nums;/)
  assert.match(pageSource, /class="mhome__card-map"/)
  assert.match(pageSource, /placeholder="搜索地点、办事、指南"/)
  assert.doesNotMatch(pageSource, /先从这里开始|快递或商铺|服务导航/)
  assert.doesNotMatch(pageSource, /placeholder="搜索校园信息，或输入你的问题"/)
})
