<script setup lang="ts">
import { buildCampus3dCatalog, type Campus3dCatalogInput, type Campus3dSelection } from '~/utils/campus3d-map'

const props = defineProps<{
  active: boolean
  catalog: Campus3dCatalogInput
}>()

const emit = defineEmits<{
  close: []
  ready: []
  select: [selection: Campus3dSelection]
  clear: []
}>()

const catalog = computed(() => buildCampus3dCatalog(props.catalog))
const transitActive = ref(false)
const iframeSrc = computed(() => transitActive.value
  ? '/campus-3d/?v=v7.27m3&embed=1'
  : '/campus-3d/v8/?embed=1')
const frameRef = ref<HTMLIFrameElement | null>(null)
const listening = ref(false)
const iframeReady = ref(false)
const night = ref(false)
const areas = { all: '全校', new: '新区', old: '旧区' }
const hud = ref({ campus: false, area: '', showTours: false, playing: false, dialog: false })
const showHud = computed(() => props.active && iframeReady.value && !transitActive.value && !hud.value.playing)
const GlassLayer = useGlassControl('GlassLayer')
const menuRoot = ref<HTMLElement | null>(null)
const GlassMenu = useGlassControl('GlassMenu')
const GlassMenuItem = useGlassControl('GlassMenuItem')
const actions = [
  { value: 'transit', label: '叮叮车', icon: 'i-lucide-bus-front' },
  { value: 'play', label: '校园游戏', icon: 'i-lucide-gamepad-2' },
  { value: 'download', label: '电脑版下载', icon: 'i-lucide-download' },
  { value: 'sources', label: '模型说明与依据', icon: 'i-lucide-info' },
  { value: 'help', label: '操作帮助', icon: 'i-lucide-circle-help' }
] as const

function sendAction(action: typeof actions[number]['value'] | keyof typeof areas | 'walk' | 'index' | 'tours') {
  postToFrame({ type: 'campus3d:action', action })
}

function postToFrame(payload: Record<string, unknown>): void {
  if (!iframeReady.value) return
  const targetWindow = frameRef.value?.contentWindow
  if (!targetWindow || typeof window === 'undefined') return
  targetWindow.postMessage(payload, window.location.origin)
}

let themeObserver: MutationObserver

function syncTheme(): void {
  if (!iframeReady.value || transitActive.value) return
  const root = document.documentElement
  const style = getComputedStyle(root)
  const token = (name: string) => style.getPropertyValue('--' + name).trim()
  postToFrame({
    type: 'campus3d:theme',
    dark: root.classList.contains('dark'),
    header: document.querySelector('.site-header')?.getBoundingClientRect().height ?? 0,
    accent: token('map-accent'),
    surface: token('surface'),
    ink: token('ink'),
    muted: token('muted-ink'),
    highlight: token('map-highlight'),
    night: Object.fromEntries(['surface', 'ink', 'muted', 'accent', 'highlight', 'line'].map(key => [key, token('night-' + key)]))
  })
}

function syncCatalog(): void {
  if (!transitActive.value) postToFrame({ type: 'campus3d:catalog', ...catalog.value })
}

function handleMessage(event: MessageEvent): void {
  if (typeof window === 'undefined') return
  if (event.origin !== window.location.origin) return
  if (event.source !== frameRef.value?.contentWindow) return
  const data = event.data as { type?: unknown, kind?: unknown, id?: unknown, evening?: unknown,
    mode?: unknown, area?: unknown, playing?: unknown, dialog?: unknown, showTours?: unknown } | null
  if (!data || typeof data !== 'object') return

  if (data.type === 'campus3d:interact' && props.active) {
    // iframe 的指针事件不会冒泡到宿主文档。
    document.querySelectorAll<HTMLButtonElement>(
      ':is(.header-tools,.campus-actions) button[aria-expanded="true"]'
    ).forEach(trigger => trigger.click())
  } else if (data.type === 'campus3d:hud') {
    hud.value = {
      campus: data.mode === 'campus',
      area: typeof data.area === 'string' ? data.area : '',
      showTours: data.showTours === true,
      playing: data.playing === true,
      dialog: data.dialog === true
    }
  } else if (data.type === 'campus3d:night') {
    night.value = data.evening === true
  } else if (data.type === 'campus3d:ready') {
    iframeReady.value = true
    syncTheme()
    emit('ready')
    postToFrame({ type: 'campus3d:visibility', active: props.active })
    if (transitActive.value) {
      postToFrame({ type: 'campus3d:transit' })
    } else {
      syncCatalog()
    }
  } else if (data.type === 'campus3d:select' || data.type === 'campus3d:clear') {
    if (!props.active || !iframeReady.value || transitActive.value) return
    if (data.type === 'campus3d:clear') emit('clear')
    else if ((data.kind === 'poi' || data.kind === 'area') && typeof data.id === 'string') {
      emit('select', { kind: data.kind, id: data.id })
    }
  } else if (data.type === 'campus3d:transit' || data.type === 'campus3d:campus') {
    if (!props.active || !iframeReady.value) return
    const transit = data.type === 'campus3d:transit'
    if (transit === transitActive.value) return
    iframeReady.value = false
    transitActive.value = transit
  } else if (data.type === 'campus3d:close') {
    emit('close')
  }
}

watch(() => props.active, (active) => {
  postToFrame({ type: 'campus3d:visibility', active })
})

watch(catalog, syncCatalog)

watch(() => showHud.value && hud.value.campus, mounted => {
  postToFrame({ type: 'campus3d:hud', mounted })
}, { flush: 'post' })

watch(night, async () => {
  const focus = document.activeElement
  if (!focus || !(menuRoot.value?.contains(focus) || focus.closest('[data-glass-popup]:has(.campus-action-item)'))) return
  await nextTick()
  menuRoot.value?.querySelector('button')?.focus({ preventScroll: true })
})

onMounted(() => {
  themeObserver = new MutationObserver(syncTheme)
  themeObserver.observe(document.documentElement, { attributeFilter: ['class', 'data-palette'] })
  window.addEventListener('resize', syncTheme)
  window.addEventListener('message', handleMessage)
  listening.value = true
})

onBeforeUnmount(() => {
  themeObserver.disconnect()
  window.removeEventListener('resize', syncTheme)
  window.removeEventListener('message', handleMessage)
})
</script>

<template>
  <div
    class="campus-3d-layer"
    :class="{ night }"
    role="region"
    aria-label="仰恩大学三维校园"
  >
    <div
      v-if="!iframeReady"
      class="campus-3d-loading"
      role="status"
      aria-live="polite"
    >
      <UIcon
        name="i-lucide-loader-circle"
        class="size-6 animate-spin text-[var(--ink)]"
      />
      <p class="mt-2 text-xs font-medium text-zinc-700 dark:text-zinc-200">
        正在打开三维校园…
      </p>
    </div>
    <iframe
      v-if="listening"
      :key="iframeSrc"
      ref="frameRef"
      :src="iframeSrc"
      title="仰恩大学三维校园交互沙盘"
      class="campus-3d-frame"
      allowfullscreen
    />
    <div v-if="showHud && hud.campus" class="campus-hud hidden md:flex" :inert="hud.dialog" :class="{ night }">
      <button type="button" class="campus-back" data-glass-host aria-label="返回 2D" @click="emit('close')">
        <GlassLayer v-if="GlassLayer" :key="String(night)" surface="liquid" :tint="0.85" :blur="3" />
        <UIcon name="i-lucide-chevron-left" />返回 2D
      </button>
      <div class="campus-controls" data-glass-host :class="{ expanded: hud.showTours }" role="group" aria-label="校园全景控制">
        <GlassLayer
          v-if="GlassLayer"
          :key="String(night)"
          surface="liquid"
          :tint="0.85"
          :blur="3"
          :swell="false"
          :droplet="hud.showTours ? 'apart' : 'merged'"
        />
        <button type="button" aria-label="校园目录" title="校园目录" @click="sendAction('index')">
          <UIcon name="i-lucide-layout-grid" /><span>校园目录</span>
        </button>
        <button v-for="(label, area) in areas" :key="area" type="button" :aria-pressed="hud.area === area" @click="sendAction(area)">
          {{ label }}
        </button>
        <button type="button" aria-label="地面漫游" title="地面漫游" @click="sendAction('walk')">
          <UIcon name="i-lucide-footprints" /><span>地面漫游</span>
        </button>
        <button type="button" data-glass-drop :inert="!hud.showTours" aria-label="推荐路线" title="推荐路线" @click="sendAction('tours')">
          <span>推荐<br>路线</span>
        </button>
      </div>
    </div>
    <div v-if="showHud" ref="menuRoot" class="campus-actions hidden md:block" :inert="hud.dialog" :class="{ night, dark: night }" :data-glass-tone="night ? 'dark' : undefined">
      <!-- 菜单在挂载时采样底色，昼夜切换需同步更新触发器画布。 -->
      <GlassMenu v-if="GlassMenu && GlassMenuItem" :key="night ? 'night' : 'day'" mode="dropdown" align="end">
        <template #trigger>
          <span class="sr-only">校园更多操作</span>
          <UIcon name="i-lucide-ellipsis" class="size-5" />
        </template>
        <GlassMenuItem
          v-for="item in actions"
          :key="item.value"
          :value="item.value"
          :label="item.label"
          class="campus-action-item"
          :class="{ 'campus-night-item': night }"
          @select="sendAction(item.value)"
        >
          <UIcon :name="item.icon" class="size-4" />{{ item.label }}
        </GlassMenuItem>
      </GlassMenu>
      <UDropdownMenu v-else :items="actions.map(item => ({ ...item, onSelect: () => sendAction(item.value) }))">
        <button type="button" aria-label="校园更多操作"><UIcon name="i-lucide-ellipsis" class="size-5" /></button>
      </UDropdownMenu>
    </div>
  </div>
</template>

<style scoped>
/* 触发器在挂载当帧采样，底色过渡会把旧色留在画布中。 */
.campus-3d-layer,
.campus-actions {
  transition-property: none;
}

.campus-3d-layer {
  position: absolute;
  inset: 0;
  z-index: var(--z-overlay);
  background: var(--surface);
}

.campus-3d-layer.night {
  background: var(--night-surface);
}

.campus-3d-loading {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.campus-3d-frame {
  position: relative;
  z-index: 2;
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  background: transparent;
}
.campus-hud,
.campus-actions {
  position: absolute;
  z-index: 3;
  top: calc(var(--header-height) + 8px);
}

.campus-hud[inert],
.campus-actions[inert] { visibility: hidden }
.campus-hud {
  left: max(16px, env(safe-area-inset-left));
  gap: 8px;
  color: var(--ink);
  white-space: nowrap;
}

.campus-hud [data-glass-host] {
  --glass-tint: var(--surface);
  position: relative;
  display: flex;
  align-items: center;
  height: 40px;
  border-radius: 999px;
  color: var(--ink);
  background: var(--map-glass);
  box-shadow: var(--map-shine);
  isolation: isolate;
}

.campus-hud button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 34px;
  padding-inline: 8px;
  font-size: 13px;
  font-weight: 600;
  border-radius: 999px;
  cursor: pointer;
}
.campus-hud :deep(.iconify) { width: 16px; height: 16px }
.campus-controls { padding: 3px }
/* 玻璃层测量内容盒，扩展时让内容和画布一起变宽。 */
.campus-controls::after { content: ''; width: 0; transition: width 300ms ease }
.campus-controls.expanded::after { width: 50px }
.campus-controls button:is(:hover, [aria-pressed=true]) { background: var(--map-highlight) }
.campus-controls [data-glass-drop] {
  position: absolute;
  right: 0;
  width: 40px;
  height: 40px;
  font-size: 11px;
  line-height: 13px;
  transition: opacity 160ms;
}
.campus-controls:not(.expanded) [data-glass-drop] { opacity: 0; pointer-events: none }
@media (width < 1240px) {
  .campus-controls button:not([data-glass-drop]) > span:not(.iconify) { display: none }
  .campus-controls button { padding-inline: 5px; min-width: 34px }
}
@media (width < 1040px) {
  .campus-hud { gap: 4px }
  .campus-hud button { padding-inline: 3px; font-size: 12px; min-width: 30px }
  .campus-hud .campus-back { gap: 1px; width: 64px }
  .campus-controls.expanded::after { width: 48px }
}
@media (prefers-reduced-motion: reduce) {
  .campus-controls::after, .campus-controls [data-glass-drop] { transition: none }
}
@media (prefers-reduced-transparency: reduce) {
  .campus-hud [data-glass-host][data-glass-ready] { background: var(--surface) !important }
  .campus-hud :deep(canvas) { visibility: hidden }
}

.campus-actions {
  right: max(16px, env(safe-area-inset-right));
}

.campus-actions :deep(button) {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  padding: 0;
  color: var(--ink);
  background: var(--map-glass);
  box-shadow: var(--map-shine);
}

:global([data-glass-popup]:has(.campus-action-item)) {
  /* 位置由组件写入行内样式，右侧留出罗盘和缩放条。 */
  left: auto !important;
  right: calc(max(16px, env(safe-area-inset-right)) + 56px) !important;
}

.campus-hud.night,
.campus-actions.night,
:global([data-glass-popup]:has(.campus-night-item)) {
  --surface: var(--night-surface);
  --ink: var(--night-ink);
  --map-glass: var(--night-glass);
  --map-accent: var(--night-accent);
  --map-highlight: var(--night-highlight);
  color-scheme: dark;
  color: var(--ink);
}

.campus-actions.night {
  background: var(--map-glass);
  border-radius: 50%;
}
</style>
