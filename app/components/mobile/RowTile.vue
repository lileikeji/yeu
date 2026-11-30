<script setup lang="ts">
import { NuxtLink } from '#components'

defineProps<{
  title: string
  meta?: string
  to?: string
}>()
</script>

<template>
  <component
    :is="to ? NuxtLink : 'div'"
    :to="to || undefined"
    class="row-tile"
    :class="{ 'is-link': Boolean(to) }"
  >
    <span class="row-tile__body">
      <span class="row-tile__title">{{ title }}</span>
      <span
        v-if="meta"
        class="row-tile__meta"
      >{{ meta }}</span>
    </span>
    <slot name="trailing">
      <UIcon
        v-if="to"
        name="i-lucide-chevron-right"
        class="row-tile__chevron"
        aria-hidden="true"
      />
    </slot>
  </component>
</template>

<style scoped>
.row-tile {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding: 9px 0;
  border-bottom: 1px solid var(--line);
  color: var(--ink);
  text-decoration: none;
}

.row-tile.is-link {
  touch-action: manipulation;
}

.row-tile.is-link:active {
  background: var(--press-bg);
}

.row-tile__body {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.row-tile__title {
  overflow: hidden;
  font-size: 15px;
  font-weight: 500;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-tile__meta {
  overflow: hidden;
  color: var(--muted-ink);
  font-size: 11px;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-tile__chevron {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--muted-ink);
}
</style>
