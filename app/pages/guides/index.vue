<script setup lang="ts">
import { freshmanGuides } from '~~/data/seeds/public-content'
import { canUseStaticContentKindFallback, mergePublicGuides } from '~/utils/public-catalog'
import {
  filterGuideListItems,
  guideListCategories,
  guideListMessages
} from '~~/app/utils/guide-list-presentation'
import GlassShell from '~/components/mobile/GlassShell.vue'

useSeoMeta({
  title: '新生指南',
  description: '本科与专升本新生的报到、校园地图、校园一卡通、校园网、学习图书馆、安全医疗、快递外卖及社团指南。'
})

// 移动端生活页自带 44px 状态条 + 44px 顶栏，窄屏下隐藏布局顶栏与页脚。
useHead({
  bodyAttrs: { class: 'is-mobile-shell' }
})

const query = ref('')
const { data: publicGuideResponse, error: publicGuideError } = await usePublicGuideList()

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

const groups = computed(() => guideListCategories
  .filter(category => category.id !== 'all')
  .map((category) => {
    const items = filterGuideListItems(guides.value, {
      query: query.value,
      category: category.id
    })
    return {
      id: category.id,
      label: category.label,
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
</script>

<template>
  <div class="mgal">
    <div class="mgal__shell">
      <div
        class="mgal__status"
        aria-hidden="true"
      >
        <span>9:41</span>
        <span class="mgal__battery">
          <svg
            viewBox="0 0 26 12"
            width="26"
            height="12"
            fill="none"
          >
            <rect
              x="0.5"
              y="0.5"
              width="22"
              height="11"
              rx="3"
              stroke="currentColor"
              stroke-opacity="0.45"
            />
            <rect
              x="2"
              y="2"
              width="17"
              height="8"
              rx="1.8"
              fill="currentColor"
            />
            <path
              d="M24 4.2c1.3.4 1.3 3.2 0 3.6V4.2Z"
              fill="currentColor"
              fill-opacity="0.45"
            />
          </svg>
        </span>
      </div>

      <header class="mgal__bar">
        <p class="mgal__brand">
          迎新指南<span>学生整理 · 非官方</span>
        </p>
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
          </div>

          <div
            v-if="groups.length"
            class="mgal__grid"
          >
            <template
              v-for="group in groups"
              :key="group.id"
            >
              <p class="mgal__group-label">
                <b>{{ group.label }}</b>
                <i>{{ group.count }} 处</i>
              </p>
              <MobileGalleryTile
                v-for="item in group.items"
                :key="item.slug"
                :title="item.title"
                :meta="item.meta"
                :icon="item.icon"
                :to="item.to"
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
  z-index: 40;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--page-bg);
  color: var(--ink);
}

.mgal__status {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  height: 44px;
  padding: 0 22px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: -0.1px;
}

.mgal__battery {
  display: inline-flex;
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
  margin: 0;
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
  width: 32px;
  height: 32px;
  margin-right: -6px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ink);
  font-size: 20px;
  opacity: 0.75;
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

  .mgal__status,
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
