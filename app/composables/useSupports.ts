/**
 * 浏览器能力探测（P-017 motion.md §5）。只在客户端 onMounted 之后更新；
 * SSR 与首帧一律返回保守值，组件不得用它决定首屏结构，只用于渐进增强。
 */
export interface MotionSupport {
  /** `transition-timing-function` 认 `linear()` 弹簧曲线。 */
  springEasing: boolean
  /** `@starting-style` 与 `transition-behavior: allow-discrete` 可用。 */
  startingStyle: boolean
  /** `animation-timeline: view()` 滚动驱动可用。 */
  scrollTimeline: boolean
  /** `document.startViewTransition` 可用。 */
  viewTransition: boolean
}

export interface SupportProbe {
  supports: (property: string, value: string) => boolean
  startViewTransition: boolean
}

const CONSERVATIVE: MotionSupport = {
  springEasing: false,
  startingStyle: false,
  scrollTimeline: false,
  viewTransition: false
}

/** 纯函数：把探测结果映射成能力表，便于在 node 里用假 probe 断言。 */
export function detectMotionSupport(probe: SupportProbe): MotionSupport {
  return {
    springEasing: probe.supports('transition-timing-function', 'linear(0, 1)'),
    startingStyle: probe.supports('transition-behavior', 'allow-discrete'),
    scrollTimeline: probe.supports('animation-timeline', 'view()'),
    viewTransition: probe.startViewTransition
  }
}

export function useSupports() {
  const support = ref<MotionSupport>({ ...CONSERVATIVE })

  onMounted(() => {
    support.value = detectMotionSupport({
      supports: (property, value) => CSS.supports(property, value),
      startViewTransition: 'startViewTransition' in document
    })
  })

  return readonly(support)
}
