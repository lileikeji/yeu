<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'

interface AccordionEntry {
  id: string
  title: string
  meta?: string
  tail?: string
  to?: RouteLocationRaw
}

interface AccordionGroupItem {
  id: string
  label: string
  meta?: string
  entries: AccordionEntry[]
}

const props = withDefaults(defineProps<{
  groups: AccordionGroupItem[]
  modelValue?: string[]
  defaultOpenId?: string
}>(), {
  modelValue: undefined,
  defaultOpenId: ''
})

const emit = defineEmits<{
  'update:modelValue': [value: string[]]
}>()

const innerOpen = ref<string[]>(props.defaultOpenId ? [props.defaultOpenId] : [])

const openIds = computed(() => props.modelValue ?? innerOpen.value)

function isOpen(id: string): boolean {
  return openIds.value.includes(id)
}

function toggle(id: string): void {
  const next = isOpen(id)
    ? openIds.value.filter(key => key !== id)
    : [...openIds.value, id]
  if (props.modelValue === undefined) innerOpen.value = next
  emit('update:modelValue', next)
}
</script>

<template>
  <div class="acc">
    <section
      v-for="group in groups"
      :key="group.id"
      class="acc__group"
      :class="{ 'is-open': isOpen(group.id) }"
    >
      <h3 class="acc__heading">
        <button
          type="button"
          class="acc__trigger"
          :aria-expanded="isOpen(group.id)"
          :aria-controls="`acc-panel-${group.id}`"
          @click="toggle(group.id)"
        >
          <span class="acc__label">{{ group.label }}</span>
          <span
            v-if="group.meta"
            class="acc__meta"
          >{{ group.meta }}</span>
          <UIcon
            name="i-lucide-chevron-down"
            class="acc__chevron"
            aria-hidden="true"
          />
        </button>
      </h3>

      <div
        :id="`acc-panel-${group.id}`"
        class="acc__panel"
        role="region"
        :aria-label="group.label"
        :inert="!isOpen(group.id)"
      >
        <div class="acc__clip">
          <ul class="acc__list">
            <li
              v-for="entry in group.entries"
              :key="entry.id"
              class="acc__item"
            >
              <NuxtLink
                v-if="entry.to"
                :to="entry.to"
                class="acc__link"
              >
                <span class="acc__body">
                  <span class="acc__title">{{ entry.title }}</span>
                  <span
                    v-if="entry.meta"
                    class="acc__desc"
                  >{{ entry.meta }}</span>
                </span>
                <span
                  v-if="entry.tail"
                  class="acc__tail"
                >{{ entry.tail }}</span>
                <UIcon
                  name="i-lucide-chevron-right"
                  class="acc__item-chevron"
                  aria-hidden="true"
                />
              </NuxtLink>
              <div
                v-else
                class="acc__link"
              >
                <span class="acc__body">
                  <span class="acc__title">{{ entry.title }}</span>
                  <span
                    v-if="entry.meta"
                    class="acc__desc"
                  >{{ entry.meta }}</span>
                </span>
                <span
                  v-if="entry.tail"
                  class="acc__tail"
                >{{ entry.tail }}</span>
              </div>
            </li>
          </ul>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.acc {
  border-top: 1px solid color-mix(in oklab, var(--ink) 14%, transparent);
}

.acc__group {
  border-bottom: 1px solid var(--line);
}

.acc__heading {
  margin: 0;
  font-size: inherit;
  font-weight: inherit;
}

/* 收起 46px / 展开 52px，两组都做成 44px 以上的触控目标。 */
.acc__trigger {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 46px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  text-align: left;
  transition: height var(--motion-normal, 220ms) var(--ease-standard, ease);
}

.acc__group.is-open .acc__trigger {
  height: 52px;
}

.acc__trigger:active {
  background: var(--press-bg);
}

.acc__label {
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.6px;
}

/* 收起组整行退成灰字，展开组回到正文色。 */
.acc__group:not(.is-open) .acc__label {
  color: var(--muted-ink);
}

.acc__meta {
  color: var(--muted-ink);
  font-size: 11px;
  font-weight: 500;
}

.acc__chevron {
  width: 16px;
  height: 16px;
  margin-left: auto;
  color: var(--muted-ink);
  opacity: 0.45;
  transition: transform var(--motion-normal, 220ms) var(--ease-standard, ease);
}

.acc__group.is-open .acc__chevron {
  transform: rotate(180deg);
}

/* M5：grid-template-rows 0fr ↔ 1fr，内容在展开后 60ms 淡入。 */
.acc__panel {
  display: grid;
  grid-template-rows: 0fr;
  /* motion.md §3：位移动画前先隔离布局，展开不会把下方行一起推着重排。 */
  contain: layout;
  transition: grid-template-rows var(--motion-normal, 220ms) var(--ease-standard, ease);
}

.acc__group.is-open .acc__panel {
  grid-template-rows: 1fr;
}

.acc__clip {
  min-height: 0;
  overflow: hidden;
}

.acc__list {
  margin: 0;
  padding: 0;
  list-style: none;
  opacity: 0;
  transition: opacity var(--motion-fast, 160ms) linear;
}

.acc__group.is-open .acc__list {
  opacity: 1;
  transition-delay: var(--stagger-2, 60ms);
}

/* 分隔线画在行盒内，避免 56 + 1 变成 57。 */
.acc__item {
  border: 0;
}

.acc__item:last-child .acc__link {
  box-shadow: none;
}

.acc__link {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 56px;
  box-shadow: inset 0 -1px 0 var(--line);
  padding: 8px 0 8px 2px;
  color: var(--ink);
  text-decoration: none;
}

.acc__link:active {
  background: var(--press-bg);
}

.acc__body {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.acc__title {
  overflow: hidden;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.acc__desc {
  overflow: hidden;
  color: var(--muted-ink);
  font-size: 12px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.acc__tail {
  flex: none;
  padding: 2px 7px;
  border-radius: 99px;
  background: var(--surface-sunken);
  color: var(--muted-ink);
  font-size: 10px;
  font-weight: 600;
}

.acc__item-chevron {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--muted-ink);
  opacity: 0.45;
}

@media (prefers-reduced-motion: reduce) {
  .acc__trigger,
  .acc__chevron,
  .acc__panel {
    transition: none;
  }

  /* 展开内容保留 120ms 淡入，时长用 !important 顶住全局 .01ms。 */
  .acc__list {
    transition: opacity var(--motion-quick, 120ms) linear;
    transition-duration: var(--motion-quick, 120ms) !important;
    /* 降级下延迟归零：否则展开后会先空白再淡入。 */
    transition-delay: 0s !important;
  }
}
</style>
