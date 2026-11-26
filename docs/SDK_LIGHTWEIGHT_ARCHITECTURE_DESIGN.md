# 轻量多端三维数字地球基础 SDK 技术评估、静态诊断与顶层架构设计方案

> **文档性质与证据声明**：本文档严格基于工作区 `/home/holo/wksp/terra-sdk-anti`（含 `ratman/`、`spacelib/`、`terra-sdk/`、`terra-sdk-web/`、`terra-sdk-miniprogram/`）静态源码、构建脚本、测试套件及仓库既有文档/基准记录编写；**未执行动态性能采样、未触发 C++/Wasm 编译、未修改任何既有业务代码或运行时文件**。文中对事实的引用均严格区分三类属性：
> 1. **【静态代码核实】**：直接核查源码文件路径、符号名与行号得到的事实；
> 2. **【仓库既有记录】**：仓库内既有文档或产物清单（如 `SDK_GLOBE_CAPABILITIES.md`、`SDK_PRODUCTIZATION_PLAN.md`、`release_manifest.json`）记录的历史实测数据；
> 3. **【架构设计与目标提案】**：面向下一阶段重构的工程架构方案、边界决策与目标验收门限。

---

## 0. 摘要与能力边界定义

### 0.1 产品定位与核心目标

本方案旨在保留 2007 年 Ratman 仓库及 `terra-sdk` 中经验证的 **CBDAM（Continuous Adaptive Batched Diamond Mesh）连续自适应分批菱形网格**核心地形组织、小波区间编解码与拓扑调度算法的基础上，面向 **Web 桌面端、微信/字节等小程序、手机端 H5 及原生轻量外壳**，设计一套**开箱即用、包体精简、低内存可控、丝滑交互**的基础轻量真实感三维数字地球 SDK。

### 0.2 严格的能力边界（In-Scope vs. Non-Goals）

为防止工程复杂度再次滑向桌面 GIS 平台级膨胀，本 SDK 的能力边界严格收敛在**基础真实三维地球场景**：

| 维度 | 本 SDK 覆盖范围（In-Scope） | 明确非目标（Non-Goals，由上层业务或外部插件承担） |
|---|---|---|
| **全球地形** | 基于 CBDAM 4-8 菱形 DAG 与边界顶点不变性的原生无缝连续缩放（无需额外拼接与裙边 Skirt）、基础地表法线与太阳光照明暗 | 复杂动态地形开挖/填方、等高线/坡度坡向实时 GIS 空间分析、3D Tiles / Quantized-Mesh 通用引擎化 |
| **影像纹理** | 全球标准栅格影像底图（支持原生 `EPSG:4326` 4×2 四叉树直通，及经轻量策略适配的 `EPSG:3857` 常见底图）、多层级连续切换、无缝回退与平滑混合 | 矢量瓦片（MVT）客户端实时样式渲染引擎、注记避让排版、动态视频融合、时序遥感多波段运算 |
| **大气与天空** | 基于物理简化大气散射（Rayleigh/Mie 单散射与空气透视）、太阳光方向与辉光、宇宙视角程序化星空（Starfield）及昼夜地平线过渡 | 体积云（Volumetric Clouds）、实时雨雪天气粒子、复杂大气气溶胶气象模拟 |
| **相机与交互** | 惯性/阻尼丝滑的缩放（滚轮/双指）、平移、旋转与倾斜（Orbit/Eye）、球面/跨洲长距离 `flyTo`、基础地面防穿透约束与屏幕-地理坐标投影 | 复杂飞行编队仿真、海量 POI 聚合与空间检索、BIM/倾斜摄影单体化拾取、多视口联动态势系统 |

### 0.3 核心结论速览（R1–R3）

1. **R1 技术价值与可行性**：站在 2026 年底视角，Ratman/CBDAM 的**整数提升小波+四叉树区间编码**（~900 LOC 无第三方压缩依赖）、**基于 4-8 菱形 DAG 与边界顶点不变性的原生无缝连续缩放（无需额外拼接与裙边 Skirt）**、**共享 `uint16_t` 三角带索引+8 套柱面 UV 模板**与 **Patch 原点相对 `float32` 抗抖动方案**在面向移动端和小程序的轻量级基础地球场景中**依然具备显著的工程保留价值**；但必须正视其**小波父子解码依赖在弱网下会暂缓局部细化（但始终保持闭合无空洞）、`4×2` 柱面 `EPSG:4326` 参数化导致的极区畸变及与非 `EPSG:4326` TMS 服务的空间对应适配成本、单线程 256 MiB Wasm 内存限制、缺失地表法线照明与 2002 年 Preetham CPU LUT 局限**。在**不替换 CBDAM 核心算法**的前提下，构建多端轻量 SDK **具备充分可行性**，但前提是必须满足**瘦身 C ABI（`<25` 导出、`Wasm <= 150 KiB`）、4 接口平台 HAL 抽象、分档内存预算（小程序 64–96 MiB）与异步抢占式取消**四个硬性条件。
2. **R2 `terra-sdk-miniprogram` 静态诊断**：当前 `terra-sdk-miniprogram` 的核心算法层虽保持健康，但客户端协调与渲染准备层已严重背离多端轻量目标——C ABI 从 1 版膨胀至 **49 版 / 137 个导出函数**（仅 31 个属核心算法，其余 106 个为账本/回执/测量镜像），`terra_sdk.wasm` 膨胀至 **511,892 B**（小程序分包清单 `miniprogram_files.json` 实际打包 **142 个 JS 模块**，`core_size` 达 **1,241,206 B**；全量 JS 运行时与适配器源码 **30,668 LOC / 165 个 `.js` 文件**）；小程序暂存流程拆分为两步手工命令导致本地未跟踪的 `apps/miniprogram/wasm/terra_sdk.wasm` 滞留在 **ABI v1（120,691 B）** 与 `vendor/`（ABI 49）脱节；虽已有真实 Wasm/Worker 契约测试（`tests/wasm/terra_worker_contract.js`），但小程序页面测试 Mock 了运行时且端到端导航基准硬编码关闭 `visual: false, performance: false`；叠加 **9 条精确的缩放/飞行阻塞与高开销代码路径**（`wheel` 0 ms 误触发 `camerasettle`、`flyTo` 120–500 ms 节流且无终点预取、`previewCamera` 每帧最多 3 次同步 CPU 三角形求交、5–6 轮串行 Worker RPC + `forecast` 阻塞地形发布、CPU 三角形裁剪 `PartitionTask` 生成额外 VBO/IBO、8.3s 交互采样中 `world-display-plan` 累计达 `431.4 ms` 且交付基线 `Render P95 = 14.97–16.07 ms` 等），导致局部打补丁难以收敛。
3. **R3 整体技术路线（经交叉评审闭环）**：采用**「CBDAM 核心与测试资产保留复用 + 原型验证前置 + 客户端调度/ABI/渲染管线结构性重构」**。先冻结同画质/分档双基线并完成 **WebGL1/2 着色器覆盖与双槽原子切面交接最小原型验证**，验证通过后再直接切换（不维护双套生产运行时）：底层保留 C++14 CBDAM 核心并改为 **`O(changes)` 增量切面发布 + 分模块 `-O2/-Oz -flto` 编译**（批处理导出约 `20` 个，Wasm 目标 `<= 150–180 KiB`）；中层构建 **4 接口平台 HAL + 单一所有权 `FramePipeline`**（内置 `displayedCut/stagingCut` 双槽原子切换、4 态资源驻留 Pin、`contextEpoch/cutEpoch` 围栏，以及兼容 `wx.cloud.callContainer` 的 `logicalDemand` 与 `physicalInFlight` 双账本计数）；渲染层以 **精确子矩形 `u_uv_rect`（`z_bound <= z_anchor`）+ WebGL1 原生兼容的单 Pass `2×2` 四采样器象限回退（`Δz = 1`，零 `discard`、保 Early-Z）+ 受预算约束的零残差程序化细分（`Δz >= 2`）** 替代 CPU `PartitionTask`；配套真实物理工作集校准的 **分档内存模型**、**带坡度包络上界的近地防穿地摘要**、**职责分离的四层验证门禁**与统一公共 API **多端测试 Demo**。

---

## 1. 2026年底视角下的 CBDAM 技术价值评估与多端轻量 SDK 可行性分析（R1）

### 1.1 2007 Ratman 到 `terra-sdk` 的 CBDAM 核心演进与源码核实

通过对原始 2007 年 `ratman/`（`865fd78`）、`spacelib/`（`357a7b8`）与当前 `terra-sdk/`（`4413336`）的静态代码比对，CBDAM 核心的演进与真实能力可精确核实如下：

| 核心机制 | 2007 Ratman（`ratman/` + `spacelib/`）【静态代码核实】 | `terra-sdk/` 演进现状【静态代码核实】 |
|---|---|---|
| **小波预测与提升格式** | `cbdam::diamond_operator<T>`（`ratman/ratman/src/vic/cbdam/base/diamond_operator.hpp:499-607`）实现五点/梅花形（quincunx）整数到整数提升小波：16-tap `neville4` 多项式预测器 `(10*(v11+v12+v21+v22) - 8_edge_samples)/32`（边界退化为 4-tap `average`，510–518 行）+ 4-tap `half_average`（`sum/8`，73–79, 532–599 行）；`neville6` 仅存在于 `#if 0`（500 行） | `terra::codec::refine_cbdam_height`（`terra-sdk/sdk/src/codec/cbdam_hierarchy.cpp:36-99, 176-371`）以无异常纯 C++14 1:1 复现上述预测与更新规则，加入 `checked_value` 溢出检查（21–28 行），限制 `maximum_cbdam_patch_dimension = 256U`（`cbdam_hierarchy.hpp:14`） |
| **残差量化与熵编码** | `diamond_repository_storage`（`diamond_repository_storage.hpp:67, 160-163`）调用 `sl::quantized_array_codec`（`spacelib/src/sl/quantized_array_codec.cpp:44-321`），采用四叉树零块位掩码递归编码（`int32_array_quadtree_encode/decode`，109–250 行）+ 自适应二进制区间编码 `sl::fixed_rc_int_codec`（`quantized_array_codec.hpp:45`） | `terra-sdk/sdk/src/codec/cbdam_height.cpp:16-403` 独立实现解码器：`range_decoder`（16–126 行）、`integer_decoder`（128–196 行）、`decode_quadtree`（287–332 行）及反量化 `value * (2 * tolerance + 1)`（386–395 行），**零 `spacelib` 外部依赖** |
| **仓库格式与颜色流** | `vic::vfs::sl_repository` 存储 `terrain.xml/.root/.data`（`sl_repository.hpp:39-179`），每条记录带 32 位小端 `first_patch_size` 前缀；另含 YCoCg-R 颜色小波 `color_operator`（`ratman/ratman/src/vic/cbdam/base/diamond_operator.cpp:27-254`） | 二进制高程格式 100% 保留（`decode_cbdam_height_record`，`cbdam_height.cpp:405-440`），`services/terrain/src/terrain_service.cpp:248-300` 继续直读原仓库；**剥离颜色小波**，影像改用标准图像瓦片 |
| **4-8 菱形 DAG 原生无缝缩放** | `diamond_operator.hpp:571-579, 591-599` 与 `delta_codec.hpp:179-208` 规定共享边边界顶点不做 lifting 更新，父片直角边 `N+1` 顶点逐点原样复制到子片斜边（`x+y==dim`）；`grid_diamond_graph_incore.cpp:218-283, 358-422, 425-471, 556-575, 795` 要求细化/粗化满足原子 DAG 闭合（数据未就绪即保持未分裂完整父叶，由 `terrain_model.cpp:71-83, 348-387` `update_swap_cuts` 双缓冲原子切面发布）；配合 `terrain_renderable.cpp:102-107`（`tol_pixels=1.25f`）、`terrain_model_renderer.cpp:122-129` 与 `grid_diamond_graph_incore.hpp:216-228` 的 ~1 px 屏空误差调度，**无需任何拼接或裙边（Skirt）即实现全层级拓扑无缝连续缩放**；对 `NULL_DATA` 区域支持零残差程序化细分（`grid_diamond_graph_incore.cpp:338-350`） | `terra-sdk/sdk/src/frame/lod.cpp:1166-1208`、`terra-sdk-miniprogram/sdk/src/frame/lod.cpp:1084-1105, 1145-1201, 1282-1385` 与 `cbdam_hierarchy.cpp:75-99, 255-257, 306-361` 完整保留该 DAG 原子闭合与边界顶点不变性（父未就绪绝不分裂子叶，切面恒闭合无裂缝空洞）；同时通过 `procedural_details` / `zero_detail`（`terra.cpp:903, 979, 1030-1055, 2168-2177`）保留了零残差程序化细化能力 |
| **全球坐标系参数化** | `cbdam::coordinate_transform`（`coordinate_transform.hpp:35-246`）含平面（1 根）、**6 面球面**（6 根，但 `grid_diamond::canonical_spherical_child_diamond` 在 `grid_diamond.hpp:204` 明确标注 `// FIXME NOT WORKING!!!!`）和**4×2 柱面**（8 根 `+Z,+X,-Z,-X` × `±Y` 展开至 `[-180°,180°]×[-90°,90°]`，576–638 行） | `terra::core::coordinate_transform`（`coordinate_transform.cpp:39-156`）及 `grid.cpp:137-215` **彻底剥离破损的 6 面球面分支**，仅保留 1 根平面与 8 根柱面等经纬映射（`lod.cpp:132-158`、`surface_mesh.cpp:16-35`） |
| **几何精度与 GPU 索引共享** | `opengl_cached_data_renderer.cpp:462-520` 使用贪心条带化器构建共享 `uint16_t` `GL_TRIANGLE_STRIP` VBO，顶点存储相对于 `diamond_center()` 的偏移并在 ModelView 中平移（380–386 行） | `make_triangular_patch_strip_indices`（`mesh.cpp:9-65`）解析生成精确长度 `N*(N+5)-3` 的共享 `uint16_t` 带退化连接器三角带；`surface_mesh.cpp:198-203` 扣除 `output.origin`（Shader 端 `u_origin` 复原，`surface_programs.js:46`）；新增 `texture_grid_pattern`（`surface_mesh.cpp:91-121`），全地球常规碎片**仅共享 8 套 UV 缓冲** |
| **LOD 误差度量与线程/网络** | 6 裁剪面 OBB 视锥剔除 + 投影边缘误差 `sqrt(projected_area) / (patch_dim * dist)`；单后台 `QThread` + `libcurl`（`MAX_SIMULTANEOUS_TRANSFERS=4`，忙时直接 `new_requests_.clear()` 丢弃新请求，`geodata_fetcher.hpp:488-502`） | `lod.cpp:206-247, 304-333` 保留完全一致的 OBB 与投影公式，改为按层 Morton 有序 `std::map` + 按容量回收；剥离 Qt/libcurl/BDB，由 C ABI 控制反转输出 `terra_request_v1` 交由宿主抓取 |
| **大气、法线与光照** | `ratman/ratman/src/vic/ratman/atmosphere.cpp:44-492` 在 CPU 烘焙 Preetham/Perez `256×32` 天空 LUT + 海拔衰减；`ratman/ratman/src/vic/cbdam/base/delta_height_codec.cpp:167`（`delta_height_codec::fill_matrix_normal`）计算顶点法线驱动 `GL_LIGHT0` 光照；**无星空** | `sdk/src/core/atmosphere.cpp:110-212` 保留同款 `256×32` CPU LUT，WebGL 增加全屏光线求交大气壳层（`shellRadius=1.025`，`surface_programs.js:130-179`）；**彻底剥离法线与地形光照**（仅剩高度图/影像+距离指数雾）；**无星空** |

### 1.2 2026 年底价值判断：保留价值点 vs. 时代局限性与适用边界

站在 2026 年底 WebGPU/WebGL2、移动端混合容器与标准 3D 地理空间格式普及的技术语境下，对 CBDAM 算法及其当前内核作出如下客观判断：

#### （A）具备显著保留价值的工程资产

1. **极小、确定性的多分辨率高程压缩解码器**：整数提升小波 + 四叉树零块自适应区间解码在 `terra-sdk/sdk/src/codec/` 中仅约 **883 LOC**（【静态代码核实】），无需引入 `zlib`、`libjpeg`、`Draco` 或 `gzip` 即可实现高压缩比渐进高程传输；整数合成保证在 x86、ARM64、Wasm 及任意浮点实现差异下产生**逐比特一致**的高程结果，极利于轻量包体控制与跨端确定性回归。
2. **极致的 GPU 网格/状态复用率与天然行星抗抖动**：一个全球尺度多分辨率三角形网格仅需 **1 份共享 `uint16_t` 三角带 IBO + 8 份共享柱面 UV VBO**，每块活跃 Patch 仅需上传紧凑的 `origin` 相对 `float32` 顶点坐标（【静态代码核实：`surface_mesh.cpp:91-121, 198-203`】）。这种设计天然绕开了 WebGL1/移动端 GPU 缺乏 `float64` 顶点属性的限制，无需类似 Cesium RTC（Relative-to-Center）的复杂多套坐标转换管线即可从 25,000 km 高空平稳缩放到米级近地。
3. **无需额外拼接与裙边（Skirt）的原生无缝缩放机制（CBDAM 核心优势）**：
   - 【静态代码核实】4-8 菱形三角形天然满足 `1:1:√2` 等腰直角三角形优良长宽比。小波分析与合成（`ratman/.../diamond_operator.hpp:571-579, 591-599`、`delta_codec.hpp:179-208`、`terra-sdk-miniprogram/sdk/src/codec/cbdam_hierarchy.cpp:75-99, 255-257, 306-361`）对边界索引 `(i==0 || j==0 || i==h-1 || j==w-1)` 严格禁止 lifting 更新，将父片直角边顶点逐点原样复制到子三角形斜边，使相邻层级（最大差 1 级）在几何与整数高程上严格重合。
   - 同时，Ratman（`grid_diamond_graph_incore.cpp:260-283, 358-422, 425-471, 556-575, 795` + `terrain_model.cpp:348-387` `update_swap_cuts`）与 `terra-sdk`（`lod.cpp:1282-1385, 1084-1105`）强制要求细化与粗化满足原子闭合并整切面双缓冲切换，配合紧致的屏幕空间三角形边长误差阈值（`terrain_renderable.cpp:102-107` 设为 `tol_pixels = 1.25f`，经 `terrain_model_renderer.cpp:122-129` 与 `grid_diamond_graph_incore.hpp:216-228` 控制在约 1 px 级分裂）以及 `NULL_DATA` 零残差程序化细化（`grid_diamond_graph_incore.cpp:338-350`、`terra.cpp:979, 2168-2177`），**天然保证无 T 型裂缝、无额外 Skirt 过绘制、无需边缝拼接与顶点形态插值即实现丝滑连续缩放**。
4. **已完成的无头文件库解耦**：`terra-sdk` 已把核心层与 Qt、OpenGL 固定管线、`libcurl` 及 Berkeley DB 彻底剥离，并验证可在 `-fno-exceptions -sSTANDALONE_WASM=1` 下编译，是极佳的跨端 C++14 算力内核起点。

#### （B）不可回避的时代局限性与适用边界

1. **小波父子解码依赖带来的弱网细化延迟敏感性（闭合无空洞，非裂缝缺陷）**：
   - 【静态代码核实】逆小波合成（`delta_codec.hpp:136-162`、`cbdam_hierarchy.cpp:176-250`）以两个父三角形的高程值作为低通输入才能合成子三角形，因此细化子菱形前**必须先完成两个父菱形的解码与细化**（`grid_diamond_graph_incore.cpp:269-283`、`lod.cpp:1303-1328`）。当父节点或详情记录尚未到达时，系统通过原子闭合约束让父叶保持未分裂状态（`is_leaf == true`），**绝不会出现裂缝或地形空洞**；但弱网高延迟下，单条父记录的慢返回会暂缓其局部子树的继续精细化（数学上亦无法靠 Skirt 绕过缺失父高程去解码子片，必须通过调度层的祖先优先下载与 `flyTo` 终点预取来解决，而非添加 Skirt）。
2. **`4×2` 柱面 `EPSG:4326` 网格导致的极区畸变与生态隔离**：
   - 【静态代码核实】由于 2007 年 Ratman 的 6 面球面转换 `canonical_spherical_child_diamond` 本身破损未完成（`grid_diamond.hpp:204`），`terra-sdk` 唯一可用的全球拓扑是 `4×2` 柱面 `[-180°,180°]×[-90°,90°]`（`lod.cpp:132-158`）。
   - **适用边界 1（极区）**：接近 ±85°–90° 高纬度时，等经纬划分出现严重东西向过采样与极点捏缩（远不如 S2/Cube-Sphere 均匀），**不适合专业极地科考高精度可视化**。
   - **适用边界 2（生态与数据源）**：现代主流在线遥感底图（OSM/高德/Mapbox/Google）绝大多数为 **`EPSG:3857`（Web 墨卡托）**，而行业通用地形标准为 **Quantized-Mesh** 或 **3D Tiles 1.1 (glTF + Draco)**。CBDAM 使用私有 `.xml/.root/.data` 仓库和 `EPSG:4326` 4×2 网格，无法直连任意第三方 `EPSG:3857` 瓦片而不经服务侧重投影或端侧 UV 重映射，亦不适合直接承载倾斜摄影/BIM 等通用三维实体标准。
3. **单线程 Wasm 与 256 MiB 线性内存硬上限**：
   - 【静态代码核实】`adapters/wasm/CMakeLists.txt:71-72` 锁定 `-sSTANDALONE_WASM=1 -sMAXIMUM_MEMORY=268435456`（256 MiB）且无 `pthreads`/`SharedArrayBuffer` 支持（微信小程序环境亦不提供通用 `SharedArrayBuffer`）。所有解码、小波合成、OBB 投影计算被迫串行共享同一线性堆空间，要求运行时**绝不可将 Wasm 当作无限容量的桌面堆来缓存历史瓦片**。
4. **基础真实感视觉短板（地形光照缺失 + 2002 年代 Preetham 天空 LUT + 无压缩纹理）**：
   - 【静态代码核实】`terra-sdk` 剥离了 Ratman 的 `fill_matrix_normal()` 与 `GL_LIGHT0`，当前地形为**纯无光照漫反射**，缺乏起伏立体感；大气采用 CPU 计算 `256×32` Preetham/Perez LUT + WebGL 固定 `shellRadius=1.025` 边缘衰减（`surface_programs.js:159-170`），缺少物理 Rayleigh/Mie 多尺度散射、近地斜视空气透视（仅有粗略 `exp(-u_fog_density * length)`）以及太空视角**星空**；纹理侧未引入 KTX2/BasisU/ASTC，单张 `256×256` RGBA8 纹理占用 `256 KiB`+显存（含 Mipmap 约 `341 KiB`）。
5. **地形 `4×2` 柱面 `EPSG:4326` 参数化与 TMS 纹理服务的空间对应耦合（非数据模型耦合）**：
   - 【静态代码核实】4-8 菱形数据模型本身在偶数层 `2k` 即严格构成轴对齐四叉树（`grid_diamond.hpp:361`），奇数层 `2k+1` 的每个三角碎片也严格落在唯一的偶数层父格 `parent_id(fragment)` 内。无论在 Ratman（`terrain_model.cpp:689-712` `tile_covering_diamond_in`、`texture_layer.cpp:66-189` `texture_tile_stack::texture_matrix` 及 `opengl_cached_data_renderer.cpp:522-566` 的 2 套共享 UV VBO）还是在 `terra-sdk-miniprogram`（`sdk/src/imagery/model.cpp:45-70` `terrain_anchor` + `sdk/src/frame/surface_mesh.cpp:91-122` 编译期常数 `texture_patterns[8][6]`），两者间映射均是 **`O(1)` 确定性索引，不存在“数据模型转换”或“拓扑耦合”开销**。
   - **真正存在耦合的是空间对应关系**：地形采用 `4×2` 柱面 `EPSG:4326` 参数化（将 `[-180°,180°]×[-90°,90°]` 在 0 级划分为 `4×2` 个 `90°×90°` 单元，见 `coordinate_transform.hpp:585-638`、`sdk/src/core/coordinate_transform.cpp:54-59`、`sdk/src/imagery/model.cpp:28-43`），当对接标准 `EPSG:4326` Global Geodetic TMS/WMTS（0 级 `2×1` 个 `180°×180°` 瓦片，`sdk/src/core/wmts.cpp:15, 135-172`、`terra_imagery_profiles.js:26-52`）时，二者具有天然 `1:1` 空间嵌套对应（`levelOffset = log2(4/2) = 1`，见 `sdk/src/imagery/adapter.cpp:8-39`、`terra_imagery_adapter.js:20-61`、`victms_geoimage_quad_fetcher.cpp:85-116`）；只有当接入非 `EPSG:4326`（如 `EPSG:3857` Web 墨卡托，存在非线性纬度畸变与 `±85.0511°` 截断）或非对齐边界的外部 TMS 服务时，才产生空间重投影/UV 非线性对应成本。
   - 此外，Ratman 原版仅通过分辨率比例与树深锚定（`grid_diamond_graph_incore.cpp:673-675`、`texture_refiner.cpp:40-58` `mrl / 2`）让纹理自然对齐地形；而 `terra-sdk-miniprogram` 在未配合零残差程序化细化（对平坦海面/封顶地形按纹理像素需求细化）的情况下，强行在调度层把影像 `forecast` 阻塞在地形发布前（`mesh_candidate_production.js:143-175`）并用 JS 裁剪三角网，才人为制造了严重的调度与几何开销。

### 1.3 多端（Web / 小程序 / 手机端）约束矩阵与可行性结论

下表汇总三类目标端在 2026 年底主流生产环境下的真实运行约束，并与当前 `terra-sdk-miniprogram` 的资源胃口做直接对照：

| 平台维度 | 桌面 / 移动浏览器 Web | 微信 / 字节等小程序容器 | 手机端 H5 / 原生轻量外壳（WebView / Hybrid） | 当前 `terra-sdk-miniprogram` 现状【静态核实/记录】 |
|---|---|---|---|---|
| **代码包体积硬约束** | 首屏期望 `<300–500 KiB` (gzip/br)，懒加载 Wasm | 微信主包严格 **2 MiB** 上限（分包含独立限制），基础 SDK 理想占比应 **≤ 15%–20%（≤ 300–400 KiB）** | App 内置或离线包期望 **≤ 500 KiB**（JS+Wasm） | 仅小程序核心 `core_size` 已达 **1,241,206 B**（Wasm `511,892 B` + `miniprogram_files.json` 内 **142** 个 JS 模块），浏览器 `all_platform_size` **1,602,236 B**（超标 3–4 倍） |
| **可用运行内存红线** | 桌面宽松（~512 MiB+），移动 Safari/Chrome 建议总驻留 **< 150–200 MiB** | iOS WKWebView / 微信容器极易在 **150–250 MiB** 总占用（含宿主页/Canvas）触发 Jetsam 闪退，SDK 自身预算应控在 **64–96 MiB** | 中低端 Android / iOS WebView 建议 SDK **≤ 128–192 MiB** | `deriveFrameBudget` 默认 `maximumResourceBytes = 768 MiB`、`textureCacheBytes = 256 MiB`；【仓库记录】实测峰值达 **667–711 MiB** |
| **后台线程能力** | 标准 Web Worker（含 `Transferable` + `OffscreenCanvas` / `createImageBitmap`） | 微信有受限 `wx.createWorker`（仅 1 个 Worker，无 DOM/Canvas，`postMessage` 不可零拷贝或受限），部分低版本/子平台需支持单线程分片降级 | 具备 Web Worker；原生外壳可通过 JSI/FFI 直接调用 C++ 原生编译库（免 Wasm） | `adapters/miniprogram/terra_viewer.js` **未提供 `createWorker`**，全部解码与调度被迫挤占小程序 UI 主线程 |
| **网络与鉴权接口** | `fetch` + `AbortController`（真取消，释放 TCP/HTTP2 流） | `wx.request`（返回 `RequestTask.abort()`）或 `wx.cloud.callContainer`（不支持中断） | `fetch` + `AbortController` 或原生网络栈注入 | 小程序 `ImageTextureStore` 强制 `canvas.createImage` 绕过 `wx.request`/CloudBase；且 `staleRequestGraceMs=250` 延迟取消 |
| **图像异步解码** | `createImageBitmap(blob)`（离屏线程异步解码） | 新版支持 `canvas.createImageData` / `wx.createOffscreenCanvas` 或 `createImage`（注意并发上限与内存） | `createImageBitmap` 或原生硬解码 | `ImageTextureStore` 硬编码 `512 KiB` 流水线上限（仅容 1–2 张图并发），且主线程 `gl.texImage2D + gl.generateMipmap` 阻塞 |
| **GPU / WebGL 能力** | WebGL 2（含 VAO、MSAA FBO、texStorage2D、float 精度）普及，部分兼容 WebGL 1 | **以 WebGL 1 为主**（部分机型逐步开放 WebGL 2），`gl_FragDepthEXT` 破坏 Early-Z，无 `fenceSync` | WebGL 1 / WebGL 2 混合；原生外壳可对接 Metal/Vulkan/GLES 3 | WebGL1 下 `asyncGpu=false` 导致每批上传同步调用 **`gl.getError()`** 强制刷新管线；JS 逐三角形裁剪 UV 分区重建 VBO |

**可行性结论**：
在严格限定**「地形、影像纹理、大气、天空 + 丝滑相机」**能力边界的前提下，基于 CBDAM 核心算法构建开箱即用的多端轻量三维数字地球 SDK **完全可行，且在代码体量、地形高程流式压缩比及低端 GPU 顶点开销上具有独特优势**；但不能原样沿用 `terra-sdk-miniprogram` 现有的分布式协调与显示准备链路，必须作为**新一轮面向小程序/移动端的明确产品架构决策**（主动升级 `AGENTS.md:119-125` 中早期仅将 `512 KiB` 作为非强制参考的桌面优先策略），在先通过渲染与交接最小原型验证的前提下完成以下四项结构性收敛：
1. **精简 C++ Core 编译产物 + 零拷贝批处理 ABI**（剥离 C++ 侧重复的影像多边形裁剪与跨端测量状态机，将 Wasm 体积从 `512 KiB` 压回 `≤ 150–180 KiB`，小程序 `core` 总包体压回 `≤ 300–350 KiB`）；
2. **4 个最小正交接口的平台 HAL**（彻底隔离线程、网络及不可中断容器请求、图像解码、WebGL1/2 渲染后端的平台差异）；
3. **与视口/DPR/SSE 工作集严格匹配的平台分档内存预算与完整生命周期驻留机制**（区分当前显示/待上屏固定驻留与可淘汰 LRU，计入帧缓冲与解码暂存开销，小程序受管池 `≤ 96 MiB`）；
4. **双槽原子切面交接 + 地形与影像异步解耦 + WebGL1 原生兼容的零 `discard` 着色器覆盖**（保证切换过程零半成品闪烁、保持移动端 TBDR 硬件 Early-Z 有效，消除多轮串行 RPC 与 CPU 三角形裁剪）。

### 1.4 与业界代表性 SDK 客观对比（严格聚焦基础地球场景）

为客观评估本方案定位，以下严格围绕**「基础地形 + 影像纹理 + 大气 + 天空 + 跨端轻量与操控流畅度」**（剔除 3D Tiles、BIM、GIS 矢量分析等非目标能力），对比行业代表方案：

| 评估维度 | **CesiumJS**（业界完备标杆） | **MapLibre GL JS (Globe View)**（轻量地图球面标杆） | **自研轻量 WebGL / Three.js 瓦片球体基线** | **本方案（CBDAM 核心轻量多端 SDK）** |
|---|---|---|---|---|
| **核心定位** | 全功能空间信息与数字孪生三维地球引擎 | 以矢量/栅格地图为核心、兼顾球面视角与基础地形的地图 SDK | 轻量级定制化球面纹理/DEM 展示框架 | **专注地形/纹理/大气/天空的轻量多端真实感数字地球基础组件** |
| **核心包体量级（参考）** | 完整 CesiumJS 发行版（含 Widgets/Draco/KTX2/Worker）通常 **1.5–1.7 MB+ gzipped**（未压缩数 MB）；若改用模块化 `@cesium/engine` 并做严格 Tree-Shaking（剥离 Widgets/3D Tiles/DataSources），包体可降至数百 KiB gzipped，但仍保留复杂场景图/椭球材质抽象及浏览器 DOM/WebGL2 假设，微信小程序 2 MiB 主包适配成本依然较高 | 核心包约 **290–300 KB gzipped**，无重型 Wasm 依赖 | 纯 WebGL 自研约 60–120 KB；基于 Three.js 核心约 **150–180 KB gzipped** | **目标：Wasm ≤ 150 KiB（raw）+ JS ≤ 100 KiB（min），gzipped 总计 ~110–140 KiB** |
| **地形数据结构与压缩** | **Quantized-Mesh**（不规则三角网 TIN）或 heightmap，高程压缩依赖 gzip + Oct-Encoded 法线，行业工具链生态最成熟 | **Terrain-RGB / Terrarium** PNG 栅格 DEM，客户端转规则格网，依赖 PNG 无损体量较大 | 规则经纬格网 / 球面四叉树 DEM，需自行解决裂缝（Skirt/缝合）与高程压缩 | **CBDAM 4-8 菱形 DAG + 整数提升小波区间编码**，高程流式增量解码体积极小、原生 4-8 菱形无缝缩放、无需额外拼接与 Skirt 过绘制 |
| **全球坐标系与极区表现** | 支持 WGS84 `EPSG:4326`（2×1 根瓦片）及 `EPSG:3857`，极区靠极盖瓦片处理 | 主打 `EPSG:3857` 墨卡托在低缩放平滑过渡到三维球面，极区存在截断/特殊填充处理 | 常用 Cube-Sphere（极区最均匀）或经纬格网 | **`4×2` 柱面 `EPSG:4326`**（赤道/中低纬表现优良，极区压缩畸变；原生对接 4326，3857 需网关或 Shader 重映射） |
| **基础真实感（大气/天空/光照）** | **极强**：SkyAtmosphere（Mie/Rayleigh 散射）、大气透视、太阳光照、地形法线/阴影、HDR/星空完备 | **基础偏地图**：支持 Sky 层与雾效（Fog），地形支持 Hillshade，偏地图风格而非高空航天大气 | 需全部从零编写 Shader（大气散射、星空、地平线混合、对数深度） | **中等偏强（重构后）**：复用/升级物理简化单散射大气 + 星空 + 梯度的地形法线太阳光照 + 空气透视 |
| **小程序 / 手机低端适配阻力** | **高**：重度依赖浏览器 DOM/XHR/WebGL2/Blob/多 Worker，微信 2 MiB 主包极难容纳且内存易触顶 | **中偏高**：强耦合浏览器 DOM/WebGL/Worker 架构，迁移到微信小程序需大规模魔改适配器 | **低**：结构简单，易于接入小程序 Canvas 与 `wx.request` | **极低（设计目标）**：无 DOM 核心 + C++14/Wasm + 4 接口平台 HAL，天然适配浏览器、小程序及原生 FFI |
| **行星尺度顶点精度** | 成熟（RTC 相对中心坐标 + 编码双精度） | 成熟（墨卡托瓦片局部坐标） | 若未显式做 Patch 原点偏移，近地必现 `float32` 顶点抖动 | **原生内置 Patch 原点相对 `float32`**，WebGL1 即无抖动 |

#### 适用场景决策矩阵

| 业务场景需求 | 推荐选择 | 核心理由 |
|---|---|---|
| 需要加载 3D Tiles、倾斜摄影、海量动态实体、高精度极地与复杂 GIS 量算 | **CesiumJS** | 生态与功能完备度无可替代，不应用轻量 SDK 硬凑 GIS 平台能力 |
| 以城市级/全球矢量地图、道路标注、POI 图层为主，兼顾平滑切换三维球体视图 | **MapLibre GL JS (Globe)** | 矢量瓦片排版与地图交互体系成熟，包体适中 |
| **微信小程序/移动 App/轻量化 Web 内嵌真实三维地球底座（纯地形+影像+大气+天空，要求秒开、低内存、可控私有地形服务、60 FPS 操控）** | **本方案（CBDAM 轻量多端 SDK）** | 包体与内存仅为 Cesium 的 1/5–1/10，高程流式压缩效率极高，HAL 天然跨小程序与 Web，且拥有可控自主内核 |

---

## 2. `terra-sdk-miniprogram` 现有实现静态诊断（R2）

### 2.1 代码规模与文档-代码偏差核查

对 `terra-sdk-miniprogram/`（分支 `integration/web-sdk-main`，提交 `dfa26bd`，领先 `origin/main` 49 个提交；同时保留工作区未提交的 `adapters/webgl/world_display_plan.js` 与 `tests/js/world_source_group_contract.js` 不动）的盘点结果如下：

#### （A）真实源码与产物体量统计【静态代码核实】

- **C++14 SDK**（`sdk/include/` + `sdk/src/`）：总计 **17,477 LOC**，其中 `sdk/src/` **14,351 LOC**。
  - 真正承载 CBDAM 编解码、坐标系、WMTS、大气与相机算法的代码仅占少数：`sdk/src/codec/*.cpp`（2 个文件，**883 LOC**）+ `sdk/src/core/*.cpp`（7 个文件，**1,228 LOC**；注：上游 `terra-sdk` 含 6 个文件为 1,131 LOC）+ `sdk/src/frame/camera.cpp`（**416 LOC**）= **2,527 LOC**。
  - 仅 C ABI 胶水层 `sdk/src/c_api/terra.cpp`（**4,136 LOC**）+ `surface_measurement_store.cpp`（**206 LOC**）就达到 **4,342 LOC**（占 `sdk/src/` 的 **30.3%**）；`sdk/include/terra/c_api/terra.h` 高达 **912 LOC**，导出 **137 个 C 函数**。
- **JavaScript 运行时与适配器**：**30,668 LOC**（**165 个 `.js` 文件**；若计入 `.ts`/`.json`/`.txt` 共 169 个文件 / 31,412 LOC），包括：
  - `sdk/js/`：**10,514 LOC**（**89 个 `.js` 文件**；含 1 个 `.ts` 共 90 个文件 / 11,142 LOC，含 `sdk/js/api/terra_viewer.js` 885 LOC、`sdk/js/terrain/terra_surface_plan.js` 654 LOC、`sdk/js/camera/terra_camera_motion.js` 536 LOC、`sdk/js/interaction/terra_interaction_controller.js` 431 LOC、`sdk/js/resources/resource_ledger.js` 382 LOC 等）。
  - `adapters/`：**20,154 LOC**（**76 个 `.js` 文件**；含 `.json`/`.txt`/`.ts` 共 79 个文件 / 20,270 LOC，含 `adapters/wasm/terra_globe_runtime.js` 2,969 LOC、`adapters/webgl/terra_webgl_renderer.js` 2,521 LOC、`adapters/wasm/terra_abi.js` 1,406 LOC、`adapters/webgl/texture_store.js` 1,315 LOC、`adapters/wasm/imagery_preparation.js` 929 LOC、`adapters/webgl/world_display_plan.js` 821 LOC、`adapters/wasm/terra_worker_host.js` 629 LOC、`adapters/wasm/terra_worker_client.js` 625 LOC）。
- **打包产物体积**（`workspace_old/package/miniprogram/release_manifest.json:1-12`）：
  - `c_abi_version`: `49`
  - `wasm_size`: **511,892 bytes**（~500 KiB；`SDK_INPUT_REPLAY.md:322` 记录为 511,286 B）
  - `core_size`（小程序暂存 JS + Wasm，打包 `workspace_old/package/miniprogram/miniprogram_files.json` 内 **142 个 JS 文件**）: **1,241,206 bytes**（~1.18 MiB）
  - `worker_size`: **277,964 bytes**（~271.4 KiB；未压缩构建产物 `workspace_old/site/assets/terra_worker.js` 为 **502,163 bytes** / ~490.4 KiB）
  - `all_platform_size`: **1,602,236 bytes**（~1.53 MiB；未压缩构建产物 `workspace_old/site/assets/terra_browser_bundle.js` 为 **1,387,902 bytes** / ~1.32 MiB）

#### （B）关键文档声明 vs. 代码真实状态偏差核查表

| 文档声明与出处 | 核实的代码现实与偏差影响 |
|---|---|
| `docs/miniprogram/IMPLEMENTATION_STATUS.md:159-165` 宣称 M6 Wasm 仅 **72,326 B** 且小程序集成已完成 | **体积膨胀与暂存链路分裂**：当前 ABI 49 Wasm 已增长 7 倍至 **511,892 B**；同时小程序构建产物（`.gitignore:13-14, 25` 忽略的本地暂存目录）将 JS 同步（`scripts/stage_sdk_js.js` → `vendor/` ABI 49）与 Wasm 同步（`scripts/stage_miniprogram_globe.sh` → `apps/miniprogram/wasm/`）拆成两步独立手工命令，导致当前工作树本地暂存的 `terra_sdk.wasm` 滞留在 **ABI v1（`120,691 B`）**，缺少原子化一键暂存与启动前门禁校验。 |
| `docs/miniprogram/WASM_SDK_V1.md:387-389`、`docs/SDK_PRODUCTIZATION_PLAN.md:69` 与 `AGENTS.md:119-125` 将 **512 KiB** 降级为非强制参考 | 仅 Wasm 二进制已达 `511,892 B`，加上 142 个 JS 模块后 `core_size = 1,241,206 B` 超出 512 KiB 达 **2.36 倍**。该“仅供参考”策略在桌面浏览器尚可容忍，但直接占用微信小程序 **2 MiB 主包上限的 60%**，面向多端轻量 SDK 必须升级为明确的产品包体预算。 |
| `docs/SDK_PRODUCT_DEFINITION.md:5-7, 83-89` 与 `docs/ARCHITECTURE.md:28-32` 宣称“轻量跨平台且 Web/小程序共享 `TerraViewer`” | **表面隔离、内核耦合**：`miniprogram_files.json` 仍将桌面端 `terra_globe_runtime.js` (2,969 LOC)、`terra_webgl_renderer.js` (2,521 LOC)、`world_display_plan.js` (821 LOC) 等 142 个模块全量打入小程序；且 `apps/miniprogram/pages/globe/index.js:340-386` 完全绕过 `TerraViewer.camera`，直接调用内部 `this.runtime.*`。 |
| `docs/SDK_PRODUCTIZATION_PLAN.md:10-41, 68-69, 122` 寄希望于 **768 MiB 容量 + 30 秒端点收敛期限**解决导航问题 | 【仓库既有记录】即便提升管理配额至 **768 MiB**（实测峰值 **667.55–711.46 MiB**），真实天地图大倾角收敛仍需 **23.627–26.658 秒**，且在 10-26 及 10-27 两次最终门禁中均出现 **`30.062 s` / `30.055 s` 超时失败**。 |
| `docs/SDK_GLOBE_CAPABILITIES.md:5206-5240`（Nov 22 诊断与回退记录） | 【仓库既有记录】需严格区分交付基线与被拒候选：**已交付基线**在 248 步指针交互下的 per-run P95 均值为 **`Input-to-submit P95 = 42.567 ms (Worker) / 45.233 ms (Direct)`**、**`Render P95 = 14.967 ms / 16.067 ms`**、**`Settlement mean = 6.457–7.245 s`**（而尝试快照复用的候选因恶化至 `46.700 ms` / `8.524 s` / `630 MB` 已被 `performance-decision-v1.json` 拒绝并还原）；在已交付基线约 **8.3 秒**的输入区间采样中，`world-display-plan` 累计自耗时达 **431.389 ms (Worker) / 373.142 ms (Direct)**，明确指向显示准备链路热点。 |

### 2.2 架构缺陷一：顶层设计与多端轻量、高效加载与丝滑操控不兼容

#### 缺陷 1.1：C ABI 极度膨胀（31 → 137 导出），分布式事务化绑架核心算法

对 `sdk/include/terra/c_api/terra.h`（912 LOC）全部 **137 个导出函数**（与 `adapters/wasm/CMakeLists.txt:75` 核对 1:1 一致）逐一分类核实：
- **Group A — 真正属于 CBDAM / 相机 / 网格 / 高程 / 大气的核心功能仅 31 个（22.6%）**：上下文与分配（6 个）、Manifest/视口/相机（7 个）、地形记录输入与 LOD 读出（14 个）、网格零拷贝视图（3 个）、大气 LUT（1 个）。
- **Group B — 纯为服务 JS 侧分布式状态机与额度同步而生的胶水接口高达 106 个（77.4%）**：
  1. `terra_sizeof_*` 结构体自省函数：**31 个**（`terra.h:456-767`）；
  2. JS `ResourceLedger` 信用与双向修剪管道：**11 个**（`terra_configure_terrain_capacity`、`terra_record_payload_bytes`、`terra_trim_*` 等），专供 `NativePayloadBudget` / `NativeMeshBudget` 镜像账本；
  3. 协同网格计划、接缝证明（Replacement Proofs）、分组重选与呈递回执（含 SHA-256 `selection_receipt_v1` / `packet_receipt_v1` 摘要）：**21 个**（`terra.cpp:1134-1535, 3229-3645, 3890-4011` 占 ~1,150 LOC）；
  4. 有状态异步高程查询会话机：**7 个**（`terra_begin_height_query` 等，`terra.cpp:3744-3885`）；
  5. 原生影像规划、分阶段提交与额度授予协议：**24 个**（`terra_open_imagery`、`terra_stage_imagery_input`、`terra_begin_imagery` 等，`terra.cpp:2587-2984, 3084-3181`）；
  6. 原生表面测量跨线程镜像：**12 个**（`terra_open_surface_model`、`terra_open_surface_measurement` 等，`terra.cpp:2992-3082` + `surface_measurement_store.cpp` 206 LOC）。

这种“把 C++ 内核拆成几十个细粒度状态机步骤、再靠 JS `ResourceLedger` 跨 Wasm/Worker 边界做分布式两阶段提交与回执对账”的顶层设计，是 Wasm 从 72 KiB 膨胀到 512 KiB、JS 膨胀到 30,668 LOC（165 个 `.js` 文件）的总根源。

#### 缺陷 1.2：桌面级内存默认假设与 3–4 次跨边界表面模型冗余复制

1. **内存默认值严重脱离移动与小程序环境**：`sdk/js/core/terra_globe_common.js:493-508`（`deriveFrameBudget`）硬编码默认配额 `maximumResourceBytes = 768 * 1024 * 1024`（**768 MiB**）、`textureCacheBytes = 256 * 1024 * 1024`（**256 MiB**）、`partitionCacheBytes = 16–32 MiB`、`geometryCacheBytes = 2 * defaultTerrainMeshBytes`，叠加上 Wasm `256 MiB` 线性堆上限（`adapters/wasm/CMakeLists.txt:71-72`）与 WebGL 驱动显存，极易击穿移动端/微信 iOS WKWebView 内存红线。
2. **表面几何与加速结构的 3–4 次冗余复制**：
   - **第 1 次（C++ 堆）**：`sdk/src/c_api/terra.cpp:1460-1501` 在 C++ 堆生成 `terra_mesh_resource`，同时 `surface_model`（`sdk/src/frame/surface_model.cpp`）构建独立原生投影结构；
   - **第 2 次（Wasm → JS Worker）**：`adapters/wasm/mesh_transfer_preparation.js:43-64` 从 Wasm 拷贝 `positions`/`textureUv`，在 JS 中执行 `prepareSurfaceSteps`（`sdk/js/terrain/surface_preparation.js`）生成 `blocks`/`bounds`/`hull`，再经 `.slice()` 拷贝通过 `postMessage` 发往主线程；
   - **第 3 次（Native 测量镜像）**：`adapters/wasm/native_measurement_production.js:110-143` 与 `native_surface_measurement.js:76-224` 在 Wasm 中二次打开 `terra_open_surface_model`，逐页（`PAGE_BYTES = 256*176+4` ≈ 44 KiB）读取 `terra_imagery_region_v4`，再经 `MeasurementDeliveryHost/Client` 跨 Worker 序列化拷贝到主线程；
   - **第 4 次（主线程渲染与地面模型）**：`terra_webgl_renderer.js:2189` 与 `sdk/js/terrain/terra_ground.js:48-66` 若缺少模型则再次在主线程重建 `surfacePlan.prepareSurface` / `groundModel` 与 `measurementTrees`（`terra_surface_plan.js:108-148`）。

#### 缺陷 1.3：缺失多端 HAL 抽象，小程序与手机端退化/失灵

1. **小程序无 Worker 抽象，全量计算压垮唯一 UI 线程**：`adapters/miniprogram/terra_viewer.js:8-17` 未注入 `createWorker`。`TerraGlobeRuntime.initialize()`（`adapters/wasm/terra_globe_runtime.js:417-422`）检测到无 Worker 后退化为 `LocalTerrainExecution`（`local_terrain_execution.js`），迫使 CBDAM 小波解码、网格生成、`prepareSurfaceSteps`、`ImageryPreparation`（929 LOC，单轮最多跑 32 ms/8 轮，`imagery_preparation.js:388-390`）、`PartitionFitCache` UV 裁剪、`WorldDisplayPlan` 与 WebGL 绘制全部运行在同一 UI/JS 线程上，通过 `setTimeout(0)`/`MessageChannel` 让出，直接造成宏任务卡顿。
2. **纹理解码与传输耦合失效**：`adapters/browser/texture_store.js:6-9` 仅在同时具备 `ownerDocument`、`createImageBitmap`、`Blob`、`fetch` 时才启用高性能 `EncodedTextureStore`。小程序被强制路由到 `ImageTextureStore`（`adapters/webgl/image_texture_store.js:6-33` -> `canvas.createImage()`），不仅彻底绕开 `wx.request`、`wx.cloud.callContainer`（`terra_cloudbase_transport.js` 鉴权与流量控制）及字节级预取，还将 `maximumPipelineBytes` 硬编码限制在 **`512 KiB`**（`image_texture_store.js:13`），同一时刻仅容许 1–2 张瓦片解码。
3. **WebGL1 同步管线停顿与 WebGL2 重型离屏假设**：
   - WebGL 1（微信小程序及部分老旧安卓 WebView）下 `renderer.asyncGpu` 为 `false`，`GlSubmission.commit()`（`adapters/webgl/gl_allocation.js:134`）在每次上传批次后同步调用 **`gl.getError()`**，强制 CPU-GPU 管线排空停顿；
   - `renderer.sourceUvPartitions` 依赖 WebGL2 `gl.texStorage2D`；`DisplayTarget`（`display_target.js:14-41`）绑定 WebGL2 `#version 300 es` + `DEPTH32F_STENCIL8` + MSAA FBO + `blitFramebuffer`；WebGL 1 回退到 `gl_FragDepthEXT` 对数深度（`surface_programs.js:17-19`），**直接关闭移动端 GPU 的硬件 Early-Z 深度剔除优化**；
   - 渲染逻辑与 `ResourceLedger` 深度耦合在 `TerraWebGlRenderer`（2,521 LOC）内，不具备脱离 WebGL 对接手机原生（Metal/Vulkan/GLES）或无头测试的能力。
4. **浏览器 DOM 泄漏与 `apps/miniprogram` 脱节/触控缺陷**：
   - `terra_webgl_renderer.js:229-231` 直接调用 `canvas.addEventListener`；`adapters/browser/frame_scheduler.js:6-10` 读取 `canvas.ownerDocument.defaultView`；
   - `apps/miniprogram/app.json:2-7` 默认入口仍是 `pages/planar/index`（与 `apps/miniprogram/README.md:33` 矛盾）；`apps/miniprogram/pages/globe/index.js:340-386` 旁路 `TerraViewer.camera` 且完全缺失 `flyTo`、大气、路径巡航与图源切换；
   - `adapters/miniprogram/terra_miniprogram_interaction.js` 存在三处静态 Bug：第 24 行传墙上时钟 `Date.now()` 而非单调时间；第 16–33 行接入 `viewer.interaction` 时静默忽略传入的 `mode`/`requestFrame`；第 49–59 行 `onTouchStart` 在双指按下时无条件调用 `controller.begin()` 覆盖单指状态（而非像 `adapters/browser/interaction.js:25-27` 判断 `active` 后转 `update()`），`onTouchEnd` 将剩余手指传入 `end()` 导致抬起一指后手势中断。

### 2.3 架构缺陷二：初期未建稳固测试导致难以收敛的工程与结构原因

仓库虽积累了 `tests/js/`（229 个 `.js`）、`tests/wasm/`（65 个 `.js` / 76 个总文件）、`tests/web_sdk/`（38 个 `.js` / 44 个总文件）、`tests/miniprogram/`（9 个 `.js`）共 **341 个 JS 测试文件（总计 358 个测试文件）**，但在 78 个提交中反复出现“修一处、坏两处”的震荡，静态剖析出三层工程与结构病灶：

#### （A）测试体系结构失衡：已有底层 Wasm/WebGL 契约，但缺失小程序真链路与快速连续帧门禁

1. **底层已有高价值真实 Wasm/Worker 与像素测试，但小程序层与局部状态机测试脱节**：
   - 【静态代码核实】客观而言，`tests/wasm/terra_worker_contract.js:15-80` 已在 Node `worker_threads` 中加载真实 `terra_sdk.wasm`，对高程额度、记录输入、高度查询与网格保留做了直连/Worker 一致性核验，`tests/web_sdk/` 也具备真实 WebGL 深度与像素级校验——**这些核心正确性测试资产应当在重构中保留迁移**。
   - 真正造成局部震荡的是：`tests/miniprogram/globe_page_test.js:144-177` 完整 Mock 了 `page.runtime = { zoom(){}, tilt45(){}, ... }` 而未加载真实暂存产物；同时 `tests/js/` 中大量微契约紧耦合于 `ResourceLedger` 假桩与内部阶段状态，无法提前暴露全链路帧率与内存退化。
2. **缺失“秒级确定性状态回放 + 几十秒级真实 WebGL 连续交互帧预算门禁”的中间层**：
   - 端到端层依赖 `scripts/verify_web_sdk.sh`（超时门槛 **600s**）和 `benchmark_navigation.py`（单次耗时 **94–247 秒**，【仓库既有记录：`SDK_ZOOM_REPAIR_2026_09_11.md:158,205,221`】），反馈周期长，难以支撑高频架构迭代。

#### （B）现有集成/基准测试掩盖了卡顿、视觉错位与真实交互路径

1. **性能与视觉门禁被硬编码关闭**：`tests/benchmarks/navigation/scenarios.js:234-235` 直接写死：
   ```js
   report.acceptance = {
     functional: report.preparation.targetReady && report.settlement.targetReady &&
       !report.blankSamples && !report.missingSamples,
     visual: false,
     performance: false
   }
   ```
   而 `acceptance.js:40-61`（`SettledWindow`）仅检测运动停止后 30,000 ms 内终点状态计数是否收敛（`stableWindowMs: 250`）以及 100–250 ms 低频轮询采样中是否出现全白帧——即使飞行途中卡顿 25 秒、掉帧 500 ms 依然判定通过。
2. **极度失真的最小化测试数据与绕行输入**：
   - `tests/web_sdk/harness.js:136-183` 将 `Image.prototype.src` 替换为**单一一张静态 SVG dataURL**（`fetchTextures: false`）；`tests/benchmarks/navigation/browser.js:21` 对全地球所有层级瓦片使用**同一张 256px `tile.png`**，完全无法检测瓦片经纬度错位、层级跳变、Mips 模糊与网络并发；`tests/web_sdk/harness.js:69-92` 用 `fixtureForPath` 将 11 条请求路径映射到区区 **5 个静态 `.bin` 地形固件文件**（`globe_root_{0,3}_record.bin`、`globe_root_{0,3}_detail_record.bin`、`globe_patch_record.bin`）在所有深度循环复用。
   - `harness.js:1718-1719, 1823` 明文跳过浏览器真实 `wheel` 事件，改用 `viewer.camera.zoomBy(factor)` 绕行，**彻底漏测了 `TerraInteractionController.wheel()` 的 0 ms 防抖失效致命 Bug**；且视口固定 `640×360` DPR=1（`harness.js:1414, 1988`），远低于真实高分屏/手机 DPR 2–3 的片元与瓦片负载。

#### （C）运行时代码自身的可测性阻塞

1. **不可控的非确定性时钟散落全链路**：尽管 `FrameCoordinator` 接受 `options.now`，但 `TerraGlobeRuntime`（`terra_globe_runtime.js:601, 1203, 1416, 1485, 1524, 2317, 2500, 2554`）、`ImageryPreparation`（`adapters/wasm/imagery_preparation.js:125, 160, ..., 506` 共十余处）和 `TerrainWorkerHost`（`553, 557`）直接硬调用 `Date.now()`，且 `TerraGlobeRuntime`/`TextureStore` 直接硬调 `setTimeout()`，导致任何测试都无法通过注入虚拟时钟做确定性步进回放。
2. **`ResourceLedger.subscribe()` 微任务反馈环导致顺序敏感型失败**：`ResourceLedger.available()`（`sdk/js/resources/resource_ledger.js:44-56`）通过微任务广播通知 `TerraGlobeRuntime`、`TerraWebGlRenderer`、`EncodedTextureStore` 竞争同一池子额度。微小执行时序差异即可导致 `TERRA_STATUS_CAPACITY_PENDING`（状态 9）或饿死（【仓库既有记录：`SDK_GLOBE_CAPABILITIES.md:208-217`】记录了 `2.5–4.1 KiB` 缺口导致 3 次孤立运行失败 2 次的顺序敏感复现）。
3. **逻辑与副作用高度交织的 God Class**：`TerraGlobeRuntime`（2,969 LOC）与 `TerraWebGlRenderer`（2,521 LOC）将相机约束、调度决策、Worker RPC、微任务回执和 WebGL 命令混写，只能靠不断补写特化合约测试（229 个文件）围堵，无法收敛。

### 2.4 架构缺陷三：WebApp 与 SDK 快速缩放和远距离飞行卡顿的精确代码路径

通过逐行追踪 WebApp（`apps/site/demo/`）与 `TerraViewer` → `TerraGlobeRuntime` → `TerraWorkerClient/Host` → `TerraWebGlRenderer` 的完整执行链路，定位出导致**快速缩放**与**远距离 `flyTo`** 严重卡顿的 **9 条精确阻塞代码路径**：

```text
[1. 输入层]
  wheel 事件 (interaction.js:53-59)
    └─▶ TerraInteractionController.wheel() (terra_interaction_controller.js:261-271) [未设 this.active]
          └─▶ flush():325 → if (!this.active && !this.inertia) emit('camerasettle')
                └─▶ TerraViewer:289 → setInteractionActive(false) → 取消节流并【0ms 立即触发 full refresh() + refreshImagery()】

  flyTo() / 拖拽 (terra_camera_motion.js:300-397 → terra_viewer.js:267)
    └─▶ interactionActive=true → setView() → scheduleRefresh() (terra_globe_runtime.js:2290)
          └─▶ scheduleInteractionRefresh():1483 → 【强制节流 120–500 ms】且【无终点/粗层预取】

[2. 每帧相机预览层 (UI 主线程)]
  setView() / applyInteraction() → runtime.previewCamera() (terra_globe_runtime.js:1445-1470)
    ├─▶ constrainCamera():1037-1082 → 最多 3 次同步 ground.surfaceHit() 【遍历所有绘制块做 JS CPU 三角形射线求交！】
    │     (若拖拽平移 panGround():1009-1035 则再额外执行 2 次 ground.surfaceHit())
    ├─▶ abi.getCameraSnapshot() → renderer.setCameraFrame(snapshot) (terra_webgl_renderer.js:1677-1699)
    │     └─▶ 【每帧清空】textures.releaseDemand() + measurements.clear() + syncMeasurementLoans()
    └─▶ scheduleImageryContinuation():1459 → 【每 16ms 顶着过期地形模型发一轮 refreshImagery()】

[3. 地形生产与 Worker 串行阻塞链]
  runtime.refresh() (terra_globe_runtime.js:1645-1892)
    ├─▶ await advanceTerrain() + retain() + discardFrame() (1673-1716) [上一轮未上屏则本轮直接中断]
    ├─▶ execution.suspendImagery() + await imageryRefreshRequest (1735-1736) [强等影像挂起]
    └─▶ produceMeshCandidate() (mesh_candidate_production.js:22-213) 发起【5–6 轮串行 Worker RPC】：
          ① step (带 terrain-continue 循环)
          ② replacement (接缝证明)
          ③ select-groups (若部分命中)
          ④ materialize (Worker 内每 64 面让出 + prepareSurfaceSteps + .slice() 拷贝)
          ⑤ forecast (planImagery:144-175): 若 !residentCoverage，【地形发布被 while(!candidateReady) 阻塞】
             └─▶ 触发 exact triangle measurement + 测量镜像 + PartitionFitCache.fit()；若超限则折半重来！
          ⑥ commit-mesh (!producingCandidate 虽保护首轮候选免遭重置，但迫使旧视角候选算完才响应新视角；非候选影像规划遇 4×/0.25× 仍触发 clearPlanning('projection-changed'))

[4. 主线程显示对账与 GPU 绘制停顿]
  renderer.render() → surface_draw.js:12-402
    ├─▶ worldDisplay.read() + coverageImages.read() (world_display_plan.js)
    │     └─▶ 字符串 key 拼接 / JSON.stringify / 扫描 【交付基线 8.3s 交互累计占 431.4 ms，动态交互 Render P95 达 14.97–16.07 ms】
    ├─▶ Pump PartitionTask (terra_webgl_renderer.js:575-961, terra_globe_runtime.js:433-475)
    │     └─▶ Worker 模式跨线程裁剪+主线程新建上传 3 个 GPU Buffer；无 Worker 小程序模式或 retired 回退直接在 UI 主线程裁剪！
    ├─▶ gl.texImage2D + gl.generateMipmap (terra_webgl_renderer.js:2345-2362) [主线程同步生成 Mipmap]
    └─▶ WebGL1 下 asyncGpu=false → GlSubmission.commit() (gl_allocation.js:134) 【每批同步 gl.getError()】
          + TextureStore.staleRequestGraceMs = 250 (texture_store.js:172) 【过期请求占坑 250ms 不取消】
          + app.js:746 【每 250ms 无条件轮询 getState()+project() 并格式化 debug 字符串，即使面板隐藏】
```

以下对上述 9 条关键路径进行精确归因汇总：

| 序号 | 卡顿直接现象 | 精确代码路径与文件行号【静态代码核实】 | 机制性病根 |
|---|---|---|---|
| **P1** | **滚轮快速缩放每格卡顿、Worker 持续抖动** | `adapters/browser/interaction.js:53-59` → `sdk/js/interaction/terra_interaction_controller.js:261-271, 325` → `sdk/js/api/terra_viewer.js:289-291` → `adapters/wasm/terra_globe_runtime.js:1494-1513, 2303-2309` | `wheel()` 未设置 `this.active` 且无 `this.inertia`，`flush()` 第 325 行在同帧立即发出 `camerasettle`，触发 `setInteractionActive(false)` 取消 `interactionRefreshTimer` 并以 **0 ms** 延迟启动全量 `refresh()` 和 `refreshImagery()`，完全绕过应有的 160 ms 防抖（对比按钮 `zoomBy` 反而走了 `scheduleCameraRefresh` 160 ms 防抖）。 |
| **P2** | **长距离 `flyTo` 途中地形停滞、降落时突然糊/白后猛烈补载** | `sdk/js/camera/terra_camera_motion.js:300-397` → `terra_viewer.js:267` → `terra_globe_runtime.js:934-949, 1483-1484, 2290-2294` | 跨洲 `staged` 飞行攀升至 25,000+ km 时 `interactionActive=true`，`setView()` 被 `scheduleInteractionRefresh()` 节流到 `max(120, min(500, fullUpdate.lastMs * 4))` **120–500 ms** 才刷新一次地形；同时 `flyTo()` 全程对目标 `coordinate` 及其路径**零预取**，导致落地瞬间才从零拉取近地层级。 |
| **P3** | **拖拽/飞行动画每帧主线程 CPU 尖峰** | `terra_globe_runtime.js:1445-1470` (`previewCamera`) → `1037-1082` (`constrainCamera`) / `1009-1035` (`panGround`) → `sdk/js/terrain/terra_ground.js:68-124` (`surfaceHit`) | 每次预览帧执行最多 **3 次**（平移时再加 **2 次**）全绘制块 JS CPU 三角形射线求交；随后 `renderer.setCameraFrame()`（`terra_webgl_renderer.js:1677-1699`）每帧清空 `measurements`、重算 `invertMatrix4`、触发 13 阶段资源任务并启动 16 ms `scheduleImageryContinuation()` 轮询过期表面。 |
| **P4** | **地形切片更新延迟高，快速变焦时新视角长期排在旧候选之后** | `terra_globe_runtime.js:1673-1736` → `adapters/wasm/mesh_candidate_production.js:22-213` → `adapters/wasm/terra_worker_host.js:102-223` → `adapters/wasm/imagery_preparation.js:286-324` | 一次地形更新需串联 `step → replacement → select-groups → materialize → forecast → commit-mesh` **5–6 轮 RPC**，且 `!residentCoverage` 时被影像精确三角形测量与 `PartitionFitCache.fit()` 阻塞；虽然 `!producingCandidate`（`imagery_preparation.js:316`）保护了私有候选的首个可用切面不被中途清空，但也迫使系统先把已过时旧视角的候选算完提交后才跟进新相机，而非候选影像规划遇到 `Ratio >= 4 \|\| <= 0.25` 仍触发 `clearPlanning('projection-changed')`。 |
| **P5** | **连续交互期显示对账耗费大量主线程帧预算** | `adapters/webgl/surface_draw.js:53, 61` → `adapters/webgl/world_display_plan.js`；`terra_globe_runtime.js:1549, 2078` | `WorldDisplayPlan`、覆盖检查与缓存查询存在高频字符串键拼接、`Set/Map` 查找与对象分配；【仓库既有记录：`SDK_GLOBE_CAPABILITIES.md:5212-5213, 5227-5229`】已交付基线在 248 步（约 8.3 秒）交互区间内 `Render P95` 达 **14.967–16.067 ms**（逼近 16.6 ms 帧上限），其中 `world-display-plan` 累计自采样 **431.389 ms**、`monotonicNow` **203.330 ms**、`ResourceCache.get` **178.097 ms**。 |
| **P6** | **精细影像跨越粗地形块时触发几何裁剪与额外 GPU 缓冲分配** | `terra_webgl_renderer.js:575-961` (`pumpPartitionRequests`)；`terra_globe_runtime.js:433-475` (`partitionTask`) | 当影像单元比当前地形块更细时，系统逐三角形执行几何裁剪生成全新 `positions`/`uv`/`indices` 并为每分区分配上传 3 个新 WebGL Buffer，破坏了 CBDAM 共享单一 IBO + 8 UV 的优势；Web 端虽派发至 Worker 执行裁剪（`retired` 时仍回退 `local()`），但在无 Worker 的小程序模式下会**直接落回 UI 主线程执行**。 |
| **P7** | **瓦片就绪瞬间主线程掉帧与 WebGL1 管线阻塞** | `terra_webgl_renderer.js:2345-2362`；`adapters/webgl/gl_allocation.js:134` | `gl.texImage2D` 与耗时的 `gl.generateMipmap` 同步运行在主线程上；WebGL1 下 `GlSubmission.commit()` 同步执行 `gl.getError()` 强制管线同步，且缺乏 VAO 状态缓存导致逐绘制块重复设置 15+ 个 Uniform。 |
| **P8** | **弱网或高速跨越时并发槽位滞留，且缺少逻辑取消与物理在途分离** | `adapters/webgl/texture_store.js:172`；`adapters/miniprogram/terra_cloudbase_transport.js:50-57` | `staleRequestGraceMs = 250` 将已离开视域的纹理请求额外保留 250 ms 占用并发槽位；同时小程序 `wx.cloud.callContainer` 底层不支持物理中断（仅能置 `cancelled = true` 逻辑丢弃），要求新调度器必须严格区分“排队请求 0 ms 剔除”与“不可中断物理在途请求直至 Promise 结束才归还并发槽位”。 |
| **P9** | **WebApp 测试壳本身制造的隐藏开销与缓存雪崩** | `apps/site/demo/app.js:459, 480-621, 746`；`viewer_status.js:45-76` | `setInterval(diagnostics, 250)` 即使在 `#debug-panel` 隐藏时仍每 250 ms 调用 `getState()`（遍历 240 样本分位数与全部账本Owner）并执行 `project()`；切换底图时 `terra_webgl_renderer.js:411-449` 清空全部 `presentedTextures` 与所有几何体的分区缓存。 |

---

## 3. 整体技术路线选择与顶层方案设计（R3）

### 3.1 技术路线决策：「CBDAM 核心与验证资产保留复用 + 最小原型验证前置 + 客户端调度/ABI/渲染层结构性替换」

#### 为什么不能仅靠局部微调，而必须做有验证门槛的结构性重构？

1. **局部微调受限于跨层协调开销**：【仓库既有记录】`integration/web-sdk-main` 在已交付基线上测得 248 步交互 `Input-to-submit P95 = 42.567–45.233 ms`、`Render P95 = 14.967–16.067 ms`，且 2026-11-22 尝试在现有架构内做快照复用反而使 Worker `Input-to-submit P95` 退化至 `46.700 ms`、管理峰值升至 `630 MB` 并被拒绝回退（`SDK_GLOBE_CAPABILITIES.md:5210-5220`）。
2. **包体与内存目标倒逼链路精简**：现有客户端将 C++ 侧多边形裁剪影像测量（`imagery.cpp` 1,290 LOC + `surface_*`）、跨边界 `ResourceLedger` 信用对账、5–6 轮串行 Worker RPC 与几何裁剪分区绑在一起，使 `core_size` 达 `1.18 MiB`、桌面默认缓存配额达 `768 MiB`。若要真正落地微信小程序（2 MiB 主包限制、iOS WKWebView 内存红线）与手机端轻量集成，必须砍掉重复规划与跨边界胶水。
3. **坚持“先原型实证、后直接替换、不留双套包袱”的工程纪律**：
   - 在删除旧 `PartitionTask` 或 `TerraGlobeRuntime` 之前，**先以最小原型在真实 WebGL1 / WebGL2 上验证新着色器覆盖精度、无接缝表现、双槽切面交接与帧耗**；
   - 原型达标后，严格遵循仓库 `AGENTS.md:114-117` 开发期 API 策略（*“do not maintain old API compatibility. Replace changed contracts directly”*），一次性升级内部契约，不长期并存两套生产运行时。

具体资产取舍与迁移策略如下：

| 现有模块/资产 | 决策 | 取舍依据与具体动作 |
|---|---|---|
| **C++14 核心编解码与网格几何** (`sdk/src/codec/*.cpp`, `core/coordinate_transform.cpp`, `core/wmts.cpp`, `frame/mesh.cpp`, `frame/surface_mesh.cpp`, `frame/camera.cpp`, `frame/lod.cpp` 核心堆与 DAG) | **保留与轻量增强 (Reuse & Enhance)** | 经桌面基线验证逐比特确定性、包体极小（`codec` + `core` + `camera.cpp` 共 **2,527 LOC**；加 `lod.cpp` 2,064 LOC、`surface_mesh.cpp` 535 LOC、`mesh.cpp` 82 LOC 共 5,208 LOC）。完整保留 4-8 DAG 原子闭合细化/粗化、边界顶点不变性原生无缝缩放与零残差程序化细化（`zero_detail`）；**将 `lod.cpp:1492-1575` 全图遍历 `make_cut` 升级为 `O(changes)` 增量活跃切面维护**，补充 `int8x4` 梯度法线、带坡度上界的高程摘要与受预算约束的平坦区分裂下限。 |
| **大气模型与 WebGL 着色器核心** (`sdk/src/core/atmosphere.cpp`, `adapters/webgl/surface_programs.js`, `surface_effects.js`) | **择优复用并升级 (Reuse & Upgrade)** | 复用 Patch 原点相对坐标（`u_origin`）与 8 套柱面 UV；大气散射迁入 GLSL 轻量 Shader（不将 `atmosphere.cpp` CPU LUT 链入轻量 Wasm）；经最小原型验证通过后，以 **精确 `u_uv_rect`（`z_bound <= z_anchor`）+ WebGL1 原生兼容的单 Pass `2×2` 四采样器象限着色器（`Δz = 1`，零 `discard`）** 替代 CPU `PartitionTask`。 |
| **纯 JS 工具与相机轨迹数学** (`sdk/js/math/*`, `camera/depth_encoding.js`, `terra_camera_motion.js`, `terra_imagery_profiles.js`, `terra_imagery_adapter.js`) | **复用数学逻辑，修正行为 (Reuse Math)** | `flyTo`、`ImageryAdapter.bind` 空间子矩形换算、矩阵/视锥/WMTS 数学与 `terrain_record.js`（`patch_not_found` 校验）纯净可靠，直接复用；修复 `TerraInteractionController.wheel()` 活动窗口与 `flyTo` 起飞预取。 |
| **现有高价值真实测试资产** (`tests/wasm/terra_worker_contract.js` 核心一致性、`tests/web_sdk/` 深度/UV/像素校验、C++ 单元测试) | **保留并迁移适配 (Migrate & Keep)** | 保留真实 Wasm 直连/Worker 逐字节一致性、坐标/UV 精度与像素级黄金校验，将其接口适配至新批处理 ABI，仅废弃紧耦合于旧 `ResourceLedger` 内部微状态的桩测试。 |
| **地形 HTTP 服务端、构建器与桌面参考客户端** (`services/terrain/`, `terra-sdk` viewer/builders) | **原样保留 (Keep)** | 无状态只读 REST（含 `patch_not_found` 语义、ETag/304、FNV-1a）与桌面 C++ 参考基线完全无需重写。 |
| **137 函数细粒度 C ABI 与 C++ 侧影像多边形裁剪状态机** (`terra.h`, `terra.cpp` 胶水部分, `imagery.cpp`, `surface_model/projection/measurement/replacement`) | **原型通过后结构性替换 (Verify & Replace)** | 在完成 Wasm 段大小拆解与 Phase 1 原型验证后，移除 C++ 侧重复的影像多边形裁剪/SHA-256 回执/31 个 `sizeof` 接口，收敛为紧凑批处理线性内存 ABI。 |
| **`ResourceLedger`、`TerraGlobeRuntime`、`WorldDisplayPlan` 与渲染准备链** (`terra_globe_runtime.js`, `imagery_preparation.js`, `mesh_candidate_production.js`, `world_display_plan.js`, `terra_webgl_renderer.js`) | **原型通过后结构性替换 (Verify & Replace)** | 替换为单一所有权 `FramePipeline`（含 `displayedCut/stagingCut` 双槽原子交接与 4 态驻留 Pin）+ 4 接口平台 HAL。 |
| **`apps/miniprogram/` 与 `apps/site/demo/` 及暂存脚本** | **重构测试外壳与一键暂存 (Rebuild Shell)** | 合并 JS 与 Wasm 为单一原子暂存脚本（根除 ABI 错位隐患），修复入口页与多指触控 Bug，100% 经 `TerraViewer` 公共 API 接入。 |

### 3.2 顶层架构设计

#### 3.2.1 五层轻量跨端架构

新架构（代号 `TerraLite` / `TerraViewer v2`）由下至上严格划分五层，依赖单向向下，**核心调度逻辑 100% 脱离 DOM 与具体平台 API**：

```text
+-------------------------------------------------------------------------+
| Layer 5: 统一门面与交互层 (TerraViewer Facade & Interaction)             |
|   - 统一相机 API (setView / flyTo / orbit / zoomBy)、环境参数、图源切换   |
|   - 修复 wheel 滑窗防抖 (120–160ms) + 触控多指状态机 + 稀疏高度查询       |
+-------------------------------------------------------------------------+
                                    │ (唯一权威状态机，单帧更新)
                                    ▼
+-------------------------------------------------------------------------+
| Layer 4: 单一所有权帧管线与生命周期调度器 (FramePipeline & Lifecycle)    |
|   - 双槽原子交接 (displayedCut ← stagingCut) + 4 态驻留 Pin + 有界 LRU   |
|   - 地形发布与影像加载异步解耦 + 单 Pass 零 discard 着色器覆盖           |
|   - logicalDemand(0ms剔除) / physicalInFlight(结算归还) 双计数 + 终点预取|
+-------------------------------------------------------------------------+
         │                       │                         │
         ▼                       ▼                         ▼
+------------------+  +---------------------+  +--------------------------+
| Layer 2:         |  | Layer 3:            |  | Layer 3:                 |
| 精简线性内存 ABI |  | Task & Transport    |  | ImageDecode & Render HAL |
| (~20 Batch APIs) |  | HAL                 |  |                          |
| - 批量帧/记录指令|  | - Web: Worker+fetch |  | - Web: ImageBitmap+GL2/1 |
| - 同步区间线性视 |  | - 小程序:受限Worker |  | - 小程序: Canvas/Offscreen|
|   图零拷贝读取   |  |   或原子步进+双通道 |  |   + WebGL1 (2x2零discard)|
+------------------+  +---------------------+  +--------------------------+
         │
         ▼
+-------------------------------------------------------------------------+
| Layer 1: C++14 CBDAM 核心引擎 (Wasm <= 150–180 KiB / 原生静态库)         |
|   - 4-8 菱形原生无缝缩放 + O(changes) 增量切面 + 零残差细分 + 梯度法线   |
|   - 视锥 OBB 剔除 + 共享 uint16 IBO + 8 套柱面 UV + 坐标/WMTS 投影      |
+-------------------------------------------------------------------------+
```

#### 3.2.2 精简批处理 C ABI、增量切面与零拷贝线性内存契约（Layer 1–2）

收敛跨边界交互频次的核心是**批量化状态推进与移除 C++ 侧重复协调子系统**（导出数从 137 收敛至约 **20 个** 是消除高频细粒度 RPC 的结果，而非单纯用函数合并掩盖内部复杂度；Wasm 体积目标控制在 **≤ 150–180 KiB**）：
1. **版本、生命周期与错误处理（5 个）**：`terra_abi_version()`、`terra_create(config)`、`terra_destroy(ctx)`、`terra_reset(ctx)`、`terra_get_last_error(ctx, buf, cap)`。
2. **清单、视口与相机（4 个）**：`terra_load_terrain_manifest(ctx, manifest_ptr)`、`terra_set_viewport(ctx, vp_ptr)`、`terra_set_camera(ctx, cam_ptr)`、`terra_get_camera_snapshot(ctx, out_snapshot_ptr)`。
3. **有界原子步进、记录批输入与精确高度查询（4 个）**：
   - `terra_step(ctx, max_decodes, max_priority_updates, sse_threshold, split_floor_arg, out_summary_ptr)`：单次调用完成视锥评估、CBDAM 原子细化/粗化、父记录依赖优先级继承及平坦区零残差分裂下限检查；
   - `terra_get_pending_requests(ctx, out_ptr, max_count)`：一次性读取按屏幕优先级排序（含阻塞下游细化的父记录继承优先级）的 `(kind, level, i, j, k)` 请求数组；
   - `terra_submit_records(ctx, records_batch_ptr, count)`：批量提交记录结果，**严格区分三种语义状态位**（对齐 `sdk/js/terrain/terrain_record.js:16-22` 与 `terra_globe_runtime.js:2443-2445`）：
     1) `TERRA_RECORD_OK (0)`：经头部校验合法的二进制 CBDAM 记录；
     2) `TERRA_RECORD_CONFIRMED_NO_DATA (1)`：**仅限 `DETAIL` 请求且地形服务明确返回 JSON `error.code === "patch_not_found"` 时允许置位**，触发该节点及继承子节点的零残差程序化细分；
     3) `TERRA_RECORD_FAILED (2)`：普通 HTTP 404（路由/数据集配置错误）、5xx、超时或校验失败，一律标记为暂时不可用并保留重试与完整粗层父叶，**绝不误判为平坦无数据地形**；
   - `terra_query_height(ctx, lon, lat, out_sample_ptr)`：基于当前已解码内存 DAG 直接返回精确插值高程、`data_level` 与样本间距（供离散拾取、落点精修及单线程模式同步调用）。
4. **增量零拷贝绘制切面、几何与内存管理（7 个）**：
   - `terra_get_draw_list(ctx, out_draws_ptr)`：返回当前完整闭合切面（Cut）的紧凑数组（含 `cut_epoch`、`patch_id`、`origin[3]`、`uv_pattern_id (0..7)`、`anchor_tile (level, row, col)`、`data_level`、`mesh_handle`、`flags`），并附带近地 Patch 的保守高程摘要；
   - `terra_borrow_mesh_buffers(ctx, mesh_handle, out_desc_ptr)`：直接返回 Wasm 线性内存中的 `positions_xyz`（及可选 `int8x4` 压缩法线）指针与字节长度，无需 C++→JS 二次模型重建与 `Measurement` 跨端镜像；
   - `terra_get_shared_index_buffer(...)` & `terra_get_shared_uv_buffer(pattern_id, ...)`：初始化时获取 1 次并常驻 GPU；
   - `terra_set_cache_budget(ctx, max_bytes, max_nodes)`、`terra_alloc(size)` 与 `terra_free(ptr)`。
5. **消除非抢占步进超时（修复 `lod.cpp:1752` 全图扫描瓶颈）**：
   - 【静态代码核实】Wasm 单次函数调用不可被 JS 抢占，传入 `budget_ms` 仅是协作式检查；现有 `sdk/src/frame/lod.cpp:1492-1575`（`make_cut`）每次发布切面均全量遍历 `levels` 所有节点重建 `patches` 与 `record_requests`，在节点数大时其自身即超出 `2.5 ms`（见 `lod.cpp:1752-1756` 注释）。
   - **架构修正**：在 `lod.cpp` 内维护**增量活跃叶表（Incremental Active Cut Vector + Free-List 槽位）与增量前沿请求堆**，使每次分裂/合并仅产生 `O(changes)` 的局部差量更新，并将不可抢占原子工作单元硬限制为单步 `max_decodes = 1..2`（单块 `64×64` 整数小波解码约 `0.15–0.3 ms`）、`max_priority_updates = 128..256`，从算法复杂度上保证小程序单线程时间片绝不超帧。
6. **Wasm 体积拆解与分模块编译策略（目标 `≤ 150–180 KiB`）**：
   - 先用 `wasm-objdump` / `twiggy` 输出当前 `511,892 B` 的符号体积分布基线；体积缩减的真正来源是**剥离 C++ 侧多边形裁剪影像引擎 `imagery.cpp`（1,290 LOC）、`surface_model/projection/measurement/replacement`、SHA-256 回执、`atmosphere.cpp` CPU LUT 及 `lod.cpp` 冗余红黑树实例化**；
   - 对 883 LOC 的 `codec/*.cpp` 热循环保持 **`-O2`/`-O3`** 确保小波解码吞吐，对其余控制与胶水代码启用 **`-Oz -flto`** + `wasm-opt -Oz`，以实测解码耗时与字节数双达标为准。
7. **线性内存视图生命周期契约（`ALLOW_MEMORY_GROWTH=1`）**：在 `-sALLOW_MEMORY_GROWTH=1`（`adapters/wasm/CMakeLists.txt:69`）下，任何可能分配内存的 Wasm 调用均可能触发 `memory.grow` 使既有 TypedArray 视图 detached（`terra.h:704`）。强制规定：`terra_borrow_mesh_buffers` 与 `terra_get_draw_list` 返回的视图**仅在当次无 Wasm 分配的同步上传区间内有效**，宿主必须立即同步 `gl.bufferData` 或 `.slice()` 进 `Transferable` 缓冲，严禁跨帧持有裸视图。

#### 3.2.3 4 接口平台 HAL 设计（Layer 3）

所有平台差异收敛到 4 个轻量接口（宿主注册即用，完全不依赖 DOM）：

| HAL 接口 | 最小职责方法 | Web 浏览器实现 | 微信小程序实现 | 手机 H5 / 原生外壳实现 |
|---|---|---|---|---|
| **`TaskRunner`** | `nowMs()`（单调时钟）、`scheduleFrame(cb)`、`runBackground(task, budgetMs)` / 可选 `WorkerChannel` | `performance.now()` + `rAF` + Web Worker（`Transferable` 零拷贝） | `performance.now()`（兜底单调递增值）+ `canvas.requestAnimationFrame` + 受限 `wx.createWorker` 或**时间片分帧队列（每帧最多 2.5 ms 后台计算）** | 浏览器用 Web Worker；原生外壳直接映射 JSI/NDK 原生线程池 |
| **`TransportHAL`** | `fetch(url, {priority, maxBytes, timeoutMs}) → {promise, abort, supportsPhysicalAbort}` | `fetch` + `AbortController`（`supportsPhysicalAbort = true`） | 图源/REST 走 `wx.request` + `RequestTask.abort()`（真中断）；CloudBase `wx.cloud.callContainer` 标记 `supportsPhysicalAbort = false`（逻辑丢弃，物理槽位保持至 Promise `finally` 结算） | `fetch` + `AbortController` 或原生 `NSURLSession` / `OkHttp` `Call.cancel()` |
| **`ImageDecodeHAL`** | `decode(arrayBuffer, maxDim)` → `GpuUploadableImage`、`dispose(img)` | Worker 内 `createImageBitmap(blob)`（可选降采样），零主线程阻塞 | 优先 `wx.createOffscreenCanvas` / `canvas.createImage()` 复用池（取消 512 KiB 人工死限，改为按平台分档纹理预算控制） | `createImageBitmap` 或原生硬解码直传纹理句柄 |
| **`RenderHAL`** | `createBuffer / uploadBuffer`、`createTexture / uploadTexture`（支持预分配与可选禁用运行时 `generateMipmap`）、`drawBatch(pipeline, draws)`、`setViewport / resize` | WebGL 2（VAO、非阻塞传参、无需 `DisplayTarget` 强制 MSAA FBO）或 WebGL 1 | **WebGL 1 洁净路径**（剔除同步 `gl.getError()` 热路径；默认标准深度缓冲 + 高空自适应近裁剪面优化，仅极近地按需启用对数深度） | WebGL 1/2；原生外壳可直连 GLES 3 / Metal / Vulkan |

#### 3.2.4 核心调度与丝滑交互机制（Layer 4–5）

针对静态诊断中暴露的 9 条卡顿根因，逐一从架构上根除：

1. **替代 CPU `PartitionTask`：精确子矩形 `u_uv_rect`（`z_bound <= z_anchor`）+ WebGL1 原生兼容的单 Pass `2×2` 四采样器象限回退（`Δz = 1`）+ 受预算约束的零残差细分（`Δz >= 2`）**
   - **`4×2` 柱面锚点与精确子矩形公式**：【静态代码核实】依据 `sdk/src/imagery/model.cpp:28-70`（`terrain_anchor`）、`sdk/js/imagery/terra_imagery_adapter.js:51-61`（`ImageryAdapter.bind`）与 `sdk/src/frame/surface_mesh.cpp:91-122`（`texture_patterns[8][6]`），每个地形 Fragment 的静态共享 UV `a_uv ∈ [0,1]^2` 定义在内部纹理锚点 `N_anchor`（深度 `depth = floor(patch.level / 2)`，对应外部图源锚点层级 `z_anchor = depth + levelOffset`，标准 `EPSG:4326` Global Geodetic 下 `levelOffset = 1`）之上。
   - **三态无裁剪渲染规则（零 `discard`、单 Draw Call、全兼容 WebGL 1.0）**：设当前地形块按屏幕空间误差求得的目标瓦片层为 `z_target`（已钳制于图源 `[min_level, max_level]`）：
     - **状态 A：`z_target <= z_anchor`（常规情况，含远景、大倾角及图源达最大层级 `max_level < z_anchor`）**：从 `min(z_target, z_anchor)` 沿四叉树向根上溯，找到最近已驻留瓦片 `T_bound`（层级 `z_bound <= z_target <= z_anchor`，兜底为常驻 0 级根瓦片）。令层级差 $\Delta = z_{\text{anchor}} - z_{\text{bound}} \ge 0$，**无论 `T_bound` 是目标瓦片本身还是更粗祖先瓦片，均必须按空间嵌套关系计算子矩形**（**修正原稿漏洞：仅当 $z_{\text{bound}} == z_{\text{anchor}}$ 即 $\Delta = 0$ 时才为单位映射 `(1, 1, 0, 0)`；当 $z_{\text{bound}} == z_{\text{target}} < z_{\text{anchor}}$ 时仍为子矩形缩放偏移**）：
       $$\text{scale} = 2^{-\Delta}, \quad \text{offset} = \left(\frac{\text{col}_{\text{anchor}} \bmod 2^{\Delta}}{2^{\Delta}},\; \frac{\text{row}_{\text{anchor}} \bmod 2^{\Delta}}{2^{\Delta}}\right)$$
       单采样器、**1 次 Draw Call、零 `discard`**。
     - **状态 B：`z_target == z_anchor + 1`（或深层需求受限于地形预算/父记录未到时的封顶态）**：不再使用依赖 WebGL2 `centroid`/`textureGrad` 且导致多 Pass 顶点放大与破坏移动端 TBDR Early-Z 的 `u_clip_cell` `discard` 方案，改为 **WebGL 1.0 原生兼容的单 Pass `2×2` 四采样器象限查找着色器**（OpenGL ES 2.0 / WebGL 1.0 规范强制保证 `MAX_TEXTURE_IMAGE_UNITS >= 8`）：一次绑定覆盖当前锚点四象限的 4 个纹理单元 `u_tex00, u_tex10, u_tex01, u_tex11` 及其各自的子矩形参数 `u_rectIJ`（若某象限子瓦片尚未就绪，该槽位直接绑定已驻留父/祖先纹理并传入对应象限 `u_rectIJ`，实现逐象限独立渐进清晰化）；片元内根据 `v_cell < 0.5` 分支采样对应 `u_texIJ`。依然保持 **1 次 Draw Call、零 `discard`、移动端硬件 Early-Z 100% 生效、单块等效 `512×512` 纹素分辨率**。
     - **状态 C：`z_target >= z_anchor + 2`（近地平坦海面/平原或 DEM 已达最大高程层）**：若该地形叶节点父数据已就绪（含 `patch_not_found` 确认无数据或已达 DEM 最大层）且当前地形节点/VBO 池尚有余量，由 `terra_step` 触发原生 **零残差程序化细分**，使 `z_anchor` 提升至 `z_target - 1` 从而回到状态 A/B；**若因弱网父记录在途或处于 `mini` 档位内存封顶而无法继续分裂，则自动将有效采样层平滑钳制在状态 B（`z_effective = z_anchor + 1`），待父数据到达或预算释放后再继续推进**，绝不触发无界拆分或死锁。
   - **WebGL 1.0 / 2.0 滤波与半纹素边界消缝（剔除 WebGL2 专属参数误用）**：
     - 对所有子矩形映射与 `2×2` 象限采样统一施加**半纹素内缩钳制**：`clamp(uv, rectMin + 0.5 / tileSize, rectMax - 0.5 / tileSize)`，消除双线性滤波跨子矩形渗色及无 `centroid` 时的 MSAA 边缘外推越界；
     - **严格区分 WebGL 1 与 WebGL 2 纹理参数**（修正原稿将 WebGL2 `TEXTURE_MAX_LEVEL` 用于 WebGL1 的错误）：WebGL 1 路径对影像瓦片统一采用 `TEXTURE_MIN_FILTER = GL_LINEAR`、`TEXTURE_MAG_FILTER = GL_LINEAR`、`CLAMP_TO_EDGE` 且**不调用 `gl.generateMipmap`**（既消除象限分支处的隐式导数 Mip 接缝，又省去 ~33% 纹理显存与主线程同步生成 Mipmap 卡顿）；WebGL 2 路径可选启用 Mipmap 并在象限着色器中显式使用连续导数 `textureGrad(u_texIJ, uvIJ, dFdx(v_cell)*s, dFdy(v_cell)*s)`。

2. **单一所有权下的完整异步生命周期：双槽原子切面交接、4 态驻留 Pin 与在途并发双账本**
   删除分布式 `ResourceLedger` 微任务广播与多轮串行 RPC，**绝不等于退化为裸 LRU**；`FramePipeline` 内部以确定性单状态机完整闭环四大生命周期契约：
   - **双槽原子切面交接（`displayedCut` ← `stagingCut`）**：`terra_step` 产出的新闭合切面进入 `stagingCut`，按每帧上传时间预算（如 `2–4 ms`）分批将新增几何上传至 VBO 池；**在 `stagingCut` 所需的全部可见 VBO 100% 上传就绪之前，渲染器始终完整绘制上一版闭合的 `displayedCut`**，就绪当帧首部原子指针切换并释放旧切面独享块，彻底杜绝半切面裂缝与闪烁。
   - **4 态显式驻留保护与生产前准入（Pinning & Admission）**：所有 VBO 与纹理条目维护 `PINNED_DISPLAY`（当前上屏切面及 8 张 0 级兜底根图，严禁淘汰）、`PINNED_STAGING`（正在装配的新切面，严禁淘汰）、`PINNED_CROSSFADE`（150 ms 混合过渡旧图，仅在内存触顶时立即结束过渡转为可淘汰）与 `EVICTABLE`（按 `lastUsedFrame` 纯 LRU 淘汰）。每次分裂或发起新纹理加载前先校验 `pinnedBytes + incomingBytes <= poolHardLimit`，不足时先回收 `EVICTABLE`，仍不足则由 `terra_step` 标记 `admission_limited` 停止继续分裂，避免状态 9 震荡。
   - **纪元围栏与上下文丢失恢复（`contextEpoch` & `cutEpoch`）**：所有 Worker 返回、异步图像解码结果均携带 `(contextEpoch, cutEpoch)`，过期世代在入口处 `O(1)` 丢弃并调用 `ImageDecodeHAL.dispose()`；监听 `webglcontextlost` 递增 `contextEpoch` 清空失效 GL 句柄表（不调无效 `gl.delete*`），`webglcontextrestored` 时直接从 Wasm 内存与根图缓存重建 1 个共享 IBO + 8 个共享 UV + 当前切面 VBO。
   - **地形发布与影像加载异步解耦 + `logicalDemand` / `physicalInFlight` 双计数取消**：地形 `stagingCut` 只要几何 VBO 就绪即可原子切换上屏（无需等待 `forecast` 的 `residentCoverage`，由状态 A/B 祖先纹理零白块托底）。取消过期请求时，**未发出的排队项（`queued`）0 ms 立即移除**；对已发出的请求调用 `abort()`，但**物理并发槽位与暂存字节额度（`physicalInFlight`）必须等到 `TransportHAL` / `ImageDecodeHAL` 的底层 Promise `finally` 真正结算后才归还**——既让支持真中断的 `fetch`/`wx.request` 极速释放槽位，又严防不支持物理中断的 `wx.cloud.callContainer`（`terra_cloudbase_transport.js:50-57`）在高频滑动下脱离计数打爆容器并发与内存。

3. **修复 `wheel` 状态机、带坡度安全上界的高程摘要与 `panGround` 退化兜底**
   - **滚轮滑窗防抖**：为 `TerraInteractionController.wheel()` 引入 `120–150 ms` 活动窗口计时器，连续滚动期间保持交互活跃态走轻量预览，停止滚动后再触发单次收敛刷新。
   - **近地高程摘要与保守安全包络（修正粗层 `fragment_maximum` 非真上界问题）**：【静态代码核实】`terra.cpp:842-862` 的 `fragment_maximum` 仅统计当前已解码粗层低通样本最大值，而 CBDAM 小波低通为平滑均值（`diamond_operator.hpp:570-579`），未加载的高频残差可能包含更高窄山峰。因此在主线程 `< 32 KiB` 近地高程摘要（含每块 `fragment_min/max`、`data_level`、`sample_spacing` 及 `< 50 km` 近地 `9×9` 降采样格网）之上，建立三道确定性安全防线：
     1) **未收敛细节层的坡度误差上界补偿**：当近地块的实际高程层尚未收敛（`data_level < target_ground_level`）时，防穿地高度不直接取裸 `fragment_maximum`，而是采用保守上界 $H_{\text{safe}} = \min\big(H_{\text{dataset\_max}},\; \text{fragment\_maximum} + K_{\text{slope}} \cdot \text{spacing}(\text{data\_level})\big)$（如 $K_{\text{slope}} = 0.6$ 对应典型陡坡包络，数据集全局峰值默认 `8850 m`），随更细高程解码到位平滑收敛至真实地形表面；
     2) **冷启动/数据未知与高速下降阻尼**：若摘要尚未到达或已过期，强制以参考球面 + 安全高度保底，并在 `flyTo` 降落段根据目标区预取高程到位度限制向下的垂直逼近速率；静止落定后调用一次精确 `terra_query_height` 微调驻留高度；
     3) **`panGround` 5 步割线求交与掠射兜底**：`< 20 km` 拖拽在近地摘要上做最多 5 步有界区间求交（`< 0.1 ms`）；当视线接近地平线掠射或跨窄脊导致迭代未括号收敛时，**确定性回退至穿过起始抓取锚点半径 `anchorRadius` 的同心球面求交**，保证拖拽手感连续不跳飞、不返回 `null`。

4. **速度自适应 SSE（明确作为可配置画质策略）与 `flyTo` 起飞预取**
   - **动态 SSE 松弛与评估透明性**：支持在高速滚轮或跨洲巡航时将运动态目标 SSE 放宽至 `3.0–6.0 px`、减速停止后恢复静止目标 SSE。**明确工程边界**：运动态放宽 SSE 属于“画质换吞吐/流量”的运行策略，性能门禁验收时必须**分别在“固定同画质 SSE”与“开启自适应策略”两套条件下独立对比基线**，严禁用降低画质掩盖架构本身的 CPU 开销。
   - **`flyTo` 起点-终点双端预取**：`flyTo(dest)` 第 0 帧即计算落点视锥的粗-中层级（Level 0 → `TargetLevel - 2`）关键地形菱形与影像瓦片（6–12 个）注入后台预取队列，使降落前目标区高程包络与中层底图提前驻留。

5. **经物理工作集校验的平台分档内存预算（补齐帧缓冲与在途解码全口径账目）**
   【静态代码核实】桌面基线在北京大倾角视口下需约 **384 张** `256×256` 影像瓦片（无 Mipmap 纯 RGBA8 即占 `384 × 256 KiB = 96 MiB`，见 `sdk/js/core/terra_globe_common.js:499`），因此**绝不可能在不调整视口 DPR 与目标瓦片工作集的前提下把桌面 384 瓦片塞进小程序 `36 MiB` 纹理池**。本方案按平台明确绑定**「视口/DPR/SSE 工作集策略 + SDK 受管池硬上限 + 容器全口径预估」**：

| 预设档位 | 平台与视口/画质策略（决定物理工作集大小） | Wasm 线性内存硬上限（含 CBDAM 缓存 + 固定 Arena） | GPU 几何 VBO 池 | GPU 影像纹理池（RGBA8 无 Mip 计；启用 ASTC/ETC2 可扩容 4×） | 在途网络与图像解码暂存上限（`physicalInFlight`） | SDK 受管总上限 | 额外未受管宿主开销预估（Canvas FBO + JS 对象） |
|---|---|---|---|---|---|---|---|
| **`mini`** | 微信小程序 / 低端手机：`DPR ≤ 1.75`、静止 `SSE = 1.8 px`、远地平线倾角衰减、目标活跃瓦片 **`≤ 96 张`**（`24 MiB`）+ 根图/过渡余量 `48 张`（`12 MiB`） | **`40 MiB`**（CBDAM `≤ 20 MiB` + 固定 Arena `12 MiB` + 运行栈 `8 MiB`） | **`≤ 12 MiB`**（~180 块 `64×64` 网格） | **`≤ 36 MiB`**（硬上限 **144 张** 256×256 RGBA8） | **`≤ 8 MiB`**（最多 4 并发解码/传输） | **`≤ 96 MiB`** | `~14–18 MiB`（无离屏 MSAA FBO；容器总增量 `≤ 114 MiB`，远离 iOS Jetsam 线） |
| **`mobile`** | 手机 H5 / 原生外壳：`DPR ≤ 2.0`、静止 `SSE = 1.5 px`、目标活跃瓦片 **`≤ 256 张`** + 余量 `128 张` | **`64 MiB`**（CBDAM `≤ 36 MiB` + Arena/栈 `28 MiB`） | **`≤ 24 MiB`** | **`≤ 96 MiB`**（硬上限 **384 张** RGBA8） | **`≤ 12 MiB`** | **`≤ 196 MiB`** | `~20–28 MiB` |
| **`desktop`** | 桌面浏览器 WebGL2：`DPR ≤ 2.0`、静止 `SSE = 1.25 px`、完整承载 384+ 大倾角目标瓦片与 Mipmap | **`128 MiB`**（CBDAM `≤ 80 MiB`） | **`≤ 48 MiB`** | **`≤ 192 MiB`**（含 WebGL2 Mipmap） | **`≤ 16 MiB`** | **`≤ 384 MiB`** | `~32–48 MiB` |

   - **Emscripten 线性内存单调不收缩约束**：WebAssembly `memory.grow` 只增不减，`free()` 不向 iOS WKWebView 归还物理页。小程序构建硬锁 `-sMAXIMUM_MEMORY=41943040`（`40 MiB`），且 C++ 解码与网格构建使用预分配固定 Arena，杜绝瞬时峰值把堆水位永久顶死。

#### 3.2.5 基础真实感场景补强设计（严格限定地形 / 纹理 / 大气 / 天空）

在保持极简内核的同时，严格尊重并发挥 CBDAM 原生无缝机制，为解决当前 `terra-sdk` 缺乏立体感、天空生硬与缺乏星空的问题，作出如下轻量级真实感设计（所有参数均封装为 `environment` 与 `terrain` 开关，可控开销）：

1. **严格维护 CBDAM 原生无缝缩放机制与地形立体感补强（零 Skirt、零额外拼接）**：
   - **保留原生无缝缩放与调度连续性**：不添加任何额外的边缝拼接、顶点 Skirt 或多代几何形变混合缓冲；延续 Ratman 约 `1–1.25 px` 几何投影误差阈值（`terrain_renderable.cpp:102-107`）+ 原子切面双缓冲切换，并通过 C++ 层祖先依赖继承优先级（`lod.cpp:1419-1490`）、`flyTo` 终点多级预取与 `NULL_DATA`/平坦区零残差程序化细分，从调度层根除旧版数据到达滞后引起的细节突现。
   - **地表梯度法线与太阳方向光照**：
     - 利用 CBDAM 解码后的规律格网，在 C++ 解码阶段以低成本中心差分计算顶点法线，并压缩为 `int8x4`（仅增加每顶点 4 字节）或打包入法线图块；
     - 片元着色器恢复并升级太阳平行光漫反射（Lambert/半兰伯特柔和阴影）+ 天空环境光着色，赋予山脉真实的明暗起伏，而无需任何实时阴影贴图（Shadow Map）开销。
2. **大气、空气透视与程序化星空（Sky & Atmosphere）**：
   - **升级物理简化单散射大气**：在保留 Preetham 参数直观性（太阳方位角/高度角、大气浊度 Turbidity）的基础上，将全屏大气着色器升级为解析单次 Rayleigh + Mie 散射积分（4–6 步光线步进或解析近似），取代固定 `shellRadius=1.025` 硬过渡与生硬 `256×32` LUT 边缘；在地形着色器内同步加入基于视角高度和距离的**空气透视（Aerial Perspective）**散射混合，消除远山单一灰色指数雾的平面感。
   - **太空视角轻量程序化星空（Starfield）**：在大气片元着色器的外层空间背景分支（目前仅为静态 `vec3(0.003, 0.007, 0.016)`，`surface_programs.js:170`）引入基于三维单位方向矢量的程序化哈希点阵星图（多尺度星等与轻微色温变化，零额外贴图内存占用），当大气光学厚度趋零（高空或夜面）时自然浮现，呈现真实的太空地球观感。
3. **影像纹理兼容与 `EPSG:3857` 生态权衡边界**：
   - **原生优先**：保留 `4×2` `EPSG:4326`（如天地图 `img_c`、Blue Marble）零重采样极速直通路径；
   - **常见 `EPSG:3857`（Web 墨卡托）底图支持权衡**：由于 CBDAM 顶点遵循等经纬划分，若强行更换核心为墨卡托网格会破坏跨极拓扑与原有仓库兼容；本方案明确界定**两条轻量化兼容边界**：
     1) **推荐（服务端/网关轻量重投影）**：在网关或离线切片工具层将 `3857` 转投影对齐 `4×2` 4326，客户端零额外着色器开销；
     2) **端侧直连兜底（Shader 级经纬度→墨卡托 UV 非线性映射）**：由片元着色器根据插值纬度 $\phi$ 实时计算 $\ln(\tan(\frac{\pi}{4}+\frac{\phi}{2}))$ 将线性纹理采样映射到 `3857` 瓦片空间（在 $\pm 85.05^\circ$ 内精确对齐），兼顾生态可用性与 CBDAM 核心完整性。
   - **渐进压缩纹理扩展预留**：`ImageDecodeHAL` 接口预留 KTX2 / ETC2 / ASTC 透传能力，在支持压缩纹理的 WebGL2/小程序机型上可将单瓦片显存从 256+ KiB 降至 32–64 KiB。

### 3.3 职责分离的四层稳固测试场景构建方案

针对现有项目“缺少快速连续交互门禁、基准脚本关闭 `visual/performance` 验收”的痛点，并严格避免把“Node 空渲染虚拟时钟”误当成真实浏览器/真机帧率证据，建立**确定性校验与真实 CPU/GPU 性能严格分离的四层测试体系**（同时迁移保留现有高价值 `tests/wasm/terra_worker_contract.js` 核心一致性与像素级测试）：

#### 3.3.1 四层测试架构与职责边界

| 测试层级 | 运行环境与依赖 | 典型耗时 | 严格界定的可证明目标（绝不越界混用） |
|---|---|---|---|
| **Layer 0：核心算法、ABI 契约与产物体积门禁** | 纯 C++ Native + Node Wasm（含迁移的 `tests/wasm/` 核心一致性套件） | **< 5 秒** | 1) C++ Native、直连 Wasm 与 Worker Wasm **逐字节输出一致性**（高程、`O(changes)` 增量 Cut、UV 模板、`patch_not_found` vs HTTP 404 错误区分）；<br>2) **小程序一键暂存 ABI 一致性校验**与包体分布预算审计（`Wasm <= 150–180 KiB`，小程序 `core <= 350 KiB`）。 |
| **Layer 1：无头虚拟时钟确定性状态与生命周期回放器** | Node.js（真实 Wasm + 真实 `FramePipeline` + `MockClock` + 支持模拟不可中断延迟的 `MockTransport` + 记录型 `RecordingRenderHAL`） | **< 10 秒** | **仅验证确定性逻辑与资源不变量（不作为真实帧耗时依据）**：<br>1) 消除硬编码 `Date.now()`/`setTimeout()`，验证任意交互序列逐帧状态完全可重放；<br>2) 验证 `displayedCut/stagingCut` 双槽原子切换（无半上传切面上屏）、4 态 Pin 不被误淘汰、`physicalInFlight` 在不可中断 `callContainer` 模拟下绝不超发、单步解码/更新原子次数 `<=` 配额，以及 `destroy()` 后句柄 100% 归零。 |
| **Layer 2：真实浏览器 WebGL1 & WebGL2 视觉与墙上时钟性能门禁** | 无头 Chromium（分别在 **纯 WebGL 1 模式**与 **WebGL 2 模式**下运行真实墙上时钟）+ 多层级黄金地形与 `(z,x,y)` 编码校准影像集 | **< 45 秒** | 1) 注入真实 DOM `wheel`、`pointer`、`touch` 事件流；<br>2) **同时在“固定同画质 SSE=1.25”与“档位默认策略”下采集真实 CPU/GPU 帧耗时与 Input-to-Present 延迟**；<br>3) 对 `u_uv_rect` 与 `2×2` 象限着色器连续截帧检验跨层接缝、空间对齐与零白块。 |
| **Layer 3：小程序 DevTools / 真机分档与内存水位准入** | 微信开发者工具自动化 / iOS & Android 真机遥测导出（`mini` / `mobile` 档位） | 发版/里程碑准入 | 验证真实 `WXWebAssembly`、单线程时间片或受限 Worker、`wx.request` / `wx.cloud.callContainer` 混合传输下峰值内存不触发 Jetsam、连续运行 S1–S6 无上下文丢失与长卡顿。 |

#### 3.3.2 六大核心标准化测试场景（S1–S6）

| 场景编号 | 场景名称 | 驱动方式与路径特征 | 重点检验的机制与边界 |
|---|---|---|---|
| **S1** | **全球 → 近地连续滚轮极速缩放** | 在目标城市上空发送连续 60 帧高频真实 `wheel` 事件（含方向反转） | `wheel` 滑窗防抖、`z_bound < z_anchor` 子矩形映射精度、单 Pass `2×2` 象限回退零接缝零白闪 |
| **S2** | **跨洲长距离 `flyTo` 完整起降** | 北京 → 巴黎，含升空至 25,000 km 巡航再降落至 5 km 45° 斜视（分别跑固定 SSE 与动态 SSE） | 起飞阶段终点预取命中率、未收敛粗层坡度安全上界防穿地、落地后精细收敛速度 |
| **S3** | **近地大倾角（75°+）高频拖拽旋转** | 高原/峡谷起伏区 76° 倾角环绕旋转与掠射边界拖拽平移 | 地表梯度法线光照、近地摘要 5 步求交与掠射球面兜底连续性、CBDAM 原生无缝细化 |
| **S4** | **弱网高延迟、不可中断传输与异常 404 抗压** | 注入 300 ms 延迟、模拟不可中断 `callContainer`、混合 `patch_not_found` 404 与普通网关 404/500 | 父记录延迟时粗层闭合无空洞、`physicalInFlight` 槽位严守上限、普通 404 绝不误转零残差平坦地形 |
| **S5** | **运行时底图切换、上下文丢失恢复与大气/星空** | 飞行中切换 `4326` / `3857` 源、触发 `WEBGL_lose_context` 恢复、调节太阳角至黑夜太空 | 切换图源零几何重建不闪白、`contextEpoch` 干净重建 GPU 缓冲、星空与大气过渡平滑 |
| **S6** | **小程序 `mini` 档位（`96 MiB`）与单线程原子步进压测** | 固定 `DPR=1.75, SSE=1.8`、锁定 `40 MiB` Wasm + `36 MiB` 纹理池、禁用 Worker 跑 S1+S2 | 验证 `O(changes)` 增量切面单步耗时可控、144 张瓦片上限内 4 态 Pin + LRU 无抖动死锁 |

#### 3.3.3 可客观判定的连续性验收指标体系（目标门限）

取代原有“30 秒终点状态通过即算过、`visual: false, performance: false`”的失效门禁，按测试层级建立以下硬门限：

| 指标类别 | 验收指标名 | 测量层级与客观计算方法 | 目标硬门限 |
|---|---|---|---|
| **真实帧时** | **主线程单帧 CPU P95 / P99** | **Layer 2/3 真实墙上时钟**逐帧记录 `Input + Step + Upload + DrawSubmit` | Web 桌面/移动 **P95 ≤ 8 ms, P99 ≤ 12 ms**；小程序无 Worker 模式 **P95 ≤ 12 ms** |
| **长帧阻断** | **卡顿长任务（>50 ms）次数** | **Layer 2/3** 连续交互及飞行全程统计单帧或宏任务 `> 50 ms` 计数 | **严格 = 0 次**（>33 ms 帧占比 < 1%） |
| **响应延迟** | **输入到实际画面提交延迟** | **Layer 2** 真实输入时间戳到对应新相机矩阵完成 WebGL 绘制提交的墙上间隔 | **P95 ≤ 1 帧（≤ 16.7 ms）** |
| **视觉连续性** | **全过程白屏/缺块/半切面裂缝率** | **Layer 1**（双槽交接不变量）+ **Layer 2**（逐帧像素覆盖与跨象限接缝检测） | **全程 = 0%**（100% 帧由完整闭合 `displayedCut` 与已驻留纹理覆盖） |
| **空间对齐** | **瓦片 `(z,x,y)` 编码与子矩形校验** | **Layer 2** 使用编码校准图集（含 `z_target < z_anchor` 与 `Δz = 1` 场景）核验经纬度与像素对齐 | **空间误差 ≤ 1 px，SSIM ≥ 0.98**（对齐离线参考渲染） |
| **到达收敛** | **运动停止后同画质收敛时间** | **Layer 2** 固定本地可控延迟下，停止运动至目标区达到目标 SSE 的稳定耗时 | **≤ 1.5 秒**（同画质 `SSE=1.25` 下对比旧版 6.5–7.2 秒） |
| **生命周期** | **内存/在途封顶与销毁零残留** | **Layer 1/2/3** 全程 `pinned+evictable`、`physicalInFlight` 峰值及 `destroy()` 后句柄计数 | 严格 **≤ 档位硬上限**；销毁及 Context Restore 后泄漏句柄 **严格 = 0** |

### 3.4 SDK 配套测试 Demo 方案

为同时验证 Web、微信小程序及手机端 H5 的真实体验并作为开发期的日常“驾驶舱”，设计共享统一内核能力、仅用极薄平台外壳渲染控件的配套测试 Demo（彻底替代当前 `apps/site/demo/` 250ms 无条件轮询及 `apps/miniprogram/` 旁路私有接口与分步暂存脱节）：

#### 3.4.1 架构原则与平台统一性

1. **严禁旁路内部对象**：Web、小程序、手机 H5 三个 Demo 入口**100% 仅通过公共 `TerraViewer` API**（`viewer.camera`、`viewer.imagery`、`viewer.environment`、`viewer.interaction`、`viewer.diagnostics`）驱动，**物理删除**对内部 `runtime` 或 `renderer` 私有方法的直接调用；修复 `apps/miniprogram/app.json` 默认直达地球页与多指触摸状态机。
2. **双平台适配视图**：
   - **Web / 手机 H5 Demo**：单页全屏 Canvas（自适应 `1 <= dpr <= 2`），浮动可收起控制台（支持手机触屏手势 + 桌面鼠标滚轮/拖拽）；
   - **微信小程序 Demo**：全屏 `<canvas type="webgl">` + 原生悬浮胶囊面板，内置离线 Blue Marble 与本地/云端测试地形源切换，不再强制依赖外网才能启动首屏。

#### 3.4.2 四大核心功能区设计

1. **全屏交互视口（Viewport & Gesture Playground）**：
   - 覆盖单指旋转/平移、双指捏合缩放/倾斜、鼠标滚轮连续缩放、快捷键复位与指北；右上角提供轻量指北针与比例尺（仅在相机矩阵变更后按需刷新，不启后台定时器）。
2. **一键基准场景回放器与遥测导出（S1–S6 Runner）**：
   - 内置 `S1 极速滚轮`、`S2 跨洲飞抵`、`S3 近地大倾角`、`S4 弱网模拟`、`S5 底图/昼夜切换`、`S6 低内存限额` 六个一键测试按钮；
   - 底层复现与 Layer 2 完全一致的确定性相机与输入轨迹序列，执行完毕后可直接在页面展示 P95/长帧统计并一键导出标准化 `Telemetry JSON` 报告用于真机与 DevTools 归档。
3. **基础真实感参数检验面板（Terrain / Texture / Atmosphere / Sky Inspector）**：
   - **地形**：切换实景渲染 / 高程色带 / 网格线框观察（直观检验 CBDAM 4-8 菱形零裙边原生无缝网格）、开关地表梯度法线光照、调节目标 SSE（`1.0–4.0 px`）；
   - **影像**：实时无缝切换 `4326` / `3857` 校准底图与常规卫星图（验证切换瞬间零白屏、零几何闪烁）；
   - **大气与天空**：太阳高度角/方位角滑块（实时演示日出、正午、黄昏到太空星空浮现）、大气浊度调节及空气透视对比开关。
4. **默认折叠的零开销诊断 HUD（Zero-Cost Telemetry HUD）**：
   - 帧率、CPU 分段耗时（输入/步进/上传/绘制）、活跃三角面、纹理缓存占用全部写入 SDK 内部**固定长度无分配环形缓冲区（Ring Buffer）**；
   - 当调试 HUD 处于折叠/关闭状态时，**零 `setInterval` 轮询、零 `getState()` 对象克隆、零字符串格式化、零 `project()` 调用**；仅当用户主动展开面板时才以低频（如 500 ms）或按需刷新只读视图。

### 3.5 原型前置的四阶段落地路径与关键技术取舍表

采纳交叉评审的关键工程建议，严格遵循**「先冻结基线与体积拆解 → 先用最小渲染原型验证替代算法 → 验证达标后一次性结构切换（不并行维护双运行时）→ 最后扩展真机分档与视觉表现」**的实施顺序：

| 阶段 | 核心交付物 | 验收关门条件（Exit Gate，未达标不进入下一阶段） |
|---|---|---|
| **Phase 0：基线冻结、编码校准集与 Wasm 体积拆解** | 固定标准测试路线、多层级地形+`(z,x,y)` 编码影像集、视口/DPR/SSE 对照参数；输出当前 `511,892 B` Wasm 的符号级体积拆解表；修复 `wheel()` 活动窗口与 Demo 隐藏面板 250ms 轮询作为干净对比基线 | 产出可自动复现的同画质基线报告（含 `Input-to-Present`、`Render P95`、GPU Draw/Buffer 数与内存水位） |
| **Phase 1：WebGL1/2 着色器覆盖与双槽交接最小原型（先验证后删码门禁）** | 在不删除现有生产路径的前提下，构建最小渲染与交接原型：验证 `z_bound <= z_anchor` 精确子矩形、WebGL1 单 Pass `2×2` 四采样器象限回退（零 `discard`）+ 平坦区零残差细分，以及 `displayedCut/stagingCut` 双槽原子切换与 4 态 Pin（覆盖父数据延迟、`mini` 144 瓦片上限与取消场景） | **原型实证关门**：在真实 WebGL1 与 WebGL2 下 `(z,x,y)` 校准图零错位零接缝（`SSIM >= 0.98`），无 Draw Call / 片元过绘制劣化，切换过程 0 半切面闪烁 |
| **Phase 2：`O(changes)` 增量批处理 ABI、4 接口 HAL 与单一所有权 `FramePipeline` 切换** | 实施 `lod.cpp` `O(changes)` 增量切面发布、保守坡度上界近地高程摘要、`patch_not_found` 严格语义与分模块 `-O2/-Oz -flto` 编译；实现 4 接口 HAL（含 `physicalInFlight` 双计数）与 `FramePipeline`，直接替换旧 137 导出胶水、`ResourceLedger`、`WorldDisplayPlan` 与 `PartitionTask`，迁移保留 `tests/wasm/` 核心契约并合一小程序原子暂存脚本 | **Layer 0 + Layer 1 + Layer 2 核心门禁全绿**：Wasm `<= 150–180 KiB`、小程序 `core <= 350 KiB`；同画质下 Layer 2 `Render P95 <= 8 ms`、`>50 ms` 长帧 = 0、销毁句柄 100% 归零 |
| **Phase 3：多端统一测试 Demo、真机分档标定与基础真实感演进** | 交付 100% 基于公共 `TerraViewer` API 的 Web / 微信小程序 / 手机 H5 配套测试 Demo（含零开销折叠 HUD 与 S1–S6 回放器）；基于 iOS/Android 真机实测标定 `mini`/`mobile` 参数；独立叠加 `int8x4` 地表梯度法线光照、解析单散射大气+空气透视、程序化星空与 `EPSG:3857` 网关/Shader 适配 | **Layer 2 + Layer 3 全绿**：小程序真机/DevTools 在 `mini` 档位（受管 `<= 96 MiB`）稳定运行 S1–S6 无闪退、无卡顿，全部文档、暂存脚本与版本号锁定一致 |

#### 关键工程取舍汇总表

| 决策点 | 放弃的方案 | 选定的方案 | 取舍依据 |
|---|---|---|---|
| **跨层纹理覆盖与裁剪** | 1) 旧版 CPU `PartitionTask` 逐三角形裁剪新建 VBO；<br>2) 初稿依赖 WebGL2 `centroid`/`TEXTURE_MAX_LEVEL` 且含 `16×` 多 Pass `discard` 的 `u_clip_cell` | **精确 `u_uv_rect`（`z_bound <= z_anchor`）+ WebGL1 原生单 Pass `2×2` 四采样器象限回退（`Δz = 1`）+ 受预算约束的零残差程序化细分（`Δz >= 2`）** | 修复 `z_target < z_anchor` 子矩形映射，实现 **1 次 Draw Call、零 `discard`、保留移动端 TBDR 硬件 Early-Z、零额外 VBO**，且 100% 兼容 WebGL 1.0 |
| **切面切换与资源管理** | 1) 旧版跨层 `ResourceLedger` 微任务广播与 5–6 轮串行 RPC；<br>2) 无驻留保护与交接协议的裸 LRU | **`FramePipeline` 单一所有权 + `displayedCut/stagingCut` 双槽原子切换 + 4 态 Pin + `contextEpoch/cutEpoch` 围栏** | 既砍掉 2 万行分布式对账胶水，又严格保留完整切面原子上屏、当前显示防淘汰与 Context Lost 干净恢复 |
| **过期请求取消与并发控制** | 1) 旧版 `staleRequestGraceMs = 250` 延迟占坑；<br>2) 初稿未区分不可中断传输的“一刀切 0 ms 归还并发槽位” | **`logicalDemand`（排队项 0 ms 剔除 + 立即调 `abort()`）与 `physicalInFlight`（底层 Promise `finally` 结算后归还槽位）分离计数** | 兼顾 `fetch`/`wx.request` 极速抢占释放，同时防止不可物理中断的 `wx.cloud.callContainer` 脱离计数打爆容器 |
| **近地防穿地高度估计** | 1) 旧版每帧最多 3–5 次全三角网 CPU 射线求交；<br>2) 初稿直接把粗层 `fragment_maximum` 当作未加载细节真上界 | **随帧 `<32 KiB` 近地高程摘要 + 未收敛层坡度安全包络 $H_{\text{safe}}$ + 5 步割线求交（掠射回退锚点球面）+ 落定后精确 `terra_query_height`** | 消除主线程每帧全网格遍历，同时在数学上覆盖小波未加载高频山峰残差与掠射不收敛边界 |
| **小程序 `96 MiB` 预算达成方式** | 假定仅靠 LRU 即可在 `36 MiB` 纹理池内无损装下桌面 384 张 RGBA8 瓦片（96 MiB） | **显式绑定平台工作集策略（`mini`: `DPR ≤ 1.75`, `SSE = 1.8`, 活跃目标瓦片 `≤ 96`）+ 补齐在途解码（`8 MiB`）与 Canvas FBO 全口径账本** | 物理容量账目真实可验证；同时强制性能验收区分“固定同画质对比”与“平台分档策略对比” |
| **单线程步进耗时保障** | 仅传入协作式 `budget_ms=2.5`，保留 `lod.cpp` 全图扫描 `make_cut` | **`lod.cpp` 改为 `O(changes)` 增量活跃切面维护 + 原子限制 `max_decodes = 1..2` / `max_priority_updates = 128..256`** | 解决 Wasm 不可抢占与全图重建 `make_cut` 超时问题，真正确保小程序单线程不产生长帧 |
