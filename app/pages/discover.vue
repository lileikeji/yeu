<script setup lang="ts">
import {
  buildDiscoverTaskPreview,
  discoverDirectoryEntries,
  discoverTaskPreviewLimit,
  discoverTaskEntries,
  discoverTrustEntries
} from '~~/app/utils/discover-presentation'

useSeoMeta({
  title: '更多服务',
  description: '按现在要做的事，进校园地图、报到、指南、部门、社团和周边。'
})

const tasksExpanded = ref(false)
const taskPreview = computed(() => buildDiscoverTaskPreview(discoverTaskEntries, tasksExpanded.value))
const visibleTaskEntries = computed(() => taskPreview.value.items)

function toggleTaskPreview(): void {
  tasksExpanded.value = !tasksExpanded.value
}
</script>

<template>
  <div class="mdisc">
    <header class="mdisc__header">
      <div class="page-shell mdisc__header-inner">
        <div class="mdisc__heading">
          <h1 class="mdisc__title">
            你现在想做什么
          </h1>
          <p class="mdisc__sub">
            按场景进地图、报到和常用入口
          </p>
        </div>
        <UButton
          to="/search"
          icon="i-lucide-search"
          size="md"
          class="justify-center min-h-11 min-w-11 shrink-0"
          aria-label="搜索全站"
        >
          <span class="hidden sm:inline">搜索全站</span>
        </UButton>
      </div>
    </header>

    <div class="page-shell mdisc__body">
      <section
        class="mdisc__hero"
        aria-label="核心任务入口"
      >
        <NuxtLink
          to="/map"
          class="mdisc__hero-card mdisc__hero-card--map"
        >
          <span class="mdisc__hero-icon mdisc__hero-icon--map">
            <UIcon
              name="i-lucide-map"
              class="size-5"
              aria-hidden="true"
            />
          </span>
          <span class="mdisc__hero-copy">
            <span class="mdisc__hero-title">校园地图</span>
            <span class="mdisc__hero-desc">找楼宇、宿舍与实时叮叮车</span>
          </span>
          <UIcon
            name="i-lucide-arrow-up-right"
            class="mdisc__hero-arrow"
            aria-hidden="true"
          />
        </NuxtLink>

        <NuxtLink
          to="/checklist"
          class="mdisc__hero-card mdisc__hero-card--checklist"
        >
          <span class="mdisc__hero-icon mdisc__hero-icon--checklist">
            <UIcon
              name="i-lucide-list-checks"
              class="size-5"
              aria-hidden="true"
            />
          </span>
          <span class="mdisc__hero-copy">
            <span class="mdisc__hero-title">报到清单</span>
            <span class="mdisc__hero-desc">按到校前后逐项勾选准备</span>
          </span>
          <UIcon
            name="i-lucide-arrow-up-right"
            class="mdisc__hero-arrow"
            aria-hidden="true"
          />
        </NuxtLink>
      </section>

      <section class="mdisc__section">
        <div class="mdisc__section-head">
          <h2 class="mdisc__section-title">
            开学最常用的入口
          </h2>
          <UButton
            v-if="discoverTaskEntries.length > discoverTaskPreviewLimit"
            :icon="tasksExpanded ? 'i-lucide-chevron-up' : 'i-lucide-layout-grid'"
            :label="tasksExpanded ? '收起' : `全部 ${discoverTaskEntries.length}`"
            color="neutral"
            variant="ghost"
            class="min-h-11 shrink-0"
            :aria-expanded="tasksExpanded"
            @click="toggleTaskPreview"
          />
        </div>

        <ul class="mdisc__list mdisc__list--tasks">
          <li
            v-for="entry in visibleTaskEntries"
            :key="entry.to"
          >
            <NuxtLink
              :to="entry.to"
              class="mdisc__row"
            >
              <span
                class="mdisc__row-icon"
                :class="entry.tone"
              >
                <UIcon
                  :name="entry.icon"
                  class="size-4"
                  aria-hidden="true"
                />
              </span>
              <span class="mdisc__row-body">
                <span class="mdisc__row-top">
                  <span class="mdisc__row-title">{{ entry.title }}</span>
                  <span class="mdisc__row-when">{{ entry.when }}</span>
                </span>
                <span class="mdisc__row-desc">{{ entry.description }}</span>
              </span>
              <UIcon
                name="i-lucide-chevron-right"
                class="mdisc__row-chevron"
                aria-hidden="true"
              />
            </NuxtLink>
          </li>
        </ul>
      </section>

      <section class="mdisc__section">
        <div class="mdisc__section-head">
          <h2 class="mdisc__section-title">
            按内容找
          </h2>
        </div>

        <ul class="mdisc__list mdisc__list--compact">
          <li
            v-for="entry in discoverDirectoryEntries"
            :key="entry.to"
          >
            <MobileRowTile
              :title="entry.title"
              :meta="entry.description"
              :to="entry.to"
            />
          </li>
        </ul>
      </section>

      <section class="mdisc__section">
        <div class="mdisc__section-head">
          <h2 class="mdisc__section-title">
            信息从哪来，哪里错了怎么说
          </h2>
        </div>

        <ul class="mdisc__list mdisc__list--compact">
          <li
            v-for="entry in discoverTrustEntries"
            :key="entry.to"
          >
            <MobileRowTile
              :title="entry.title"
              :meta="entry.description"
              :to="entry.to"
            />
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>

<style scoped>
.mdisc {
  color: var(--ink);
}

.mdisc__header {
  border-bottom: 1px solid var(--line);
  background: var(--surface);
}

.mdisc__header-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 12px;
  padding-bottom: 12px;
}

.mdisc__heading {
  min-width: 0;
}

.mdisc__title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: -0.5px;
}

.mdisc__sub {
  margin: 3px 0 0;
  color: var(--muted-ink);
  font-size: 12px;
  line-height: 1.4;
}

.mdisc__body {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding-top: 14px;
  padding-bottom: 28px;
}

.mdisc__hero {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.mdisc__hero-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 104px;
  padding: 13px 12px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
  color: var(--ink);
  text-decoration: none;
  transition:
    background-color var(--motion-quick, 120ms) linear,
    transform var(--dur-spring-snappy, 320ms) var(--ease-spring-snappy, cubic-bezier(0.22, 1, 0.36, 1));
}

.mdisc__hero-card--map {
  background:
    radial-gradient(circle at 100% 0%, color-mix(in srgb, var(--bus-accent) 13%, transparent), transparent 64%),
    var(--surface);
}

.mdisc__hero-card--checklist {
  background:
    radial-gradient(circle at 100% 0%, color-mix(in srgb, var(--color-green-500) 11%, transparent), transparent 64%),
    var(--surface);
}

.mdisc__hero-card:active {
  background: var(--press-bg);
  transform: scale(0.985);
}

.mdisc__hero-card:focus-visible,
.mdisc__row:focus-visible,
.mdisc__list :deep(.row-tile:focus-visible) {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

.mdisc__hero-icon {
  display: inline-grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
}

.mdisc__hero-icon--map {
  background: var(--bus-accent-soft);
  color: color-mix(in srgb, var(--bus-accent) 72%, var(--ink));
}

.mdisc__hero-icon--checklist {
  background: color-mix(in srgb, var(--color-green-500) 12%, var(--surface));
  color: var(--color-green-700);
}

.mdisc__hero-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.mdisc__hero-title {
  font-size: 15px;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -0.2px;
}

.mdisc__hero-desc {
  color: var(--muted-ink);
  font-size: 11px;
  line-height: 1.4;
}

.mdisc__hero-arrow {
  position: absolute;
  top: 12px;
  right: 12px;
  width: 16px;
  height: 16px;
  color: var(--muted-ink);
  opacity: 0.65;
}

.mdisc__section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 6px;
}

.mdisc__section-title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  letter-spacing: -0.25px;
}

.mdisc__list {
  margin: 0;
  padding: 0;
  border-top: 1px solid var(--line);
  list-style: none;
}

.mdisc__row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 58px;
  padding: 10px 2px;
  border-bottom: 1px solid var(--line);
  color: var(--ink);
  text-decoration: none;
  transition: background-color var(--motion-quick, 120ms) linear;
}

.mdisc__row:active {
  background: var(--press-bg);
}

.mdisc__row-icon {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
}

.mdisc__row-body {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.mdisc__row-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.mdisc__row-title {
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mdisc__row-when {
  flex: none;
  color: var(--muted-ink);
  font-size: 11px;
  font-weight: 500;
}

.mdisc__row-desc {
  overflow: hidden;
  color: var(--muted-ink);
  font-size: 12px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mdisc__row-chevron {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--muted-ink);
  opacity: 0.6;
}

@media (prefers-reduced-motion: reduce) {
  .mdisc__hero-card {
    transition: background-color var(--motion-quick, 120ms) linear;
  }

  .mdisc__hero-card:active {
    transform: none;
  }
}

@media (width >= 768px) {
  .mdisc__header-inner {
    padding-top: 18px;
    padding-bottom: 18px;
  }

  .mdisc__title {
    font-size: 28px;
  }

  .mdisc__hero {
    gap: 14px;
  }

  .mdisc__hero-card {
    flex-direction: row;
    align-items: center;
    min-height: 84px;
    padding: 16px 18px;
  }

  .mdisc__list {
    border-top: 0;
  }

  .mdisc__list--tasks {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 20px;
  }

  .mdisc__list--tasks > li:nth-child(-n + 2) {
    border-top: 1px solid var(--line);
  }

  .mdisc__list--compact {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    column-gap: 20px;
  }

  .mdisc__list--compact > li:nth-child(-n + 3) {
    border-top: 1px solid var(--line);
  }
}
</style>
