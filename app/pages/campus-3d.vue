<script setup lang="ts">
definePageMeta({ layout: false })
useHead({ title: '仰恩大学三维校园', meta: [{ name: 'robots', content: 'noindex' }] })

const scene = ref<HTMLIFrameElement | null>(null)

function handleSceneMessage(event: MessageEvent): void {
  if (event.origin !== window.location.origin || event.source !== scene.value?.contentWindow) return
  if (event.data?.type === 'campus3d:close') {
    void navigateTo('/map')
  } else if (event.data?.type === 'campus3d:transit') {
    void navigateTo({ path: '/map', query: { sheet: 'transit' } })
  } else if (event.data?.type === 'campus3d:ready') {
    scene.value?.contentWindow?.postMessage({ type: 'campus3d:visibility', active: true }, window.location.origin)
  }
}

onMounted(() => window.addEventListener('message', handleSceneMessage))
onBeforeUnmount(() => window.removeEventListener('message', handleSceneMessage))
</script>

<template>
  <iframe ref="scene" class="campus-scene" src="/campus-v8/index.html?embed=1" title="仰恩大学三维校园与实时叮叮车" />
</template>

<style scoped>
.campus-scene {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100dvh;
  border: 0;
}
</style>
