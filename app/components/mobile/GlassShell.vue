<script setup lang="ts">
/**
 * 液态玻璃外壳（P-017 glass.md）。只渲染材质层，内容由调用方通过默认插槽放进 content 层。
 *
 * 材质只有一条实现：能 backdrop-filter 就用 CssGlassSurface，否则 data-glass-level 标 flat。
 */
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { GlassParams, GlassSurface } from '~/gpu/glass/surface'
import { CssGlassSurface, GLASS_DOCK_PARAMS } from '~/gpu/glass/css'

const props = withDefaults(defineProps<{
  /** strong＝dock 与搜索外壳（四层全开）；medium＝卡片/rail/图集（无折射颗粒）。 */
  tone?: 'strong' | 'medium'
}>(), {
  tone: 'strong'
})

const canvas = ref<HTMLCanvasElement | null>(null)
const level = ref<'css' | 'flat'>('flat')
const surface = shallowRef<GlassSurface | null>(null)
let resizeObserver: ResizeObserver | null = null
let themeObserver: MutationObserver | null = null

function readPercent(style: CSSStyleDeclaration, name: string, fallback: number): number {
  const value = Number.parseFloat(style.getPropertyValue(name))
  return Number.isFinite(value) ? value : fallback
}

function readParams(): GlassParams {
  const fallback: GlassParams = { ...GLASS_DOCK_PARAMS }
  const el = canvas.value
  if (!el) return fallback
  const style = getComputedStyle(el)
  const medium = props.tone === 'medium'
  const refractScale = medium ? 0 : 1
  const fillTop = medium ? '--glass-card-fill-top' : '--glass-fill-top'
  const fillBottom = medium ? '--glass-card-fill-bottom' : '--glass-fill-bottom'
  return {
    fillTop: readPercent(style, fillTop, fallback.fillTop),
    fillBottom: readPercent(style, fillBottom, fallback.fillBottom),
    blur: readPercent(style, '--glass-blur', fallback.blur),
    rim: readPercent(style, '--glass-rim', fallback.rim),
    grain: readPercent(style, '--glass-grain', fallback.grain) * (medium ? 0 : 1),
    refractStrength: readPercent(style, '--glass-refract-strength', fallback.refractStrength) * refractScale,
    refractWidth: readPercent(style, '--glass-refract-width', fallback.refractWidth) * refractScale
  }
}

function syncParams(): void {
  surface.value?.setParams(readParams())
}

function syncSize(): void {
  const el = canvas.value
  if (!el || !surface.value) return
  const parent = el.parentElement
  if (!parent) return
  surface.value.resize(parent.clientWidth || 1, parent.clientHeight || 1, window.devicePixelRatio || 1)
}

onMounted(() => {
  const el = canvas.value
  if (!el) return
  const canBlur = typeof CSS === 'undefined'
    || CSS.supports('backdrop-filter', 'blur(1px)')
    || CSS.supports('-webkit-backdrop-filter', 'blur(1px)')
  if (canBlur) {
    const css = new CssGlassSurface()
    css.mount(el)
    surface.value = css
    level.value = 'css'
  } else {
    level.value = 'flat'
  }
  syncParams()
  syncSize()
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(syncSize)
    if (el.parentElement) resizeObserver.observe(el.parentElement)
  }
  if (typeof MutationObserver !== 'undefined') {
    themeObserver = new MutationObserver(syncParams)
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-palette'] })
  }
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  themeObserver?.disconnect()
  resizeObserver = null
  themeObserver = null
  surface.value?.destroy()
  surface.value = null
})

defineExpose({ level })
</script>

<template>
  <div
    class="glass-shell"
    :data-glass-level="level"
    :data-tone="tone"
  >
    <canvas
      ref="canvas"
      class="glass-shell__canvas"
      aria-hidden="true"
    />
    <span
      class="glass-shell__fill"
      aria-hidden="true"
    />
    <span
      class="glass-shell__sheen"
      aria-hidden="true"
    />
    <span
      class="glass-shell__rim"
      aria-hidden="true"
    />
    <span
      class="glass-shell__grain"
      aria-hidden="true"
    />
    <div class="glass-shell__content">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.glass-shell {
  position: relative;
  border-radius: inherit;
  isolation: isolate;
}

.glass-shell__canvas,
.glass-shell__fill,
.glass-shell__sheen,
.glass-shell__rim,
.glass-shell__grain {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
}

.glass-shell__canvas {
  width: 100%;
  height: 100%;
  opacity: 0;
}

.glass-shell__fill {
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--surface) var(--glass-fill-top), transparent),
    color-mix(in srgb, var(--surface) var(--glass-fill-bottom), transparent)
  );
}

.glass-shell[data-tone='medium'] .glass-shell__fill {
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--surface) var(--glass-card-fill-top), transparent),
    color-mix(in srgb, var(--surface) var(--glass-card-fill-bottom), transparent)
  );
}

.glass-shell__sheen {
  background: linear-gradient(
    135deg,
    color-mix(in srgb, white calc(var(--glass-rim) * 0.44), transparent) 0%,
    transparent 38%,
    transparent 68%,
    color-mix(in srgb, var(--ink) 7%, transparent) 100%
  );
  transition: opacity var(--dur-spring-snappy, 320ms) var(--ease-spring-snappy, cubic-bezier(0.22, 1, 0.36, 1));
}

.glass-shell[data-tone='medium'] .glass-shell__sheen {
  opacity: 0.72;
}

.glass-shell__rim {
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, white var(--glass-rim), transparent),
    inset 0 -1px 0 color-mix(in srgb, var(--ink) 8%, transparent),
    inset 0 0 0 1px var(--glass-border);
}

.glass-shell__grain {
  opacity: var(--glass-grain);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)' opacity='0.55'/%3E%3C/svg%3E");
  mix-blend-mode: overlay;
}

.glass-shell[data-tone='medium'] .glass-shell__grain {
  display: none;
}

.glass-shell__content {
  position: relative;
  z-index: 1;
  border-radius: inherit;
}

@media (prefers-reduced-transparency: reduce) {
  .glass-shell__fill,
  .glass-shell[data-tone='medium'] .glass-shell__fill {
    background: var(--surface);
  }

  .glass-shell__sheen,
  .glass-shell[data-tone='medium'] .glass-shell__sheen,
  .glass-shell__grain {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .glass-shell__sheen {
    transition: none;
  }
}
</style>
