<script setup lang="ts">
import { currentCohortLabel } from '~~/shared/config/cohort'
import { isActivityStartingToday } from '~/utils/activity-presentation'
import { signalRelativeTime } from '~/utils/signal-presentation'
import { buildHomeSearchTarget } from '~~/app/utils/home-presentation'
import GlassShell from '~/components/mobile/GlassShell.vue'

const { isAuthenticated } = useUserSession()

useSeoMeta({
  title: '首页',
  description: '本科与专升本新生的报到、校园地图、宿舍、校园网和校园生活入口。'
})

// 移动端首页自带 44px 顶栏，窄屏下隐藏布局顶栏（桌面仍沿用站点顶栏）。
useHead({
  bodyAttrs: { class: 'is-mobile-shell' }
})

const showIntro = ref(false)
const route = useRoute()
const forceIntro = ref(route.query.intro === '1')
const { mode: activeHomeMode } = useHomeMode()
watch(activeHomeMode, (mode) => {
  if (mode === 'compact') showIntro.value = false
})
onMounted(() => {
  // The guide must be usable immediately. The full-screen animation is opt-in
  // after the first visit, or can be forced with ?intro=1.
  if (forceIntro.value) {
    showIntro.value = true
  }
})

function onIntroComplete() {
  showIntro.value = false
  forceIntro.value = false
}

const placeQuery = ref('')
const menuOpen = ref(false)
const menuLinks = [
  { label: '新生清单', to: '/checklist' },
  { label: '校园地图', to: '/map' },
  { label: '办事指南', to: '/procedures' },
  { label: '生活指南', to: '/guides' },
  { label: '校园热点', to: '/hot' },
  { label: '站内搜索', to: '/search' },
  { label: '我的', to: '/me' }
]

const guideListRequest = usePublicGuideList()
const signalListRequest = usePublicSignalList(5)
const activityListRequest = usePublicActivityList(3)
await Promise.all([guideListRequest, signalListRequest, activityListRequest])

const homeSignalEvents = computed(() => signalListRequest.data.value?.events ?? [])
const homeActivities = computed(() => activityListRequest.data.value?.items ?? [])
const homeGuides = computed(() => (guideListRequest.data.value?.items ?? [])
  .filter(item => item.kind === 'guide' && item.status === 'published')
  .slice(0, 3))

function activityTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(date)
}

function activityMeta(item: (typeof homeActivities.value)[number]): string {
  const parts: string[] = []
  if (item.organization) parts.push(item.organization.title)
  if (item.place) parts.push(`${item.place.name}${item.room ? ` ${item.room}` : ''}`)
  else if (item.room) parts.push(item.room)
  return parts.join(' · ')
}

function searchSite() {
  const target = buildHomeSearchTarget(placeQuery.value)
  void navigateTo({
    ...target,
    query: {
      ...target.query,
      mode: 'ai'
    }
  })
}

const {
  overview: checklistOverview,
  homeSummary: checklistSummary,
  hydrated: checklistHydrated
} = useFreshmanChecklist()

const stageRows = computed(() => {
  const order = ['before-arrival', 'arrival-day', 'first-week'] as const
  const stages = order
    .map(id => checklistOverview.value.stageProgress.find(progress => progress.stage.id === id))
    .filter((progress): progress is NonNullable<typeof progress> => Boolean(progress))
  const firstOpen = stages.findIndex(progress => progress.percent < 100)
  return stages.map((progress, index) => ({
    id: progress.stage.id,
    title: progress.stage.title,
    desc: progress.stage.description,
    count: `${progress.completedCount}/${progress.totalCount}`,
    state: progress.percent >= 100
      ? 'is-done'
      : index === firstOpen
        ? 'is-now'
        : 'is-todo'
  }))
})

const leadTitle = computed(() => checklistOverview.value.nextItem?.title ?? '清单已全部完成')
const leadMeta = computed(() => {
  const next = checklistOverview.value.nextItem
  if (!next) return '有新的报到安排时会出现在这里'
  const stage = checklistOverview.value.stageProgress
    .find(progress => progress.stage.id === next.stageId)
  return `${stage?.stage.label ?? '新生清单'} · 还剩 ${checklistOverview.value.remainingCount} 项`
})

const stageDoneLabel = computed(() => {
  const done = stageRows.value.filter(stage => stage.state === 'is-done').length
  return `${done}/${stageRows.value.length} 完成`
})

const checklistProgressPercent = computed(() => Math.min(100, Math.max(0, Math.round(checklistOverview.value.percent ?? 0))))

const noticeLabel = computed(() => (
  noticeRows.value.length ? `${noticeRows.value.length} 条` : '更多'
))

const noticeRows = computed(() => {
  if (homeSignalEvents.value.length) {
    return homeSignalEvents.value.map(event => ({
      id: `signal-${event.id}`,
      title: event.title,
      meta: `${event.category} · ${event.sourceCount} 个来源`,
      tail: signalRelativeTime(event.lastSeenAt),
      to: `/hot/${event.slug}`
    }))
  }
  return homeGuides.value.map(guide => ({
    id: `guide-${guide.slug}`,
    title: guide.title,
    meta: guide.summary,
    tail: '指南',
    to: `/guides/${guide.slug}`
  }))
})
</script>

<template>
  <div class="mhome">
    <HomeCompactWechatGuide v-if="activeHomeMode === 'compact'" />

    <ClientOnly>
      <IntroOverlay
        v-if="activeHomeMode === 'full' && showIntro"
        :force="forceIntro"
        @complete="onIntroComplete"
      />
    </ClientOnly>

    <div
      v-show="activeHomeMode === 'full'"
      class="mhome__shell"
    >
      <header class="mhome__bar">
        <p class="mhome__brand">
          迎新指南<span>学生整理 · 非官方</span>
        </p>
        <NuxtLink
          :to="isAuthenticated ? '/me' : '/login'"
          class="mhome__menu mhome__account"
          :aria-label="isAuthenticated ? '个人中心' : '登录'"
        >
          <UIcon
            name="i-lucide-user-round"
            aria-hidden="true"
          />
        </NuxtLink>
        <ThemeModeToggle />
        <button
          type="button"
          class="mhome__menu"
          :aria-expanded="menuOpen"
          aria-controls="mhome-menu"
          :aria-label="menuOpen ? '收起菜单' : '打开菜单'"
          @click="menuOpen = !menuOpen"
        >
          <UIcon
            name="i-lucide-menu"
            aria-hidden="true"
          />
        </button>
      </header>

      <Transition name="mhome-nav">
        <nav
          v-if="menuOpen"
          id="mhome-menu"
          class="mhome__nav"
          aria-label="站点导航"
        >
          <NuxtLink
            v-for="item in menuLinks"
            :key="item.to"
            :to="item.to"
            class="mhome__navlink"
            @click="menuOpen = false"
          >
            {{ item.label }}
          </NuxtLink>
        </nav>
      </Transition>

      <div class="mhome__scroll">
        <div class="mhome__page">
          <GlassShell
            class="mhome__search"
            tone="medium"
          >
            <MobileSearchBar
              v-model="placeQuery"
              variant="home"
              placeholder="搜索地点、办事、指南"
              @submit="searchSite"
            />
          </GlassShell>

          <div class="mhome__hero">
            <div class="mhome__hero-main">
              <h1 class="mhome__title">
                今天先办三件事
              </h1>
              <p class="mhome__meta">
                <b>{{ checklistSummary.remainingCount }}</b> 项待办 ·
                <b>{{ homeActivities.length }}</b> 场活动 · {{ currentCohortLabel }}
              </p>
            </div>
            <NuxtLink
              to="/map"
              class="mhome__pulse"
              aria-label="进入校园地图查看实时叮叮车与定位"
            >
              <span class="mhome__pulse-top">
                <UIcon
                  name="i-lucide-compass"
                  class="mhome__pulse-icon"
                  aria-hidden="true"
                />
                <span class="mhome__pulse-k">校园脉搏</span>
                <UIcon
                  name="i-lucide-arrow-up-right"
                  class="mhome__pulse-arrow"
                  aria-hidden="true"
                />
              </span>
              <span class="mhome__pulse-title">叮叮车 · 地图</span>
              <span class="mhome__pulse-meta">
                报到进度 <em>{{ checklistProgressPercent }}%</em>
              </span>
              <span
                class="mhome__pulse-track"
                aria-hidden="true"
              >
                <span
                  class="mhome__pulse-fill"
                  :style="{ width: `${checklistProgressPercent}%` }"
                />
              </span>
            </NuxtLink>
          </div>

          <NuxtLink
            class="mhome__lead"
            to="/checklist"
          >
            <span class="mhome__lead-k">今日必办</span>
            <span class="mhome__lead-body">
              <span class="mhome__lead-title">{{ leadTitle }}</span>
              <span class="mhome__lead-meta">{{ leadMeta }}</span>
            </span>
            <UIcon
              name="i-lucide-chevron-right"
              class="mhome__lead-chevron"
              aria-hidden="true"
            />
          </NuxtLink>

          <MobileSectionHead
            class="mhome__head"
            caps
            title="进度"
            :action-label="stageDoneLabel"
            @action="navigateTo('/checklist')"
          />
          <ol class="mhome__steps">
            <li
              v-for="stage in stageRows"
              :key="stage.id"
              class="mhome__step"
              :class="stage.state"
            >
              <span
                class="mhome__dot"
                aria-hidden="true"
              />
              <span class="mhome__step-t">{{ stage.title }}<em>{{ stage.count }}</em></span>
              <span class="mhome__step-s">{{ stage.desc }}</span>
            </li>
          </ol>

          <MobileSectionHead
            class="mhome__head mhome__head--today"
            caps
            title="今天"
            action-label="全部活动"
            @action="navigateTo('/activities')"
          />
          <div class="mhome__rail">
            <article
              v-for="(item, index) in homeActivities"
              :key="item.id"
              class="mhome__card"
              :class="{
                'is-today': isActivityStartingToday(item.startsAt),
                'mhome__card--lead': index === 0
              }"
            >
              <NuxtLink
                class="mhome__card-link"
                :to="`/activities/${item.slug}`"
              >
                <span class="mhome__card-tag">{{ item.organization?.title ?? '校园活动' }}</span>
                <span class="mhome__card-title">{{ item.title }}</span>
                <span class="mhome__card-meta">{{ activityMeta(item) }}</span>
                <span class="mhome__card-num">{{ activityTime(item.startsAt) }}</span>
              </NuxtLink>
              <NuxtLink
                v-if="index === 0 && item.place"
                class="mhome__card-map"
                :to="`/map?place=${encodeURIComponent(item.place.slug)}`"
              >
                <UIcon
                  name="i-lucide-map-pin"
                  class="mhome__card-map-icon"
                  aria-hidden="true"
                />
                <span>{{ item.place.name }} · 地图直达</span>
              </NuxtLink>
            </article>
            <p
              v-if="!homeActivities.length"
              class="mhome__empty"
            >
              今天暂无活动安排
            </p>
          </div>

          <MobileSectionHead
            class="mhome__head mhome__head--notice"
            caps
            title="公告"
            :action-label="noticeLabel"
            @action="navigateTo('/hot')"
          />
          <ul class="mhome__rows">
            <li
              v-for="row in noticeRows"
              :key="row.id"
            >
              <MobileRowTile
                :title="row.title"
                :meta="row.meta"
                :to="row.to"
              >
                <template #trailing>
                  <span class="mhome__row-tail">{{ row.tail }}</span>
                </template>
              </MobileRowTile>
            </li>
            <li
              v-if="!noticeRows.length"
              class="mhome__empty"
            >
              暂无公告
            </li>
          </ul>

          <p
            v-if="!checklistHydrated"
            class="mhome__hint"
          >
            清单进度保存在本机，只在本设备显示。
          </p>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mhome__shell {
  position: fixed;
  inset: 0;
  padding-top: env(safe-area-inset-top, 0px);
  z-index: 40;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--page-bg);
  color: var(--ink);
}

.mhome__bar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  height: 44px;
  padding: 0 16px;
}

.mhome__brand {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0 auto 0 0;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: -0.2px;
}

.mhome__brand span {
  color: var(--muted-ink);
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0;
}

.mhome__menu {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  margin-right: -8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ink);
  opacity: 0.75;
  font-size: 20px;
  transition: background-color var(--motion-quick) var(--ease-standard);
}

.mhome__menu:active {
  background: var(--press-bg);
}

.mhome__menu:focus-visible,
.mhome__navlink:focus-visible,
.mhome__lead:focus-visible,
.mhome__pulse:focus-visible,
.mhome__card-link:focus-visible,
.mhome__card-map:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

.mhome__nav {
  position: absolute;
  top: 88px;
  right: 12px;
  z-index: 5;
  display: grid;
  min-width: 168px;
  padding: 6px;
  border: 1px solid color-mix(in oklab, var(--ink) 14%, transparent);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: 0 12px 32px color-mix(in oklab, var(--ink) 12%, transparent);
  transform-origin: top right;
}

.mhome__navlink {
  display: flex;
  align-items: center;
  min-height: 44px;
  padding: 0 12px;
  border-radius: 9px;
  color: var(--ink);
  font-size: 14px;
  text-decoration: none;
  transition: background-color var(--motion-quick) var(--ease-standard);
}

.mhome__navlink:active {
  background: var(--press-bg);
}

.mhome__account {
  margin-right: 0;
  text-decoration: none;
}

@media (prefers-reduced-motion: no-preference) {
  .mhome-nav-enter-active { animation: mhome-nav-in var(--motion-medium) var(--ease-spring) both; }
  .mhome-nav-leave-active { animation: mhome-nav-out var(--motion-fast) var(--ease-standard) both; }
}

@media (prefers-reduced-motion: reduce) {
  .mhome-nav-enter-active { animation: mhome-nav-fade-in var(--motion-quick) linear both; }
  .mhome-nav-leave-active { animation: mhome-nav-fade-out var(--motion-quick) linear both; }
}

@keyframes mhome-nav-in {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
}

@keyframes mhome-nav-out {
  to {
    opacity: 0;
    transform: translateY(-4px);
  }
}

@keyframes mhome-nav-fade-in {
  from { opacity: 0; }
}

@keyframes mhome-nav-fade-out {
  to { opacity: 0; }
}

.mhome__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-bottom: 84px;
  scrollbar-width: none;
}

.mhome__scroll::-webkit-scrollbar {
  display: none;
}

.mhome__page {
  padding: 0 16px;
}

/* 搜索卡按 §7.1 用块 6 的 GlassShell（medium 档）挂载：材质与 rim 由组件给，外投影按视觉稿 .gx 的 0 10px 30px 24% 留在页面上。 */
.mhome__search {
  margin: 2px 0 0;
  border-radius: 12px;
  box-shadow: 0 10px 30px color-mix(in oklab, var(--ink) 24%, transparent);
  animation: mhome-rise var(--motion-medium) var(--ease-standard) both;
}

.mhome__search :deep(.mobile-search[data-variant='home']) {
  padding: 0 14px;
  border: 0;
  background: transparent;
  box-shadow: none;
}

.mhome__hero {
  display: grid;
  grid-template-columns: minmax(0, 1.32fr) minmax(0, 1fr);
  gap: 10px;
  align-items: stretch;
  margin-top: 14px;
}

.mhome__hero-main {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
}

.mhome__title {
  margin: 0;
  font-size: 25px;
  font-weight: 700;
  line-height: 31px;
  letter-spacing: -0.8px;
  animation: mhome-rise var(--motion-medium) var(--ease-standard) both;
}

.mhome__meta {
  margin: 6px 0 0;
  color: var(--muted-ink);
  font-size: 12px;
  line-height: 17px;
  animation: mhome-rise var(--motion-medium) var(--ease-standard) both;
  animation-delay: var(--stagger-1);
}

.mhome__meta b {
  color: var(--ink);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.mhome__pulse {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
  padding: 10px 11px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background:
    radial-gradient(circle at 100% 0%, color-mix(in srgb, var(--bus-accent) 12%, transparent), transparent 64%),
    var(--surface);
  color: var(--ink);
  text-decoration: none;
  animation: mhome-rise var(--motion-medium) var(--ease-standard) var(--stagger-1) both;
  transition:
    background-color var(--motion-quick) var(--ease-standard),
    transform var(--motion-quick) var(--ease-standard);
}

.mhome__pulse:active {
  background: var(--press-bg);
  transform: scale(var(--motion-press-scale));
}

.mhome__pulse-top {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--muted-ink);
  font-size: 10px;
  font-weight: 600;
}

.mhome__pulse-icon {
  flex: none;
  width: 13px;
  height: 13px;
  color: var(--bus-accent);
}

.mhome__pulse-k {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mhome__pulse-arrow {
  flex: none;
  width: 13px;
  height: 13px;
  margin-left: auto;
  opacity: 0.6;
}

.mhome__pulse-title {
  overflow: hidden;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -0.2px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mhome__pulse-meta {
  color: var(--muted-ink);
  font-size: 11px;
  line-height: 1.3;
}

.mhome__pulse-meta em {
  color: var(--ink);
  font-style: normal;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.mhome__pulse-track {
  display: block;
  height: 3px;
  margin-top: 2px;
  overflow: hidden;
  border-radius: 99px;
  background: color-mix(in srgb, var(--ink) 10%, transparent);
}

.mhome__pulse-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--color-green-500);
}

.mhome__lead {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-top: 16px;
  padding: 12px 0 14px;
  border-top: 1px solid color-mix(in oklab, var(--ink) 14%, transparent);
  border-bottom: 1px solid var(--line);
  color: var(--ink);
  text-decoration: none;
  animation: mhome-rise var(--motion-medium) var(--ease-standard) both;
  animation-delay: calc(var(--stagger-1) * 2);
}

.mhome__lead {
  transition: background-color var(--motion-quick) var(--ease-standard);
}

.mhome__lead:active {
  background: var(--press-bg);
}

.mhome__lead-k {
  flex: none;
  width: 52px;
  padding-top: 3px;
  color: var(--accent-warm);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.6px;
}

.mhome__lead-body {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
}

.mhome__lead-title {
  overflow: hidden;
  font-size: 17px;
  font-weight: 600;
  line-height: 23px;
  letter-spacing: -0.2px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mhome__lead-meta {
  margin-top: 3px;
  overflow: hidden;
  color: var(--muted-ink);
  font-size: 12px;
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mhome__lead-chevron {
  flex: none;
  width: 18px;
  height: 18px;
  margin-top: 2px;
  margin-left: auto;
  color: var(--muted-ink);
  opacity: 0.5;
}

.mhome__head {
  margin: 14px 0 0;
}

.mhome__head--today {
  margin-top: 34px;
}

.mhome__head--notice {
  margin-top: 25px;
}

.mhome__head:not(.mhome__head--today, .mhome__head--notice) {
  margin-top: 19px;
}

.mhome__head :deep(.section-head__title) {
  font-weight: 700;
}

.mhome__steps {
  position: relative;
  margin: -4px 0 0;
  padding-left: 26px;
  animation: mhome-rise var(--motion-medium) var(--ease-standard) both;
  animation-delay: calc(var(--stagger-1) * 3);
  list-style: none;
}

.mhome__steps::before {
  position: absolute;
  top: 8px;
  bottom: 14px;
  left: 5px;
  width: 1px;
  background: color-mix(in oklab, var(--ink) 14%, transparent);
  content: '';
}

.mhome__step {
  position: relative;
  display: flex;
  flex-direction: column;
  padding-bottom: 12px;
}

.mhome__step:last-child {
  padding-bottom: 4px;
}

.mhome__dot {
  position: absolute;
  top: 5px;
  left: -25px;
  width: 9px;
  height: 9px;
  border: 1.5px solid color-mix(in oklab, var(--ink) 30%, transparent);
  border-radius: 50%;
  background: var(--page-bg);
}

.mhome__step.is-done .mhome__dot {
  border-color: var(--ink);
  background: var(--ink);
}

/* M4：当前项暖橙光晕由 0 渐到 3px、30% 混色，200ms 延迟 120ms 落位。 */
.mhome__step.is-now .mhome__dot {
  border-color: var(--accent-warm);
  background: var(--accent-warm);
  animation: mhome-glow var(--motion-base) var(--ease-standard) var(--motion-delay) both;
}

@keyframes mhome-glow {
  from {
    box-shadow: 0 0 0 color-mix(in oklab, var(--accent-warm) 0%, transparent);
  }

  to {
    box-shadow: 0 0 3px color-mix(in oklab, var(--accent-warm) 30%, transparent);
  }
}

.mhome__step-t {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: -0.1px;
}

.mhome__step-t em {
  color: var(--muted-ink);
  font-size: 11px;
  font-style: normal;
  font-weight: 500;
}

.mhome__step-s {
  margin-top: 2px;
  overflow: hidden;
  color: var(--muted-ink);
  font-size: 12px;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mhome__rail {
  display: flex;
  gap: 10px;
  margin-right: -16px;
  padding-right: 16px;
  padding-bottom: 2px;
  overflow-x: auto;
  scroll-snap-type: x proximity;
  scrollbar-width: none;
}

.mhome__rail::-webkit-scrollbar {
  display: none;
}

.mhome__card {
  display: flex;
  flex: 0 0 152px;
  flex-direction: column;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  color: var(--ink);
  scroll-snap-align: start;
  animation: mhome-rise var(--motion-medium) var(--ease-standard) both;
  transition:
    background-color var(--motion-quick) var(--ease-standard),
    transform var(--motion-quick) var(--ease-standard);
}

.mhome__card--lead {
  flex: 0 0 216px;
  background:
    radial-gradient(circle at 100% 0%, color-mix(in srgb, var(--accent-warm) 10%, transparent), transparent 62%),
    var(--surface);
}

.mhome__card-link {
  display: flex;
  flex: 1;
  flex-direction: column;
  padding: 11px 12px;
  border-radius: 13px;
  color: inherit;
  text-decoration: none;
}

.mhome__card:nth-child(2) {
  animation-delay: var(--stagger-1);
}

.mhome__card:nth-child(3) {
  animation-delay: calc(var(--stagger-1) * 2);
}

.mhome__card:active {
  background: var(--press-bg);
  transform: scale(var(--motion-press-scale));
}

.mhome__card-tag {
  overflow: hidden;
  color: var(--muted-ink);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.6px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mhome__card-title {
  display: -webkit-box;
  margin-top: 5px;
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: -0.15px;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.mhome__card--lead .mhome__card-title {
  font-size: 15px;
}

.mhome__card-meta {
  margin-top: 3px;
  overflow: hidden;
  color: var(--muted-ink);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mhome__card-num {
  margin-top: auto;
  padding-top: 8px;
  font-size: 18px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.4px;
}

.mhome__card--lead .mhome__card-num {
  font-size: 22px;
  letter-spacing: -0.6px;
}

.mhome__card-map {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 0 10px 10px;
  padding: 5px 8px;
  border-radius: 9px;
  background: var(--surface-sunken);
  color: var(--ink);
  font-size: 11px;
  font-weight: 600;
  text-decoration: none;
  transition: background-color var(--motion-quick) var(--ease-standard);
}

.mhome__card-map span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mhome__card-map:active {
  background: var(--press-bg);
}

.mhome__card-map-icon {
  flex: none;
  width: 12px;
  height: 12px;
  color: var(--accent-warm);
}

.mhome__card.is-today .mhome__card-tag {
  color: var(--bus-accent);
}

.mhome__rows {
  margin: 0;
  padding: 0;
  border-top: 1px solid var(--line);
  list-style: none;
}

.mhome__row-tail {
  flex: none;
  color: var(--muted-ink);
  font-size: 11px;
}

.mhome__empty {
  margin: 0;
  padding: 14px 0;
  color: var(--muted-ink);
  font-size: 12px;
}

.mhome__hint {
  margin: 18px 0 0;
  color: var(--muted-ink);
  font-size: 11px;
}

@keyframes mhome-rise {
  from {
    opacity: 0;
    transform: translateY(var(--motion-rise));
  }

  to {
    opacity: 1;
    transform: none;
  }
}

/* 降级只去掉位移与缩放，保留 120ms 淡入（§6 要求可读性不退化）。 */
@media (prefers-reduced-motion: reduce) {
  .mhome__search,
  .mhome__title,
  .mhome__meta,
  .mhome__pulse,
  .mhome__lead,
  .mhome__card,
  .mhome__steps {
    /* main.css 的 * { animation-duration: .01ms !important } 会吃掉 shorthand，这里按 token 再钉一次。 */
    animation: mhome-fade var(--motion-quick) linear both;
    animation-duration: var(--motion-quick) !important;
  }
}

@keyframes mhome-fade {
  from {
    opacity: 0;
  }

  to {
    opacity: 1;
  }
}

@media (width < 768px) {
  :global(body.is-mobile-shell > div > div > header),
  :global(body.is-mobile-shell > div > div > div.text-center.text-xs),
  :global(body.is-mobile-shell > div > div > footer) {
    display: none;
  }
}

@media (width >= 768px) {
  .mhome__shell {
    position: static;
    display: block;
    overflow: visible;
  }

  .mhome__bar {
    display: none;
  }

  .mhome__nav {
    display: none;
  }

  .mhome__scroll {
    padding-bottom: 0;
    overflow: visible;
  }

  .mhome__page {
    max-width: 640px;
    margin: 0 auto;
    padding: 8px 16px 32px;
  }
}
</style>
