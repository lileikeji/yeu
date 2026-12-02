<script setup lang="ts">
withDefaults(defineProps<{
  title: string
  actionLabel?: string
  caps?: boolean
}>(), {
  actionLabel: '',
  caps: false
})

const emit = defineEmits<{
  action: []
}>()
</script>

<template>
  <div
    class="section-head"
    :class="{ 'is-caps': caps }"
  >
    <h2 class="section-head__title">
      {{ title }}
    </h2>
    <button
      v-if="actionLabel"
      type="button"
      class="section-head__action"
      @click="emit('action')"
    >
      {{ actionLabel }}
      <UIcon
        name="i-lucide-chevron-right"
        aria-hidden="true"
      />
    </button>
  </div>
</template>

<style scoped>
.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding: 0 0 8px;
}

.section-head__title {
  margin: 0;
  color: var(--ink);
  font-size: 17px;
  font-weight: 600;
  line-height: 1.3;
}

.section-head.is-caps .section-head__title {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 1.4px;
  text-transform: uppercase;
}

.section-head__action {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-height: 24px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--muted-ink);
  font-size: 11px;
}

.section-head__action:active {
  color: var(--ink);
}
</style>
