<script setup lang="ts">
defineProps<{ live?: boolean }>()

const GlassCard = useGlassControl('GlassCard')
</script>

<template>
  <component
    :is="GlassCard ?? 'div'"
    aria-hidden="true"
    class="liquid-surface"
    v-bind="GlassCard ? { live, surface: 'liquid', tint: 0.85, blur: 3, optics: { dark: { tint: 0.82 } } } : {}"
  />
</template>

<style>
.liquid-surface {
  --glass-card-shadow: 0 3px 14px rgb(var(--shadow-rgb) / 7%);
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  border: 1px solid var(--sheet-hairline);
  border-radius: inherit;
  background: color-mix(in srgb, var(--surface) 87%, transparent);
  backdrop-filter: blur(14px);
}

:has(> .liquid-surface) {
  /* 让负层级的玻璃停留在直属容器内，避免落到底图或相邻卡片背后。 */
  isolation: isolate;
}
</style>
