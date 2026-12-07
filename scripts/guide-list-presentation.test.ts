import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import {
  filterGuideListItems,
  guideCategoryIconTones,
  guideListCategories,
  guideListFallbackMessages,
  guideListMessages,
  previewGuideListItems,
  resolveGuideListFallbackMessage
} from '../app/utils/guide-list-presentation'

const pageSource = readFileSync(resolve('app/pages/guides/index.vue'), 'utf8')
const utilSource = readFileSync(resolve('app/utils/guide-list-presentation.ts'), 'utf8')
const searchBarSource = readFileSync(resolve('app/components/mobile/MobileSearchBar.vue'), 'utf8')

test('guide list page stays a thin shell over guide-list-presentation util', () => {
  assert.match(pageSource, /from ['"]~~\/app\/utils\/guide-list-presentation['"]/)
  assert.match(pageSource, /filterGuideListItems/)
  assert.match(pageSource, /guideListCategories/)
  assert.match(pageSource, /filterGuideListItems\(guides\.value/)
  assert.match(pageSource, /guideListMessages/)
  assert.match(pageSource, /\.filter\(category => category\.id !== 'all'\)/)
  assert.doesNotMatch(pageSource, /const categories = \[/)
  assert.doesNotMatch(pageSource, /function filterGuideListItems/)
  assert.match(utilSource, /export function filterGuideListItems/)
  assert.match(utilSource, /export const guideListCategories/)
  assert.match(utilSource, /export const guideListMessages/)
})

test('guide search stays a submit-ready field with a compact mobile height', () => {
  assert.match(pageSource, /<MobileSearchBar[\s\S]*?variant="guides"[\s\S]*?sticky[\s\S]*?placeholder="搜索食堂、洗衣房、校车"/)
  assert.match(searchBarSource, /data-variant='guides'[\s\S]*?height:\s*42px/)
  assert.match(searchBarSource, /role="search"/)
  assert.match(searchBarSource, /@submit\.prevent="onSubmit"/)
  assert.doesNotMatch(pageSource, /aria-label="搜索新生指南"/)
})

test('guide heading and introduction stay direct on narrow phones', () => {
  assert.match(pageSource, /class="mgal__title"[\s\S]*?生活/)
  assert.match(pageSource, /class="mgal__sub"[\s\S]*?吃住行 · 学生实地整理/)
  assert.doesNotMatch(pageSource, /从到校前到开学后的常用事项|从报到到开学后的常用事项/)
})

test('guide categories render as an editorial grid with horizontal jump chips and featured lead tiles', () => {
  assert.match(pageSource, /\.mgal__grid \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/)
  assert.match(pageSource, /class="mgal__jump"[\s\S]*?aria-label="按指南分组筛选"/)
  assert.match(pageSource, /v-if="allGroups\.length > 1 \|\| activeCategory !== 'all'"/)
  assert.match(pageSource, /const effectiveCategory = computed\(\(\) =>/)
  assert.match(pageSource, /allGroups\.value\.some\(group => group\.id === activeCategory\.value\)/)
  assert.match(pageSource, /function selectCategory\(id: string\): void/)
  assert.match(pageSource, /v-for="group in groups"/)
  assert.match(pageSource, /class="mgal__group-label"/)
  assert.match(pageSource, /<MobileGalleryTile[\s\S]*?:to="item\.to"[\s\S]*?:featured="itemIndex === 0"[\s\S]*?:accent="group\.accent"/)
  assert.doesNotMatch(pageSource, /overflow-x-auto/)
})

// T-042 移动端重构后「按要办的事找」快捷键网格已移除，guideNeedShortcuts 不再被页面消费，断言随之退役。

test('guide cards show title, summary and category icon in a compact grid', () => {
  assert.match(pageSource, /<MobileGalleryTile[\s\S]*?:title="item\.title"[\s\S]*?:meta="item\.meta"[\s\S]*?:icon="item\.icon"/)
  assert.match(pageSource, /meta: item\.summary/)
  assert.match(pageSource, /icon: category\.icon/)
  assert.match(pageSource, /items\.slice\(0, 8\)/)
  assert.match(pageSource, /animationDelay: tileDelay\.get\(item\.slug\)/)
  assert.doesNotMatch(pageSource, /guideListReadMinutesLabel|guideListStatusDotClass|guideListStatusToneClass/)
})

test('guide list categories and fallback messages stay student-facing', () => {
  assert.equal(guideListCategories[0]?.id, 'all')
  assert.equal(guideListCategories.length, 5)
  assert.ok(guideListCategories.some(item => item.id === 'arrival' && item.label === '入学'))
  assert.equal(guideCategoryIconTones.arrival, 'bg-green-50 text-green-700')
  assert.equal(guideListFallbackMessages.serviceUnavailable, '可以稍后再试，也可以先查看校园地图和常用部门。')
  assert.match(guideListFallbackMessages.staticGuide, /指南为整理稿/)
  assert.equal(guideListMessages.emptyMatchTitle, '没有找到相关指南')
  assert.match(guideListMessages.emptyMatchHint, /校园地图和办事入口/)
  assert.equal(guideListMessages.openGuide, '打开指南')
})

test('guide list filter and fallback resolution', () => {
  const guides = [
    {
      category: 'arrival',
      title: '报到指南',
      shortTitle: '报到',
      summary: '核对材料和时间',
      audience: ['本科新生'],
      statusText: '报到日期已确认'
    },
    {
      category: 'life',
      title: '快递外卖',
      shortTitle: '快递',
      summary: '校内外快递点',
      audience: ['本科新生', '专升本'],
      statusText: '站点和配送规则还要到现场确认'
    }
  ]

  assert.deepEqual(
    filterGuideListItems(guides, { query: '', category: 'all' }).map(item => item.title),
    ['报到指南', '快递外卖']
  )
  assert.deepEqual(
    filterGuideListItems(guides, { query: '快递', category: 'all' }).map(item => item.title),
    ['快递外卖']
  )
  assert.deepEqual(
    filterGuideListItems(guides, { query: '本科', category: 'arrival' }).map(item => item.title),
    ['报到指南']
  )
  assert.deepEqual(
    filterGuideListItems(guides, { query: '现场确认', category: 'all' }).map(item => item.title),
    ['快递外卖']
  )
  assert.deepEqual(
    filterGuideListItems(guides, { query: '社团', category: 'all' }),
    []
  )

  assert.equal(
    resolveGuideListFallbackMessage({ hasError: true, response: null, allowStaticFallback: false }),
    '可以稍后再试，也可以先查看校园地图和常用部门。'
  )
  assert.equal(
    resolveGuideListFallbackMessage({ hasError: false, response: null, allowStaticFallback: false }),
    null
  )
  // 列表为分组 + 空态；远程错误保留提示与重试入口，与办事页一致。
  assert.match(pageSource, /guideListMessages\.emptyMatchTitle/)
  assert.match(pageSource, /query\.trim\(\) \? guideListMessages\.emptyMatchTitle : '还没有整理好的指南'/)
  assert.match(pageSource, /role="alert"/)
  assert.match(pageSource, /指南暂时没有显示出来/)
  assert.match(pageSource, /@click="refresh\(\)"/)
  assert.match(pageSource, /重新试一次/)
  assert.equal(
    resolveGuideListFallbackMessage({
      hasError: false,
      response: { items: [] },
      allowStaticFallback: true
    }),
    guideListFallbackMessages.staticGuide
  )
  assert.equal(
    resolveGuideListFallbackMessage({
      hasError: false,
      response: { items: [] },
      allowStaticFallback: false
    }),
    '指南还在整理，过一会再来看看。'
  )
  assert.equal(
    resolveGuideListFallbackMessage({
      hasError: false,
      response: { items: [{ id: '1' }] },
      allowStaticFallback: false
    }),
    null
  )
})

test('guide list preview stays compact until the reader searches, filters, or expands', () => {
  const guides = Array.from({ length: 8 }, (_, index) => index + 1)
  assert.deepEqual(
    previewGuideListItems(guides, { expanded: false, query: '', category: 'all' }),
    [1, 2, 3, 4, 5, 6]
  )
  assert.deepEqual(
    previewGuideListItems(guides, { expanded: true, query: '', category: 'all' }),
    guides
  )
  assert.deepEqual(
    previewGuideListItems(guides, { expanded: false, query: '校园网', category: 'all' }),
    guides
  )
  assert.deepEqual(
    previewGuideListItems(guides, { expanded: false, query: '', category: 'campus' }),
    guides
  )
})
