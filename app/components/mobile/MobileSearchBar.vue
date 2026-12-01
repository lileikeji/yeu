<script setup lang="ts">
const props = withDefaults(defineProps<{
  modelValue?: string
  placeholder?: string
  variant?: 'home' | 'procedures' | 'guides'
  filterLabel?: string
  sticky?: boolean
}>(), {
  modelValue: '',
  placeholder: '搜索',
  variant: 'home',
  filterLabel: '筛选',
  sticky: false
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  'submit': [value: string]
  'filter': []
}>()

const value = computed({
  get: () => props.modelValue,
  set: (next: string) => emit('update:modelValue', next)
})

const isSticky = computed(() => props.sticky && props.variant === 'guides')

function onSubmit() {
  emit('submit', props.modelValue)
}
</script>

<template>
  <form
    class="mobile-search"
    :class="{ 'is-sticky': isSticky }"
    :data-variant="variant"
    role="search"
    @submit.prevent="onSubmit"
  >
    <span class="mobile-search__body">
      <UIcon
        name="i-lucide-search"
        class="mobile-search__icon"
        aria-hidden="true"
      />
      <input
        v-model="value"
        type="search"
        class="mobile-search__input"
        :placeholder="placeholder"
        :aria-label="placeholder"
        enterkeyhint="search"
        autocomplete="off"
      >
    </span>
    <button
      v-if="variant === 'procedures'"
      type="button"
      class="mobile-search__filter"
      :aria-label="filterLabel"
      @click="emit('filter')"
    >
      <UIcon
        name="i-lucide-sliders-horizontal"
        aria-hidden="true"
      />
    </button>
  </form>
</template>

<style scoped>
.mobile-search {
  display: flex;
  align-items: center;
  gap: 0;
  width: 100%;
  color: var(--ink);
}

/* 本体层：玻璃外壳（块 6 的 GlassShell）只包住 form，真正的输入底色与描边落在这里。
   --mobile-search-body-inset 由外壳按玻璃厚度改写，默认 0 与外层完全贴合。 */
.mobile-search__body {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-width: 0;
  height: 100%;
}

.mobile-search[data-variant='home'] {
  height: 38px;
  padding: 0 12px;
  border-radius: 12px;
  background: var(--surface-sunken);
}

.mobile-search[data-variant='procedures'] {
  gap: 10px;
  height: 48px;
  padding: 0;
  border: 0;
  border-radius: 14px;
  background: transparent;
}

.mobile-search[data-variant='procedures'] .mobile-search__body {
  margin: var(--mobile-search-body-inset, 0);
  padding: 0 0 0 14px;
  border: 1px solid color-mix(in oklab, var(--ink) 14%, transparent);
  border-radius: 14px;
  background: var(--surface);
}

.mobile-search[data-variant='guides'] {
  height: 42px;
  padding: 0;
  border: 0;
  border-radius: 99px;
  background: transparent;
  box-shadow: 0 6px 16px color-mix(in oklab, var(--ink) 6%, transparent);
}

.mobile-search[data-variant='guides'] .mobile-search__body {
  margin: var(--mobile-search-body-inset, 0);
  padding: 0 14px;
  border: 1px solid color-mix(in oklab, var(--ink) 14%, transparent);
  border-radius: inherit;
  background: var(--surface);
}

.mobile-search.is-sticky {
  position: sticky;
  top: 0;
  z-index: var(--z-overlay);
}

.mobile-search__icon {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--muted-ink);
}

.mobile-search__input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 13px;
  outline: none;
}

/* WCAG 2.4.7：键盘聚焦必须有可见指示；--ink 压 --surface / --surface-sunken 在四套 palette 与暗色下都远超 3:1。 */
.mobile-search__input:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
  border-radius: 6px;
}

.mobile-search__input::placeholder {
  color: var(--muted-ink);
}

.mobile-search__input::-webkit-search-cancel-button {
  display: none;
}

.mobile-search__filter {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  margin: 0;
  border: 0;
  border-radius: 14px;
  background: var(--ink);
  color: var(--surface);
  font-size: 18px;
}

.mobile-search__filter:active {
  background: color-mix(in oklab, var(--ink) 82%, var(--surface));
}
</style>
