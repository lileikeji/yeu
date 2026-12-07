<script setup lang="ts">
import {
  filterProcedureListItems,
  procedureListAudienceOptions,
  procedureListDetailQuery,
  procedureListMessages,
  procedureListQuickEntries,
  procedureListStatePresentation,
  readLooseProcedureChecklistFromStorageText,
  resolveProcedureListCardProgress,
  type ProcedureListAudienceFilter
} from '~~/app/utils/procedure-list-presentation'
import { buildProcedureChecklistStorageKey } from '~~/app/utils/procedure-detail-presentation'
import GlassShell from '~/components/mobile/GlassShell.vue'

const { isAuthenticated } = useUserSession()

const { data, error, refresh } = await usePublicProcedureList()

useSeoMeta({
  title: '新生办事流程',
  description: '报到等事项的办理步骤、要带的材料、去哪儿办，以及现在就能准备的。'
})

// 移动端办事页自带 44px 顶栏，窄屏下隐藏布局顶栏与页脚。
useHead({
  bodyAttrs: { class: 'is-mobile-shell' }
})

const query = ref('')
const audience = ref<ProcedureListAudienceFilter>('all')
const filtersOpen = ref(false)
const scrolled = ref(false)

const procedures = computed(() => filterProcedureListItems(data.value?.items ?? [], {
  query: query.value,
  audience: audience.value
}))
const filtersActive = computed(() => Boolean(query.value.trim()) || audience.value !== 'all')

const checklistTick = ref(0)

function readChecklistForItem(item: {
  slug: string
  steps: ReadonlyArray<{ id: string }>
  materials: ReadonlyArray<{ id: string }>
}) {
  void checklistTick.value
  if (!import.meta.client) {
    return { stepIds: [] as string[], materialIds: [] as string[] }
  }
  try {
    const raw = window.localStorage.getItem(buildProcedureChecklistStorageKey(item.slug))
    return readLooseProcedureChecklistFromStorageText(
      raw,
      item.steps.map(step => step.id),
      item.materials.map(material => material.id)
    )
  } catch {
    return { stepIds: [] as string[], materialIds: [] as string[] }
  }
}

const stateOrder = ['confirmed', 'awaiting-notice', 'other'] as const

const groups = computed(() => {
  const buckets = new Map<string, typeof procedures.value>()
  for (const item of procedures.value) {
    const key = stateOrder.includes(item.informationState as typeof stateOrder[number])
      ? item.informationState
      : 'other'
    const list = buckets.get(key) ?? []
    list.push(item)
    buckets.set(key, list)
  }

  return stateOrder
    .filter(key => (buckets.get(key)?.length ?? 0) > 0)
    .map((key) => {
      const items = buckets.get(key) ?? []
      return {
        id: key,
        label: procedureListStatePresentation(key).label,
        meta: `${items.length} 项`,
        entries: items.map((item) => {
          const progress = resolveProcedureListCardProgress(item, readChecklistForItem(item))
          return {
            id: item.id,
            title: item.title,
            meta: [progress.stepLabel, progress.materialLabel].join(' · '),
            tail: progress.progressHint ?? undefined,
            to: {
              path: `/procedures/${item.slug}`,
              query: procedureListDetailQuery(audience.value)
            }
          }
        })
      }
    })
})

const defaultOpenId = computed(() => groups.value[0]?.id ?? '')

const tiles = computed(() => procedureListQuickEntries.slice(0, 4))

const workbenchProgress = computed(() => {
  let totalChecks = 0
  let doneChecks = 0
  let nextItem: { title: string, to: { path: string, query?: Record<string, string> } } | null = null

  for (const item of procedures.value) {
    const progress = resolveProcedureListCardProgress(item, readChecklistForItem(item))
    const itemTotal = progress.stepTotal + progress.materialTotal
    const itemDone = progress.stepDone + progress.materialDone
    totalChecks += itemTotal
    doneChecks += itemDone
    if (!nextItem && (itemTotal === 0 || itemDone < itemTotal)) {
      nextItem = {
        title: item.title,
        to: {
          path: `/procedures/${item.slug}`,
          query: procedureListDetailQuery(audience.value)
        }
      }
    }
  }

  const percent = totalChecks > 0 ? Math.min(100, Math.round((doneChecks / totalChecks) * 100)) : 0
  return {
    doneChecks,
    totalChecks,
    percent,
    nextItem
  }
})

function selectAudience(value: ProcedureListAudienceFilter): void {
  audience.value = value
}

function clearFilters(): void {
  query.value = ''
  audience.value = 'all'
}

/* 迟滞：收起后可视高度变矮会夹住 scrollTop，单阈值会来回抖。 */
function onScroll(event: Event): void {
  const top = (event.target as HTMLElement).scrollTop
  if (top > 24) {
    scrolled.value = true
  } else if (top < 8) {
    scrolled.value = false
  }
}

function onStorage(): void {
  checklistTick.value += 1
}

onMounted(() => {
  checklistTick.value += 1
  if (!import.meta.client) return
  window.addEventListener('storage', onStorage)
})

onBeforeUnmount(() => {
  window.removeEventListener('storage', onStorage)
})
</script>

<template>
  <div class="mpro">
    <div class="mpro__shell">
      <div class="mpro__barclip">
        <header
          class="mpro__bar"
          :class="{ 'is-collapsed': scrolled }"
          :inert="scrolled"
          :aria-hidden="scrolled ? 'true' : undefined"
        >
          <p class="mpro__brand">
            迎新指南<span>学生整理 · 非官方</span>
          </p>
          <NuxtLink
            :to="isAuthenticated ? '/me' : '/login'"
            class="mpro__menu mpro__account"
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
            class="mpro__menu"
            aria-label="返回首页"
            @click="navigateTo('/')"
          >
            <UIcon
              name="i-lucide-house"
              aria-hidden="true"
            />
          </button>
        </header>
      </div>

      <div
        class="mpro__scroll"
        @scroll.passive="onScroll"
      >
        <div class="mpro__page">
          <h1 class="mpro__title">
            办事
          </h1>
          <p class="mpro__sub">
            {{ procedures.length }} 项 · 按状态分组
          </p>

          <GlassShell
            class="mpro__search"
            tone="strong"
          >
            <MobileSearchBar
              v-model="query"
              variant="procedures"
              placeholder="搜索办事项目"
              filter-label="筛选办事人群"
              @filter="filtersOpen = !filtersOpen"
            />
          </GlassShell>

          <div
            v-if="filtersOpen || audience !== 'all'"
            class="mpro__chips"
            aria-label="适用人群"
          >
            <button
              v-for="option in procedureListAudienceOptions"
              :key="option.value"
              type="button"
              class="mpro__chip"
              :class="{ 'is-active': audience === option.value }"
              :aria-pressed="audience === option.value"
              @click="selectAudience(option.value)"
            >
              {{ option.label }}
            </button>
            <button
              v-if="filtersActive"
              type="button"
              class="mpro__chip is-ghost"
              @click="clearFilters"
            >
              清空
            </button>
          </div>

          <div
            v-if="workbenchProgress.totalChecks > 0"
            class="mpro__progress"
            aria-label="办理准备总进度"
          >
            <div class="mpro__progress-head">
              <span class="mpro__progress-label">
                {{ workbenchProgress.doneChecks > 0
                  ? `已准备 ${workbenchProgress.doneChecks}/${workbenchProgress.totalChecks} 项`
                  : `共 ${workbenchProgress.totalChecks} 项步骤与材料待勾选` }}
              </span>
              <span class="mpro__progress-pct">{{ workbenchProgress.percent }}%</span>
            </div>
            <div
              class="mpro__progress-track"
              aria-hidden="true"
            >
              <span
                class="mpro__progress-fill"
                :style="{ width: `${workbenchProgress.percent}%` }"
              />
            </div>
            <NuxtLink
              v-if="workbenchProgress.nextItem"
              :to="workbenchProgress.nextItem.to"
              class="mpro__progress-next"
            >
              <span>下一步建议 · {{ workbenchProgress.nextItem.title }}</span>
              <UIcon
                name="i-lucide-chevron-right"
                class="mpro__progress-chevron"
                aria-hidden="true"
              />
            </NuxtLink>
          </div>

          <nav
            class="mpro__tiles"
            aria-label="常找的办事入口"
          >
            <NuxtLink
              v-for="(entry, index) in tiles"
              :key="entry.to"
              :to="entry.to"
              class="mpro__tile"
              :class="{ 'is-accent': index === 3 }"
            >
              <UIcon
                :name="entry.icon"
                class="mpro__tile-icon"
                aria-hidden="true"
              />
              <span class="mpro__tile-text">{{ entry.label }}</span>
              <span
                v-if="index === 0"
                class="mpro__tile-badge"
              >高频首推</span>
            </NuxtLink>
          </nav>

          <div
            v-if="error"
            class="mpro__notice"
            role="alert"
          >
            <p class="mpro__notice-title">
              办事信息暂时没有显示出来
            </p>
            <p class="mpro__notice-text">
              {{ procedureListMessages.serviceUnavailable }}
            </p>
            <button
              type="button"
              class="mpro__retry"
              @click="refresh()"
            >
              重新试一次
            </button>
          </div>

          <template v-else>
            <MobileAccordionGroup
              v-if="groups.length"
              :key="`${query}|${audience}`"
              :groups="groups"
              :default-open-id="defaultOpenId"
            />
            <p
              v-else
              class="mpro__empty"
            >
              {{ filtersActive ? procedureListMessages.emptyMatch : procedureListMessages.emptyList }}
            </p>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mpro__shell {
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

/* M6：滚动超过 24px 收起顶栏，回顶时复现。顶栏落在 44px 的裁剪层里，只动 transform：
   收起时滑出裁剪层被裁掉，不会盖到状态条上，内容也不回流。 */
.mpro__barclip {
  position: absolute;
  top: env(safe-area-inset-top, 0px);
  right: 0;
  left: 0;
  z-index: 2;
  height: 44px;
  overflow: hidden;
}

.mpro__bar {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 44px;
  padding: 0 16px;
  background: var(--page-bg);
  transform: translateY(0);
  transition: transform var(--motion-fast, 160ms) var(--ease-standard, ease);
}

/* 收起走 200ms，展开走 160ms。 */
.mpro__bar.is-collapsed {
  transform: translateY(-100%);
  transition-duration: var(--motion-base, 200ms);
}

.mpro__brand {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0 auto 0 0;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: -0.2px;
}

.mpro__brand span {
  color: var(--muted-ink);
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0;
}

.mpro__menu {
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
}

.mpro__account {
  margin-right: 0;
  text-decoration: none;
}

.mpro__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-top: 44px;
  padding-bottom: 84px;
  scrollbar-width: none;
}

.mpro__scroll::-webkit-scrollbar {
  display: none;
}

.mpro__page {
  padding: 0 16px;
}

.mpro__title {
  margin: 2px 0 0;
  font-size: 22px;
  line-height: 26px;
  font-weight: 700;
  letter-spacing: -0.5px;
  animation: mpro-rise var(--motion-medium, 240ms) var(--ease-standard, ease) both;
}

.mpro__sub {
  margin: 3px 0 0;
  color: var(--muted-ink);
  font-size: 12px;
  animation: mpro-rise var(--motion-medium, 240ms) var(--ease-standard, ease) both;
  animation-delay: var(--stagger-1, 40ms);
}

.mpro__search {
  display: block;
  margin: 12px 0;
  border-radius: 14px;
  animation: mpro-rise var(--motion-medium, 240ms) var(--ease-standard, ease) both;
  animation-delay: calc(var(--stagger-1, 40ms) * 2);
}

.mpro__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 10px;
}

.mpro__chip {
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 99px;
  background: var(--surface);
  color: var(--muted-ink);
  font-size: 12px;
}

.mpro__chip.is-active {
  border-color: transparent;
  background: var(--ink);
  color: var(--surface);
}

.mpro__chip.is-ghost {
  background: transparent;
}

.mpro__progress {
  margin: 0 0 10px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  animation: mpro-rise var(--motion-medium, 240ms) var(--ease-standard, ease) calc(var(--stagger-1, 40ms) * 2) both;
}

.mpro__progress-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.mpro__progress-label {
  color: var(--muted-ink);
  font-size: 12px;
  font-weight: 500;
}

.mpro__progress-pct {
  color: var(--ink);
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.mpro__progress-track {
  height: 4px;
  margin-top: 7px;
  overflow: hidden;
  border-radius: 99px;
  background: color-mix(in srgb, var(--ink) 10%, transparent);
}

.mpro__progress-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--color-green-500);
  transition: width var(--motion-base, 200ms) var(--ease-standard, ease);
}

.mpro__progress-next {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--line);
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
}

.mpro__progress-next span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mpro__progress-chevron {
  flex: none;
  width: 14px;
  height: 14px;
  color: var(--muted-ink);
}

.mpro__progress-next:focus-visible,
.mpro__tile:focus-visible,
.mpro__chip:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

.mpro__tiles {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 8px;
}

.mpro__tile {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 5px;
  height: 56px;
  padding: 0 11px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
  transition:
    background-color var(--motion-quick, 120ms) linear,
    transform var(--motion-quick, 120ms) var(--ease-standard, ease);
}

.mpro__tile:first-child {
  grid-column: 1 / -1;
  flex-direction: row;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
  height: 58px;
  padding: 0 14px;
  border-color: color-mix(in srgb, var(--color-green-500) 22%, var(--line));
  background: color-mix(in srgb, var(--color-green-500) 7%, var(--surface));
  font-size: 14px;
}

.mpro__tile-text {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mpro__tile-badge {
  margin-left: auto;
  padding: 2px 8px;
  border-radius: 99px;
  background: var(--surface);
  color: var(--muted-ink);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.mpro__tile.is-accent {
  border-color: transparent;
  background: var(--bus-accent-soft);
  /* 暖橙压在 soft 底上只有 4.1–4.35:1，混 72% ink 拉到 ≈6:1。 */
  color: color-mix(in srgb, var(--bus-accent) 72%, var(--ink));
}

.mpro__tile:active {
  background: var(--press-bg);
  transform: scale(var(--motion-press-scale, 0.995));
}

.mpro__tile-icon {
  flex: none;
  width: 16px;
  height: 16px;
  opacity: 0.65;
}

.mpro__notice {
  margin-top: 16px;
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
}

.mpro__notice-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.mpro__notice-text {
  margin: 6px 0 0;
  color: var(--muted-ink);
  font-size: 12px;
}

.mpro__retry {
  min-height: 40px;
  margin-top: 12px;
  padding: 0 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface-sunken);
  color: var(--ink);
  font-size: 12px;
}

.mpro__empty {
  margin: 0;
  padding: 18px 0;
  color: var(--muted-ink);
  font-size: 12px;
}

@keyframes mpro-rise {
  from {
    opacity: 0;
    transform: translateY(var(--motion-rise, 8px));
  }

  to {
    opacity: 1;
    transform: none;
  }
}

@keyframes mpro-fade {
  from {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mpro__title,
  .mpro__sub,
  .mpro__search,
  .mpro__progress {
    animation: mpro-fade var(--motion-quick, 120ms) linear both;
    animation-duration: var(--motion-quick, 120ms) !important;
  }

  .mpro__bar,
  .mpro__progress-fill {
    transition: none;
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
  .mpro__shell {
    position: static;
    display: block;
    overflow: visible;
  }

  .mpro__barclip {
    display: none;
  }

  .mpro__scroll {
    padding-top: 0;
    padding-bottom: 0;
    overflow: visible;
  }

  .mpro__page {
    max-width: 640px;
    margin: 0 auto;
    padding: 8px 16px 32px;
  }
}
</style>
