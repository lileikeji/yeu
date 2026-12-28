<script setup lang="ts">
import type { ThemeMode, ThemePalette } from '~/utils/theme-mode'

const { mode, palettes, setMode, setPalette } = useThemeMode()

const themeOptions: Array<{ label: string, value: ThemeMode, icon: string }> = [
  { label: '跟随系统', value: 'system', icon: 'i-lucide-monitor' },
  { label: '浅色', value: 'light', icon: 'i-lucide-sun' },
  { label: '深色', value: 'dark', icon: 'i-lucide-moon' }
]

const options = computed(() => palettes.length > 1
  ? [
      ...themeOptions.map(item => ({ ...item, group: '外观' })),
      ...palettes.map(item => ({ value: item.id, label: item.label, group: '主题配色' }))
    ]
  : themeOptions)

function choose(value: ThemeMode | ThemePalette) {
  if (value === 'system' || value === 'light' || value === 'dark') setMode(value)
  else setPalette(value)
}
</script>

<template>
  <ShellSelect
    class="theme-toggle-root"
    label="外观主题：点击切换浅色/深色/跟随系统"
    :model-value="mode"
    :options="options"
    @update:model-value="choose"
  >
    <template #trigger>
      <span class="flex dark:hidden">
        <UIcon
          name="i-lucide-sun"
          class="size-5 text-[20px]"
        />
      </span>
      <span class="hidden dark:flex">
        <UIcon
          name="i-lucide-moon"
          class="size-5 text-[20px]"
        />
      </span>
    </template>
  </ShellSelect>
</template>

<style scoped>
.theme-toggle-root {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
}

.theme-toggle-root :deep(button.glass-native) {
  width: 40px;
  height: 40px;
  padding: 0;
  justify-content: center;
  border: 0;
}

.theme-toggle-root:has(select:focus-visible) {
  outline: 2px solid var(--ink);
}
</style>
