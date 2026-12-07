<script setup lang="ts">
import { freshmanGuides } from '~~/data/seeds/public-content'
import { canUseStaticContentKindFallback, mergePublicGuides } from '~/utils/public-catalog'
import {
  filterGuideListItems,
  guideListCategories,
  guideListFallbackMessages,
  guideListMessages
} from '~~/app/utils/guide-list-presentation'
import GlassShell from '~/components/mobile/GlassShell.vue'

const { isAuthenticated } = useUserSession()

useSeoMeta({
  title: '新生指南',
  description: '本科与专升本新生的报到、校园地图、校园一卡通、校园网、学习图书馆、安全医疗、快递外卖及社团指南。'
})

// 移动端生活页自带 44px 顶栏，窄屏下隐藏布局顶栏与页脚。
useHead({
  bodyAttrs: { class: 'is-mobile-shell' }
})

const query = ref('')
const activeCategory = ref<string>('all')
const { data: publicGuideResponse, error: publicGuideError, refresh } = await usePublicGuideList()

const allowStaticFallback = computed(() => !publicGuideError.value
  && canUseStaticContentKindFallback(publicGuideResponse.value, 'guide'))

const guides = computed(() => mergePublicGuides(
  freshmanGuides,
  publicGuideResponse.value?.items ?? [],
  allowStaticFallback.value
))

/** M7：每片 60ms，只给首屏前四片排队，其余直接落位。 */
const tileDelay = computed(() => {
  const delays = new Map<string, string>()
  let index = 0
  for (const group of groups.value) {
    for (const item of group.items) {
      delays.set(item.slug, index < 4 ? `calc(var(--stagger-2, 60ms) * ${index})` : '0ms')
      index += 1
    }
  }
  return delays
})

const groupAccentMap: Record<string, 'neutral' | 'warm' | 'blue' | 'green'> = {
  arrival: 'green',
  campus: 'blue',
  life: 'warm',
  community: 'neutral'
}

const allGroups = computed(() => guideListCategories
  .filter(category => category.id !== 'all')
  .map((category) => {
    const items = filterGuideListItems(guides.value, {
      query: query.value,
      category: category.id
    })
    return {
      id: category.id,
      label: category.label,
      icon: category.icon,
      accent: groupAccentMap[category.id] ?? 'neutral',
      count: items.length,
      items: items.slice(0, 8).map(item => ({
        id: item.slug,
        slug: item.slug,
        title: item.title,
        meta: item.summary,
        icon: category.icon,
        to: `/guides/${item.slug}`
      }))
    }
  })
  .filter(group => group.count > 0))

const effectiveCategory = computed(() => (
  activeCategory.value !== 'all' && allGroups.value.some(group => group.id === activeCategory.value)
    ? activeCategory.value
    : 'all'
))

const groups = computed(() => (
  effectiveCategory.value === 'all'
    ? allGroups.value
    : allGroups.value.filter(group => group.id === effectiveCategory.value)
))

function selectCategory(id: string): void {
  activeCategory.value = effectiveCategory.value === id && id !== 'all' ? 'all' : id
}
</script>

<template>
  <div class="mgal">
    <div class="mgal__shell">
      <header class="mgal__bar">
        <p class="mgal__brand">
          迎新指南<span>学生整理 · 非官方</span>
        </p>
        <NuxtLink
          :to="isAuthenticated ? '/me' : '/login'"
          class="mgal__menu mgal__account"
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
          class="mgal__menu"
          aria-label="返回首页"
          @click="navigateTo('/')"
        >
          <UIcon
            name="i-lucide-house"
            aria-hidden="true"
          />
        </button>
      </header>

      <div class="mgal__scroll">
        <div class="mgal__page">
          <h1 class="mgal__title">
            生活
          </h1>
          <p class="mgal__sub">
            吃住行 · 学生实地整理
          </p>

          <div class="mgal__bar-sticky">
            <GlassShell
              class="mgal__glass"
              tone="strong"
            >
              <MobileSearchBar
                v-model="query"
                variant="guides"
                sticky
                placeholder="搜索食堂、洗衣房、校车"
              />
            </GlassShell>

            <nav
              v-if="allGroups.length > 1 || activeCategory !== 'all'"
              class="mgal__jump"
              aria-label="按指南分组筛选"
            >
              <button
                type="button"
                class="mgal__chip"
                :class="{ 'is-active': effectiveCategory === 'all' }"
                :aria-pressed="effectiveCategory === 'all'"
                @click="selectCategory('all')"
              >
                全部
              </button>
              <button
                v-for="group in allGroups"
                :key="group.id"
                type="button"
                class="mgal__chip"
                :class="{ 'is-active': effectiveCategory === group.id }"
                :aria-pressed="effectiveCategory === group.id"
                @click="selectCategory(group.id)"
              >
                <UIcon
                  :name="group.icon"
                  class="mgal__chip-icon"
                  aria-hidden="true"
                />
                <span>{{ group.label }}</span>
                <em>{{ group.count }}</em>
              </button>
            </nav>
          </div>

          <div
            v-if="publicGuideError"
            class="mgal__notice"
            role="alert"
          >
            <p class="mgal__notice-title">
              指南暂时没有显示出来
            </p>
            <p class="mgal__notice-text">
              {{ guideListFallbackMessages.serviceUnavailable }}
            </p>
            <button
              type="button"
              class="mgal__retry"
              @click="refresh()"
            >
              重新试一次
            </button>
          </div>

          <div
            v-if="groups.length"
            class="mgal__grid"
          >
            <template
              v-for="group in groups"
              :key="group.id"
            >
              <p
                :id="`guide-group-${group.id}`"
                class="mgal__group-label"
              >
                <b>{{ group.label }}</b>
                <i>{{ group.count }} 处</i>
              </p>
              <MobileGalleryTile
                v-for="(item, itemIndex) in group.items"
                :key="item.slug"
                :title="item.title"
                :meta="item.meta"
                :icon="item.icon"
                :to="item.to"
                :featured="itemIndex === 0"
                :accent="group.accent"
                :style="{ animationDelay: tileDelay.get(item.slug) }"
              />
            </template>
          </div>

          <p
            v-else
            class="mgal__empty"
          >
            {{ query.trim() ? guideListMessages.emptyMatchTitle : '还没有整理好的指南' }}
          </p>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mgal__shell {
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

.mgal__bar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  height: 44px;
  padding: 0 16px;
}

.mgal__brand {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0 auto 0 0;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: -0.2px;
}

.mgal__brand span {
  color: var(--muted-ink);
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0;
}

.mgal__menu {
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
  font-size: 20px;
  opacity: 0.75;
}

.mgal__account {
  margin-right: 0;
  text-decoration: none;
}

.mgal__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-bottom: 84px;
  scrollbar-width: none;
}

.mgal__scroll::-webkit-scrollbar {
  display: none;
}

.mgal__page {
  padding: 0 12px;
}

.mgal__title {
  margin: -1px 0 0;
  padding: 0 4px;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.6px;
  animation: mgal-rise var(--motion-medium, 240ms) var(--ease-standard, ease) both;
}

.mgal__sub {
  margin: 1px 0 0;
  padding: 0 4px;
  color: var(--muted-ink);
  font-size: 12px;
  animation: mgal-rise var(--motion-medium, 240ms) var(--ease-standard, ease) both;
  animation-delay: var(--stagger-1, 40ms);
}

/* 搜索胶囊吸顶，下方用 page-bg 渐隐收口。 */
.mgal__bar-sticky {
  /* M1：搜索与标题同组进场（0ms）。 */
  animation: mgal-rise var(--motion-medium, 240ms) var(--ease-standard, ease) both;
  position: sticky;
  top: 0;
  z-index: 5;
  margin-top: 8px;
  padding: 0 4px 10px;
  background: linear-gradient(var(--page-bg) 72%, transparent);
}

/* §5.3：胶囊外壳是玻璃，本体仍是不透明 --surface。 */
.mgal__glass {
  display: block;
  border-radius: 999px;
}

/* 共用件 guides 阴影取 var(--ink)，暗色会成白晕；页面覆盖成黑 6%。 */
.mgal__glass :deep(.mobile-search[data-variant='guides']) {
  box-shadow: 0 6px 16px rgb(0 0 0 / 6%);
}

.mgal__jump {
  display: flex;
  gap: 6px;
  margin-top: 8px;
  padding-bottom: 2px;
  overflow-x: auto;
  scroll-snap-type: x proximity;
  scrollbar-width: none;
}

.mgal__jump::-webkit-scrollbar {
  display: none;
}

.mgal__chip {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  min-height: 34px;
  padding: 0 11px;
  border: 1px solid var(--line);
  border-radius: 99px;
  background: var(--surface);
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  scroll-snap-align: start;
  transition:
    background-color var(--motion-quick, 120ms) linear,
    transform var(--motion-quick, 120ms) var(--ease-standard, ease);
}

.mgal__chip em {
  color: var(--muted-ink);
  font-size: 11px;
  font-style: normal;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.mgal__chip-icon {
  width: 13px;
  height: 13px;
  opacity: 0.72;
}

.mgal__chip.is-active {
  border-color: transparent;
  background: var(--ink);
  color: var(--surface);
}

.mgal__chip.is-active em {
  color: color-mix(in srgb, var(--surface) 78%, transparent);
}

.mgal__chip:active {
  transform: scale(var(--motion-press-scale, 0.995));
}

.mgal__chip:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

.mgal__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  padding: 0 4px;
}

.mgal__group-label {
  /* M2：正文分组随进场错开 40ms。 */
  animation: mgal-rise var(--motion-medium, 240ms) var(--ease-standard, ease) calc(var(--stagger-1, 40ms) * 2) both;
  display: flex;
  grid-column: 1 / -1;
  align-items: baseline;
  gap: 8px;
  margin: 8px 0 0;
}

.mgal__group-label b {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 1.2px;
}

.mgal__group-label i {
  color: var(--muted-ink);
  font-size: 11px;
  font-style: normal;
}

.mgal__empty {
  margin: 0;
  padding: 18px 4px;
  color: var(--muted-ink);
  font-size: 12px;
}

.mgal__notice {
  margin-top: 16px;
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
}

.mgal__notice-title {
  margin: 0;
  color: var(--ink);
  font-size: 13px;
  font-weight: 600;
}

.mgal__notice-text {
  margin: 6px 0 0;
  color: var(--muted-ink);
  font-size: 12px;
  line-height: 1.6;
}

.mgal__retry {
  min-height: 44px;
  margin-top: 12px;
  padding: 0 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface-sunken);
  color: var(--ink);
  font-size: 12px;
}

@keyframes mgal-rise {
  from {
    opacity: 0;
    transform: translateY(var(--motion-rise, 8px));
  }

  to {
    opacity: 1;
    transform: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mgal__title,
  .mgal__sub,
  .mgal__bar-sticky,
  .mgal__group-label {
    animation: mgal-fade var(--motion-quick, 120ms) linear both;
    animation-duration: var(--motion-quick, 120ms) !important;
  }
}

@keyframes mgal-fade {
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
  .mgal__shell {
    position: static;
    display: block;
    overflow: visible;
  }

  .mgal__bar {
    display: none;
  }

  .mgal__scroll {
    padding-bottom: 0;
    overflow: visible;
  }

  .mgal__page {
    max-width: 720px;
    margin: 0 auto;
    padding: 8px 16px 32px;
  }
}
</style>
