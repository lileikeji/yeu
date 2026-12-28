<script setup lang="ts">
defineProps<{
  label: string
  side?: 'bottom' | 'left' | 'top'
  align?: 'start' | 'end'
}>()
const open = defineModel<boolean>({ required: true })
const GlassPopover = useGlassControl('GlassPopover')
</script>

<template>
  <div class="shell-popover">
    <GlassPopover
      v-if="GlassPopover"
      v-model="open"
      :label="label"
      :side="side"
      :align="align"
      over="edge"
      :side-offset="10"
    >
      <template #trigger>
        <span class="sr-only">{{ label }}</span>
        <span aria-hidden="true" class="inline-flex items-center gap-1"><slot name="trigger" /></span>
      </template>
      <slot />
    </GlassPopover>
    <UPopover v-else v-model:open="open" :content="{ side, align }">
      <button type="button" :aria-label="label" class="glass-fallback inline-flex items-center justify-center gap-1">
        <slot name="trigger" />
      </button>
      <template #content><slot /></template>
    </UPopover>
  </div>
</template>
