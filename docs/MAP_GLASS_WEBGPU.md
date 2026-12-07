# 地图 WebGPU 玻璃：dev 开关与真机签字清单

> 状态：开玻璃后引擎自动择优（WebGPU 优先，失败回落 WebGL2；无 WebGPU 入口走 WebGL2，CSS 仅 dev 强制或关玻璃时出现）。`?glass=old|new|css` 仅 dev 探针。
> 适用范围：手机地图页玻璃层（顶部分类 `dock` / 来源条 `source` / 半屏 `sheet` / 交通 `transit-panel` / 叮叮车 `bus-panel` / 折叠双浮钮 `float-left` & `float-right` / 折叠与浮卡态底栏 `map-dock` / 图钉 `pin` / 显示设置 `display-settings`）。

## 1. dev 开关

| 参数 | 作用 | 作用域 |
| --- | --- | --- |
| `?glass=old` | 强制旧 WebGL2 折射基线 | 仅 `import.meta.dev` |
| `?glass=new` | 尝试 WebGPU 折射；拿不到 device 自动回落旧路径 | 仅 `import.meta.dev` |
| `?glass=css` | 强制 CSS 兜底（不挂引擎），供面板基线与探针 | 仅 `import.meta.dev` |
| `?fps=1` | 左上角显示页面 rAF 帧率与当前引擎档位（`webgpu` / `webgl2` / `css`） | 仅 `import.meta.dev` |
| `?glassPanel=display\|transit\|bus` | 打开对应面板，供面板级 parity 探针定点比较 | 仅 dev 探针 |
| `?fixture=pins200` | 探针用的 200 图钉压力场景 | 仅 dev 探针 |
| `?lat=&lng=&zoom=&bearing=` | 固定相机，供 A/B 同机位比较 | 仅 `import.meta.dev` |

生产构建里 `import.meta.dev` 为假，页面不会解析这些参数，也不会实例化新引擎。

## 2. 局域网真机调试（可信 HTTPS）

`window.isSecureContext` 只对可信来源为真。局域网 `http://<电脑局域网 IP>:3013` 不是安全上下文，`navigator.gpu` 会缺失，页面回落到 WebGL2 旧折射（旧渲染器可用时；只有关掉玻璃或旧渲染器不可用才落 `css`）——拿这种环境签 G1/G2 等于签了一份没跑过 WebGPU 的数据。真机签字必须走被手机信任的 HTTPS。

1. 电脑与手机接同一 Wi-Fi；电脑防火墙放行 3013 端口。
2. 本机装一次 [mkcert](https://github.com/FiloSottile/mkcert) 并信任本地 CA：`mkcert -install`。
3. 用电脑局域网 IP 签一张开发证书（`localhost` / `127.0.0.1` 一并写入，桌面自测也能用）：`mkcert -cert-file .tmp/dev-cert.pem -key-file .tmp/dev-key.pem localhost 127.0.0.1 <电脑局域网 IP>`。`.tmp/` 已被忽略，证书与私钥不入库。
4. 把 `mkcert -CAROOT` 目录下的 `rootCA.pem` 传到手机并装成受信任根证书：iOS 在「设置 → 通用 → VPN 与设备管理」装描述文件，再到「通用 → 关于本机 → 证书信任设置」打开完全信任；Android 在「设置 → 安全 → 加密与凭据 → 安装证书 → CA 证书」。
5. 启动：`npm run dev -- --host 0.0.0.0 --port 3013 --https.cert=.tmp/dev-cert.pem --https.key=.tmp/dev-key.pem`（不改 `nuxt.config`）。
6. 手机访问 `https://<电脑局域网 IP>:3013/map?glass=new&fps=1`。地址栏必须是 `https`；被降级回 `http` 时后续数字一律无效。
7. **签字前先验安全上下文**：手机浏览器控制台执行 `window.isSecureContext`，必须为 `true`；再执行 `Boolean(navigator.gpu)`，必须为 `true`。任一为假就停在这里先修证书信任，不要记 G1/G2。
8. 左上看浮层：`<fps> fps · <engine>`。engine 不是 `webgpu` 时先查 `chrome://gpu` / Safari 功能开关，不要直接记 G1/G2。
9. iOS 18+ 在「设置 → App → Safari → 高级 → 功能标志」；iOS 17 及更早在「设置 → Safari → 高级 → 功能标志」。确认 WebGPU 可用；不可用时本轮回落 WebGL2 旧折射（旧渲染器不可用才记 `css`），不签 G1/G2。

## 3. G1 双轨视觉一致性（GPU Parity + CSS 回落校验）

同机位、同 `lat/lng/zoom/bearing`、同 `glassStrengthScale`，按双轨口径校验每个目标（每档截 12 帧，间隔 ≥120 ms，等页面稳定 2.6 s 后采样）：

- **轨 1（GPU Parity）**：对比 `?glass=old`（WebGL2）与 `?glass=new`（WebGPU）在基线视图与全部大面板（含 `refractRim = 0.85` 边缘折射与 135° 菲涅耳切光）下的像素差异：
  - 中位 `mean` ≤ 3；
  - 差异像素占比 `diffPercent` ≤ 1.5%；
  - 引擎档 DOM 不得叠 `backdrop-filter`（零双绘）。
- **轨 2（CSS 回落检查）**：独立运行 `?glass=css`，确认无 WebGPU/WebGL2 画布、`backdrop-filter` 正常生效、面板矩形与 GPU 档一致且不越出视口边界。

大面板采用**均衡通透光学档**：`frost = 0.72`（浅色 72% / 深色 76%，暗底图自适应单向最高加护至 88%）、`rim = 0.55`、`bandEdges = 'top'`、`band = 24`（24px 上沿折射带）、`refractRim = 0.85`（135° 对角菲涅耳高光）、`radiusPx = 26`；抽屉双相舞台拖拽与 `half ↔ expanded` 过渡期通过 `intersectGlassRect(aside, stage)` 仅对可见交集矩形采样，杜绝上方空白玻璃框与下圆角越界。

| target id | 元素 | 参数（radius, strengthMul, frost, rim, bandEdges, radiusPx, band, refractRim） | 同屏与互斥条件 |
| --- | --- | --- | --- |
| `dock` | 顶部分类 chips 玻璃壳 | `(0.5, 2, 0.25, 1, 'all', -, 0, 0)` | 折叠态显示 |
| `source` | 顶部底图来源条 | `(0.5, 1.8, 0.28, 0.85, 'all', -, 0, 0.75)` | 折叠态且显示设置关闭时 |
| `sheet` | 半屏/展开抽屉外壳 | `(0.008, 3, 0.72, 0.55, 'top', 26, 24, 0.85)` | 与交通/叮叮车三选一；与 `map-dock` 互斥 |
| `transit-panel` | 校外公交面板 | `(0.008, 3, 0.72, 0.55, 'top', 26, 24, 0.85)` | 交通打开时替换 `sheet` |
| `bus-panel` | 叮叮车面板 | `(0.008, 3, 0.72, 0.55, 'top', 26, 24, 0.85)` | 叮叮车打开时替换 `sheet` |
| `float-left` | 折叠态「附近活动」浮钮 | `(0.5, 2.2, 0.28, 0.72, 'all', 22, 0, 0.90)` | 仅折叠态且非叮叮车视图 |
| `float-right` | 折叠态「叮叮车」浮钮 | `(0.5, 2.2, 0.28, 0.72, 'all', 22, 0, 0.90)` | 仅折叠态且非叮叮车视图 |
| `map-dock` | 地图底部合成块 / 浮卡底栏 | `(0.24, 2.2, 0.65, 0.55, 'all', 24, 0, 0.80)` | 仅折叠态与独立浮卡态，与 `sheet` 严格互斥 |
| `pin` | 图钉 popover | `(0.055, 2.2, 0.16, 1, 'all', 14, 0, 0)` | 选中点位时 |
| `display-settings` | 显示设置面板 | `(0.1, 1.4, 0.72, 0.55, 'top', 8, 24, 0.85)` | 手动打开时（自动收起抽屉） |

target **种类共 10 个**，受互斥约束同屏最多 6 个（折叠态：`dock` + `source` + `float-left` + `float-right` + `map-dock` + `pin`；半屏/展开态仅 1 个主面板；独立浮卡态仅主面板 + `map-dock`），全部在 WebGPU `MAX_GLASS_QUADS = 8` 缓冲区上限内。所有注册给引擎的 DOM 节点均显式声明 `data-glass-target="<id>"`，并在 GPU 激活时禁用 DOM `backdrop-filter` 杜绝双绘。

**上传预算**：每 target 按 bbox 以 `GLASS_UPLOAD_SCALE = 0.5` 拷贝，上传像素 = `0.25 × Σ(target CSS 面积) / 视口面积`；半屏 ≤ 40% 全屏、展开 ≤ 60%。`scripts/probe-fps.mjs` 同步校验 `missingTargets: []` 以及半屏 ≤ 40% / 展开 ≤ 60% 上限。

面板级比较只比玻璃底面：探针在截图前隐藏目标子树、其他 target 元素及非 target 浮层，避免实时文本与覆盖层干扰。判定要求 `data-glass-targets` 与引擎实际 `data-glass-quads` 均含面板 id、轨 1 `old=webgl2` / `new=webgpu` 且 `mean ≤ 3` / `diffPercent ≤ 1.5%`、轨 2 `css` 无 GPU 画布且 `backdrop-filter` 生效不越界；显示设置另要求 `panelRect.top >= dockRect.bottom`。

> 软纹理同源：新引擎的 `sampleSoft` 与旧档 `uBlurScene` 一样取**整帧地图**先 0.5×、再缩到 1/20，而不是对 bbox 裁切结果做缩略图。纹理生命周期同样按「先建新、成功后再销毁旧」处理：主纹理或软纹理创建失败时保留旧纹理、写 `data-glass-error` 并停止按已上传采样，避免后续帧引用已释放对象。bbox 的 CSS 坐标常带小数，先裁后缩会把亚像素相位带进双线性上采样，面板上表现为整片低频色块偏移（本机曾达 mean 4.75）。本机回归（390×844、DPR 2、Chrome 131、NVIDIA Blackwell）：显示设置 mean 0.91 / diffPercent 0.35（headless 单跑 0.04 / 0.06）；交通 0.562 / 0.07；叮叮车 0.546 / 0.09（宽窄两次 0.552–0.546 / 0.09–0.13），均低于阈值；基线 mean 0.04 / 0.06，负控 0.54 / 2.62。此前显示设置 diffPercent 2.79 的残差全部来自压在玻璃上的地图来源条（非 target 的 `.map-glass-shell`）；探针把它与面板子树一起隐藏后降到 0.06，不是玻璃公式差异。

### iOS Safari 签字

签字前提：按第 2 节第 7 步确认 `window.isSecureContext === true` 且 `navigator.gpu` 存在；不满足的机型不填表。

| 目标 | 系统版本 | mean | diffPercent | 截图/JSON | 结论 | 签字/日期 |
| --- | --- | --- | --- | --- | --- | --- |
| dock | iOS __ |  |  |  |  |  |
| 半屏 sheet | iOS __ |  |  |  |  |  |
| 图钉 popover | iOS __ |  |  |  |  |  |
| 交通面板 | iOS __ |  |  |  |  |  |
| 叮叮车面板 | iOS __ |  |  |  |  |  |
| 显示设置 | iOS __ |  |  |  |  |  |

### Android Chrome 签字

| 目标 | 系统版本 | mean | diffPercent | 截图/JSON | 结论 | 签字/日期 |
| --- | --- | --- | --- | --- | --- | --- |
| dock | Android __ |  |  |  |  |  |
| 半屏 sheet | Android __ |  |  |  |  |  |
| 图钉 popover | Android __ |  |  |  |  |  |
| 交通面板 | Android __ |  |  |  |  |  |
| 叮叮车面板 | Android __ |  |  |  |  |  |
| 显示设置 | Android __ |  |  |  |  |  |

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

结果 JSON 关键字段：`baseline`、`ratios`、`g2`、`saturation.capped`、`errorsIgnoredByKind`、`serverErrors`、`problems`；每场景的 `frameCost.p95GapMs` 记录 95 分位帧间隔，`budget` 记录 `targetCount` / `quadCount` / `uploadPercent`（按 `data-glass-targets` 实测算上传面积），并输出 `missingTargets` / `hiddenTargets`（后者为匹配到但当前不可见的 target，不计入面积）。缺 `old` 基线或 `old` 引擎不是 `webgl2` 时脚本非零退出。`errorsIgnoredByKind` 按 warnings / network / dev500 计数；`serverErrors` 另外记录响应状态 ≥500 的 URL，供签字前核对被 dev500 白名单放过的请求。只有字体资源失败可按 URL 忽略，地图瓦片、纹理与脚本失败仍判红。本机（390×844、DPR 2、RTX 50 系）半屏/展开静止均 240.3–240.4 fps、p95 4.3 ms；展开态叠加显示设置后仍 240.4 fps / p95 4.3 ms，即 2 个 target 没有拉高帧耗（本机被 240 Hz 刷新率钳住，绝对值只作回归）。

### 真机 G2 签字

签字前提：按第 2 节第 7 步确认 `window.isSecureContext === true` 且 `navigator.gpu` 存在；脚本与真机都必须是可信 HTTPS 页面。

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

- 无 WebGPU 入口（`navigator.gpu` 缺失）：自动择优判 `webgl2`，走旧 WebGL2 路径。适配器/设备创建失败、`device.lost` 且重试耗尽：挂载阶段回落旧 WebGL2。面板使用 `backdrop-filter` 的 CSS 兜底；只有 dev `?glass=css` 或关闭玻璃时 `glassEngine` 才是 `css`，不出现空白玻璃。
- 浮层 engine 长期为 `css`：查 WebGPU 支持与 `device.lost`，本轮不签。
- 任一目标 G1 超阈值：先查 bbox/半纹素/预乘，再调 `strength`/`blur`，不靠调参掩盖。
- 任一场景 G2 不达标：用 `?glass=old` 复现/对照，不切生产；必要时把灰度 holdout 调 100 全量回滚旧实现，把 JSON 与机型写进回执「阻塞」。

## 6. 本轮未迁移的目标

| 目标 | 现状 | 不迁理由 |
| --- | --- | --- |
| `OfficialCampusPlan` | 桌面端单实例详情卡，挂在页面自身容器 | 只在桌面详情态出现，不覆盖地图持续背景，且其背景与圆角由独立卡片样式决定；纳入折射会改桌面视觉，却不在手机 G1/G2 的测量面内 |
| `GalleryTile` | 地图页未直接挂载（`app/pages/map/index.vue` 无实例） | 图库详情路由，无地图背景可折射；如后续进入地图浮层，再按 `display-settings` 同一路径登记 |
## 7. 灰度与回滚（T-047 W5）

- **ratio 是 holdout 百分比**：`hash(deviceId) % 100 < ratio` 的设备留在旧 WebGL2 实现，其余进 WebGPU。不是放量比例。初值 5%，N4 期间只降不升，收尾 0；回滚改回 100。
- **分桶**：`app/gpu/glass/rollout.ts` 的 `hashGlassDeviceId`（FNV-1a 32 位）取 `% 100`；同一 deviceId 在任何端得到同一个桶。deviceId 由 `resolveGlassDeviceId()` 读取 localStorage `yeu:glass-device:v1`，首次生成 `crypto.randomUUID()`，不采集设备指纹字段；原始 id 不出端，埋点只发 16 进制哈希。
- **裁决顺序**（`resolveGlassRollout`）：kill switch（`forced: 'webgl2'`）→ 能力探测（无 `navigator.gpu` 恒 `webgl2`）→ 强制 `webgpu`（仍受能力约束）→ 分桶；空 deviceId 按未知设备留在旧实现。
- **埋点**：复用 `/api/public/track`（`shared/schemas/server.ts` 的 `visitorTrackSchema`），不新建上报栈。
- **档位来源**：`runtimeConfig.public.glassHoldoutRatio`（默认 5，`NUXT_PUBLIC_GLASS_HOLDOUT_RATIO` 可覆盖）；dev 下 `?glassHoldout=N` 覆盖它，生产忽略该 query。`useGlassRollout()`（`app/composables/useGlassRollout.ts`）把档位、设备 id 与裁决收在一处，SSR 无 window / 无 deviceId 一律 `webgl2`。
- **地图页接线**：产品路径不再读用户偏好，`resolveGlassIntent()` 在 dev 参数之后按灰度裁决：`glassRollout.variant === 'webgl2'` 时判 `webgl2`（`supportsWebGpu ? 'holdout' : 'unsupported'`），否则 `webgpu`；`isWebGpuGlassRequested()` 只在 `variant === 'webgpu' && deviceId` 时为真。dev 的 `?glass=new|old|css` 覆盖优先（`new` 强制 WebGPU，`old` 强制旧管线，`css` 不挂任何引擎）。挂载 WebGPU 前先 `detachMapGlass()` 移除旧画布，保证同一时刻最多一块玻璃 canvas；`variant === 'webgl2'` 时不创建 WebGPU 画布，旧路径行为不变。

| action | 触发时机 | meta |
| --- | --- | --- |
| `glass_rollout_exposed` | 地图页拿到裁决时，每设备每次进图页一次 | `device_id_hash` / `glass_variant` / `bucket` / `holdout_ratio` / `attempted` |
| `glass_fallback` | 运行期观测：从 WebGPU 回落 WebGL2（device lost、创建失败等）；**不计入 E6 分子** | `device_id_hash` / `glass_variant: webgl2` / `reason` |
| `old_glass_instantiated` | 旧实现被实例化（E6 分子）：只在旧管线 `start()` 或 `getContext('webgl2')` 成功后上报，不在模块顶层；仅旧管线实例化时发：holdout/unsupported 直走旧管线，或意图 WebGPU 但 level-unavailable / create-failed / mount-error / device-lost 重试耗尽后回落 | `device_id_hash` / `glass_variant: webgl2` / `intended_variant: webgpu\|webgl2` / `reason: holdout\|unsupported\|device-lost\|init-failed\|forced` |
| `glass_pageerror` | 玻璃页出现未捕获错误 | `device_id_hash` / `glass_variant` / `message`（截断 200 字） |

- **E6 口径**（spec §8，2026-12-03 lead 裁决）：7 天窗口；回落率分子 = `old_glass_instantiated` 里 **`intended_variant = webgpu`** 的去重设备数，`intended_variant = webgl2`（holdout / unsupported / forced）明确排除，**不用 `glass_fallback` 替代分子**；分母 = 窗口内真正尝试过 WebGPU 的非 holdout 设备数（`glass_rollout_exposed` 中 `glass_variant = webgpu` **且 `attempted = true`** 去重；桌面 / 关玻璃 / 从未挂载的设备 `attempted = false`，不进分母）。回落率 **< 1%**；pageerror 率 = 出现 `glass_pageerror` 的新实现设备数 ÷ 新实现设备数，**≤ 0.1%**；该事件只带 `glass_variant`，判「未回落」需与 `old_glass_instantiated` 按 `device_id_hash` join。分母都按 `device_id_hash` 去重，每设备一次。
- **回滚**：① 单机/单渠道 kill switch，`forced: 'webgl2'` 即刻生效，不必发版；② 全量回滚把 holdout ratio 改 100 发版，或回退到删旧实现前打的 tag `pre-webgpu-glass-removal`；③ 灰度调档只能降 ratio，每次调整记进 `tasks/T-047-glass-rollout/report-domain-e.md`。
- **意图写入**：`onMounted` 调一次 `setGlassIntendedVariant(variant, reason)`（`app/gpu/glass/legacy-instantiated.ts` 模块级状态），notifier 发事件时读取；WebGPU 路径失败改在 `device-lost` 分支重标 `reason`。`holdout` / `unsupported` / `forced` 都写 `intended_variant: webgl2`，只有「意图新实现却实例化旧管线」才落 `webgpu`。
- **事件接线点**（`app/pages/map/index.vue`）：`onMounted` 先写意图、再发一次 `glass_rollout_exposed`；`glass_pageerror` 模块级上限 3 条且按 message 去重（`GLASS_PAGEERROR_SESSION_LIMIT`，跨路由存活），防止打满 `/api/public/track` 的 60/min/IP 配额后 429 被静默吞掉、事故期数据反而丢失；`surface.onLost` 重试耗尽发 `glass_fallback`（`device-lost`）；`surface.ready` 超时发 `glass_fallback`（`create-failed`）；`window` 的 `error` 事件里消息命中 `/webgpu|glass/i` 才发 `glass_pageerror`；`old_glass_instantiated` 仍只由旧 composable `start()` 成功后触发一次。
- **实测（2026-12-03，dev :3100，Chrome 131 390×844，WebGPU 可用）**：`?glassHoldout=0` → 裁决 `webgpu`、`bucket 30`、`[data-glass-canvas="webgpu"]` 1 个；`?glassHoldout=100` → 裁决 `webgl2`、WebGPU 画布 0、旧画布 1、exposed 的 `holdout_ratio: 100`。四个事件 payload 均通过 `visitorTrackSchema`；意图字段实测：`?glassHoldout=0` 的 `old_glass_instantiated` 带 `intended_variant: webgpu / reason: init-failed`（计入 E6 分子），`?glassHoldout=100` 带 `intended_variant: webgl2 / reason: holdout`（排除）；该 dev 实例（并行域启动、未配 secret）的 `/api/public/track` 返回 500 `Admin session secret is not configured`，故 2xx 待环境补 secret 后复测。
- **已定口径（2026-12-03）**：`old_glass_instantiated` 有两类来源——① holdout / unsupported 直接走旧管线（`intended_variant = webgl2`，查询侧排除）；② 意图 WebGPU 但 `level-unavailable` / `create-failed` / `mount-error` / `device-lost` 重试耗尽后回落（`intended_variant = webgpu`，计入分子）。正常跑起来的 WebGPU 设备不发该事件；E6 分子靠 `intended_variant` 过滤，不新增 `glass_fallback` 当分子。
- **现状**：R1 骨架 + R2/R3 接线已落（`scripts/glass-rollout.test.ts` 27 例、`scripts/glass-rollout-wiring.test.ts` 10 例）。生产按 `glassHoldoutRatio` 裁决：默认 5% 设备留在旧路径、95% 尝试 WebGPU；把 ratio 调 100 即全量回滚到旧实现。
