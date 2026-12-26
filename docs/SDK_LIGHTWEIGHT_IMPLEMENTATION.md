# 轻量级 SDK 实施记录与验收清单

本任务按 [设计方案](SDK_LIGHTWEIGHT_ARCHITECTURE_DESIGN.md)、[复审约束](archive/SDK_LIGHTWEIGHT_ARCHITECTURE_DESIGN_GPT_REVIEW.md) 与 [初版发布目标（v1.0-web）](SDK_LIGHTWEIGHT_V1_RELEASE_TARGET.md) 实施；工程架构严守跨端轻量设计要求，初版发布以 Web 端最小可用实现先行闭环，再于后续版本扩展多端真机标定，不以阶段原型或少量通过的测试代替完整交付。

## 基线与工作区

- 源码基线：`7653768101f50615d18a831e1b80ce50e9fd127f`，包含当前交付代码和两轮评审。
- 实施分支：`feature/lightweight-sdk`；独立工作树：`/home/holo/wksp/terra-sdk-anti/terra-sdk-lightweight`。
- 设计输入 SHA-256：`478d65de218d66ddd87327ed5e1e3a9224e9ded4e610e1594ac831d47385c890`，从原工作树复制，原文件保持不变。
- 原工作树的 `world_display_plan.js`、`world_source_group_contract.js` 未提交修改不属于本基线，继续留在原处。
- 开发期保留原 `terra-sdk-web-local.service`，验证使用独立且有界的进程。B1 门禁和提交完成后，18766 本地服务已切换至本工作树，见下方交付记录；49 仍只作为既有数据上游。
- 测试输出目的地为原数据盘挂载内的 `lightweight_sdk/`，已 bind 到新工作树 `viewer_verify_output/`；`workspace_old` 相对链接到 `viewer_verify_output/build_workspace`。运行产物测试前验证挂载且可读，不向未挂载的目录写测试输出。

## 不可退化的实施契约

1. 保留 C++14 CBDAM 编解码、DAG 闭合、边界高程与坐标精度、仓库格式、服务、构建器和桌面参考客户端。
2. 对齐 4326 的单 Pass 纹理原型先验证。祖先纹理内子区间不统一半纹素内缩；保留非模板 UV；WebGL2 连续梯度在分支外计算；MSAA、深度、滤波与高精度能力分别验收。
3. 只有确认 `DETAIL patch_not_found` 或数据集声明的终止延拓语义才使用零残差。父数据就绪和暂时缺包不构成零残差依据。
4. 显示与 staging 均为完整闭合切面。整次替换准入必须能前进，含交接余量或粗桥接切面；多原因 Pin 使用引用计数/位集合，退役资源仍计费。
5. 内容有效性由实例、数据源及资源版本决定；`cutEpoch` 只约束装配，不无条件拒绝可复用的迟到资源。`contextEpoch` 管理 GPU 句柄。
6. 排队需求可立即取消，物理请求/解码在真正结束后才归还在途槽位与字节。销毁等待任务排空并释放全部自有句柄。
7. 高程安全上界必须来自可信数据集最大值或已证明的后代残差界。未知则报告 pending 并限制危险下降；不采用固定 0.6 坡度系数或默认 8850 m 假装证明安全。
8. 增量拓扑、视点重评估、完整切面发布、解码和几何传输分别限制工作量。不能把完整 draw list 复制或每帧重评估成本称为 O(changes)。
9. 固定 SSE 同画质验收与平台默认/动态 SSE 策略分开。完整覆盖、达到几何目标和达到影像目标分别报告。
10. 包体目标通过符号拆解、实际文件集合和编译实验验证；不为凑导出数或包体删除正确性路径。96 MiB 是受管池目标，物理设备内存另测。

## 分阶段交付与证明

| 阶段 | 交付 | 完成证据 | 当前状态 |
|---|---|---|---|
| Phase 0 | B0 原交付/清洁重建指纹、B1 wheel/HUD 修复、固定路线/数据/质量、Wasm 体积分解 | 可复现报告、版本指纹、B0/B1 对照、实际 symbol/section 字节 | 基线与 B1 已验证、提交并本地部署 |
| Phase 1 | WebGL1/2 单 Pass 覆盖、双切面原子交接与有界驻留 | 校准像素、非模板 UV、低预算切换、恢复与销毁 | 功能通过。20 MiB 几何池下完成北京斜视三档回放和反向覆盖验证 |
| Phase 2 | 增量 LOD、批量 ABI、四 HAL、FramePipeline、高程查询与原子暂存 | Native/Wasm 契约、公开入口、基础与发布回归、B2 同画质飞行 | ABI 52 候选包已生成。固定 SSE 的 B2 尚未通过，默认入口使用 ABI 49 |
| Phase 3 | 公共 API 的 Web/H5/小程序 Demo、S1–S6 和平台标定 | 发布包、真实 WebGL、微信开发者工具、Android/iOS 设备 | Demo、场景代码和离线 3857 转换已交付。设备端画质、收敛、帧时及内存待验收 |

Layer 1 的虚拟时钟只证明顺序与资源不变量。Input-to-Submit 不冒充实际上屏延迟。逐像素覆盖和边界检查不被 SSIM 替代；质量不足、硬件能力不足及未测试必须单独记录，不能计为通过。

## 验证与交付记录

- 2026-11-26：创建上述工作树，复制设计输入；核实现有手工服务 `active/running`，PID 1603。
- 2026-11-26：新工作树 bind mount 已完成；验证 mountpoint、基线文件可读、写入探针与源路径 inode/内容一致。探针已移除。
- B0 交付快照与清洁 C++ 重建保存在 `viewer_verify_output/baseline/20261126-b0/`。Release Wasm 为 511892 字节，SHA-256 `c8cb4fc67a7abf54ace9a3633b44abd0adbc3debbe67142c0ffb53350b243ec5`，与实际交付逐字节一致，构建日志零 `warning:`。证据见 `rebuild-proof.json`。
- 从 `7653768` 的 Git archive 独立重建 browser bundle 与 Worker bundle，也与原交付逐字节一致；证据见同目录 `client-rebuild-proof.json`。原工作树未提交修改没有混入该交付基线。
- `--emit-symbol-map` 分析构建比交付多 99 个 code-section 字节；符号归属只用于分析该构建，不假称与交付函数布局完全相同。交付 code section 491727 字节、data section 14686 字节，详细分解由 `scripts/analyze_wasm_size.js` 生成。
- B1 wheel 连续输入按 140 ms 静默结束，60 帧输入/反向/重入/取消/销毁的交互契约已通过。真实浏览器还暴露了将原生 `setTimeout/clearTimeout` 当对象方法调用导致的 `Illegal invocation`，现已改为函数包装并补充默认时钟契约。`terra_viewer_test.js` 及真实 B0 Wasm 的 `terra_worker_contract.js`（Direct/Worker、预算交接、回收等）已通过；这些不代替性能验收。
- B0/B1 均经 CDP 注入 60 次原生可信 wheel 输入（30 次放大、30 次返回），最小距离 570.522 m。B0 `baseline/20261126-b0/wheel-calibration-4/report.json` 记录 60 次 start/settle；B1 `baseline/20261126-b1-wheel-calibration-4/report.json` 仅 1 次 start/settle、距离返回相对误差约 `1.78e-15`。B1 产物、输入驱动、编码器及 68 张实际使用的 z/x/y 编码 PNG 均随报告冻结；测试无未知地形 key，销毁后受管资源为 0，浏览器/服务/profile 均清理。结束时画质仍在细化，报告明确标记产品/性能未验收。
- B1 HUD 将常驻地图 UI 改为合并状态通知，新增 `TerraViewer.getStatus()`；`statechange` 不携带完整诊断载荷。完整诊断只在面板可见时采集，隐藏页面/关闭面板/销毁均清理计时器。`viewer_status_test.js`、`terra_viewer_test.js`、`terra_globe_runtime_test.js` 已通过。真实产品页面 `lightweight_hud_20261126_2/report.json` 在实际地形提交后证明 compact/full scene 语义一致、隐藏 HUD 不调用完整状态、静止比例尺零重复投影、指南针仍更新、测试进程清理完成；地形缺失 key 为 0。早期 `_1` 报告未验证真实地形提交，不作为该结论依据。
- B0 固定北京斜视路线使用 SSE 1.25、原有 768 MiB 总配额与 64 MiB 地形配额；Direct/Worker 分别在运动后 22.171/23.760 秒收敛，受管峰值 748.9/762.4 MiB，状态采样缺口为 0。单次样本，仅作为控制基线；同一编码 PNG 重复使用，不作为地理纹理正确性、连续逐帧视觉或性能达标证明。证据：`baseline/20261126-b0/navigation-oblique/`。所有 test-owned runtime/Worker/browser/server 已关闭、受管资源归零。
- B1 同路线/同画质控制组 Direct/Worker 在运动后 23.067/19.782 秒收敛，受管峰值 747.3/756.0 MiB；证据：`baseline/20261126-b1-navigation-oblique/` 与 `baseline/b0-b1-oblique-controls.json`。每模式只有一次样本，不推断统计加速，也未达到设计中的新性能目标。
- Phase 1 `lightweight_surface.js` 和 `closed_cut_pool.js` 仅由原型测试导入。76 个真实 WebGL1/2 用例通过：LINEAR/真实 mipmaps、delta 0/1/8/9/20/28 祖先 UV、显式非模板 UV、MSAA 薄三角形、四图/八采样器淡变、0.1–2000000 m 对数深度与 4 m 深度间隔；以及实际 VBO 240+240/360 字节预算经 120 字节桥接的完整交接。WebGL2 以真实 fence 确认退役；WebGL1 的 `finish()` 仅用于该功能 oracle，不作生产实现或性能证据。测试支持低精度能力明确拒绝，未证明 mediump 设备可用。
- `closed_cut_pool_test.js` 覆盖多原因引用计数 Pin、整次替换不足、物理退役未确认时不退款、同内容迟到结果复用、上传失败显式重试、未启动/进行中取消区分及销毁排空。单元测试使用独立闭合区间 fixture；随后增加真实 CBDAM 切面交接验证，见下文。这些不表示新的 Native LOD 已完成。
- 最新单 Pass/双槽真实 GL 功能证据：`viewer_verify_output/lightweight_surface_20261126_091045/report.json`，新增固定象限选项后，76 个原有用例仍通过并完成进程清理。上述原型未进入生产依赖图，不改变暂存包。
- 完整 baseline 首次运行在暂存包契约挂起：新 `workspace_old` 软链接使测试加载器把同一个模块加载两次，两个 `TASK_WAIT` 单例不相等。`use_packaged_sdk.js` 现统一返回真实路径，等待契约增加有限步数断言；原先挂起的真实 Wasm scratch 契约随即通过。首次运行主动停止的退出码为 137，不计通过。
- 完整 baseline 重跑已通过原生/CMake、Wasm/Worker、安装、服务和构建器检查。GUI 部分因未设置显示器在 `:0` 失败；为剩余四项启动独立 Xvfb `:187` 后，重建数据 viewer、viewer smoke、nav3d smoke 和 viewer interaction 全通过，虚拟显示容器已移除。证据分别为 `lightweight_baseline_gate_20261126_2.log` 与 `lightweight_baseline_gui_20261126.log`，合并覆盖完整 baseline，零编译警告。
- `verify_sdk_release.sh` 的原生、地形服务、Wasm、完整真实浏览器门禁通过（`web_sdk/summary.json: passed=true`）。打包阶段暴露了另一处软链接问题：已规范化宿主路径仍按未规范化别名前缀映射 Docker。`package_sdk_release.sh` 改为从规范化 `PACKAGE_ROOT` 取相对路径；受影响的归档、可重复打包、安装后 C/C++ 示例和产品站点检查已重跑通过。证据：`lightweight_release_gate_20261126.log`、`lightweight_release_package_20261126.log`、`lightweight_product_site_20261126.log`，零编译警告。
- 尚无新架构性能、包体或真机通过结论。完整目标保持未完成。

## Phase 1 实测修正：象限归属必须绑定三角形

`capture_surface.js` 使用冻结 B0 Wasm 和已校验的真实地形记录，在同一个北京 76.3° 斜视相机下捕获 79/110/450 个 draw 的三个完整切面。每次读取原生完整覆盖状态，并验证原生边界替换证明覆盖旧/新全部成员；几何和输入指纹冻结于 `viewer_verify_output/lightweight_cbdam_inputs_20261126_1/`。

直接按片元插值 UV 选择四象限，在真实 450-draw 地形上未通过与 CPU 分区的逐像素对照：WebGL1 MSAA 有 11575 个超容差像素，WebGL2 centroid 仍有 2425 个，关闭 MSAA 后也有 5 个边界归属差异。覆盖缺口为 0。这些失败保留于 `lightweight_terrain_20261126_085757/`，不能用纯矩形纹理单元测试代替。

修正为 `quadrant_mesh.js` 在不可变 UV 拓扑上构造共享布局：象限边界顶点复制并携带固定 cell 属性，每个三角形只属于一个象限；仍以一次 draw 采样四张图。8 个常规 UV 布局共享索引/UV/cell 缓冲，非模板 UV 保留原坐标并仅在象限边界做局部裁剪，几何上传按权重重排。布局生成器每 128 个原三角形让出；生产接入必须实际续算，并限制重排/上传工作量，不能像测试采集器那样同步排空全部切面。单元测试独立核对绕序、面积、采样覆盖与非模板位置。

`lightweight_terrain_20261126_090040/report.json` 的三个 GL 模式均达到逐像素零差异、零覆盖差异。真实几何旧/新并集 15045932 B、配额 12506324 B，通过 611256 B 根切面桥接完成交接；不完整上传与失败提交不改变已显示像素，物理退役前持续计费，最后资源排空。

同一输入、纹理回退集合和硬件下，参考路径 1515 次 draw，新路径 450 次 draw。16 帧/模式的组件测量：

| 模式 | 新/参考 CPU submit P95 | 新/参考 GPU timer P95 |
|---|---|---|
| WebGL1 MSAA | 2.20 / 3.90 ms | 13.763 / 13.493 ms |
| WebGL1 无 MSAA | 1.60 / 4.30 ms | 4.139 / 4.102 ms |
| WebGL2 MSAA | 1.70 / 3.80 ms | 13.937 / 13.667 ms |

上述单次组件实验支持继续集成；GPU 时间没有改善，不能宣传成 GPU 加速或完整 SDK 达标。新布局与三个切面的全部重排初始化共 114.9 ms，实际生产必须拆成预算内任务。根桥接属于暂时降级质量，实验的稳态像素对比只使用同一细切面。WebGL1 `finish()` 仍仅用于功能退役 oracle；生产退役策略另行验收。

## B1 本地交付

- 提交：`28d796554a0953911a8691eb3f8b93e15de2f72a`（wheel/HUD、紧凑状态、软链接构建/测试路径修正）。
- 18766 用户服务改为从 `terra-sdk-lightweight` 重建并运行，`active/running`，本次 PID 为 3016162。五个静态资源的 HTTP 内容与已构建文件逐字节匹配；最后通过 systemd/Docker 控制面确认服务运行、测试浏览器已停止，所有验证 HTTP 客户端已关闭。验证未请求上游地形，服务报告在途上游请求为 0。
- 新数据盘 bind 条目已写入 `/etc/fstab`，现有挂载与源目录设备/inode 相同、可读；配置已校验并 reload，未做重启测试。配置备份、部署配置及验证记录位于 `viewer_verify_output/workstation_web/deployment/`。
- 本地部署仅包含 B1 生产修复。渲染/资源原型仍由测试导入，其提交不需要单独部署。新批量 ABI、生产 FramePipeline 和 Phase 3 尚未交付，整体目标仍未完成。

## Phase 2：增量切面与资源输入（开发中）

`cylindrical_lod_controller` 现在通过节点槽位和稠密成员表维护叶节点/活跃父节点，局部细化、粗化时直接更新成员资格。`advance()` 仅返回紧凑进度，完整 Native 值接口仍显式构造排序后的切面；两者共用同一套拓扑推进。不能把 Native 完整值接口的复制、排序及诊断哈希计作 O(changes)。

新的切面读取按调用方容量分批拷贝缓存条目，不分配临时数组。请求遍历用最多 41 层固定栈，分别限制输出条目数和依赖访问步数，保留父请求优先级继承。切面读取和请求游标绑定同一修订号；下一次推进、资源实质变化、clear/configure 后拒绝旧版本，优先级或高度传播未完成时不允许读取半成品。

增量资源模式逐条更新根/细节状态与高程区间，不再为每次数据到达构造全部资源向量。后代继承高度的传播按节点计入 priority-work 额度；`blocked` 只阻止细化，不等同于零残差。完整向量输入模式供既有 Native 使用，控制器实例禁止与增量输入模式混用。索引条目数受配置的节点容量约束，其元数据和预留槽位仍须纳入最终 Wasm/宿主容量标定。

- `lightweight_lod_delta_20261126.log`：8 项 Native 回归通过，包含流式切面/请求、零分配读取、旧版本拒绝、增量记录失败恢复、继承高度添加/移除及原有几何/数值输入身份测试，编译零警告。
- 上一版核心拆分的真实 Wasm 契约与 79/110/450-draw 三切面捕获通过，原始几何与冻结 B0 输入逐字节一致：`lightweight_lod_stream_wasm_20261126.log`、`lightweight_cbdam_inputs_20261126_stream/`。新增增量输入模式另由相同 C++ 契约直接编译成 Wasm32 执行通过，见 `lightweight_lod_delta_wasm_contract_20261126.log`；该私有测试程序不进入发行包。
- 可移植 `TaskRunner` 已实现有限步数/时间片、单调时钟、取消与可让出的 finally 清理、销毁排空及不可抢占单步超时统计。Browser 绑定 Canvas 所属 Window，Mini Program 使用 Canvas 帧时钟和可用的性能时钟，不要求 Worker/DOM。已通过原生方法接收者与生命周期契约；尚未接入新的生产管线。

本阶段完整 `verify_baseline.sh` 和 `verify_sdk_release.sh` 已通过，分别记录于 `lightweight_core_baseline_20261126.log`、`lightweight_core_release_20261126.log`，编译零警告。浏览器汇总为 `lightweight_core_web_sdk_20261126/summary.json: passed=true`；临时 Xvfb、浏览器容器、profile 和 18765 测试 HTTP 服务均已关闭。受检源码指纹保存于 `lightweight_core_inputs_20261126.json`（提交时本实施记录补充验证结果，代码输入不变）。

最终重建的 79/110/450-draw 真实几何再次与冻结基线逐字节一致：`lightweight_cbdam_inputs_20261126_core/geometry.bin`，SHA-256 `57c74a6747e745305faea71df3219a12702ed7b13400b7dcf75d6bf10f9a10f5`。发行 Wasm 为 512344 字节、SHA-256 `a74b0569c998a589ce52f2ecffa4bdf05faf2a7598ccf7acd3a32511ad410c26`；仍使用原生产 ABI，比 B0 多 452 字节，不代表轻量 ABI 的包体目标已实现。

本阶段提交与 18766 本地服务的部署状态、资源指纹记录在 `viewer_verify_output/workstation_web/deployment/core-20261126.json`。该服务继续供用户手动测试，49 仍只作为既有数据上游。

上述完整门禁验证了现有生产入口的回归和新基础接口的独立契约。新的增量输入/分批读取与 TaskRunner 尚未组成生产 FramePipeline，不能将此轮浏览器通过解释为新管线验收。相机变化时的集合清理、单个解码/网格操作与最终跨端 ABI 仍需实测；目前不能声称所有 Wasm 调用都满足 2.5 ms。

## Phase 2：高程存储与隔离批量核心

新增 `terrain_storage` 与 `terrain_model`，组合已验证的整数 CBDAM 编解码、带物理字节额度的记录/高程存储及增量 LOD。输入记录解码与高程重建分别限次，父片段尚未齐备时等待；输入状态按预算传播完毕后才推进拓扑。缓存淘汰不修改被快照租用的高程，也不提前退还物理载荷额度；删除缓存项不会自动重新生产刚被淘汰的子节点。

服务协议只确认当前 DETAIL key 没有残差，未声明后代终止。因此默认逐层确认；只有调用方提供明确的后代终止声明，才允许从两侧父节点继承零残差。真实回放相较旧实现增加 205 个查询，均由既有地形服务返回经过校验的 `patch_not_found`。补充输入已冻结到 `testdata/miniprogram/lightweight_terrain/records.json`，后续门禁完全离线；未捕获 key 仍报错。采集校验了清单和一个根记录，但上游没有原子数据集版本，不据此声称全库同时快照。

`adapters/wasm/lightweight/` 是迁移期间的独立测试目标，使用 ABI 50、19 个导出；尚未安装、暂存或接入生产入口。它提供批量记录输入、有界推进/请求/切面读取、最多三个不可变切面租约，以及最多 1024 顶点的可复用几何采样工作区。没有完整网格缓存、影像裁剪或 Native/JS 回执镜像；后续高度查询、安全摘要、法线和生产 FramePipeline 尚待接入。完成切面捕获后可跨推进/淘汰使用，裸线性内存视图仍只能在同步区间使用。

- `lightweight_batch_native_20261126_2.log`：存储、组合核心及 C ABI 三项 Native 测试通过，编译零警告。测试覆盖乱序输入、每次一次重建、每次一项状态传播、普通失败/非法记录与迟到恢复、淘汰后恢复，以及租约期间的不可变输入。
- `lightweight_batch_wasm_20261126.log`：相同 C++ 契约在 Wasm32 通过；整个测试切面的 Float32 位置、共享 UV 和有序成员指纹与 Native 相同：`88cae9c25baad8628dbf2fde60a61445e4e7917981c50d5d9fda2ad6ec46cb23`。JS 契约验证拒绝 ABI 49、失效的部分切面句柄、实际 `memory.grow` 后重新取得视图，以及销毁后不写入已释放工作区。
- `lightweight_core/run.OihTsd/`：离线专项门禁通过。真实三个切面的 79/110/450 个根覆盖与可见 draw 的位置、UV、origin 和影像锚点均与既有生产 Wasm 一致，Direct/Worker 完整切面成员和统计一致。新捕获包含离屏叶片，三个完整切面分别为 324/400/986 个 fragment；不能只按 63/94/434 个可见 fragment 准入 GPU 交接。
- 当前隔离 Wasm 为 **91501 B**，SHA-256 `562f17ed36043ecc287d06b0e0e0be3a6572d12a6017c8e02e59e0a76d7f8673`。这不是最终 SDK 包体，完整 HAL、管线及公共功能尚未完成；现有生产仍为 ABI 49。
- 单次在线采集回放曾出现推进最大 6.87 ms，不能计为 2.5 ms 达标。随后使用一次高程重建、128 次优先级更新的宿主 Node 离线回放，Direct/Worker 推进 P95 约 1.01/1.00 ms、最大 1.40/1.45 ms；它是单次组件观察，不是移动设备、浏览器帧耗时或架构加速的统计证明。证据：`lightweight_batch_capture_20261126.json`、`lightweight_batch_offline_20261126.json`。
- 最细切面在该回放下保留记录 4362272 B、高程 16782480 B，Wasm 线性内存为 28 MiB。共享 UV/索引、采样/传输工作区和切面元数据分别报告；这些不是全 SDK 或物理设备内存结论，最终节点元数据、整切面 VBO、影像及退役重叠仍需联合准入和平台标定。

新增 `scripts/verify_lightweight_core.sh` 已进入 Wasm 门禁，限时验证 Native/Wasm32、真实旧新输出及 Direct/Worker，并确认 Worker 停止；该目标和测试运行时不会进入发布包。首次 Native 构建的四处枚举条件表达式警告已修正，原始日志保留，带警告的运行不计门禁通过。

本轮完整 `verify_baseline.sh` 与 `verify_sdk_release.sh` 均通过，记录分别为 `lightweight_batch_baseline_20261126.log`、`lightweight_batch_release_20261126.log`，编译零警告。真实浏览器汇总 `lightweight_batch_web_sdk_20261126/summary.json` 为 `passed=true`；测试浏览器容器、18765 HTTP 服务与专用 Xvfb 已停止。20 个输入文件的受检指纹保存在 `lightweight_batch_inputs_20261126.json`，代码在门禁期间未变；本实施记录仅在门禁后补充结果。

本阶段提交、18766 本地服务重建和静态内容核验使用 `viewer_verify_output/workstation_web/deployment/batch-20261126.json` 记录。生产依赖图不含隔离 ABI 50，原生产 Wasm 仍为 512344 B、SHA-256 `a74b0569c998a589ce52f2ecffa4bdf05faf2a7598ccf7acd3a32511ad410c26`；不得把本轮真实浏览器回归说成新 FramePipeline 的验收。整体目标保持未完成，影像分辨率驱动的空间细分下限、原始 DEM 采样间距、安全查询和生产管线仍需实施。

## Phase 2：传输 HAL 与管线输入生命周期

新增的浏览器、小程序 REST 和 CloudBase 传输工厂统一返回 `{promise, abort, supportsPhysicalAbort}`。浏览器按响应头和流式读取双重限制输入，超限后等待取消流完成；超时只发出物理中断请求，不与底层 Promise 竞争提前结算。`wx.request` 以 `complete` 为结算边界，`success/fail` 只记录结果；注册响应头回调、解除回调或 `abort()` 抛错均不能制造完成凭证。

CloudBase 在发出前可以取消；发出后保留原 Promise 和有效迟到数据，由管线决定内容是否仍可复用。此处使用的接口依据为微信官方 [`WxCloud.callContainer` 类型声明](https://github.com/wechat-miniprogram/api-typings/blob/master/types/wx/lib.wx.cloud.d.ts)：Promise 重载不返回 `RequestTask`。这不是对所有未来基础库能力的推断；本轮没有调用在线 CloudBase，也没有声称通过真机验证。

`sdk/js/runtime/frame_pipeline.js` 实现新管线的输入所有权，暂未进入生产依赖图，尚不包含几何双槽、GPU 退役或图像解码。其当前契约为：

- `createSource(identity)` 返回独立源令牌；同名重建也产生新身份。内容键包含调用方的数据版本，源内同键必须使用一致 URL、响应额度、超时和请求头。切面变化不参与网络内容身份，旧源结果在入口丢弃，同源无需求的有效迟到结果可进入有界缓存。
- `request()` 返回逻辑消费者的 Promise、`cancel()` 和等待共享内容生产项最终结算的 `done`（包括需求恢复后的重试，不是单次请求的计时凭证）。未发出的排队项立即从索引堆删除；最后一个消费者取消已发请求时调用中断，物理请求数和工作区额度只在 HAL Promise 结算后归还。中断排空期间需求重新出现时共用该生产者；若其最终失败，新需求等待结算后再发出替代请求。
- 返回值是只读输入租约，`release()` 或消费者取消后不再允许使用其字节；`release({cache:false})` 用于已复制进 Wasm 或判定不可缓存的内容。多个消费者共享同一输入，某一个取消不会释放其他消费者的引用。未被租用的成功 HTTP 响应按 LRU 回收，HTTP 错误不成为长期缓存命中。
- 入队、取消和改优先级使用索引堆；后台每个步骤仅启动一个请求或回收一个缓存项，等待物理完成时不设置轮询计时器。输入条目、消费者和源令牌均有数量上限。`destroy()` 取消逻辑需求、关闭帧/后台任务，直到所有底层请求结算才完成。

输入预算覆盖受管响应工作区和保留载荷。每个在途请求预留 `2 × maxBytes`，容纳浏览器收集缓冲和最终精确长度拷贝的重叠；归还后仅保留实际返回字节。小程序/浏览器原生网络分配、字符串和引擎 GC 保留的页、宿主对象元数据不是本计数的物理设备总内存。不得将受管引用释放解释为宿主立即归还物理页；整 SDK 容量仍须与解码、Wasm、GPU 和退役账目联合标定。

专项证据：

- `tests/js/transport_hal_test.js`：UTF-8（含代理对与非法代理）、跨 realm ArrayBuffer、子视图不保留大底层缓冲、流取消完成、超时、原生方法接收者、响应头监听异常、小程序 `complete` 与 CloudBase 迟到复用。
- `tests/js/frame_pipeline_test.js`：确定性优先级/取消/改优先级、不可中断槽位封顶、租约和字节准入、换源 ABA、中断后新需求、同步异常、原生 `fail/success` 早于 `complete`，以及 destroy 物理排空。随机但固定种子的 4000 次堆操作以独立排序结果校验。
- 上述两项及 `task_runner_test.js` 在宿主和仓库 Wasm 镜像 Node 12 均通过，容器输出为 `lightweight_pipeline_contract_20261126_2.log`。最初未提权 Docker 调用因 socket 权限被拒，未执行测试，不计通过。
- `lightweight_pipeline_replay_20261126.json`：真实 ABI 50 Direct/Worker 回放均通过，新管线各完成 494 个记录输入，峰值物理并发 2、受管输入额度峰值 286784 B；79/110/450 个根覆盖与可见 draw 的几何、UV、origin 和锚点仍逐字节一致。销毁后请求、任务、帧、条目、消费者和受管输入字节全部为 0，Worker 已退出。该离线数据管线回放不是浏览器渲染或真机性能验收。

后续仍需将 ImageDecodeHAL、RenderHAL、完整切面准入与交接接入同一所有者，再切换生产入口；本轮输入生命周期通过不表示 Phase 2 完成。

本阶段两轮完整基础/发布门禁通过，最终完整记录为 `lightweight_pipeline_baseline_20261126_2.log`、`lightweight_pipeline_release_20261126_2.log`，编译日志零 `warning:`，真实浏览器 `lightweight_pipeline_web_sdk_20261126_2/summary.json` 为 `passed=true`。专用 Xvfb、浏览器和测试 HTTP 服务已停止，浏览器 profile 已移除。第二轮已包含迟到 HTTP 错误不计入“复用”的统计修正。

第二轮完整门禁冻结后，补充的分配失败测试暴露了浏览器接收缓冲分配异常可能遗漏流取消的问题，失败日志保留在 `lightweight_pipeline_allocation_regression_20261126.log`。最终将响应头、读取器、缓冲分配和读取过程统一置于流清理边界内；分配失败、头处理失败均先等待流取消再结算。该修复涉及 `adapters/browser/transport.js` 和 `tests/js/transport_hal_test.js` 两个文件，已在宿主及仓库 Node 12 重新通过全部传输、管线、TaskRunner 契约，另验证独立浏览器 bundle 的组装及 Node VM 求值，见 `lightweight_pipeline_contract_20261126_3.log`。VM 求值不等同于真实浏览器传输验证。

没有把最后这项专项复测称为第三轮完整门禁。`lightweight_pipeline_validation_coverage_20261126.json` 比对完整门禁输入 `_2.json` 与最终代码输入 `_3.json`，确认仅上述两个文件发生变化，且它们均不在 Browser、Worker 或 Mini Program 生产依赖图中，C++/Wasm 编译输入不变；本实施记录在验证后追加结果。此验收由完整门禁和清理修复的专项复测共同覆盖，生产真实浏览器回归仍不代表新 HAL/FramePipeline 已切换上线。

生产 Wasm 继续为 512344 B，隔离 ABI 50 Wasm 为 91501 B，SHA-256 分别保持 `a74b0569c998a589ce52f2ecffa4bdf05faf2a7598ccf7acd3a32511ad410c26` 与 `562f17ed36043ecc287d06b0e0e0be3a6572d12a6017c8e02e59e0a76d7f8673`。提交与 18766 本地服务核验由 `viewer_verify_output/workstation_web/deployment/pipeline-20261126.json` 记录。

## Phase 2：有界图像准备与回收

图像输入、检查、原生加载和释放现已接入同一个 `FramePipeline`。本节更新上一阶段“尚不包含图像解码”的范围说明；生产入口、几何双槽和 GPU 退役仍未切换。

`requestImage({source, key, url, maxBytes, limits, priority})` 返回逻辑消费者，成功结果为包含 `native/width/height/release()` 的图像租约。下载前同时准入响应工作区和最坏图像准备额度；通过头信息检查后才能缩小预留量。已获额度的解码任务优先推进，避免只接收编码载荷、到下一阶段才发现没有解码空间。图像与普通记录输入共享字节预算、源令牌、内容键和输入缓存；同键必须保持请求参数一致，图像消费者还必须保持尺寸约束一致。

编码数据检查器通过 `TaskRunner` 协作执行：支持静态 PNG、8 位基线/渐进 JPEG；逐块校验 PNG CRC，遍历 JPEG 的全部扫描与熵编码边界，不只读取第一个 SOF。大 CRC/熵扫描每至多 16 KiB 让出一次执行，EXIF IFD0 最多 512 项。限制编码长度、最大边长、像素数和可选精确尺寸；拒绝 APNG、重复/延迟/重定义 JPEG 帧高、层次编码和旋转/镜像 EXIF。检查凭证绑定同一不可变字节视图，不能拿任意尺寸对象或另一个输入调用 HAL。它不是完整 JPEG 像素解码器；WebP、压缩 GPU 格式和跨 Worker 凭证传输尚未实现。

两种图像 HAL 都返回不透明 job，`job.promise` 与 `dispose(job)` 的 Promise 分开表示原生准备和资源释放。浏览器使用 `Blob + createImageBitmap`，显式设置方向、色彩转换与预乘选项，检查返回尺寸，最终通过 `ImageBitmap.close()` 释放。小程序使用渲染 Canvas 自身的 `createImage()` 复用池和 `arrayBufferToBase64`；不宣称可物理中断。最后一位使用者释放后，先等待原加载回调，再以有效 1×1 PNG 替换，只有替换完成才允许复用槽位。依据为微信官方 [Canvas/Image 类型与接口声明](https://github.com/wechat-miniprogram/api-typings/blob/master/types/wx/lib.wx.api.d.ts)；目前未进行真实 WX 设备验收。

取消、换源和销毁不会提前归还仍被检查器、原生图像任务或释放任务使用的编码租约。取消期间重新出现的同源需求可以共用尚未完成的解码；若图像已经开始释放，则等待释放凭证后重新准备。释放失败时条目与额度保持隔离，`destroy()` 报错；显式再次 `destroy()` 可以重试失败的释放，不会自动无限轮询或伪造资源归零。源销毁保护内部输入引用，外部消费者不能通过取消另一个租约误释放这些字节。

字节计数是受管载荷和拷贝的准入包络，不是物理设备内存测量。浏览器准备额度含 Blob 拷贝和像素工作区，准备成功后保留像素额度；小程序还计算 Base64/data URI 的 UTF-16 表示，并一直保留完整工作区直到替换完成。小程序加载回调不被解释为所有后续像素/上传工作已经消失。空闲池的最小内容在 HAL 生命周期内单独计入 `decoderBaseBytes`；原生引擎缓存、对象元数据、驱动暂存和 GC 保留的物理页仍需平台测量，`nativeMemoryReleaseObservable=false` 明确保留这一边界。

专项验证由以下测试组成，已接入原有 Wasm/Web 自动门禁：

- `encoded_image_test.js`：真实 1024² PNG 与 256² JPEG、CRC 损坏、后续 JPEG 帧/DNL、EXIF、超大尺寸、分片扫描与取消。
- `image_decode_hal_test.js`：输入凭证、子视图精确复制、原生接收者、准备/释放分离、同步分配失败、尺寸不符、关闭/重置失败后重试，以及复用池旧 job 隔离。
- `frame_image_pipeline_test.js`：完整后续额度准入、共享输入、消费者额度上限、不可中断工作、换源、检查取消后重新请求、释放期间新需求、失败保留及销毁归零。
- `verify_lightweight_images.sh`：本地离线夹具，真实 `ImageBitmap` 和基于 HTMLImageElement 的小程序适配器替身，正常 PNG/JPEG 上传至 WebGL1/2，与独立 Canvas2D 解码逐字节比较；浏览器、profile、夹具服务全部关闭。HTML 替身验证适配器与真实 GL 的接口行为，不代表 WX 回调、内存或耗时已经达标。

初次真实浏览器验证暴露了两类不能合并的结果：CRC 损坏的 PNG 可能触发 HTML 加载成功，因此增加了解码前 CRC 校验；不完整 JPEG 在 ImageBitmap 路径会拒绝，而 HTML 图像加载可成功、随后 WebGL 上传失败。前五次失败记录保存在 `lightweight_images_20261126_1/` 至 `_5/`，未计为通过。正常图像的像素等价、原生失败和 GL 上传失败分别记录，不能以加载成功证明 GPU 资源可发布。后续 RenderHAL 必须在候选纹理上传失败时保留旧覆盖；本阶段的测试上传器检测该失败并回收临时 GL 对象，尚未把它包装成生产 RenderHAL。

`lightweight_images_20261126_6/report.json` 的四组专项全部通过：JPEG 的 `maximumDifference=0`、`differentBytes=0`，透明 PNG 像素正确；浏览器 ImageBitmap 与 HTML 图像池的峰值受管输入额度分别为 1146880 B、1409652 B，每组四个管线请求。销毁后输入/图像条目、原生 job、准备/释放计数和受管字节为零；浏览器/profile/夹具服务清理已验证。这里没有把测试专用 GL readback/finish 的耗时作为生产性能结论。

尚不能据此宣布 2.5 ms 主线程片段达标：目前 Blob 构造、Base64 转换和原生加载发起在 HAL 的 Promise 微任务中执行，其同步耗时尚未进入 `TaskRunner.maximumAtomicMs`。下一阶段连接 RenderHAL 时需把这些不可抢占调用放入受计时的调度步骤，并记录实测超时；元数据检查可分片不等于所有平台原生操作都可分片。

本阶段完整 `verify_baseline.sh` 与 `verify_sdk_release.sh` 均通过，记录为 `lightweight_images_baseline_20261126.log`、`lightweight_images_release_20261126.log`，编译日志零 `warning:`。新增三项契约在两轮门禁的仓库 Node 12 环境均通过；发布门禁的真实浏览器 `lightweight_images_web_sdk_20261126/summary.json` 为 `passed=true`，其 `lightweight_images/report.json` 四组图像测试也全部通过。专用 Xvfb、浏览器、18765/18768 测试 HTTP 服务已停止，profile 已清理。

`lightweight_images_inputs_20261126.json` 记录 12 个代码/测试文件的受检指纹，完整门禁前后完全一致，本记录仅在门禁后补充结果。`lightweight_images_production_graphs_20261126.json` 确认 Browser/Worker/Mini Program 生产依赖图不含本轮修改的运行时代码；生产仍为 ABI 49，因此既有浏览器回归不能视为新 FramePipeline 已上线。提交、18766 本地服务重建与有限静态资源检查由 `viewer_verify_output/workstation_web/deployment/images-20261126.json` 记录。整体目标仍未完成，下一阶段实施 RenderHAL、完整切面资源准入与原子交接，再进行生产替换及同画质性能验收。

## Phase 2：完整切面与 GPU 资源接入同一管线

`frame_surfaces.js` 是 `FramePipeline` 的方法拆分，所有状态仍属于同一实例；没有增加第二套调度器或资源账本。`stageCut()` 接受经过可信拓扑校验的完整切面，并在启动资源生产器前为整个目标切面预留 GPU 载荷额度。根切面、显示切面、候选切面及尚未取得退役凭证的资源共同计费；共享资源通过所有者集合持有。根与目标即超过字节或句柄容量时明确拒绝；仅旧、新并集超额时先发布已驻留的根切面，再等待旧资源退役。默认至多保留 8 个尚未关闭的计划，避免快速替换把清理任务和元数据无限堆积。

切面规划、准入引用安装、几何准备和取消清理通过现有 `TaskRunner` 分步推进；后台没有“反复扫描全部缓存寻找可退役资源”的轮询。最后一个所有者释放时直接加入有界退役批次。GPU 上传工作区与下载、图像检查及解码共用输入预算。资源生产器只能返回载荷，不能覆盖已经核准的字节数、资源类型或尺寸。图像资源同时获得下载、解码、上传的后续额度；图像租约和原始输入直到上传的 GPU 完成凭证到达才释放，换源不会提前关闭正在使用的 native image。

`WebGLRenderHAL` 仅管理不透明 GL 句柄、上传、绘制与完成凭证，不负责准入。每个有界上传批次统一检查 GL 错误；HTML 图像加载成功不等同于纹理可用。候选上传失败不发布新切面，并保留失败批次的额度直到完成凭证到达。绘制前检查整批句柄与绑定，正常 draw 循环不逐项调用 `getError()`。WebGL2 使用零超时 fence 查询；WebGL1 使用 EXT timer query 的可用状态，依据扩展规范中“先前 GL 状态和 framebuffer 更改已经完成”的条件，而不是读取耗时数值：[EXT_disjoint_timer_query](https://registry.khronos.org/OpenGL/extensions/EXT/EXT_disjoint_timer_query.txt)。查询必须跨实际事件循环轮次；单个 RAF 本身不被当作完成证明。缺少凭证能力、凭证分配失败或等待失败时保留额度，仅在容量压力或销毁时显式执行并计时 `finish()`。这里证明的是提交工作完成和应用资源可以退役，不是驱动立即把物理页归还系统。

上下文丢失使旧 epoch 的句柄失效，排空对应管线所有权；不会在新上下文删除旧 GL 对象。当前测试由捕获所有者在恢复后显式重新提交根/当前切面，尚未实现生产运行时的自动重建。仍有效源的编码响应缓存可以保留，不能把这部分有界缓存误判为 GL 泄漏。

补充的快速恢复测试发现：大量旧引用尚未清理、旧上传回执又在恢复之后到达时，仅检查当前 `surfaceLost` 布尔值会把旧条目标为 resident，新的小切面复用它后可能一直等待。失败复现为 `lightweight_surfaces_restore_regression_20261126.log`。修正为每个 GPU 条目携带创建时的上下文代次；准入不复用旧代次，准备及上传完成回调也必须核对代次。100 个旧资源与只复用末尾一个资源的新切面已通过回归，不能把普通异步恢复测试替代这个重入反例。

图像 HAL 的 Blob 构造、Base64 转换及原生加载发起已移入调用它们的同步步骤，现计入 `TaskRunner.maximumAtomicMs`，原生完成仍异步。确定性测试验证 10 ms 的原子操作会被记录为超时；不会把任务切片宣称为能抢占 native 调用。

本轮专项证据：

- `render_hal_test.js`：上传接受与物理完成分离、失败批次保留、上下文 epoch、GL1 query/GL2 fence、凭证容量、失败凭证不阻塞后续查询及计时 finish 回退。
- `frame_surface_pipeline_test.js`：完整切面准入、原子发布、根桥接、句柄容量不足、失败批次保留、生产器不能扩大上传尺寸、图像源释放与 GPU 租约、取消风暴、恢复重提交及销毁归零。
- `capture_batch_surface.js` 可导出全部原生切面成员，包括屏幕外资源。`lightweight_complete_replay_20261126_2.json` 的 Direct/Worker 回放一致，三个切面分别为 324/400/986 个片段，根切面 16 个；与既有 ABI 的 79/110/450 个根覆盖及可见 draw 的几何仍逐字节相同。完整几何夹具为 30776708 B，SHA-256 `b517137e697f670598b91601c86eefa9bbde8c0e29704b03cb555770afd94827`。
- `lightweight_frame_gl_20261126_3/report.json`：真实 WebGL1/2 × ImageBitmap/HTML 图像池四组通过。986 片段切面与根覆盖共需 1023 个 GPU 资源，在 27611920 B 准入上限内完成根桥接；最终与旧 ABI 可见成员的独立 GL 提交逐像素一致。坏 JPEG 在 ImageBitmap 原生准备或 HTML 图像的 GL 上传边界失败，两种情况都保留原画面；上下文恢复后像素一致。普通交接使用异步凭证；最终销毁每组两次同步 finish，而非逐资源等待。第一轮 `_1` 将有效编码缓存误当作丢失上下文后必须释放的资源，按失败保留；修正测试预期后的 `_2` 通过，`_3` 还验证批量销毁。

这组测试使用冻结完整几何作为外部夹具，布局预处理和独立参考渲染占用另行报告，不计入被测管线的受管额度；它尚不证明实时 Wasm 采样、Worker 拷贝及完整 SDK 的总内存满足预算。四组任务原子步骤最大约 3.0–3.5 ms，有超出 2.5 ms 的记录，不能据此宣布主线程延迟目标达标。HTML 图像池仍是浏览器中的适配器验证，不是 WX 真机验收。GPU 定时、S1–S6 同画质性能、自动恢复、实时 Core/Worker 接入、安全高度查询和生产入口替换仍待后续阶段完成。

当前 RenderHAL 的纹理契约为 RGBA8、LINEAR、CLAMP_TO_EDGE，不生成 mipmap；参考渲染器使用相同采样设置。此处像素一致性不能扩展为所有现有生产采样模式均已完成迁移。

本阶段最终完整门禁为 `lightweight_surfaces_baseline_20261126_2.log` 与 `lightweight_surfaces_release_20261126_2.log`，两者均通过，编译日志零 `warning:`。生产 Web 汇总 `lightweight_surfaces_web_sdk_20261126_2/summary.json` 为 `passed=true`，其中图像专项和新切面专项也均通过。新切面四组 GPU 载荷峰值均为 27607828 B，输入受管额度峰值为 3271161–3695397 B，任务原子步骤最大 3.2–3.5 ms；最后所有受管载荷、GL 资源、任务和帧回调归零，每组销毁两次同步 finish。浏览器/profile、18765/18768 夹具服务和专用 Xvfb 均已清理，Docker 控制面无残留测试容器。

第一轮完整子门禁通过，但运行期间补修了快速恢复竞态，结束时的输入一致性检查按预期拒绝该轮作为最终冻结证据。两文件差异保存在 `lightweight_surfaces_epoch_fix_20261126.json`。第二轮 `lightweight_surfaces_inputs_20261126_2.json` 冻结的 13 个代码/测试文件在完整门禁前后保持一致；本记录只在门禁后补充结果。

`lightweight_surfaces_production_graphs_20261126_2.json` 确认 Browser/Worker/Mini Program 的 156/68/142 个模块依赖图均未引入本阶段的新运行时代码。生产仍为 ABI 49，新管线仍处于隔离集成阶段。提交及 18766 本地服务重建、有限静态请求核验记录于 `viewer_verify_output/workstation_web/deployment/surfaces-20261126.json`。整体重构目标保持未完成，下一阶段连接实时 Core/Worker、捕获租约和自动恢复，再进行生产入口替换。

## Phase 2：实时 CoreFacade 与 Worker 接入

`TerrainCoreFacade` 独占 ABI 50 的数值实例。一次 `exchange()` 合并至多两个记录提交、相机更新、一次有界推进、有限批请求发现、可选完整切面捕获及状态返回。控制任务串行，防止下一次推进使尚未完成的捕获过期；已完成捕获上的采样任务可协作交错执行。`advance: false` 继续读取同一修订的请求游标，不能同时提交新相机或输入。捕获仍受原生三槽上限约束，并有独立的最大 draw 数限制。

捕获结果为不可变元数据及可显式 `retain()/release()` 的租约。几何任务在进入任务队列之前同步持有自己的引用，避免“任务尚未开始就取消，生成器 finally 不执行”导致的泄漏。几何每次采样至多 256 个源顶点；位置映射也分片执行。取消、结果交付失败、内存增长和销毁都经过真实 Wasm 测试。原有同步位置映射只保留为夹具/参考辅助函数，实时准备使用生成器。

Worker 端复用相同执行器。客户端将多个操作合并为至多四项的消息批次；输入只复制所需子视图，不分离调用方的缓冲区或 Node Buffer 池。采样结果以独占 ArrayBuffer 转移，主线程使用共享的不可变布局完成位置映射，避免每个地形片段重复发送布局的 sources/weights。发送、接收后的大元数据冻结、采样和映射进入受计时的 TaskRunner 步骤；平台消息克隆及原生调用仍不可抢占。控制队列、几何队列、单批消息及捕获元数据均有明确数量上限。

Worker job 的 Promise 表示该项工作已经停止使用借用输入或准备额度，发出 cancel 消息本身不会结算。正常销毁先请求停止，Worker 排空执行器、丢弃未发送结果、关闭自己的 TaskRunner 后发送 `stopped`；主线程仍等待本地位置映射任务结束。Worker 加载期间就安装停止监听，避免立即销毁时遗漏 stop。启动失败、清理失败和端点停止失败分别处理，不能把失败的清理包装成成功回执。

浏览器 `Worker.terminate()` 没有 Promise 或退出事件；HTML 的终止算法与 Worker 主循环并行执行，不能据此证明借用工作的物理完成：[HTML Worker 处理模型](https://html.spec.whatwg.org/multipage/workers.html#terminate-a-worker)。本实现先用端点的排空回执证明受管工作已停止，随后终止 Worker；`terminationObservable=false` 保留平台边界。Node 的 `terminate()` Promise 在 exit 事件发生时完成，可作为额外停止凭证：[Node Worker.terminate](https://nodejs.org/download/release/v12.16.0/docs/api/worker_threads.html#worker_threads_worker_terminate)。

已报告错误但仍可响应消息的端点先尝试正常停止，避免过早 terminate 丢弃其清理回执。断链或异常终止若没有排空、exit 或可等待的终止凭证，`destroy()` 明确失败，在途 job 与对应额度保持隔离；迟到的可靠凭证才允许回收。不会通过超时、拒绝 RPC 或 `terminate()` 的 void 返回值伪造字节归零。即使正常关闭，统计仍保留最后的 Wasm 高水位；这些凭证不代表 GC 或操作系统立即收回物理页。

`frame_core.js` 是同一 `FramePipeline` 实例的方法拆分，未增加第二个账本。`exchangeCore(request, records)` 在下载前联合准入全部响应工作区与最坏 Worker 传输后续额度；收到实际响应后才缩小预留。两个记录的批次需要至少两个请求并发槽，较小并发配置必须拆分批次。数值任务通过内部租约借用记录，换源、取消或销毁不会让外部消费者提前释放这些数据。FramePipeline 在 Core/Worker 停止之后才销毁共享 TaskRunner，避免清理所需的本地任务失去调度器。

数值任务的准备 Promise 也接入 GPU 资源生产器。切面取消后，尚在 Worker 或主线程运行的几何准备继续持有工作区与捕获引用；只有实际完成后才释放。上下文丢失清理 GPU 计划时，独立捕获所有者可以保留原生切面，再显式重新提交。本阶段验证了这一恢复链路，生产运行时的自动重建和持续 LOD 调度尚未实现。

新的数值输入入口只将 HTTP 200 当作编码记录。只有 DETAIL 的 HTTP 404 且完整小型 JSON 明确为 `patch_not_found` 才提交“本层局部缺失”；根记录 404、普通 404、鉴权错误均失败，不能推断后代终止。共享缺失响应检查器现在拒绝超过 4096 B 的消息，避免仅解析被截断的合法前缀；同时正确识别带偏移的 DataView。

专项验证：

- `terrain_core_facade_test.js`：真实 Wasm 批量推进、请求发现、三槽捕获、采样与内存增长、取消前/中途引用保护、交付异常与销毁。
- `terrain_core_worker_test.js`：真实 Node Worker 和 Direct 的全部根片段元数据、几何逐字节一致；记录子视图、调用方缓冲保护、四项批次、捕获释放和实际线程退出。
- `terrain_core_worker_receipt_test.js`、`terrain_core_worker_bootstrap_test.js`：迟到结果、取消后的捕获释放、本地映射排空、丢失/拒绝/抛错的停止凭证、浏览器无凭证隔离，以及加载阶段取消与失败清理不得伪造 ACK。
- `frame_core_pipeline_test.js`：输入与后续工作区联合准入、换源时保护借用记录、不可中断传输继续计费、局部 NoData 和无法证明停止时拒绝销毁。
- `verify_lightweight_surface.sh` 的 `LIGHTWEIGHT_CORE_WORKER=1`：本地真实浏览器中，实际 Wasm/Worker → FramePipeline → 图像 HAL → WebGL1/2，并在上下文恢复后从捕获重新准备几何。

`lightweight_live_core_20261126_2/report.json` 四组通过，16 个根片段的像素 SHA-256 均为 `be84cafae7912405894f0d0e64a60ed85ee0204038b8dc8b650d3cb9e6e372c8`，恢复后相同。GPU 载荷峰值均为 873400 B，受管输入峰值为 1732637–2034813 B；Worker 操作批次实际达到四项，排空回执得到验证。另验证了 Worker 开始加载后立即销毁。浏览器、profile 和夹具 HTTP 服务清理已验证。

第一轮 `lightweight_live_core_20261126_1/report.json` 因 1 MiB 无法同时容纳图像准备与上传工作区而正确拒绝，按失败保留。联合额度调整为 2 MiB 后通过，没有改变数据、画质或切面。第二轮任务原子步骤最大 1.6–2.2 ms，只覆盖根切面，不能替代近地全量导航的性能门禁。

上述输入额度尚不包含 Wasm 实例及固定 CPU 布局。根场景中 Wasm 高水位为 16777216 B，共享数值表为 146106 B，测试外部布局为 452064 B；这些单独报告，不能把 2 MiB 输入预算称为完整 SDK 总内存。后续仍需实现可硬约束的 Wasm 容量与静态布局准入、持续请求/LOD 调度、自动恢复、完整导航同画质验证、安全高程语义和生产 ABI 49 替换。本阶段也不构成 WX 真机验收。

最终完整基础与发布门禁分别为 `lightweight_runtime_core_baseline_20261126.log`、`lightweight_runtime_core_release_20261126.log`，全部通过，编译日志零 `warning:`。`lightweight_runtime_core_inputs_20261126.json` 冻结的 21 个代码/测试文件在门禁前后保持一致。本轮文档在门禁后补充结果，不改变受检代码。

最终 Web 汇总 `lightweight_runtime_core_web_sdk_20261126/summary.json` 为 `passed=true`；其中图像、冻结完整切面和实时 Core/Worker 三组专项各四个场景均通过。实时根场景的四组像素仍为上述相同 SHA-256，GPU 峰值 873400 B，输入峰值 1732637–2034813 B。**最终门禁中的任务原子步骤最大为 2.0–4.3 ms，存在超过 2.5 ms 的记录**；不能以之前单独运行的较小数值宣布延迟目标达标，后续还需定位原子步骤并验证完整导航性能。销毁后的管线受管载荷、GPU 句柄、捕获引用、任务与帧回调归零；Wasm 高水位仍按最后快照保留报告。浏览器/profile、夹具服务和专用 Xvfb 已停止，Docker 与进程控制面无测试残留。

`lightweight_runtime_core_production_graphs_20261126.json` 确认 Browser/Worker/Mini Program 依赖图仍为 156/68/142 个模块，本轮进入生产图的只有 `terrain_record.js` 的有界 NoData 解析修正。生产仍使用 ABI 49，新 Core/Worker/FramePipeline 尚未替换入口；完整门禁同时覆盖现有生产路径和私有集成路径，不能混称两者已经完成迁移。提交及 18766 本地服务重建、有限静态请求与进程退出核验记录于 `viewer_verify_output/workstation_web/deployment/runtime-core-20261126.json`。整体目标保持进行中。

## Phase 2：Wasm 容量与共享 CPU 资产归入统一准入

隔离数值 ABI 升为 51，Worker 协议升为 2。固定 Emscripten 3.1.5 构建使用 `IMPORTED_MEMORY=1`，由宿主提供带 `maximum` 的 WebAssembly.Memory。初始值默认 16 MiB、增长上限默认 48 MiB；可配置范围为 16–256 MiB，必须按 64 KiB 页对齐。构建允许的 256 MiB 最大值不再被误当成每个实例的实际配额。宿主和 Wasm 内的增长都受传入内存对象约束，显式 `terra_alloc()` 分配失败返回空指针，释放 malloc 块不被解释为线性内存收缩。固定工具链默认栈为 5 MiB，与新版工具链文档的默认值不同。

必须区分存储预算拒绝、显式 malloc 拒绝和 C++ 容器分配耗尽。当前 Wasm 禁用 C++ 异常，`ABORTING_MALLOC=0` 并不使所有 `operator new` 失败都可恢复；该限制也见 [Emscripten 内存设置说明](https://emscripten.org/docs/tools_reference/settings_reference.html#aborting-malloc)。本轮硬上限测试只证明显式分配拒绝后的上下文可用，不能据此保证任意堆耗尽后仍能继续运行。进入完整导航与生产替换前，还需按同画质工作集标定记录/高程/元数据余量，并验证极限压力下的实例失败隔离和清理。

`FramePipeline.maximumCpuBytes` 默认 64 MiB，包含数值实例完整增长额度、驻留共享 CPU 资产和输入/解码/准备工作区。局部 `maximumInputBytes` 继续限制短期工作；所有入口同时服从剩余总 CPU 容量。CoreFacade 的 `memoryBudget()` 区分增长上限、最后高水位和所有者释放状态。正常销毁才归还数值额度；仅设置 `closed` 或拒绝销毁 Promise 不能证明内存所有权已释放。计数描述受管载荷与保守预留，不是浏览器/Worker/驱动/GC 的物理峰值或即时回收证明。

共享数值表、布局计划和最终布局通过同一实例的 `requestCpuAsset()` 准入，无新增调度器或独立账本。至多 64 个资产条目；每项最多 32 个缓冲区和 32 个依赖。按唯一底层 ArrayBuffer 的完整大小计费，小子视图不能隐藏大 Buffer 池；元数据只允许有界扁平值。不可变内容同键复用，每个消费者持有租约。准备前保留依赖，排队和物理任务取消均不能提前丢弃借用的数组；准备及其必须持有的依赖总量超额时直接拒绝。共享依赖在下游资产仍存活时继续计费。失败或销毁需排空实际准备，缺少 cancel 方法也不能提前结算已经返回的物理 Promise。

`quadrant_mesh.js` 改为先计算精确数量，再一次分配定长数组填充；不再积累随网格增长的 JS 顶点列表、索引列表或 Map，也不在末尾额外 flatten/copy。计划阶段按顶点计入去重标记，构建阶段计入最终数组、原顶点索引表和固定临时多边形余量。每 64 个原 strip 位置让出，退化三角形也消耗工作量。两遍之间输入由依赖租约保持不可变；输出顺序、浮点权重和几何语义保持一致。固定的 8 KiB 临时工作余量是受管准入包络，不能当作 JS 引擎对象开销的物理测量。

完整切面接受 `cpuAssets` 依赖并同步保留内部租约。取消切面后，准备任务与上传完成凭证均到达，才释放计划引用；换源和销毁不会让旧 GPU 上传仍借用的布局提前退出 CPU 计费。`layout_assets.js` 仅组合这些接口，没有后台线程、自己的预算或隐藏缓存。

本阶段定向证据：

- `terrain_core_memory_test.js` 用实际 Wasm 验证 16/24/48 MiB 上限、原生 malloc 和宿主 grow 超限拒绝、旧视图失效、失败后上下文继续可用及高水位保留。注入的平台/path 测试使用真实 WebAssembly 引擎，尚不证明 WXWebAssembly.Memory 在目标小程序设备可用。
- `frame_cpu_assets_test.js` 覆盖网络与资产共同准入、同键共享、完整底层缓冲计费、依赖生命期、计划/构建、物理取消及销毁排空；`frame_surface_pipeline_test.js` 增加布局跨采样与 GPU 上传的保留证明；`frame_core_pipeline_test.js` 验证没有内存释放凭证时继续保留整个数值额度。宿主及仓库 Node 12 均通过定向验证。
- `lightweight_memory_probe_20261126/layout_before.json` 与 `layout_after.json` 的 8 组实际 Wasm 布局逐字节哈希一致。独立面积、绕序、覆盖与非模板 UV 单元测试仍通过。
- `lightweight_core/run.TVFzZ9/verify.log` 的 Native/Wasm ABI 51、Worker 和完整切面回放通过；324/400/986 个片段的成员及几何不变，最大场景的 Wasm 高水位为 28 MiB，小于 48 MiB 硬上限。该回放显式使用较大的记录/高程逻辑缓存，不能据此断言所有默认缓存均已标定。
- `lightweight_cpu_assets_20261126_1/report.json` 的 Direct/Worker × WebGL1/2 四组通过，根场景及恢复后的像素哈希仍为 `be84cafae7912405894f0d0e64a60ed85ee0204038b8dc8b650d3cb9e6e372c8`。CPU 预留峰值为 52662455–52964631 B，其中 Wasm 增长额度 50331648 B、共享表 146106 B、布局 452064 B。GPU 峰值仍为 873400 B；销毁后受管 CPU/GPU 归零，测试浏览器/profile/夹具服务已清理。

上述浏览器定向测试最大原子步骤为 1.7–6.5 ms，仍有超过 2.5 ms 的记录；没有新的主线程延迟达标结论。Wasm 原始产物为 91501 B，SHA-256 `3ebafa92931735da1e0cffc28923cf4a184b428435cd144062a3b7f9c9df1286`。48 MiB Wasm、64 MiB 总 CPU 与独立 GPU 配额仍是待完整导航标定的配置，不能据根场景宣布 96 MiB 平台档位验收。持续 LOD/请求驱动、自动恢复、完整同画质导航、安全高程、生产入口替换和 Phase 3 尚未完成。

本阶段完整 `verify_baseline.sh` 与 `verify_sdk_release.sh` 均通过，日志为 `lightweight_cpu_assets_baseline_20261126.log`、`lightweight_cpu_assets_release_20261126.log`，编译零警告。`lightweight_cpu_assets_inputs_20261126.json` 的 20 个代码/测试指纹在门禁前后完全一致。Web 汇总为 `lightweight_cpu_assets_web_sdk_20261126/summary.json: passed=true`，图像、完整切面及实时 Core/Worker 三项各四组通过。最终实时根场景的 CPU/GPU 峰值与上述定向测试一致，原子步骤最大为 1.6–3.3 ms，仍含超出 2.5 ms 的记录；之前单独运行的 6.5 ms 结果保留，不以更小的一次结果替代。所有测试浏览器、profile、临时服务及专用 Xvfb 已退出，宿主与 Docker 控制面复核无残留。

`lightweight_cpu_assets_production_graphs_20261126.json` 确认 Browser/Worker/Mini Program 仍为 156/68/142 个模块，本阶段没有修改生产可达模块，生产 ABI 49 尚未切换。阶段提交、本地服务重建及有限静态核验记录于 `viewer_verify_output/workstation_web/deployment/cpu-assets-20261126.json`。后续继续实现实例失败隔离、持续 LOD 与自动恢复；本节不作为整体重构完成声明。

## Phase 2–3 公开入口候选版本（2026-11-26）

隔离工作树的 Browser Direct、Browser Worker 和小程序 Direct 已使用同一套相机、数值切面和资源管线。私有数值 ABI 为 52，Worker 协议为 3。相机输入合并过期细化，完整切面就绪后发布。根切面能够先显示，旧切面的最后一个消费者释放资源后会唤醒等待中的相机请求。换源、上下文恢复、暂停和销毁共用同一套资源释放规则。

公开 `queryTerrain` 可以脱离当前画面重建指定位置的 CBDAM 高程。输出包含实测数据层级、采样间距、容量或源数据限制，垂直误差保持未知。近地安全上界使用与数据集 ID、内容版本和地理范围一致的生产方声明。缺少声明时，自动下降保留已接受的近地高度并报告等待状态。离线 EPSG:3857 转换生成北向行序的 EPSG:4326 瓦片，测试校验纬度、接缝和极区填充值。

候选包由 `scripts/stage_lightweight_sdk.js` 原子暂存，浏览器 JS、Worker、两端 Wasm、小程序 Demo 和类型声明归入同一份 SHA-256 清单。入口和包体门禁使用实际发布文件。微信宿主测试在 Chromium 中运行真实 Wasm、WebGL 和已打包小程序代码，模拟 `wx.request`、画布时钟及图片接口。原生微信、iOS 和 Android 的表现需要另行实测。

本次实现保留 ABI 49 的默认产品入口，独立核验候选运行时。程序发布决策使用 B1 北京斜视飞行的相机、视口、两项像素误差及真实地形回放。根场景的输入延迟、程序化测试纹理和离线几何一致性分别记录。

### 发布包与功能验收

- ABI 52 有 23 个 `terra_*` 导出。Wasm 为 115,810 B，小程序运行所需的 minified JS 为 242,101 B，两项合计 357,911 B，比 350 KiB 上限低 489 B。含类型声明和包元数据的小程序 SDK 目录为 381,442 B。Browser、Worker 和小程序包的共同指纹为 `99732e8fa05a81c67e5913f5376fc2324d1b206dc70335aa76c4278784f142dd`。[构建与打包记录](../viewer_verify_output/lightweight_core/run.JOgbfA/verify.log)
- 真实 WebGL1/2 中，发布包的 Browser Direct、Browser Worker、微信模拟宿主共六组球面用例通过。浏览器收到 60 次可信滚轮事件和 1 次指针按下。平面 1k 场景提交 4 个片段。六组根场景后台原子步骤最大值为 3.4–5.9 ms，均超过 2.5 ms 预算。SDK 已实现的暂停、换源、上下文重建、查询和销毁均在用例中执行。[入口回放](../viewer_verify_output/candidate-gates.VwkX8R/web/lightweight_viewer/report.json)
- 北京几何回放的三档闭合切面依次为 324、400、986 个片段，可见片段为 63、94、434 个，成员哈希与冻结值一致。缩紧到 20 MiB 几何池后，GPU 可以只驻留当前视角所需片段，Wasm 保留完整切面。反向时在同一帧提交完整根切面，读回 840,873 个着色像素。此项使用 256 像素根纹理。[可见切面与反向回退](../viewer_verify_output/candidate-gates.VwkX8R/web/lightweight_full_navigation/report.json)
- 工作站执行 `bash scripts/verify_baseline.sh`、`SDK_RELEASE_SKIP_BUILD=1 bash scripts/verify_sdk_release.sh` 和 `bash scripts/verify_lightweight_core.sh` 均通过。基础门禁已实际重编原生组件，编译日志无 `warning:`。六类浏览器专项合计 25 组，测试进程和夹具服务均已退出。候选产品站点的 Browser、Worker、Wasm 三项逐字节摘要与发布包对应。[基础门禁](../viewer_verify_output/candidate-gates.VwkX8R/baseline.log) · [发布门禁](../viewer_verify_output/candidate-gates.VwkX8R/release.log) · [Web 汇总](../viewer_verify_output/candidate-gates.VwkX8R/web/summary.json) · [候选站点清单](../viewer_verify_output/candidate-product.57CL2T/site/assets/release.json)

### B2 同画质复测与替换判断

北京路线固定视口为 1280 × 757、DPR 为 1、地形和影像 SSE 均为 1.25 px。沿用 B1 的 8 秒飞行，所有影像键均返回同一张 256 像素的本地图片。候选版本还请求了原有 4,874 条地形记录以外的 8 个键。限时采集对既有数据上游共发出 10 次请求，收到 5,174 B，最终活动请求和套接字均为零。合并后的 4,882 条记录按摘要校验，两次离线运行均没有缺失键。上游不提供原子数据集版本，复现使用已冻结的响应字节。[采集与清理](../viewer_verify_output/candidate-b2.pcZIZo/suite/capture.json) · [增量记录](../viewer_verify_output/candidate-b2.pcZIZo/suite/records.json)

**现阶段继续开发候选 SDK，暂缓替换默认运行时。** 两次 B2 离线测试均失败。第二次在其他构建和浏览器门禁退出后单独运行，Direct 和 Worker 的相机都到达终点，100 ms 间隔的覆盖采样均为零次空白。两者均未在停止后 1.5 秒内同时达到地形与影像画质。[首次复测](../viewer_verify_output/candidate-b2.BOeAqd/suite/report.json) · [独立复测](../viewer_verify_output/candidate-b2.UMt2eP/suite/report.json)

| 路径 | 独立复测结果 |
|---|---|
| Direct | 初始视角在 30 秒窗口结束时仍在等待 GPU 完成。转向后 9.66 秒报告地形存储容量不足，原生高程池峰值 62,896,608 B，配置为 60 MiB。 |
| Worker | 初始视角的几何误差达到目标，影像报告预算限制。转向后 1.82 秒报告目标视角的可见几何和常驻根几何需要 55,156,456 B，超过 48 MiB 配额 4,824,808 B。 |
| 输入与调度 | 完整发布回归中，61 个可信输入样本的 Input-to-Submit P95 为 36.8 ms。随后使用 B1 的固定 60 Hz 注入器单独复测，984 ms 内注入 60 次滚轮，浏览器收到全部滚轮及 1 次指针按下。输入到应用 P95 为 29.0 ms，输入到绘制提交 P95 为 30.0 ms，提交本身 P95 为 1.6 ms。输入到提交目标为 16.7 ms。B2 独立复测的后台原子步骤最大值为 Direct 11.8 ms、Worker 3.6 ms，预算为 2.5 ms。[独立输入测试](../viewer_verify_output/candidate-viewer.5AfBSM/suite/report.json) |

B1 对照组的 Direct 和 Worker 在飞行后分别用 23.067 秒、19.782 秒达到控制组的画质条件。B2 两组都停在较粗的覆盖层，其帧时和显存不能换算为相同画质的加速比。B2 的影像误差来自保守的投影上界，空间对齐另由校准瓦片检查。

后续首先要把根切面、视角可见几何、新旧高程和暂存空间一起纳入细化准入，并按投影到屏幕的贡献分配影像额度。复测仍使用同一批地形、同一相机和两个 1.25 px 目标。其次要缩短输入到提交和后台原子步骤，测量固定画质及各档默认策略。微信开发者工具、微信真机与 Android/iOS 手机 H5 还需在 S1–S6 上实测画质、内存和帧时。这些验收通过后再切换 Web 与小程序的默认包，清理旧入口。

在可用硬件 WebGL 的工作站上，指定 `WEB_SDK_BROWSER_BIN` 后可离线复现 B2。该命令使用当前通过数值门禁的候选发布包，结果写入已挂载的数据盘。

```bash
LIGHTWEIGHT_FROZEN_NAVIGATION="$PWD/viewer_verify_output/baseline/20261126-b1-navigation-oblique" \
LIGHTWEIGHT_B2_RECORDS="$PWD/viewer_verify_output/candidate-b2.pcZIZo/suite/records.json" \
LIGHTWEIGHT_TEST_TIMEOUT=200 bash scripts/verify_lightweight_surface.sh
```

## 桌面 Web 初版交付（2026-11-28）

工作树 `feature/lightweight-sdk` 的 `751c4b9` 已部署至本机后台服务 `terra-sdk-web-local.service`。Web 发行版本为 `0.1.0`，Web Wasm ABI 为 52，Worker 协议为 3。发行包 ID 为 `8cfaad7217fd9261eb2553e23485458219a6f559647cfbd221607aa097e89ebc`。[发布目标](SDK_LIGHTWEIGHT_V1_RELEASE_TARGET.md#33-放行判定与当前记录)

| 验收项 | 放行证据 |
| --- | --- |
| SDK 与资源边界 | 宿主注入相机时钟。Desktop 使用 384 MiB 总预算，几何配额为 64 MiB，原生高程配额为 80 MiB。原生选择按实际根几何和顶点膨胀估算可用预算，已提交的中间视图可继续细化影像。临时无法驱逐的记录保留到后续视图重试。平台依赖静态检查、Native / Wasm 几何与生命周期契约通过。[轻量核心日志](../viewer_verify_output/lightweight_core/run.T691tG/verify.log) |
| 真实产品页 | 在硬件加速的 Chromium 155 上验证默认 Globe Worker / WebGL2、Planar、Globe Direct 与 WebGL1。北京目的地公共高程查询为 507.98 m。三个 Globe 用例均在 30 秒内提交目的地视图并识别红色影像标记。默认路径还验证普通 404、5xx、真实缺失细节、重试、转投影图源、上下文恢复及恢复后的操作。所有用例销毁后 CPU、GPU 受管字节和在途请求均为零。[逐项报告与画面目录](../viewer_verify_output/web-product-1zetnbpq/report.json) |
| Web 归档 | 浏览器 JS 为 479,004 B，Worker 为 80,315 B，Wasm 为 115,810 B，共 675,129 B，数值 ABI 有 23 个 `terra_*` 导出。空目录接入通过，独立 TypeScript 示例在 6.0.3 的严格模式下通过类型检查。归档大小为 235,333 B，SHA-256 为 `7e201c1a6f6a493699da907e0d1f9db5dd45fa654eb67fc0e3a3e4a141b6c7c7`。[发行清单](../workspace_old/package/release/release_manifest.json) |
| 工程回归 | 基础回归完成构建、SDK、服务、构建器和安装清单核验。工作站默认显示器 `:0` 不可用，余下四项在独立 Xvfb `:196` 上完成。完整 SDK 发布回归在基础回归之后串行执行，通过参考浏览器场景、轻量组件回归、发行包核验和产品页验收。[基础日志](../viewer_verify_output/v1-baseline-final.log) · [四项桌面续验](../viewer_verify_output/v1-baseline-gui.log) · [发布日志](../viewer_verify_output/v1-sdk-release-serial.log) |
| 本机交付 | 重启后台服务后复核三件套和下载归档的摘要。部署后的 Globe 和 Planar 分别在 20、21 个交互采样帧内保持覆盖。测试浏览器与配置目录已清理，本机服务至 49 上游的已建立套接字为零。[本机部署回执](../viewer_verify_output/web-deployment-5mm7bm7e/report.json) |

固定 B2 同画质和 60 Hz 输入性能仍沿用上节实测状态。此次桌面 Web 放行的验收条件见发布目标第三节。
