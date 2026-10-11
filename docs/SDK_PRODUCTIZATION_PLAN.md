# Terra Lightweight SDK Productization Plan

## 当前升级方案（2026-10-11）

本节取代下方早期 V1 计划中的现状、接口兼容和“不支持飞行/纹理渐变”等
约束；下方保留最初范围决策供历史追溯。当前接口以 `sdk/js/api/terra_viewer.d.ts`
和 `miniprogram/SDK_PRODUCT_API.md` 为准，实施及验证证据见 `ARCHITECTURE.md`。
开发阶段直接替换接口，不增加旧接口兼容分支。

### 结论与边界

保留 CBDAM、八根内部影像四叉树、地形到纹理节点的确定性锚定，以及外部
TMS/WMTS 适配。当前主要差距在运行时的工作量控制、结果发布、资源生命周期
和场景验收，不需要另换地形模型或再次重写图源模型。图源适配目前仅支持对齐的
地理坐标网格；不能因此宣称任意 WMTS/Web Mercator 无需重投影即可接入。

架构问题与具体 bug 同时存在。单个失效代次、过期回执、祖先纹理覆盖错误应以
确定性契约修复；输入、计算、上传和显示相互阻塞，则必须改变职责与所有权。
持续增大缓存、降低目标精度或延长收敛超时会隐藏问题，不能作为发布方案。

### 当前已有基础与尚未闭合的机制

| 机制 | 当前实现 | 剩余问题与升级方向 |
| --- | --- | --- |
| 平台边界 | `sdk/js` 为可移植模块；浏览器与小程序各自组合 facade，浏览器入口注入 Worker 创建能力；demo 消费 facade | 小程序依赖图已排除浏览器 Worker 客户端；WebGL renderer 与独立的 MeshOutputPlan 分担提交和交接准入，已移除内部两套 JS 选级回退，但 renderer 仍包含分区和过渡编排；继续按持有者拆分，而非按函数长度拆文件 |
| 输入与计算 | 单一 FrameCoordinator 合并输入；Worker 独立细化；TerrainEpoch 保留正在推进的参数快照 | 外层有预算不等于内部排序、投影、边界扫描均有硬耗时上限；需持久工作游标和可取消检查点 |
| 地形调度 | CBDAM 持久模型、粗化优先和增量优先队列；容量不足时交换低贡献细节，未完成依赖及腾出空间均归细化请求持有 | 已修复进入路径导致的预算分配缺陷；不保证全局最优切面，默认容量下仍存在高空目标误差无法满足的问题，资源同步及请求索引也尚非完全可中断 |
| 网格入口 | 原生、直接 Wasm、Worker 和渲染器统一消费不可变资源；移除整帧数组拼接接口；原生发布先构建临时结果，成功后切换 | ABI 17 保留安全组生产与持久边界证明，增加准备阶段准确 UV 分段采样；基础 GPU 几何与固定交接范围的 CPU/GPU UV 输出已纳入生产前准入；派生模型空间仍需纳管 |
| 地形发布 | 几何就绪与选级进度分离；边界依赖任务独立推进；局部提交后 native/Worker/host 精确持有混合旧、新网格，跨候选仍有效 | 新模型可冻结并替换过时候选，先确认混合显示持有；原生边界证明和按组生产额度已接通。根模型投影采样误差不能单独证明高度质量，粗地形准入仍须与影像解耦；共享边界组及多版本任务依赖尚未闭合 |
| 地表查询 | 实际提交的网格与 UV 分区形成独立查询快照；同一候选内更新、上下文失效与资源退役分别处理 | 查询对应已提交几何，不等于像素可见性或独立 DEM 精度保证；仍需完成导航高程需求及查询资源的完整预算管理 |
| 影像调度 | 统一空间覆盖、可用图像与 UV 分区分离；各根和局部替换组独立调度；细化与粗化均持有固定测量快照，避免追逐持续发布的地形；失败重试保留已可用瓦片 | 根覆盖统计不再作为整屏发布门槛；仍需弱网下的队列公平性、区域错误状态与长期运行验收，不应为了整屏同级浪费远景纹理 |
| 投影测量复用 | 测量记录与完整网格模型分离；精确历史限制为三个视图及 5.25 MiB 数值数据，复用保留 UV 凸包 | 活跃裁剪、合并过程、native 输入和消息副本仍需纳入工作量与内存控制；历史缓存限额不等于活跃测量总量有界 |
| 资源预算 | record、geometry、texture 缓存、GPU 分区、分区输出及 native/Worker/host 位置/UV 数组共用账本；原生唯一分配保留独立子限额；容量不足保留发布并等待变化 | 基础几何与 CPU 生产联合预留，复用 GPU 资源借用保留；原生空闲缓存回收按回执退款，失败结算保留实际残留；派生缓存与临时数组、网络副本和辅助 GL 资源仍未纳管；已计费总量不等于进程内存 |
| GPU 提交 | WebGL2 绘制与上传共用一个在途提交；仅检查完成状态不会重绘，等待期间合并最新视点；新资源仍校验后发布 | 消除了无上传帧的无界绘制队列，但单帧 GPU 成本、宿主长任务及驱动调用仍可造成等待；WebGL1 尚无等效队列保证，需真机延迟验收 |
| 上传工作量 | 几何、分区、影像和辅助资源共享每批字节及对象额度，轮转各阶段；分区生产前联合预留 CPU/GPU 输出，每批上传领取已有额度 | 大于额度的单个不可分割资源独占一批，仍非单次驱动调用的硬耗时上限；单在途批次期间的绘制等待尚待改进 |
| 近地导航 | 可查询已驻留 CBDAM 高程；相机目标支持绝对高程 | 查询命中当前缓存不等于具备独立高程请求和步行碰撞约束；轨道倾斜验收不能代替徒步验收 |
| 验收 | 固定漫游、飞行、斜视轨迹；软件 WebGL、真实 Wasm、桌面基线和有界在线验证 | 覆盖状态和最终截图无法证明全过程无闪烁；仍缺重投影像素连续性、弱网、长期运行及真机基线 |

### 地形与影像交接的联合准入（本轮进展）

ABI 17 的准备阶段准确 UV 采样现已接入运行时；Worker 协议升级为 v12。
`MeshOutputPlan` 位于 `adapters/webgl/`，负责固定交接的纹理空间范围、
借用旧图像、计算分区成本和持有输出额度；`adapters/wasm/prepared_partitions.js`
负责按片段采样 UV、展开三角形条带并运行可续作的准确裁剪成本任务。
平台无关 `MeshFrames` 只调用准备/准入契约，不依赖 WebGL。

生产前先预留采样缓冲区、完整临时 UV、展开索引及 UV 空间块索引的数值空间；成本计算不创建
地形位置、不发布网格，也不将临时数据加入持久缓存。准备计划过期或成员变化时
停止读取。Worker 重建时如尚无索引模板，先预留模板复制额度，并在 native
返回长度后、分配前校验上限。随后将 native/Worker/host 网格、基础 GPU 几何及固定交接范围的
CPU/GPU 分区输出联合预留。整幅目标放不下时沿用原生安全组进行局部试选；
同一网格的一次采样供所有交接单元使用，空间块排除不相交三角形；
相同不可变网格的成本复用，已驻留分区借用保留，避免重复生产。

影像继续细化不能扩大本轮交接前提；已就绪的祖先图像仍可在固定分区内渐变，
完成粗化后下一轮计划合并旧子单元。上传领取既有额度；上传完成的分区在地形
显示回执前仍受保护。取消只释放尚未领取的输出，已经开始的生产/上传持有
自己的额度直至完成或取消回执。换源、暂停和上下文失效沿用现有代次清理。

同时移除 renderer 中按地形片选级与独立 JS frontier 的隐式生产回退。
Web 与小程序由 SDK 统一规划器产生需求，Worker 尚未规划完成时保留显式的
粗覆盖预览；渲染器不再自行决定另一套选级结果。两套旧算法移至
`tests/js/reference/` 作为离线参考，渲染器夹具显式注入它们，不进入分发包。
开发期隐藏的 terrainBoundImagery 切换不再改变 facade 的统一空间规划路径。

这仍不是 P1/P2 全部完成：初始依赖证明、派生模型和部分临时元数据没有完整
预算；固定细分范围的准确定价可能较慢，不可分割大组仍可能超限；持续相机
移动中的取消/继续取舍、弱网公平性和长时间峰值还须场景验证。不能把联合准入
直接等同于工业级平滑。上一增量证据保留在 `prepared_uv_20261011/`，本轮
独立记录在 `viewer_verify_output/mesh_uv_admission_20261011/`。

本轮冻结代码已通过完整 baseline、实际 Wasm/Worker 契约、发布门控、181 项
globe 浏览器检查及 26 项 planar 检查，无编译 warning。小程序核心包 519,446
字节，未放宽 512 KiB 上限。本机 18766 已更新，真实天地图三条各 8 秒轨迹及
Worker 故障恢复通过本轮覆盖/准入检查，测试进程已退出，人工后台服务保留。

在线证据同时明确了下一阶段的不足：漫游/飞行/斜视的相机到提交 P95 分别为
35.1/300.1/50.8ms，交接最大等待为 922/2,639.9/1,285.9ms。虽然抽样空白和
缺失均为零，运动轨迹没有达到影像目标精度；停止后本次只验收到地形版本追上
视点，影像仍在细化。恢复后的截图仍为容量受限的粗覆盖，不能声称纹理收敛或
全过程无闪烁。统一账本峰值接近 168 MiB 上限，也不是进程总内存。因此下一步
应优先解决飞行提交等待、受限容量下的释放/推进和可见精度收敛，随后加入像素
连续性、弱网及真机验收；不以本轮门控通过替代 P0–P4 的退出条件。

### 地形光栅化与飞行等待（后续核查）

同版本一次分段在线采样未发现超过 50ms 的主线程长任务，而飞行高空阶段
提交约 260–395 个地形片，GPU 完成等待显著增长。停止后观察 21.5 秒，影像
达到 1.25px 目标，旧 GPU 缓存及关联 CPU 数组仍可回收。因此此前恢复截图只能
证明该时刻受限，不能据此判定永久死锁；本次也不能证明长期运行无泄漏。

桌面 `opengl_cached_data_renderer::draw_begin` 为 CBDAM 地形设置 CW 正面并
开启背面剔除；Web 先前关闭剔除，还保留已不执行的纹理单元 discard 分支。
本增量按实际 native/Wasm 网格及 UV 分区验证方向后启用地形背面剔除，移除
废弃 shader 分支；大气和覆盖物单独管理光栅状态。它减少不可见面的片元工作，
不改变地形或纹理目标误差，不放开 GPU 在途提交上限。软件 GL 的改进幅度及
剩余瓶颈以修改后的轨迹证据为准，不能假定开启剔除就满足工业级帧率。

完整 baseline、发布门控、183 项 globe 及 26 项 planar 检查通过，本机 18766
已更新，测试清理已核验。同一冻结场景交替比较旧/新路径，各 12 帧均提交
391 次绘制，完成耗时中位数由 374.35ms 降至 323.45ms，约减少 13.6%；约
112.5 万像素中仅 2 个变化。此结果只证明本机软件 GL 的光栅化收益。

在线漫游/飞行/斜视 P95 为 82.6/242.5/139.7ms，不能称为全面改善：场景间
发布数量及绘制负载不同，斜视阶段长时间处于 meshCapacityBlocked，8 秒内
没有完成地形发布，随后仍有 111 片几何待上传。停止约 15.7 秒达到影像目标
也不能替代运动中持续推进。下一阶段必须处理高空几何工作量及生产额度受限
时的地形前进条件，P1/P2 场景退出条件仍未通过。完整证据位于
`viewer_verify_output/terrain_facing_20261011/`。

### 候选交接的预留冲突（后续修复）

独立在线诊断定位到一种假容量不足：账本仅占约 46 MB／176 MB，后继生产约需
0.4 MB，仍被基础 GPU 目的空间拒绝。原因是旧候选暂停上传后仍持有队列里的
目的预留；后继复用同一不可变网格时再次申请该键，缓存按排他生产契约拒绝。
之前仅在后继失败后的清理阶段释放它们，导致本可进行的粗化/替换反复停顿。
这是跨 CPU 持有回执、候选退出与 GPU 准入的时序 bug，并非目标精度过高。

现在将冻结、退出和解冻分成明确的三个动作。冻结仍保留原候选；实际混合显示
经 native/Worker/host 确认持有、旧候选丢弃后，渲染器立即切到这份混合显示，
取消尚未提交的几何/UV 工作并释放多余锁定，然后才允许后继生产申请。已经
提交 GPU 或正在执行的 UV 工作仍持有输入与额度，收到完成/取消回执才释放。
后继失败时恢复的只能是已确认显示；持有确认失败则继续原候选，不提前退役。

首次在线复验确认运动中交接恢复推进，但停止后仍有新计划重复申请尚在上传的
同键目的空间。因此联合准入进一步允许借用已有不可变目的预留：不重复分配，
不启动第二个上传者；原生产者提交时，将借用原子转为驻留持有，直至后继接管。
原生产取消、换源、尺寸变化或上下文清理会使借用失效，后继不能据此发布；后继
放弃则只释放借用，不取消原生产者。普通可变缓存替换仍不能当作不可变复用。

确定性回归覆盖队列与在途复用、完成到驻留的持有转移、取消/失效及零残留。
真实浏览器继续校验混合画面像素与上下文恢复。首次证据保留在
`viewer_verify_output/candidate_retirement_20261011/`，完整修复证据位于
`viewer_verify_output/candidate_handoff_20261011/`。

目的借用版本的 4 秒快速缩放门控暴露了另一处推进缺口，失败证据保留在
`candidate_destination_20261011/`：纹理最后一帧完成渐变时，地形切换检查已在
帧首执行，帧尾却因渐变数归零不再请求渲染。如果没有其他异步事件，新地形
会停留在等待过渡状态。已补上有待交接地形时的单次完成唤醒；离线测试关闭
无关缓存唤醒即可稳定复现原错误，修复后无需持续强制绘制即可接管。验收时限
保持 4 秒，不以延长等待隐藏漏唤醒。
此修复不增加预算、不降低精度，也不代表共享边界大组、整体未呈现工作量及
软件 GL 绘制等待已解决；P1/P2 的完整场景退出条件仍待核验。

本轮最终 baseline（复用未变更的 CMake 主构建）、SDK 发布、184 项 globe
和 26 项 planar 浏览器检查通过，无编译 warning；原有 4 秒快速缩放门控通过。
本机 18766 已更新，浏览器/Worker/Wasm 资产与当前构建一致，临时测试资源已清理。
核心包 520,030 字节，保持 512 KiB 限额；Wasm ABI 17 及二进制未改变。

最终真实数据轨迹及停止观察没有记录到目的空间、网格传输或网格准入拒绝；
漫游/飞行/斜视分别发布 12/6/10 次，抽样空白、缺失和生产容量阻塞均为零。
相机到提交 P95 为 52.5/68.5/41.5ms；本次飞行最大 201 次绘制，负载与此前
不同，不能作为受控性能对照。停止约 21.14 秒后影像达到 1.249px，但地形仍
报告 terrain-budget，整体 ready=false。账本峰值 176,160,059／176,160,768
字节也只覆盖已纳管分配。因此本轮解决交接缺陷，尚未满足工业级帧率、地形
精度与全量内存管理目标；下一阶段应依据实际工作量和地形受限原因继续推进。

### 有限地形预算中的细节交换（后续修复）

停止后的 `terrain-budget` 有两种原因，需要分开处理。当前地形 GPU 工作预算
最多 16 MiB，64 维片段的位置和 UV 共 42,900 字节，约容纳 391 片（包含
16 片持久根覆盖）。1280×879、45° 视场的离线全球视角，在 1.25px 目标下
需要约 559–581 片，因而真实容量限制仍存在，不能仅靠调度修复消除。

另一方面，原生调度只有“低于目标的 0.75 倍再粗化”及缩小容量时的回收，
预算已满时不会用低贡献细节交换更急迫的细节；依赖细化又被保护到整个视图
结束。这让相同终点受进入路径影响：196 片预算下，斜视进入后的最大地形
投影采样误差达到 9.56px，而冷启动同一视点为 2.55px。这是有界调度的
系统性缺口，不是图源适配或纹理下载错误。桌面已有持久模型、优先队列和
粗化优先的设计值得保留，但不能把其容量策略直接当成移动端的预算保证。

现在容量不足时按当前投影误差选择可合法粗化的 CBDAM 依赖闭包，仅当粗化
代价低于细化请求误差的 0.75 倍才交换。请求拥有未完成依赖的保护，完成、
失效或视点变化后释放；粗化腾出的空间也归该请求使用，避免刚粗化的区域
马上重新细化占回额度。每轮拓扑及优先级预算继续生效；时钟用尽不能被标为
“已稳定受限”，回收扫描保留游标。目标误差、内存额度和渲染交接契约均不放宽。

确定性回归覆盖四条进入路径、64/196 片预算、三次往返、每轮一次拓扑变化和
三次优先级更新、数据延迟/失败/恢复及稳定后的零变化。相同离线比较中，
196 片预算下五条路径的最大误差收敛到 2.55–2.65px；391 片下仍约
1.50–1.61px，真实受限状态不应被隐藏。这里的误差是地形投影采样尺度，
不是独立 DEM 高程残差，也不是影像像素误差。证据独立记录在
`viewer_verify_output/terrain_budget_20261011/`。

这项改动只补齐预算中的细节重新分配。原生资源同步和请求索引仍有按模型
规模执行的工作，尚未全部做到可中断的硬耗时上限；默认预算下的高空工作量、
软件 GL 单帧成本、派生内存和真实徒步能力仍须按 P0–P4 继续推进。

本轮完整 CMake/桌面 baseline、SDK 发布、184 项 globe（192.688 秒）及
26 项 planar（1.088 秒）浏览器检查通过，无编译 warning。Wasm 已重新构建
为 188,174 字节，ABI 保持 17；核心包 522,653 字节，距离 512 KiB 上限仅
1,635 字节，后续分发扩展必须继续控制体积。本机 18766 资产与构建一致，
后台服务 active、linger=yes；测试浏览器、容器、临时显示和自动化均已退出。

真实天地图的漫游/飞行/斜视抽样空白及缺失为零，没有记录到目的空间、传输或
网格准入拒绝，分别完成 16/5/13 次地形发布。相机到提交 P95 为
42.0/94.9/47.4ms，不能据不同完成负载宣称相较上一轮整体提速。停止约
15.07 秒后影像误差 1.147px，地形仍为 terrain-budget、整体 ready=false。
账本峰值 176,158,810／176,160,768 字节且没有超账；它仍不包含所有进程内存。
当前结果证明预算交换可用且未破坏既有工程门控，尚未达到工业级场景退出条件。

### 连续地形条带与无效图元开销（后续修复）

高空工作量还包含一项独立的实现差异：桌面的
`opengl_cached_data_renderer::create_vbo_indices` 将 CBDAM 三角形列表送入
SL stripifier，再拼接连续条带。SDK 原先对每个三角形单独进行退化拼接，
64 维片段虽然只有 4,096 个有效三角形，却需要 24,573 个索引，产生
20,475 个退化图元。背面剔除不能消除这部分索引和图元装配成本。

SDK 现在利用确定的三角格网逐行生成连续条带，仅在行间连接。64 维片段为
4,413 个索引、315 个退化图元，索引数减少约 82%；顶点、有效三角形、
对角线、边界和顺时针绕序全部保留，16 MiB 网格预算及目标误差没有改变。
生成复杂度仍为 O(d²)，无需引入桌面的通用 stripifier 依赖。C ABI 仍输出
共享 uint16 条带及实际 draw count，不增加新渲染分支或旧布局兼容路径。

回归使用独立的 CBDAM 三角形列表验证 1–360 维中的多组尺寸，包括奇偶维度
及 16 位索引上限；对比全部有向三角形集合，检查遗漏、重复、对角线和绕序。
索引哈希只用于 native/Wasm 一致性，不作为应用可依赖的固定遍历顺序。

同一冻结画面交替旧/新索引、每种预热后测量 12 帧：总绘制均为 391 次，
其中 353 次使用基础条带、38 次使用既有影像分区。条带索引提交量从每帧
8,674,269 降至 1,557,789；完成耗时中位数从 346.50ms 降至 294.65ms，
约减少 15%。1,125,120 个像素中仅 341 个相差 1 个色阶，没有更大差异；
主线程提交中位数约 6.65/6.85ms，不据此声称 CPU 提交提速。证据位于
`viewer_verify_output/terrain_strip_20261011/`，测试资源已清理。

这是本机软件 GL 上的受控结果，不是目标设备帧率承诺。它没有减少实际
地形顶点、解决容量下的目标精度或覆盖 P3 徒步能力；高空几何和派生内存
仍需进一步优化，P0–P4 的退出条件仍保留。

本轮完整 CMake/桌面 baseline、SDK 发布、184 项 globe（209.351 秒）和
26 项 planar（1.143 秒）浏览器检查通过，无编译 warning。Wasm 为
188,118 字节、ABI 17；核心包为 522,597 字节，保持 512 KiB 上限。
本机 18766 已重建并核对资源，人工后台服务继续运行，测试资源全部退出。

最终在线漫游/飞行/斜视分别发布 16/8/12 次地形，抽样空白及缺失为零，
没有目的空间、传输或网格准入拒绝。相机到提交 P95 为 56.2/172.9/37.5ms；
本轮飞行 P95 比上一轮 94.9ms 更高，完成发布数也从 5 增至 8，不能据此
宣称在线整体提速，也不能用受控条带收益代替飞行验收。GPU 等待的 P95 为
144.7ms，仍须处理整条发布、上传、绘制链的等待，并补齐可重复的场景工作量
对照。停止约 18.45 秒后影像误差为 1.242px，地形仍 terrain-budget、
整体 ready=false。已纳管内存峰值 176,159,529／176,160,768 字节，无超账，
未纳管分配仍另计。下一阶段不能继续以最终有覆盖代替运动中的时延及精度要求。

### 场景起终点与统计范围（验收修正）

旧场景工具设置起点后立即重置统计并运动，继承的模型、上传和绘制工作会混入
运动时延；结束后先恢复原视点，外部工具随后观察的是恢复位置，而非轨迹终点。
因此此前“停止后收敛”记录只能说明被观察位置的状态，不能证明飞行终点收敛，
不同轮次的在线 P95 也不能直接用来判断调度优化效果。

Web demo 的 v3 证据现在分为起点准备、运动、终点收敛三个阶段。起终点各限
30 秒，必须连续 250ms 观察到当前视点已呈现、影像达到目标、地形请求和
准备工作为空、交接完成、UV 队列为空且 GPU 与帧调度工作已排空。满足起点
条件后才重置运动统计；观察实际终点后才恢复原视点。准备超时就停止，不继续
生成受污染的运动统计。稳定但受地形容量限制的状态保留 `targetReady=false`
和限制原因，不能因工作排空而声称地形精度达标。

报告保留各阶段的有界状态采样、等待原因、实际端点和失败阶段。demo 显示当前
阶段，超时/取消后恢复控制并允许下载失败报告。离线测试覆盖残留 GPU/模型
工作、过期视点、三阶段取消、时钟停滞、配置变化和终点超时，检查所有定时器、
帧回调及监听器均释放。时序 P95 仍来自有界最近样本窗口，须连同 `count` /
`windowCount` 解读；在线数据和保留缓存也仍然变化。这是验收口径修正，尚非
固定数据、固定完成工作量的可重复性能基准。

两次有界线上诊断均暴露起点在 30 秒内不能稳定的问题，失败证据位于
`viewer_verify_output/navigation_phases_20261011/`。进度采样中固定相机的
模型版本持续前进，每轮影像测量和交接约消耗数秒，累计拖慢准备；不能把它
称为已证明的永久死锁。下一步需分离地形可呈现覆盖与精细影像准备的串行成本，
按不可变模型/视点记录发布、测量、上传和接管耗时，再用固定数据对照验证。
本轮不放宽 30 秒条件，也不以调整误差或容量掩盖仍未通过的场景要求。

完整 CMake/桌面 baseline（复用未变的主构建）、阶段工具回归及 26 项 planar
检查通过，无编译 warning；Web 发布门控在 149 项通过后于重置画面读取超时。
当时覆盖完整，但影像受纹理预算限制为 1.576px，未达 1.25px；该失败发生在
新场景工具执行前，证据独立保留，不能将本轮称为发布门控全部通过。SDK/Wasm
实现和 ABI 17 二进制没有改变，本轮只修正验证流程与证据口径。

本机 18766 已重建并核对六项脚本/二进制资源。部署后漫游准备 24.77 秒、
运动 8.00 秒、终点收敛 9.16 秒，起终点均达到请求精度，抽样空白/缺失为零。
飞行准备 30.09 秒后失败：目标计划本身因纹理预算为 1.385px，实际显示仍
有 70 次粗回退、误差 243.20px，12 个替换组受容量阻塞。不能仅用目标计划
受限解释如此粗的实际画面；须继续核查替换组前进条件、持有资源与退役回收。
飞行运动和后续斜视未执行，不算通过。失败报告可下载，控制按钮恢复正常；
所有测试进程、容器和临时 profile 已退出，人工后台服务继续运行。

### 从 nav3d/viewer 借鉴什么

桌面的 `terrain_model.cpp` 将 `update_refine` 放入后台循环，取得一份相机与阈值
快照后推进模型；`update_swap_cuts` 单独构建并交换表示。`grid_texture_quadtree.cpp`
维护细化、粗化优先队列及局部堆更新。它们提供的核心经验是：工作不随每次输入
推倒重来，数据准备与呈现解耦，资源和拓扑按依赖有序替换。

SDK 应复用这些原则和 CBDAM 算法约束，而不照搬 Qt 线程、OpenGL 对象共享、
50ms 纹理工作循环或桌面容量。浏览器的 Worker 消息、ImageBitmap 解码、GPU
进程和默认绘图缓冲区具有不同生命周期；移动设备还必须限制峰值内存和后台工作。
桌面基线用于防止算法与数据格式回归，不能用其帧率推算 Web 性能。

源码同时给出了不应直接移植的限制：`grid_texture_quadtree::extract_cut` 的细化
检查耗时与解码次数，粗化却每十次调用集中执行一次，其内部循环没有同等时间
检查；`recompute_heap_priority` 会重建优先队列。桌面的顺畅观感不证明这些循环
具有浏览器要求的最坏耗时界限。SDK 应保留持久拓扑和局部队列更新，给细化、粗化、
优先级重估分别设置可续作游标、变化数额度和取消检查点。

对“按 CBDAM 误差直接准入根模型”的补充核查：桌面与 SDK 的该优先级衡量
投影网格采样间距，并非地形高度残差。离线真实根数据在相机距离约 19,510 km
时仍约为正常阈值的 7.2 倍。因此，严格套用该阈值不能提供普通全球视图的快速
根覆盖；放宽阈值又没有高度质量证明。当前先落实实际显示集合的独立所有权，
再建立有界的过时候选替换和保留细地形的局部发布。根覆盖继续承担缺口兜底，
不能无条件覆盖已显示的细地形，也不能用影像变粗来判定地形已经满足精度。

### 目标职责与数据流

```text
应用 / Web demo
       ↓ 公共 facade、相机、质量/错误状态
FrameCoordinator ── 最新相机 ──→ 渲染提交
       ↓ 合并后的需求                 ↑ 已准备且依赖完备的局部表示
Worker：CBDAM 持久细化 + 影像覆盖规划 → PresentationManager
       ↓ 资源需求                      ↓ 回执 / 退役
ResourceScheduler → 获取 → 解码 → 上传 → ResourceLedger
       ↓ 外部请求适配                   ↑ 所有持有者与预留
现有地形服务 / TMS、WMTS 图源
```

- `TerrainModel`：CBDAM 拓扑、持久优先队列、选级快照、有限变化集；不调用渲染器。
- `ImageryPlanner`：内部节点的目标覆盖和屏幕误差；外部资源身份通过 adapter 绑定。
  不强制下载根到叶的全部层级；优先满足覆盖缺口及近期可完成的替换组。
- `ResourceScheduler`：请求、解码、上传分阶段背压；按预计屏幕收益、等待时间和
  需求代次调度。丢弃过期需求不意味着立即释放仍被任务持有的内存。
- `ResourceLedger`：生产前预留、所有权转移、退役及释放统一记账；记录估算值与
  实测值，避免将 Wasm 堆大小、JS 数组和 GPU 纹理相加后重复计数。
- `PresentationManager`：维护 desired/prepared/presented，建立共享边界依赖，
  只提交完整覆盖的局部组；纹理渐变使用已提交的历史，回执后才能解除旧资源锁定。
- `WebGlRenderer`：有限命令提交和上下文生命周期；不决定下载优先级和产品精度。
  WebGL2 使用非阻塞完成检查；能力不足的平台必须明确呈现其性能限制。
- `Diagnostics`：区分 UI CPU、Worker 排队、GPU 等待、网络/解码和可见结果延迟。
  质量状态区分正在细化、预算受限、源分辨率受限、失败与已收敛。

不是先把所有类拆好再修问题。每次拆分必须落实一个所有权或时序契约，并带走对应
测试；不新增只有转发方法的管理器，也不在 demo 中补 SDK 的调度逻辑。

### 三类应用需要不同的保证

| 场景 | 必须保证 | 不能作为验收替代品 |
| --- | --- | --- |
| 大范围飞行 / 快速拉升推进 | 新视野优先获得粗覆盖；旧可见资源保留到替换提交；有限路径预取；过期任务不占满队列；停下后有界收敛 | 始终显示上一帧、只验证最终截图、无限扩大缓存 |
| 山区徒步 / 拉平视角 | 独立眼点与前方高程需求、数据精度状态、相机离地约束、近裁剪和深度精度、近处高精度与远处保守覆盖 | 用目标点高程代替眼点高程、用高空 76° 轨道旋转证明步行可用 |
| 日常缩放平移 | 输入即时合并、CPU 工作让出主线程、有限 GPU 在途工作；局部替换及可反转渐变；快速往返不重复分配 | 调低全局质量目标、禁止交互中更新、仅统计平均 FPS |

纹理“一致”应指相近屏幕贡献区域遵守一致的误差和过渡规则，不能要求整个屏幕
相同瓦片级别。拉平视角下近远尺度悬殊，强制同级既浪费带宽，也容易耗尽资源。

### 实施次序与退出条件

1. **P0，场景证据持续建设**：保留现在的公开 API 轨迹和时序百分位；加入独立高程
   可用后的真正步行轨迹、确定弱网/乱序/失败脚本、重投影连续性和长时间往返。
   记录输入到实际提交、可见粗覆盖时间、目标收敛时间、最老队列年龄、各持有者
   峰值。状态覆盖、像素覆盖和画质收敛分别验收。
2. **P1，先补发布和预算闭环**：在已有局部交接基础上，明确每份资源的持有者；
   让取消、换源、Worker 重建和上下文丢失都能准确释放。逐步解除完整候选帧
   门槛，优先发布无共享边界依赖的区域。退出条件是在仅容纳旧覆盖加一个局部
   替换组的预算下仍能前进，无空洞、超账或永久占用。
3. **P2，消除长任务及上传阻塞**：将昂贵循环拆成持久任务；以数据/容量变化唤醒，
   避免空转；Worker 传增量且背压明确。WebGL2 上传先等零超时 fence 完成再校验，
   绘制与上传共同限制为一个在途提交，完成检查不自行产生重绘。退出条件包括失败重试、暂停、
   上下文恢复和低容量测试，不以取消错误检查或放宽超时代替。
4. **P3，完成场景能力**：建立独立高程需求和精度/置信信息，再实现步行离地与
   前向预取；飞行预取必须受同一预算控制。实测近平面、深度、倾斜采样及渐变，
   保持 terrain/imagery 可独立收敛。
5. **P4，对外发布**：收敛 facade、类型、错误码、质量状态和资源策略；发布独立
   安装消费示例及平台能力说明；完成 Web、Android、iOS/小程序真机长测。

当前目录结构和多项 P1/P2 基础已实现，不能等同 P0–P4 完成。现有自动测试只能
支持工程增量交付；工业级发布仍需评审设备达到持续交互至少 30 FPS、输入两帧内
反映的既定目标，并明确各网络档位的首覆盖/收敛基线及长测峰值。软件 GL 的
百分位不作为真机通过证据，未知的数据精度也不能标为 ready。

每个代码增量都执行完整 baseline、SDK 分发/浏览器门控及受影响组件构建；
本地后台服务 18766 更新后做有界验证并清理测试访问。只从 49 使用既有数据，
不部署到 49；完成的增量正常提交，不执行 preflight。

P1 已增加独立的可发布模型版本及候选替换事务。`advanceTerrain()` 返回准备中
模型的 `modelRevision`，已发布候选保留生成时的版本；可见拓扑、高程内容和
覆盖依赖变化才更新版本。后继只在优先级及高程准备完成后接纳，冻结旧候选的新
提交，确认实际显示集合的持有，撤销候选所有权，再发布后继。延迟回执期间合并
输入，失败遵守重试上限，未变化的模型不会反复替换。渲染器和 Wasm 适配层移除
整帧数组入口，统一消费不可变资源；后续 ABI 11 也移除了原生 C 的拼接数组查询。
对照测试在测试端重建逻辑顺序，继续检查原有 native/Wasm 数据哈希。

ABI 11 的 `maximum_mesh_bytes` 在任何新位置/UV 数组分配前检查整个候选的
所需载荷。缓存、候选和混合显示共享的资源按 ID 只计一次；只有不再被持有、且
后继不需要的缓存可回收。默认原生载荷上限为 64MiB，可由更新预算显式收紧。
容量不足返回独立状态，保留旧输出、版本和回执；runtime 报告 `terrain-memory`
并等待需求、数据或持有关系改变。分配失败也必须保留已发布结果。这个限额只
约束原生位置/UV 数组，不计 Wasm 堆总量、元数据、高程、JS 副本或 GPU 资源。
低于旧覆盖加后继所需空间的额度可能持续受限，不能用此机制代替局部发布和额度协商。
如果 CPU 已撤销候选而后继发布失败，渲染器只恢复已确认持有的混合显示集合；
不能继续提交撤销候选的剩余部分。该集合仍支持相机移动、上下文恢复和后续替换。

Worker 协议 v9：先返回不含新原生数组的计划描述和缺失 ID，主线程在同一账本预留
原生新增载荷及 Worker 与 host 两份位置/UV 数组额度，再准许原生物化、复制和传输；直接 Wasm
路径也先预留再生成。计划 ID 独立于发布序号；取消、模型/高程变化或换源后，
旧授权不能发布新计划。准备和拒绝额度均保留上一份发布结果。每份数组只计费一次，帧退役时仍被 GPU 缓存、地表查询、测量、分区
任务使用的数组继续计费，最后一个借用者释放才归还额度。Worker
终止解除原生及 Worker 份额，不能解除仍被本机显示使用的副本。拒绝准入后保留显示，
通过容量版本变化重新唤醒。该机制限制生产峰值，不保证狭小预算下一定能前进。

ABI 13 在目标完整网格生成前，仅采样旧、新三角片的边界，分段计算可独立替换的
依赖组。Worker v8 先取得共享账本的 `terrain-boundary-work` 工作额度，再计算
分组；工作结束释放临时原生容器后，才申请 Worker/host 数组副本额度和执行物化。
渲染器校验原生证明中的精确资源集合及 Worker 代次，不再在主线程扫描完整网格。
原完整网格算法仅保留为测试参考。该工作额度包含显式容器与保守管理开销，
不等于 Wasm 堆/RSS 的硬上限；事件堆分批建立与处理。最新增量已进一步将同坐标事件、活跃边比较、
依赖合并和最终分组纳入单轮操作数限制；准备/结束及证明复用的元数据工作仍是同步的。
ABI 15 已接入局部组物化：整幅目标无法准入时，选择一个完整安全组，
其余区域继续使用旧资源。该机制的具体边界见下文，尚未满足 P1 全部退出条件。
同一上下文内，前后完整非兜底网格 ID 集合完全相等时，不可变身份已证明几何未变，
直接复用该证明，避免优先级推进中反复计算相同边界；任一 ID 改变或缺失均保留
完整原生边界证明，不能将共享 ID 单独排除而丢失其与变化邻居的依赖。

ABI 14 已将原生位置/UV 载荷纳入共享账本：准备计划、缓存、候选和已显示集合
共享的分配仅计一次，保留 64MiB 原生子限额。额度不足时可请求回收仅缓存持有的
网格；不能回收准备中或显示中的输入，也不能在回执前提前退款。每个成功、失败
及中间回复报告实际原生占用，生成期间保留完整预留，完成后将额度转为驻留并
归还未使用部分。部分失败留下的有效缓存继续计费；违反额度或通信超时则先终止
Worker，再解除其占用。直接 Wasm 遵循相同契约，违规先销毁原生上下文。

ABI 15 / Worker v10 已将局部组接入正常生产路径。完整目标无法通过原生子限额
或共享额度时，按完整边界组尝试混合候选：仅选中组生成新数组，其余区域继续持有
已显示数组；原生、Worker 和 host 的新增载荷在生成前合并预留。候选仍有完整的
资源集合与回执，因此无需引入“缺了一部分数组但已发布”的状态。试选只生成描述；
未选目标不强持有空闲缓存，回收后的资源可以在不变的模型/高程版本下重新生成。
`pendingMeshGroups` 表示未完成的目标组，不能误报整幅目标已就绪；收到显示回执后
继续推进。目标模型版本和实际网格集合身份分离，后者参与渲染复用、影像测量缓存
及跨线程结果校验，防止同版本局部更新继续使用旧影像需求。

真实 CBDAM/Wasm/Worker 契约验证了原生预算只容纳旧覆盖加一个组时的细化与粗化、
共享额度下的局部前进，以及依赖不可拆分时保留旧覆盖并拒绝。平面近零高程夹具
提供独立组，原始山地高程夹具提供不可拆分组；两者均与完整网格边界参考比较。
ABI 16 在 `sdk/frame` 增加完整组证明的复用判定；C ABI 保留最多一份紧凑目标描述
和证明，高程或目标模型变化时失效。继续未完成的同一目标时，只校验实际显示集合
是否由原证明的整组旧侧或新侧组成；已完成的组成为不可变资源身份，其他组沿用
原证明。任意混合、丢失区域或未知资源不能复用，回到正常边界规划。取消和缓存
回收不改变未变目标的资源 ID，历史仅弱引用数组，不妨碍已退役资源回收。

上一版直接 Wasm 紧共享额度用例会在第二组细化时被重复扫描的临时空间阻塞；现在
要求在原额度下最终完成，并断言回执后没有再次运行边界任务。真实 Worker 同样验证
细到粗、粗到细推进及影像需求更新。这不是任意低预算下可推进的保证：目标改变时
的首次边界规划、组描述、原生目标描述恢复仍有同步步骤及自身空间需求。

P1 剩余实施顺序：

1. 缩小首次完整边界扫描的工作空间，利用 CBDAM 拓扑变更做局部依赖更新。
   首次扫描的端点、逐边比较及最终分组现已可续作，并使用按秩合并限制依赖查找；
   它仍需整片临时空间。准备、结束、证明复用与描述恢复尚没有严格耗时上限，
   单轮操作数限制不能等同整个调用链的 CPU 毫秒保证。
2. 补齐组生产前的完整输出链准入。原生、Worker/host 数组和基础 GPU 几何现已
   联合预留，同时检查 GPU 本地缓存和共享额度；复用的 GPU 资源在生产期间借用
   保留，上传重试继续持有额度。完整目标放不下时按完整边界组尝试局部前进。
   固定交接范围的 UV 成本及 CPU/GPU 输出现已进入地形组生产前准入；
   派生模型及临时元数据尚未全部纳管，仍不能承诺任意预算下端到端前进。
3. 纳入未计费的派生数组、临时数据和元数据；共享账本不是 Wasm 堆或进程 RSS 上限。
4. 保留不可分割大组的容量诊断与非空转等待，完成粗地形准入和影像精度的解耦，
   用真实飞行、近地斜视、弱网和长期运行验证退出条件。

共享账本已把 GPU 缓存连带释放的 CPU 借用与分区纳入回收事务；查询、在途任务及
显示持有空间必须收到释放回执后才退款。局部组沿用该规则，失败后有效原生缓存
继续计费；不得假定失败就意味着所有新增分配均已归还。

### 模块重构的具体落点

现有标准目录保留，不再搬迁 CBDAM 与影像模型。Web demo 的相机操作、图源切换、
状态读取已通过 facade；应继续把它作为安装包消费者和固定轨迹测试客户端，
不能在页面增加缓存、选级或特殊延迟。在线测试中的内部故障注入只属于测试驱动。

1. 从 `terra_webgl_renderer.js` 提取表示提交管理：负责局部依赖组、混合显示、
   渐变历史、提交回执和旧版本退役。渲染器接收已批准的绘制表示，仅处理 GL
   对象、上传与提交。优先解除“影像已粗化”参与“地形允许粗化”的判定。
   当前 `projectedViewChange` 用投影密度比的中位数和最大值产生全视图粗化提示；
   这种提示适合调度优先级，不能代替每个区域的覆盖、精度及依赖准入证明。
   飞行和斜视时同屏区域可能同时需要细化与粗化，避免一个局部异常拖住整体。
2. 将 `terra_globe_runtime.js` 中的原生/Worker 桥接、模型推进、请求调度和生命周期
   分离；由一个协调器调度，禁止子模块各自建立竞争的刷新循环。保留版本化消息和
   失败回滚，禁止根据相机代次直接撤销仍用于显示的资源。
3. 为完整任务链声明输入借用、最大输出、临时空间及可续作位置。`CooperativeTask`
   的 4ms 外层检查只能限制两次 `next()` 之间的调度，不能约束一次 `next()` 内的
   大排序、扫描或驱动调用；需要按热点逐一拆开，并测量最长不可中断步骤。
4. 资源调度按覆盖缺口、屏幕误差收益和等待年龄排序，下载、解码、上传共享背压；
   保留一个可完成替换组的空间。不能先把预算全部用于缓存，再等待没有空间的
   后继替换。飞行预取仅使用可撤销的剩余额度。
5. 公共 API 收敛为强类型的状态、质量原因、区域失败、平台能力和资源策略。
   当前 `getState(): object`、字符串事件和 `any` 事件载荷不适合作为最终对外契约。
   demo 已调用的 `camera.flyTo`、`camera.startOrbit` 也尚未进入 `CameraApi` 类型声明；
   安装消费验证须增加真实 TypeScript 应用，防止“demo 可运行，类型契约不可用”。
   独立高程请求应返回数据级别、采样间距和可用状态；未知垂直精度不得由屏幕误差推算。

拉平视角还需单独验证采样与深度：当前影像使用 mipmap 三线性缩小过滤，但未启用
各向异性过滤；这会影响斜视清晰度，却不能解释所有停滞与等待。应按平台能力接入
并用同一驻留瓦片集作画质对照，避免用更多下载掩盖采样问题。球面相机远裁剪采用
保守地形包络，近裁剪随目标距离变化，需验证真实徒步高度下的深度精度、穿地和
山脊连续性；不能只看纹理误差达标。

依赖关系是：观测与可复现轨迹 → 所有权/额度/局部前进 → 有界工作与提交 →
独立高程和导航 → API/真机验收。每个模块拆分必须消除一个明确的所有权或调度
耦合，不能以新增文件数量作为完成指标。

前一阶段工程证据（ABI 16 / Worker v11）：完整 baseline 与发布门控通过，包括
16 项原生基线、28 项 SDK 测试、桌面 viewer/nav3d 和 181 项浏览器检查（197.555s），
编译无 warning。本机 18766 已更新并核对 JS、Worker 与 Wasm。地形生成前现已联合
预留 native/Worker/host 数组和基础 GPU 几何空间，上传重试保留原额度。

集成验证另外暴露并修复了两项进度缺陷：试选后续边界组后，持久目标的过期弱引用
会重复创建同 ID 网格，现优先从原生注册表恢复现存资源；细化测量追逐每次新地形
发布，会使持续平移无法完成影像快照，现与粗化一样完成固定快照后再接新模型。
两者均先由确定性测试重现，再验证修复。视角大跳变的失效规则保留，旧结果不能
标记成当前视点或当前网格的精度。此前两次失败证据与最终通过证据均已保留。

实际天地图漫游、飞行和斜视分别发布 30/6/9 个地形模型，状态采样没有空白或缺图。
61 次物化均验证了 native、Worker、host 与基础 GPU 额度；其中包含 5 次局部组
物化和 1 次持久边界证明复用，GPU 新目标 1,725 个、复用目标借用 3,444 次。
UV 分区的 65 次生产同样具备 CPU/GPU 额度，62 次完成、3 次取消。261 份已管理
载荷样本未超账，最终生产/上传预留为零；账本仍不等同进程或驱动内存上限。

软件 GL 回放输入到提交 P95 为 72.3/175.7/70.6ms，飞行最大值 324.2ms；模型
交接等待最大 2.213s。停止后选级追赶 4.121s，影像另用 10.619s 达到 1.24914px，
地形仍受预算限制。因此本轮不是工业级流畅性或性能提升的验收；不同工作集和
运行条件也不能作因果比较。窗口资源计时有 75 次已知地形 HTTP 错误（诊断含404）、
影像已知错误为零，数据覆盖与真实徒步、弱网、真机长期运行仍需单独验证。

当前小程序核心依赖图为 38 个模块，含 Wasm 共 519,924 字节，距既定 512 KiB
门槛余 4,364 字节。证据位于 `viewer_verify_output/mesh_destinations_20261011/`，
完整实现及局限见 `ARCHITECTURE.md` 的 Base geometry admission before mesh
production 小节。测试浏览器、临时客户端/服务、容器和显示均已清理；本机后台
手工服务保持运行。UV 与派生数据仍未全部纳入地形组前置准入，P0–P4 尚未完成。

---

以下为早期 V1 计划，非当前能力清单。

## 1. Product Definition

平面和 Globe 地形加纹理已经在微信开发者工具中通过可视化验收。下一阶段的目标是把当前验证型 runtime 整理为轻量、稳定、可复用的地形可视化 SDK，而不是建设完整 GIS 引擎。

V1 产品闭环：

- 加载并显示 planar/globe 地形与影像。
- 提供移动端平移、缩放、旋转、倾斜、鸟瞰、指北和 reset。
- 交互过程中无不可控跳变，停止交互后地形和影像逐级收敛。
- 显示一组经纬度 POI 和一条经纬度路线。
- 点击 POI 后向应用返回稳定 ID、坐标和屏幕锚点，由应用展示业务详情。
- 使用同一 SDK facade 支撑 Web 自动化和微信小程序验收。

V1 不包含：

- 通用 GeoJSON source/layer/style 系统。
- SDK 内置历史栈、命名书签、缩略图或 Camera Tour。
- POI 聚合、完整碰撞避让、文字标注和地形深度遮挡。
- 多路线管理、路线拾取、路线跟随、虚线或动画材质。
- 跨日期变更线的完整 GIS 语义。
- 父子纹理 cross-fade、离线地图包和矢量瓦片。
- 任意 HTML 渲染、业务数据请求或隐式 WGS84/GCJ-02 转换。

这些能力只有在出现明确业务场景和性能证据后才进入独立扩展计划。

## 2. Current Baseline

| Area | Current capability | V1 gap |
| --- | --- | --- |
| Camera | C++/C ABI 支持 distance、tilt、yaw 和 Globe target | 缺少原子 ViewState、平面 target、锚点缩放和统一约束 |
| Globe input | 页面每 16 ms 合并拖动、缩放和视角变化 | 平移按 degrees-per-pixel 估算，缺少手势锁定和取消策略 |
| Planar input | 按钮支持 top、zoom、45 度和 reset | 尚无触摸平移、缩放和旋转 |
| Imagery | 请求调度、取消、重试和 LRU | exact tile 未就绪时使用单色 fallback，没有祖先纹理覆盖 |
| Business data | 只有 terrain draw ranges | 无基础 POI、路线、投影和拾取接口 |
| State | runtime state 和 diagnostics | 缺少 camera settle、resource idle 和 feature click 事件 |

nav3d 只作为行为参考：保留相机状态、约束、插值跳转和可序列化视角的思想，不复制 Qt 控件、截图历史、书签服务或旧 OpenGL 代码。

## 3. Lightweight Budgets

以下是 V1 初始门控。Phase 0 必须在 Web、一个支持的 Android 设备和一个支持的 iOS 设备上测量并确认；调整必须单独评审，不能在实现过程中静默放宽。

| Item | V1 budget |
| --- | --- |
| SDK runtime artifacts | 五个核心 JS 文件加 `terra_sdk.wasm` 不超过 512 KiB，应用页面和业务图标不计入 |
| Wasm binary | 继续执行现有 1 MiB 上限 |
| Wasm memory | 最大 64 MiB，不启用线程或 SharedArrayBuffer |
| SDK-managed caches | 默认 record、geometry、texture 合计不超过 40 MiB |
| Interaction frame rate | 评审设备持续交互目标不低于 30 FPS |
| Input latency | 标准触摸输入在两个 animation frame 内反映到画面 |
| POI scale | 最多 256 个已提交 POI；只保证当前视口内基础图标渲染 |
| Route scale | 同时一条路线，最多 2,048 个输入坐标点 |
| Startup/settle | Phase 0 冻结当前 p95，后续不得退化超过 10% |

计划评审时，现有五个核心 JS 文件和 Wasm 合计 167,487 bytes，其中 Wasm 为 86,475 bytes。该数据只用于建立起点，正式证据由构建产物重新生成。

## 4. Target Architecture

```mermaid
flowchart TD
  APP["Mini Program pages and business UI"]
  WX["WeChat adapter: touch and lifecycle"]
  API["TerraViewer facade"]
  INPUT["Host-neutral interaction controller"]
  IO["Resource scheduler and caches"]
  CORE["C ABI / platform-neutral C++ core"]
  RENDER["WebGL terrain and simple overlay renderer"]
  PANEL["WXML business panel"]

  APP --> WX --> API
  API --> INPUT --> CORE
  API --> IO
  CORE --> RENDER
  IO --> RENDER
  API -->|"feature ID and screen anchor"| PANEL
```

C++ 核心继续负责 terrain、camera、LOD、坐标转换和确定性矩阵计算。宿主无关 JavaScript SDK 负责手势状态机、异步资源、基础 POI/路线数据和 WebGL 编排。微信 adapter 只转换平台事件并处理页面生命周期。

V1 不把完整 POI/路线 draw buffers 固化进 C ABI。只在批量投影或地表求交被测试证明需要 native/Wasm 一致性时，增加窄范围批处理函数。

## 5. Responsibility Boundary

| Capability | SDK | Mini Program application |
| --- | --- | --- |
| Touch | 标准输入状态机、阈值、迟滞、帧合并和有限惯性 | 绑定并转发 touch start/move/end/cancel |
| Camera | ViewState、约束、pan/zoom/orbit、预设视角和短动画 | 工具栏、初始业务视角和交互开关 |
| Saved view | ViewState 序列化、校验和恢复 | history/bookmark 栈、名称、缩略图和持久化 |
| Terrain/imagery | LOD、请求优先级、祖先 fallback、缓存和状态事件 | 服务地址、token、网络域名、版权和用户重试入口 |
| POI/route | 坐标校验、投影、基础绘制、POI 拾取和地表采样状态 | 数据获取、业务属性、图标、路线选择和编辑 UI |
| Detail panel | feature click、screen anchor 和 visibility | WXML/自定义组件、内容安全和页面导航 |
| Diagnostics | 结构化状态、错误码、预算和脱敏信息 | 上报策略和用户提示 |

## 6. Camera And Interaction

### 6.1 ViewState

所有相机变化使用一次性提交的 `ViewState`，避免分别更新 target、range、tilt 和 heading 产生中间帧。

```js
{
  schema: 'terra.view-state.v2',
  mode: 'globe',
  target: {
    longitudeDegrees: 116.4074,
    latitudeDegrees: 39.9042,
    heightMeters: 0
  },
  rangeMeters: 1200000,
  headingDegrees: 0,
  tiltDegrees: 45
}
```

平面模式 target 使用 `{ x, y, heightMeters }`。公开约定为 `heading=0` 指北、`tilt=0` 鸟瞰、tilt 增大时视角逐渐拉平。负 tilt 只在内部相机坐标约定中使用；range 是眼点到目标的真实距离。

### 6.2 V1 Camera Interface

```js
viewer.camera.getView()
viewer.camera.setView(view, { animate, durationMs })
viewer.camera.panBy({ xPixels, yPixels })
viewer.camera.zoomBy(scale, { anchor: { x, y } })
viewer.camera.orbitBy({ headingDegrees, tiltDegrees })
viewer.camera.setTilt(tiltDegrees)
viewer.camera.topDown()
viewer.camera.northUp()
viewer.camera.reset()
viewer.camera.cancelAnimation()
```

`panBy` 和锚点 `zoomBy` 使用屏幕射线与 Globe/平面相交计算。SDK 统一约束 target 范围、range、tilt 和相机安全高度。长距离 flight、`fitBounds` 和 Tour 不进入 V1 camera surface；路线适配只提供计算出的推荐 ViewState。

### 6.3 Normalized Input Interface

微信 adapter 将 CSS pixel 和单调时间戳转换为：

```js
viewer.interaction.begin({ pointers, timeMs })
viewer.interaction.update({ pointers, timeMs })
viewer.interaction.end({ pointers, timeMs })
viewer.interaction.cancel()
viewer.interaction.setOptions({ rotateEnabled, tiltEnabled, inertiaEnabled })
```

默认手势：单指平移、双指中心锚点缩放、可选双指旋转、显式 Look 模式倾斜、短按 POI。状态机要求：

- dead zone 区分 tap 和 drag。
- 一次手势锁定 pointer 集合和语义，不中途切换模式。
- 每帧合并输入并限制最大 camera delta。
- 达到边界时丢弃超出量，不累积到后续帧。
- 惯性只在超过速度阈值时启用，并有固定最大持续时间。
- 新触摸立即取消动画和惯性，并以当前相机状态为起点。
- touch cancel、resize 和前后台切换清除所有残留输入。

事件限制为 `interactionstart`、`camerachange`、`interactionend`、`camerasettle` 和 `animationcancel`。应用可在 `camerasettle` 后自行保存 ViewState。

## 7. Terrain And Imagery Continuity

V1 的目标是“始终有可解释覆盖并最终收敛”，不要求父子纹理渐变。

1. 相机变化后保留上一稳定 terrain/texture 内容。
2. exact texture 未就绪时，查找最近可用祖先纹理并重映射 UV。
3. terrain 和 texture 请求按屏幕贡献、中心距离和 LOD 紧迫度排序。
4. exact texture 上传成功后原子替换祖先纹理。
5. 快速往返视角使用短迟滞窗口，避免立即取消仍可能复用的请求。
6. 网络失败继续使用已有祖先纹理，重试不切回单色或空白。

```js
viewer.imagery.setSource({
  id,
  tileScheme,
  minimumLevel,
  maximumLevel,
  attribution,
  resolveTile(tile)
})
```

token 和授权域名由应用注入。SDK 日志只记录 source ID、tile key 和脱敏错误。V1 状态只暴露 `pendingCount`、`failedCount`、`fallbackRatio`、`cacheBytes` 和 `idle`，不建立完整遥测系统。

## 8. POI, Route And Surface Sampling

### 8.1 Narrow V1 Interface

```js
viewer.setPois([
  {
    id: 'poi-1',
    coordinate: [116.4074, 39.9042, 0],
    altitudeMode: 'absolute',
    icon: 'station',
    priority: 10
  }
])
viewer.clearPois()

viewer.setRoute({
  id: 'route-1',
  coordinates: [[116.3, 39.8, 0], [116.5, 40.0, 0]],
  altitudeMode: 'surface',
  color: '#2f7de1',
  widthPixels: 3
})
viewer.clearRoute()
viewer.getRouteView({ paddingPixels: 24 })
```

POI 支持固定图标、锚点、priority、Globe 背面剔除和视锥可见性。V1 不保证标签布局、POI 间碰撞或被山体遮挡时隐藏。相同位置重叠时按 priority 和稳定 ID 排序。

路线支持实线、颜色、透明度、像素宽度和满足当前中国区域场景的 Globe 分段。V1 不提供路线点击、跟随、动画、虚线或全球日期变更线保证。

### 8.2 Height Readiness

`absolute` 直接使用输入高度。`surface` 使用当前已加载 terrain，并显式暴露状态：

```js
viewer.sampleSurface(coordinate)
// { status: 'unavailable' | 'approximate' | 'ready', heightMeters, revision }
```

- `unavailable`：当前没有可用 terrain，POI/路线暂不绘制或使用应用指定 fallback。
- `approximate`：使用父级或较低 LOD，高程可能继续变化。
- `ready`：当前目标 LOD 已满足，但不承诺未来数据版本永不变化。
- terrain refinement 改变 surface 高度时，SDK 更新持有的 POI/路线并发出 `surfacechange`。

这样避免同步 `clamp-to-ground` 隐式返回不稳定值。应用可根据状态显示 loading，不需要重复提交数据。

### 8.3 Picking And UI Bridge

```js
viewer.pickPoi({ x, y })
viewer.project(coordinate)
viewer.on('featureclick', ({ featureId, coordinate, screenPoint }) => {})
viewer.on('featureposition', ({ featureId, screenPoint, visible }) => {})
```

V1 只拾取 POI。点击后应用按 ID 请求业务详情，通过 WXML、自定义组件或受控 `rich-text` 展示。SDK 不接受 HTML，也不负责内容安全、弹窗布局或页面导航。

## 9. Public Facade

```js
const viewer = await TerraViewer.create({
  canvas,
  mode,
  dataset,
  imagery,
  viewport,
  initialView,
  interaction
})

viewer.camera
viewer.interaction
viewer.imagery
viewer.setPois()
viewer.clearPois()
viewer.setRoute()
viewer.clearRoute()
viewer.getRouteView()
viewer.sampleSurface()
viewer.pickPoi()
viewer.project()
viewer.getState()
viewer.on()
viewer.off()
viewer.resize()
viewer.pause()
viewer.resume()
viewer.destroy()
```

`history`、`bookmarks`、`tour`、`sources` 和 `layers` 不出现在 V1 facade。C ABI v1 保持兼容；新增 C ABI 只服务 camera、surface intersection 或批量 projection 的确定性需求，并继续使用 `struct_size` 和版本化结构。

## 10. Delivery Plan

### Phase 0: Freeze Contract And Budgets

- 冻结 ViewState、interaction、imagery、POI、route、surface status 和事件 schema。
- 生成包体、内存、首帧、settle、帧率和输入延迟基线。
- 为现有 planar/globe 相机和纹理选择增加 golden evidence。

Exit：V1 public surface 和预算完成评审；现有可视化及 desktop baseline 不变。

### Phase 1: Camera And Shared Interaction

- 实现原子 ViewState、平面 target、屏幕射线和锚点 pan/zoom。
- 抽离 planar/globe 共用 InteractionController。
- 实现约束、迟滞、有限惯性、取消和 camera settle 事件。
- 小程序页面只保留微信事件转发和工具栏。

Exit：固定触摸序列在 Web 自动化中产生确定 ViewState；快速缩放、切指、边界拖动和 touch cancel 无大范围跳变。

### Phase 2: Ancestor Texture Fallback

- 实现祖先纹理查找、UV 重映射、稳定帧保留和请求优先级。
- 增加请求代次迟滞及精简资源状态。
- 不修改 shader 实现 cross-fade。

Exit：慢网、乱序和失败测试中无空洞或单色闪屏；停止交互后 exact texture 收敛。

### Phase 3: Basic POI And Business Panel Bridge

- 实现受限 POI 数据、批量投影、图标绘制、背面剔除和 POI picking。
- 增加 feature click/position 事件。
- 小程序示例使用 WXML 详情面板，不把业务内容放进 SDK。

Exit：北京固定 POI 可见、可点击并返回正确 ID/坐标；Globe 背面 POI 不响应。

### Phase 4: Single Route And Surface Status

- 实现一条实线路线、基础 Globe 分段和推荐路线 ViewState。
- 实现 `unavailable/approximate/ready` 高程状态和 surfacechange。
- 验证 planar/globe 路线及 terrain refinement 后的稳定更新。

Exit：路线不穿入当前可见地形；LOD 更新不会导致一次性大范围跳变；规模预算通过。

### Phase 5: Release Hardening

- 完成 JavaScript API 文档、TypeScript declarations、错误码、示例和升级说明。
- 验证包体、内存、帧率、输入延迟、context restore 和前后台生命周期。
- 最后执行微信开发者工具、Android 和 iOS 人工验收。

Exit：所有自动门控通过且无编译 warning；人工设备验收只阻塞正式发布声明，不阻塞前序工程实现。

## 11. Regression Gates

| Change | Focused automation | Required regression |
| --- | --- | --- |
| Camera/C ABI | native golden、native/Wasm parity、fixed gesture replay | planar/globe Web captures |
| Interaction JS | pointer state-machine tests、cancel/resize/background tests | planar/globe Mini Program manual check |
| Imagery | ancestor UV、slow network、retry/cancel tests | Web visual convergence |
| POI | projection、stable ordering、backside visibility、picking tests | WXML detail panel check |
| Route/surface | subdivision、height status、refinement tests | planar/globe route capture |
| Release | package size、memory、service/full baseline、zero warnings | DevTools、Android、iOS |

常用门控：

```bash
bash scripts/build_cmake.sh
bash scripts/verify_miniprogram_wasm.sh
bash scripts/verify_planar_web.sh
bash scripts/verify_web_sdk.sh
bash scripts/verify_baseline.sh
bash scripts/verify_globe.sh
```

开发阶段按变更矩阵运行 focused gate；合并 C++/C ABI、renderer 或 release 变更时运行完整门控。只有涉及在线影像时才运行 Tianditu gate。

## 12. Deferred Extensions

以下能力不从 V1 API 预留空对象，也不提前冻结数据结构：

- history、named bookmarks 和 Camera Tour。
- 通用 source/layer/style 与完整 GeoJSON。
- POI label、collision、cluster 和 terrain depth occlusion。
- 多路线、route picking/following、动态材质和全球日期变更线。
- parent/child texture cross-fade。
- 离线包、矢量瓦片、编辑工具和分析能力。

应用现在即可基于 `ViewState` 实现简单书签或历史；只有两个以上应用出现相同需求时，再评审是否进入 SDK 扩展模块。

## 13. Reference Principles

- nav3d 的约束、插值和可序列化相机状态作为行为参考，不复制实现。
- Cesium/Mapbox 的 camera、projection、marker 和 event 分层用于验证接口职责，但不复制其完整 GIS surface。
- 其他小程序 map 组件的 marker、polyline、include-points 和 tap/region-change 模式用于验证移动端基本交互闭环。
