<script setup lang="ts">
import type { MapBaseStyle, MapDisplayOptions, MapLabelSize } from '~~/map/core/provider'

type DisplayToggleKey = Exclude<keyof MapDisplayOptions, 'labelSize'>

const props = defineProps<{
  baseStyle: MapBaseStyle
  displayOptions: MapDisplayOptions
  /** 玻璃折射开关（移动端浮层）。桌面端不启用，开关本身仍然可见，切了不报错。 */
  glassRefraction: boolean
  /** 当前玻璃档位：引擎绘制时面板自身不能再叠 backdrop-filter，否则双绘。 */
  glassEngine?: 'css' | 'webgl2' | 'webgpu'
}>()

/** webgl2/webgpu 都由引擎在面板背后绘制玻璃，DOM 层只留 62% 白纱。 */
const glassRefracting = computed(() => Boolean(props.glassEngine) && props.glassEngine !== 'css')

const emit = defineEmits<{
  close: []
  setBaseStyle: [style: MapBaseStyle]
  toggleOption: [option: DisplayToggleKey]
  setLabelSize: [size: MapLabelSize]
  setGlassRefraction: [enabled: boolean]
}>()

const labelSizeOptions: Array<{ value: MapLabelSize, label: string }> = [
  { value: 'large', label: '大' },
  { value: 'medium', label: '中' },
  { value: 'small', label: '小' },
  { value: 'extra-small', label: '极小' }
]

const mapBaseStyleOptions: Array<{ value: MapBaseStyle, label: string, icon: string }> = [
  { value: 'standard', label: '标准地图', icon: 'i-lucide-map' },
  { value: 'satellite', label: '卫星地图', icon: 'i-lucide-satellite' }
]

const displayToggleItems: Array<{ key: DisplayToggleKey, label: string, icon: string }> = [
  { key: 'showPois', label: '地图标记', icon: 'i-lucide-map-pin' },
  { key: 'showAreas', label: '区域范围', icon: 'i-lucide-pentagon' },
  { key: 'showLabels', label: '地点名称', icon: 'i-lucide-type' },
  { key: 'autoCluster', label: '合并附近标记', icon: 'i-lucide-orbit' }
]
</script>

<template>
  <section
    id="map-display-settings-panel"
    data-glass-target="display-settings"
    class="absolute right-16 top-[calc(env(safe-area-inset-top)+58px)] z-20 max-h-[calc(100dvh-13rem)] w-[min(19rem,calc(100%-5rem))] overflow-y-auto overscroll-y-contain rounded-lg border border-zinc-200/80 p-3 shadow-xl dark:border-zinc-800 md:right-20 md:top-4 md:max-h-none md:overflow-visible"
    :class="glassRefracting
      ? 'bg-transparent backdrop-blur-none'
      : 'bg-[color-mix(in_srgb,var(--surface)_62%,transparent)] backdrop-blur-[12px] backdrop-saturate-115'"
    aria-label="地图显示设置"
  >
    <div class="flex items-center justify-between gap-3">
      <h2 class="text-sm font-bold text-zinc-950 dark:text-zinc-100">
        地图显示设置
      </h2>
      <UButton
        icon="i-lucide-x"
        color="neutral"
        variant="ghost"
        size="xs"
        aria-label="关闭地图显示设置"
        @click="emit('close')"
      />
    </div>

    <p class="map-display-label mt-3 text-xs font-semibold">
      地图样式
    </p>
    <div class="mt-2 grid grid-cols-2 overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800">
      <button
        v-for="style in mapBaseStyleOptions"
        :key="style.value"
        type="button"
        class="flex min-h-11 items-center justify-center gap-2 px-2 text-xs font-medium"
        :class="props.baseStyle === style.value ? 'bg-green-600 text-white' : 'map-display-option text-zinc-800 dark:text-zinc-100'"
        :aria-pressed="props.baseStyle === style.value"
        @click="emit('setBaseStyle', style.value)"
      >
        <UIcon
          :name="style.icon"
          class="size-4"
        />
        {{ style.label }}
      </button>
    </div>

    <p class="map-display-label mt-4 text-xs font-semibold">
      显示内容
    </p>
    <div class="mt-2 grid grid-cols-3 gap-2">
      <button
        v-for="item in displayToggleItems"
        :key="item.key"
        type="button"
        class="flex min-h-16 flex-col items-center justify-center gap-1 rounded-md border px-2 text-xs font-medium transition"
        :class="props.displayOptions[item.key] ? 'map-display-option--active border-green-200 dark:border-green-900 text-green-800 dark:text-green-200' : 'map-display-option border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-200'"
        :aria-pressed="props.displayOptions[item.key]"
        @click="emit('toggleOption', item.key)"
      >
        <UIcon
          :name="item.icon"
          class="size-5"
        />
        {{ item.label }}
      </button>
      <button
        type="button"
        class="map-display-option--disabled flex min-h-16 cursor-not-allowed flex-col items-center justify-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-800 px-2 text-xs font-medium text-zinc-500 dark:text-zinc-400"
        disabled
        title="校园分区暂时没有可确认的范围"
      >
        <UIcon
          name="i-lucide-map-pinned"
          class="size-5"
        />
        校园分区
      </button>
    </div>

    <div class="mt-4">
      <p class="map-display-label text-xs font-semibold">
        文字大小
      </p>
      <div class="mt-2 grid grid-cols-4 overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800">
        <button
          v-for="size in labelSizeOptions"
          :key="size.value"
          type="button"
          class="min-h-10 px-2 text-xs font-medium"
          :class="props.displayOptions.labelSize === size.value ? 'bg-green-600 text-white' : 'map-display-option text-zinc-800 dark:text-zinc-100'"
          :aria-pressed="props.displayOptions.labelSize === size.value"
          @click="emit('setLabelSize', size.value)"
        >
          {{ size.label }}
        </button>
      </div>
    </div>

    <!-- 玻璃折射开关：WebGL2 缺失或掉帧时会自动降级，这里只是让用户能手动关掉。
         关掉后浮层退回 backdrop-filter blur，布局与可读性不变。 -->
    <div class="mt-4 flex items-start justify-between gap-3">
      <div class="min-w-0">
        <p class="map-display-label text-xs font-semibold">
          玻璃折射
        </p>
        <p class="map-display-label mt-0.5 text-[11px] leading-4">
          手机关掉后改用普通模糊
        </p>
      </div>
      <button
        type="button"
        role="switch"
        class="mt-0.5 flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors"
        :class="props.glassRefraction
          ? 'justify-end border-green-700 bg-green-700'
          : 'justify-start border-zinc-300 bg-zinc-200 dark:border-zinc-600 dark:bg-zinc-700'"
        :aria-checked="props.glassRefraction"
        aria-label="玻璃折射"
        @click="emit('setGlassRefraction', !props.glassRefraction)"
      >
        <span class="mx-0.5 block size-5 rounded-full bg-[var(--surface)] shadow-sm" />
      </button>
    </div>
  </section>
</template>

<style scoped>
.map-display-label {
  color: var(--glass-muted-ink, var(--muted-ink));
}

.map-display-option {
  background: color-mix(in srgb, var(--surface) 58%, transparent);
}

.map-display-option:hover {
  background: color-mix(in srgb, var(--surface) 74%, transparent);
}

.map-display-option--active {
  background: color-mix(in srgb, var(--color-green-600) 14%, color-mix(in srgb, var(--surface) 58%, transparent));
}

.map-display-option--disabled {
  background: color-mix(in srgb, var(--surface) 42%, transparent);
}
</style>
