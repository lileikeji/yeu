type GlassLibrary = typeof import('@thegw/liquidglass-vue')

export function useGlassControl<K extends 'GlassMenu' | 'GlassPopover' | 'GlassSelect' | 'GlassCard' | 'GlassTabBar' | 'GlassSheet' | 'GlassMenuItem' | 'GlassLayer'>(name: K, enabled: () => boolean = () => true) {
  const control = shallowRef<GlassLibrary[K]>()
  onMounted(() => watch(enabled, active => {
    if (!active || control.value) return
    Promise.all([
      import('@thegw/liquidglass-vue'),
      import('~/assets/css/glass-controls.css')
    ]).then(
      ([library]) => { control.value = library[name] },
      () => { control.value = undefined }
    )
  }, { immediate: true }))
  return control
}
