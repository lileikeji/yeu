<script setup lang="ts">
defineProps<{ live?: boolean }>()

const GlassCard = defineAsyncComponent(() => import('@thegw/liquidglass-vue')
  .then(module => module.GlassCard)
  .catch(() => defineComponent({ render: () => h('div') })))
</script>

<template>
  <GlassCard
    aria-hidden="true"
    class="liquid-surface"
    :live="live"
    :tint="0.68"
    :blur="14"
  />
</template>

<style>
.liquid-surface {
  --glass-card-shadow: 0 5px 20px rgb(0 0 0 / 10%);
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
