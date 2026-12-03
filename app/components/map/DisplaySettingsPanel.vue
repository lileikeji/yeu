<script setup lang="ts">
import type { MapBaseStyle, MapDisplayOptions, MapLabelSize } from '~~/map/core/provider'
import type { GlassEnginePreference } from '~/gpu/glass/engine-preference'

type DisplayToggleKey = Exclude<keyof MapDisplayOptions, 'labelSize'>

const props = defineProps<{
  baseStyle: MapBaseStyle
  displayOptions: MapDisplayOptions
  /** 玻璃折射开关（移动端浮层）。桌面端不启用，开关本身仍然可见，切了不报错。 */
  glassRefraction: boolean
  /** 当前玻璃档位：引擎绘制时面板自身不能再叠 backdrop-filter，否则双绘。 */
  glassEngine?: 'css' | 'webgl2' | 'webgpu'
  /** 用户显式选的引擎；null = 跟随灰度。 */
  glassEnginePreference?: GlassEnginePreference | null
  /** 本机是否支持 WebGPU；不支持时该项禁用。 */
  glassWebGpuSupported?: boolean
}>()

/** webgl2/webgpu 都由引擎在面板背后绘制玻璃，DOM 层只留 62% 白纱。 */
const glassRefracting = computed(() => Boolean(props.glassEngine) && props.glassEngine !== 'css')

const glassEngineOptions: Array<{ value: GlassEnginePreference, label: string }> = [
  { value: 'webgpu', label: 'WebGPU' },
  { value: 'webgl2', label: 'WebGL2' },
  { value: 'css', label: '普通' }
]

const glassEngineLabels: Record<GlassEnginePreference, string> = {
  webgpu: 'WebGPU',
  webgl2: 'WebGL2',
  css: '普通（CSS）'
}

/** 折射关掉时实际就是 CSS 档；用户没选过则显示当前灰度结果。 */
const selectedGlassEngine = computed<GlassEnginePreference>(() => {
  if (!props.glassRefraction) return 'css'
  return props.glassEnginePreference ?? props.glassEngine ?? 'css'
})

const currentGlassEngineLabel = computed(() => glassEngineLabels[props.glassEngine ?? 'css'])

const emit = defineEmits<{
  close: []
  setBaseStyle: [style: MapBaseStyle]
  toggleOption: [option: DisplayToggleKey]
  setLabelSize: [size: MapLabelSize]
  setGlassRefraction: [enabled: boolean]
  setGlassEngine: [engine: GlassEnginePreference]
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

    <p class="mt-3 text-xs font-semibold text-zinc-500 dark:text-zinc-400">
      地图样式
    </p>
    <div class="mt-2 grid grid-cols-2 overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800">
      <button
        v-for="style in mapBaseStyleOptions"
        :key="style.value"
        type="button"
        class="flex min-h-11 items-center justify-center gap-2 px-2 text-xs font-medium"
        :class="props.baseStyle === style.value ? 'bg-green-600 text-white' : 'bg-[var(--surface)] dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800/60'"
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

    <p class="mt-4 text-xs font-semibold text-zinc-500 dark:text-zinc-400">
      显示内容
    </p>
    <div class="mt-2 grid grid-cols-3 gap-2">
      <button
        v-for="item in displayToggleItems"
        :key="item.key"
        type="button"
        class="flex min-h-16 flex-col items-center justify-center gap-1 rounded-md border px-2 text-xs font-medium transition"
        :class="props.displayOptions[item.key] ? 'border-green-200 dark:border-green-900 bg-green-50 dark:bg-green-950 text-green-700 dark:text-green-300' : 'border-zinc-200 dark:border-zinc-800 bg-[var(--surface)] dark:bg-zinc-900 dark:bg-zinc-900 text-zinc-500 dark:text-zinc-400'"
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
        class="flex min-h-16 cursor-not-allowed flex-col items-center justify-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-800/60 px-2 text-xs font-medium text-zinc-400 dark:text-zinc-500"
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
      <p class="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
        文字大小
      </p>
      <div class="mt-2 grid grid-cols-4 overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800">
        <button
          v-for="size in labelSizeOptions"
          :key="size.value"
          type="button"
          class="min-h-10 px-2 text-xs font-medium"
          :class="props.displayOptions.labelSize === size.value ? 'bg-green-600 text-white' : 'bg-[var(--surface)] dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/60'"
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
        <p class="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
          玻璃折射
        </p>
        <p class="mt-0.5 text-[11px] leading-4 text-zinc-500 dark:text-zinc-400">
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

    <fieldset
      class="mt-4"
      aria-describedby="map-glass-engine-status"
    >
      <legend class="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
        玻璃引擎
      </legend>
      <div class="mt-2 grid grid-cols-3 overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800">
        <label
          v-for="engine in glassEngineOptions"
          :key="engine.value"
          :for="`map-glass-engine-${engine.value}`"
          class="flex min-h-12 cursor-pointer items-center justify-center px-2 text-xs font-medium transition focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-green-700"
          :class="[
            selectedGlassEngine === engine.value
              ? 'bg-green-600 text-white'
              : 'bg-[var(--surface)] text-zinc-700 hover:bg-zinc-50 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800/60',
            engine.value === 'webgpu' && props.glassWebGpuSupported === false
              ? 'cursor-not-allowed opacity-50 hover:bg-[var(--surface)] dark:hover:bg-zinc-900'
              : ''
          ]"
        >
          <input
            :id="`map-glass-engine-${engine.value}`"
            class="sr-only"
            type="radio"
            name="map-glass-engine"
            :value="engine.value"
            :checked="selectedGlassEngine === engine.value"
            :disabled="engine.value === 'webgpu' && props.glassWebGpuSupported === false"
            @change="emit('setGlassEngine', engine.value)"
          >
          {{ engine.label }}
        </label>
      </div>
      <p
        id="map-glass-engine-status"
        class="mt-1.5 text-[11px] leading-4 text-zinc-500 dark:text-zinc-400"
      >
        当前：{{ currentGlassEngineLabel }}<template v-if="props.glassWebGpuSupported === false">
          · 本机不支持 WebGPU
        </template>
      </p>
    </fieldset>
  </section>
</template>
