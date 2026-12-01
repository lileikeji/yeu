/**
 * 玻璃渲染的 device 探测与生命周期（P-017 glass.md §3、webgpu.md）。
 *
 * 一块 device 给玻璃与后续覆盖物共用；device lost 后清缓存，下一次 getSharedDevice 重新申请。
 * 类型用 TS 6 DOM lib 自带的 WebGPU 声明（仓库未装 @webgpu/types）。
 */

let sharedDevice: Promise<GPUDevice | null> | null = null

/** 当前环境是否有 WebGPU 入口（不申请 adapter，同步、便宜）。 */
export function hasWebGpu(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.gpu?.requestAdapter === 'function'
}

/**
 * 共享 device：首次调用申请 adapter + device，失败返回 null（调用方降级到 CSS）。
 * device lost 时清掉缓存，下一帧重新申请；旧 device 直接丢弃。
 */
export function getSharedDevice(): Promise<GPUDevice | null> {
  if (!hasWebGpu()) return Promise.resolve(null)
  if (sharedDevice) return sharedDevice
  const pending: Promise<GPUDevice | null> = (async () => {
    const adapter = await navigator.gpu.requestAdapter()
    if (!adapter) return null
    const device = await adapter.requestDevice()
    void device.lost.then(() => {
      sharedDevice = null
    })
    return device
  })().catch(() => {
    sharedDevice = null
    return null
  })
  sharedDevice = pending
  return pending
}

/** 测试与热更新用：丢弃缓存（不销毁正在使用的 device）。 */
export function resetSharedDevice(): void {
  sharedDevice = null
}
