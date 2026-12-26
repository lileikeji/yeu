<script setup lang="ts">
const GlassCard = defineAsyncComponent(() => import('@thegw/liquidglass-vue').then(module => module.GlassCard))
</script>

<template>
  <GlassCard
    aria-hidden="true"
    class="liquid-surface"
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
  isolation: isolate;
}
</style>
