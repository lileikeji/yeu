<script setup lang="ts" generic="T extends string">
const props = defineProps<{
  label: string
  options: { label: string, value: T, group?: string }[]
  modelValue: T
}>()
const emit = defineEmits<{ 'update:modelValue': [value: T] }>()
const GlassSelect = useGlassControl('GlassSelect')

function choose(value: string | null) {
  const option = props.options.find(item => item.value === value)
  if (option) emit('update:modelValue', option.value)
}
</script>

<template>
  <div class="shell-select relative min-w-0">
    <GlassSelect
      v-if="GlassSelect"
      compact
      :label="label"
      :options="options"
      :model-value="modelValue"
      @update:model-value="choose"
    >
      <template v-if="$slots.trigger" #trigger><slot name="trigger" /></template>
    </GlassSelect>
    <template v-else>
      <slot name="trigger" />
      <select
        :aria-label="label"
        :value="modelValue"
        class="w-full cursor-pointer rounded-full bg-[var(--surface)] p-2"
        :class="{ 'absolute inset-0 size-full opacity-0': $slots.trigger }"
        @change="choose(($event.target as HTMLSelectElement).value)"
      >
        <option v-for="item in options" :key="item.value" :value="item.value">{{ item.label }}</option>
      </select>
    </template>
  </div>
</template>
