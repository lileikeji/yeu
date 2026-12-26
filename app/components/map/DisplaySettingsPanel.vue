<script setup lang="ts">
import type { MapBaseStyle, MapDisplayOptions, MapLabelSize } from '~~/map/core/provider'

type DisplayToggleKey = Exclude<keyof MapDisplayOptions, 'labelSize'>

const props = defineProps<{
  baseStyle: MapBaseStyle
  displayOptions: MapDisplayOptions
  sourceSummary: string
}>()

const emit = defineEmits<{
  close: []
  setBaseStyle: [style: MapBaseStyle]
  toggleOption: [option: DisplayToggleKey]
  setLabelSize: [size: MapLabelSize]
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
    class="absolute right-3 top-14 z-20 w-[min(19rem,calc(100%-1.5rem))] rounded-lg border border-zinc-200/80 shadow-xl dark:border-zinc-800 md:right-20 md:top-4"
    aria-label="地图显示设置"
  >
    <LiquidSurface class="overflow-clip" />
    <div class="map-display-scroll max-h-[max(7rem,calc(100dvh-var(--header-height)-15rem-env(safe-area-inset-bottom)))] overflow-y-auto overscroll-y-contain rounded-[inherit] p-3 md:max-h-none md:overflow-visible">
      <div class="flex items-center justify-between gap-3">
        <h2 class="text-sm font-bold text-[var(--ink)]">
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
          :class="props.baseStyle === style.value ? 'bg-[var(--ink)] text-[var(--surface)]' : 'map-display-option text-[var(--ink)]'"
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
          class="flex min-h-16 flex-col items-center justify-center gap-1 rounded-md border px-1 text-balance text-xs font-medium transition"
          :class="props.displayOptions[item.key] ? 'map-display-option--active border-[color-mix(in_srgb,var(--ink)_38%,transparent)] text-[var(--ink)] font-semibold' : 'map-display-option border-[var(--line)] text-[var(--glass-muted-ink,var(--muted-ink))]'"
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
          class="map-display-option--disabled flex min-h-16 cursor-not-allowed flex-col items-center justify-center gap-1 rounded-md border border-dashed border-[var(--line)] px-2 text-xs font-medium text-[var(--glass-muted-ink,var(--muted-ink))]"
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
            :class="props.displayOptions.labelSize === size.value ? 'bg-[var(--ink)] text-[var(--surface)]' : 'map-display-option text-[var(--ink)]'"
            :aria-pressed="props.displayOptions.labelSize === size.value"
            @click="emit('setLabelSize', size.value)"
          >
            {{ size.label }}
          </button>
        </div>
      </div>
      <p class="map-display-label mt-4 text-xs">{{ sourceSummary }}</p>
      <PublicPageViewStats variant="inline" />
    </div>
  </section>
</template>

<style scoped>
.map-display-label {
  color: var(--glass-muted-ink, var(--muted-ink));
}

.map-display-option {
  background: color-mix(in srgb, var(--surface) 68%, transparent);
}

.map-display-option:hover {
  background: color-mix(in srgb, var(--surface) 82%, transparent);
}

.map-display-option--active {
  background: color-mix(in srgb, var(--ink) 10%, color-mix(in srgb, var(--surface) 72%, transparent));
}

.map-display-option--disabled {
  background: color-mix(in srgb, var(--surface) 58%, transparent);
}
</style>
