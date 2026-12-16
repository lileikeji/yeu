<script setup lang="ts">
const props = defineProps<{
  active: boolean
  focusPlaceName?: string | null
}>()

const emit = defineEmits<{
  close: []
  ready: []
}>()

const iframeSrc = '/campus-3d/?v=v7.27m1&embed=1'
const frameRef = ref<HTMLIFrameElement | null>(null)
const iframeReady = ref(false)
let lastSentFocus = ''

function postToFrame(payload: Record<string, unknown>): void {
  if (!iframeReady.value) return
  const targetWindow = frameRef.value?.contentWindow
  if (!targetWindow || typeof window === 'undefined') return
  targetWindow.postMessage(payload, window.location.origin)
}

function syncFocusToFrame(rawName: string | null | undefined): void {
  const name = rawName?.trim() ?? ''
  if (!name || name === lastSentFocus) return
  lastSentFocus = name
  postToFrame({ type: 'campus3d:focus', name })
}

function handleMessage(event: MessageEvent): void {
  if (typeof window === 'undefined') return
  if (event.origin !== window.location.origin) return
  if (event.source !== frameRef.value?.contentWindow) return
  const data = event.data as { type?: unknown } | null
  if (!data || typeof data !== 'object') return

  if (data.type === 'campus3d:ready') {
    iframeReady.value = true
    emit('ready')
    postToFrame({ type: 'campus3d:visibility', active: props.active })
    if (props.focusPlaceName) {
      syncFocusToFrame(props.focusPlaceName)
    }
  } else if (data.type === 'campus3d:close') {
    emit('close')
  }
}

watch(() => props.active, (active) => {
  if (!iframeReady.value) return
  postToFrame({ type: 'campus3d:visibility', active })
  if (active && props.focusPlaceName) {
    syncFocusToFrame(props.focusPlaceName)
  }
})

watch(() => props.focusPlaceName, (name) => {
  if (!props.active || !iframeReady.value) return
  syncFocusToFrame(name)
})

onMounted(() => {
  window.addEventListener('message', handleMessage)
})

onBeforeUnmount(() => {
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
  background: radial-gradient(ellipse at 50% 36%, #f8f7ec, #e1eee8 85%);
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
