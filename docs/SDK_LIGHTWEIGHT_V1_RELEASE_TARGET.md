# 轻量级 SDK 初版发布目标（v1.0-web）

- **依据基线**：[轻量级架构设计方案](SDK_LIGHTWEIGHT_ARCHITECTURE_DESIGN.md)、[架构复审约束](SDK_LIGHTWEIGHT_ARCHITECTURE_DESIGN_GPT_REVIEW.md)、[轻量级实施记录与验收清单](SDK_LIGHTWEIGHT_IMPLEMENTATION.md)、[SDK 发布与验证规范](SDK_RELEASE.md)
- **代码基准**：`feature/lightweight-sdk` 分支 `703dc82`（当前已生成隔离 ABI 52 候选包，但因同画质飞行与交互延迟尚未通过门禁，默认生产入口仍停留在 ABI 49）
- **核心发布原则**：**初版发布范围收敛为 Web 端最小可用实现（v1.0-web），加速首个高质量版本闭环上线；同时 SDK 内核开发 100% 严守跨端轻量架构设计红线，确保后续扩展微信小程序与手机端时无需推翻重构。**

---

## 一、版本定位与范围边界

### 1.1 纳入初版范围（In-Scope）

- **唯一官方支持端**：桌面端现代 Web 浏览器（Chromium / Firefox / Safari，完整支持 **WebGL 2.0** 与 **WebGL 1.0** 回退）。
- **双执行模式**：默认支持 **Web Worker** 异步调度，同时完整支持 **Direct 主线程** 执行（作为未来微信小程序单线程架构的持续可运行验证基线），统一入口为 [lightweight_viewer.js](../adapters/browser/lightweight_viewer.js)。
- **核心三维场景能力**（严守轻量化定位，聚焦基础真实三维地球/地形能力，不做重型 GIS 扩展）：
  - **地形几何**：支持全球三维球面（Globe）与局部平面（Planar）地形，严格维护 CBDAM 4-8 菱形 DAG 原生无缝闭合缩放（零 Skirt、零 Geomorphing）。
  - **影像纹理**：支持标准 `4×2` `EPSG:4326` 影像源直通加载、多层级自适应覆盖与运行时无缝切换源；Web 墨卡托（`EPSG:3857`）通过离线转投影脚本 [reproject_mercator_tiles.py](../scripts/reproject_mercator_tiles.py) 转换为 `4×2` 4326 瓦片使用。
  - **基础真实感场景**：基于 CBDAM 解码格网中心差分的 `int8x4` 地表梯度法线太阳平行光照明（[surface_normals.js](../sdk/js/terrain/surface_normals.js)）、解析单次 Rayleigh/Mie 大气散射、距离雾、太阳盘与太空程序化星空（[viewer_environment.js](../adapters/webgl/viewer_environment.js)）。
  - **交互与高程能力**：鼠标拖拽平移、滚轮滑窗防抖缩放、倾角/方位旋转、惯性、`flyTo` 飞抵、基于数据集安全声明的近地防穿地约束（[ground_envelope.js](../sdk/js/terrain/ground_envelope.js)），以及公共 `queryTerrain` / `sampleTerrain` / `sampleRenderedSurface` 高程接口（[viewer_api.js](../sdk/js/api/viewer_api.js)）。
- **正式交付产物**：
  1. **轻量 Web SDK 发行包**（经 [stage_lightweight_sdk.js](../scripts/stage_lightweight_sdk.js) 原子暂存，附统一 SHA-256 `manifest.json`）：`terra_sdk.wasm`（ABI 52）、`terra_browser_bundle.js`、`terra_worker.js` 及类型声明 [terra_viewer.d.ts](../sdk/js/api/terra_viewer.d.ts)。
  2. **C++14 Native 核心与既有兼容基线**：保持 `Terra::core`、`Terra::codec`、`Terra::frame`、`Terra::c_api`、地形服务、数据构建器与桌面参考客户端零退化、零编译警告。
  3. **Web 配套测试 Demo 与本机部署**：100% 经由公共 `TerraViewer` API 驱动的 [apps/site/demo/app.js](../apps/site/demo/app.js)（含默认折叠的零开销诊断 HUD 与 S1–S5 一键场景回放），替换旧运行时并部署至本机 `18766` 手工测试服务。

### 1.2 明确不纳入初版范围（Out-of-Scope，延后至 v1.1+）

- 微信小程序正式发版包验收、微信开发者工具自动化、iOS / Android 微信真机标定（真实 `WXWebAssembly.Memory` 上限、真实在线 `wx.cloud.callContainer`、iOS Jetsam 内存水位）。
- 手机浏览器 H5（iOS Safari / Android Chrome）真机物理内存标定与移动触屏手势专项调优。
- 端侧 Shader 级 `EPSG:3857` 实时非线性重采样。
- KTX2 / ETC2 / ASTC 等 GPU 压缩纹理上传管线。
- 矢量瓦片、3D Tiles、倾斜摄影、实时阴影贴图（Shadow Map）及复杂 GIS 空间分析功能。

> **多端适配器保留契约**：暂不发版微信小程序不等于退回浏览器耦合实现。仓内既有 `adapters/miniprogram/` HAL 适配（如 [adapters/miniprogram/lightweight_viewer.js](../adapters/miniprogram/lightweight_viewer.js)）及其契约测试保持可编译、可运行、不引入结构性退化，仅不作为 `v1.0-web` 发版的真机阻塞门禁。

---

## 二、架构合规红线（只发 Web 也不可妥协的设计约束）

为防止因“先发 Web”在主路径中重新引入平台耦合或绕过轻量核心原则，`v1.0-web` 的所有代码改动必须严格满足以下 6 条架构红线：

1. **核心层零 DOM / 零浏览器全局 API**：
   `sdk/src/**`、`adapters/wasm/lightweight/**` 与 `sdk/js/**` 严禁直接引用 `window`、`document`、`fetch`、`requestAnimationFrame`、`Image`、`Worker`、`HTMLElement` 等宿主对象。所有平台能力严格经由 4 个接口 HAL（`TaskRunner`、`TransportHAL`、`ImageDecodeHAL`、`RenderHAL`）注入；浏览器专属实现只允许存在于 `adapters/browser/` 与 `adapters/webgl/`。
2. **完整保留跨端异步调度与全口径预算底座**：
   - 保留 `TransportHAL.supportsPhysicalAbort` 驱动的 `logicalDemand`（排队即删）与 `physicalInFlight`（底层 Promise 最终结算才释放槽位/字节）双记账取消语义，不假设所有传输均可 0 ms 物理释放；
   - 保留 `TaskRunner`（[task_runner.js](../sdk/js/runtime/task_runner.js)）协作式时间片调度与 **Direct 无 Worker 执行路径**，保证所有核心调度可在单线程事件循环内受控推进；
   - 保留 [adapters/wasm/lightweight/CMakeLists.txt](../adapters/wasm/lightweight/CMakeLists.txt) 的 `-sIMPORTED_MEMORY=1` 宿主硬封顶 Wasm 线性内存模型与 [lightweight_profile.js](../sdk/js/runtime/lightweight_profile.js) 中的 `mini` / `mobile` / `desktop` 三档全口径容量预算结构（Wasm Arena + 共享 CPU 资产 + 输入/解码工作区 + GPU 几何/纹理 + 帧缓冲预留）。
3. **单一所有权 `FramePipeline` 与完整生命周期闭环**：
   禁止引入第二套调度器或分散资源账本。输入请求、图像检查/解码、共享 CPU 资产、Wasm Arena 与 GPU 资源必须全部收口在 [FramePipeline](../sdk/js/runtime/frame_pipeline.js) 及其方法拆分模块（含 [frame_surfaces.js](../sdk/js/runtime/frame_surfaces.js) 等）内，落实 `displayedCut` ← `surfaceStage` 完整闭合切面原子交接、`rootCut` 桥接、引用计数 Pin、`contextEpoch` 失效隔离与 `webglcontextlost/restored` 自动重建，以及 `destroy()` 后全部自有句柄与受管字节 100% 物理归零。
4. **WebGL 1.0 与 WebGL 2.0 洁净双路径**：
   渲染内核不得绑定 WebGL 2 独占参数作为唯一路径；保持单 Pass 零 `discard` 四象限着色器（[lightweight_surface.js](../adapters/webgl/lightweight_surface.js) + [quadrant_mesh.js](../sdk/js/terrain/quadrant_mesh.js)）及热绘制循环零 `gl.getError()`（[render_hal.js](../adapters/webgl/render_hal.js)）。
5. **CBDAM 拓扑与安全语义不降级**：
   - 保持 [lod.cpp](../sdk/src/frame/lod.cpp) 与 [terrain_model.cpp](../sdk/src/frame/terrain_model.cpp) 的增量 `O(changes)` 成员维护与有界游标批量读取；
   - [terra.cpp](../adapters/wasm/lightweight/terra.cpp#L244-L263) 严格区分 `OK` / `NO_DATA`（仅允许 `DETAIL` 且通过有界校验的 `patch_not_found`） / `FAILED` / `RETRY`，严禁将通用 HTTP 404/5xx 或根记录失败误转零残差平坦地形；
   - 近地防穿地安全上界必须来自可信数据集声明（`datasetId`、`contentRevision`、`bounds`、残差界），缺少声明时报告等待并限制危险下降，绝不以无依据常数伪造安全证明。
6. **正式切换默认入口并彻底退役旧运行时**：
   `v1.0-web` 达成门禁切换后，必须将默认 Web 构建/产品站点/服务入口切换至轻量 ABI 52，**物理移除**旧 ABI 49（~137 导出）、`WorldDisplayPlan`、`ResourceLedger`、`PartitionTask` 及对应旧运行时诊断字段，不再长期并行维护两套 Web 运行时。

---

## 三、初版（v1.0-web）可客观判定的发布验收门禁

所有验收指标均在本机 Linux 工作站通过自动化门禁客观判定，不以主观视觉感受或离线空渲染虚拟时钟冒充真实浏览器帧率证明：

| 门禁层级 | 验收项 | 硬性达标阈值 | 当前基准状态（`703dc82` 实测） |
| :--- | :--- | :--- | :--- |
| **Layer 0<br>体量与边界** | C ABI 导出数量 | `< 25` 个 | `23` 个（已达标，见 [CMakeLists.txt](../adapters/wasm/lightweight/CMakeLists.txt#L32)） |
| | `terra_sdk.wasm` 体积 | `<= 150 KiB` | `115,810 B`（`113.1 KiB`，已达标） |
| | Web 交付三件套总和<br>（`bundle + worker + wasm`） | `<= 800 KiB`（较现网部署 ABI 49 的 `2,411,220 B` 缩减 `> 65%`） | 候选包 `716,394 B`（`520,269 + 80,315 + 115,810 B`，`699.6 KiB`，缩减 `70.3%`，已达标） |
| | 编译警告 & 跨执行路径一致性 | Native 与 Wasm 编译 **0 `warning:`**；Native / Direct Wasm / Worker Wasm 几何输出逐字节一致；`sdk/js/**` 与 `adapters/wasm/lightweight/**` 静态扫描零浏览器全局依赖 | 编译 0 警告、字节一致已通过；静态零 DOM 边界检查待补充 |
| **Layer 1<br>生命周期不变量** | 确定性状态机与资源账本契约 | JS / Wasm 契约套全通过；双槽原子交接、引用计数 Pin、不可物理中断槽位、`IMPORTED_MEMORY` 硬封顶、`destroy()` 归零 100% 通过 | 已通过 |
| **Layer 2<br>真实 WebGL 性能与画质** | **B2 北京斜视同画质飞行**<br>（`1280×757`、`DPR=1`、地形/影像 SSE `1.25 px`） | Worker 与 Direct 均通过：全程 **0 空白帧**；无异常容量卡死；**停飞后双达标收敛 `<= 1.5 s`**（对比 B1 对照组 Direct `23.067 s` / Worker `19.782 s`）；受管内存 `<= desktop` 上限（`384 MiB`） | **未通过**（[report.json](../viewer_verify_output/candidate-b2.UMt2eP/suite/report.json)：Direct 高程池触及 `62,896,608 B > 60 MiB` 卡死；Worker 根+可见几何需 `55,156,456 B > 48 MiB`、初始影像误差 `52,273.77 px`） |
| | **交互响应延迟**（60 Hz CDP 可信滚轮/拖拽） | `inputToSubmit P95 <= 16.7 ms`（1 帧内完成输入到绘制提交） | **未通过**（[report.json](../viewer_verify_output/candidate-viewer.5AfBSM/suite/report.json)：`inputToApply P95 = 29.0 ms`、`inputToSubmit P95 = 30.0 ms`，其中绘制提交本身 `P95 = 1.6 ms`） |
| | **主线程帧时与长帧** | 真实墙上时钟帧耗时 `P95 <= 8 ms`、`P99 <= 12 ms`（Direct 无 Worker `P95 <= 12 ms`）；连续交互/飞行 **`> 50 ms` 长任务 = 0 次** | 待在达标 B2 与 S1–S5 全程下实测验收 |
| | **后台原子步切片控制** | `TaskRunner` 常规后台原子步 `<= 2.5 ms`，无明显高耗时单步阻塞 | **未通过**（[summary.json](../viewer_verify_output/candidate-gates.VwkX8R/web/summary.json) 对应根场景记录 `3.4–5.9 ms`，B2 Direct 达 `11.8 ms` / 892 次超限） |
| | **视觉对齐、场景与恢复** | WebGL 1.0 & WebGL 2.0 校准 `(z,x,y)` 瓦片逐像素零差异/零覆盖缺口；**S1–S5**（定义于 [lightweight_scenarios.js](../apps/miniprogram/utils/lightweight_scenarios.js)）在真实 WebGL1/2 浏览器全通过并输出 JSON 报告；Context Lost 自动恢复前后画面一致 | 校准像素通过；S1–S5 真实浏览器整套自动门禁及自动恢复待收口 |
| **交付与部署** | 默认入口替换与 `18766` 上线 | `verify_baseline.sh`、`verify_sdk_release.sh`、`verify_lightweight_core.sh`、`verify_lightweight_surface.sh` 全绿且零警告；默认站点/包输出切换为 ABI 52；旧 ABI 49 运行时已清理；`18766` 服务完成部署且测试浏览器/进程/上游请求残留为 0 | **未切换**（`18766` 服务仍运行 ABI 49） |

---

## 四、达成初版发布的最小收敛路径（M1–M5）

在收敛掉多端真机标定阻塞后，从 `703dc82` 到达 `v1.0-web` 正式发版按以下 5 个里程碑推进：

### M1：联合容量准入与影像调度重构（攻克 B2 同画质飞行失败）

- **全链路容量闭环**：在 [terrain_navigation.js](../sdk/js/terrain/terrain_navigation.js) 与原生 `terra_step` 之间建立准确的容量预算折算——将常驻根切面、视锥可见几何、`shaded` 每顶点 16 B 以及 `quadrant_mesh` 顶点膨胀系数计入下发的 `mesh_bytes` 约束，确保原生发布的切面可直接通过 [frame_surfaces.js](../sdk/js/runtime/frame_surfaces.js) 准入（容量受限时按容限有序降级 `feasibleThreshold`，避免生成超大整切面再被整体拒收）。
- **高程池主动回收与租约解绑**：改进高程存储淘汰优先级与过期 capture 租约释放节奏，消除视角转向期间因旧片段占位触发的 `60 MiB` 原生高程池卡死。
- **影像按误差全局配额 + 并发拉取**：将 [terrain_scene.js](../sdk/js/terrain/terrain_scene.js#L164-L242) 中按 draw 遍历顺序贪心消耗 `maximumTiles` 的逻辑，改造为基于 `projectedTexelBound`（[imagery_error.js](../sdk/js/terrain/imagery_error.js)）的**全屏最大误差优先分配**；将细影像下载从 `for + await` 串行循环改为受控并发批量拉取，并与地形切面发布彻底解耦，达成 B2 停飞后 `<= 1.5 s` 双指标收敛。

### M2：输入同帧提交与单步原子耗时压缩（攻克延迟与长帧）

- **消除双帧输入延迟**：梳理 `TerraInteractionController`（[terra_interaction_controller.js](../sdk/js/interaction/terra_interaction_controller.js)）与 `FrameCoordinator`（[frame_coordinator.js](../sdk/js/runtime/frame_coordinator.js)）的同帧协同，避免输入应用与渲染提交跨两帧排队，将 60 Hz 滚轮 `inputToSubmit P95` 从 `30.0 ms` 压至 `<= 16.7 ms`。
- **拆小超过 `2.5 ms` 的原子步**：Profiler 定位并切分耗时超限的同步步进（重点覆盖 [core_facade.js](../adapters/wasm/lightweight/core_facade.js) 的 `exchangeSteps`/`captureSteps`、[surface_normals.js](../sdk/js/terrain/surface_normals.js)、[quadrant_mesh.js](../sdk/js/terrain/quadrant_mesh.js) 以及 GPU 上传准备路径），并在活跃交互期间由调度器优先保障交互提交帧预算。

### M3：补齐 Web 体验策略与自动化门禁

- **可配置运动态动态 SSE 与 `flyTo` 终点预取**：在产品默认配置下支持运动中适度放宽目标 SSE、停止后恢复静止高精度 SSE，并在 `flyTo` 起飞阶段对终点低中层地形/影像瓦片发起预取；同时保留严格开关以供固定同画质门禁（如 B2 `SSE=1.25`）独立对比验证。
- **完善 Layer 0 / Layer 2 门禁**：落地 WebGL1 & WebGL2 双后端下的 S1–S5 真实浏览器自动门禁（含 Context Lost 自动恢复），并在自动化检查中加入 `sdk/js/**` 与 `adapters/wasm/lightweight/**` 零 DOM/浏览器全局 API 依赖校验。

### M4：切换默认 Web 入口、对齐 Demo 并退役旧 ABI 49

- **产品包与构建脚本切换**：更新 [build_product_site.js](../scripts/build_product_site.js) 及发布脚本默认使用轻量 ABI 52 产物，不再依赖外部环境变量切换候选版本。
- **Web Demo 全面对齐**：更新 [apps/site/demo/app.js](../apps/site/demo/app.js) 中的状态栏与诊断面板字段读取逻辑，匹配轻量 `getStatus()` / `diagnosticsSnapshot()` 结构，消除基于旧运行时字段导致的 `-` 或 `0` 失真展示。
- **物理清理旧运行时**：移除旧 ABI 49（~137 导出）、`WorldDisplayPlan`、`ResourceLedger`、`PartitionTask` 等遗留运行时路径，并同步清理 [terra_viewer.d.ts](../sdk/js/api/terra_viewer.d.ts) 中的过期诊断结构定义。

### M5：全量门禁复核与 `18766` 本机正式上线

- 在挂载校验通过后完整执行 [verify_baseline.sh](../scripts/verify_baseline.sh)、[verify_sdk_release.sh](../scripts/verify_sdk_release.sh)、[verify_lightweight_core.sh](../scripts/verify_lightweight_core.sh) 与 [verify_lightweight_surface.sh](../scripts/verify_lightweight_surface.sh)（含 B2 同画质与 S1–S5），确保全套零警告通过。
- 重建并重启本机 `terra-sdk-web-local.service`（端口 `18766`），核验静态资产 SHA-256 与发布清单一致，且确认无测试浏览器、临时服务或上游请求残留后交付初版。

---

## 五、向后续版本（v1.1 多端扩展）的衔接保障

由于 `v1.0-web` 在开发期已强制锁定 4-HAL、单 Pass WebGL1 路径、Direct 无 Worker 执行、双记账取消与档位预算边界，后续扩展 **v1.1（微信小程序 + 手机端 H5）** 仅需增量完成以下 3 项工作，不涉及内核重构：

1. **小程序入口与手势细节收口**：修正 [apps/miniprogram/app.json](../apps/miniprogram/app.json) 源码默认页顺位，并完善 [terra_miniprogram_interaction.js](../adapters/miniprogram/terra_miniprogram_interaction.js) 双指转单指衔接状态机。
2. **低配硬件降级与包体安全余量**：补充 `< 8` 纹理单元或仅 `mediump` 片元精度设备的降级着色路径（如关闭 crossfade 回退为单套 4 纹理单元），并保持小程序核心包体（Wasm + minified JS，当前合计 `357,911 B` 距 `350 KiB` 上限余 `489 B`）留出安全裕度。
3. **Layer 3 真机与 DevTools 标定**：在微信开发者工具、iOS / Android 微信真机与手机浏览器上实测运行 **S1–S6**（含 `mini` 档受管 `96 MiB` 与真机 PSS/Jetsam 水位），完成跨端默认档位参数最终定标。
