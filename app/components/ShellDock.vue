<script setup lang="ts">

interface ShellDockItem {
  to: string
  key: string
  label: string
  icon: string
}

const props = defineProps<{
  label: string
  items: ShellDockItem[]
  activeKey?: string | null
}>()

const route = useRoute()

const isMapDock = computed(() => route.path === '/map' || route.path.startsWith('/map/'))
const mapDisplaySettingsOpen = useState<boolean>('map:display-settings-open', () => false)

/** 面板三态：collapsed / half / expanded，由 /map 页面写。 */
const sheetState = useState<'collapsed' | 'half' | 'expanded'>('shell-dock-sheet', () => 'collapsed')
/**
 * T-033 R3：水合门。SSR 与客户端首帧必须同态 —— 页面在 setup 里写入的 sheetState（half/expanded）
 * 只在水合完成后才反映到 class 上，否则 Vue 报 Hydration class mismatch。
 */
const dockHydrated = ref(false)
const dockSheetState = computed<'collapsed' | 'half' | 'expanded'>(() =>
  dockHydrated.value ? sheetState.value : 'collapsed'
)

const searchQuery = useState<string>('shell-dock-search', () => '')
/** 实时定位的两个只读态：/map 页面写，dock 只按它渲染按钮外观（不持逻辑）。 */
const dockTracking = useState<boolean>('shell-dock-tracking', () => false)
const dockLocating = useState<boolean>('shell-dock-locating', () => false)
/** 派给页面的命令（点搜索条抬面板）：seq 递增即触发一次。 */
const dockCommand = useState<{ kind: 'idle' | 'raise-sheet' | 'search-submit' | 'locate', seq: number }>(
  'shell-dock-command',
  () => ({ kind: 'idle', seq: 0 })
)

const searching = useState('map:searching', () => false)

watch(searching, (open, _, cleanup) => {
  const viewport = window.visualViewport
  if (!open || !viewport) return
  const style = document.documentElement.style
  const measure = () => {
    style.setProperty('--map-visible-height', viewport.height + 'px')
    style.setProperty('--map-visible-top', viewport.offsetTop + 'px')
  }
  measure()
  viewport.addEventListener('resize', measure)
  viewport.addEventListener('scroll', measure)
  cleanup(() => {
    viewport.removeEventListener('resize', measure)
    viewport.removeEventListener('scroll', measure)
    style.removeProperty('--map-visible-height')
    style.removeProperty('--map-visible-top')
  })
})

onBeforeUnmount(() => { searching.value = false })
const input = ref<HTMLInputElement>()
const root = ref<HTMLElement>()

const activeSuggestion = useState('map:active-suggestion', () => -1)

function moveSuggestion(event: KeyboardEvent, step: number): void {
  if (event.isComposing || event.keyCode === 229) return
  const options = document.querySelectorAll<HTMLElement>('#map-suggestions [role=option]')
  if (!options.length) return
  event.preventDefault()
  const start = activeSuggestion.value < 0 && step < 0 ? 0 : activeSuggestion.value
  activeSuggestion.value = (start + step + options.length) % options.length
  options[activeSuggestion.value]?.scrollIntoView({ block: 'nearest' })
}

async function toggleSearch(open: boolean): Promise<void> {
  searching.value = open
  await nextTick()
  if (open) input.value?.focus({ preventScroll: true })
  else root.value?.querySelector<HTMLButtonElement>('.bar-search')?.focus()
}

watch(isMapDock, () => {
  searching.value = false
})

/** T-033 R8（CR-3）：面板展开时 dock 视觉上消失，键盘焦点也必须离开 —— 否则 Tab 会走进看不见的按钮。 */
const dockInert = computed(() => isMapDock.value && dockSheetState.value !== 'collapsed')

watch(dockInert, (inert) => {
  if (!inert || typeof document === 'undefined') return
  const el = document.activeElement
  if (el instanceof HTMLElement && el.closest('.shell-dock-root')) el.blur()
})

function raiseSheet(ev?: Event): void {
  if (ev && !ev.isTrusted) return
  if (searching.value && searchQuery.value.trim()) return submitSearch()
  dockCommand.value = { kind: 'raise-sheet', seq: dockCommand.value.seq + 1 }
}

/** 2026-11-24：回车/输入法搜索键＝提交，只有这时才把面板抬起来（打字不再呼出面板）。 */
function submitSearch(): void {
  if (!searchQuery.value.trim()) return
  dockCommand.value = { kind: 'search-submit', seq: dockCommand.value.seq + 1 }
}

/** 输入法选词那一下回车不能当提交：组词中的 keyup 同样是 Enter（isComposing，旧 WebView 用 keyCode 229）。 */
function onSearchEnter(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return
  if (activeSuggestion.value >= 0) {
    document.getElementById('map-suggestion-' + activeSuggestion.value)?.click()
    void toggleSearch(false)
    return
  }
  submitSearch()
}

/** T-033 R2：搜索行定位钮只发命令；真正的 locateUser / toggleTracking 由 /map 页面执行。 */
function requestLocate(): void {
  dockCommand.value = { kind: 'locate', seq: dockCommand.value.seq + 1 }
}

const searchIsComposing = ref(false)

/** T-033 R8（CR-2）：拼音组词期间 input.value 只是中间拼音，不能发布给页面，否则地图侧边筛边闪。 */
function onSearchCompositionStart(): void {
  searchIsComposing.value = true
}

function onSearchCompositionEnd(event: Event): void {
  searchIsComposing.value = false
  onSearchInput(event)
}

function onSearchInput(event: Event): void {
  if (searchIsComposing.value) return
  searchQuery.value = (event.target as HTMLInputElement).value
}

function clearSearch(): void {
  searchQuery.value = ''
  searchIsComposing.value = false
}

onMounted(() => {
  dockHydrated.value = true
})
</script>

<template>
  <div
    ref="root"
    class="shell-dock-root md:hidden"
    :class="{ 'shell-dock-root--searching': isMapDock && searching }"
    :inert="dockInert"
    :aria-hidden="dockInert ? 'true' : undefined"
  >
    <ShellTabBar
      v-show="!searching"
      :label="label"
      :items="items"
      :active-key="activeKey"
      :live="isMapDock"
      :search-label="isMapDock ? '搜索地图' : undefined"
      @search="toggleSearch(true)"
    />
    <div
      v-if="isMapDock && searching"
      class="shell-dock-search"
      role="search"
      @keydown.esc.stop="toggleSearch(false)"
    >
      <LiquidSurface />
      <button
        type="button"
        aria-label="返回导航"
        @click="toggleSearch(false)"
      >
        <UIcon name="i-lucide-arrow-left" />
      </button>
      <input
        ref="input"
        :value="searchQuery"
        type="search"
        enterkeyhint="search"
        class="min-w-0 flex-1 appearance-none bg-transparent text-base text-[var(--ink)] placeholder:text-[var(--glass-muted-ink,var(--muted-ink))]"
        placeholder="搜索地点或附近商家"
        aria-label="搜索地点"
        role="combobox"
        aria-autocomplete="list"
        aria-controls="map-suggestions"
        :aria-expanded="searching"
        :aria-activedescendant="activeSuggestion !== -1 ? 'map-suggestion-' + activeSuggestion : undefined"
        @keydown.down="moveSuggestion($event, 1)"
        @keydown.up="moveSuggestion($event, -1)"
        @input="onSearchInput"
        @compositionstart="onSearchCompositionStart"
        @compositionend="onSearchCompositionEnd"
        @keyup.enter="onSearchEnter"
      >
      <button
        v-show="searchQuery"
        type="button"
        class="shell-search-clear"
        aria-label="清空搜索"
        @click="clearSearch"
      >
        <UIcon
          name="i-lucide-x"
          class="size-[14px]"
        />
      </button>
      <button
        type="button"
        aria-label="拉起点位面板"
        @click="raiseSheet"
      >
        <UIcon name="i-lucide-list" />
      </button>
    </div>
    <div
      v-if="isMapDock && !searching && !mapDisplaySettingsOpen && dockSheetState === 'collapsed'"
      class="shell-locate"
    >
      <button type="button" class="shell-explore" data-sheet-opener="overview" aria-label="展开我的地图" @click="raiseSheet">
        <LiquidSurface />
        <UIcon name="i-lucide-list" class="size-4" />
        我的地图
      </button>
      <button
        type="button"
        class="shell-search-locate"
        :class="dockTracking ? 'shell-search-locate--on' : ''"
        :aria-pressed="dockTracking ? 'true' : 'false'"
        :aria-label="dockTracking ? '停止实时定位' : '开启实时定位'"
        :disabled="dockLocating"
        @click="requestLocate"
      >
        <LiquidSurface />
        <UIcon
          :name="dockTracking ? 'i-lucide-locate-fixed' : 'i-lucide-locate'"
          class="size-5"
        />
      </button>
    </div>
  </div>
</template>

<style>
.shell-dock-root {
  position: fixed;
  z-index: 45;
  inset: auto var(--mobile-dock-inline) calc(var(--mobile-dock-inset) + env(safe-area-inset-bottom));
  margin-inline: auto;
  max-width: 26rem;
  height: var(--mobile-nav-height);
  color: var(--ink);
}

/* 减弱动效仍会给 visibility 加极短过渡，阻止同一帧归还键盘焦点。 */
.shell-dock-root,
.shell-locate,
.shell-explore {
  transition-property: none;
}

.shell-dock-root[inert] {
  visibility: hidden;
}

.shell-dock-search {
  position: relative;
  display: flex;
  align-items: center;
  height: 100%;
  border-radius: 999px;
}

.shell-dock-root--searching {
  top: calc(var(--map-visible-top, 0px) + var(--header-height) + 8px);
  bottom: auto;
}

.shell-dock-search {
  padding-inline: 6px;
  background: var(--map-glass);
}

.shell-dock-search:focus-within {
  outline: 2px solid var(--map-accent);
  outline-offset: 1px;
  box-shadow: 0 0 0 4px var(--surface);
}

.shell-dock-search input {
  outline: none;
  box-shadow: none;
}

.shell-locate {
  position: fixed;
  bottom: calc(var(--mobile-nav-height) + var(--mobile-dock-inset) + env(safe-area-inset-bottom) + 60px);
  right: 12px;
  display: grid;
  justify-items: end;
  gap: 8px;
  border-radius: 999px;
}

.shell-explore {
  gap: 4px;
  padding-inline: 12px;
  font-size: 13px;
  font-weight: 600;
}

.shell-dock-root :is(button, .shell-dock-fallback a) {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  border-radius: inherit;
  cursor: pointer;
}

.shell-dock-root :is(button, .shell-dock-fallback a):focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -3px;
}

.shell-search-locate--on {
  color: var(--map-accent);
}
</style>
