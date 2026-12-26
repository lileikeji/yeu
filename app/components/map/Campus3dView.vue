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
const actionsRef = ref<HTMLDivElement | null>(null)
const listening = ref(false)
const iframeReady = ref(false)
const night = ref(false)
const GlassMenu = useGlassControl('GlassMenu')
const GlassMenuItem = useGlassControl('GlassMenuItem')
const actions = [
  { value: 'transit', label: '叮叮车', icon: 'i-lucide-bus-front' },
  { value: 'play', label: '校园游戏', icon: 'i-lucide-gamepad-2' },
  { value: 'download', label: '电脑版下载', icon: 'i-lucide-download' },
  { value: 'sources', label: '模型说明与依据', icon: 'i-lucide-info' },
  { value: 'help', label: '操作帮助', icon: 'i-lucide-circle-help' }
] as const

function sendAction(action: typeof actions[number]['value']) {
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
  const data = event.data as { type?: unknown, kind?: unknown, id?: unknown, evening?: unknown } | null
  if (!data || typeof data !== 'object') return

  if (data.type === 'campus3d:interact' && props.active) {
    // iframe 的指针事件不会冒泡到宿主文档。
    document.querySelectorAll<HTMLButtonElement>(
      ':is(.header-tools,.campus-actions) button[aria-expanded="true"]'
    ).forEach(trigger => trigger.click())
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

// 玻璃采样的是宿主底板，昼夜切换后需在新底色生效时重新采样。
watch([night, actionsRef, GlassMenu], async () => {
  await nextTick()
  actionsRef.value?.querySelector('[data-glass-host]')?.dispatchEvent(new Event('glass-refresh'))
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
        class="size-6 animate-spin text-green-700 dark:text-green-400"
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
    <div v-if="active && iframeReady && !transitActive" ref="actionsRef" class="campus-actions hidden md:block" :class="{ night, dark: night }" :data-glass-tone="night ? 'dark' : undefined">
      <GlassMenu v-if="GlassMenu && GlassMenuItem" mode="dropdown" align="end">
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
.campus-actions {
  position: absolute;
  z-index: 3;
  top: calc(var(--header-height) + 8px);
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

.campus-actions.night,
:global([data-glass-popup]:has(.campus-night-item)) {
  --surface: var(--night-surface);
  --ink: var(--night-ink);
  --map-glass: var(--night-glass);
  color-scheme: dark;
  color: var(--ink);
  background: var(--map-glass);
  box-shadow: var(--map-shine);
}

.campus-actions.night {
  border-radius: 50%;
}
</style>
