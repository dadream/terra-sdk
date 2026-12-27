# 轻量级多端三维数字地球 SDK 公开发布计划

2026-12-26 · 工作树 `terra-sdk-public` · 分支 `feature/public-sdk` · 公开预览验证中

2026-12-27 当前执行顺序与退出条件见[剩余工作计划](SDK_PUBLIC_RELEASE_REMAINING_20261227.md)。本轮补充[地形和影像网关](SDK_TERRAIN_IMAGERY_GATEWAY_PLAN.md)及[Web v1 地形回归对照](SDK_PUBLIC_TERRAIN_REGRESSION.md)。应用服务独立交付，SDK 只包含通用接入与传输能力。

**交付目标**　外部开发者只安装一个自包含的 MIT 轻量 SDK 包，就能用自己的影像显示地球、操作相机、飞行和拾取地表。接入已有 Terra 地形服务后，同一个 Viewer 入口支持真实起伏、高程查询和近地保护。工作站以 **现有地形服务 + Bing Maps 航空影像** 为主测组合，在 R2 同期接入 **Esri World Imagery**，独立验证两种 EPSG:3857 寻址方式。

本文安排 Web v1 后的工作。首轮代码与同包证据见[执行记录](SDK_LIGHTWEIGHT_PUBLIC_EXECUTION_20261226.md)。图源、性能、跨浏览器、测试迁移与交付状态见[第二轮 P0 / P1 记录](SDK_LIGHTWEIGHT_PUBLIC_P0_P1_20261226.md)。勾选只表示对应工程项已验证，公开发布需要第 7、8 节的独立结论。

## 1. 已定范围

| 主题 | 决定 | 交付边界 |
| --- | --- | --- |
| 许可 | 轻量 SDK 采用 **MIT**，每个独立发行包只包含一份 `LICENSE` | Web、npm、小程序以及将来独立交付的轻量 Native 均采用同一许可文本。仓内原有 SL、Ratman、工具和旧 Native 归档保留原许可 |
| 地形 | 优先使用用户现有服务。工作站经 `18766` 同源代理访问 `http://49.233.185.96` | SDK 负责服务消费、渲染与查询。DEM 转换、切图、索引生产、静态目录导出、公共地形 CDN 和服务部署均移出 SDK 里程碑，另行低优先级规划 |
| 影像 | Bing Maps Aerial 主测，Esri World Imagery 独立对照 | 公开包新增 XYZ / QuadKey 和 Bing 官方元数据接口。PowerMap 的 URL、凭据和特殊改写仅用于本机测试代理。保留天地图经纬度源和 Blue Marble 对照 |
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
| R2 · 在线全球影像 | EPSG:3857、高纬选层、XYZ、Bing 与 Esri 双源 | 第 5 节分别签收通用引擎、各图源与双向实景换源 |
| R3 · 公网与桌面稳定性 | 性能复验、Firefox 与 Safari | 严格报告和相对基线分列，逐浏览器签收 |
| R4a · 移动端 | 手机 H5、微信开发者工具和双端真机 | 同核心版本的设备回执、受管预算及进程实测 |
| R4b · 独立 Native | 轻量 C/C++ 安装包，可与 R4a 并行或后发 | 轻量 ABI、外部安装消费和逐包核验，独立签收 |
| R5 · 公开发行 | 分端冻结版本、五份公开文档、可复现归档与支持矩阵 | 先发布已验证的桌面 Web、npm 离线包与 Web 源码。移动 H5、小程序和 Native 独立验收、独立发版，保留回滚版本 |

**首批并行工作**　先完成 R0.1 的工作树输出配置与基线留证。R0.2 建立发行清单、迁移旧入口的同时，用合成数据验证 R2 的跨行选层、采样器上限与两种寻址，并探测移动端能力。R2 无需等 npm 正式上架。桌面可独立发布预览包，地形生产工具不影响任何阶段放行。

**第一轮实景演示**　新增 `/demo/globe/?imagery=bing-aerial` 和 `?imagery=esri-world-imagery`，两个入口各自冷启动。沿同一轨迹从全球飞到泰安，拉平、缩远、点击山地取点，再做 Bing → Esri → 天地图 → Bing 的连续换源。验收人能看到请求源、实际生效源、署名、经纬高与拾取状态。关闭页面后确认没有测试流量。

## 3. R0 · 收敛为一套轻量实现

### 3.1 R0.1 · 复用 light 数据目录，隔离可写输出

- [x] 从双标签提交创建 `/home/holo/wksp/terra-sdk-anti/terra-sdk-public`，保留原轻量工作树作对照。
- [x] 只读核实 light 输出挂载和路径。数据根 `L` 为 `/mnt/1t/terra-sdk-anti/terra-sdk-miniprogram/viewer_verify_output/lightweight_sdk`，与 light 的 `viewer_verify_output/` 同设备、同 inode。public 通过进程私有挂载访问其下的独立写目录。

**空间判断**　评审时 `/mnt/1t` 已用 98%，可用约 19.6 GiB。对 light 现有目录用 `du -x` 抽查，`build_workspace/` 约 89 MiB，`lightweight_batch/` 约 8 MiB，单个 `web-v1-pullback-T8UA92w5/` 已约 1.5 GiB。这是落盘样本，未测构建临时峰值。再次 bind 不复制目录，也不释放空间。优先控制截图、跟踪和多轮回放增量，无需先清理固定 60–80 GB。

**默认方案**　把 `L/public_sdk/` 作为 public 的 bind 源，挂到 `terra-sdk-public/viewer_verify_output/`。复用原数据根与只读输入，不复制 light 输出树。public 的 `workspace_old` 仍相对指向 `viewer_verify_output/build_workspace`。独立维护可写构建与发行目录，便于原版和候选对照。

**直接复用整个 L 的风险**　同目录双挂载技术上可行，但切换服务前即使无人开发 light，`18766` 的用户服务仍有失败自启和重建行为。[站点构建](../scripts/build_product_site.js)会读 `lightweight_batch/verified-release` 与 `workspace_old/package/release`。[核心核验](../scripts/verify_lightweight_core.sh)会替换前者的绝对链接，[打包](../scripts/package_sdk_release.sh)和 [Web 核验](../scripts/verify_web_sdk.sh)会重建同名目录。只有先固定旧服务的重启输入和回滚包、隔离这些路径及 `workstation_web/`、验证主机和容器的路径解析、保证两树只有一个写入方，才能直接共用 L。若要复用可重建缓存，必须先核实源码和工具链并干净重编，两树容器内路径同为 `/workspace` 不能证明输入相同。

- [x] 按[存储约定](WORKSTATION_TEST_STORAGE.md)配置上述子目录挂载。保护 `public_sdk/` 免受 light 清理操作影响。验证主机与 Docker 读写、设备及 inode、浏览器启动器和冻结输入哈希。只读引用既有浏览器与数据，禁止回落系统盘。
- [ ] 为每轮列出预计新增构建峰值、浏览器临时文件、追踪与保留证据、回滚余量。只在可用空间大于预计增量峰值加保留余量时启动。首次缺数据时先跑单一有界场景量测，逐轮串行，低于余量停止新任务并清理测试进程。空间不足时先列出可归档候选、引用关系、预计收益和盘外目的地。未经授权不删除历史输出和签发证据。
- [ ] 首次产出前固定参考包、数据集版本、GPU、浏览器、默认预算、用例和已知失败。每次产出前执行第 8 节检查。开发期间保留当前 `terra-sdk-web-local.service`，交付和回滚见第 8.2 节。

### 3.2 R0.2 · 发行物和许可

轻量核心由 `sdk/src`、`sdk/include/terra` 的必要子集、`sdk/js`、平台适配器和 [Wasm 目标](../adapters/wasm/lightweight/CMakeLists.txt)组成。以可独立获取、编译、打包和安装为自包含的验收标准。开发者不需要克隆相邻仓库、安装服务器或引用历史运行时。

1. **建立清单。** 沿用 [SDK 依赖检查](../sdk/cmake/CheckTerraSdkDependencies.cmake)，记录 C++ 编译源、头文件、链接输入、生成代码、JS 模块图、着色器与示例。保留必要作者信息，工具链和测试依赖单列。保留现有 `sdk/src/codec/` 和 `sdk/src/frame/lod.cpp`，不安排相似度比对、洁净室重写或因许可差异更改实现。依赖检查验证构建边界，发行清单记录许可范围。
2. **独立构建。** 在只提供清单文件和固定工具链的干净目录构建轻量目标。禁止读取 `spacelib/`、`ratman/`、`services/`、PowerMap、历史输出或宿主应用私有代码。拆分目前同时复制 Demo 的暂存步骤，Demo 反向消费成品包。使用合成测试输入验证成果。
3. **单一许可源。** 新增 `sdk/LICENSE` 作为轻量 MIT 正文唯一来源。打包时复制到每个轻量包根部的 `LICENSE`，npm 声明 `license: "MIT"`，SPDX 记录对应包的 MIT 和摘要。公开源码归档只包含同一集合。原单仓库根许可和第三方目录声明保持原样。
4. **同步验证。** 更新 [轻量暂存](../scripts/stage_lightweight_sdk.js)、[Web 归档](../scripts/package_web_sdk.js)、[候选检查](../scripts/report_web_candidate.py)、[多端打包](../scripts/package_sdk_release.sh) 和 [SPDX](../scripts/generate_sdk_release_sbom.py)。校验 MIT 文件数量与正文、文件白名单、版本、同包哈希、无私密配置、无原仓库或第三方数据载荷。两次独立构建比对包内逐文件摘要。

### 3.3 退役顺序和保护范围

在起点用 [moduleGraph](../scripts/sdk_modules.js) 比较轻量暂存的 `browser / worker / mini` 与旧默认 `browserExports / workerExports / miniprogramEntries`。轻量三入口分别可达 78、19、72 个 JS 模块，合并去重 88 个。旧入口合并去重 172 个，其中 27 个与轻量入口共享。这些数字仅描述静态依赖，不能直接作为删除清单。

- [x] 以 `adapters/browser/lightweight_viewer.js`、`lightweight_worker.js` 和 `adapters/miniprogram/lightweight_viewer.js` 为正式入口。统一使用 FramePipeline、TerrainScene、ImageryResidencyPool、TileBindingResolver 和轻量 Wasm。平台对象经 HAL 注入。
- [x] 先迁移 [小程序 Wasm 验证](../scripts/verify_miniprogram_wasm.sh) 的旧暂存入口和小程序正式归档来源。旧版 ABI 对照独立放在 `reference-miniprogram`。让正式包、Demo、Worker 和独立示例均消费同一轻量暂存清单，核对 Web 与小程序 Wasm 哈希。
- [x] [轻量核心核验](../scripts/verify_lightweight_core.sh)与轻量 GL 回放改用 Native 对照和[冻结可见切片](../testdata/miniprogram/lightweight_terrain/README.md)。旧 ABI 拒绝与重新采集独立保留在参考验证。
- [ ] 继续逐项核对[旧测试和替代用例](../tests/reference/README.md)。保留几何金样、取消/销毁、资源交接、平面、故障及上下文恢复覆盖。分别跟踪既往 2 MiB 影像交接超时与固定 L0 GPU 准入失败。
- [x] 逐批移除无调用方的 `terra_globe_runtime`、`world_display_plan`、`resource_ledger`、`partition_groups` 和旧 Web `native_measurement_*`。检查测试、脚本、示例、动态加载与共享模块。保留 Native 公共契约、已有服务、构建器、viewer、nav3d 和序列化格式。每批可独立回退。
- [x] 在 `docs/README.md` 区分当前方案、工程规则和历史证据。将已失效设计与排障记录按主题归入 `docs/archive/`，修复相对链接和脚本引用。五份对外文档见第 7 节。
- [x] 对 `main` 独有的 `aeb9d0f` 逐文件核查，预演三方合并。其地形可用性实现已包含在 `bdcdb05`，保留 public 额外的测试夹具。
- [ ] 实际合流前重查分叉，在最终集成候选上复验。逐树核实未提交文件、独有提交、挂载和服务依赖。保留有修改的 `terra-sdk-miniprogram`，不批量删除工作树、分支或构建数据。

## 4. R1 · 让外部项目独立运行

### 4.1 现有地形优先，参考球面可选

| 场景 | 配置与行为 | 可验证结果 |
| --- | --- | --- |
| 工作站实景 | 页面经同源 `/terra/v1/datasets/globe/manifest` 获取现有数据，继续使用返回的记录路径。SDK 由 `serviceOrigin`、`manifestPath` 或传入的清单配置 | 高程与地形使用现网资料。切换 Bing、天地图或自定义影像，地形数据集身份和高程基准保持不变 |
| 外部服务 | 保留 v1，按清单消费可选 `availability.data_max_level`。若宿主提供 `terrainDataMaxLevel`，取已知上限较小值 | 未声明上限可运行。只将经校验的 DETAIL `patch_not_found` 当作合法缺失。普通 404、根缺失、超时和 5xx 分别报告，保留重试与近地保护 |
| 纯影像 Globe | `terrain: false`，按当前单半径模型生成零高程参考球面，复用相机、切面、影像和销毁流程 | 无 manifest、地形记录或高程网络请求。拾取明确标记参考面。真实高程查询返回不可用。服务故障不得静默切为平球 |

参考球面保持 [coordinate_transform](../sdk/src/core/coordinate_transform.cpp) 的几何定义，文档不称其为 WGS84 椭球体。Planar 继续使用现有平面数据契约。SDK 不要求改造 49 服务器、重切数据或生成新索引。

### 4.2 公共 API 与发行格式

以下是当前调用形态。包名暂用既有小程序清单中的 `@terra/sdk`，正式发布前核实命名空间。示例使用宿主提供的同源瓦片服务。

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

纯影像示例将两项服务配置一起换为 `terrain: false`。下载包提供无需外部账号的本地合成影像示例 `example.html?sample=grid`。

- [x] ESM 命名导出绑定浏览器平台的 `TerraViewer` 及图源工厂，保留 IIFE `TerraWebSdk` 入口。两者共用同一模块图与类型。小程序保持平台入口。包内提供 `exports`、`types`、Worker、Wasm、版本清单、MIT 和最小示例。
- [x] ESM 用相对 `import.meta.url` 的静态资源引用，默认使用同源 Worker。保留 `wasmUrl`、`workerUrl` 覆盖和 `workerUrl: null` 的 Direct 路径。提供同源 Worker 引导与 CDN Wasm 示例，覆盖子路径、CSP、MIME、CORS、资源缺失和 ABI/协议不匹配。错误可定位且不泄露请求参数。
- [x] 用 `npm pack` 的实际压缩包在仓库外新建项目，验证原生 HTML、Vite、Webpack 5、React、Vue 及 TypeScript strict。生产构建后检查页面出图、操作、卸载、重复创建、资源路径及哈希。测试不得从工作树回退加载资产。

### 4.3 屏幕拾取

在 [类型声明](../sdk/js/api/terra_viewer.d.ts) 和 [公共实现](../sdk/js/api/viewer_api.js) 加入同步 `pickGround(point: ScreenPoint): GroundHit | null`。使用画布左上角为原点的 CSS 像素和最后实际提交的相机、视口、切面版本。优先取射线最近可见交点。只访问已驻留数据。

- Globe 返回经纬度、米制高程。Planar 返回本地 x、y、米制高程。两者均携带 `mode`、`source`、`status` 和 `revision`。区分已渲染地表、近似采样和显式参考面。点击天空、越界、尚无有效帧或无可信交点返回 `null`。
- 复用 [交互射线与求交](../sdk/js/runtime/lightweight_viewer.js) 的基础数学，排除拖拽的中心替代、旧手势锚点及默认高度平面。必要时为当前显示几何建立有预算的索引，随切面移交和销毁同步释放。
- 用解析参考球面、坡面遮挡、高倾角、日界线、DPR 1/2、resize、飞行及切面交接验证。已知精确命中点同帧 `project` 回投误差目标 ≤1 CSS px。另用已知三角形验证最近命中与高程，防止单靠回投掩盖深度错误。比较 Direct / Worker，断言拾取没有新增请求。

## 5. R2 · EPSG:3857 与 Bing、Esri 双源验证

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

### 5.2 高纬度先验证父级误差，再决定如何绘制

**决策**　首轮实验在可见区域超过 4 行时比较父级方案，另测超过 3 行的效果。画质需要时保留 5 行或更多。4 行不能推导出 4 张瓦片或 4 次绘制，跨列、日界线、父级共享和淡变都影响实际成本。

**为什么不能按纬度直接退级**　80° 时 `sec(φ) ≈ 5.76` 描述 Mercator 纵坐标相对纬度的局部变化率。在 SDK 的参考球面上，固定 z、边长 N 的方形瓦片在两轴的局部地面分辨率均为 `2πR cos(φ) / (N · 2^z)` 米/纹素，见 [Bing 瓦片系统](https://learn.microsoft.com/en-us/bingmaps/articles/bing-maps-tile-system)。父级同时损失东西与南北细节。近景、斜面和透视会改变实际屏幕误差。若当前层已是满足画质的最粗级别，则没有继续降级的余量。

**可复算的边界用例**　以同一片可见区域的最坏屏幕误差 `E_z` 表示一个源纹素在屏幕上覆盖的最大像素长度。相同瓦片尺寸、标准二叉缩放和同一可见范围下，`E_(z-k) = 2^k · E_z`。桌面目标为 1.25 px，故退 1 级要求 `E_z ≤ 0.625`，退 2 级要求 `E_z ≤ 0.3125`。下表固定北纬 78.75° 至 84.375°，误差列是构造输入，行号从 0 开始。

| 服务层 | 连续 y 范围（约） | 涉及行 | 若 E6 = 0.30 | 若 E6 = 0.40 | 若 E6 = 0.70 |
| --- | --- | --- | --- | --- | --- |
| z6 | 1.306–8.391 | 1–8，共 8 行 | 0.30 px | 0.40 px | 0.70 px |
| z5 | 0.653–4.196 | 0–4，共 5 行 | 0.60 px | 0.80 px | 1.40 px，超限 |
| z4 | 0.327–2.098 | 0–2，共 3 行 | 1.20 px | 1.60 px，超限 | 2.80 px，超限 |

三组输入允许的最粗层级依次为 z4、z5、z6。当 E6 = 0.40 px 时，降至 5 行仍合格，强压到 4 行以内就会损失画质。还要覆盖精确落在行边界、刚好达到 1.25 px 及略微超限的情况。

**实现顺序**

1. **先建立正确对照。** 对可见经纬范围裁剪、切开日界线、排除极冠，按半开区间计算 `floor(yMin)` 到 `ceil(yMax)-1`。按实际覆盖求行列交集。建立合成标记瓦片和双精度对照，能处理多行、跨列与缺图。按需分批，不预设每块的行数上限。
2. **在选层阶段判断。** 对原级和最多两级可用父级分别求可见区域的最坏值。用源纹素到屏幕坐标的局部雅可比矩阵最大奇异值，计入两轴、交叉项、地形坡度与透视。CPU 在 `geometryMetric`、`binBound`、`subtileErrorEstimate` 中使用分纬带保守上界。瓦片尺寸、可见范围或矩阵比例变化时重新计算，禁止仅看中心纬度。
3. **使采样和测量一致。** 高层级由 CPU 双精度计算局部基准，片元算增量，避免全局浮点相减。WebGL2 在连续、未取模的局部 Mercator 坐标上求导，再分别变换到当前和旧纹理的 `textureGrad`。误差反馈按同一坐标和投影计算，跨接缝分段。WebGL1、反馈过期或缺测时按 CPU 上界选层，不能用未知误差批准退级。
4. **先过滤再合批。** 对所有覆盖区域都满足目标的候选，比较去重后新增请求、显存、纹理切换和实际绘制批次。合并共享父级的相邻区域，细节仍需原级的部分保留细级。只在有余量且代价下降时降级，恢复细级应先于超限，避免阈值附近反复切换。若简化无收益则保留原方案。
5. **限制每批工作。** 保留原四象限 8 采样器路径。对无法合并的跨行区域，优先复用现有细分路径的一对新旧采样器，沿源边界分段提交，保证深度、公共边及覆盖连续。无需为最坏行数增加固定采样器。资源紧张可暂时用父级保覆盖，明确区分 `capacity-limited` 与 `source-limited`，未满足误差时不得记为已收敛。WebGL2 纹理数组仅在实测有收益时考虑。

**首轮实现**　`mercatorParentOptimization` 默认关闭。显式启用后仅在 WebGL2 反馈有效、跨行数超过 4 且最坏误差仍合格时尝试共享父级。3 行触发只用于比较。WebGL1 保留细级分段路径。首轮实测见[执行记录](SDK_LIGHTWEIGHT_PUBLIC_EXECUTION_20261226.md)。

**第二轮复验**　按实际可见反馈缩小默认请求范围后，30 个高纬视角的 Chromium 请求数由 1,354 降至 764，Firefox 由 1,348 降至 779。两种浏览器的覆盖不变，最坏误差均在 1.25 px 内。三行与四行实验档各自的请求数相对上一版略增，暂不默认启用。见[墨卡托复验](SDK_LIGHTWEIGHT_PUBLIC_P0_P1_20261226.md#墨卡托复验)。

**启用依据**　比较无额外退级、超过 4 行触发、超过 3 行触发三组。保持地形、合成影像、视口、相机轨迹、缓存与预算相同。覆盖南北 75°、80°、85°，近景与 78° 斜视、旋转、反向缩放及日界线。逐组记录终态最坏误差、可见行列、唯一瓦片数、父级命中、绘制调用 P95、CPU 提交与 GPU 帧时、纹理峰值和层级抖动。误差、无缝覆盖和第 8.1 节相对回归均通过，且实际绘制或帧时稳定改善后再启用。与 R3 放宽远景阈值的实验分开计分。

### 5.3 公开接口与两种实景源

| 入口 | 输入与返回 | 明确边界 |
| --- | --- | --- |
| `createXyzImagerySource(options)` | 同步返回 `ImagerySource`。支持 `{z}/{x}/{y}`、行列顺序可变的模板，以及 `{quadkey}`、子域、层级和署名 | 用服务 z 编码，区分 XYZ 与 TMS 行原点。校验缺失或混用的占位符。保留已有 TMS / WMTS 工厂 |
| `createBingMapsImagerySource({ id, metadata, culture })` | 接收宿主提供的官方 [Imagery Metadata JSON](https://learn.microsoft.com/en-us/bingmaps/rest-services/imagery/imagery-metadata) 或支持取消的异步加载器，返回 `Promise<ImagerySource>` | 这是 Terra 的适配接口。按 `resourceSets[].resources[]` 解析有效瓦片模板、子域、尺寸、`zoomMin/zoomMax`、版权和提供商覆盖区。拒绝无模板、无效层级和未解析占位符。宿主负责获授权的元数据请求 |
| Esri World Imagery | 复用 XYZ 工厂和 `MapServer/tile/{z}/{y}/{x}`。从服务描述确定投影、瓦片尺寸、有效层级和署名 | 认证按实际端点和宿主配置。[Esri 开发者示例](https://developers.arcgis.com/openlayers/maps/raster-tile-basemaps/display-multiple-basemap-layers/)使用访问令牌，不能预设任何环境下均可匿名使用。无需新增专属核心类 |
| 本机 PowerMap 联调 | 本地代理输出同源模板和可公开的署名信息，走通用工厂。只有符合官方格式的元数据才走 Bing 工厂 | PowerMap 的历史主机、地区配置、分片规则、`it`、`shading` 等改写仅在本机测试代理处理。不得进入 `sdk/js`、通用平台适配器、公开示例或发行包 |
| 49 同源测试 | [网关配置](../deploy/lighthouse/gateway/README.md) 可显式固定无标注 Aerial 数字代号，浏览器按 EPSG:3857 XYZ 消费 | 仅服务端将坐标转为 QuadKey 并选择 HTTPS 分片。无本机应用文件、任意上游地址或客户端密钥。此模式单独标记为 `fixed-aerial` |

**分别验证两条 Bing 路径。** 离线用合成的官方结构 JSON 验证工厂、错误分类和动态署名。本机用已配置的 PowerMap Aerial 路由验证真实图像。固定模板实测不能证明已通过官方元数据在线发现，报告单列 `metadata` 或 `local-template`。对外提供的示例只使用宿主授权配置。以下接口让两个源共用同一套切换流程，宿主负责元数据和瓦片服务访问。

```ts
async function loadImagery(id: 'bing-aerial' | 'esri-world-imagery') {
  if (id === 'bing-aerial') {
    return createBingMapsImagerySource({
      id, metadata: loadAuthorizedImageryMetadata, culture: 'zh-Hans'
    })
  }
  return createXyzImagerySource({
    id, projection: 'EPSG:3857',
    url: '/imagery/world/MapServer/tile/{z}/{y}/{x}',
    maximumLevel: serviceMaxLevel,
    attribution: serviceCredit
  })
}

viewer.imagery.setSource(await loadImagery('esri-world-imagery'))
```

上例展示接口形态。实测时分别初始化两个入口，避免共同等待上游。每次换源检查实际显示的来源和对应署名，不能只检查 `setSource` 已返回。

**Esri 缺图处理。** 先按服务能力选择 [Map Tile](https://developers.arcgis.com/rest/services-reference/enterprise/map-tile/) 的 `blankTile=false` 或 `blank-tile` 响应头。服务声明支持 [Tile Map](https://developers.arcgis.com/rest/services-reference/enterprise/tile-map-1/) 时可按需查询区域可用性。跨域读不到响应头时使用已授权的同源代理或其他已验证信号。分别模拟明确缺图、普通 404、200 占位图、认证失败和限流。未确认的占位图不得写为永久缺图。无图时只在同一来源内回退父级。

### 5.4 PowerMap 本机配置与共同传输规则

默认工作站接入已统一。18766 的全球地形和四套全球影像使用 49 数据服务。浏览器保持同源访问，工作站的缓存策略按响应头执行。下述 PowerMap 本机模板和本机网络出口仅供显式 `TERRA_AERIAL_MODE=local` 对照。详见[部署与回滚手册](../deploy/lighthouse/gateway/README.md)。

**真实测试组合**　工作站 Globe + 已部署 CBDAM + `bing-aerial`。PowerMap 仅提供本机测试配置和寻址对照，SDK 的编译、安装与运行不依赖该目录。配置根为 `/mnt/1t/projects/powermap/`。

| 本机已有来源 | 使用方式 |
| --- | --- |
| `powermap-webmap/app.js` 的 `aerialPlain`、`aerialLabels` 和 `tileUrl` | 对照已有无标注、带标注 URL 模板、子域名与 QuadKey 展开规则 |
| `powermap-webmap/README.md` 的航空影像记录和 `地图服务与样式参考规范.md` 第 4 节 | 区分历史固定模板与按地区发现的模板，核对实际图层、语言、地区和已有测试向量 |
| `powermap-webmap/probe_bing_endpoints.py` 的 `BING_MAPS_KEY` 接口、PowerMap 既有测试凭据引用 | 本机测试进程在运行时复用获授权的 URL 与 token。沿用原发现流程需要的认证方式，仅用符号引用 `credentialRef` 标识来源 |

已用本机 PowerMap 的 `aerialPlain` 固定模板完成真实瓦片请求。该模板未要求额外令牌，当前进程未设置 `BING_MAPS_KEY`。官方 Metadata 路径完成合成输入验证，在线发现待独立验证。若未取得可用配置，标记实网用例阻塞并报告原因，离线开发与测试继续。禁止用其他影像源填补 Bing 的验收结果。

1. **本地隔离。** 在 [工作站服务](../scripts/serve_workstation_web.js) 增加独立、显式启用、仅回环可达的 Bing 测试路由，位于转发至 49 的规则之外。主服务可能监听所有网卡，必须校验客户端和来源。浏览器仅见图源 ID 与同源瓦片坐标。服务端从本机私有配置解析模板和凭据，固定允许的目标、协议、图层、层级、响应尺寸、并发和超时，拒绝任意 URL 转发。测试结束关闭测试会话与连接池。
2. **启动与切换。** PowerMap 配置优先 `AerialWithoutLabels`，带标注用 `AerialWithLabels`。官方元数据与本机配置分别解析。先完成异步初始化，再把就绪的同步 `resolveTile` 交给 Viewer 或 `viewer.imagery.setSource`。元数据、请求、正负缓存和署名按来源与代次隔离。取消或过期结果不得覆盖当前源。新源根覆盖就绪前保持旧画面和对应署名，失败时明确报告。TLS 证书异常按连接失败记录，禁止关闭证书检查或降级明文。
3. **认证。** 区分发现请求和瓦片请求。按 PowerMap 原配置把 token 用在需要认证的请求上。模板的版本参数、QuadKey 都不是令牌。不得将令牌、含参 URL、密钥文件或原始发现响应写入 Git、SDK、站点、命令行、浏览器存储、HAR、日志或测试报告。扩展现有 `redactSensitiveText`，对 `key`、签名、认证头及嵌套错误做脱敏，用合成哨兵检查所有输出。
4. **寻址。** 区分内部层级和服务 z。若图源从 z1 起步，内部 L0 对应 2×2 根和层号偏移 1。按服务 z 逐位生成 QuadKey，保留前导零。仅在 PowerMap 本机适配中按 `(x & 1) + ((y & 1) << 1)` 选分片，区分数字占位和含 t 的主机标识。官方工厂按返回的子域列表选择。
5. **缺图。** 识别 `X-VE-Tile-Info: no-tile`，包括 HTTP 200 的占位响应。若批量请求无法保留信号，先用单 GET。细节无图时限制该区域细化并使用可用父级，根级无图报告图源不可用。401/403 报认证错误，429 按服务提示限流，网络及 5xx 有界退避，均不得固化为永久缺图。取消、换源、销毁均释放请求、字节和淡变引用。
6. **署名。** 复用 `ImagerySource.attribution`，增加按实际可见范围、层级和生效图源更新的数据提供者列表。Web 默认提供可见组件，其他宿主获得结构化数据与变更通知。按源配置标识、链接及适用的审图信息。服务署名与 SDK 的 MIT 许可分开。

### 5.5 R2 验收表与外部故障处理

[第二轮实景结果](SDK_LIGHTWEIGHT_PUBLIC_P0_P1_20261226.md#18766-实景结果)已覆盖本机固定模板 Bing 与 Esri 各五个视角的终态精度、双向换源，以及天地图、Blue Marble 两个原有图源的往返切换。单源路线使用逐视角请求预算，换源沿用整场预算。仍待人工核对地标，Bing 官方在线发现另验。

| 用例 | 输入与判据 |
| --- | --- |
| 编码 | `(z,x,y)=(3,3,5)` → `213`、分片 3、反向 y=2。`(10,843,388)` → `1321001211`、分片 1、反向 y=635。补前导零、最低/最高级、x 回绕和 y 越界 |
| 离线像素 | 独立双精度计算参考位置，合成瓦片编码 z/x/y、经纬线和边界色。覆盖赤道、中纬、双极、跨八行、日界线、z≤7 和最高层级。非边界控制点投影偏差目标 ≤0.5 源像素，边界查错行、裂缝、重复和闪回。另验桌面终态屏幕误差 ≤1.25 px |
| 运行组合 | Direct / Worker × WebGL1 / WebGL2。验证 256/512 像素源、父级回退、双采样淡变、缓存空洞、连续缩远后立即放大、78° 拉平、换源交错、上下文丢失恢复及销毁 |
| 故障注入 | 缺图响应头、损坏图、HTTP 认证失败、限流、超时、迟到响应、代理断开分别验证。无效图片不得入缓存，生效图源和署名一致。恢复后能继续操作，销毁后受管字节和句柄归零 |
| 接口与包检查 | 合成官方元数据覆盖缺字段、异步取消、署名范围变化和重复切换。Esri 用非对称 x/y 验证行列。扫描源码发行集合、ESM、IIFE、Worker、小程序及示例，确保无 PowerMap 主机、特定参数改写或凭据 |
| 双源实测 | 对 `bing-aerial` 和 `esri-world-imagery` 各跑同一套北京、泰安与跨日界线视角，记录实际源、服务层级、可解码航空影像、覆盖、署名、缺图处理和清理状态。分别冷启动后双向换源。用已知地标检验定位，禁止要求不同拍摄时间的影像逐像素相同。仅留脱敏数值证据，不归档真实瓦片作为回放集 |

**通过条件分三层。**

- **R2 通用能力** 要求离线双适配器、投影、画质、交接、预算和清理全部通过，并有至少一个指定实景源完整通过。两源均须有尝试记录或可核实的外部阻塞证据。若另一源因凭据未就绪、独立确认的服务不可达或限流受阻，可继续 R3，登记待补测项。两源均不可用则保留离线结果，实景门禁待验。
- **逐源签收** 要求该源自身实测通过。Bing 仍是主测源。Esri 通过不能替代 Bing，反之亦然。若请求拼接错误、错误分类、错源、错位、泄密、资源泄漏或无法证明清理，判工程失败。原因未明时保留待查，不归因于外部故障。
- **双源联动签收** 要求同一候选两源均通过且实际完成双向换源。任何自动切到其他供应商的画面不得计入原源成功。发行说明保留各项状态，仅声明已验证组合。

## 6. R3、R4a、R4b · 公网表现与分平台交付

### 6.1 R3 · 性能与桌面兼容

- [x] 用同一份候选和 Web v1 签发包完成 A/A 校准、三对 A/B、两套地形、快网与拟真网络、双端 B2、天地图实网和本机部署复验。原始门槛与相对判定均未通过，详见[第二轮门禁结论](SDK_LIGHTWEIGHT_PUBLIC_P0_P1_20261226.md#门禁结论)。
- [ ] 修复已复现的 5 项相对回退。先检查抵达时的解码启动和任务调度，再分别处理两段缩近的输入派发与第一段末尾的画质改善间隔。改动后用新候选重新执行完整配对与严格检查。
- [x] 在本机用独立影像端口比较 1、4、8 个端口的 GET 请求。并发提升后首次拉平仍未达到 3 秒，保留默认设置与原始失败。见[额外诊断](SDK_LIGHTWEIGHT_PUBLIC_P0_P1_20261226.md#额外诊断)。
- [ ] 先以原单源 GET、固定视口和 1.25 px 终态重测。将地形、影像、排队、网络、解码、上传、提交和可见改善分开。记录冷启动、两段缩近、首次拉平、热回访、反向缩远、快速打断及北京斜视飞行。Bing、Esri、天地图分别报告，避免用不同内容、分辨率和缓存状态作等价性能对比。
- [ ] 分别试验并发、HTTP/2、优先可见区域、有效瓦片数、重复传输和浅层已有信息的利用。按链路实测收益。只消费服务已经提供的可用性信息，L0–L4 掩码实验可用合成清单，不新增服务端要求或承诺固定降幅。
- [ ] 在严格模式外试验倾角超过 60° 时按距离连续放宽远景误差，近景继续 1.25 px。记录环带误差、目标数、流量、稳定时间、回退闪烁和功耗，保持默认策略可回退。实验结果单列，不能替代严格基线。
- [x] Linux Firefox 161 软件渲染验证高纬、跨日界线、Viewer、表面像素和 Bing → Esri → Bing 实景切换。离线通过 88/88。
- [ ] 按下表补齐 Firefox 硬件及 macOS Safari 验收。天地图 `img_w` 可作为额外对照。新提供商通过扩展点接入，不增加核心硬依赖。

### 6.2 R3 桌面与 R4a 移动端验收

| 平台 | 必测项目 |
| --- | --- |
| Linux Chromium | 保留产品、模式、像素、UX、B2 和工作站同包验收，新增 3857、拾取、参考球面和 Bing / Esri 专项 |
| 桌面 Firefox、macOS Safari | 真实浏览器分别验证 Worker / Direct、WebGL 能力、纹理精度、CSP、换源、后台恢复、销毁和独立安装。记录不支持的组合与明确错误 |
| iOS Safari、Android Chrome | 双指缩放锚点、旋转/俯仰区分、双指转单指、高刷新率惯性、横竖屏、DPR、后台返回、热量和内存峰值。真机结论与桌面模拟分列 |
| 微信开发者工具及 iOS / Android 微信 | 用正式轻量包跑 [S1–S6](../apps/miniprogram/utils/lightweight_scenarios.js)。检查 WXWebAssembly、Direct、合法请求域名、真机可达的既有地形入口、手势与恢复。S6 使用 mini 档 96 MiB 受管上限、DPR ≤1.75、SSE 1.8。另记录 PSS / 内存压力和系统终止情况 |

[真机证据脚本](../scripts/verify_miniprogram_device_evidence.sh) 默认检查 R4A，旧 M1/M6/M7 需显式选择。检查轻量场景、发行 ID、Wasm 哈希、设备与版本、帧时、内存、清理和人工结论。真机不使用开发机回环地址。若缺设备或当前域名不可用，对应组合标为待验证，不阻止其他平台继续开发。

### 6.3 R4b · 独立轻量 Native 包

- [x] 在[独立 CMake 入口](../sdk/lightweight/CMakeLists.txt) 单列轻量安装组件、头文件和符号清单。用[独立安装验证](../scripts/verify_lightweight_native.sh)检查 Linux x86_64 上的 ABI 55、C++14、C 接口、安装后重定位、外部工程、链接边界和 MIT 清单。原 Native C ABI 49 继续独立回归。
- [ ] R4b 可并行或后发。Native 与 Wasm 的几何、高程、错误和释放对照仍属共同门禁。只有独立 Native 发行物及其安装签收可以另排期。

## 7. R5 · 公开交付

2026-12-27 负责人确认按成熟平台分批发布。首批桌面 Web 可在 P0 验证后单独交付。手机 H5、微信小程序与 Native 的平台验收继续独立跟踪，不阻塞桌面 Web。首批只声明 `web`、`npm`、`source`，安装归档可从下载站获取。外部注册表、代码托管平台和其他端的发布分别确认。

1. 在 `docs/public/` 提供 `QUICKSTART.md`、`API_REFERENCE.md`、`ARCHITECTURE.md`、`DATA_AND_IMAGERY.md`、`RELEASE_NOTES.md`。覆盖空项目、已部署地形与纯影像两例、经纬度与 3857、宿主鉴权和署名、错误处理、兼容矩阵与已知性能限制。工作站路径和测试凭据约定仅留在内部计划。
2. 以 0.x 候选验证公开契约。稳定版前冻结导出、类型、数据兼容性、破坏性变更和弃用规则。区分 SDK 版本、Wasm ABI、Worker 协议、Native ABI 和地形服务版本。开发期直接迁移仓内调用方，拒绝混包。
3. 让 [打包脚本](../scripts/package_sdk_release.sh) 和 [SPDX 生成器](../scripts/generate_sdk_release_sbom.py) 按本批声明的目标校验。声明包缺件即失败，未声明平台不出现在下载入口。逐包核对唯一 MIT、SPDX、体积、SHA-256、发布 ID 与可复现性。白名单排除本机文档、测试代理、私有地址和密钥。外部示例不依赖 49 或 PowerMap。
4. 独立验收者只使用公开说明与实际包完成安装、显示、交互、飞行、拾取、接入自有数据和销毁。记录首次出图步骤、平台结果及故障恢复。公开上传、远端标签和对外站点发布是单独的发布动作。本地阶段仅准备和验证制品。

## 8. 实施和验收操作

### 8.1 基础回归与同包复验

以下为实现阶段命令，按第 3.1 节默认子目录方案检查实际挂载，防止把 light 整个输出根误作新树写入目标。使用[工作站启动器](../scripts/with_public_output.sh)进入私有挂载。容量核算和读写验证见第 3.1 节。开发期跑定向用例，里程碑串行执行完整门禁。

```bash
cd /home/holo/wksp/terra-sdk-anti/terra-sdk-public
scripts/with_public_output.sh bash -euo pipefail <<'GATES'
export WEB_SDK_BROWSER_BIN="$PWD/viewer_verify_output/host_vulkan_chrome.sh"
export TERRA_SDK_WASM_IMAGE=terra-sdk-wasm:emscripten-3.1.5-node24-terser5-clean
export LIGHTWEIGHT_IMAGE_HEADED=1
mountpoint -q viewer_verify_output
expected=/mnt/1t/terra-sdk-anti/terra-sdk-miniprogram/viewer_verify_output/lightweight_sdk/public_sdk
test "$expected" -ef viewer_verify_output
ls -A viewer_verify_output >/dev/null
df -h viewer_verify_output
test "$(realpath workspace_old)" = "$(realpath viewer_verify_output/build_workspace)"
test -d workspace_old
bash scripts/verify_baseline.sh
bash scripts/verify_sdk_release.sh
GATES
```

两套入口包含构建和回归。检查编译日志中 `warning:` 为零，保留核心对照、安装消费、构建器、服务、viewer、nav3d 及全部已注册测试。变更 C++ 时先重建轻量 Wasm。当前 `verify_miniprogram_wasm.sh` 调用 `verify_lightweight_core.sh`，迁移后确保仍覆盖 Native、Direct 和 Worker 一致性。检查 `terra_*` 导出少于 25 个。三件套 650 KiB 和 Wasm 150 KiB 为体积参考值，每次报告增量，不替代运行时预算。

按[性能基线中的完整参数与顺序](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md)执行以下项目。新用例采用独立名称并扩充清单，保留原分母和原始结果。

| 验收组 | 脚本和判断 |
| --- | --- |
| 产品与渲染 | `verify_web_product.py --suite all`、`--suite modes` 及 `verify_lightweight_surface.sh` 默认像素模式。保留原 42、12、78 项和 1.25 px 终态画质、连续覆盖、无旧纹理闪回 |
| UX | `verify_web_ux_benchmark.py --execution both` 分别跑 frozen / extended × fast / realistic。DOM 到提交 P95 ≤16.7 ms，端到端输入另记。原拟真冷启动、缩近、首次拉平目标分别为 4 s、2.5 s、3 s，最长无改善间隔 ≤500 ms。保留 M3 缓存命中率 ≥30%、淘汰 ≤60 的逐端检查 |
| B2 | `verify_lightweight_surface.sh` 显式配置 `LIGHTWEIGHT_FROZEN_NAVIGATION`、`LIGHTWEIGHT_B2_RECORDS` 和硬件追踪。连续三轮、每轮双端。到站稳定 ≤1.5 s、后台单步 ≤2.5 ms、渲染主线程 P99 ≤12 ms |
| 影像缩放 | `verify_web_product.py --suite zoom --headed` 使用真实发布包，三源各跑 Direct 和 Worker，检查 4 km 时的相邻两级、画面颜色、资源 URL 去重计数和回访。单独计 6 项 |
| 工作站 | `verify_web_product.py --deployed` 校验实装包和下载。`verify_gateway_demo.py --live-18766` 按各图源独立验收，`verify_workstation_aerial.py --live-loopback` 验证换源。保留原天地图 UX 和独立清理证明 |
| 汇总 | `report_web_candidate.py --require-current` 关联同包报告。扩展检查 MIT 清单、新图源和新平台。保留原退出码、失败样本与人工结论。尚未接入脚本的新增用例单列，缺证据不得标通过 |

#### 日常回归与严格发布分开判定

[候选报告脚本](../scripts/report_web_candidate.py) 支持用 `--freeze-baseline` 固化比较协议，`--baseline-gate` 执行比较，与现有 `--require-current` 分开调用。两者消费同一候选的原始证据，分别保存 JSON、退出码和逐项原因。前者回答是否引入新退化，后者保留原始目标的达标情况。开发期无须为生成相对报告而切换 18766。

| 判定 | 通过规则 |
| --- | --- |
| 日常硬项 | 原产品 42/42、模式 12/12、像素 78/78、新增适用用例、画质和覆盖、DOM 到提交 P95 ≤16.7 ms、M3 缓存、资源、包一致性、B2 到站及无泄漏。像素报告目前单独复核，新增模式须显式读取并核对构建身份。把 B2 输入、连续三轮顺序和时间阈值拆开检查 |
| 相对性能 | 使用第 2 节签发包作 A，候选作 B。比较可控离线场景的冷启动、缩近、拉平、无改善时长、后台最大单步与渲染主线程 P99。B2 的已知超时仍纳入比较。原先过线的指标出现可复现的新失败，或既有超限指标继续明显恶化，均判退化 |
| 原始目标 | 保留单源拟真 4 s / 2.5 s / 3 s / 500 ms、端到端输入、B2 单步与 P99 和所有实网结果。既有偏差单列，实网波动不用于相对速度判定。不得修改 `automatedChecksPassed`、跳过原始失败或沿用 v1 的签发例外 |

**正确使用已有阈值。** 按 [UX 场景定义](../tests/web_sdk/ux_streaming_common.js) 与 [运行档位](../sdk/js/runtime/lightweight_profile.js) 复核。桌面缩近、冷拉平的 GPU 总峰值 ≤240 MiB，冷拉平几何峰值 ≤30 MiB。桌面运行档的几何上限为 80 MiB，帧缓冲 32 MiB 另计。冷拉平期间地形和影像 L0 峰值分别 ≤10%。有证据的指定视图可加 0% 对照，不能把它套用到全球初始根覆盖、所有视角或新源合法的 L0。

**可比性和退出码。** A、B 各自校验包 ID、哈希和同包证据。固定 GPU、浏览器、视口、DPR、画质、轨迹、数据集、缓存起点和网络档位。按阶段、Direct / Worker、快网 / 拟真分组。同环境先重复 A 对 A 量化波动，在看 B 之前冻结各指标容差、样本数和复测规则。按组交替运行 A、B，B2 保持各包独立连续三轮。逐指标报告配对差值中位数、最坏值和失败轮次，不用总通过数抵消单项回退。v1 没有 3857 路径，该项使用第 5.2 节同包无优化对照。

`--baseline-gate` 返回 0 表示硬项和相对比较均通过，1 表示已确认硬失败或回退，2 表示缺证、容差未冻结或不可比较。未证明在线清理直接判失败。新增测试覆盖“仅既有超限”“新增性能退化”“像素错位”“输入不一致”“清理失败”。严格发布仍需完整同包报告、部署核验及人工结论，日常通过不能单独签发。

### 8.2 本机交付与回滚

开发阶段使用有界临时站点复验，不占用 18766。到交付节点，确认工作树、已验证包、服务配置、数据盘挂载与回滚依据。更新本机 `terra-sdk-web-local.service`，保持后台独立运行。核对新服务 PID、清单、三件套、归档哈希和 Globe / Planar 出图，执行上表部署核验。若启动、身份或核心冒烟失败，恢复上一配置和已验证包，再做有界复核。部署至 49 按用户授权范围单独执行，遵守[候选验证、切换与回滚流程](../deploy/lighthouse/gateway/README.md)，不覆盖其他站点。

### 8.3 在线清理与阶段回执

- 每项在线测试限定请求量、并发、总时限和重试次数。正常、失败、超时、中断统一取消任务并依次销毁 Viewer、页面、上下文、浏览器、Worker、自动化进程、临时代理和连接池。不得关闭用户手动服务。
- [当前状态检查](../scripts/workstation_web_state.py)检查服务进程的上游连接，结合[双源验收脚本](../scripts/verify_workstation_aerial.py)核对 Bing、Esri 请求归属、排队、在途计数和套接字。通过服务管理器、进程表、连接表与代理记录核实测试 PID/容器退出、待处理为零及观察窗无新增测试请求。在线服务最终状态通过控制面核对。禁止留页面轮询或访问业务域名作监控，包含 favicon。
- 无法证明清理或无新增访问时判失败，列出剩余进程或请求来源。回执只留脱敏数据。每阶段记录分支与提交、版本和哈希、平台与设备、数据版本、场景、门槛、结果、日志位置、清理证明、部署与回滚状态、未解问题和下一步。只提交本阶段文件，使用普通 Git，不运行 preflight。
