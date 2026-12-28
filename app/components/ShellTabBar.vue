<script setup lang="ts">
const GlassTabBar = useGlassControl('GlassTabBar')
const pendingKey = ref<string>()
let navigation = 0

interface ShellDockItem {
  to: string
  key: string
  label: string
  icon: string
}

const props = defineProps<{
  label: string
  compact?: boolean
  live?: boolean
  searchLabel?: string
  items: ShellDockItem[]
  activeKey?: string | null
}>()
const emit = defineEmits<{ search: [] }>()
const tabs = computed(() => props.items.map(item => ({ value: item.key, label: item.label })))

async function selectTab(key: string) {
  const target = props.items.find(item => item.key === key)
  if (!target) return
  const sequence = ++navigation
  pendingKey.value = key
  try {
    await navigateTo(target.to)
  } finally {
    if (sequence === navigation) pendingKey.value = undefined
  }
}

function selectFallback(event: MouseEvent, key: string): void {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  void selectTab(key)
}

// 重选当前栏目不触发更新事件。仅接受当前轨道内已聚焦的按钮，忽略拖动到其他标签的点击。
function reselectTab(event: MouseEvent): void {
  if (event.defaultPrevented || pendingKey.value || !props.activeKey) return
  if (!(event.target instanceof Element) || !(event.currentTarget instanceof HTMLElement)) return
  const track = event.target.closest('.bar-track')
  if (!track || track.closest('[inert]') || !event.currentTarget.contains(track)) return
  const current = track.querySelector('button[aria-current="page"]:focus')
  if (current && (event.target === track || current.contains(event.target))) selectTab(props.activeKey)
}
</script>

<template>
  <GlassTabBar
    v-if="GlassTabBar"
    inline
    lens="liquid"
    :mode="compact ? 'text' : 'both'"
    :items="tabs"
    :model-value="pendingKey ?? activeKey ?? null"
    :collapse-on-scroll="false"
    :label="label"
    :live="live"
    surface="liquid"
    :tint="0.85"
    :blur="3"
    :optics="{ shadow: 0.5, dark: { tint: 0.82 } }"
    :search-label="searchLabel"
    @update:model-value="selectTab"
    @click="reselectTab"
    @search="emit('search')"
  >
    <template #icon="{ index }">
      <UIcon
        :name="items[index]!.icon"
        class="size-5"
      />
    </template>
  </GlassTabBar>
  <nav
    v-else
    class="shell-dock-fallback"
    :aria-label="label"
  >
    <NuxtLink
      v-for="item in items"
      :key="item.key"
      :to="item.to"
      :aria-current="item.key === (pendingKey ?? activeKey) ? 'page' : undefined"
      @click.capture="selectFallback($event, item.key)"
    >
      <UIcon v-if="!compact" :name="item.icon" class="size-5" />
      {{ item.label }}
    </NuxtLink>
    <button
      v-if="searchLabel"
      type="button"
      class="bar-search"
      :aria-label="searchLabel"
      @click="emit('search')"
    >
      <UIcon name="i-lucide-search" class="size-5" />
    </button>
  </nav>
</template>

<style>
.shell-dock-fallback,
.glass-tab-bar {
  position: relative;
  display: flex;
  align-items: center;
  height: 100%;
  border-radius: 999px;
}

.shell-dock-fallback {
  padding: 4px;
  background: var(--map-glass);
  box-shadow: 0 4px 16px rgb(var(--shadow-rgb) / 12%);
}

.shell-dock-fallback :is(a, button) {
  flex: 1;
  flex-direction: column;
  font-size: 11px;
  font-weight: 600;
}

.shell-dock-fallback [aria-current] {
  background: var(--map-highlight);
  color: var(--map-accent);
}

/* GlassTabBar 的测量以轨道和各选项的真实边界为准。 */
.glass-tab-bar {
  --bar-active: var(--map-accent);
  --bar-highlight: var(--map-highlight);
  isolation: isolate;
  color: var(--ink);
  user-select: none;
}

.glass-tab-bar .bar-track {
  position: relative;
  display: flex;
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 4px;
  border-radius: inherit;
}

.glass-tab-bar .bar-item {
  flex: 1;
  flex-direction: column;
  touch-action: pinch-zoom;
}

.glass-tab-bar .bar-search {
  height: 100%;
  aspect-ratio: 1;
}

.glass-tab-bar[data-split] .bar-search {
  margin-left: 10px;
}

.glass-tab-bar:not([data-glass-ready]) :is(.bar-track, .bar-search) {
  background: color-mix(in srgb, var(--surface) 90%, transparent);
  backdrop-filter: blur(14px);
  box-shadow: 0 4px 16px rgb(var(--shadow-rgb) / 12%);
}

.glass-tab-bar .bar-highlight,
.glass-tab-bar .bar-pill {
  position: absolute;
  border-radius: inherit;
  background: var(--bar-highlight);
  color: var(--bar-active);
  pointer-events: none;
}

.glass-tab-bar .bar-highlight {
  inset: 0;
}

.glass-tab-bar [data-glass-animating] .bar-highlight,
.glass-tab-bar .bar-pill {
  opacity: 0;
}

.glass-tab-bar .bar-lens {
  position: absolute;
  z-index: 30;
  pointer-events: none;
  max-width: none;
  width: 0;
  height: 0;
  opacity: 0;
}

.glass-tab-bar button[data-active] {
  color: var(--bar-active, var(--ink));
}

.glass-tab-bar .bar-icon,
.glass-tab-bar .bar-label {
  position: relative;
  display: flex;
  pointer-events: none;
}

.glass-tab-bar .bar-label {
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
}

.glass-tab-bar .bar-highlight {
  box-shadow: inset 0 1px 1px var(--sheet-hairline);
}

.shell-dock-fallback .bar-search {
  flex: none;
  aspect-ratio: 1;
}

.desktop-navigation :is(.bar-item, .shell-dock-fallback a) {
  position: relative;
  display: grid;
  place-items: center;
  border-radius: inherit;
  white-space: nowrap;
  cursor: pointer;
}

.desktop-navigation :is(.bar-label, .shell-dock-fallback a) {
  font-size: 14px;
}

.desktop-navigation :is(a, button):focus-visible {
  outline: 2px solid var(--map-accent);
  outline-offset: -2px;
}
</style>
