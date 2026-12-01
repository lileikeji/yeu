<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'

withDefaults(defineProps<{
  title: string
  meta?: string
  tag?: string
  to: RouteLocationRaw
  icon?: string
  time?: string
  tone?: 'default' | 'bus'
}>(), {
  meta: '',
  tag: '',
  icon: 'i-lucide-image',
  time: '',
  tone: 'default'
})
</script>

<template>
  <NuxtLink
    :to="to"
    class="gtile"
    :class="{ 'gtile--bus': tone === 'bus' }"
  >
    <span class="gtile__media">
      <span
        v-if="tag"
        class="gtile__tag"
      >{{ tag }}</span>
      <UIcon
        :name="icon"
        class="gtile__icon"
        aria-hidden="true"
      />
    </span>
    <span
      v-if="time"
      class="gtile__time"
    >{{ time }}</span>
    <span class="gtile__body">
      <span class="gtile__title">{{ title }}</span>
      <span
        v-if="meta"
        class="gtile__meta"
      >{{ meta }}</span>
    </span>
  </NuxtLink>
</template>

<style scoped>
.gtile {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
  color: var(--ink);
  text-decoration: none;
  animation: gtile-in var(--motion-slow, 320ms) var(--ease-standard, ease) backwards;
  transition:
    background-color var(--motion-quick, 120ms) linear,
    transform var(--motion-quick, 120ms) var(--ease-standard, ease);
}

/* M7 进场：opacity + scale 1.02→1；backwards 保证结束后不锁 transform，按压缩放仍生效。 */
@keyframes gtile-in {
  from {
    opacity: 0;
    transform: scale(1.02);
  }
}

/* 降级只留 120ms 淡入，位移与缩放归零。 */
@media (prefers-reduced-motion: reduce) {
  .gtile {
    animation: gtile-fade var(--motion-quick, 120ms) linear both;
    animation-duration: var(--motion-quick, 120ms) !important;
  }
}

@keyframes gtile-fade {
  from {
    opacity: 0;
  }

  to {
    opacity: 1;
  }
}

.gtile:active {
  background: var(--press-bg);
  transform: scale(var(--motion-press-scale, 0.995));
}

/* 图位 96px：底纹用 45° 细斜纹，等真图接入后由 img 顶掉。 */
.gtile__media {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 96px;
  background:
    repeating-linear-gradient(135deg, color-mix(in oklab, var(--ink) 3%, transparent) 0 8px, transparent 8px 16px),
    linear-gradient(160deg, color-mix(in oklab, var(--surface-sunken) 70%, var(--surface)), var(--surface-sunken));
}

.gtile__tag {
  position: absolute;
  top: 10px;
  left: 10px;
  padding: 2px 7px;
  border-radius: 99px;
  background: color-mix(in oklab, var(--surface) 88%, transparent);
  backdrop-filter: blur(6px);
  color: var(--ink);
  font-size: 10px;
  font-weight: 600;
}

.gtile__icon {
  width: 34px;
  height: 34px;
  color: var(--muted-ink);
  opacity: 0.4;
}

.gtile__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 9px 11px 11px;
}

.gtile__title {
  overflow: hidden;
  font-size: 14px;
  line-height: 1.3;
  font-weight: 600;
  letter-spacing: -0.15px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gtile__meta {
  overflow: hidden;
  color: var(--muted-ink);
  font-size: 11px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 校车宽卡：跨两列、左侧暖橙 3px 边、时间 20px。 */
.gtile--bus {
  grid-column: 1 / -1;
  gap: 12px;
  padding: 12px;
  border-color: transparent;
  border-left: 3px solid var(--bus-accent);
  background: var(--bus-accent-soft);
  flex-direction: row;
  align-items: center;
}

.gtile--bus .gtile__media {
  display: none;
}

.gtile--bus .gtile__body {
  padding: 0;
}

.gtile__time {
  flex: none;
  width: 52px;
  color: var(--bus-accent);
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.4px;
}
</style>
