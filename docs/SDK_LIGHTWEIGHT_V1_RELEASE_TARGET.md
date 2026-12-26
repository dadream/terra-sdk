# 轻量级 SDK 初版发布目标（桌面 Web）

**首版交付一个能独立接入的桌面 Web SDK。** 用户可以打开地球或平面地图，操作相机，飞到指定地点后看到当地地形和影像，并在切换图源或恢复 WebGL 上下文后继续操作。放行以同一发行包在真实产品页面上的结果为准。

2026 年 12 月 26 日起，桌面 Web v1 功能范围冻结，发布前集中验证性能与回归。发行版本取自根 CMake 工程，当前为 `0.1.0`。下载文件、Web 清单和产品站须使用相同版本号；验收记录同时标明发行包 ID，以区分同一版本的多次候选构建。

当前桌面 Web 候选使用 **Wasm ABI 55 / Worker 协议 9**。浏览器包、Worker 和 Wasm 必须来自同一份清单。核对运行时、下载包和验收回执时使用发行包 ID 和文件哈希。当前进度见 [Web 产品化记录](SDK_LIGHTWEIGHT_WEB_M3_STATUS.md)，复测步骤见[性能基线方案](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md)。

第三节保留功能放行条件、`703dc82` 的历史缺口以及 [2026-11-28 首次本机交付的回执](SDK_LIGHTWEIGHT_IMPLEMENTATION.md#桌面-web-初版交付2026-11-28)（Web Wasm ABI 52 / Worker 协议 3）。第四节是当时的实施顺序。后续流式体验与 18766 人工签收采用[产品化计划](SDK_LIGHTWEIGHT_PRODUCTIZATION_PLAN.md)的里程碑编号。

设计与工程基线见[轻量级架构设计](SDK_LIGHTWEIGHT_ARCHITECTURE_DESIGN.md)、[架构复审](archive/SDK_LIGHTWEIGHT_ARCHITECTURE_DESIGN_GPT_REVIEW.md)和[SDK 发布与验证规范](SDK_RELEASE.md)。

## 一、版本定位与范围边界

### 1.1 首版支持范围与交付物

- 首版在本机 Linux 工作站的**桌面 Chromium** 上验收，使用真实 WebGL 2.0 并验证 WebGL 1.0 回退。当前着色器要求片元 `highp` 浮点精度至少 23 位、至少 8 个片元纹理单元。桌面 Firefox 与 macOS Safari 标为待验证，分别通过实际浏览器的核心功能冒烟后再列入官方支持范围。[着色器能力检查](../adapters/webgl/lightweight_surface.js#L27)
- 产品 Demo 默认配置 `workerUrl` 使用 **Web Worker**，独立接入也可将其设为 `null` 选择 **Direct 主线程模式**。两条路径共用公共 `TerraViewer` 入口。[浏览器适配器](../adapters/browser/lightweight_viewer.js#L29)
- **Globe 与 Planar** 分别呈现全球球面和局部平面地形，保持 CBDAM 4-8 菱形 DAG 原生无缝缩放。影像支持 `4×2`、`EPSG:4326`、多层级覆盖和运行时换源。`EPSG:3857` 影像经离线转投影后接入。[离线转换脚本](../scripts/reproject_mercator_tiles.py)
- 用户可通过**鼠标和公共相机 API** 拖拽、缩放、调整倾角与方位，使用惯性、`flyTo` 和近地下降保护。高程接口包括 `queryTerrain`、`sampleTerrain`、`sampleRenderedSurface`。保留基于 `int8x4` 地表梯度法线的太阳光照、Rayleigh/Mie 大气、距离雾、太阳盘和程序化星空。[公共 API](../sdk/js/api/viewer_api.js) · [地表法线](../tests/reference/sdk/js/terrain/surface_normals.js) · [场景环境](../adapters/webgl/viewer_environment.js)
- 从产品站下载的 **Web 发行包**包含同版本的 `terra_browser_bundle.js`、`terra_worker.js`、`terra_sdk.wasm`、`terra_viewer.d.ts` 和 `manifest.json`。清单标明版本、Web Wasm ABI、Worker 协议及逐文件 SHA-256。接入说明给出创建 Viewer 所需的画布、数据源和资产路径。[暂存脚本](../scripts/stage_lightweight_sdk.js) · [类型声明](../sdk/js/api/terra_viewer.d.ts)
- **本机 `18766` 服务**的 `/demo/globe/` 和 `/demo/planar/` 经公共 API 使用该发行包，提供相机操作和默认折叠的诊断面板。C++14 Native 核心、地形服务、构建器和桌面参考客户端沿用既有零警告回归基线。[产品 Demo](../apps/site/demo/app.js) · [基础回归](../scripts/verify_baseline.sh)

### 1.2 后续平台与功能边界

微信小程序发版、开发者工具及 iOS / Android 微信真机验收，手机 H5 真机内存与触屏调优，归入后续版本。仓内小程序 HAL 与已有契约测试继续参与常规回归。[小程序适配器](../adapters/miniprogram/lightweight_viewer.js)

端侧 `EPSG:3857` 实时重采样、KTX2 / ETC2 / ASTC 压缩纹理、矢量瓦片、3D Tiles、倾斜摄影、实时阴影与复杂 GIS 分析均在首版范围之外。

## 二、架构约束

1. **核心与平台分离。** `sdk/src/**`、`adapters/wasm/lightweight/**`、`sdk/js/**` 的平台能力经 `TaskRunner`、`TransportHAL`、`ImageDecodeHAL`、`RenderHAL` 注入。浏览器或 WebGL 适配器负责访问 `window`、`document`、全局 `fetch`、`Image`、`Worker` 等宿主对象。实现基线的共享相机模块直接引用 `requestAnimationFrame` 和 `cancelAnimationFrame`，本次迁移须修正实现并加入静态回归，检查直接引用时区分已注入的 `transport.fetch` 等方法。[相机时钟](../sdk/js/camera/terra_camera_motion.js#L156)
2. **调度、取消与容量有界。** 保留 Direct 协作式时间片、`logicalDemand` 与 `physicalInFlight` 双记账。取消逻辑需求时立即撤销排队任务，已发出的不可中断请求在底层 Promise 结算后释放槽位和字节。保留 `-sIMPORTED_MEMORY=1` 的宿主内存上限，以及 `mini`、`mobile`、`desktop` 三档对 Wasm、共享 CPU 资产、输入/解码、GPU 和帧缓冲的预算。[TaskRunner](../sdk/js/runtime/task_runner.js) · [Wasm 构建](../adapters/wasm/lightweight/CMakeLists.txt) · [档位配置](../sdk/js/runtime/lightweight_profile.js)
3. **资源归属与生命周期。** `FramePipeline` 统一负责请求、解码、CPU/Wasm 和 GPU 资源准入。`surfaceStage` 的整套资源就绪后原子替换 `displayedCut`，容量紧张时用 `rootCut` 过渡。保留引用计数 Pin 和 `contextEpoch` 隔离。WebGL 上下文恢复后重建所需资源，`destroy()` 完成后自有句柄、在途任务和受管字节归零。[FramePipeline](../sdk/js/runtime/frame_pipeline.js) · [切面交接](../sdk/js/runtime/frame_surfaces.js)
4. **WebGL 双路径。** 保持 WebGL 1.0 和 2.0 的单 Pass、零 `discard` 四象限着色器，热绘制循环保持零 `gl.getError()` 调用。[着色器](../adapters/webgl/lightweight_surface.js) · [象限几何](../sdk/js/terrain/quadrant_mesh.js) · [渲染 HAL](../adapters/webgl/render_hal.js)
5. **CBDAM 拓扑与安全语义。** 保留零 Skirt、零 Geomorphing、`O(changes)` 增量成员维护和有界游标读取。记录批处理区分 `OK` / `NO_DATA` / `FAILED` / `RETRY`。仅经有界校验的 `DETAIL/patch_not_found` 可记为 `NO_DATA`，普通 HTTP 404/5xx 和根记录失败沿错误或重试路径处理。近地安全上界取自与数据集 ID、内容版本、范围匹配的可信残差声明，缺少声明时报告等待并限制下降。[LOD](../sdk/src/frame/lod.cpp) · [地形模型](../sdk/src/frame/terrain_model.cpp) · [记录分类](../sdk/js/terrain/terrain_record.js) · [数值 ABI](../adapters/wasm/lightweight/terra.cpp#L244) · [近地保护](../sdk/js/terrain/ground_envelope.js)
6. **退役范围限于旧 Web 运行时及其调用方。** 默认 Web 构建、产品站与服务统一加载同一份 Web 发行包。迁移旧 Web 调用、诊断字段及对照测试后，清理 `WorldDisplayPlan`、`ResourceLedger`、`PartitionTask` 等旧 Web 路径。Native 的公共 `TERRA_C_API_VERSION` 为 49，由 Native 契约和回归独立维护。[Native 公共头](../sdk/include/terra/c_api/terra.h#L11)

## 三、Web 功能发布门禁

### 3.1 产品页面必须通过的操作

在桌面 Chromium 上使用候选发行包和默认 `desktop` 配置，打开真实产品的 Globe 与 Planar 页面。默认 Worker / WebGL2 路径在 Globe 执行下表各项，在 Planar 验证首屏、平移、缩放、转动与销毁。Globe 另在 Direct 模式及 WebGL1 回退下复核首次出图与目的地显示。已有 Direct / Worker × WebGL1 / WebGL2 组件回归继续执行。[浏览器验收记录](SDK_LIGHTWEIGHT_IMPLEMENTATION.md#发布包与功能验收)

| 操作 | 可观察的通过条件 |
| --- | --- |
| 首次打开、缩放与转动（S1、S3） | Globe 与 Planar 均显示各自的地形和影像。通过产品页面拖拽、滚轮缩放和旋转后，画面随相机更新。连续缩放、反向和大倾角转动时保持闭合覆盖，校准瓦片与对应位置对齐。 |
| 飞到已知目的地（S2） | 使用冻结地形和可区分起终点的影像，预先记录目的地的参考地形与瓦片标记。飞行中可使用粗层过渡。相机到达预定终点后，在受控本地数据的 **30 秒观察窗**内，`getSceneState().coverage.current` 为 `true`，已提交视图 `revisions.presented` 与目标视图 `revisions.desired` 一致，且画面中的地形和影像与目的地参考相符。仍显示旧视角、仅剩全球根覆盖或影像错位均判失败。观察窗沿用冻结导航用例的 `acceptanceMs`。[场景状态](../sdk/js/runtime/scene_state.js) · [冻结用例配置与结果](../viewer_verify_output/candidate-b2.UMt2eP/suite/report.json) |
| 查询、异常与重试（S4） | 在已知样点验证公共高程接口报告的高度、数据层级或受限状态。注入合法细节缺失及普通 404/5xx，检查粗层覆盖、错误分类、可重试错误恢复后的画面和在途槽位回收。[高程与近地语义](SDK_LIGHTWEIGHT_IMPLEMENTATION.md#phase-23-公开入口候选版本2026-11-26) |
| 切换图源与上下文恢复（S5） | 使用两套可区分的图源，其中一套由 `EPSG:3857` 离线转换。换源后画面应显示新源的对应瓦片。触发 WebGL 上下文丢失和恢复，核对恢复后的地形、图源及位置，并再次操作相机。 |
| 暂停、恢复与销毁 | 恢复后地图可以继续操作。等待 `destroy()` 完成，确认自有句柄、请求、Worker 和受管资源已释放，再清理测试浏览器及临时服务。 |

功能门禁须记录实际页面、发行包 ID、浏览器与执行模式、目标视图和画面证据。实现基线的 S2 在相机进入 `idle` 后即可记录 `completed`。须按上表逐项断言。必验项缺失、相机未到达、超时、过期视图、错误图源、空白画面或清理失败都应写入 JSON，并使门禁以非零状态退出。[现有场景回放](../apps/miniprogram/utils/lightweight_scenarios.js#L62)

连续真实交互还必须通过[常用交互产品验收契约（泰安专项）](SDK_LIGHTWEIGHT_WEB_INTERACTION_PRODUCT_CONTRACT.md)：平移/缩放/拉平/拉回/混合与中断恢复，不得仅凭单次操作或停手截图放行；独立性能门槛仍按第五节执行。

### 3.2 工程、发行与部署

| 验收项 | 放行条件 | 实现基线 `703dc82` 的证据与缺口 |
| --- | --- | --- |
| 轻量产物 | `terra_*` 导出数 < 25，Wasm 150 KiB 和 Web 三件套原始总大小 650 KiB 为建议值。 | 23 个导出，Wasm 为 115,810 B。浏览器 JS 520,269 B、Worker 80,315 B，三件套共 716,394 B，较旧站点缩减 70.3%。[构建与打包记录](SDK_LIGHTWEIGHT_IMPLEMENTATION.md#发布包与功能验收) |
| 核心与生命周期回归 | Native 与 Wasm 构建零 `warning:`，Native、Direct Wasm、Worker Wasm 几何输出逐字节一致，第二节的核心边界与资源契约通过。 | 已有构建、几何和资源契约通过。共享相机时钟的宿主引用及对应静态检查待修正。[核心与浏览器回归](SDK_LIGHTWEIGHT_IMPLEMENTATION.md#发布包与功能验收) |
| 产品功能 | 第 3.1 节的页面操作逐项通过。 | 已有用例覆盖两种 WebGL、Direct / Worker、平面出图、换源、查询及上下文恢复。北京固定画质回放的两条执行路径都到达终点，最终均为 `capacity-limited`、`coverage.current=false`。每 100 ms 采样未见空白，所有影像键共用一张 256 像素图片。默认产品页仍需用可识别的目的地画面验收。[入口回放](../viewer_verify_output/candidate-gates.VwkX8R/web/lightweight_viewer/report.json) · [北京飞行报告](../viewer_verify_output/candidate-b2.UMt2eP/suite/report.json) |
| 独立 Web 接入 | 从 Web 下载入口取得发行包，在仓库外的空项目按接入说明校验清单、加载三件套，用公共 API 创建 Viewer 并显示地图。类型声明随包可用。 | 三件套摘要已与候选站点对齐，类型声明目前仅写入小程序相关目录，下载页的 Web 按钮仍指向小程序归档。[暂存实现](../scripts/stage_lightweight_sdk.js#L45) · [下载页](../apps/site/downloads/index.html) |
| 本机交付 | `18766` 默认提供同一发行包的 Globe、Planar 页面和下载入口。服务重建后复核资产 SHA-256、页面出图和基本操作，测试自有进程与上游请求归零。 | 候选站点已暂存 ABI 52，最近一次服务回执为 ABI 49。只有显式设置 `TERRA_LIGHTWEIGHT_RELEASE` 才会构建候选站点。[站点构建](../scripts/build_product_site.js#L45) · [部署回执](../viewer_verify_output/workstation_web/deployment/lightweight-public-703dc8207672.json) |

### 3.3 放行判定与当前记录

真实浏览器自动化可以作为页面操作的验收证据。记录应能关联候选包 ID、页面、浏览器及渲染模式、实际输入、目的地参考值、画面断言和清理结果。缺少画面证据时须补测。人工复核可用于定位视觉异常，不能将失败或缺失的必验项改记为通过。

**2026-11-28 放行桌面 Web `0.1.0`，范围为本机桌面 Chromium。** 发行包 ID 为 `8cfaad7217fd9261eb2553e23485458219a6f559647cfbd221607aa097e89ebc`。五项离线产品用例全部通过，默认 Globe 在相机到达后 1.517 秒同时满足地形、已提交视图和目的地影像条件。Globe Direct 与 WebGL1 分别为 2.033 秒和 1.515 秒。独立接入示例从产品下载归档创建地图并释放资源。[产品页与独立接入报告](../viewer_verify_output/web-product-1zetnbpq/report.json)

发布回归和基础回归均已完成。本机 `18766` 提供同一发行包。部署后 Globe 和 Planar 均完成出图与操作核验，归档 SHA-256 与发行清单一致，测试页面和浏览器均已关闭。版本支持范围和独立性能目标沿用第一节、第五节。[发布回归日志](../viewer_verify_output/v1-sdk-release-serial.log) · [部署回执](../viewer_verify_output/web-deployment-5mm7bm7e/report.json)

## 四、达到首版放行条件的实施顺序

1. **M1　固化产品功能验收。** 为第 3.1 节准备有地理标记的图源、已知地形和固定终点。补齐真实页面操作、结果断言和失败退出，将这组用例接入 Web 发布回归。记录默认配置的验收结果，出现旧视图时保存相应的输入数据和画面。[产品 Demo](../apps/site/demo/app.js) · [场景回放](../apps/miniprogram/utils/lightweight_scenarios.js)
2. **M2　修复目的地显示和核心边界。** 对复现的容量阻塞，核算常驻根几何、新视图可见几何、顶点布局膨胀及切面交接工作集，核查高程池中仍持有的捕获租约和可回收记录。让预算可容纳的当前视图先提交并加载可识别的当地影像，再继续细化。修正相机默认时钟并验证平台依赖边界。[地形调度](../sdk/js/terrain/terrain_navigation.js) · [切面准入](../sdk/js/runtime/frame_surfaces.js) · [影像调度](../sdk/js/terrain/terrain_scene.js)
3. **M3　交付可独立使用的 Web 包。** 从同一次暂存生成能独立校验的 Web 包及清单，将类型声明、最小接入说明和示例所需的资产路径一并交付。接通 Web 下载入口，完成空项目接入验收。[发行脚本](../scripts/stage_lightweight_sdk.js) · [下载页](../apps/site/downloads/index.html)
4. **M4　切换默认 Web 入口。** 功能与独立接入通过后，将默认构建、产品站和服务指向同一 ABI 52 发行包。迁移旧 Web 调用方，按公共 `getStatus()` 和 `diagnostics.snapshot()` 对齐 Demo 状态栏、按需诊断面板及类型声明，按第二节的边界退役旧 Web 运行时。[产品构建](../scripts/build_product_site.js) · [公共类型](../sdk/js/api/terra_viewer.d.ts)
5. **M5　复核并部署至本机。** 确认测试输出挂载可读后，运行基础回归、轻量核心核验和 SDK 发布回归，保存第 3.1 节产品页的独立结果。重建并重启 `terra-sdk-web-local.service`，完成第 3.2 节的下载与页面核验。保留用户的后台服务，结束测试创建的页面、浏览器、临时服务和请求。[存储要求](WORKSTATION_TEST_STORAGE.md) · [基础回归](../scripts/verify_baseline.sh) · [轻量核心核验](../scripts/verify_lightweight_core.sh) · [SDK 发布回归](../scripts/verify_sdk_release.sh)

## 五、独立性能里程碑与后续平台

### 5.1 固定画质与交互性能

下一里程碑分别建立地形、影像和联合基线，分项达标后再做联合优化。详细的隔离方式、轨迹、计时口径及门槛见[桌面 Web 性能基线方案](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md)。

以下目标用于性能迭代，单独保留实测状态。Web 功能放行按第三节判定。性能复测使用硬件加速的 Chromium 和实际耗时，分别记录固定同画质和产品默认策略的结果。

| 指标 | 性能目标 | `703dc82` 实测 |
| --- | --- | --- |
| B2 北京斜视同画质飞行 | Worker 和 Direct 均在 `1280×757`、`DPR=1`、地形与影像 SSE 均为 `1.25 px` 时保持覆盖，遵守 Web 发行清单声明的桌面受管预算，停飞后 1.5 s 内同时达到两项目标。 | **未达标。** Direct 高程池峰值 `62,896,608 B`，比 `60 MiB` 少 `17,952 B`，接近上限时报告地形存储容量不足。Worker 的根与目标可见几何需 `55,156,456 B`，超过 `48 MiB` 配额 `4,824,808 B`。Worker 初始影像误差的投影上界为 52,273.77 px。B1 对照组的 Direct、Worker 分别用 23.067 s、19.782 s 收敛。[B2 实测与 B1 对照](SDK_LIGHTWEIGHT_IMPLEMENTATION.md#b2-同画质复测与替换判断) |
| 60 Hz 可信输入 | `inputToSubmit` P95 ≤ 16.7 ms。 | **未达标。** 输入到应用 P95 为 29.0 ms，输入到提交 P95 为 30.0 ms，绘制提交本身 P95 为 1.6 ms。[可信输入报告](../viewer_verify_output/candidate-viewer.5AfBSM/suite/report.json) |
| 主线程帧时与长任务 | P95 ≤ 8 ms、P99 ≤ 12 ms，Direct P95 ≤ 12 ms。连续交互与飞行期间 > 50 ms 长任务为 0 次。 | 达到相同画质后的 B2 与 S1–S5 全程数据待采集。 |
| 后台原子步 | `TaskRunner` 常规原子步 ≤ 2.5 ms。 | **未达标。** 根场景最大值为 3.4–5.9 ms。B2 Direct 最大值为 11.8 ms，共 892 次超限。[浏览器回归汇总](../viewer_verify_output/candidate-gates.VwkX8R/web/summary.json) · [B2 报告](../viewer_verify_output/candidate-b2.UMt2eP/suite/report.json) |

B2 离线复测须显式设置 `WEB_SDK_BROWSER_BIN`、`LIGHTWEIGHT_FROZEN_NAVIGATION` 和 `LIGHTWEIGHT_B2_RECORDS` 后运行 `verify_lightweight_surface.sh`。该脚本默认选择着色器用例。S1–S5 的产品操作与结果断言由 M1 接入发布回归。[B2 复测命令](SDK_LIGHTWEIGHT_IMPLEMENTATION.md#b2-同画质复测与替换判断) · [用例选择](../scripts/verify_lightweight_surface.sh#L8)

性能优化依实测推进，包括输入同帧提交、拆分耗时原子步、按屏幕误差分配影像配额与有界并发、运动中动态 SSE 及 `flyTo` 终点预取。固定同画质复测保持原阈值。[输入协调](../sdk/js/runtime/frame_coordinator.js) · [影像误差](../sdk/js/terrain/imagery_error.js)

### 5.2 微信小程序与手机 H5

后续版本复用四个 HAL、Direct 单线程路径与分档预算。小程序需完善默认入口、双指转单指手势和低精度设备着色器降级。当前小程序核心包为 357,911 B，距 350 KiB 目标余 489 B。微信开发者工具、iOS / Android 微信真机和手机浏览器分别运行适用的 S1–S6，实测 `WXWebAssembly.Memory`、`wx.cloud.callContainer`、`mini` 档 96 MiB 受管预算与真机 PSS / Jetsam 水位，再确定各平台发布配置。[小程序入口](../apps/miniprogram/app.json) · [手势适配](../adapters/miniprogram/terra_miniprogram_interaction.js) · [场景定义](../apps/miniprogram/utils/lightweight_scenarios.js)
