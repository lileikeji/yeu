<script setup lang="ts">
import type { MapBaseStyle, MapDisplayOptions, MapLabelSize } from '~~/map/core/provider'

type DisplayToggleKey = Exclude<keyof MapDisplayOptions, 'labelSize'>

const props = defineProps<{
  panelIsDesktop?: boolean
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
    class="md:absolute md:right-20 md:top-[calc(var(--map-top)+56px)] md:z-20 md:w-[19rem] md:rounded-3xl md:border md:border-[var(--line)] md:shadow-xl"
    aria-label="地图显示设置"
  >
    <LiquidSurface v-if="panelIsDesktop" class="overflow-clip" />
    <div class="px-4 pb-5 md:p-3 md:max-h-[calc(100dvh-var(--map-top)-120px)] md:overflow-y-auto md:overscroll-contain">
      <div class="hidden items-center justify-between gap-3 md:flex">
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

      <p class="map-display-label md:mt-3 text-xs font-semibold">
        地图样式
      </p>
      <div class="mt-2 grid grid-cols-2 gap-1 rounded-full bg-[var(--map-glass)] p-1">
        <button
          v-for="style in mapBaseStyleOptions"
          :key="style.value"
          type="button"
          class="map-option flex min-h-11 items-center justify-center gap-2 px-2 text-xs font-medium"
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
          class="map-option flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-balance text-xs font-medium transition"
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
          class="map-option flex min-h-16 cursor-not-allowed flex-col items-center justify-center gap-1 px-1 text-xs font-medium"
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
        <div class="mt-2 grid grid-cols-4 gap-1 rounded-full bg-[var(--map-glass)] p-1">
          <button
            v-for="size in labelSizeOptions"
            :key="size.value"
            type="button"
            class="map-option min-h-11 px-2 text-xs font-medium"
            :aria-pressed="props.displayOptions.labelSize === size.value"
            @click="emit('setLabelSize', size.value)"
          >
            {{ size.label }}
          </button>
        </div>
      </div>
      <slot />
      <p class="map-display-label mt-4 text-xs">{{ sourceSummary }}</p>
      <PublicPageViewStats variant="inline" />
    </div>
  </section>
</template>

<style scoped>
.map-display-label {
  color: var(--glass-muted-ink, var(--muted-ink));
}

.map-option {
  border-radius: 999px;
  background: color-mix(in srgb, var(--surface) 48%, transparent);
  box-shadow: var(--map-shine);
}

.grid-cols-3 .map-option {
  border-radius: 16px;
}

.map-option:disabled {
  color: var(--muted-ink);
  border: 1px dashed var(--line);
  box-shadow: none;
}
</style>
