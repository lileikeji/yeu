<script setup lang="ts">
import { resolveMobileSheetAnchors, type MapSheetBackView, type MobileSheetState } from '~/utils/map-presentation'

const props = defineProps<{
  desktop: boolean
  workspace: HTMLElement | null
  view: MapSheetBackView
  settings: boolean
  state: MobileSheetState
  placeId?: string
}>()
const emit = defineEmits<{
  close: []
  closed: []
  snap: [state: MobileSheetState]
}>()

const GlassSheet = shallowRef<typeof import('@thegw/liquidglass-vue')['GlassSheet']>()
const fallback = ref<HTMLDialogElement>()
watch(() => props.desktop, desktop => {
  if (import.meta.server || desktop || GlassSheet.value) return
  // 分包等待或加载失败时使用原生对话框，保留关闭、焦点约束及滚动。
  void import('@thegw/liquidglass-vue').then(
    module => { GlassSheet.value = module.GlassSheet },
    () => { GlassSheet.value = undefined }
  )
}, { immediate: true })
watch(fallback, dialog => dialog?.showModal())

const viewport = ref(1)
const available = ref(1)
const content = ref<HTMLElement>()
const open = computed(() => props.settings || props.state !== 'collapsed')
const title = computed(() => {
  if (props.settings) return '地图显示设置'
  if (props.view === 'bus') return '叮叮车'
  if (props.view === 'transit') return '校外公交'
  if (props.view === 'activity') return '近期活动'
  return props.view === 'results' ? '搜索结果' : '我的地图'
})
const anchors = computed(() => resolveMobileSheetAnchors(available.value, viewport.value, props.view))
const points = computed(() => {
  const { half, expanded } = anchors.value
  const max = Math.max(1, expanded)
  if (props.settings) return [Math.min(540, max) / viewport.value]
  return [Math.max(1, half) / viewport.value, max / viewport.value]
})
const snap = computed(() => (props.state === 'expanded' ? points.value.at(-1) : points.value[0]) ?? 1)

// 视图替换会卸载原来的按钮；等新内容落入同一个对话框，再交接焦点。
function focusView(): void {
  if (!open.value || !content.value) return
  const controls = content.value.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled)')
  const first = [...controls].find(el => el.getClientRects().length && !el.closest('[inert]')) ?? content.value
  first.focus({ preventScroll: true })
}

watch([() => props.view, () => props.settings, () => props.placeId], focusView, { flush: 'post' })
defineExpose({ focusView })

function syncSnap(value: number): void {
  if (!props.settings && open.value) emit('snap', value === points.value[0] ? 'half' : 'expanded')
}

// 工作区从安全区内顶栏下沿开始，底部安全区由抽屉框架内部消化。
watch(() => props.workspace, (workspace, _, cleanup) => {
  if (!workspace) return
  const measure = () => {
    viewport.value = window.innerHeight
    available.value = workspace.clientHeight
  }
  const observer = new ResizeObserver(measure)
  observer.observe(workspace)
  measure()
  cleanup(() => observer.disconnect())
}, { immediate: true })

// 跟随原生弹簧的实际可见高度，拖到两档之间时版权仍留在抽屉上方。
watch(content, (el, previous, cleanup) => {
  if (!el && previous && !open.value) emit('closed')
  const frame = el?.closest('.glass-sheet-frame')
  const workspace = props.workspace
  if (!frame || !workspace) return
  const observer = new ResizeObserver(() => {
    workspace.style.setProperty('--map-sheet-height', frame.getBoundingClientRect().height + 'px')
  })
  observer.observe(frame)
  cleanup(() => {
    observer.disconnect()
    workspace.style.removeProperty('--map-sheet-height')
  })
})
</script>

<template>
  <slot v-if="desktop" />
  <dialog
    v-else-if="!GlassSheet && open"
    ref="fallback"
    class="map-native-sheet map-sheet-fallback"
    :data-view="settings ? 'settings' : view"
    :aria-label="title"
    :style="{ height: snap * viewport + 'px' }"
    @close="emit('close')"
  >
    <div class="glass-sheet-frame">
      <div class="glass-sheet-heading">
        {{ title }}
        <button class="glass-sheet-close" type="button" @click="fallback?.close()">关闭</button>
      </div>
      <div ref="content" tabindex="-1" class="glass-sheet-body map-sheet-content">
        <slot v-if="settings" name="settings" />
        <slot v-else />
      </div>
    </div>
  </dialog>
  <GlassSheet
    v-else-if="GlassSheet"
    class="map-native-sheet"
    :data-view="settings ? 'settings' : view"
    :model-value="open"
    :title="title"
    :snap-points="points"
    :snap="snap"
    :dim="0.08"
    :tint="0.82"
    :show-close="settings || view !== 'transit' && view !== 'activity'"
    :close-label="settings ? '关闭地图显示设置' : view === 'bus' ? '收起叮叮车面板' : '收起地点面板'"
    handle-label="切换面板高度"
    @update:model-value="!$event && emit('close')"
    @update:snap="syncSnap"
  >
    <div ref="content" tabindex="-1" class="map-sheet-content">
      <slot v-if="settings" name="settings" />
      <slot v-else />
    </div>
  </GlassSheet>
</template>

<style>
.glass-sheet-backdrop {
  position: fixed;
  inset: 0;
  background: rgb(0 0 0 / var(--sheet-dim));
}

.map-native-sheet {
  --sheet-visible: var(--drawer-progress, 1);
  position: relative;
  isolation: isolate;
  width: min(100%, 36rem);
  margin-inline: auto;
  flex: none;
  border: 0;
  padding: 0;
  border-radius: 26px 26px 0 0;
  background: transparent;
  color: var(--ink);
  box-shadow: 0 -4px 28px rgb(0 0 0 / 12%);
  outline: none;
}

.map-sheet-fallback {
  position: fixed;
  width: 100%;
  max-width: none;
  max-height: none;
  inset: auto 0 0;
  margin-block: 0;
  background: var(--surface);
}

.map-sheet-fallback .glass-sheet-heading {
  padding-top: 12px;
}

.glass-sheet-surface {
  position: absolute;
  inset: 0 0 -96px;
  z-index: -1;
  pointer-events: none;
  border-radius: inherit;
  background: var(--map-glass);
  backdrop-filter: blur(16px);
}

.glass-sheet-frame {
  display: flex;
  flex-direction: column;
  height: calc(100% * var(--sheet-visible));
  padding-bottom: env(safe-area-inset-bottom, 0px);
  border-radius: inherit;
}

.glass-sheet-handle,
.glass-sheet-close {
  display: grid;
  place-items: center;
  flex: none;
  align-self: center;
  border-radius: 999px;
}

.glass-sheet-handle {
  width: 100px;
  height: 30px;
  touch-action: none;
  cursor: grab;
}

.glass-sheet-handle::before {
  content: '';
  width: 40px;
  height: 5px;
  border-radius: inherit;
  background: currentColor;
  opacity: 0.3;
}

.glass-sheet-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 14px 8px 18px;
}

.glass-sheet-title {
  font-size: 17px;
  font-weight: 700;
}

.glass-sheet-close {
  width: 40px;
  height: 40px;
  background: var(--map-highlight);
}

.map-native-sheet:not(.map-sheet-fallback):is([data-view=activity], [data-view=transit]) .glass-sheet-heading {
  position: absolute;
  clip-path: inset(50%);
  pointer-events: none;
}

.glass-sheet-body {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.map-native-sheet:not([data-view=settings]) .map-sheet-content {
  display: flex;
  height: 100%;
  flex-direction: column;
}

.map-native-sheet :focus-visible {
  outline: 2px solid var(--map-accent);
  outline-offset: -2px;
}
</style>
