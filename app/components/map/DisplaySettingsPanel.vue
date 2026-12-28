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

const mapBaseStyleOptions: Array<{ value: MapBaseStyle, label: string }> = [
  { value: 'standard', label: '标准地图' },
  { value: 'satellite', label: '卫星地图' }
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
    class="md:w-80"
    aria-label="地图显示设置"
  >
    <div class="px-4 pb-5 overflow-x-hidden md:p-4 md:max-h-[min(65dvh,500px)] md:overflow-y-auto md:overscroll-contain">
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

      <div class="grid min-w-0 grid-cols-[minmax(0,3fr)_minmax(0,2fr)] [&>*]:min-w-0 gap-2 md:mt-3">
        <div>
          <p class="map-display-label mb-2 text-xs font-semibold">地图样式</p>
          <ShellSelect
            label="地图样式"
            :model-value="baseStyle"
            :options="mapBaseStyleOptions"
            @update:model-value="emit('setBaseStyle', $event)"
          />
        </div>
        <div>
          <p class="map-display-label mb-2 text-xs font-semibold">文字大小</p>
          <ShellSelect
            label="文字大小"
            :model-value="displayOptions.labelSize"
            :options="labelSizeOptions"
            @update:model-value="emit('setLabelSize', $event)"
          />
        </div>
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
