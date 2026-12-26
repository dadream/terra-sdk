# 轻量级 SDK 基本交互体验修复与复测

日期：2026-12-07。范围：Web 首版，Globe / Planar，Direct / Worker。
本次以已经部署并通过平移质量验收的 `482c1365` 为代码基线，
不改变远距离飞行性能里程碑的正式验收目标。

## 1. 问题与统一修复

| 已复现的问题 | 根因 | 修复 |
|---|---|---|
| 缩放修改 range，却几乎不改变实际地物大小；反向缩放不能恢复 | 高程安全限制通过提高 orbit 的 targetHeight 保持眼点高度，实际姿态与用户请求脱节 | 保持 orbit 枢轴，按实际眼点半径反解最小 range；眼模式直接约束真实眼点。显示、拾取和 native 选择使用同一实际姿态。 |
| 局部缩放、yaw、tilt、窗口变化出现整屏 L0 | 旧切面是否可复用取决于少数姿态字段相等，而非地理/投影覆盖 | 统一局部 orbit 重投影；根据世界坐标弦长和双向视锥广相判断重叠，每个真实片段再进行新视锥裁剪。同源完整根切面只补新暴露区域，重置深度后绘制细节。新选择仍需通过版本、资源和覆盖校验。 |
| 非中心滚轮缩放锚点漂移 | 通过旧相机的平移比例近似新缩放 | 保存旧相机的地表射线交点，在新实际相机上重新求交并修正枢轴；约束姿态后也重新校正锚点。保留有效的局部地表采样网格。 |
| 拖动停止、静止约 700 ms 后松手仍向前漂移 | 松手时消费过期速度 | 依据最后移动到释放的真实时间衰减速度，120 ms 后不重播惯性；保留正常连续拖动的释放惯性。 |
| 换源先退化为全球根几何，后恢复原地形 | 永久根切面和当前显示切面绑在一次替换中 | 新源根切面后台就绪并保留引用，新源细节几何可用时一次提交；旧源及其可见纹理保持到交接。按两代资源实际计算峰值，不足时显式报告而不是悄悄丢弃旧细节。界面归属信息跟随已提交源。 |
| Planar 在有 L2 文件时最多拉取 L1，持续处于 precision 等待 | 默认固定几何 level=1 无法提供第二级影像的象限 anchor | 当前支持 0/1/2 的固定 Planar cut 默认选择满足影像拓扑的 level=2（源拥有 L2 时）。真实请求并绑定 L2；源本身达不到目标 SSE 时标为 source-level。显式更低的 anchor 上限导致精度不足时，报告 geometry-anchor-limit。 |
| 转向后的精细影像任务结束，但不再细化 | 独立高程查询交换不返回 stats，覆盖 Worker 的 lastCoreStats；后续 layout quote 读取 sharedBytes 异常 | 每次独立高程交换（含结束）返回实际资源账本；保留本代非取消影像错误，不让后续 terrain settled 抹去失败原因。 |

## 2. Ratman 机制的应用边界

借鉴包围球及实际眼点的反解，而非照搬旧客户端的定时器、缺失高程按零处理或固定 clearance。
对半径 `a=R+H_pivot`、orbit 距离 `d`、倾角 θ，眼点半径满足
`r² = a² + d² + 2ad cos(θ)`。约束目标眼点半径时求真实距离，
不通过改变枢轴高程伪造缩放。

- 有版本匹配的生产者高程声明时，仍可使用声明的全局 / 区域上界。
  全局外壳是未知局部地形时的回退，不是永久的局部缩放地板。
- 当前上游未提供 `content_revision` / `height_safety`。独立高度查询不能用
  粗级 fragment maximum 冒充全部未加载 CBDAM 残差的上界。
  ABI 54 返回一个**已完成的数据终层三角形**的 grid corners 和真实重建最大高度。
  必须到达声明的终层，所有必需输入已有有效回执，不接受请求失败、容量或无效数据。
  对局部三角形按实际 grid plane / barycentric 验证包含关系（包括经度接缝）。
- 终层证据只针对当前数据会话已重建的源表面；不是整球认证，
  也不是对未知高程或任意更细程序化预测的全局上界。
  未知区不授权进一步下降，实际姿态保持限制并报告 requested/accepted eye height 和 pending；
  本次请求超时、失败或被替代时，不伪造海平面或成功。
  待证据到达，仅在请求仍对应当前接受姿态时继续原请求。
  已声明的终层数据之外、强制更细的程序化渲染和无全球最大高程声明的数据，
  不能据此宣称任意地理移动具有完整碰撞安全保证。
- 每个 viewer 仅一个独立高程证明生产者、有限区域缓存，pause/destroy 可取消，
  不为每个鼠标事件打开无限并发查询。图源切换不改变地形数据身份。

## 3. 自动化验收口径

`tests/web_sdk/basic_operations_driver.js` 通过真实 Chromium CDP 鼠标/滚轮/按钮输入，
以及产品换源路径和真实窗口尺寸变化，检查：
- 实际眼点与固定世界点投影缩放，而不只检查 range；
- 缩放互逆、目标点不变高、光标世界锚点误差 ≤2 px；
- 局部输入过程没有仅根几何的提交，也不全丢失原有细影像；GPU 独立像素 witness
  校验中心覆盖、根几何层与源身份，不能用导航 phase 替代画面；
- 静止后释放不启动旧惯性；换源期间根与细节来自同一源、已提交源状态正确；
- Planar 实际绑定并请求源最大 L2，而非单纯声明 settled；
- 每组无测试所有的连续请求、CPU/GPU 资源清零、core drain、浏览器 profile 退出、夹具退出。

入口：

```bash
python3 -B scripts/verify_web_product.py --site <sealed-site> --browser <chromium> --headed \
  --case operations-globe-worker --case operations-globe-direct \
  --case operations-planar-worker --case operations-planar-direct
node tests/js/camera_clearance_test.js
node tests/js/terra_interaction_controller_test.js
node tests/js/terrain_core_worker_test.js <ABI54-wasm>
```

原有 8 组平移回归仍独立保留，隔离影像段明确冻结已经接受的地形姿态和
独立高程查询；联合操作回归保持正常高程约束。像素 readback 的见证帧不作为
正式输入 P95 性能证据。本次基本操作修复不替代之前跨路线、冷暖路径和
B2 / 16.7 ms / 2.5 ms 的正式硬件性能验收。

## 4. 第一轮完整功能候选验收

候选 release `0d09c753ab6143aa9acfc195fd692a3fce831b63f219264fea9f5b4e46d96775`，
ABI 54 / Worker protocol 8，源码与构建证据均保存在已挂载数据盘。

| 模式 | 操作数 | 实际提交帧 | 全根回退 | 像素 witness | 最大锚点误差 | 最大操作完成耗时（不含静止等待） |
|---|---:|---:|---:|---:|---:|---:|
| Globe Direct | 13 | 132 | 0 | 5 | 0.092 px | 730.5 ms |
| Globe Worker | 13 | 133 | 0 | 5 | 0.092 px | 707.8 ms |
| Planar Direct | 12 | 184 | 0 | 4 | 0.137 px | 475.2 ms |
| Planar Worker | 12 | 195 | 0 | 4 | 0.137 px | 491.6 ms |

50 个操作、644 次实际提交全部通过；18 个像素 witness 的中心根几何像素比例均为 0。
无新增地形容量停止、全根桥接或投影回退。北京测试点实际眼高由 14,000 m
缩至 10,920 m（地物间距增加约 28.2%），反向按钮缩放和连续互逆滚轮一致；
静止 700 ms 后释放的移动为零。换源交接保持 detail geometry level 26，
新源根纹理可短暂出现，但不替换为全球根几何。
Planar 源最大 L2 真实获得并绑定，未达到精度的剩余限制明确属于源分辨率。

证据：[第一轮操作与产品回归目录](../../viewer_verify_output/web-product-n69nmsf5)。
每组 case.json 包含实际事件、提交、投影、像素 witness 和清理回执。
上表耗时来自受控离线夹具，部分包含像素 witness，不是严格输入 P95 的硬件认证。

发布三件套：Browser 604,257 B，Worker 87,547 B，Wasm 122,209 B，
合计 814,013 B（794.93 KiB），未放宽 800 KiB 上限；Worker 采用与 Browser
相同的既有安全注释/缩进去除。无序列化地形/TMS 格式改动。

## 5. 真实数据冷高程查询与调度优化

现有 18766 数据代理所服务的 Globe manifest 确实声明 maximum level 30，
未提供 content revision 或全局高程安全元数据。北京测试点
(116.5623, 40.7486) 的真实终层证据为：几何 level 30、实际数据 level 21，
采样高度 507.9079 m，重建源三角形最高 553.703125 m。该点不是全球最大高程声明。

首次完全冷查询的成本不能转移成近地缩放长期阻塞。仅优化独立高程链路：
- 最大四条已知依赖记录的有界并发下载，复用既有 FramePipeline 响应及续步信用，
  空闲请求槽不足时自动减小批次；native session 按固定顺序消费，每条原子步继续 yield。
- 已有足够 frontier 或等待时才回到传输；没有必要为每 64 次扫描支付一次完整 core round trip。
  单继续任务最多 512 小步，不合并为一个大原子 native step。
- 成功的编码输入放回现有受限 LRU、按原资源池逐出；不建立额外无信用缓存。
  同一 source 的邻近三角形共享祖先记录。
- 非飞行下降进入 40 km 高度带时提前预取，不等到 20 km 未知约束实际拦住缩放才开始。

| 测量口径 | 耗时 | 物理记录请求 | 备注 |
|---|---:|---:|---|
| 原始 native 串行全冷 | 4,349.5 ms | 157 | 实际本地代理上游 |
| 原始 native 并发 4 全冷 | 1,284.1 ms | 157 | 相同高度 / 区域，排除调度开销 |
| 完整 SDK FramePipeline 全冷 | 1,720.4 ms | 157 | 含 cooperative task、资源 admission、重建、end receipt |
| 完整 SDK 邻区暖查询 | 340.1 ms | 7 | 150 次现有输入缓存命中，邻区上界 510.671875 m |

这些是有界真实高程诊断，不是渲染帧或 B2 网络回放的正式时延认证。
全冷无生产者包络时仍然需要首次证明；现有数据源的冷保障不能承诺 1 帧。
所有在线诊断只访问当前本地数据代理，未请求影像，客户端/core/HTTP agent 已退出，
控制面试验前后均无上游 socket。详见
[实际 SDK 诊断](../../viewer_verify_output/interaction-repair.jjgAR8Ip/optimized2/live-clearance-result.json)、
[物理并发对照](../../viewer_verify_output/interaction-repair.jjgAR8Ip/parallel-clearance/live-clearance-result.json)、
[退场凭据](../../viewer_verify_output/interaction-repair.jjgAR8Ip/optimized2/live-clearance-receipt.json)。

## 6. 最终交付验收

最终不可变 release `b81b02cc37c6407cc6c042862e47381b1eca51a6c113e0cf2dd72e717fb0b3f7`（ABI 54 / Worker 8）。
完整 Web 回归 19/19：4 组新操作、7 组产品/滚轮、8 组隔离与联合平移。
新操作 50 个、661 次真实提交，18 次独立 GPU 像素见证，
全根回退为 0，最大光标误差 0.137 px；
全部浏览器 profile 已删除、Native 本地夹具 clean exit。
Planar L2 HTTP 200 请求计数为 24。
平移 16 种姿态的收敛耗时 126.5–340.2 ms，
16/16 达到该用例 drawable-frame 口径；
原始 input-to-submit P95 18.1–20.5 ms，
不宣称严格 16.7 ms / 全路线 B2 正式达标。

Native CMake 构建 16/16 CTest，0 编译警告，Web 范围 baseline、产物/安装/地形服务通过。
最终 lightweight core gate 通过（Native/Wasm ABI parity、Direct/Worker、取消/释放、
高程批次、包及独立导航回放）。全 SDK 发布门禁在批次修复后的尝试中，
仍停于已在原始基线复现的非 Web legacy `tests/js/transport_hal_test.js:121`
（Unfunded collector attempted a read / collector allocation failed）；
不将其计为通过，也不放宽此断言。当前首版明确只要求 Web。

Web 三件套合计 815,733 B（796.61 KiB），
仍低于 800 KiB 上限。Wasm SHA-256 `c45e66867861001f55d916828c10d6c624531405e4cbf29a816fe203a27228e2`。
[完整离线报告](../../viewer_verify_output/web-product-qo8tln22/report.json) ·
[验收凭据](../../viewer_verify_output/interaction-repair.jjgAR8Ip/optimized2/acceptance-receipt.json) ·
[核心合同门禁](../../viewer_verify_output/interaction-repair.jjgAR8Ip/optimized2/lightweight-core-gate.log)。
