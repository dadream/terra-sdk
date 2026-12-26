# 轻量级多端三维数字地球 SDK 公开发布计划

2026-12-26 · 工作树 `terra-sdk-public` · 分支 `feature/public-sdk` · 状态为待实施

**交付目标**　外部开发者只安装一个自包含的 MIT 轻量 SDK 包，就能用自己的影像显示地球、操作相机、飞行和拾取地表。接入已有 Terra 地形服务后，同一个 Viewer 入口支持真实起伏、高程查询和近地保护。工作站以 **现有地形服务 + Bing Maps 航空影像** 为首个真实组合，验证在线 EPSG:3857 全链路。

本文安排 Web v1 后的工作。下文的新增接口、文件布局、验收项和版本节点均为计划。复验结果按候选包单独留档，完成一项再勾选一项。

## 1. 已定范围

| 主题 | 决定 | 交付边界 |
| --- | --- | --- |
| 许可 | 轻量 SDK 采用 **MIT**，每个独立发行包只包含一份 `LICENSE` | Web、npm、小程序以及将来独立交付的轻量 Native 均采用同一许可文本。仓内原有 SL、Ratman、工具和旧 Native 归档保留原许可 |
| 地形 | 优先使用用户现有服务。工作站经 `18766` 同源代理访问 `http://49.233.185.96` | SDK 负责服务消费、渲染与查询。DEM 转换、切图、索引生产、静态目录导出、公共地形 CDN 和服务部署均移出 SDK 里程碑，另行低优先级规划 |
| 影像 | **Bing Maps Aerial 为当前主测试源**，复用本机 PowerMap 的 URL 与测试凭据 | 首先验证无标注航空影像，再验证带标注切换。通用 XYZ 与 Bing 同期，Esri 随后接入。保留天地图经纬度源和 Blue Marble 对照 |
| 独立接入 | 零地形请求的参考球面是可选模式。实景演示继续默认使用已部署地形 | 包中不内置业务服务器、第三方影像、测试凭据或地形仓库。外部项目可单独配置地形和影像 |
| 平台 | 桌面 Web 先行，手机 H5、微信小程序、Native 分别验收 | 共用轻量核心和平台适配层。只把有对应版本和设备证据的平台列为已支持 |
| 产品边界 | 提供相机、地表、影像、基础 POI 和路径、坐标转换、拾取、状态、生命周期 | 宿主实现业务 UI、测量工具和行业逻辑。暂不扩展 BIM、3D Tiles、矢量引擎及复杂 GIS 分析 |

## 2. 起点和实施顺序

从 `feature/lightweight-sdk` 的 `346d1c88da765a78add67c014c02db851b3bf6cc` 分出。两个本地标签 `web-product-v1-ready` 和 `milestone-m3-green` 均指向该提交。实际运行时为 `80edeb0`，包版本 `0.1.0`，Web Wasm ABI 55、Worker 协议 9、Native C ABI 49。Web v1 是桌面产品节点，公开包的语义化版本另行推进。

| 基线 | 已有证据 |
| --- | --- |
| 同包身份 | 发布 ID `d39f8270c5a27473cc719562e3e34c156cfc0b2707173385ef49c403dfa90fbc`。Web 三件套 669,609 B，Wasm 132,826 B |
| 已通过 | 产品 42/42、模式 12/12、像素 78/78、DOM 接收到提交 30/30、本机部署 6/6。缩远旧纹理残留及闪回复核通过 |
| 已接受的本次例外 | 快网 UX 4/8、拟真 0/8、实网 1/8、B2 1/3。严格自动化结果为 false。实网 Direct / Worker 首次拉平全屏完成约 11.35 / 12.50 秒 |

[签发复核](SDK_LIGHTWEIGHT_WEB_V1_PULLBACK_20261226.md)早于负责人追加的 M3 决定。按 `git tag -n12 -l milestone-m3-green web-product-v1-ready` 核对时间顺序。两次批准都只适用于上表发行物。保留[原始性能口径](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md)和[交互契约](SDK_LIGHTWEIGHT_WEB_INTERACTION_PRODUCT_CONTRACT.md)，后续候选重新计分。

| 阶段 | 交付 | 进入下一步所需证据 |
| --- | --- | --- |
| R0 · 工程收敛 | 轻量发行边界、单份 MIT、旧运行时退役、文档和分支治理 | 独立构建与包内容检查、旧路径调用方清零、原功能与视觉回归 |
| R1 · 开发者入口 | 现有地形接入、参考球面、`pickGround`、ESM 与浏览器包 | 仓库外空项目实装，连接已有地形及仅影像两条路径均通过 |
| R2 · 在线全球影像 | EPSG:3857、XYZ、Bing、署名和缺图处理 | 合成网格校准、实景组合、双向换源、资源回收和无持续访问证据 |
| R3 · 公网与桌面稳定性 | 性能复验、Firefox 与 Safari、可选 Esri 适配 | 原基线及新增结果分列，按平台签收，记录仍存在的限制 |
| R4 · 多端 | H5、微信真机与轻量 Native 交付 | 同核心版本的设备回执、受管预算及进程实测、安装消费验证 |
| R5 · 公开发行 | 版本冻结、五份公开文档、可复现归档与支持矩阵 | 全新环境从发行物完成端到端接入，逐包签收，保留回滚版本 |

**首批并行工作**　先完成 R0 的工作树输出配置、入口清单与基线留证。在清理旧代码期间即可用合成数据验证 R2 的高纬跨行、采样器上限、QuadKey 编码，在移动端做能力探测。R2 无需等 npm 正式上架。桌面可独立发布预览包，多端稳定版按 R4 实际结果声明范围。地形生产工具不影响任何阶段放行。

**第一轮实景演示**　R2 首先打通一个可操作的本机页面。打开拟新增的 `/demo/globe/?imagery=bing-aerial`，以现有地形从全球飞到泰安，拉平、缩远、点击山地取点，再切到天地图并返回 Bing。验收人能看到当前生效图源、署名、经纬高与拾取状态。关闭页面后确认没有测试流量。这个演示通过后再扩展其余商业图源。

## 3. R0 · 收敛为一套轻量实现

### 3.1 工作树和交付环境

- [x] 从双标签提交创建 `/home/holo/wksp/terra-sdk-anti/terra-sdk-public`，保留原轻量工作树作对照。
- [ ] 为新树分配独立数据盘输出子目录。建议在既有 `/mnt/1t/terra-sdk-anti/terra-sdk-miniprogram/viewer_verify_output/` 下使用 `public_sdk/`，绑定到新树的 `viewer_verify_output/`。按[存储约定](WORKSTATION_TEST_STORAGE.md)将 `workspace_old` 指向 `viewer_verify_output/build_workspace`，验证主机和 Docker 读写、设备与 inode、浏览器启动器和基线输入。禁止与轻量旧树共用可写构建缓存或在系统盘新建替代输出。
- [ ] 首次产出前记录原树发布身份、数据集版本、GPU、浏览器、默认预算、用例和已知失败，分开保存参考包与候选包。每次产出前执行第 8 节挂载检查。
- [ ] 开发期间保持当前 `terra-sdk-web-local.service` 及其 `18766` 服务运行。现有 unit 仍从 `terra-sdk-lightweight` 构建。切换条件和回滚见第 8 节。

### 3.2 发行物和许可

轻量核心由 `sdk/src`、`sdk/include/terra` 的必要子集、`sdk/js`、平台适配器和 [Wasm 目标](../adapters/wasm/lightweight/CMakeLists.txt)组成。以可独立获取、编译、打包和安装为自包含的验收标准。开发者不需要克隆相邻仓库、安装服务器或引用历史运行时。

1. **建立清单。** 记录 C++ 实际编译源、头文件依赖、链接输入、生成代码、JS 模块图、着色器及包内示例的来源。核对可按 MIT 发行的范围。未能纳入该范围的代码或资产移出包或以独立实现替换。保留必要作者信息。工具链和测试依赖单列。
2. **独立构建。** 在只提供清单文件和固定工具链的干净目录构建轻量目标。禁止读取 `spacelib/`、`ratman/`、`services/`、PowerMap、历史输出或宿主应用私有代码。拆分目前同时复制 Demo 的暂存步骤，Demo 反向消费成品包。使用合成测试输入验证成果。
3. **单一许可源。** 新增 `sdk/LICENSE` 作为轻量 MIT 正文唯一来源。打包时复制到每个轻量包根部的 `LICENSE`，npm 声明 `license: "MIT"`，SPDX 记录对应包的 MIT 和摘要。公开源码归档只包含同一集合。原单仓库根许可和第三方目录声明保持原样。
4. **同步验证。** 更新 [轻量暂存](../scripts/stage_lightweight_sdk.js)、[Web 归档](../scripts/package_web_sdk.js)、[候选检查](../scripts/report_web_candidate.py)、[多端打包](../scripts/package_sdk_release.sh) 和 [SPDX](../scripts/generate_sdk_release_sbom.py)。校验 MIT 文件数量与正文、文件白名单、版本、同包哈希、无私密配置、无原仓库或第三方数据载荷。两次独立构建比对包内逐文件摘要。

### 3.3 退役顺序和保护范围

在起点用 [moduleGraph](../scripts/sdk_modules.js) 比较轻量暂存的 `browser / worker / mini` 与旧默认 `browserExports / workerExports / miniprogramEntries`。轻量三入口分别可达 78、19、72 个 JS 模块，合并去重 88 个。旧入口合并去重 172 个，其中 27 个与轻量入口共享。这些数字仅描述静态依赖，不能直接作为删除清单。

- [ ] 以 `adapters/browser/lightweight_viewer.js`、`lightweight_worker.js` 和 `adapters/miniprogram/lightweight_viewer.js` 为正式入口。统一使用 FramePipeline、TerrainScene、ImageryResidencyPool、TileBindingResolver 和轻量 Wasm。平台对象经 HAL 注入。
- [ ] 先迁移 [小程序 Wasm 验证](../scripts/verify_miniprogram_wasm.sh) 的 `stage_sdk_js.js` 调用和正式归档的 `/wksp/package/miniprogram` 来源。让正式包、Demo、Worker 和独立示例均消费同一轻量暂存清单，核对 Web 与小程序 Wasm 哈希。
- [ ] 为旧测试逐项登记替代用例。保留几何金样、取消/销毁、资源交接、平面、故障及上下文恢复覆盖。将 [轻量核心核验](../scripts/verify_lightweight_core.sh) 等仍依赖旧参考 Wasm 的断言迁移到 Native 对照和固定可复现输入。分别跟踪既往 2 MiB 影像交接超时与固定 L0 GPU 准入失败。
- [ ] 逐批移除无调用方的 `terra_globe_runtime`、`world_display_plan`、`resource_ledger`、`partition_groups` 和旧 Web `native_measurement_*`。检查测试、脚本、示例、动态加载与共享模块。保留 Native 公共契约、已有服务、构建器、viewer、nav3d 和序列化格式。每批可独立回退。
- [ ] 在 `docs/README.md` 区分当前方案、工程规则和历史证据。将已失效设计与排障记录按主题归入 `docs/archive/`，修复相对链接和脚本引用。五份对外文档见第 7 节。
- [ ] 向 `main` 合流前重查分叉。建树时 `main...feature/lightweight-sdk` 为 1 / 383，单独检查 `aeb9d0f` 与轻量分支已有地形可用性实现，避免重复或丢失。先在集成候选上复验，再合流。逐树核实未提交文件、独有提交、挂载和服务依赖。保留有修改的 `terra-sdk-miniprogram`，不批量删除工作树、分支或构建数据。

## 4. R1 · 让外部项目独立运行

### 4.1 现有地形优先，参考球面可选

| 场景 | 配置与行为 | 可验证结果 |
| --- | --- | --- |
| 工作站实景 | 页面经同源 `/terra/v1/datasets/globe/manifest` 获取现有数据，继续使用返回的记录路径。SDK 由 `serviceOrigin`、`manifestPath` 或传入的清单配置 | 高程与地形使用现网资料。切换 Bing、天地图或自定义影像，地形数据集身份和高程基准保持不变 |
| 外部服务 | 保留 v1，按清单消费可选 `availability.data_max_level`。若宿主提供 `terrainDataMaxLevel`，取已知上限较小值 | 未声明上限可运行。只将经校验的 DETAIL `patch_not_found` 当作合法缺失。普通 404、根缺失、超时和 5xx 分别报告，保留重试与近地保护 |
| 纯影像 Globe | 拟新增 `terrain: false`，按当前单半径模型生成零高程参考球面，复用相机、切面、影像和销毁流程 | 无 manifest、地形记录或高程网络请求。拾取明确标记参考面。真实高程查询返回不可用。服务故障不得静默切为平球 |

参考球面保持 [coordinate_transform](../sdk/src/core/coordinate_transform.cpp) 的几何定义，文档不称其为 WGS84 椭球体。Planar 继续使用现有平面数据契约。SDK 不要求改造 49 服务器、重切数据或生成新索引。

### 4.2 公共 API 与发行格式

以下是目标调用形态。包名暂用既有小程序清单中的 `@terra/sdk`，正式发布前核实命名空间。示例使用宿主提供的同源瓦片服务。

```ts
import { TerraViewer, createXyzImagerySource } from '@terra/sdk'

const viewer = await TerraViewer.create({
  canvas,
  viewport: { width: canvas.clientWidth, height: canvas.clientHeight, devicePixelRatio },
  mode: 'globe',
  serviceOrigin: location.origin,
  manifestPath: '/terra/v1/datasets/globe/manifest',
  imagery: createXyzImagerySource({
    id: 'host-imagery',
    projection: 'EPSG:3857',
    url: '/tiles/{z}/{x}/{y}.jpg',
    maximumLevel: 19,
    attribution: providerCredit
  })
})
```

R1 用现有经纬度图源完成两种地形模式，R2 再用上述 3857 示例复验。纯影像示例将两项服务配置一起换为 `terrain: false`。另提供无需外部账号的本地合成影像示例。

- [ ] ESM 命名导出绑定浏览器平台的 `TerraViewer` 及图源工厂，保留 IIFE `TerraWebSdk` 入口。两者共用同一模块图与类型。小程序保持平台入口。包内提供 `exports`、`types`、Worker、Wasm、版本清单、MIT 和最小示例。
- [ ] ESM 用相对 `import.meta.url` 的静态资源引用，默认使用同源 Worker。保留 `wasmUrl`、`workerUrl` 覆盖和 `workerUrl: null` 的 Direct 路径。提供同源 Worker 引导与 CDN Wasm 示例，覆盖子路径、CSP、MIME、CORS、资源缺失和 ABI/协议不匹配。错误可定位且不泄露请求参数。
- [ ] 用 `npm pack` 的实际压缩包在仓库外新建项目，验证原生 HTML、Vite、Webpack 5、React、Vue 及 TypeScript strict。生产构建后检查页面出图、操作、卸载、重复创建、资源路径及哈希。测试不得从工作树回退加载资产。

### 4.3 屏幕拾取

在 [类型声明](../sdk/js/api/terra_viewer.d.ts) 和 [公共实现](../sdk/js/api/viewer_api.js) 加入同步 `pickGround(point: ScreenPoint): GroundHit | null`。使用画布左上角为原点的 CSS 像素和最后实际提交的相机、视口、切面版本。优先取射线最近可见交点。只访问已驻留数据。

- Globe 返回经纬度、米制高程。Planar 返回本地 x、y、米制高程。两者均携带 `mode`、`source`、`status` 和 `revision`。区分已渲染地表、近似采样和显式参考面。点击天空、越界、尚无有效帧或无可信交点返回 `null`。
- 复用 [交互射线与求交](../sdk/js/runtime/lightweight_viewer.js) 的基础数学，排除拖拽的中心替代、旧手势锚点及默认高度平面。必要时为当前显示几何建立有预算的索引，随切面移交和销毁同步释放。
- 用解析参考球面、坡面遮挡、高倾角、日界线、DPR 1/2、resize、飞行及切面交接验证。已知精确命中点同帧 `project` 回投误差目标 ≤1 CSS px。另用已知三角形验证最近命中与高程，防止单靠回投掩盖深度错误。比较 Direct / Worker，断言拾取没有新增请求。

## 5. R2 · EPSG:3857 与 Bing 实景验证

### 5.1 把图源协议、投影与地形分开

保留 CBDAM 4×2 经纬度参数化、4-8 菱形 DAG、地形二进制格式和原生无缝切面。由影像层回答“当前地表覆盖哪些源瓦片、各处需要多细、怎样采样”。同一份投影定义供选层、渲染和误差反馈使用。禁止运行时 CPU Canvas 像素重投影。

| 工作项 | 实现位置 | 完成条件 |
| --- | --- | --- |
| R2.1 图源模型 | [ImageryGrid](../sdk/js/imagery/terra_imagery_adapter.js)、[清单适配](../sdk/js/imagery/manifest_source.js)、[清单校验](../sdk/js/core/viewer_common.js)、[初始化](../sdk/js/runtime/lightweight_viewer.js)、[换源](../sdk/js/api/viewer_api.js) | 增加 `global-mercator` 与 `EPSG:3857`。投影、原点、尺寸、根矩阵、服务层号、有效范围、寻址和署名分别声明。创建和切换共用校验，换源重建完整描述符，隔离旧源响应 |
| R2.2 覆盖与选层 | [影像需求](../sdk/js/terrain/imagery_demand.js)、[误差估计](../sdk/js/terrain/imagery_error.js)、[计划器](../sdk/js/imagery/imagery_planner.js)、[GPU 测量](../adapters/webgl/visible_imagery_demand.js) | 从可见经纬范围求源行列并去重。把非线性纬度导数、实际像素尺寸和层级偏移纳入 CPU 和 GPU 误差。经纬度快路径及 Planar 保持原有结果 |
| R2.3 绑定和驻留 | [地形场景](../sdk/js/terrain/terrain_scene.js)、[绑定](../sdk/js/imagery/tile_binding_resolver.js)、[驻留池](../sdk/js/imagery/imagery_residency_pool.js) | 用有界的地表子区域关联源瓦片和父级，按图源代次、矩阵、行列隔离缓存。旧新淡变均计引用。预算不足先保粗覆盖，终态达不到目标时显式报告限制 |
| R2.4 绘制 | [地表着色器](../adapters/webgl/lightweight_surface.js)、WebGL RenderHAL | 在片元阶段计算非线性 v，局部化高倍坐标。保留 WebGL1/2 与原路径，不用无界纹理单元或全图中间缓冲。实测绘制次数、GPU 时间和显存 |
| R2.5 传输与反馈 | [请求流水线](../sdk/js/runtime/frame_pipeline.js)、[浏览器传输](../adapters/browser/transport.js)、图源适配、Demo | 图源明确的无图信号在缓存及解码前归一化。错误、限流、无图分开计数。同步更新有效覆盖、署名和状态 |

**数学与绘制验证先行。** 经度 λ、纬度 φ 用弧度，归一化横坐标为 `u = (λ + π) / (2π)`，纵坐标为 `v = (1 - asinh(tan(φ)) / π) / 2`。纬度有效范围 ±85.05112878°。WebGL1 可用等价的对数形式。先分离极冠，边缘做数值钳制。经度在日界线分段并环绕，行号不环绕。极冠采用独立的闭合底色或宿主极冠底图，单列覆盖，禁止拉长最后一行冒充影像。

在 z6，北纬 78.75° 至 84.375° 的源 y 约从 8.391 到 1.306，跨第 1 至 8 行。不得假定最多两行。先用合成标记瓦片验证按源边界切分绘制子区域，保持原三角形、深度和公共边连续。高层级用 CPU 双精度预计算局部基准，片元计算局部增量，避免全局坐标相减造成滑移。现有四象限加淡变已占 8 个采样器。优先验证复用细分绘制路径的单块新旧纹理对，限制每帧分片和上传，超预算回退父级。WebGL2 纹理数组作为后续可测优化。

### 5.2 PowerMap 本机配置

**真实测试组合**　工作站 Globe + 已部署 CBDAM + `bing-aerial`。PowerMap 仅提供本机测试配置和寻址对照，SDK 的编译、安装与运行不依赖该目录。配置根为 `/mnt/1t/projects/powermap/`。

| 本机已有来源 | 使用方式 |
| --- | --- |
| `powermap-webmap/app.js` 的 `aerialPlain`、`aerialLabels` 和 `tileUrl` | 对照已有无标注、带标注 URL 模板、子域名与 QuadKey 展开规则 |
| `powermap-webmap/README.md` 的航空影像记录和 `地图服务与样式参考规范.md` 第 4 节 | 区分历史固定模板与按地区发现的模板，核对实际图层、语言、地区和已有测试向量 |
| `powermap-webmap/probe_bing_endpoints.py` 的 `BING_MAPS_KEY` 接口、PowerMap 既有测试凭据引用 | 本机测试进程在运行时复用获授权的 URL 与 token。沿用原发现流程需要的认证方式，仅用符号引用 `credentialRef` 标识来源 |

本次只核对了模板、凭据读取入口与历史测试记录。当前 shell 未设置 `BING_MAPS_KEY`。没有向 Bing 发起请求，历史测试结果不代表当前可用性。首次联调在本机核实授权凭据绑定、图层与实际响应，报告只记录配置是否就绪。若未取得可用配置，标记实网用例阻塞并报告原因，离线开发与测试继续。禁止用其他影像源填补 Bing 的验收结果。

1. **本地隔离。** 在 [工作站服务](../scripts/serve_workstation_web.js) 增加独立、显式启用、仅回环可达的 Bing 测试路由，位于转发至 49 的规则之外。主服务可能监听所有网卡，必须校验客户端和来源。浏览器仅见图源 ID 与同源瓦片坐标。服务端从本机私有配置解析模板和凭据，固定允许的目标、协议、图层、层级、响应尺寸、并发和超时，拒绝任意 URL 转发。测试结束关闭测试会话与连接池。
2. **启动与切换。** 需要服务发现或 Imagery Metadata 时先异步获取模板、子域、层级和署名范围。优先 `AerialWithoutLabels`，带标注用 `AerialWithLabels`。把结果转换成就绪的同步 `resolveTile`，随后再创建或调用 `viewer.imagery.setSource`。请求带代次，取消或过期结果不得覆盖当前源。新源根覆盖就绪前保持旧画面和对应署名。
3. **认证。** 区分发现请求和瓦片请求。按 PowerMap 原配置把 token 用在需要认证的请求上。模板的版本参数、QuadKey 都不是令牌。不得将令牌、含参 URL、密钥文件或原始发现响应写入 Git、SDK、站点、命令行、浏览器存储、HAR、日志或测试报告。扩展现有 `redactSensitiveText`，对 `key`、签名、认证头及嵌套错误做脱敏，用合成哨兵检查所有输出。
4. **寻址。** 区分内部层级和服务 z。若图源从 z1 起步，内部 L0 对应 2×2 根和层号偏移 1。按服务 z 逐位生成 QuadKey，保留前导零。使用 `(x & 1) + ((y & 1) << 1)` 选分片，区分数字占位和含 t 的主机标识。按实际模板和元数据选择子域。
5. **缺图。** 识别 `X-VE-Tile-Info: no-tile`，包括 HTTP 200 的占位响应。若批量请求无法保留信号，先用单 GET。细节无图时限制该区域细化并使用可用父级，根级无图报告图源不可用。401/403 报认证错误，429 按服务提示限流，网络及 5xx 有界退避，均不得固化为永久缺图。取消、换源、销毁均释放请求、字节和淡变引用。
6. **署名。** 复用 `ImagerySource.attribution`，增加按实际可见范围、层级和生效图源更新的数据提供者列表。Web 默认提供可见组件，其他宿主获得结构化数据与变更通知。按源配置标识、链接及适用的审图信息。服务署名与 SDK 的 MIT 许可分开。

### 5.3 R2 验收表

| 用例 | 输入与判据 |
| --- | --- |
| 编码 | `(z,x,y)=(3,3,5)` → `213`、分片 3、反向 y=2。`(10,843,388)` → `1321001211`、分片 1、反向 y=635。补前导零、最低/最高级、x 回绕和 y 越界 |
| 离线像素 | 独立双精度计算参考位置，合成瓦片编码 z/x/y、经纬线和边界色。覆盖赤道、中纬、双极、跨八行、日界线、z≤7 和最高层级。非边界控制点投影偏差目标 ≤0.5 源像素，边界查错行、裂缝、重复和闪回。另验桌面终态屏幕误差 ≤1.25 px |
| 运行组合 | Direct / Worker × WebGL1 / WebGL2。验证 256/512 像素源、父级回退、双采样淡变、缓存空洞、连续缩远后立即放大、78° 拉平、换源交错、上下文丢失恢复及销毁 |
| 故障注入 | 缺图响应头、损坏图、HTTP 认证失败、限流、超时、迟到响应、代理断开分别验证。无效图片不得入缓存，生效图源和署名一致。恢复后能继续操作，销毁后受管字节和句柄归零 |
| Bing 实测 | 新增独立 `bing-aerial` 测试选择和回执。确认是 Bing 返回的可解码航空影像，并记录实际源、服务层级、覆盖、署名和缺图结果。工作站北京、泰安及跨日界线视角分别验证定位、近地、换源与返回。使用脱敏数值证据，禁止归档真实瓦片作为回放集 |

## 6. R3、R4 · 公网表现与多端

### 6.1 性能和扩展图源

- [ ] 先以原单源 GET、固定视口和 1.25 px 终态重测。将地形、影像、排队、网络、解码、上传、提交和可见改善分开。记录冷启动、两段缩近、首次拉平、热回访、反向缩远、快速打断及北京斜视飞行。Bing、天地图分别报告，避免用不同内容、分辨率和缓存状态作等价性能对比。
- [ ] 分别试验并发、HTTP/2、优先可见区域、有效瓦片数、重复传输和浅层已有信息的利用。按链路实测收益。只消费服务已经提供的可用性信息，L0–L4 掩码实验可用合成清单，不新增服务端要求或承诺固定降幅。
- [ ] 在严格模式外试验倾角超过 60° 时按距离连续放宽远景误差，近景继续 1.25 px。记录环带误差、目标数、流量、稳定时间、回退闪烁和功耗，保持默认策略可回退。实验结果单列，不能替代严格基线。
- [ ] Esri 使用通用 3857 网格及 `MapServer/tile/{z}/{y}/{x}` 顺序。按具体服务能力选择 `blankTile=false`、`blank-tile` 或 Tile Map。单独验证认证、区域最高层级、缺图和署名。天地图 `img_w` 可作为额外对照。各提供商通过扩展点接入，不增加核心硬依赖。

### 6.2 平台逐项签收

| 平台 | 必测项目 |
| --- | --- |
| Linux Chromium | 保留产品、模式、像素、UX、B2 和工作站同包验收，新增 3857、拾取、参考球面和 Bing 专项 |
| 桌面 Firefox、macOS Safari | 真实浏览器分别验证 Worker / Direct、WebGL 能力、纹理精度、CSP、换源、后台恢复、销毁和独立安装。记录不支持的组合与明确错误 |
| iOS Safari、Android Chrome | 双指缩放锚点、旋转/俯仰区分、双指转单指、高刷新率惯性、横竖屏、DPR、后台返回、热量和内存峰值。真机结论与桌面模拟分列 |
| 微信开发者工具及 iOS / Android 微信 | 用正式轻量包跑 [S1–S6](../apps/miniprogram/utils/lightweight_scenarios.js)。检查 WXWebAssembly、Direct、合法请求域名、真机可达的既有地形入口、手势与恢复。S6 使用 mini 档 96 MiB 受管上限、DPR ≤1.75、SSE 1.8。另记录 PSS / 内存压力和系统终止情况 |
| Native | 轻量核心与 Wasm 继续做几何、高程、错误和释放对照。独立轻量包验证 C++14、C ABI、安装后外部 C/C++ 工程、链接边界及 MIT 清单。原 Native 包独立回归 |

[真机证据脚本](../scripts/verify_miniprogram_device_evidence.sh) 仍默认检查旧 M1/M6/M7。补充轻量场景、发行 ID、Wasm 哈希、设备与版本、帧时、内存、清理和人工结论。真机不使用开发机回环地址。若缺设备或当前域名不可用，对应组合标为待验证，不阻止其他平台继续开发。

## 7. R5 · 公开交付

1. 在 `docs/public/` 提供 `QUICKSTART.md`、`API_REFERENCE.md`、`ARCHITECTURE.md`、`DATA_AND_IMAGERY.md`、`RELEASE_NOTES.md`。覆盖空项目、已部署地形与纯影像两例、经纬度与 3857、宿主鉴权和署名、错误处理、兼容矩阵与已知性能限制。工作站路径和测试凭据约定仅留在内部计划。
2. 以 0.x 候选验证公开契约。稳定版前冻结导出、类型、数据兼容性、破坏性变更和弃用规则。区分 SDK 版本、Wasm ABI、Worker 协议、Native ABI 和地形服务版本。开发期直接迁移仓内调用方，拒绝混包。
3. 生成轻量源码、Web 下载包、npm 包、小程序包和已签收平台的 Native 包。逐包核对唯一 MIT、SPDX、体积、SHA-256、发布 ID 与可复现性。生成文件白名单排除本机文档、测试代理、私有地址和密钥。外部示例不依赖 49 或 PowerMap。
4. 独立验收者只使用公开说明与实际包完成安装、显示、交互、飞行、拾取、接入自有数据和销毁。记录首次出图步骤、平台结果及故障恢复。公开上传、远端标签和对外站点发布是单独的发布动作。本地阶段仅准备和验证制品。

## 8. 实施和验收操作

### 8.1 基础回归与同包复验

以下为实现阶段命令。新工作树刚创建时尚无输出挂载。先完成第 3.1 节，所有命令从新树根目录执行。变更期间跑定向用例，里程碑串行执行完整门禁。

```bash
cd /home/holo/wksp/terra-sdk-anti/terra-sdk-public
set -euo pipefail
mountpoint -q viewer_verify_output
ls -A viewer_verify_output >/dev/null
test "$(realpath workspace_old)" = "$(realpath viewer_verify_output/build_workspace)"
test -d workspace_old
bash scripts/verify_baseline.sh
bash scripts/verify_sdk_release.sh
```

两套入口包含构建和回归。检查编译日志中 `warning:` 为零，保留核心对照、安装消费、构建器、服务、viewer、nav3d 及全部已注册测试。变更 C++ 时先重建轻量 Wasm。当前 `verify_miniprogram_wasm.sh` 调用 `verify_lightweight_core.sh`，迁移后确保仍覆盖 Native、Direct 和 Worker 一致性。检查 `terra_*` 导出少于 25 个。三件套 650 KiB 和 Wasm 150 KiB 为体积参考值，每次报告增量，不替代运行时预算。

按[性能基线中的完整参数与顺序](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md)执行以下项目。新用例采用独立名称并扩充清单，保留原分母和原始结果。

| 验收组 | 脚本和判断 |
| --- | --- |
| 产品与渲染 | `verify_web_product.py --suite all`、`--suite modes` 及 `verify_lightweight_surface.sh` 默认像素模式。保留原 42、12、78 项和 1.25 px 终态画质、连续覆盖、无旧纹理闪回 |
| UX | `verify_web_ux_benchmark.py --execution both` 分别跑 frozen / extended × fast / realistic。DOM 到提交 P95 ≤16.7 ms，端到端输入另记。原拟真冷启动、缩近、首次拉平目标分别为 4 s、2.5 s、3 s，最长无改善间隔 ≤500 ms。保留 M3 缓存命中率 ≥30%、淘汰 ≤60 的逐端检查 |
| B2 | `verify_lightweight_surface.sh` 显式配置 `LIGHTWEIGHT_FROZEN_NAVIGATION`、`LIGHTWEIGHT_B2_RECORDS` 和硬件追踪。连续三轮、每轮双端。到站稳定 ≤1.5 s、后台单步 ≤2.5 ms、渲染主线程 P99 ≤12 ms |
| 工作站 | `verify_web_product.py --deployed` 校验实装包和下载。`verify_web_ux_benchmark.py --live-18766 --execution both` 现有入口固定天地图，须另增 Bing 入口、独立报告、实际源断言和清理证明 |
| 汇总 | `report_web_candidate.py --require-current` 关联同包报告。扩展检查 MIT 清单、新图源和新平台。保留原退出码、失败样本与人工结论。尚未接入脚本的新增用例单列，缺证据不得标通过 |

### 8.2 本机交付与回滚

开发阶段使用有界临时站点复验，不占用 18766。到交付节点，先备份现行 unit、已验证包和服务配置，在数据盘保存回滚依据。确认新树同包构建、挂载与资产可读后，统一更新用户服务的工作目录、挂载检查、预构建、站点路径及启动入口。只切换本机 `terra-sdk-web-local.service`，保留后台独立运行方式。核对新服务 PID、清单、三件套、归档哈希和 Globe / Planar 出图，执行上表部署核验。若启动、身份或核心冒烟失败，恢复上一配置和已验证包，再做有界复核。整个过程禁止向 49 部署应用或服务。

### 8.3 在线清理与阶段回执

- 每项在线测试限定请求量、并发、总时限和重试次数。正常、失败、超时、中断统一取消任务并依次销毁 Viewer、页面、上下文、浏览器、Worker、自动化进程、临时代理和连接池。不得关闭用户手动服务。
- [当前状态检查](../scripts/workstation_web_state.py)只筛选 49 的连接。新增 Bing 请求归属、排队和在途计数、连接池及套接字检查。通过服务管理器、进程表、连接表与代理记录核实测试 PID/容器退出、待处理为零及观察窗无新增测试请求。在线服务最终状态通过控制面核对。禁止留页面轮询或访问业务域名作监控，包含 favicon。
- 无法证明清理或无新增访问时判失败，列出剩余进程或请求来源。回执只留脱敏数据。每阶段记录分支与提交、版本和哈希、平台与设备、数据版本、场景、门槛、结果、日志位置、清理证明、部署与回滚状态、未解问题和下一步。只提交本阶段文件，使用普通 Git，不运行 preflight。
