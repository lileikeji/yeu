<script setup lang="ts">
defineProps<{ mobile: boolean, title: string, description: string }>()
const open = defineModel<boolean>({ required: true })
</script>

<template>
  <UModal v-if="mobile" v-model:open="open" :title="title" :description="description" :ui="{ body: 'p-0' }">
    <button type="button" class="relative grid size-10 place-items-center" aria-label="查看公告">
      <slot name="trigger" />
    </button>
    <template #body><slot /></template>
  </UModal>
  <ShellPopover v-else v-model="open" label="查看公告" align="end">
    <template #trigger><slot name="trigger" /></template>
    <div class="notice-list max-h-[75dvh] overflow-y-auto overflow-x-hidden rounded-3xl py-4 text-[var(--ink)]">
      <h2 class="mb-3 px-5 text-base font-semibold">{{ title }}</h2>
      <slot />
    </div>
  </ShellPopover>
</template>
