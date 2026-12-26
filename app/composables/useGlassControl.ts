type GlassLibrary = typeof import('@thegw/liquidglass-vue')

export function useGlassControl<K extends 'GlassMenu' | 'GlassPopover' | 'GlassSelect'>(name: K) {
  const control = shallowRef<GlassLibrary[K]>()
  onMounted(() => {
    import('@thegw/liquidglass-vue').then(
      library => { control.value = library[name] },
      () => { control.value = undefined }
    )
  })
  return control
}
