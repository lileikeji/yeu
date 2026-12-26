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
    highlight: token('map-highlight')
  })
}

function syncCatalog(): void {
  if (!transitActive.value) postToFrame({ type: 'campus3d:catalog', ...catalog.value })
}

function handleMessage(event: MessageEvent): void {
  if (typeof window === 'undefined') return
  if (event.origin !== window.location.origin) return
  if (event.source !== frameRef.value?.contentWindow) return
  const data = event.data as { type?: unknown, kind?: unknown, id?: unknown } | null
  if (!data || typeof data !== 'object') return

  if (data.type === 'campus3d:ready') {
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
  </div>
</template>

<style scoped>
.campus-3d-layer {
  position: absolute;
  inset: 0;
  z-index: var(--z-overlay);
  background: var(--surface);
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
</style>
