# 地图 WebGPU 覆盖物生产开关

覆盖物（POI 图钉、校车、折线、cluster 探针）现在由 `app/gpu/overlay/renderer.ts` 走 WebGPU 绘制；provider 图层实现始终保留为 fallback，WebGPU ready 时只隐藏业务图层，回落即恢复。

## 启用条件

| 环境 / 参数 | 结果 | 说明 |
| --- | --- | --- |
| dev 默认 | WebGPU | `import.meta.dev === true` 即启用，不依赖 `?overlay=webgpu` |
| 生产默认 | provider | T-047 前不接管线上地图 |
| 生产灰度 | WebGPU | 将 `app/gpu/overlay/availability.ts` 的 `OVERLAY_WEBGPU_GRAY` 置为 `true`（T-047） |
| `?overlay=old` / `?overlay=provider` | provider | 强制旧路径，便于排障与回退 |
| `?overlay=new` / `?overlay=webgpu` | WebGPU | 仅用于显式验证；仍需 `hasWebGpu()` |
| 无 `navigator.gpu` | provider | 同步探测失败直接走旧路径 |

判定全部集中在 `resolveOverlayAvailability()`，优先级为：显式 old > 无 WebGPU > 显式 new > dev/灰度默认。

## 回落行为

- 初始化失败、`device.lost`、重试耗尽：立即把 `mapDevOverlayEngine` 置回 `provider`，销毁 renderer，并恢复由覆盖物隐藏的 provider 业务图层；地图始终有 provider 图层，不出现白屏。
- 回落之后按 250ms × 次数退避重建，最多 3 次（`OVERLAY_MAX_RETRIES`），与玻璃引擎同口径；成功挂载不清零计数，避免 lost/成功反复循环时无限重建。
- provider 图层只做可见性联动：WebGPU ready 时隐藏业务图层，回落时恢复；不删除 provider 渲染实现。

## 如何强制旧路径

```
/map?overlay=old
```

探针的旧档显式使用该参数；新档不再带 `overlay`，直接验证 dev 默认开关。

## 验证

```sh
# 单场景
OVERLAY_SCENARIOS=pins200-near node scripts/probe-overlay-parity.mjs
# 全量 + 严格四维
OVERLAY_STRICT=1 node scripts/probe-overlay-parity.mjs
# 定向测试
npx tsx --test scripts/overlay-parity.test.ts scripts/map-overlay-geometry.test.ts
```

严格模式下 count / coordinates(≤1px) / visibility / hit 任一非零退出 1；JSON 落在 `.tmp/overlay-parity-<ts>.json`。

## 已知边界

- cluster / bus fixture 仍是稀疏抽样，未覆盖 40×40 网格的真实重叠 regime；R3 保留。
- line 场景的旧档坐标来自 provider seam 投影，新档是 GPU 采样；line 不参与真实点击命中。
- 生产灰度常量是编译期开关，T-047 打开后需重新构建；不做运行时远程配置。
- 探针 `consoleProblems` 只豁免以 `BASE` 开头的 `/api/public/track`、`/api/public/bus-rt` 5xx，以及同源 `/api/admin` 的 Admin secret 噪声；外部域名同路径、同文案一律判红。
- 生产灰度前置：R3 已由 `handleMapOverlayClick` 在 overlay 侧接管 POI 命中并回选真实 POI（bus 与聚合展开不在桥接范围）；T-047 打开 gray 前仍需在真实数据下复核这两类点击。`OVERLAY_WEBGPU_GRAY` 仍为 `false`。
- `overlay=webgpu&measure=dom` 不再产出 DOM 测量块；`visibleProblems` 仍是探针导出但运行期未调用，二者列入低优先清理。
- 生产构建矩阵（default / old / new / no-gpu）用本地 Playwright 脚本执行，脚本未入库；复现口径：`npm run build` 后 `PORT=3100 HOST=127.0.0.1 node .output/server/index.mjs`，带 Chrome UA 访问 `/map?overlay=...`，读 `data-overlay-engine`、canvas 尺寸、hydration 警告与 pageErrors。
- 页面接线测试以源码正则守开关/回落接线，尚未覆盖 fake-timer 行为级重挂；列入后续测试形态改进。
- parity 探针依赖 dev-only 的 `window.__mapOverlayProbe`，只能对 dev server 运行；对 `.output` 生产预览跑会因缺少 readPins/samplePins 直接失败，这不代表回归。
