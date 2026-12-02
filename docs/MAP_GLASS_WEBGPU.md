# 地图 WebGPU 玻璃：dev 开关与真机签字清单

> 状态：dev 备料（`?glass=new`），默认仍走旧 WebGL2 折射。生产切换由后续轮次决定。
> 适用范围：手机地图页玻璃层（dock / 半屏 sheet / 图钉 popover）。

## 1. dev 开关

| 参数 | 作用 | 作用域 |
| --- | --- | --- |
| `?glass=old` | 强制旧 WebGL2 折射基线 | 仅 `import.meta.dev` |
| `?glass=new` | 尝试 WebGPU 折射；拿不到 device 自动回落旧路径 | 仅 `import.meta.dev` |
| `?fps=1` | 左上角显示页面 rAF 帧率与当前引擎档位（`webgpu` / `webgl2` / `css`） | 仅 `import.meta.dev` |
| `?fixture=pins200` | 探针用的 200 图钉压力场景 | 仅 dev 探针 |
| `?lat=&lng=&zoom=&bearing=` | 固定相机，供 A/B 同机位比较 | 仅 `import.meta.dev` |

生产构建里 `import.meta.dev` 为假，页面不会解析这些参数，也不会实例化新引擎。

## 2. 局域网真机调试

1. 电脑与手机接同一 Wi-Fi；电脑防火墙放行 3013 端口。
2. 启动：`npm run dev -- --host 0.0.0.0 --port 3013`（不改 `nuxt.config`）。
3. 手机访问 `http://<电脑局域网 IP>:3013/map?glass=new&fps=1`。
4. 左上看浮层：`<fps> fps · <engine>`。engine 不是 `webgpu` 时先查 `chrome://gpu` / Safari 功能开关，不要直接记 G1/G2。
5. iOS 18+ 在「设置 → App → Safari → 高级 → 功能标志」；iOS 17 及更早在「设置 → Safari → 高级 → 功能标志」。确认 WebGPU 可用；不可用时本轮只记 `css` 回落，不签 G1/G2。

## 3. G1 视觉一致性（每个目标各一遍）

同机位、同 `lat/lng/zoom/bearing`、同 `glassStrengthScale`，`?glass=old` 与 `?glass=new` 各截 12 帧（间隔 ≥120 ms，等页面稳定 2.6 s 后再采）。

判据（三目标分别算）：

- 中位 `mean` ≤ 3；
- 差异像素占比 `diffPercent` ≤ 1.5%。

（`scripts/probe-glass-parity.mjs` 的 `g1.maxMean` / `g1.maxDiffPercent` 是同一组阈值，供结果 JSON 对账；脚本不据此判红，G1 以真机签字为准。）

三目标：dock 参数 `(0.5, 2, 0.25)`；半屏 sheet `(0.008, 3, 1, 0, 'top', 26, 16)`；图钉 popover `(0.055, 2.2, 0.16, 1, 'all', 14)`。

### iOS Safari 签字

| 目标 | 系统版本 | mean | diffPercent | 截图/JSON | 结论 | 签字/日期 |
| --- | --- | --- | --- | --- | --- | --- |
| dock | iOS __ |  |  |  |  |  |
| 半屏 sheet | iOS __ |  |  |  |  |  |
| 图钉 popover | iOS __ |  |  |  |  |  |

### Android Chrome 签字

| 目标 | 系统版本 | mean | diffPercent | 截图/JSON | 结论 | 签字/日期 |
| --- | --- | --- | --- | --- | --- | --- |
| dock | Android __ |  |  |  |  |  |
| 半屏 sheet | Android __ |  |  |  |  |  |
| 图钉 popover | Android __ |  |  |  |  |  |

> 本机 Playwright 的数字只作回归冒烟（见 `scripts/probe-glass-parity.mjs`），G1 判据以真机签字为准。

## 4. G2 性能（每个机型四场景）

场景：半屏静止 / 半屏拖拽 / 展开静止 / 展开拖拽。同一浏览器先跑 `old` 基线，再跑 `new`。

判据：

- 每个场景 `newFps ≥ oldFps × 0.95`；
- 每个场景 `newFps ≥ 50`；
- 另跑一次饱和场景（`?fixture=pins200`、DPR 3、展开拖拽、4 s）。本机 `capped` 只说明测试机被刷新率钳住，不能替代真机结论。

```sh
node scripts/probe-fps.mjs
# 复用已启动的 dev server：
FPS_BASE=http://127.0.0.1:3013 node scripts/probe-fps.mjs
```

结果 JSON 关键字段：`baseline`、`ratios`、`g2`、`saturation.capped`、`errorsIgnoredByKind`、`serverErrors`、`problems`。缺 `old` 基线或 `old` 引擎不是 `webgl2` 时脚本非零退出。`errorsIgnoredByKind` 按 warnings / network / dev500 计数；`serverErrors` 另外记录响应状态 ≥500 的 URL，供签字前核对被 dev500 白名单放过的请求。只有字体资源失败可按 URL 忽略，地图瓦片、纹理与脚本失败仍判红。

### 真机 G2 签字

| 机型 | 系统版本 | 场景 | old fps | new fps | 比值 | 结论 | 签字/日期 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| iOS Safari | iOS __ | 半屏静止 |  |  |  |  |  |
| iOS Safari | iOS __ | 半屏拖拽 |  |  |  |  |  |
| iOS Safari | iOS __ | 展开静止 |  |  |  |  |  |
| iOS Safari | iOS __ | 展开拖拽 |  |  |  |  |  |
| Android Chrome | Android __ | 半屏静止 |  |  |  |  |  |
| Android Chrome | Android __ | 半屏拖拽 |  |  |  |  |  |
| Android Chrome | Android __ | 展开静止 |  |  |  |  |  |
| Android Chrome | Android __ | 展开拖拽 |  |  |  |  |  |

## 5. 失败与回退

- 浮层 engine 长期为 `css`：查 WebGPU 支持与 `device.lost`，本轮不签。
- 任一目标 G1 超阈值：先查 bbox/半纹素/预乘，再调 `strength`/`blur`，不靠调参掩盖。
- 任一场景 G2 不达标：保留 `?glass=old` 默认，不切生产；把 JSON 与机型写进回执「阻塞」。
