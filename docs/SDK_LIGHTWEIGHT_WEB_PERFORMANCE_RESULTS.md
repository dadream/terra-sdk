# 桌面 Web 性能测量记录

2026-11-30。本机 18766 已部署 `4c2710f` 的地形批处理和几何准备优化，Web SDK 包为 `fd6f2810…`，包含此前的桌面纹理缓存与快照修复。Native/Wasm 一致性和 350 KiB 发行门槛均通过，同批输入中途改变视图也能恢复到参考拓扑。[构建记录](../viewer_verify_output/lightweight_core/run.Lmbe4O/verify.log) · [中断回归](../tests/js/terrain_navigation_test.js)

十轮验收、运行间波动和联合性能放行条件见[基线方案](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md)。

## 当前判断

### 2026-12-01 京广冷缓存正式验收

- 滚轮状态通知候选 `56ca8019` 首轮三个阶段全部通过，首次拉近 759.0 ms，三段可信输入 P95 为 10.3、5.4、7.9 ms。与同输入、同测试器的上一候选样本相比，截至第三阶段的协调器后台任务从 275 次降到 73 次，相机提交数相近。上一候选四个正式轮次各有超限，已在下一轮等待硬件锁时停止该矩阵，已完成浏览器均清理。落点缓存、帧预算、状态通知和 GPU 围栏已合入同一个地形候选 `dd934b2c`，实际 Wasm 的 Direct、Worker 几何一致性及取消回归通过，包体 358,337 B。三条路线继续复测。[滚轮时序和任务数](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/wheel-observed-state-work-comparison.json) · [旧矩阵记录](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-pending-present-budget-wheel-terrain-worker-cold/runs.jsonl)
- 地形合并包首轮滚轮三个阶段满收敛为 669.1、154.1、172.6 ms，输入 P95 为 5.8、6.1、8.0 ms。全球回程主线程 P99 为 15.46 ms，超过 12 ms 门槛。该显示区间含 5.52 ms 的 V8 增量标记和两个约 2.6 ms 的 DOM 任务，两次 SDK 绘制各约 0.4 ms。[合并包首轮](../viewer_verify_output/performance-W1X-T-ligox5of/measurements.json) · [慢帧任务对照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/integrated-terrain-wheel-first-slow-frames.json)
- 京广热缓存的独立诊断中，广州 519 个、北京 588 个最终网格键均与各自预热完全一致。原数值网格包在准备落点切面时仍驻留 11、131 个网格，落点缓存包 `ff57e4bd` 仍驻留 51、229 个，其中广州无网格命中落点保留规则。后续候选对同一相机的连续精确切面沿用同一个保留名额，避免热重置时占满两个落点名额，正在复测。[两包 GPU 驻留诊断](../viewer_verify_output/web-perf-baseline.5zOtpV/landing-geometry-cache-witness.M1ywtKMZ/comparison.json)
- Blue Marble 高空影像的新矩阵首组冷缓存预热已核验两包的硬件 WebGL2、合成回执与两端参考像素。旧包广州首批细节 221.1 ms、满收敛 491.1 ms，北京 19.2、50.4 ms。候选广州、北京满收敛为 450.2、50.2 ms，双端通过。[Blue Marble 已核验账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-blue-marble-attainable-imagery-worker-hardware/runs.jsonl)
- 瓦片键复用候选 `a669bdf3` 的 49 个冻结计划与对照一致，核心包 358,322 B 通过 350 KiB 门槛。首轮同条件斜视 A/B 的对照、候选满收敛为 449.5、433.1 ms，两轮 249 次航向均赶上下一可绘制帧。候选最长后台单步 4.1 ms，仍超出 2.5 ms 门槛，正在对照堆采样。[斜视冻结计划](../viewer_verify_output/web-perf-baseline.5zOtpV/tile-key-plan-parity.xvASEctk/orbit-tianditu.json) · [候选首轮](../viewer_verify_output/performance-W3-I-q0zsvipm/measurements.json)
- **Blue Marble 高空京广独立影像已固定参考像素。** 冻结归档含 22,765 条响应。离线录制时 GPU 几何全程驻留，测量段未准备新地形。广州和北京实际影像误差为 1.0677、1.1558 px，分别在 482.3、66.6 ms 满收敛，无图源封顶。另一版对照的终点参考色差为零。隔离工作树的旧浏览器脚本漏采该轮硬件合成回执，已换用主线采集脚本并启动新的 Worker 冷、热缓存 A/B。补录浏览器已退出，代理上游连接与受管资源均清零。[离线参考](../viewer_verify_output/performance-W2GB-I-iddl2x6a/measurements.json) · [对照像素](../viewer_verify_output/performance-W2GB-I-ztd5djdx/reference.json) · [补录关闭记录](../viewer_verify_output/performance-W2GB-I-2k4iosap/run.json)
- **京广落点缓存候选 `ff57e4bd` 冷、热缓存首轮均通过。** 冷缓存广州和北京分别为 733.0、666.0 ms，热缓存为 516.6、366.1 ms。热缓存当轮去程仍与数值网格候选接近，返程较该候选前三轮的 500.0–564.0 ms 更快。该包保持原 Wasm 字节，核心为 358,046 B，通过 350 KiB 发行检查。原候选热缓存正式前四轮分别满足双端门槛，继续收集重复性。[冷缓存](../viewer_verify_output/performance-W2G-T-0n9ogagx/measurements.json) · [热缓存](../viewer_verify_output/performance-W2G-T-7zzo3we0/measurements.json)
- 斜视独立追踪在停手后 105.6 ms 捕获 `TerrainScene.build` 的 4.7 ms 单步，其中 4.52 ms 与 V8 年轻代回收重叠。已将地表计划构造中的瓦片键按数值坐标复用，继续核对 49 个冻结计划及斜视实机效果。滚轮候选已跳过无状态监听者且地形版本未变时的后台通知，测试覆盖 185 次空通知、订阅生效和地形版本更新。相机顺序与任务队列回归通过，硬件复测待完成。[斜视慢步](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/owned-ancestor-oblique-slow-steps.json) · [滚轮第三轮](../viewer_verify_output/performance-W1X-T-lz4miclk/measurements.json)
- 滚轮帧尾预算候选首个正式轮次的满收敛为 681.0、167.3 和 172.4 ms，三段输入 P95 均低于 16.7 ms。首次拉近主线程 P99 为 15.61 ms，再次拉近 P95 为 8.70 ms，整轮未过。最忙显示区间含 10.92 ms 的 Chromium 主帧调度任务，SDK 两次提交分别耗时 4.30 和 2.30 ms，对应两个不同的可信输入截止帧。旧帧尾策略矩阵已有三轮超限，已停止该矩阵；已完成样本保留，中断轮的进程和浏览器配置已清理。[新候选首轮](../viewer_verify_output/performance-W1X-T-v_kzkoo0/measurements.json) · [慢帧归因](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/wheel-presentation-aware-first-trial-tail.json) · [旧矩阵中断回执](../viewer_verify_output/performance-W1X-T-gh_6ocpd/run.json)
- 京广地形 Worker 热缓存候选首个正式轮次双端过线，广州、北京满收敛为 516.1 和 564.0 ms，旧包为 166.5 和 200.1 ms。现有参考中，两个终点和永久根的几何并集为 38.73 MiB，任取最多三份已录制在途切面后最大为 51.96 MiB，低于 64 MiB 几何池。新候选在飞行中优先回收临时几何，仍按原上限和完整切面准入，已通过缓存保留、压力回收与资源清理的定向测试，冷、热缓存硬件复测待完成。[候选热缓存首轮](../viewer_verify_output/performance-W2G-T-cwxhswd7/measurements.json) · [几何常驻核算](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/guangzhou-recent-geometry-footprint.json)
- Blue Marble 高空参考的独立三角形采样计算得到广州 1.2494 px、北京 1.2449 px，两端需要 61 和 57 张瓦片，均未触及图源和锚点上限。新归档含 22,703 条响应。采集浏览器已退出，SDK 资源及代理上游连接清零。独立影像回放和参考像素检查尚未完成。[广州精度](../viewer_verify_output/web-perf-baseline.5zOtpV/blue-marble-reference-acquisition.HQHPkNWA/measure-guangzhou-acquired-demand.json) · [北京精度](../viewer_verify_output/web-perf-baseline.5zOtpV/blue-marble-reference-acquisition.HQHPkNWA/measure-beijing-acquired-demand.json) · [采集关闭记录](../viewer_verify_output/performance-W2GB-T-dsmii213/run.json)
- Blue Marble 用封存输入离线重录，两端拓扑摘要和独立精度与采集参考一致，无缺件。滚轮帧尾预算候选第二个正式轮次三个阶段满收敛继续低于 1 秒，首次拉近输入 P95 为 17.9 ms，全球回程主线程 P99 为 12.28 ms，整轮未过。斜视旋转新候选 `f75fb4b1` 满收敛 466.3 ms，249 次航向均赶上下一可绘制帧，后台最长单步 7.1 ms，同轮对照为 3.0 ms，已开始独立慢步追踪。[Blue Marble 离线核验](../viewer_verify_output/performance-W2GB-T-zh8wmzox/run.json) · [滚轮第二轮](../viewer_verify_output/performance-W1X-T-3mx0929w/measurements.json) · [斜视候选](../viewer_verify_output/performance-W3-I-4k2y2aud/measurements.json)
- 京广路线和分项验收工具已进入主工作树。当前测试器对冷缓存正式汇总的复算逐字节一致，36 格计划通过输入与录制回执核对。北京到巴黎仍可作为压力路线。[36 格执行计划](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-qualification-guangzhou.lpgWR9Jf/plan.json)
- 京广地形 Worker 热缓存两组预热均有效。旧包两端满收敛为 83.5–116.5 ms，数值网格候选为 466.0–549.5 ms。首组 A/B 的终态计划提交起点相近，候选计划从发起到完成多耗费约 391–445 ms。候选行程中的几何捕获、上传批次及驱逐也更多。这些是预热样本，正式轮次单独汇总。[热缓存 A/B 账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-numeric-worker-w2g-terrain-worker-warm/runs.jsonl) · [预热分阶段对照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/guangzhou-warm-terrain-conditioning.json)
- 为 Blue Marble 单独选取京广两端 1,200 km 视距、30° 倾角的验证轨迹，独立参考尚待证明该视角能达到 1.25 px。首次录制发现三条未封存地形响应，已通过本机数据代理补录，共封存 22,446 条。采集客户端已退出，上游连接已清零，正在用封存数据重录参考。[首次离线回放](../viewer_verify_output/performance-W2GB-T-5en86p3d/run.json) · [补录关闭记录](../viewer_verify_output/web-perf-baseline.5zOtpV/blue-marble-attainable.MnRoluZ9/upstream-cleanup.json)
- 北京原生滚轮的新帧尾预算候选 `8d70ed0c` 首轮三段全部过线。满收敛分别为 759.8、167.9 和 169.6 ms，输入 P95 分别为 13.1、14.4 和 14.5 ms，后台最长单步分别为 1.0、0.6 和 0.4 ms。已启动与数值网格候选的正式 A/B。独立打包候选 `399d4c15` 将核心从 359,211 B 降到 357,917 B，严格的 350 KiB 检查通过，Web 产物的文件摘要一致。[滚轮首轮硬件](../viewer_verify_output/performance-W1X-T-wr8m_bj5/measurements.json) · [正式 A/B](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-pending-present-budget-wheel-terrain-worker-cold/matrix.json) · [体积合格包](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-compact-release-bundle/release/current/manifest.json)
- 京广 Direct 合并候选 `022cc46a` 常规回放广州 900.7 ms 满收敛，最长单步 2.4 ms。北京 649.8 ms 满收敛，最长单步 3.0 ms，整轮未过。[合并候选京广](../viewer_verify_output/performance-W2G-T-klj68lqp/measurements.json)
- 斜视影像独占绘制计划候选 `e9adb7f9` 在实机 440.8 ms 满收敛，249 次航向零漏帧，最长后台单步 2.6 ms，超限 0.1 ms。同组对照为 462.7 ms 和 2.3 ms。独立堆采样中，计划快照阶段由 27.08 降为 25.14 MB，总采样由 213.57 升至 218.87 MB。已知收益限于计划复制，构造阶段仍占最大份额。[候选硬件](../viewer_verify_output/performance-W3-I-b27s3hsr/measurements.json) · [对照硬件](../viewer_verify_output/performance-W3-I-_fnlpbwq/measurements.json) · [堆采样对照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/owned-surface-draw-allocation-comparison.json)
- 京广地形 Worker 冷缓存候选 `a3e6fa15` 完成两轮预热和十轮正式 A/B，去程、返程均为 10/10，旧对照分别为 8/10 和 10/10。广州满收敛中位数 733.3 ms，最慢 766.4 ms，变异系数 2.42%。北京中位数 715.8 ms，最慢 733.3 ms，变异系数 1.85%。两端最慢后台单步为 1.0、0.9 ms，受管内存上界 268.4 MiB，十轮均核验两段圆弧及终点画质。该候选取得地形分项 1/12，统一发布包仍须通过整套矩阵。热缓存单轮两端已过线，正式 A/B 已启动。[冷缓存正式汇总](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-numeric-worker-w2g-terrain-worker-cold/qualification.final.json) · [热缓存首轮](../viewer_verify_output/performance-W2G-T-38ohzne2/measurements.json)
- 北京滚轮在使用原帧尾预算的两轮预热中，首次近景约在 1,007.3 和 1,003.7 ms 满收敛。相对原候选，最终近景计划的准备起点晚约 244–249 ms，计划准备本身仍耗时约 375–388 ms。新候选仅在有输入、动画或绘制待提交时应用帧尾限制，定向回归已通过，实机待复核。采用原预算的合并候选 `022cc46a` 首次近景仍为 1,004.5 ms。[收敛路径对照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/wheel-wall-budget-convergence-paths.json) · [合并候选滚轮](../viewer_verify_output/performance-W1X-T-528s9y8n/measurements.json)
- 京广地形 Direct 的绘制围栏候选 `62a27322` 在独立探针中，把广州最长 GPU 错误查询由 3.356 ms 降到 0.372 ms。常规回放的广州、北京满收敛为 933.5、632.5 ms，广州后台最长单步仍为 2.7 ms，超过 2.5 ms 门槛。[GPU 探针对照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/guangzhou-direct-fence-query-comparison.json) · [常规回放](../viewer_verify_output/performance-W2G-T-vn0hl54p/measurements.json)
- 斜视影像候选 `e9adb7f9` 在桌面地表管线直接接收独占绘制计划。天地图终态少复制 1,333 个绘制条目和 2,654 个绑定数组，快照与解析的内容摘要一致。天地图和 Blue Marble 各七种斜视冻结计划核对一致。硬件计时与堆采样待复核。[天地图计划对照](../viewer_verify_output/web-perf-baseline.5zOtpV/owned-surface-draw-parity.yEn0ri8i/orbit-tianditu.json) · [Blue Marble 计划对照](../viewer_verify_output/web-perf-baseline.5zOtpV/owned-surface-draw-parity.yEn0ri8i/orbit-blue.json)

- **候选按显示时钟为北京滚轮留出帧尾。** 桌面浏览器的后台工作同时受 SDK 已用时和显示帧已流逝时间约束，隐藏或暂停的帧时钟仍由有界定时器恢复。后台期限、前台占用、恢复和资源释放回归通过。同一冻结轨迹的候选 `54f78a0e` 首轮三段全过，再次近景主线程 P99 从 13.02 降到 4.92 ms，三段输入 P95 为 6.4、11.5、10.2 ms。首次近景满收敛由 762.7 延至 920.6 ms，仍在 1 秒内。对照再次近景的超限帧包含 4.27 ms 的 cppgc 清扫、3.81 ms 的 V8 增量标记和 1.30 ms 的年轻代回收任务。已启动十轮正式 A/B 和同包京广交叉复核。[对照](../viewer_verify_output/performance-W1X-T-8_7bklo0/measurements.json) · [候选](../viewer_verify_output/performance-W1X-T-72_ryoaa/measurements.json) · [慢帧证据](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/numeric-worker-wheel-repeat-tail.json) · [正式矩阵](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-wall-budget-wheel-terrain-worker-cold/matrix.json)
- **Worker 返回的几何元数据可原地冻结。** 在北京滚轮的 19 个冻结捕获中消除 4,618 个绘制行的主线程二次复制和 19 个外层数组的重建，逐行内容、槽位、冻结规则及分批边界一致。十轮本地交替的中位耗时从 0.87 降到 0.63 ms。真实 Wasm 的 Direct / Worker 几何字节、子视图传输和线程退出通过，补齐了捕获冻结中途取消的资源释放测试。候选 `59cc607f` 首轮原生滚轮三段输入与主线程 P99 过线，首次近景 650.6 ms 满收敛，再次近景还出现 6.7 ms 的后台单步，整轮未过。[复制与耗时对照](../viewer_verify_output/web-perf-baseline.5zOtpV/owned-worker-capture-parity.ibTwkY5U/report.json) · [首轮硬件](../viewer_verify_output/performance-W1X-T-ulxvbk7v/measurements.json)
- 显示帧预算候选在京广交叉复核中，广州和北京分别于 799.6、632.4 ms 满收敛，主线程 P99 为 5.88、5.08 ms，两端画质及释放通过。两端最长后台单步为 4.3、2.8 ms，仍超出门槛。滚轮的单轮结果继续在原轨迹单独验收。[京广硬件交叉回放](../viewer_verify_output/performance-W2G-T-r8xf57t0/measurements.json)
- **京广地形冷缓存的 Worker 正式进展和 Direct 单轮。** 网格候选 `a3e6fa15` 的 Worker 正式前八轮两端全过。热缓存补录后首轮两端也过线，广州 516.4 ms、北京 549.3 ms，热缓存归档 23,358 条，采集已退出且上游连接清零。Direct 的有效常规样本在广州 933.2 ms、北京 649.6 ms 满收敛，主线程 P99 为 7.19、6.96 ms。广州后台单步 2.6 ms，超过门槛 0.1 ms。后续独立追踪捕获 3.4 ms 的上传校验，其中约 3.28 ms 位于 GPU 错误查询。已在网格候选上应用等待最新绘制围栏的修复，针对性回归通过，正在构建并离线复测。[Worker 正式账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-numeric-worker-w2g-terrain-worker-cold/runs.jsonl) · [Worker 热缓存](../viewer_verify_output/performance-W2G-T-38ohzne2/measurements.json) · [Direct 常规回放](../viewer_verify_output/performance-W2G-T-g3fbk32u/measurements.json) · [Direct 等待追踪](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/guangzhou-numeric-direct-slow-steps.json)
- **斜视缩小缓存版仍需通过后台门槛。** `24a72ecc` 同条件冷缓存满收敛为 405.2 ms，主线程 P99 8.47 ms，249 次航向零漏帧。后台最长单步 3.1 ms，仍超限。同一次 A/B 的 `82031453` 对照在 424.4 ms 满收敛，最长单步 2.5 ms。独立堆采样中，缩小缓存版的解析阶段为 14.16 MB，介于全量缓存的 15.14 MB 和对照的 13.14 MB 之间，计划快照阶段为 29.26 MB。保持该候选为诊断试验，继续从绘制计划对象的构造和所有权降低重复分配。[缩小缓存版](../viewer_verify_output/performance-W3-I-1jyz5_rt/measurements.json) · [对照](../viewer_verify_output/performance-W3-I-eacd037z/measurements.json) · [三版堆采样](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/repeated-binding-allocation-comparison.json)

- **影像解码 Worker 候选通过七项离线 Web 产品回归。** 独立包、Worker、Direct、WebGL1、平面地图及双图源滚轮均通过。带 Worker 目标检查的五个产品场景销毁后剩余目标为零，七项 CPU/GPU 受管字节和物理在途请求均清零，两个本地数据夹具进程均以 0 退出。[产品回归](../viewer_verify_output/web-product-8ork3ctg/report.json)
- **斜视绘制计划复用非相邻片段的相同绑定。** 只复用当前计划中逐项相同的四个不可变绑定，仍分别验证和解析各计划的资源，渐变和可变输入仍按原有规则处理。北京斜视天地图冻结回放中，终态每个阶段独立的绑定数组数由 2,654 降为 2,255，粗略计划由 940 降为 699，固定反馈计划由 2,012 降为 1,275。七种场景的绘制、资源与解析内容摘要一致，已启动实机对照。[分配计数与内容对照](../viewer_verify_output/web-perf-baseline.5zOtpV/stage-cut-binding-parity.1kOwuCLD/orbit-tianditu.json)
- 首组天地图斜视实机 A/B 中，绑定复用包 `df250a4b` 的满收敛为 424.6 ms，对照 `82031453` 为 423.2 ms。两轮画质通过，249 次航向零漏帧，主线程 P99 为 10.48、11.43 ms，后台最长单步为 4.3、3.5 ms，均超出 2.5 ms 门槛。Blue Marble 同轨迹冻结对照的终态数组每阶段由 2,654 降为 2,360，七种计划的内容摘要一致。已安排独立堆采样量化实际分配。[候选硬件](../viewer_verify_output/performance-W3-I-20jr0xho/measurements.json) · [对照硬件](../viewer_verify_output/performance-W3-I-84g426tk/measurements.json) · [Blue Marble 内容对照](../viewer_verify_output/web-perf-baseline.5zOtpV/stage-cut-binding-parity.1kOwuCLD/orbit-blue.json)
- 两次同脚本斜视堆采样的绘制计划事件分别为 89 和 88 个。绑定复用包的累计采样字节在计划快照阶段为 27.74 MB，对照为 27.08 MB，解析阶段为 15.14 MB，对照为 13.14 MB。数据未显示本次实现能降低浏览器实际分配。后续候选只记录已发生非相邻复用的元组并保留相邻快路径，已过管线、影像解码、渲染及画质单测。第一版在两条滚轮近景、全球回程、京广两端和双源斜视共 49 种冻结计划的绘制快照及解析内容摘要一致。[堆采样](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/stage-cut-binding-allocation-comparison.json) · [滚轮等价性](../viewer_verify_output/web-perf-baseline.5zOtpV/stage-cut-binding-parity.1kOwuCLD/wheel-tianditu.json) · [京广等价性](../viewer_verify_output/web-perf-baseline.5zOtpV/stage-cut-binding-parity.1kOwuCLD/flight-tianditu.json)
- **京广地形 Worker 冷缓存新候选正式前四轮全过。** 对照已完成三轮，其中两轮通过，一轮广州端后台步 4.6 ms 超限。此格继续按原方案完成两轮预热以后的十次正式交替，其他执行模式及缓存条件分别验收。[正式账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-numeric-worker-w2g-terrain-worker-cold/runs.jsonl)
- **京广天地图影像 Worker 冷缓存单轮仍有去程长任务。** `82031453` 的广州首批正确细节为 645.2 ms，满收敛 921.1 ms。抵达后约 101 ms 出现一次 536 ms 主线程长任务，包含 534.9 ms 的后台单步。Chrome 对应 DOM 任务墙钟 536.88 ms，线程 CPU 3.44 ms。北京端 34.4 ms 首批细节、511.8 ms 满收敛，全项通过。两端画质对照及测试资源退出均通过。已启动带 GPU 追踪和线程等待采样的磁盘、临时内存配置对照。[硬件回放](../viewer_verify_output/performance-W2G-I-pro8jo27/measurements.json) · [长任务证据](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/guangzhou-image-worker-long-task.json)
- 京广同包同输入各做一轮磁盘与临时内存浏览器配置诊断，广州满收敛分别为 483.5 和 499.4 ms，北京分别为 499.9 和 499.7 ms。两轮均未重现计时段的半秒等待。浏览器容器、配置和受管资源均已清理。该对照尚不足以确认写盘是否参与原慢任务。[磁盘配置诊断](../viewer_verify_output/performance-W2G-I-_fgiv13o/measurements.json) · [临时内存配置诊断](../viewer_verify_output/performance-W2G-I-heoldzti/measurements.json)
- 只缓存实际重复绑定的候选在七种天地图斜视冻结计划中保持原绘制及解析内容，终态保留 2,255 个解析结果，只有 371 个需进入非相邻复用索引。已启动构建与硬件对照。[冻结内容与索引计数](../viewer_verify_output/web-perf-baseline.5zOtpV/stage-cut-repeated-binding-parity.1w9X0Xuz/orbit-tianditu.json)

- **京广地形新网格 Worker 候选首轮两端全过。** 补齐最后一个北京侧边界响应后，冻结输入共 23,357 条，上游代理连接清零。`a3e6fa15` 冷缓存实机广州 733.3 ms、北京 733.6 ms 满收敛。主线程 P99 为 7.44、5.89 ms，最长后台单步 0.6、1.5 ms。两端拓扑和覆盖匹配，测试资源清零。已在新归档上启动与 `ea5a09ad` 的两轮预热、十轮正式交替。[首轮全过](../viewer_verify_output/performance-W2G-T-j3ob83f2/measurements.json) · [补录回执](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/terrain-numeric-worker-boundary.BrZ1A7n3/receipt.json) · [正式账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-numeric-worker-w2g-terrain-worker-cold/runs.jsonl)
- **斜视影像候选把 Blob 准备与解码移入专用 Worker。** 主线程保留原始输入租约，按实际长度复制后转移，额外副本计入解码预算，主线程通过 ImageBitmap 回执继续原有上传和释放。两条地形入口都能使用该解码路径。首轮硬件 A/B 中，Worker 地形入口的影像满收敛从 428.6 降为 400.4 ms，Direct 从 436.6 降为 422.8 ms。两轮候选的画质参考匹配，249 次航向均零漏帧，后台最长单步仍为 3.7、3.5 ms，超过 2.5 ms 门槛。回执及主线程原生调用诊断单独执行。[Worker 对照](../viewer_verify_output/performance-W3-I-5uc3evu7/measurements.json) · [Worker 候选](../viewer_verify_output/performance-W3-I-4sm7c6i9/measurements.json) · [Direct 对照](../viewer_verify_output/performance-W3-I-0yk1py4h/measurements.json) · [Direct 候选](../viewer_verify_output/performance-W3-I-_0crug9j/measurements.json)
- `82031453` 的独立硬件诊断中，Worker 地形入口收到 476 次影像解码回执，Direct 地形入口收到 488 次。两轮主线程的影像 `Blob` 和 `createImageBitmap()` 调用均为零，最长 `postMessage` 分别为 0.1 和 0.2 ms。两轮 Worker 退出，浏览器配置目录及受管资源均已清理。产品回归已更新两种入口的 Worker 数量和销毁后零目标检查，正在用同包复跑。[Worker 解码回执](../viewer_verify_output/performance-W3-I-645fy27g/image-worker-probe.json) · [Direct 解码回执](../viewer_verify_output/performance-W3-I-6n864g85/image-worker-probe.json)

- **斜视上传校验候选等待最新绘制围栏。** 正常 WebGL2 围栏未完成时保留上传及其资源额度，取消以墙钟期限触发 `getError()` 的行为，保留上下文丢失、退出及围栏故障处理。迟到围栏、重绘换代、完成池满和关闭回归通过。Web 包 `fb24e7fd` 首轮硬件满收敛 431.0 ms，主线程 P99 为 10.56 ms，249 次航向零漏帧，最长后台单步 2.7 ms，超过 2.5 ms 门槛。独立的两份 GPU 追踪各记录 53 次错误查询，最长分别为 15.734 和 0.420 ms。候选诊断的最长后台单步 2.9 ms 来自地表计划构建，其中 2.77 ms 与 V8 年轻代回收重叠。上一个精简绑定校验的候选 `c3fe542a` 同条件最长后台单步从 3.7 降到 2.7 ms，主线程 P99 从 9.62 降到 9.37 ms，分别在 425.3 和 432.3 ms 满收敛，两轮 249 次航向均零漏帧。[绑定校验对照](../viewer_verify_output/performance-W3-I-zvjwy5ck/measurements.json) · [绑定校验候选](../viewer_verify_output/performance-W3-I-09w2cpsc/measurements.json) · [围栏候选](../viewer_verify_output/performance-W3-I-8mee6yhz/measurements.json) · [GPU 追踪](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/signaled-validation-gl-waits.json) · [慢步追踪](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/signaled-validation-background-tail.json)
- **细查解码提交与京广地形帧尾。** 斜视 422.3 ms 慢步落在解码 Promise 的同步执行器，该段执行器占 1,331 个 CPU 采样。全剖面执行器位置计数中，`new Blob` 对应 1,527 个，`createImageBitmap` 对应 6 个，优先验证将二进制准备移离主线程。京广地形失败轮最慢画面包含 14.41 ms 合成任务，线程 CPU 1.49 ms，另一个慢帧叠加了 5.36 ms 的 cppgc 清扫和 4.32 ms 的 V8 标记。相同候选的通过轮也出现回收长帧，全程 P99 降至 7.60 ms，需继续核对尾延迟复现率。[斜视解码位置](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/oblique-blob-profile-attribution.json) · [京广逐帧对照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/w2g-terrain-formal-and-w3-validation-fail-tail.json)
- **京广联合 Blue Marble 完成第一轮源上限往返。** 两批补录二十张 L7 JPEG，输入共 23,696 条。两批代理采集均已退出，18766 的上游连接清零。离线 Worker 冷缓存样本无缺件，广州和北京分别在 1,183.0 和 866.4 ms 达到 L7 源上限，两端拓扑及参考像素匹配，缺口为零，主线程 P99 为 7.86 和 6.83 ms。此轮按源上限统计，14 km 视距仍需保留天地图满收敛与 Blue Marble 可达 1.25 px 视图的独立验收。[补齐回执](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/joint-blue-adjacent.GNukempG/receipt.json) · [连接清理](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/joint-blue-adjacent.GNukempG/proxy-cleanup.json) · [两端硬件计时](../viewer_verify_output/performance-W2G-J-as3vak_1/measurements.json) · [两端参考](../viewer_verify_output/performance-W2G-J-as3vak_1/reference.json)
- **斜视旧包十轮完成，京广地形正式矩阵出现输入缺件。** 斜视天地图 Worker 冷缓存的 `ea5a09ad` 和对照各 1/10 轮全项通过。候选十轮均在 405.3 至 456.0 ms 满收敛，九轮后台单步超限。京广地形中 `ea5a09ad` 四轮一轮通过，三轮广州端超限。对照的第四轮请求了一个未封存地形补丁，工具按输入完整性停止，浏览器及资源已关闭。保留原账本，已补录有效响应，新输入共 23,175 条，代理连接清零，现用于复测将网格准备移入 Worker 的 `a3e6fa15`。[斜视完整账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-feedback-tile-allocation-oblique-imagery-worker-cold/runs.jsonl) · [京广部分账本](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-fixture-ledgers.62d63GzB/formal/W2G-T-tianditu-img-c-worker-cold/runs.jsonl) · [京广缺件记录](../viewer_verify_output/performance-W2G-T-51u5vrst/run.json) · [地形补录回执](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/terrain-formal-worker-miss.EKV0iGTF/receipt.json)
- 围栏候选 `fb24e7fd` 的独立 Web 包通过七项本地产品回归，覆盖独立 SDK、Worker、Direct、WebGL1、平面入口及双图源滚轮。七项浏览器均退出，两套地形夹具进程均以 0 退出。[产品回归报告](../viewer_verify_output/web-product-x5omojmv/report.json)
- 围栏候选的独立斜视分配采样记录了约 220.5 MB 累计分配，其中约 129.2 MB 的栈包含地表计划构建，32.3 MB 包含绘制纹理绑定，16.4 MB 包含祖先纹理查询。调用栈数字可重叠，累计分配与受管内存峰值分别核算。采样结束后已关闭浏览器。[分配调用栈](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/signaled-validation-oblique-heap.json)
- 京广网格 Worker 候选 `a3e6fa15` 首轮暴露 16 个地形缺件。并入联合归档中 61 条经过摘要核对的地形响应，其中涵盖五个缺件，余下 11 个均实取到有效地形字节，封存 23,247 条。候选复跑再遇七个地址，按北京和广州各自的网格位置及坐标偏移补录 109 个邻近响应，均为有效地形字节。新归档共 23,356 条，采集已退出，代理上游连接清零。新归档复跑还发现一个北京侧邻域边界缺件，已关闭测试浏览器及全部运行时资源，该轮计时未进入验收。[首轮缺件](../viewer_verify_output/performance-W2G-T-3cuo8qrm/run.json) · [第二轮缺件](../viewer_verify_output/performance-W2G-T-epsosdk3/run.json) · [邻域补齐回执](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/terrain-numeric-worker-neighbors.Tib1vE1s/receipt.json) · [连接清理](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/terrain-numeric-worker-neighbors.Tib1vE1s/proxy-cleanup.json) · [边界缺件](../viewer_verify_output/performance-W2G-T-u52rhxix/run.json)

- **北京滚轮、京广地形与北京斜视均有帧尾超限。** 北京滚轮 Worker 候选三段输入 P95 为 10.1、5.5、15.8 ms，首次和再次近景的主线程 P99 分别为 13.14、12.99 ms。京广地形 Worker 冷缓存的同一候选 `ea5a09ad` 先后录得广州端 866.3 和 866.5 ms 满收敛。前一轮的主线程 P99 为 13.61 ms，最长后台单步为 4.2 ms，后一轮两端均过线。斜视天地图 Worker 冷缓存中，候选的前六轮正式样本仅一轮全项通过，其余五轮后台单步超过 2.5 ms。[北京滚轮](../viewer_verify_output/performance-W1X-T-zypxughv/measurements.json) · [京广地形超限轮](../viewer_verify_output/performance-W2G-T-0zg4ffgf/measurements.json) · [京广地形通过轮](../viewer_verify_output/performance-W2G-T-9yo931rm/measurements.json) · [斜视正式账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-feedback-tile-allocation-oblique-imagery-worker-cold/runs.jsonl)
- **京广天地图联合往返拿到完整样本。** `efa777a1` Worker 冷缓存的覆盖、源别和终点参考均通过。广州 1,516.4 ms 满收敛，超过 1,500 ms 门槛 16.4 ms。北京 1,099.9 ms，计时项单轮通过。Blue Marble 同条件回放遇到八个缺失的 L7 地址，该轮保留用于补齐输入。两次测试的资源清理均通过。[天地图完整样本](../viewer_verify_output/performance-W2G-J-gm3k5dtx/measurements.json) · [Blue Marble 缺件](../viewer_verify_output/performance-W2G-J-t4y1hryy/run.json)
- **斜视独立追踪捕获 GPU 同步等待与影像调度停顿。** 一次上传校验在 `getError()` 中等待 GPU 命令缓冲区约 15.7 ms。另一次约 422 ms 的影像处理后台步骤出现在解码提交路径，线程 CPU 约 21 ms，仍需细分浏览器原生调用。绘制校验的独立候选消除了同一组绑定的重复资源检查。冻结的 1,333 片段回放中，该组合的资源读取由 10,664 降至 5,332，上一组为独立绑定时仍分别校验。适配器和地表管线回归已通过，已启动硬件对照。[独立追踪](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/imagery-binding-buffer-background-tail.json) · [绘制校验对照](../viewer_verify_output/web-perf-baseline.5zOtpV/validate-surface-bindings.nrm6HdIe/report.json)

- **硬件验收补查实际的 WebGL 渲染器。** 同一京广 Direct 数据的 OpenGL 诊断中，Chromium 将 WebGL 与合成都标为启用，但画布实际用了软件 llvmpipe。新验收器按画布记录拒绝该样本，即使旧账本把它标为有效。Intel Vulkan 实机样本仍通过硬件核验。已经重新核对当前斜视和京广 Worker 账本中已完成的 17 条记录，使用的都是硬件 WebGL。两次诊断均已正常关闭。[硬件核验](../viewer_verify_output/web-perf-baseline.5zOtpV/hardware-renderer-gate.2fpud0up/report.json) · [账本回查](../viewer_verify_output/web-perf-baseline.5zOtpV/hardware-renderer-gate.2fpud0up/current-ledgers.json)
- 地形记录键候选 `29468a5d` 的首次北京近景为 683.1 ms，输入 P95 为 10.1 ms，主线程 P99 为 13.14 ms，最长后台单步为 5.8 ms。该峰值对应的后台任务墙钟 5.93 ms、线程 CPU 0.31 ms。再次近景主线程 P99 为 12.99 ms，其中 10.63 ms 为 V8 清扫任务。三段输入响应均在一帧预算内，整轮仍有帧尾与后台超限。独立的无时限数值回放中，五个固定姿态的 3,135 批请求顺序、2,039 个地址及终点拓扑完全一致，记录键构造由 363,081 次降至 356,980 次。硬件计时继续使用正式调度预算。[逐批等价性](../viewer_verify_output/web-perf-baseline.5zOtpV/terrain-request-keys-parity.gXO39P7P/report.json)[硬件回放](../viewer_verify_output/performance-W1X-T-zypxughv/measurements.json)
- 联合标准往返中，两图源共遇到两个不同的地形缺件地址。由独立地形快照离线并入九条已校验响应，覆盖这两个地址，联合快照扩至 23,676 条，现用于标准双源复测。[天地图输入缺件](../viewer_verify_output/performance-W2G-J-tq6jklqm/run.json) · [Blue Marble 输入缺件](../viewer_verify_output/performance-W2G-J-fx7xoxi4/run.json) · [离线合并回执](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/joint-terrain-union.3vzjsb3b/receipt.json)

- **北京滚轮的网格 Worker 候选 `a3e6fa15` 缩短了首次近景收敛。** 同一被动滚轮对照中，首次近景由 794.9 降至 682.2 ms，主线程后台累计步数由 120,270 降至 18,879。再次近景由 257.4 降至 169.7 ms，三段输入和最长后台单步都在门槛内。首次近景主线程 P99 为 14.40 ms，其中最慢帧有 10.22 ms 落在 Chromium 合成任务。真实 Wasm 的 Direct／Worker 几何字节一致，取消、句柄释放和线程退出通过。修订包七项 Web 产品回归均通过，两个离线地形夹具进程均以 0 退出。[七项产品回归](../viewer_verify_output/web-product-9ao1a0lr/report.json) · [对照](../viewer_verify_output/performance-W1X-T-w_rjn0v0/measurements.json) · [Worker 候选](../viewer_verify_output/performance-W1X-T-_rwesfoy/measurements.json)
- 滚轮分批候选此前 14.34 ms 的再次近景慢帧包含 10.88 ms 的 V8 任务，绘制为 0.70 ms。当前候选移入 Worker 后，再次近景带法线顶点和几何误差计算在主线程中的累计采样分配约从 11.52 MB 降到 0.02 MB。整段主线程采样总量从 26.35 MB 升到 46.61 MB，新增分配主要出现在 Worker 事件和地形依赖发现。后续候选 `29468a5d` 复用入队时的地形记录键，并移除依赖发现中拼接键的临时数组。真实 Wasm 的导航、Worker 与绘制管线聚焦回归通过，Web 产物已暂存，正在做原生滚轮硬件对照。[慢帧归因](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/numeric-worker-wheel-phase-allocations.json) · [堆采样对照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/worker-geometry-allocation-comparison.json)
- **斜视反馈候选的四轮正式样本仍未稳定过线。** `ea5a09ad` 四轮仅后台单步超限，峰值为 3.4、3.4、2.9、3.2 ms。另一试验复用桌面影像规划中的瓦片采样参数，完整呈现绑定仍保持独立和不可变。适配器、地表质量和绘制管线聚焦回归已通过。斜视天地图的七份冻结计划摘要一致，终态计划 49,588 次取样中有 49,408 次复用参数对象。四个冻结输入共 49 份计划输出一致。首个硬件候选 `35768fdd` 在 406.7 ms 满收敛，249 次航向零漏帧，后台最长单步 2.9 ms，主线程 P99 12.15 ms，两项仍超限。[候选硬件](../viewer_verify_output/performance-W3-I-cdatx4dr/measurements.json)[天地图冻结对照](../viewer_verify_output/web-perf-baseline.5zOtpV/imagery-binding-buffer-parity.CXqT0eMl/orbit-tianditu.json) · [Blue Marble 冻结对照](../viewer_verify_output/web-perf-baseline.5zOtpV/imagery-binding-buffer-parity.CXqT0eMl/orbit-blue.json) · [正式账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-feedback-tile-allocation-oblique-imagery-worker-cold/runs.jsonl)
- **京广地形 Worker 单轮达标，Direct 去程仍有超限。** 同包两端 Worker 满收敛为 865.9、599.9 ms。Direct 为 933.0、667.3 ms，去程主线程 P99 为 13.27 ms、最长单步为 2.7 ms。去程五个合成任务墙钟为 8.94–9.63 ms，线程 CPU 为 0.72–0.89 ms。正式 Worker 预热和 Direct 诊断又发现七个未封存地形请求，已补齐有效数据，冻结至 23,174 条。新版矩阵清单通过全部 36 个组合的摘要校验，旧输入失败留档，新输入使用新账本。[Worker](../viewer_verify_output/performance-W2G-T-8b0_b19q/measurements.json) · [Direct](../viewer_verify_output/performance-W2G-T-yz37dcim/measurements.json) · [补录](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/terrain-direct-worker-supplement.5r_iypyt/acquisition.json) · [验收清单](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-fixture-ledgers.62d63GzB/plan.json)
- 折返地形离线录制成功覆盖 662 个实际锚点，经 SDK 适配器枚举的 L7–L9 目录包含前三轮报告的全部 47 个影像地址。已补录该目录尚未封存的 213 张影像，联合折返归档扩至 23,667 条，采集进程退出且代理无上游连接。用新归档回放天地图折返，返京后 991.6 ms 同时达到地形和影像目标，主线程 P99 为 7.67 ms，最长后台单步 1.8 ms，实际轨迹在 50.36% 处换向。北京参考拓扑、颜色和覆盖匹配，无缺件，浏览器和资源均已关闭。独立沿途回放的出发和返程各五个实际绘制位置均无缺口或错误图源像素，北京参考亦匹配。标准往返的天地图回放另有两个地形地址缺件，已在独立地形归档找到对应有效字节。双图源标准往返仍待核验。[十处覆盖抽检](../viewer_verify_output/flight-coverage-7wsmwv0_/report.json) · [标准往返缺件](../viewer_verify_output/performance-W2G-J-tq6jklqm/run.json)[折返计时](../viewer_verify_output/performance-W2G-J-4gvzjq2h/measurements.json) · [北京参考](../viewer_verify_output/performance-W2G-J-4gvzjq2h/reference.json) · [折返目录](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/foldback-terrain-anchors.V5lWQhRi/catalogue.json) · [封存与连接回执](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/joint-foldback-anchor-catalogue.fmyy8pwu/acquisition.json)

- **影像反馈候选 `ea5a09ad` 通过首轮北京斜视。** 同一 Worker 冷缓存硬件对照中，`f6abcab1` 的后台最长单步为 3.3 ms，候选为 1.8 ms。候选 442.7 ms 满收敛，主线程 P95／P99 为 5.37／9.47 ms，249 次航向零漏帧，逐点颜色、覆盖和资源销毁通过。已启动两轮预热和十轮正式交替，继续核对最慢轮和运行间波动。[对照单轮](../viewer_verify_output/performance-W3-I-epn7pa3x/measurements.json) · [候选单轮](../viewer_verify_output/performance-W3-I-f7i95ns9/measurements.json) · [正式矩阵](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-feedback-tile-allocation-oblique-imagery-worker-cold/matrix.json)
- **同一原生轨迹的空载 Chromium 对照也出现跨帧派发。** 空画布、地形候选和空画布三轮都使用同一测量脚本和被动监听，每轮关联 185 个可信事件。两个空画布组分别有 2、5 个输入超出 16.7 ms，全部在页面捕获前超时，最长端到端为 27.52、34.63 ms。SDK 组有 3 个超时，其中 2 个在页面捕获前，最长 35.90 ms。三轮各阶段 P95 均通过一帧门槛。旁路空画布和插桩样本用于归因，标准回放仍单独验收。[首个空画布](../viewer_verify_output/performance-W1X-C-p6km70ls/wheel-dispatch.json) · [SDK](../viewer_verify_output/performance-W1X-T-arsnw5s8/wheel-dispatch.json) · [第二个空画布](../viewer_verify_output/performance-W1X-C-w814k79a/wheel-dispatch.json)
- **分批候选 `f6abcab1` 的北京滚轮输入三段均通过，帧尾仍有超限。** Worker 冷缓存满收敛为 754.6、162.9、165.5 ms，输入 P95 为 6.8、8.9、12.5 ms，三段零漏帧。再次近景主线程 P99 为 14.34 ms，超过 12 ms。京广同包 Blue Marble 单轮通过源上限组，两端分别为 216.1、198.8 ms。天地图影像两端 516.7、516.0 ms 满收敛，去程主线程 P99 为 12.26 ms。[滚轮](../viewer_verify_output/performance-W1X-T-mr79fxte/measurements.json) · [京广 Blue Marble](../viewer_verify_output/performance-W2G-I-jocx5bqg/measurements.json) · [京广天地图](../viewer_verify_output/performance-W2G-I-1qp6v_uy/measurements.json)
- **分批降低了斜视计时样本的耗时，后台峰值仍待收敛。** 同一冻结输入的交替样本中，坐标索引 `a12d6a65` 为 482.2 ms 满收敛和 6.8 ms 最大单步，分批候选为 384.1 ms 和 4.1 ms。另一次标准回放遇到 443.9 ms 后台峰值，兼容的渲染线程任务墙钟为 444.36 ms、线程 CPU 为 1.38 ms，同期浏览器主线程与合成线程仍有活动。该轮保留为失败。四个冻结输入的 49 个计划输出摘要均一致。[对照](../viewer_verify_output/performance-W3-I-m1k26xgk/measurements.json) · [分批](../viewer_verify_output/performance-W3-I-el07g7wm/measurements.json) · [长任务](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/batched-oblique-long-task.json)
- 分批候选的独立慢步探针定位到两次年轻代回收。影像反馈细化的 3.9 ms 慢步与回收重叠 3.86 ms，绘制计划构建的 3.2 ms 慢步与回收重叠 3.08 ms。反馈候选 `ea5a09ad` 只为欠采样象限解析瓦片键，同源同瓦片共用解析结果，复用已有资源表检查根资源。用斜视的 1,333 个冻结片段搭建五组反馈条件，输出摘要均一致，密集欠采样中位数为 2.780 → 1.157 ms。混合欠采样、共享子片和缺片退回的聚焦回归及 Web 产物暂存通过，实机对照进行中。[慢步时间线](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/batched-oblique-background-tail.json) · [反馈对照](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-feedback-tile-stats.QJ1UDKOI/comparison.json)
- **京广折返已核对实际提交的双向航迹。** 三个诊断样本分别在出发后 2,009.6、2,007.7、2,001.0 ms 反向，提交相机的最大进度为 50.27%、50.21%、49.94%，随后沿圆弧回到北京。新增航迹判定能拒绝未反转和停在中途的帧序列。第三轮仍发现 14 个未封存影像地址。标准往返已有几何只能覆盖折返观察到的 47 个缺件地址中的 18 个，旧归档索引也未覆盖最新缺件。联合计时仍待验收。[航迹核对](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/joint-foldback-trajectory-evidence.json) · [影像目录对照](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/joint-foldback-catalog.bj3B8RZv/coverage.json)
- 分批候选的京广地形回放发现两个新请求，133 个旧归档均无对应记录。两个地址均已通过本机代理取得有效地形，冻结归档扩至 23,167 条，补录进程退出且代理上游连接归零。已用新输入复测 `ea5a09ad` 的 Worker 和 Direct 冷缓存地形。[缺件回放](../viewer_verify_output/performance-W2G-T-7okkit6f/run.json) · [地形补录](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/terrain-batched-corridor.0fkj46ag/acquisition.json)

- **合并候选 `efa777a1` 的京广地形与两图源影像分项各通过一轮。** Worker 冷缓存去、返程地形满收敛为 849.8、583.2 ms，天地图影像为 499.6、492.7 ms。同包 Blue Marble 影像用 216.4、233.0 ms 达到并稳定保持 L7 图源上限。三组使用各自的冻结输入和参考终点，无请求缺件，退出后资源计数归零。各分项仍按同一候选的 Direct／Worker 和冷／热缓存矩阵验收。[地形](../viewer_verify_output/performance-W2G-T-e0498hwu/measurements.json) · [天地图影像](../viewer_verify_output/performance-W2G-I-i3_qw0f9/measurements.json) · [Blue Marble 影像](../viewer_verify_output/performance-W2G-I-nom_h8bh/measurements.json)
- **合并候选的北京滚轮仍有一帧响应超限。** Worker 冷缓存、独立全屏被动监听，首次近景满收敛 982.5 ms，输入到提交 P95 为 19.3 ms，主线程 P95／P99 为 7.13／10.72 ms。返回全球和再次近景分别在 162.9、172.6 ms 满收敛，当轮均通过。首次近景四个输入超过一帧，其中三个在页面捕获监听器取样时已超时，对应的首个 16.7 ms 内渲染主线程忙占 0.20、0.17、3.13 ms。第四个在绘制中超时，其截止前渲染主线程忙占 11.39 ms。同取消策略的 Worker 冷缓存候选 `b017b4ca` 十轮通过四轮，其余六轮均有一帧响应超限，其中一轮还超出主线程帧预算。旧 Direct 冷缓存对照两包各保留十轮有效记录，均未达到整轮门槛。[合并包滚轮](../viewer_verify_output/performance-W1X-T-7ouyeayt/measurements.json) · [截止前浏览器任务](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/combined-native-wheel-late-occupancy.json) · [Worker 冷缓存正式账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-request-observation-wheel-terrain-worker-cold/runs.jsonl) · [历史 Direct 账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-wheel-terrain-direct/runs.jsonl)
- 独立 Chromium 追踪关联了 184 个可信输入中的 183 个。关联样本里五个输入超过一帧，四个在派发到页面前已超时，其中三个从合成线程收到输入到主线程派发耗时 25.11–32.76 ms。第四个耗时 16.10 ms，事件产生到合成线程另用 1.57 ms。另一个输入在监听器之后用 5.48 ms 提交，最终耗时 17.65 ms。一个输入因时钟核对差异未关联，页面计时为 3.1 ms。该轮用于派发归因，标准回放继续从可信事件时间戳计时。[逐事件链路](../viewer_verify_output/performance-W1X-T-212r7kot/wheel-dispatch.json)
- **合并候选的北京斜视地形单轮通过，天地图影像仍有后台峰值。** Direct 热缓存地形 133.8 ms 满收敛，后台最长单步 2.1 ms。Worker 冷缓存影像 432.5 ms 满收敛，主线程 P99 为 9.01 ms，后台最长单步 2.8 ms，超出预算 0.3 ms。两组 249 次航向均零漏帧。后续候选 `a12d6a65` 按层、行、列查找驻留纹理，49 个冻结计划的输出摘要一致。八轮交替的 Node 终态计划对照中，键字符串构造从 64,026 次降到 306 次，中位耗时从 33.85 降到 29.49 ms。聚焦测试和 Web 产物暂存通过，核心为 359,119 B。首个硬件候选样本为 431.9 ms 满收敛、主线程 P99 为 9.22 ms，249 次航向零漏帧，后台最长单步 3.1 ms，交替复测继续。[地形](../viewer_verify_output/performance-W3-T-mmvlm4cx/measurements.json) · [影像](../viewer_verify_output/performance-W3-I-ghr493bo/measurements.json) · [七种计划对照](../viewer_verify_output/web-perf-baseline.5zOtpV/resident-coordinate-parity.yFNIN6z3/orbit-ancestor-keys-cpu.json) · [坐标索引硬件样本](../viewer_verify_output/performance-W3-I-tx60tvmc/measurements.json)
- 斜视影像交替试跑的首个 `efa777a1` 对照在 446.7 ms 满收敛，主线程 P99 为 9.61 ms，后台最长单步为 19.6 ms。该测量区间只有一个渲染线程任务的墙钟时间足够覆盖此峰值，出现在停手后约 114 ms，墙钟为 20.91 ms，线程 CPU 为 3.43 ms。墙钟与线程 CPU 的差值仍需进一步归因，样本保留为超限。[对照回放](../viewer_verify_output/performance-W3-I-q32xp49k/measurements.json) · [墙钟及 CPU 对齐](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/combined-oblique-background-wall-cpu.json)
- 坐标索引候选的第二个斜视影像样本 707.5 ms 满收敛，主线程 P99 为 11.89 ms，249 次航向零漏帧，后台最长单步 20.4 ms。能覆盖峰值的渲染线程任务墙钟 20.75 ms，线程 CPU 为 0.35 ms。另一个候选保留首片让步，其余每四个桌面片段让步。冻结斜视天地图七种计划的输出摘要一致，终态计划由 5,468 个迭代步骤减至 2,471 个，聚焦回归通过。已启动硬件对照，继续核对其余冻结轨迹。[第二个候选样本](../viewer_verify_output/performance-W3-I-i7daoxdt/measurements.json) · [冻结计划对照](../viewer_verify_output/web-perf-baseline.5zOtpV/surface-draw-batch-parity.cI5Sbuzo/orbit-tianditu.json)
- **京广联合标准航线的冻结输入扩至 23,392 条。** 上一轮两图源标准回放额外请求的 15 条地形响应均已补录，其中 4 条为有效数据，11 条为上游确认的缺片。半途折返现只测一次出发和反转，终点使用北京参考。硬件试跑执行了反转并关闭了全部测试资源，发现七个未封存的天地图瓦片地址。七张瓦片均已补录，归档扩至 23,399 条，代理连接已清零。新归档的离线复跑另外发现 26 个地址，集中在天地图 L7 和 L8。按这一轮两级瓦片的行列范围补齐 55 张有效图像，封存 23,454 条，代理上游连接清零。已启动离线复跑。[标准航线补录](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/joint-observed-corridor-final.uty903vo/acquisition.json) · [折返缺件](../viewer_verify_output/performance-W2G-J-qxqqvn4g/run.json) · [折返补录](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/joint-foldback-imagery.5x0o7673/acquisition.json) · [第二轮折返](../viewer_verify_output/performance-W2G-J-kjkecuyz/run.json) · [走廊补录](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/joint-foldback-corridor.e1hr39va/acquisition.json)

- **网格换代修订 `557279e3` 通过首轮北京斜视地形。** Direct 热缓存满收敛 132.9 ms，主线程 P99 为 9.79 ms，后台最长单步 2.4 ms，249 次航向零漏帧，受管内存上界 260.75 MiB。四轮交替的请求枚举中位数从 519.8 降至 462.6 ms，逐批请求和五处拓扑一致。Native/Wasm、Direct/Worker 和 Web 产物检查通过。包体检查按仓库约定报告 512 KiB 参考值，保留 350 KiB 观测项，核心为 358,634 B。[斜视硬件样本](../viewer_verify_output/performance-W3-T-hyfkkxyr/measurements.json) · [请求与拓扑](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-refined-child-receipts-v2/ordered-requests.1mysCZif/report.json)
- **斜视影像的后台单步有明确的回收样本。** 一次 2.7 ms 慢步在停手后约 135 ms 的地表计划构建中发生，其中 2.67 ms 与 V8 年轻代回收重叠。另一个堆采样约 260 MB 累计分配中，164 MB 的调用栈包含地表计划构建，39 MB 包含纹理绘制绑定。采样轮独立保存。位置缓冲入队复用包 `53a7487d` 的同密度台架六轮保持资源签名一致，后两批各从 1,336 次缓冲签名构建降至 3 次。同条件硬件斜视天地图单轮为 437.2 ms 满收敛，主线程 P99 为 8.85 ms，最长单步 2.4 ms，零航向漏帧，受管内存上界 359.05 MiB。`e9652802` 对照的最长单步为 2.9 ms。每计划影像资源键复用已通过 49 个冻结计划的逐项对照，同包集成 `efa777a1` 已构建并启动三路线复测。[回收时序](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/position-oblique-imagery-gc-overlap.json) · [堆样本](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/position-oblique-imagery-heap.json) · [入队对照](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-stage-position-rows/position-stage-cost.json) · [斜视候选](../viewer_verify_output/performance-W3-I-s7xxg96j/measurements.json) · [同条件对照](../viewer_verify_output/performance-W3-I-hi0ht9y0/measurements.json)
- 每计划影像资源键复用在真实冻结斜视天地图终态将新键构造从 19,362 次降至 1,224 次。交替 Node 计划构建中位数为 37.48 → 31.38 ms，受限配额为 67.78 → 57.28 ms，粗略计划为 10.88 → 11.33 ms。计划摘要及同源请求声明一致，切换影像版本的回归分别验证两套资源键。[七种计划的分配和耗时](../viewer_verify_output/web-perf-baseline.5zOtpV/texture-key-parity.8RBVo17F/orbit-texture-keys-cpu.json)
- `b017b4ca` 同策略滚轮正式前五轮有三轮全项通过，第 3、4 轮仍有一帧响应超限。一轮全球回程为 17.5 ms，当前绘制耗时 P95 为 0.3 ms。产品独立全屏页使用被动滚轮，另用支持同一策略的候选包对照，`e9652802` 首次回放三段通过，输入 P95 为 11.7、8.1、7.1 ms。北京滚轮、京广和斜视的 36 个分项组合已登记对应输入与参考摘要。[正式账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-request-observation-wheel-terrain-worker-cold/runs.jsonl) · [产品滚轮策略](../apps/site/demo/app.js#L481) · [分项输入清单](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/guangzhou-isolated-qualification-inputs.json)
- **京广联合冻结输入扩至 23,377 条。** 已部署包的两个图源按同一路线完成限量采集，分别补齐 3 条、2 条，两个测试浏览器、进程、代理连接及 SDK 资源均已关闭。再补齐此前双图源回放记录中尚缺的 17 条地形响应（6 条 200、11 条经确认的 404），控制面连接清零，新归档已开始离线双源复跑。[双源采集关闭记录](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/joint-corridor-capture.eb_5en8k/receipt.json) · [最终补录](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/joint-both-source-ground.nfybz4pq/acquisition.json)
- **复用重建时记录的子片位置、侧别和高程修订。** `3a74ebad` 的五处冻结相机各做四轮交替，候选与对照的 3,135 批请求顺序、2,039 个请求路径和五处绘制拓扑完全一致。请求枚举累计中位数由 523.9 ms 降至 460.9 ms，约降 12%。地形存储、模型、Native/Wasm ABI、Direct/Worker 和 Web 产物暂存均通过。首轮斜视地形 Direct 热缓存 133.3 ms 满收敛，主线程 P99 为 9.17 ms，后台最长 2.2 ms，249 次航向零漏帧，全项单轮通过。[逐批对照](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-refined-child-receipts/ordered-requests.yYam0XLz/report.json) · [硬件斜视](../viewer_verify_output/performance-W3-T-5c_4t9i5/measurements.json)
- 最终版斜视影像夹具在根地形就绪后即暂停真实地形，完成冻结几何安装再恢复。安装前只提交两次 16 片根地形，计时阶段的几何准备为零。`e9652802` 的天地图 Worker 冷缓存首次以该工具回放，410.3 ms 达到 1.25 px，249 次航向零漏帧，主线程 P99 为 12.16 ms，后台最长单步 3.6 ms，两项仍超限。此次资源销毁清零。[夹具阶段、实绘与关闭结果](../viewer_verify_output/performance-W3-I-ava9jt3_/measurements.json)
- `b017b4ca` 的北京滚轮 Worker 冷缓存前两轮正式候选三段全部通过，首次近景满收敛为 768.9、848.4 ms，输入 P95 为 5.2、16.0 ms。同一取消策略下的预热曾出现首次近景输入 20.2 ms，继续保留正式样本以核对重复性。[正式账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-request-observation-wheel-terrain-worker-cold/runs.jsonl)
- 补录 14 条后，已部署包的京广联合离线对照又发现 10 个不同地形请求缺件，仍未计入联合性能。浏览器退出，CPU、GPU 和在途请求归零。[第二次联合回放](../viewer_verify_output/performance-W2G-J-4ff6i77k/run.json)
- **合并包 `e9652802` 的北京冷缓存滚轮三段单轮均通过。** 满收敛 808.0、172.2、303.3 ms，输入 P95 为 10.3、7.3、6.2 ms，后台最长 1.0 ms。同包斜视地形于 132.6 ms 满收敛，主线程 P99 为 9.12 ms，249 次航向零漏帧，最长后台单步 3.5 ms 仍超限。带 CPU 探针的复测最长单步 1.7 ms，未复现该峰值，约八秒转向的采样中，请求枚举占约 492 ms 主线程 CPU 时间。[原生滚轮](../viewer_verify_output/performance-W1X-T-kvdors1b/measurements.json) · [斜视地形](../viewer_verify_output/performance-W3-T-pp5idbx5/measurements.json) · [斜视 CPU 采样](../viewer_verify_output/performance-W3-T-mepmi46x/renderer-cpu-profile.json)
- **修正两处正式回放准备问题。** 本机发布对照 `fd6f2810` 的 63 次原生滚轮实际均取消了默认行为，原先的“允许默认行为”对照在预热退出，已按两包共用的实际取消策略重新启动。斜视影像另有一次在安装冻结几何前耗尽测试期限。新工具预读并从内存提供已核对摘要的几何数据，保存初始化阶段时间，并为超时后的 SDK 销毁留出独立时限。首轮预读版完成冻结安装和计时，1.25 px 满收敛为 416.8 ms，但后台最长 15.0 ms 超限。[旧滚轮实际策略](../viewer_verify_output/performance-W1X-T-57jdxduu/measurements.json) · [斜视超时原始记录](../viewer_verify_output/performance-W3-I-f_co7uap/measurements.json) · [预读复测](../viewer_verify_output/performance-W3-I-47unb_l2/measurements.json) · [同策略矩阵](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-request-observation-wheel-terrain-worker-cold/matrix.json)
- **地形重复观察候选 `b017b4ca` 保留结果等价，尚未显示请求枚举加速。** Native 地形存储、模型、批处理 ABI 三项通过，Native/Wasm 摘要一致，Direct/Worker 聚焦测试及 Web 产物暂存通过。五个冻结相机、四轮交替，每轮 3,135 批、2,039 个不同请求路径，逐批顺序、行字段和五处绘制拓扑一致。请求枚举累计时间中位数为 525.5 → 544.1 ms。硬件斜视地形在 149.5 ms 满收敛，主线程 P99 为 8.50 ms，后台最长单步 2.8 ms。复用重建子片位置和侧别的后续包 `3a74ebad` 已通过 Native、Wasm ABI 与 Direct/Worker 聚焦验证，逐批对照和硬件回放已启动。[顺序与等价性对照](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-request-observation/ordered-requests.yn1QaLzV/report.json) · [硬件地形](../viewer_verify_output/performance-W3-T-n0t7w_cz/measurements.json)
- 同一滚轮取消策略下，`b017b4ca` 首次近景预热在 802.0 ms 满收敛，主线程 P99 为 7.31 ms，输入 P95 为 20.2 ms。63 个输入中 61 个在 SDK 监听器收到之前已越过一帧门槛。同期发布对照首次近景收敛为 1,074.8 ms。[候选预热](../viewer_verify_output/performance-W1X-T-dq9obwcs/measurements.json) · [发布预热](../viewer_verify_output/performance-W1X-T-sjuo3tt2/measurements.json)
- **京广联合对照已建立双图源共同归档。** 三份分项输入合并后为 23,331 条，逐条核对状态、摘要及字节。已部署包首轮联合回放新增 14 个不同地形请求，74 份已有归档均缺少这些键。该轮未纳入性能，已关闭浏览器并清零。补录取得 5 条真实 200、9 条已确认缺件的 404，封存 23,345 条，控制面核验测试连接已关闭，已用新归档启动离线复跑。[合并封存](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/joint-sealed-corridor.alPcpXHm/receipt.json) · [联合缺件](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/joint-sealed-corridor.alPcpXHm/functional-baseline-gaps.json) · [补录及连接关闭](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/joint-ground-supplement.uub97fp3/acquisition.json)
- **同一地形捕获的细化计划复用位置缓冲描述。** 候选 `e9652802` 在一次发布内复用位置键和准备函数，各计划仍分别声明和校验所有缓冲。三次完整、中心优先、完整的斜视计划均提交 1,333 条位置描述，实际创建对象总数由 3,999 减至 1,333，十轮 Node 交替计时中位数为 78.89 → 72.18 ms。北京滚轮、京广往返及斜视双源共 49 个冻结计划逐项一致。硬件首轮天地图斜视 Worker 冷缓存 465.8 ms 满收敛，主线程 P99 为 10.15 ms，后台最长 1.6 ms，249 次航向响应零漏帧，终点参考颜色一致且关闭清零。该轮全部达标，稳定性仍需正式重复验证。[位置描述分配与计时](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-position-descriptors/oblique-publication-allocations.json) · [斜视回放](../viewer_verify_output/performance-W3-I-alw25ocm/measurements.json)
- `e9652802` 首轮京广 Blue Marble 的广州、北京分别在 232.1、232.9 ms 达到 L7，后台最长分别为 1.0、1.8 ms。两程各提交 240 帧，终点参考一致，关闭清零。该单轮两端均通过，斜视天地图已启动相对当前部署包 `fd6f2810` 的独立十轮交替验收。[京广回放](../viewer_verify_output/performance-W2G-I-kbidb7_k/measurements.json) · [斜视正式矩阵](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-position-oblique-imagery-worker-cold/matrix.json)
- **京广双图源回放已覆盖去返程，Blue Marble 回程仍有后台超限。** 合并包 `b599c31c` 的天地图 Worker 冷缓存影像两程满收敛分别为 550.1、549.9 ms，首次细节为 253.4、36.4 ms，两程单轮通过。Blue Marble 分别在 249.9、233.3 ms 到达 L7，参考颜色一致，回程最长后台单步 3.4 ms，超过 2.5 ms。斜视 Blue Marble Direct 热缓存同包单轮在 297.4 ms 到达 L7，主线程 P99 为 7.99 ms，后台最长 1.6 ms。[京广天地图](../viewer_verify_output/performance-W2G-I-lcrik94g/measurements.json) · [京广 Blue Marble](../viewer_verify_output/performance-W2G-I-j7ib2sml/measurements.json) · [斜视 Blue Marble](../viewer_verify_output/performance-W3-I-r_4hdw3o/measurements.json)
- **WebGL 单精度提交候选 `f1426503` 的首次滚轮地形三段通过，斜视尾部仍超限。** 滚轮输入 P95 分别为 13.2、4.7、10.9 ms，后台最长 1.0 ms，三段终点与对照逐像素一致。斜视地形主线程 P95 由 8.82 降至 5.68 ms，P99 由 12.77 升至 13.09 ms，后台最长 2.2 ms。对照六个慢帧中四个由合成任务占用最多，新包五个慢帧中三个以 V8 回收为主、两个以 DOM 调度为主。两包斜视终点覆盖掩码一致，地形和影像的画面分别有 7、4 个像素不同，斜视地形在两包各自的预热与计时之间也分别有 7、5 个差异。天地图影像满收敛为 466.3 ms，后台最长 4.1 ms，仍超限。以上为同输入单轮对照。[帧耗时、覆盖和完整画面对照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/origin-uniform-first-hardware-comparison.json)
- **同一合并候选 `b599c31c` 的硬件抽测显示，北京滚轮和斜视仍有时限超标。** 冷缓存滚轮地形首次近景、返回全球、再次拉近分别在 747.1、157.6、169.9 ms 满收敛。首次近景输入 P95 为 17.8 ms，超过一帧；五个超过一帧的输入中有四个在绘制过程中越过时限。再次拉近有 5.4 ms 后台单步，超过 2.5 ms 门槛。热缓存天地图滚轮影像三段通过，满收敛为 207.2、191.1、216.4 ms。京广冷缓存地形两程分别在 833.2、616.6 ms 满收敛，均通过单轮门槛。[滚轮地形](../viewer_verify_output/performance-W1X-T-jtyot8fe/measurements.json) · [滚轮影像](../viewer_verify_output/performance-W1X-I-al2ytwjy/measurements.json) · [京广地形](../viewer_verify_output/performance-W2G-T-v2mqagac/measurements.json)
- **同包斜视地形与天地图影像的画质收敛、249 次航向提交均通过，尾部耗时仍超限。** Direct 热缓存地形为 150.1 ms 满收敛，主线程 P99 为 12.77 ms（门槛 12 ms），后台最长单步 2.7 ms。Worker 冷缓存天地图影像 429.8 ms 满收敛，主线程 P99 为 8.82 ms，后台最长单步 3.1 ms。旧包 `97f1c614` 六轮主线程 P99 超限样本中的 36 个慢帧，按占用时间最长的任务归因，14 帧以 V8 回收为主，13 帧以浏览器合成为主，9 帧以 DOM 调度为主。独立候选保留双精度坐标，仅在 WebGL 提交时复用单精度数组，单测通过，硬件回放用于验证绘制尾延迟。[斜视地形](../viewer_verify_output/performance-W3-T-7werqc9z/renderer-frames.json) · [斜视影像](../viewer_verify_output/performance-W3-I-0nvf4_sz/measurements.json) · [慢帧归因](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/oblique-ground-formal-frame-breakdown.json)
- `b599c31c` 的冷缓存 Blue Marble 滚轮三段均通过各自的单轮门槛。全球视图 206.3 ms 达到 1.25 px，两次近地视图分别在 364.8、369.1 ms 达到该图源的 L7 上限。三段输入 P95 为 10.8、7.4、15.1 ms，最长后台单步均为 0.5 ms，参考颜色核对一致。[Blue Marble 滚轮](../viewer_verify_output/performance-W1X-I-e61p0plz/measurements.json)
- **发布内纹理绑定改用锚点、源层级和象限索引。** 相较 `19084a03`，斜视天地图完整细化的绑定构造从 19,362 降至 6,635 次，八轮 Node 构建中位数从 41.69 降至 38.47 ms；配额受限样本从 81.18 降至 68.88 ms。三路线 49 个参照计划仍逐项等价。该实现已与滚轮首发判定和完整切面修订合入同一实验候选，地表、相机、影像、GPU 所有权聚焦回归通过，开始三路线双源同包验证。[锚点索引交替计数及时间](../viewer_verify_output/web-perf-baseline.5zOtpV/anchor-binding-parity.bAd58QP1/orbit-allocation-cpu.json)
- `97f1c614` 的北京斜视地形 Direct 热缓存已经完成十轮正式候选样本，其中三轮全项通过，该组合未通过。由 `41128d37` 发起的另一旧斜视矩阵在轮次之间退出，两包各保存一轮有效正式样本及预热记录。当前 GPU 继续跑同包新候选。[正式十轮候选](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-shared-layout-orbit-terrain-direct-warm/runs.jsonl) · [旧账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-orbit-terrain/runs.jsonl)
- `9a7a4dcd` 的同包北京天地图 Worker 热缓存滚轮三阶段通过，满收敛 186.0、155.1、163.3 ms，输入 P95 为 15.1、5.8、10.2 ms。京广 Worker 冷缓存地形使用同一版冻结输入，广州、北京分别在 866.0、617.2 ms 满收敛，主线程 P99 为 7.63、7.04 ms，后台最长单步均 0.5 ms，两程各有 240 次正确圆弧提交。两轮均无缺件和关闭残留。滚轮冷缓存旧失败轮的 5.0 ms 单步仅有一个可匹配的 DOM 调度任务，墙钟 5.22 ms、线程 CPU 0.33 ms；带 CPU 栈的另一次回放首次近景为 807.5 ms、最长后台单步 1.1 ms，未重现慢步。[滚轮影像](../viewer_verify_output/performance-W1X-I-o78cpx__/measurements.json) · [京广地形](../viewer_verify_output/performance-W2G-T-sli8z91w/measurements.json) · [滚轮慢步探针](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/wheel-coarse-camera-step-stacks.json)
- `19084a03` 入队绑定复用的斜视地形首轮全部达标，133.6 ms 满收敛，主线程 P99 为 11.36 ms，后台最长单步 2.0 ms。影像发布缓存 `8746d091` 的 49 个参照计划与前包一致，完整细化的绑定构造 19,362 → 8,535 次，但八轮交替的 Node 计划构建中位数为 39.50 → 48.59 ms。其首轮真实斜视天地图影像 460.6 ms 满收敛，后台最长单步 3.6 ms，仍超限。改为每个锚点只查一次缓存、按源层级和象限访问后，49 个计划仍相同，CPU 对照已启动。[入队复用地形](../viewer_verify_output/performance-W3-T-s087c0pq/measurements.json) · [矩形键 CPU 对照](../viewer_verify_output/web-perf-baseline.5zOtpV/publication-binding-parity.JW8PCHEo/orbit-allocation-cpu.json) · [矩形键硬件样本](../viewer_verify_output/performance-W3-I-ftomijz9/measurements.json) · [锚点索引计划](../viewer_verify_output/web-perf-baseline.5zOtpV/anchor-binding-parity.bAd58QP1)

- **滚轮首发判定包 `9a7a4dcd` 首次硬件回放三阶段全部通过。** 首次拉近、返回全球、再次拉近分别用 871.2、166.7、168.0 ms 满收敛，输入 P95 为 8.2、12.9、14.6 ms，零漏帧。粗地形在停手后 4.6 ms 发布 4 个片段；同条件对照 `4e68e9e8` 在 299.7 ms 发布 220 片粗地形，首次满收敛 1,082 ms。第二轮首次拉近仍在 976.2 ms 满收敛，输入 P95 为 12.2 ms，后台 5.0 ms 单步超限。使用同一冻结响应和参考拓扑，资源关闭清零。[修订端点及画面](../viewer_verify_output/performance-W1X-T-jcc2k3xm/measurements.json) · [交替对照](../viewer_verify_output/performance-W1X-T-kh4oly_g/measurements.json) · [修订第二轮](../viewer_verify_output/performance-W1X-T-unuju6ul/measurements.json)
- **斜视切面入队候选 `19084a03` 复用相邻片段的四项不可变绑定，省去重复数组与校验。** 仍对外部可变绑定按原规则快照。斜视天地图真实参考的 1,333 片段中，粗切面有 393 个相邻片段可复用，中心细节波有 208 个，完整细化有 5 个。单测覆盖不可变共享、不同矩形和可变输入快照。首轮硬件影像在 478.5 ms 达到 1.25 px，主线程 P99 为 10.23 ms，零色差和零漏帧；后台最长单步 5.4 ms，仍超限。[复用计数](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/oblique-adjacent-binding-snapshots.json) · [硬件影像回放](../viewer_verify_output/performance-W3-I-3qc5lhyk/measurements.json)
- 按 250 μs CPU 栈采样与 V8 事件对齐，资源分批包 `8a383eed` 的两个慢步骤分别有 4.53、7.01 ms 与年轻代回收重叠，另两个不含回收的 2.7、4.4 ms 步骤多数采样位于 `surfaceBinding` 的采样矩形和绑定构造路径。该轮使用专用探针，不计入正式性能验收。[逐步调用栈与时间](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/oblique-sliced-resource-step-stacks.json)
- `8a383eed` 的斜视地形单轮 116.5 ms 满收敛，航向响应 P95 为 4.2 ms，249 次零漏帧，主线程 P99 为 12.44 ms，最长后台单步为 2.9 ms，两项仍超限。旧北京—巴黎影像压力调度在两轮之间停止，保留 63 轮有效正式记录，GPU 优先验证京广、滚轮和斜视的当前候选。[地形分批包](../viewer_verify_output/performance-W3-T-4j6sh3k4/measurements.json) · [旧压力账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-flight-imagery/runs.jsonl)

- **滚轮首发判定已修正。** 分阶段探针记录到数值快照为捕获配额主动释放期间，渲染器仍显示此前切面。旧逻辑按首次启动处理，仅 7 个片段可见却准备了全闭合的 220 个片段，粗地形发布耗时 228.2 ms。修订按最近一次成功发布的相机判定是否首发。模拟快照回收的用例旧逻辑失败、修订通过，启动、真实飞行、飞行抵达和真实 Wasm 导航用例均通过。硬件滚轮与京广飞行复测已启动。[数值及绘制分阶段记录](../viewer_verify_output/performance-W1X-T-bht9f2h2/measurements.json)
- **斜视影像的后台慢步骤同时有浏览器回收和脚本执行两类。** 用 `e3422711` 对齐浏览器事件和后台迭代器时钟，在地表计划和切面入队各有一个约 3.8 ms 的慢步骤，分别有 3.82 和 3.78 ms 与 V8 年轻代回收重叠。地表计划另有 4.7、4.6 ms 两步没有回收事件，所在 DOM 任务的墙钟与线程 CPU 时间相同。新的桌面候选每扫描 64 项资源让出一次，范围含报价、根集核对、渐变回收及资源列表输出。49 个计划逐项一致，另用 1,490 项驻留根资源核对了七种计划。首次构建超出 Mini Program 350 KiB 检查 14 B，祖先键优化限定到桌面后，修订包 `8a383eed` 以 358,199 B 通过该检查。硬件回放已启动。[V8 逐步对齐](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/oblique-resident-build-v8-overlap.json) · [桌面计划等价](../viewer_verify_output/web-perf-baseline.5zOtpV/resource-yield-desktop-parity.cBenjxPr) · [驻留根资源对照](../viewer_verify_output/web-perf-baseline.5zOtpV/resource-yield-plan-parity.5krvQXf3/orbit-tianditu-resident-root.json)
- 分批包 `8a383eed` 首轮斜视天地图影像 512.4 ms 达到 1.25 px，主线程 P99 为 9.88 ms，249 个航向零漏帧及零参考色差。最长后台单步 4.5 ms，仍超过 2.5 ms。无缺件，资源关闭清零。[分批包硬件回放](../viewer_verify_output/performance-W3-I-9r0gvbch/measurements.json)
- **北京滚轮地形完整切面宽限候选 `4e68e9e8` 首轮仍超限。** 首次冷拉近 1,101.8 ms 满收敛，主线程 P95 为 8.63 ms，输入 P95 为 11.4 ms，零漏帧。运动中启动 6 个切面并取消 5 个，停手后 285.3 ms 显示 220 片粗地形。对照 `0f0b5fa1` 该轮首次拉近 1,176.1 ms，其他两段通过。停手后数值交换、可见切面与 GPU 准备的分阶段探针已启动。[完整切面候选](../viewer_verify_output/performance-W1X-T-rc564py_/measurements.json) · [同输入对照](../viewer_verify_output/performance-W1X-T-liabnz58/measurements.json)
- `4e68e9e8` 天地图热缓存滚轮影像三阶段单轮通过，满收敛 206.7、142.5、189.0 ms，输入 P95 为 10.3、5.4、10.1 ms，零漏帧及零参考色差。[滚轮影像](../viewer_verify_output/performance-W1X-I-sxbgo169/measurements.json)
- `97f1c614` 斜视地形 Direct 热缓存的四轮正式候选，四轮均有主线程或后台单步超限。`e3422711` 的两次斜视天地图影像均通过画质、主线程和航向响应，后台最长单步为 3.8、5.9 ms；同包斜视地形的 149.7 ms 收敛达标，主线程 P99 为 13.29 ms，后台最长单步为 4.4 ms。[正式斜视地形账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-shared-layout-orbit-terrain-direct-warm/runs.jsonl) · [新包斜视影像第二轮](../viewer_verify_output/performance-W3-I-81t83y_8/measurements.json) · [新包斜视地形](../viewer_verify_output/performance-W3-T-9735eokf/measurements.json)
- 京广 Blue Marble 两个包用补录一张 L6 的归档复跑时，都新增同一张缺失的 L7 瓦片。冻结几何所有可选择层级枚举出 173 个地址，其中 49 个尚未封存，含已实测缺失的 L7。49 条响应均已采集到真实 200，补录后归档含 22,443 条，代理上游连接清零。`97f1c614` 用新归档无缺件完成回放，广州、北京分别用 249.3、216.6 ms 达到 L7，颜色无差异，两端均通过单轮门槛，资源关闭清零。[归档封存及关闭](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/imagery-blue-frozen-corridor.f3ObjY2e/receipt.json) · [同归档回放](../viewer_verify_output/performance-W2G-I-4z8s_sqv/measurements.json)
- `e3422711` 用同一京广 Blue Marble 归档也无缺件，广州、北京分别用 233.5、232.9 ms 达到 L7，后台最长单步 1.0、2.0 ms，两端单轮通过，参考色差为零。[第二包同归档](../viewer_verify_output/performance-W2G-I-wnto7ri_/measurements.json)

- **斜视影像的选片候选 `e3422711` 已构建。** 地表规划先查已驻留祖先瓦片的键，只有需要其采样矩形时才构造绑定。北京斜视双源、北京滚轮三个端点和京广两端共 49 个计划的绘制与资源顺序、采样矩形、请求和画质判定完全一致。斜视天地图完整细化的绑定构造为 92,732 → 49,588 次，八轮交替的 Node 计划构建中位数为 42.89 → 38.14 ms；缺瓦片、全闭合几何和固定反馈样本耗时接近。首轮硬件回放 441.6 ms 达到 1.25 px，参考色差为零，主线程 P99 为 10.55 ms，后台最长单步 3.8 ms 仍超限。[双源与三路线对照](../viewer_verify_output/web-perf-baseline.5zOtpV/resident-key-plan-parity.tlstf6hn) · [八轮计划构建](../viewer_verify_output/web-perf-baseline.5zOtpV/resident-key-plan-parity.tlstf6hn/orbit-tianditu-alternating-cpu.json) · [候选回放](../viewer_verify_output/performance-W3-I-71evzszz/measurements.json)
- `97f1c614` 的斜视地形正式候选前两轮分别为 133.1 和 166.3 ms 满收敛，主线程 P99 为 12.15、12.40 ms，最长后台单步 1.9、4.5 ms。两轮均超过 12 ms P99 门槛，第二轮另超出后台单步门槛。斜视 Blue Marble 的另一次 Direct 热缓存回放用 312.8 ms 达到 L7，主线程 P99 为 8.95 ms，后台单步仍有 3.1 ms。[斜视地形正式账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-shared-layout-orbit-terrain-direct-warm/runs.jsonl) · [斜视 Blue Marble](../viewer_verify_output/performance-W3-I-zgk__lse/measurements.json)
- 滚轮地形宽限候选 `0f0b5fa1` 的两次回放，首次拉近分别用 1,183 和 1,157.7 ms 满收敛，停手后约 300 ms 才显示 220 片粗地形。对照首次拉近分别为 1,133.1 和 843.4 ms，后者主线程 P99 仍超限。候选探针记录的八个完整切面均同源且可重投影，尚在准备时被后继选择取消。现已让同一原生手势的完整切面也可获得一次宽限，沿用相机兼容性与视图版本核验，停手仍立即选片。旧逻辑可稳定复现回归，修正后聚焦用例通过，硬件复验已安排。[候选首轮](../viewer_verify_output/performance-W1X-T-g6gc88k7/measurements.json) · [候选第二轮](../viewer_verify_output/performance-W1X-T-gg78kim5/measurements.json) · [实际选片条件](../viewer_verify_output/performance-W1X-T-ni4jry9n/measurements.json)
- `97f1c614` 的北京 Blue Marble 冷缓存滚轮首次拉近 369.3 ms 达到 L7，该阶段通过；返回全球 172.6 ms 达到 1.25 px，但主线程 P99 为 15.30 ms；再次拉近 372.2 ms 达到 L7，输入 P95 为 17.6 ms。京广天地图 Worker 冷缓存广州、北京分别在 500.2 和 516.0 ms 达到 1.25 px，两端颜色与参考相同，返京有 2.8 ms 后台单步超限。京广 Blue Marble 同包旧归档仅缺一张 L6 瓦片，已补录真实 200 响应并核对代理上游连接清零。两个候选将用新归档和原参考颜色复测。[滚轮 Blue Marble](../viewer_verify_output/performance-W1X-I-vreve8ql/measurements.json) · [京广天地图](../viewer_verify_output/performance-W2G-I-scsqjdmp/measurements.json) · [京广 Blue Marble 封存与关闭](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/imagery-blue-supplement.o5whP1vT/receipt.json)

- **合并包 `97f1c614` 的北京斜视地形首次通过单轮完整门槛。** Direct 热缓存的 249 次航向全部按下一可绘制帧提交，响应 P95 为 6.9 ms。主线程 P95/P99 为 8.68/11.56 ms，后台最长单步 1.8 ms，133.6 ms 达到 1.25 px。有效参考拓扑与覆盖一致，CPU 和 GPU 峰值加帧缓冲预留为 262.8 MiB。无请求缺件，退出资源计数清零。已启动与本机功能基线 `fd6f2810` 的两轮预热和十轮交替验收。[斜视单轮实测](../viewer_verify_output/performance-W3-T-bmo_nmud/measurements.json) · [浏览器主线程时间](../viewer_verify_output/performance-W3-T-bmo_nmud/renderer-frames.json) · [正式矩阵配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-shared-layout-orbit-terrain-direct-warm/matrix.json)
- 同包斜视地形 A/B 的候选首轮预热也满足单轮门槛，满收敛 167.1 ms，主线程 P99 为 11.68 ms，最长后台单步 1.5 ms。第二轮预热的 133.3 ms 满收敛、11.41 ms 主线程 P99 和 249 次航向零漏帧均达标，3.5 ms 后台单步超过 2.5 ms。预热记录留在正式账本的独立分组中。[候选首轮预热](../viewer_verify_output/performance-W3-T-w9j96qvo/measurements.json) · [候选第二轮预热](../viewer_verify_output/performance-W3-T-16qkv4ua/measurements.json)
- 同包北京斜视天地图影像 Worker 冷缓存，442.6 ms 达到 1.25 px，249 次航向均赶上下一可绘制帧，响应 P95 为 16.1 ms，受管内存上界 363.0 MiB。主线程 P99 为 13.34 ms，最长后台单步为 3.7 ms。六个超过 12 ms 的显示区间中，四个主要花在浏览器垃圾回收，另两个主要花在合成和 DOM 调度。三个 DOM 调度任务的墙钟耗时接近或超过后台最长单步，需用逐步探针定位。[斜视影像原始回放](../viewer_verify_output/performance-W3-I-uk73rz8i/measurements.json) · [慢帧与后台任务时间](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/shared-layout-orbit-imagery-and-wheel-tail.json)
- 逐步探针在同包、同输入的斜视天地图影像回放捕获六个超过 2.5 ms 的步骤，五个出现在 `TerrainScene.build`，最慢步骤墙钟 12.5 ms，另一个出现在 `FramePipeline.stageCut`。此次插桩记录函数及迭代步骤，具体 CPU 与等待占比待核对。终点 489.5 ms 达到 1.25 px，资源关闭通过。[逐步探针](../viewer_verify_output/performance-W3-I-xu2brrkv/measurements.json) · [常规追踪的候选任务](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/shared-layout-oblique-atomic-candidates.json)
- 同包北京滚轮地形 Worker 冷缓存的返回全球阶段通过。首次放大满收敛 1,133.8 ms，原生滚轮输入 P95 为 20.5 ms，主线程 P95 为 9.11 ms；再次放大的主线程 P99 为 14.99 ms。相同归档下较早候选 `863aa91b` 的首次放大为 886.8 ms，两包终点拓扑和覆盖一致。热缓存滚轮影像的较早候选另有一次再次放大输入 P95 为 18.5 ms，监听器收到事件前已用去 17.9 ms（P95），该阶段零漏帧。[新包单轮回放](../viewer_verify_output/performance-W1X-T-unyw_u58/measurements.json) · [同归档较早候选](../viewer_verify_output/performance-W1X-T-_s14y3ru/measurements.json) · [滚轮输入延迟分析](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/shared-layout-orbit-imagery-and-wheel-tail.json)
- 首次拉近未达标的这轮，运动中开始准备的 10 个地形切面有 9 个被取消，停手后约 334 ms 才提交新粗地形切面，停手后 742 ms 开始准备最终切面。较早候选对应为 11 个开始、6 个取消，停手后约 54 ms 提交新粗地形切面。原生手势会直接设置交互优先级，连续预览计时因而不启用，原来只依赖连续预览的兼容切面宽限没有执行。独立候选允许桌面原生手势同样给当前、同源且能复用投影的切面一次 70 ms 的准备宽限。停手后的最终视角选择保持即时。新增回归在旧逻辑复现、修正后通过，另外五组聚焦用例通过。硬件 A/B 复测使用同一份输入及参考。[切面准备与提交对照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/wheel-inward-surface-stage-survival.json)
- `97f1c614` 的天地图影像 Worker 热缓存滚轮第一次同包回放三阶段全部通过。首次细节为 181.8、166.1、180.9 ms，满收敛为 219.3、202.1、216.5 ms，输入 P95 为 15.1、14.7、12.5 ms，主线程 P99 均小于 12 ms，后台最长单步不超过 0.9 ms。[滚轮影像三阶段](../viewer_verify_output/performance-W1X-I-_x3pvfuu/measurements.json)
- **京广地形在补录后的同一份冻结输入上通过两端计时及沿途抽检。** `9109f1cf` 的 23,164 条响应归档无请求缺件，广州、北京分别在 883、600 ms 达到 1.25 px，主线程 P99 为 9.81、7.14 ms，最长后台单步为 0.9、1.4 ms。两段各提交 240 次参考圆弧相机更新，提交间隔均在两个 60 Hz 帧周期内。独立实绘核验去程和返程各抽五处，每处 968,960 个像素均绘制高于 L0 的地形且无漏绘，两端拓扑和视图匹配，两轮关闭通过。[第二轮计时](../viewer_verify_output/performance-W2G-T-ud73vqh0/measurements.json) · [同归档十处实绘覆盖](../viewer_verify_output/flight-coverage-dza611_y/report.json)
- 合并包 `97f1c614` 的京广地形首次试跑使用 23,163 条旧归档，出现一条不同的未封存地址。补录后封存 23,165 条响应，已在同归档通过无缺件计时和实绘覆盖抽检。广州、北京分别为 833.2、648.4 ms 满收敛，主线程 P95/P99 分别为 5.85/7.86、5.39/7.11 ms，最长后台单步为 0.5、0.6 ms。两程各 240 次按参考圆弧更新，最大提交间隔为 19.8、18.3 ms。实绘抽取去返程各五处，每处 968,960 像素都绘制高于 L0 的地形，无缺口，两端参考拓扑和视图匹配。计时与实绘两轮均通过关闭核验。[合并包计时](../viewer_verify_output/performance-W2G-T-st6yuzkk/measurements.json) · [合并包实绘覆盖](../viewer_verify_output/flight-coverage-3hy0u6o_/report.json) · [补录摘要与代理关闭](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/terrain-shared-layout-exact.iwWnJ6TR/receipt.json)
- 原地形包 `5f79727f` 在首次计时的同一份 23,163 条输入上，另请求 32 个不同的未封存地形地址。旧包该轮作废；当次 `9109f1cf` 零缺件。关闭后两轮的资源计数均已清零。[原包缺件与关闭状态](../viewer_verify_output/performance-W2G-T-loeeimtg/run.json)
- 北京斜视地形在 `b1fef1af` 带探针的诊断中，249 次航向提交零漏帧，166.4 ms 满收敛，主线程 P99 为 12.57 ms，最长后台单步为 6.2 ms。探针比较相邻成功提交的相机对象、绘制状态和有序片段，未发现满足全部条件的重复提交。三条路线的合并候选包 `97f1c614` 已构建，按同包复测。[斜视绘制探针](../viewer_verify_output/performance-W3-T-irjxf9zt/measurements.json)
- 北京天地图热缓存滚轮的采样状态复用候选 `31bf31f3` 前六次有效正式轮次有三轮全阶段通过，旧对照 `5f79727f` 有一轮全阶段通过。旧对照第六轮再次拉近的主线程 P99 为 14.87 ms，其他两个阶段通过。[滚轮配对账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-sampler-bindings-wheel/runs.jsonl) · [第六轮对照](../viewer_verify_output/performance-W1X-I-te88v2ik/renderer-frames.json)
- 该早期配对的第九轮对照在计时前等待 `frozen-geometry` 提交超时，SDK 级关闭未返回，整次留为无效。浏览器容器、自动化进程及本地离线夹具均已退出，配置目录已删除。此前已保存的对照七轮及候选八轮继续作为诊断数据。[超时阶段与关闭记录](../viewer_verify_output/performance-W1X-I-uutnjy29/measurements.json)
- **12 月 1 日 13:35，原统一候选正式验收地形 0/12、影像 0/24，联合验收待分项通过。** 使用北京—巴黎的原矩阵在同一包 `41128d37` 上取得 60 个有效正式轮次，覆盖七个组合，其中 19 轮每个阶段均达标。五个组合测满十轮，均未全项通过。京广路线和新候选按各自输入与包编号统计。桌面功能基线运行于本机 18766。[同包验收报告](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/desktop-release-qualification-1335.json)
- **京广地形首次完成无缺件的硬件计时，两端单轮均通过。** `9109f1cf` 使用 23,163 条冻结响应，广州、北京落点分别在 850.3、616.8 ms 达到 1.25 px，参考视图、拓扑与覆盖一致。两段各有 240 次圆弧相机提交，主线程 P95/P99 分别为 5.89/6.57、5.80/7.56 ms，后台最大单步 0.7、0.6 ms，受管内存上界 257.06、264.82 MiB，关闭已清零。同包独立画面见证的十处均无缺口，每处 968,960 像素均绘制 L0 以上地形。该见证另发出一条未封存请求，已经补录并安排整轮复验。[无缺件计时](../viewer_verify_output/performance-W2G-T-1x1qs5hz/measurements.json) · [十处实绘覆盖](../viewer_verify_output/flight-coverage-fxz_uuav/report.json)
- 探针初版在遍历尚未解析绘制列表的批次时打断了京广飞行。已跳过未就绪批次并单独记录探针异常，修正后用同一旧输入取得十幅完整掩码，所有采样地表无缺口。因该输入仍有两个未封存地址，其整轮继续判为失败。[原始探针错误](../viewer_verify_output/performance-W2G-T-9nelzcom/measurements.json) · [修正探针复验](../viewer_verify_output/flight-coverage-zvqdla_y/report.json)
- 相机投影复用候选 `b1fef1af` 的天地图热缓存滚轮三段均通过，满收敛 187.3–212.5 ms，输入 P95 4.7–16.3 ms，零漏帧。斜视地形同包满收敛 132.7 ms，后台最长步骤降到 1.6 ms，主线程 P99 仍为 13.30 ms。针对斜视地表计划，同一采样布局的几何报价已在单次计划内共用，1,333 片段从 1,333 次报价降至 8 次；用三个真实端点的 12 个计划核对输出及资源顺序完全一致。相机、布局、采样状态和飞行优化已整合到下一候选，三条路线的地形及双源影像分项复验已开始。[滚轮回放](../viewer_verify_output/performance-W1X-I-tuess1gf/measurements.json) · [斜视回放](../viewer_verify_output/performance-W3-T-blgyyhml/measurements.json) · [计划逐项对照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/terrain-layout-quote-parity.json)
- **合并包 `863aa91b` 的北京滚轮地形、京广 Blue Marble 影像及斜视 Blue Marble 影像各通过一次硬件回放。** 滚轮地形三个阶段满收敛为 886.8、166.2、169.1 ms，最长后台单步 0.7 ms。京广影像两端分别在 241.4、233.3 ms 达到源上限 L7。斜视影像全 249 个航向零漏帧，299.2 ms 达到 L7，后台最长单步正好 2.5 ms。同包京广天地图两端色差为零，满收敛 549.7、499.4 ms。返京的 5.9 ms 后台单步超限，时间窗口里唯一匹配的 DOM 任务墙钟为 6.59 ms，线程 CPU 为 6.58 ms。带探针的另一轮未重现超时。[滚轮地形](../viewer_verify_output/performance-W1X-T-_s14y3ru/measurements.json) · [京广 Blue Marble](../viewer_verify_output/performance-W2G-I-8i83nrfi/measurements.json) · [斜视 Blue Marble](../viewer_verify_output/performance-W3-I-mxd41lnn/measurements.json) · [京广天地图返京归因](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/guangzhou-tianditu-combined-return-atomic.json)
- 同包斜视地形 249 次航向均按下一可绘制帧提交，132.8 ms 满收敛，主线程 P99 为 12.36 ms，最长后台单步为 4.8 ms。探针复跑将一个 3.8 ms 后台单步定位到停手后 104 ms 生成目标地表计划的第 418 个步骤。独立覆盖见证用 `5f79727f` 按实际地形层级编码，五处均无地表漏绘，高于 L0 的地形每处覆盖 52.5–67.2 万像素，终点参考视图及拓扑一致。相机护地和绘制共用投影的试验对 249 个航向逐一核对矩阵及护地状态，结果完全相同。每 9,960 次预览的六组交替试验中位耗时从 155.0 ms 降至 89.6 ms，实际帧收益由硬件复验判断。[正式测试器回放](../viewer_verify_output/performance-W3-T-9oxfsqc_/measurements.json) · [定位迭代器的探针轮](../viewer_verify_output/performance-W3-T-v6vo5trf/measurements.json) · [地形覆盖见证](../viewer_verify_output/flight-coverage-8j5lfyo3/report.json) · [相机投影对照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/render-guard-projection-parity.json)
- `863aa91b` 完成七项本机 Web 产品回归，覆盖独立消费者、Worker 和 Direct 球面、平面、WebGL1 以及两种图源的地形影像滚轮更新。七个浏览器配置目录均已删除，本地夹具和两个原生进程均正常退出。[产品回归回执](../viewer_verify_output/web-product-b2zzzidd/report.json)
- 京广地形候选最新 23,013 条输入的回放，两端仍分别在 833.3、632.0 ms 稳定到 1.25 px，后台最大单步为 0.6、1.0 ms。途中有 9 个未封存地址，出现在三块已实测网格区域。两种交错网格均已纳入补录范围，同时已安排沿途像素核对保留缺件轮次的实际画面，整轮按输入完整性判定。[最新回放完整性](../viewer_verify_output/performance-W2G-T-fzk0inau/run.json) · [三处网格范围](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/intermediate-corridor-level-cells.json)
- 京广实际选片探针记录 96 次数值阶段，把离线缺失的 34 个地址全部关联到实际请求。33 个出现在运动中按落点目标精度选择时，一个出现在中等精度。中等精度候选 `9109f1cf` 在与原包相同的 22,796 条输入上把单轮缺件由 47 降至 6，两端诊断收敛为 849.9、583.8 ms。去程一项 9.6 ms 后台超步所在的可能 DOM 任务墙钟为 9.78 ms，线程 CPU 为 0.29 ms，具体等待点待定位。补录这 6 条后另一轮仍发现 6 条新地址，两端分别为 815.7、632.9 ms。官方计时和沿途覆盖仍待同一份完整输入。[按选择阈值归因](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/missing-ground-by-selection-threshold.json) · [同输入帧诊断](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/intermediate-terrain-frame-diagnostic.json) · [后续录制结果](../viewer_verify_output/performance-W2G-T-ujeuy3ne/run.json)
- 用同一个数值核心复算京广实测相机，共补录 34 条直接缺件及 128 条依赖，达到本轮新增依赖上限。CPU、任务、捕获和代理连接均清零。新快照共 22,958 条，原合并包仍请求 32 个未封存地址。已安排把该快照和中等精度候选的补录按摘要合并，再验证中等精度候选。沿途见证按实际绘制的地形层级统计地形组，影像组继续记录纹理层级，并按提交时的永久根深度分段生成像素掩码。[数值复算回执](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/terrain-catalog-a0zxmt6j/terrain-live-corridor-y2_bxb4v/terrain-observed-poses-f_jzzlqx/receipt.json) · [原包新输入回放](../viewer_verify_output/performance-W2G-T-xsjlksc6/run.json)
- 滚轮采样状态复用 A/B 前两个正式配对中，候选 `31bf31f3` 一轮全通过，另一次再次拉近的主线程 P99 超限。对照 `5f79727f` 两轮均超限。合入减少临时分配后的 `863aa91b` 通过六组聚焦回归，同包首次天地图热缓存回放三段全部通过，满收敛为 211.3、170.9、211.1 ms，输入 P95 为 7.3、5.5、7.3 ms，零漏帧及零参考色差。同包斜视、地形和京广两图源已进入独立复验。[A/B 逐轮账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-sampler-bindings-wheel/runs.jsonl) · [新合并包滚轮回放](../viewer_verify_output/performance-W1X-I-j9e0p9xc/measurements.json)
- 减少临时分配的 `38f59dbd`，北京天地图 Worker 热缓存三个滚轮阶段均通过单轮检查，输入 P95 为 8.1、7.2、7.5 ms，满收敛 204.3、194.7、210.3 ms，主线程 P99 均低于 10 ms，参考色差为零。斜视 Blue Marble 同包回放在 271.2 ms 达到 L7，249 次航向均提交且零漏帧，最长后台单步为 2.6 ms，仍超出 2.5 ms。用三个实绘端点的地形、精度和纹理绑定核对了 12 个计划，规划输出及首批瓦片顺序与父包完全相同。[滚轮回放](../viewer_verify_output/performance-W1X-I-xmi__nt1/measurements.json) · [斜视回放](../viewer_verify_output/performance-W3-I-rjl1ipjw/measurements.json) · [规划对照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/terrain-allocation-plan-parity.json)
- 京广地形实飞采集补录 29 条已知响应和沿途新增 14 条，浏览器退出后代理上游连接为零。封存后离线复跑仍缺 47 个不同地址，两端诊断收敛为 832.7、467.0 ms。新探针对每条请求记录实际选片相机和误差阈值。另一独立候选在飞行期间沿用原数值核心的中等精度阶段，抵达后立即执行配置精度的选片，即使最后一次中等精度已经用了同一相机。相机、地表和预算回归通过，冻结输入上的沿途画面覆盖与终点精度待复验。[采集清理](../viewer_verify_output/performance-W2G-T-sna_3ue6/run.json) · [离线复跑](../viewer_verify_output/performance-W2G-T-3gd_a9xt/run.json)
- 京广试验验收器已用合并包实测验证两个端点和参考圆弧，验收报告识别 36 个分测组合。将北京—巴黎轨迹摘要用于同一试验记录时，验收器拒绝该记录。[路线摘要校验](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/route-qualification-integrity.json)
- **北京滚轮天地图热缓存采样状态候选 `31bf31f3` 首轮三个阶段全部通过。** 输入 P95 为 8.1、10.4、5.7 ms，零漏帧；主线程 P99 为 10.53、5.81、4.91 ms，后台最大单步不超过 0.9 ms。首批细节 156.1–162.3 ms，满收敛 359.1–364.8 ms，参考色差为零。保持相同冻结数据、参考几何及硬件，已启动与 `5f79727f` 交替重复验收。[单轮回放](../viewer_verify_output/performance-W1X-I-pkavyctc/measurements.json) · [配对矩阵](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-sampler-bindings-wheel/matrix.json)
- **合并包京广天地图独立影像已完成无缺件回放，画质通过。** 两端无漏绘、参考颜色差为零，分别在 532.5、466.4 ms 达到 1.25 px。广州主线程 P99 为 12.99 ms，去、返程最长后台步骤分别为 4.4、3.5 ms。Blue Marble 同包复验在 232.5、233.6 ms 达到 L7，两端参考一致，返京 3.0 ms 的后台步骤仍超限。两图源均沿参考圆弧提交，资源清零。早一轮天地图复测误用了 Blue Marble 输入，已按正确摘要重跑，该轮保留为无效记录。[天地图硬件回放](../viewer_verify_output/performance-W2G-I-gjxcc_i8/measurements.json) · [Blue Marble 硬件回放](../viewer_verify_output/performance-W2G-I-vh0bk9w1/measurements.json) · [无效轮次](../viewer_verify_output/performance-W2G-I-nugiaw8y/run.json)
- 合并包北京滚轮地形的首次近景和再次近景通过单轮门槛。三个阶段满收敛为 875.9、153.7、172.9 ms，零漏帧，返回全球时主线程 P99 为 12.64 ms，超过 12 ms。合并包 Blue Marble 斜视影像 249 次航向均提交且零漏帧，295.3 ms 达到 L7。该轮最长后台步骤 2.9 ms，另一次带探针的回放将 3.4 ms 最长步骤定位到首批影像筛选迭代器的第 310 次推进，外层 DOM 任务用时 4.10 ms，其中线程 CPU 为 2.29 ms。[滚轮地形](../viewer_verify_output/performance-W1X-T-17zg4htl/measurements.json) · [斜视影像](../viewer_verify_output/performance-W3-I-191h1x_4/measurements.json) · [迭代器诊断](../viewer_verify_output/performance-W3-I-c0_a3rwt/measurements.json)
- 北京首次滚轮的独立堆采样共取得 745 个样本，其中 SDK 主线程 JavaScript 约占 9.20 MB。较大的分配路径包括地表计划生成、纹理绑定和纹素投影误差计算。候选已去除这些路径中的临时记录和迭代器，并跳过已就绪纹理的首批筛选计算。图源适配、投影精度、帧管线和相机回归通过，硬件对照已排队。[堆分配采样](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/warm-wheel-allocation-sample.json)
- 京广地形根据 18 个相机的数值请求共补录 200 条响应，四次采集均确认代理连接归零。新快照含 22,753 条响应，合并包实际飞行仍有 29 个不同的未封存地址。两端诊断收敛为 883.3、483.6 ms，广州最长后台步骤 9.1 ms。已安排先补实际缺件，再在新增请求 128 条的限额内沿同轨迹采集，封存后按原门槛复验。[数值补录](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/terrain-catalog-a0zxmt6j/acquisition.json) · [合并包实际缺件](../viewer_verify_output/performance-W2G-T-ur1fw6ww/run.json)
- **北京原生滚轮仍有一帧响应差距。** 合并包 `5f79727f` 的天地图独立影像 Worker 热缓存回放中，首次近景、返回全球、再次近景的首批细节分别为 182、160、180 ms，满收敛分别为 386、363、391 ms。三段参考颜色、拓扑及覆盖通过，均在下一可绘制帧使用新相机。首次近景输入到提交 P95 为 17.9 ms，超过 16.7 ms 门槛。该段 63 个真实滚轮事件中，两个到页面时已超时，另两个在绘制时越过门槛。[实测与画质](../viewer_verify_output/performance-W1X-I-ua0joxgg/measurements.json) · [输入分段](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/integrated-warm-wheel-input.json)
- 已确认纹理全部驻留时一次提交的候选 `cb5d17d0`，用同一测试器及天地图 Worker 热缓存输入复验。三段首次细节为 172.0、152.8、174.6 ms，满收敛为 209.2、186.6、208.8 ms，输入到提交 P95 为 5.1、5.1、6.2 ms。三段均无漏帧，五处参考颜色、拓扑和覆盖一致，销毁后资源归零。首次近景主线程 P99 为 12.89 ms，超过 12 ms 门槛。每包各一次，输入与主线程尾延迟仍待重复验证。[逐阶段回放](../viewer_verify_output/performance-W1X-I-3ehmgzvq/measurements.json) · [主线程占用](../viewer_verify_output/performance-W1X-I-3ehmgzvq/renderer-frames.json)
- 该轮首次近景唯一超过 12 ms 的显示区间中，12.89 ms 主线程占用里有 9.11 ms 来自 V8 垃圾回收任务，实绘耗时为 0.2 ms。此前合并包首次近景的慢输入另有绘制耗时，相关全球视图的 363 个可见片段中有 88 对相邻片段共用纹理锚点。专项候选仅在四个实际不可变绑定全部相同时复用采样状态，保留渐变所需的旧纹理。渲染及地表管线回归通过，硬件回放已排队。[驻留纹理回放的慢帧任务来源](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/resident-imagery-wheel-tail-sources.json)
- 合并包 `5f79727f` 的一次斜视地形 Direct 热缓存回放通过所有单轮计时，249 个航向均提交且零漏帧，响应 P95 为 7.2 ms，满收敛为 149.7 ms，主线程 P95/P99 为 8.98/11.89 ms，后台单步最大值为 2.5 ms。参考视图和拓扑一致、缺失像素为零，关闭时资源归零。[单轮回放](../viewer_verify_output/performance-W3-T-2w82maye/measurements.json) · [主线程占用](../viewer_verify_output/performance-W3-T-2w82maye/renderer-frames.json)
- **京广独立回放已取得首份完整的 Blue Marble 影像颜色参考。** Worker 冷缓存两端的首次细节为 219.0、18.4 ms，画面在 233.1、200.5 ms 达到源上限 L7。该轮沿途零未封存请求，两端参考地形及覆盖匹配，浏览器和资源已关闭。独立颜色对照待下一轮。天地图随后一轮两端分别在 531.8、523.6 ms 达到 1.25 px，仍发现两条未封存的在途影像请求，返京有 3.0 ms 的后台单步。地形仍在补录沿途依赖，京广尚未进入正式重复验收。[Blue Marble 录制](../viewer_verify_output/performance-W2G-I-csialj9l/measurements.json) · [颜色参考](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/geometry-W2G-blue-marble/colors.json) · [天地图缺件记录](../viewer_verify_output/performance-W2G-I-hkvy19pd/run.json)
- Blue Marble 独立颜色复验两端参考色差均为零，覆盖及拓扑匹配，去、返程各有 240 次沿参考圆弧的相机提交。两端首批细节为 234.9、34.0 ms，分别用 249.7、232.8 ms 稳定达到源上限 L7，主线程与后台单步门槛均通过。沿途零缺件，浏览器及资源清理通过。本轮通过源上限组的单轮检查，已用相同冻结输入安排 `5f79727f` 复验。[计时与资源](../viewer_verify_output/performance-W2G-I-slicfokr/measurements.json) · [独立颜色核对](../viewer_verify_output/performance-W2G-I-slicfokr/reference.json)
- 京广地形沿实测地址及相邻节点补录 146 条响应后，下一轮两端诊断收敛为 833.2、649.9 ms，仍请求了 38 个不同的未封存地形地址。现用已实绘的 18 个不同参考相机和最新冻结数据离线复算，按数值核心实际排出的请求判断补录范围。[回放完整性](../viewer_verify_output/performance-W2G-T-mm_rl6sp/run.json) · [真实参考相机](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/terrain-route-numeric.optJaaxc/poses.json)
- 北京斜视独立地形候选 `7302f6a3` 在 Direct 热缓存的一次硬件回放中，249 次航向输入均赶上下一帧，输入至提交 P95 为 2.3 ms，满收敛 100.5 ms，后台最长单步 1.9 ms。前一候选在相同输入、测试程序及硬件合成路径上的独立轮次分别为 15.0、133.3、4.8 ms。本轮计时门槛通过，仍须重复验证波动及独立画质对照。[本轮](../viewer_verify_output/performance-W3-T-kz915ay0/run.json) · [对照轮](../viewer_verify_output/performance-W3-T-rodicr37/run.json)
- 地形候选修订 `9e49b05` 让高程重建、输入变更和拓扑共享同一个时间预算。真实 Wasm 回归覆盖了时限已到且仍有多个输入排队的情形。五个固定斜视相机前后各三轮，输入步骤 P99 从 1.48–1.66 ms 降到约 1.28 ms，六轮均请求相同的 2,039 条路径。关闭时限时逐字段及顺序一致；启用 1.25 ms 切片时绘制数和误差一致，五处按成员比较仅槽号和高程修订号不同，枚举顺序也有变化。硬件回放全部 249 次提交赶上下一帧，响应 P95 为 12.6 ms，满收敛 132.5 ms，终点拓扑、视图及覆盖一致。最长后台单步 12.6 ms，超过 2.5 ms。正式轨迹中能包含该单步的渲染主线程任务只有一个，墙钟 12.92 ms、线程 CPU 0.37 ms，具体等待点待查。[硬件回放](../viewer_verify_output/performance-W3-T-mhjubkky/run.json) · [线程计时](../viewer_verify_output/web-perf-baseline.5zOtpV/terrain-input-time-budget/renderer-long-step.json) · [Wasm 构建](../viewer_verify_output/web-perf-baseline.5zOtpV/terrain-input-time-budget/wasm-final.log) · [切片输出](../viewer_verify_output/web-perf-baseline.5zOtpV/terrain-input-time-budget/fields-after-1.25.json)

- 北京滚轮候选 `ce0ee51d`、斜视地形候选 `7302f6a3` 和修复图源退出的飞行候选 `986e8ae5` 已分别通过全部七项产品回归，包含两种图源的滚轮更新及消费者销毁。三个套件各自关闭了夹具。[滚轮产品回执](../viewer_verify_output/web-product-2xm45ud2/report.json) · [斜视产品回执](../viewer_verify_output/web-product-mdleihci/report.json) · [图源退出产品回执](../viewer_verify_output/web-product-lyh3x4_4/report.json)


- **跨洲在途细节可以连续保留，端点预算仍有差距。** V48 同一像素核对下，出发地形包 `a5442a9f` 在十处抽查中五处有地形细节。途中完整地形包 `078abd1a` 十处均有细节，九处每像素均高于 L0，去程 30% 处少一个像素（1280 × 757，坐标 1114、218），两端参考拓扑与覆盖都通过。此轮严格覆盖未通过。另一轮无像素探针的同包计时，巴黎 1,283 ms、北京 1,099 ms，超出 1 秒预算 283、99 ms。最终提交包含 1,166、1,136 个片段，几何池峰值接近 64 MiB。[出发地形](../viewer_verify_output/flight-coverage-ws3d5_it/report.json) · [完整地形](../viewer_verify_output/flight-coverage-yjh6la0v/report.json) · [独立计时](../viewer_verify_output/performance-W2-T-1jzhc66l/measurements.json)
- 固定 Wasm 和 V47，独立回放准备窗口的对照包 `02a86fdc` 两端满收敛 867、550 ms，限制并发的 `9e710c1e` 为 799、566 ms。去程最长后台单步从 7.4 到 12.0 ms，返程从 9.0 降至 0.8 ms。两包两端参考与清理通过。合并完整地形与并发限制的 `da9e70b5` 已构建，核心 358,369 B。在 V48 不加像素探针的出发地形回放又发现两条未封存地址，V49 从实测缺失地址出发有限补录 177 项（39 条 200、138 条 404），共 21,714 条，关闭后无上游连接。合并包在 V49 无探针实测通过参考拓扑及资源关闭，巴黎、北京分别 1,249、1,100 ms，仍高于 1 秒。最长后台步骤分别为 10.1、0.9 ms。沿途十处像素复核继续进行。[合并包计时](../viewer_verify_output/performance-W2-T-ofm3avb0/measurements.json)[并发限制](../viewer_verify_output/performance-W2-T-w922o8r5/measurements.json) · [同 Wasm 对照](../viewer_verify_output/performance-W2-T-mfsmnvcb/measurements.json) · [V49 数据和关闭证据](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v49-acquisition.json)
- 巴黎影像慢轮中，停顿开始于抵达后 62.75 ms，已发出的最后一条 HTTP 响应在 63.30 ms 结束，五个影像任务到 1,694.9–1,699.6 ms 才返回。抵达后 75–1,650 ms 浏览器主线程、I/O 线程和渲染主线程均无新追踪任务，浏览器及渲染合成线程仍有 381、518 个任务。原追踪可以排除 HTTP 本身持续 1.6 秒，尚未定位同步调用或系统等待。离线带调用探针复测没有重现秒级停顿，首次 OS 探针漏掉 Chromium 重写参数的子进程，已修正后重跑。[时序对齐](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-imagery-wait/observed-stall.json) · [首次诊断回放](../viewer_verify_output/performance-W2-I-zfvcsr_d/measurements.json)
- 北京斜视着色对照的 4 个不同相机中，抽出的 8 个独立三角形和各自片段在四次重复读回中逐像素一致。原画面同格式重复的 78 个差异像素中，有 69 个分别匹配根地形和细节地形单独绘制时的颜色。分开两层深度后仍有少数差异，同时改变了整幅画面上十几万至三十多万像素的可见层，严格着色仍待通过。另一次 `66c6ae07` 诊断仍发现 5.5、4.6 ms 的同步错误查询，两次均有更新画面在查询前不足 1 ms 刚提交。修订 `fb0e1c6` 在当时最新绘制的栅栏确认时立即校验，拒绝更旧的回执，保留上传错误和上下文丢失处理。聚焦回归及 `9687b86f` 发行体积通过。[隔离绘制证据](../viewer_verify_output/root-layer-depth-qg_vrez3/report.json) · [GPU 调用证据](../viewer_verify_output/orbit-upload-validation-f1qyfvdn/validation.json)
- 巴黎影像的第二次带系统线程采样回放识别了浏览器、GPU 和 8 个渲染进程，保存了 433 次采样。去、返程分别 599.1、566.2 ms 满收敛，最长后台步骤 1.3、0.9 ms。该轮没有重现秒级等待，浏览器容器及 CPU、GPU、请求全部关闭。[进程采样回执](../viewer_verify_output/flight-imagery-wait-xdd4l22h/report.json) · [回放计时](../viewer_verify_output/performance-W2-I-0p236xzn/measurements.json)
- 当前绘制栅栏触发校验的候选 `9687b86f` 完成一轮北京斜视地形 Direct 热缓存正式测试器回放。249 次转向全部按下一可绘制帧提交，响应 P95 13.6 ms，渲染主线程 P95/P99 为 7.63/9.64 ms，后台最长步骤 1.6 ms，停手后 133.2 ms 满收敛。本轮计时通过，同包七项产品回归全部通过，两种图源滚轮更新和夹具关闭均已核对。重复性正在做十轮交替对照。[同轮硬件实测](../viewer_verify_output/performance-W3-T-k9bns33l/measurements.json) · [产品回归](../viewer_verify_output/web-product-bbz0rju_/report.json) · [交替对照配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-signaled-draw-validation/matrix.json)
- 到达前的粗地形保留试验在北京和巴黎各有 350 条抽样视线命中高于 L0 的片段。两套粗地形含永久根报价 8.28、7.66 MiB。即使按两端视野内精细地形加上一套粗地形直接相加，保守总报价也只有 50.33、49.71 MiB，低于 64 MiB 几何池。修订 `a8aa54f` 回归覆盖源切换、预算压力、Wasm 捕获释放以及无残留关闭。试验包 `083ba0dd` 已生成并进入本机 Web 回放，跨端核心包 359,046 B，超过 350 KiB 发行检查 646 B。实际沿途覆盖与落点耗时仍须通过，之后再决定是否集成。[几何预算与抽样](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-departure-coarse/retention-budget.json)
- 同一 V49 配置的实绘覆盖复核中，完整地形加并发限制包 `da9e70b5` 十处全屏均高于 L0，覆盖、图源及两端参考通过。另一个未加并发限制的全地形包 `078abd1a` 在返京中点有两个漏绘像素。诊断在细节前绘制永久根，随后仅清深度，填补了两个缺口。十处所有原有像素的层级和图源都一致。这一检查仅覆盖离线重绘。[十处覆盖](../viewer_verify_output/flight-coverage-hcyx7nze/report.json) · [根地形独立重绘](../viewer_verify_output/flight-root-fill-b8pp3xas/report.json)
- 已通过一次 V49 无探针回放的 `083ba0dd` 两端达到 1 秒收敛预算，去、返程分别为 864.7 和 616.2 ms。返京出现 10.1 ms 的后台原子步骤；同一期间唯一足以容纳它的 DOM 调度任务耗时 10.75 ms、线程 CPU 0.63 ms。另一次实绘覆盖检查十处均全屏高于 L0，无漏绘和错源，两端拓扑、相机和零残留关闭均通过。取分项高水位合计，第一轮受管 CPU、GPU 和帧缓冲预留合计小于 265 MiB。[无探针计时](../viewer_verify_output/performance-W2-T-fc3ccl6e/measurements.json) · [同包画质](../viewer_verify_output/flight-coverage-tjvups6s/report.json)
- 修订 `12782e5` 将根地形填补应用到桌面飞行的实际绘制，保留细节层原有的深度比较。修订 `89a27b2` 让 Mini Program 构建裁去桌面飞行的分支，检查 Web 与 Mini Program 产物各自包含预期模块。两次离线构建得到相同的包 `b8c47c2b`，核心 358,391 B，通过 350 KiB 检查。候选产物已进入硬件和七项产品回归。进一步将已独立通过斜视单轮与产品验证的当前帧 GPU 校验合入 `d14f620`，合并包 `d23a2c37` 核心 358,379 B，WebGL、帧管线和宿主边界回归通过。该包开始跨洲、斜视、原生滚轮的同包硬件复核。[飞行覆盖包](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-flight-fill-coverage/release/current/manifest.json) · [合并包](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-flight-and-upload-validation/release/current/manifest.json)
- 北京滚轮六个响应未通过阶段的 28 个超时事件均已关联到实际提交。15 个跨过截止时间的阶段是绘制，11 个进入页面时已迟，另两个在开始绘制前超时。15 个绘制阶段超时的样本，对应提交耗时约 0.3–15.6 ms。发布地形批次均标有 363 个片段，当前视锥实际提交的片段数另由 WebGL 探针记录。[提交时间与批次](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/wheel-draw-tail/failed-phases.json)
- 根地形填补包 `b8c47c2b` 通过全部七项 Web 产品回归。V49 实绘复核的十个在途采样全部按 16 个永久根、清深度、再绘制选中地形的顺序提交，十处各 968,960 个像素高于 L0，无漏绘和错源，终点参考与退出通过。同包正式测试器无探针回放去、返程分别为 932.8、650.4 ms，主线程 P95 为 6.03、5.94 ms，后台最长单步分别为 9.7、9.0 ms。另一次诊断去、返程为 932.7、615.8 ms，未捕获超过 2.5 ms 的被测调用，尚待重现慢步。[覆盖](../viewer_verify_output/flight-coverage-bp0fx9ys/report.json) · [无探针计时](../viewer_verify_output/performance-W2-T-3r9lnyh3/measurements.json) · [慢步诊断](../viewer_verify_output/flight-terrain-atomic-8e5cij06/report.json) · [产品回归](../viewer_verify_output/web-product-4nkl06jf/report.json)
- 北京滚轮投影候选 `ce0ee51d` 的同一回放环境新增一轮通过。首次近景满收敛 805.2 ms，三个阶段输入 P95 为 7.0、15.4、7.4 ms，主线程 P99 均低于 10 ms。同期统一候选首次近景 975.8 ms，第二次近景主线程 P99 为 14.09 ms。另一个当前帧 GPU 校验候选的首个交替预热为 149.8 ms 满收敛，后台最长步骤 2.9 ms，未通过 2.5 ms 门槛。[滚轮候选](../viewer_verify_output/performance-W1X-T-kltf1vwo/measurements.json) · [同期对照](../viewer_verify_output/performance-W1X-T-9617ee_m/measurements.json) · [斜视预热](../viewer_verify_output/performance-W3-T-2xzqzur5/measurements.json)
- 把已单独验证的滚轮投影固定、着色器采样器复用、Wasm 内存视图复用和影像绑定复用合入飞行与 GPU 校验分支，构建 `ab7dff33`（提交 `150af18`）。保留原双精度坐标路径，避免把尚有严格像素差异的坐标试验纳入。宿主边界、地形导航、Wasm 扩容、渲染资源清理和投影切换回归通过，Web 包验签通过。Mini Program 核心 358,570 B，超 350 KiB 检查 170 B，作为 Web 硬件试验包继续复核。对原影像慢轮另安排一次临时内存浏览器配置的离线对照，结果不进入当前正式矩阵。[滚轮与影像合并包](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-combined-performance/release/current/manifest.json)
- 北京地形滚轮的硬件绘制探针记录 193 次绘制、12,412 次地形 draw call。该轮四个端到端超时中，三个事件送达页面前已超时，另一个在渲染开始前越过截止时间。对应 WebGL 批次为 0.2–2.8 ms，无单个被测 GL 调用达到 0.9 ms。两次总耗时同为 9.3 ms 的批次分别只含 22 和 363 个实际片段，单个 GL 调用都低于 0.9 ms。原包的默认着色每个片段额外上传一次高度坐标 uniform；新合并包在默认着色省去这项上传，高程调试模式保留。计时收益继续用冻结参考复核。[逐帧及逐事件取样](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/wheel-draw-tail/first-hardware-attribution.json)
- 合并包 `d23a2c37` 的 V49 地形飞行去、返程分别在 915.6、616.1 ms 收敛，后台最长单步 0.6、1.0 ms。返程通过当轮门槛。去程主线程 P99 为 14.87 ms，五帧超过 12 ms。四帧的 Chromium 主帧任务墙钟为 9.06–13.02 ms，线程 CPU 为 0.88–1.27 ms，同帧还有 2.52–2.85 ms 的 DOM 任务。另一帧可见 3.50 ms 增量标记、6.28 ms C++ GC 清扫及后台任务。五处都保留在正式结果，已安排同步 GL 调用探针。[无探针计时](../viewer_verify_output/performance-W2-T-zw7zd_15/measurements.json) · [五帧任务及耗时](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-flight-and-upload-validation/slow-display-spans.json)
- 提交 `5fda946` 使用既有 Terser 在 Mini Program 属性名池生成后重新分配局部变量名，复构并通过发布检查。核心大小由 358,570 B 缩至 356,522 B，Web 的 11 个文件 SHA-256 逐一相同。新完整包 `3d263306` 通过全部七项 Web 产品回归，包含双图源滚轮细节更新，夹具已关闭。原 `ab7dff33` 的回放保留其原包编号。[新包清单](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-combined-performance-pool/release/current/manifest.json) · [产品回归](../viewer_verify_output/web-product-ovwhsoer/report.json)
- 临时内存浏览器配置只替换了诊断容器的配置目录，输入仍为相同 V36，测量证据仍存数据盘。巴黎、北京分别为 598.8、584.6 ms，最长后台步骤 2.4、2.6 ms。采样的浏览器主线程未进入可见的 FUSE 等待，容器与资源均已清零。磁盘配置的第二次诊断也未重现秒级停顿，当前证据不足以归因于配置写盘。[临时内存对照](../viewer_verify_output/flight-imagery-wait-dwt9igm3/report.json)
- 首轮滚轮合并包 `ab7dff33` 的一帧输入、完整主线程和后台时间全部通过，首次北京近景停手后满收敛为 1,149.8 ms，超出预算 149.8 ms。精细地形前的完整粗批次为 220 个片段，提交前耗时 163.0 ms，同输入统一候选先提交的近景粗批次为 7 个片段、86.5 ms。修订 `e1141e9` 将完整粗批次限定在首次显示、飞行中或指定的抵达视图，普通滚轮优先准备可见片段。相机测试验证抵达版本只使用一次，后续滚轮和取消飞行不继承该标记。修订包 `e3be6a48` 完成构建，核心 356,693 B，正在复测同包的滚轮与跨洲。[三个同输入结果](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/wheel-draw-tail/coarse-cut-landing.json) · [候选清单](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-flight-only-coarse-cut/release/current/manifest.json)
- `d23a2c37` 首轮北京斜视地形满收敛 100.1 ms，249 次转向按下一可绘制帧提交，调用至提交 P95 21.1 ms，主线程 P95/P99 16.59/16.67 ms，后台最长步骤 8.5 ms。这轮未通过输入、主线程与后台单步门槛。此前 `9687b86f` 的单轮通过仍只适用于原候选。[斜视回放](../viewer_verify_output/performance-W3-T-qgf4yjs_/measurements.json)
- 对齐同一北京斜视路线的两轮真实浏览器追踪，`d23a2c37` 的八秒测量中 DOM 调度后台任务共用 7,202 ms，绘制提交中位 0.4 ms。独立候选 `9687b86f` 的相同后台任务用时 1,359 ms。合并分支遗漏了连续公开相机预览的预算与选片合并。提交 `56a4099` 恢复两项调度措施，保留内置飞行预览标记，调度、相机与帧管线回归通过。候选 `e41f673e` 已通过 350 KiB 和宿主边界，正在等待同包斜视地形和影像回放。[后台时间证据](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-flight-and-upload-validation/orbit-background-dominance.json) · [发行清单](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-coalesced-camera-preview/release/current/manifest.json)
- 复核 `d23a2c37` 去巴黎的五个超时显示帧，其中四帧在 SDK 绘制已用 8.6–12.4 ms 后仍运行了 2.52–2.85 ms 的单个 DOM 任务。离线只减去这四个后置任务，原帧占用 P99 从 14.87 ms 变成 12.61 ms，两帧降至 12 ms 内。该计算未改变正式成绩。提交 `390c505` 在真实提交后用该帧已花的前台时间扣减后台配额，桌面 Worker/Direct 分别使用 8/12 ms，仍保留 2.5 ms 后台上限和 rAF 暂停后的有界恢复。调度、窗口切换及释放单测通过，`b23bb5cb` 发行核心 356,924 B，与 `e41f673e` 的 V49 实测已提交。[逐帧计算](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-shared-foreground-budget/trace-counterfactual.json) · [构建清单](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-shared-foreground-budget/release/current/manifest.json)
- 硬件回放 `e3be6a48` 将北京首次近景满收敛从上轮 `ab7dff33` 的 1,149.8 ms 缩至 1,000.8 ms，仍超 1 秒预算 0.8 ms。该段原生滚轮输入 P95 为 17.6 ms，超出约 0.9 ms，下一可绘制帧漏提交为零。三个阶段的主线程、后台原子步骤、参考拓扑和覆盖均通过，回程与二次放大分别在 161.8、183.5 ms 满收敛。[滚轮原始回放](../viewer_verify_output/performance-W1X-T-_n6r2wgo/measurements.json)
- `d23a2c37` 的 V49 地形飞行带 GL 调用探针复测，去、返程分别为 883.1、666.1 ms，单个被测同步 GL 调用均低于 2.5 ms，CPU、GPU、请求清零。该轮未复现先前的去程主线程超时，超时归因仍待验证。[探针与清理](../viewer_verify_output/flight-terrain-atomic-uqhiqai6/report.json)
- `e3be6a48` 在同一 V49 跨洲地形 Worker 冷缓存的单轮中，去、返程分别于 965.9、666.3 ms 满收敛，主线程 P95/P99 分别为 5.94/7.08、5.80/6.36 ms，最长后台单步为 1.0、0.6 ms。两个落点参考拓扑、相机和覆盖均通过。`e41f673e` 的同路线单轮去、返程分别为 865.8、632.3 ms，去程主线程 P95/P99 仍为 11.05/14.96 ms。两个包均保留原编号，分开累计。[限制粗批次回放](../viewer_verify_output/performance-W2-T-svry61rm/measurements.json) · [相机合并回放](../viewer_verify_output/performance-W2-T-lvuub148/measurements.json)
- `e41f673e` 在同一固定输入的斜视地形 Direct 热缓存中，249 次航向调用有 204 次等到下一次浏览器显示回调才开始绘制。等待绘制中位数为 16.3 ms，绘制中位数为 5.5 ms，206 次绘制超过提前提交设置的 2.5 ms。调用至提交 P95 为 25.4 ms，主线程 P99 为 15.16 ms，停手后 132.7 ms 满收敛。此前 `9687b86f` 有 236 次在同回调开始绘制，调用至提交 P95 为 13.6 ms。候选 `23d2c786` 允许当前图源、当前选择的已就绪地形在兼容预览时提交，旧选择和旧图源仍被拒绝。候选 `a839e494` 同时按显示时钟余量和桌面 Worker/Direct 的 8/12 ms 预算决定能否提前提交，后台仍使用原 2.5 ms 上限。帧管线、相机调度和地形导航回归通过，两个候选已完成离线构建并进入同条件硬件回放。[逐调用对齐](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-preview-display-budget/heading-frame-alignment.json) · [剩余帧预算候选](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-preview-display-budget/release/current/manifest.json)
- `e41f673e` 的 Blue Marble 斜视影像 Direct 热缓存单轮通过该图源的 L7 上限用例。首次细节 0.2 ms，达到 L7 用时 340.7 ms，输入 P95 为 4.5 ms，主线程 P99 为 8.3 ms，最长后台单步 1.3 ms。终点无缺口，参考颜色一致。相同用例已为 `a839e494` 安排回放。[图源上限回放](../viewer_verify_output/performance-W3-I-m9vvxeil/measurements.json)
- `b23bb5cb` 的 V49 地形去、返程分别于 899.8、700.2 ms 满收敛。去程主线程 P95/P99 为 6.55/12.12 ms，对照 `e41f673e` 为 11.05/14.96 ms，仍超 P99 上限 0.12 ms。去程出现 9.5 ms 的后台原子长步，对照为 0.6 ms。两包两端画质均通过，仍需复测主线程尾部与后台长步的重复性。[前台计入配额的回放](../viewer_verify_output/performance-W2-T-xuswc2fl/measurements.json)
- 同条件斜视地形中，`23d2c786` 的航向响应 P95 为 25.5 ms。`a839e494` 降至 14.9 ms，249 次航向均赶上下一可绘制帧，133.7 ms 达到地形满收敛，参考拓扑、画面和清理均通过。主线程 P99 为 15.42 ms，最长后台单步 3.9 ms，两项仍超预算。最慢的显示间隔同时包含绘制、DOM 调度和 V8 回收任务。`a839e494` 的同条件 Blue Marble 影像响应 P95 为 1.2 ms，328.4 ms 达到 L7，主线程 P99 为 7.60 ms，后台仍有 3.5 ms 慢步。[地形对照](../viewer_verify_output/performance-W3-T-9jztca4k/measurements.json) · [剩余预算地形](../viewer_verify_output/performance-W3-T-dzw909_r/measurements.json) · [同包影像](../viewer_verify_output/performance-W3-I-qxuah8pe/measurements.json)
- `b23bb5cb` 的 V49 诊断回放在原生后台计时处登记首次超过预算和持续增大的原子最长步骤，可关联迭代器调度位置和 Chromium 线程 CPU 时间。本轮去、返程分别为 882.8、616.2 ms，后台最长单步为 0.5、0.7 ms，未复现原 9.5 ms 长步。相机、参考拓扑、覆盖与清理通过。该轮保留其诊断摘要。[迭代器诊断](../viewer_verify_output/flight-atomic-iterator-2bj8_5ct/report.json)
- 京广候选路线 `W2G` 的首次天地图采集在广州落点绘制了 381,821 个 L11 像素及 587,139 个 L12 像素，画面覆盖 968,960 像素。约 30 秒采集窗口结束时地形仍在细化，最迟一批在抵达后约 29.3 秒发出的地形请求到约 30.4 秒才返回。该轮终点显示的影像误差为 2.83 px，返京达到地形和影像目标。本次补录 183 条响应，浏览器和夹具退出，代理上游连接清零。广州的独立地形参考采集使用现有的 90 秒窗口。两图源录制完成后，封存输入并在固定地形上验证影像精度。京广与北京—巴黎按各自路线统计。[天地图采集状态](../viewer_verify_output/performance-W2G-J-0016gtay/run.json) · [画面与资源时序](../viewer_verify_output/performance-W2G-J-0016gtay/measurements.json)
- `W2G` 的 Blue Marble 采集补录 189 条响应，广州和北京的实际画面均为 968,960 个 L7 像素。广州端地形仍在细化，未取得当前视图稳定的 L7 收敛计时。返京通过地形目标和 L7 稳定观察。两图源采集进程均已退出，记录的代理上游连接为零。[Blue Marble 采集状态](../viewer_verify_output/performance-W2G-J-28nc9y0_/run.json) · [两端实绘](../viewer_verify_output/performance-W2G-J-28nc9y0_/measurements.json)
- 京广天地图的独立地形录制通过两端 1.25 px 参考门槛，广州、北京可见地形片段分别为 519、588。广州在采集网络下用时 43.0 秒，采集补录 209 条响应，关闭后 CPU、GPU、请求和代理上游连接均为零。用广州参考几何独立估算，56 张候选纹理可达到 1.2497 px 的误差上界，几何和纹理稳态估算合计 37.06 MiB。现有采集库缺广州端 67 条影像响应，其中 34 条为 L13，另缺北京端两条祖先响应。已安排按两图源参考几何补录所需响应、封存并离线核对实际绘制颜色。[地形参考](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/geometry-W2G-tianditu-img-c/receipt.json) · [广州精度估算](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/tianditu-density-guangzhou.json) · [瓦片库存](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/tianditu-endpoint-inventory.json)
- 京广独立地形已封存 22,295 条响应，输入摘要为 `4fab87dd…`，与天地图地形参考所记录的输入一致。Worker 冷缓存单轮采用 `e3be6a48` 和这份只读快照，使用广州及北京两个参考拓扑与实际覆盖进行检查。影像输入继续补录，两项分开计时。[地形输入清单](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/terrain-replay-v1.inventory.json)
- Blue Marble 的独立地形参考录制补录 14 条响应并完成资源清理。两种图源的参考相机、可见地形拓扑和覆盖掩码在两个落点均一致，每处均覆盖 968,960 像素。按已录制几何估算，Blue Marble 广州和北京落点的影像误差上界分别为 44.49、40.19 px，超标象限由图源层级封顶，地形锚点未限制这些象限。京广 14 km 近景用于核对实际 L7 和稳定时间，可达 1.25 px 的视图另作全精度验收。[逐像素地形对照](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/terrain-reference-pair.json) · [广州影像估算](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/blue-marble-density-guangzhou.json) · [北京影像估算](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/blue-marble-density-beijing.json)
- 京广首轮离线地形回放请求到 38 个未封存的在途地形地址，现有输入未通过完整性验收。诊断记录显示，广州、北京两端分别于 883.4、700.4 ms 达到参考精度，可见拓扑一致、覆盖缺失像素为零。各有 240 次相机位置更新，最大更新间隔分别为 28.6、18.3 ms，两个方向均沿参考圆弧。浏览器和资源已清理。按这 38 个实际地址补录并在独立只读快照上复跑。[原始输入失败](../viewer_verify_output/performance-W2G-T-17ci4svg/run.json) · [诊断对照](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/terrain-initial-diagnostic.json)
- 京广落点影像已补录 70 条响应，广州和北京的天地图规划分别需要 115、129 条响应，Blue Marble 每端 8 条，全部已取得 HTTP 200，代理上游连接已清零。冻结后开始用各自的参考几何验证实际采样和落点颜色。[端点影像库存](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/endpoint-acquisition.json)
- 京广首轮天地图独立影像回放为零实时地形准备、零未冻结几何工作，终点地形拓扑与参考一致。广州落点 557.9 ms、北京落点 516.7 ms 稳定到 1.25 px 内，两个画面均只使用实际 L12/L13 纹理并覆盖 968,960 像素。途中触发 24 个未封存影像地址，整轮按输入缺件保留，未写入验收颜色。已安排只补录这 24 条在途响应并复跑。[影像回放](../viewer_verify_output/performance-W2G-I-rfo7ifyb/measurements.json) · [输入完整性失败](../viewer_verify_output/performance-W2G-I-rfo7ifyb/run.json)
- 对同输入的斜视地形单轮，`a839e494` 启动 39 个绘制方案，37 个取消，后台执行 127,721 个步骤，GPU 绘制调用 239,045 次。对照 `9687b86f` 启动 36 个方案，33 个取消，后台执行 78,220 个步骤，GPU 绘制调用 244,378 次。候选 `0b583362` 在外部相机持续更新期间，给与最新预览兼容且仍属当前地形版本及图源的方案最多一个额外选择周期。停止、切换到不兼容相机及下一次选择周期均按最新视图推进。现有飞行到达及普通相机变化用例、帧管线和调度回归通过，硬件已排队。[对照原始记录](../viewer_verify_output/performance-W3-T-wz0y1l8q/measurements.json) · [候选构建清单](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-compatible-stage-grace/release/current/manifest.json)
- `0b583362` 的同条件斜视地形回放仍为 249 次转向零漏帧，输入 P95 为 14.9 ms，终点 148.8 ms 满收敛、无缺口且同参考。取消的方案由 `a839e494` 的 37/39 变为 35/38，后台最长单步由 3.9 降至 2.5 ms。主线程 P99 仍为 15.13 ms，超预算 3.13 ms。同一时段的 CPU 调用采样对照已排队，用于查耗时来源，采样结果与正式计时分开。[无探针回放](../viewer_verify_output/performance-W3-T-dy6xof8_/measurements.json)
- 斜视 CPU 诊断的两轮各采样约 8.5 秒。`9687b86f` 的纹理矩形更新和顶点准备各约 283、281 ms。`0b583362` 的 `uniform3fv` 为 188 ms，对照为 44 ms。终点参考几何 1,333 个可见片段中，有 511 个片段的原点与上一片段完全相同。候选 `673403be` 在同一次桌面绘制内保留这类已上传的原点，并检查每个片段仍收到正确值，包含有符号零、深度分段和着色程序切换。硬件回放已排队。[对照采样](../viewer_verify_output/orbit-js-profile-uy1cfc7e/report.json) · [合并包采样](../viewer_verify_output/orbit-js-profile-f25e8vy5/report.json) · [原点候选清单](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-reuse-origin-uniform/release/current/manifest.json)
- 顶点准备实验 `e1e02163` 将三角格的行偏移移至外层，按原来的顺序求边和法线。24 组测试覆盖球面、平面、尖角和退化位置，输出字节与协作让步次数完全一致。六组交替微测中，每 100 个 64 维网格的中位耗时由 22.13 降至 17.29 ms。候选离线构建与帧管线画质检查通过，整帧硬件结果待测。[顶点候选清单](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-normal-row-offsets/release/current/manifest.json)
- 新回归证明绘制回调先在新显示帧登记前台耗时、后台恢复回调随后执行时，原实现会清空该帧额度，额外执行后台步骤。`d930df5d` 保留正常显示帧中已记的耗时，仅在挂起超时仍对应原耗尽帧时恢复预算。修复覆盖正常显示回调、延迟超时和挂起回退，硬件对照已排队。[调度候选清单](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-preserve-resume-frame-budget/release/current/manifest.json)
- 京广第一批在途缺件获得 28 条有效地形和 10 条服务确认的 NoData，清理验证通过。新版输入下两端诊断收敛为 849.8、533.3 ms，但新路径继续细分时仍触发 38 个未封存地址，本轮保留为失败。第二批确切地址已进入补录流程。[第一批在途响应](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-guangzhou-v1/terrain-corridor-nrw85de8/acquisition.json) · [第二轮回放](../viewer_verify_output/performance-W2G-T-bywhsfo8/run.json)
- Blue Marble 京广独立影像回放两端实测满屏 L7，广州、北京分别在 249.8、250.1 ms 开始稳定保持该画质。该轮有 14 个在途地址尚未封存，补录及复跑已启动。[Blue Marble 回放](../viewer_verify_output/performance-W2G-I-j52tajcp/measurements.json)
- 同输入斜视地形中，`e1e02163` 主线程 P99 为 12.70 ms，转向响应 P95 为 9.7 ms，后台最长单步 3.4 ms。`673403be` 主线程 P99 为 14.04 ms，转向响应 P95 为 6.5 ms，后台最长单步 2.1 ms。两轮都是 249 次零漏帧、参考画质与清理通过。三项修订已合入 `5f79727f`，通过相关单测与构建，串行复验北京滚轮 T/I 和斜视 T/I。[顶点回放](../viewer_verify_output/performance-W3-T-yeuokk9i/measurements.json) · [原点回放](../viewer_verify_output/performance-W3-T-uzsa1wik/measurements.json) · [合并候选清单](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-candidate-integration/release/current/manifest.json)
- 北京滚轮天地图热缓存的六次正式轮次共十二个近地阶段。五个首批细节超时阶段在 170.6–216.6 ms 开始绘制细节，渐变结束后为 327.6–372.4 ms。其余七个阶段直接呈现未混合细节，为 169.2–185.9 ms。实验仅在桌面同图源、同选区的完整精度细化已确认纹理驻留时一次提交。新上传纹理仍从原祖先过渡。GPU 所有权、冷缓存及显式过渡回归通过，原口径硬件复测已安排。[逐阶段对齐](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/warm-wheel-first-detail.json)
- 正式桌面硬件测试器已集成到功能主工作树（`fdc8a5d`）。测试器摘要与原矩阵完全相同，并在快速滚轮、跨洲影像与斜视各重算一个正式样本，三个与原账本逐字段一致。帧时钟、航向输入和浏览器调度优先级的回归通过。

| 组合 | 整轮通过 / 已测 | 原始账本 |
| --- | ---: | --- |
| 北京滚轮，地形，Worker 冷缓存 | 3 / 10 | [地形滚轮](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-wheel-terrain/runs.jsonl) |
| 北京滚轮，天地图影像，Worker 冷缓存 | 5 / 10 | [影像滚轮](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-wheel-imagery/runs.jsonl) |
| 北京滚轮，天地图影像，Worker 热缓存 | 0 / 6 | [影像滚轮](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-wheel-imagery/runs.jsonl) |
| 北京—巴黎往返，地形，Worker 冷缓存 | 4 / 10 | [地形飞行](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-flight-terrain/runs.jsonl) |
| 北京—巴黎往返，天地图影像，Worker 冷缓存 | 3 / 10 | [影像飞行](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-flight-imagery/runs.jsonl) |
| 北京—巴黎往返，天地图影像，Worker 热缓存 | 4 / 4 | [影像飞行](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-flight-imagery/runs.jsonl) |
| 北京斜视，Blue Marble 影像，Direct 热缓存 | 0 / 10 | [斜视影像](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-orbit-blue/runs.jsonl) |

- 天地图影像独立、Worker 冷缓存，北京首次拉近的十轮首批细节为 352–395 ms，满收敛 644–694 ms，两项样本变异系数分别为 3.20%、2.16%。返回全球及再次近景的首批细节波动仍为 24.96%、39.88%。跨洲影像去巴黎八轮中七轮在 566–640 ms 满收敛，另一轮用 2,210 ms，首批细节 1,869 ms。该次在抵达后约 63 ms 有一个渲染主线程 DOM 调度任务占用 1,625.35 ms 墙钟，线程 CPU 仅 1.47 ms；终点参考颜色和覆盖通过，等待的具体调用仍待定位。[北京十轮账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-wheel-imagery/runs.jsonl) · [跨洲慢样本原始追踪](../viewer_verify_output/performance-W2-I-2kkd2_30/renderer-tasks.json.gz)
- 斜视地形候选 `66c6ae07` 在一轮独立硬件回放中提交全部 249 个航向，零次错过下一帧。响应 P95 为 14.4 ms，主线程 P95/P99 为 6.66/7.75 ms，后台最长单步 1.5 ms，满收敛 116.1 ms。另一合并包 `9afd40cc` 通过全部七项产品回归；其首轮候选预热地形计时通过，Blue Marble 影像后台单步超限。更早的坐标格式严格像素对照已覆盖四个不同眼点，诊断重绘的三角形和象限编号全部相同，正式着色在首次跨格式对照仍各有 31、19、9、4 个像素不同；相同格式重复画也有差异。独立计时与像素对照分别保留。[独立地形](../viewer_verify_output/performance-W3-T-rbk8sbj2/measurements.json) · [合并包回归](../viewer_verify_output/web-product-mx33ev76/report.json) · [四个相机画面](../viewer_verify_output/terrain-triangle-focus-cju2q89w/report.json)
- 在冻结的 123 个返京地形片段上，桌面每次最多准备 16 项，四次 CPU 分项首批 16 个产物在 5.85–6.05 ms 完成，同时准备 123 项时为 46.65–47.29 ms。每次核对全部 4,525,296 字节和 12,138 个迭代步骤。单轮硬件阶段追踪中，同时准备数从最多 123 降至 16，但去返中间批次取消数从 5/5 升至 18/23。并发限制只恢复了首批产出速度，尚不能判断沿途画质和端到端速度。提交 `f1dcd54` 覆盖物理完成才归还名额、取消和替换；同 Wasm 的对照 `02a86fdc` 与修订包 `9e710c1e` 已进入独立计时。[CPU 交替对照](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-funded-coarse/one-wave-preparation/geometry-output.json) · [硬件准备与取消](../viewer_verify_output/flight-preparation-window-4hk_l23v/report.json)
- 出发前完整地形的 `a5442a9f` 在一轮诊断中，去程出发时已显示 1,174 个片段，第一个在途发布把它替换为仅 11 个。返程相应为 1,166 和 19。这轮与一次独立计时各遇到一个未封存的地形块，两轮都作废。V48 通过本机代理补录两条实际 404，共 21,537 条响应，采集完成时上游连接为零。修订 `7b479d0` 让桌面 Globe 飞行途中的替换批次也先按完整地形报价，超预算仍采用视域裁剪；平面、普通交互和抵达后的精度分支已有回归。包 `078abd1a` 的实绘像素和无掩膜耗时与出发地形候选按同一 V48 比较。[上屏记录](../viewer_verify_output/performance-W2-T-3nqwnklt/measurements.json) · [封存与关闭](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v48-acquisition.json) · [发行包](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-flight-full-coverage/release/current/manifest.json)

- 三个组合首次完成统一候选的十轮测量。北京滚轮地形首次近景满收敛 893–976 ms（样本变异系数 3.81%），输入 P95 为 9.4–20.6 ms（22.34%），三轮首次近景超过一帧时限。跨洲地形去、返程满收敛分别为 766–800 ms、516–583 ms（1.67%、3.91%），十轮中四轮全项通过。Blue Marble 斜视十轮都达到了 L7，耗时 240–280 ms，但十轮的主线程帧耗时均超标，其中六轮也超过后台单步上限。[逐阶段十轮样本与统计](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/first-three-desktop-ten-run-gaps.json)
- `1d59db40` 的一次独立追踪捕获了去返各五次中间批次取消，十次都在资源准备阶段，每批仍有 94–213 项未就绪。去程一批在连续选择检查中从 144 降到 141、140，下一次保持在 140 即被取消。原包的七项产品回归通过。[取消时的资源与选择检查](../viewer_verify_output/flight-selection-progress-51k3cvh7/report.json) · [产品回执](../viewer_verify_output/web-product-kzb_5yeg/report.json)
- 用出发前已达到目标精度的北京、巴黎网格分别重放 V47 的十个在途相机，每个视口固定抽取 35 条视线。两套完整网格各 350 条均命中 L0 以上地形；北京与巴黎完整网格分别为 1,136、1,166 个片段，与永久根合计报价 39.67、40.77 MiB，投影视野方案为 20.99、21.06 MiB。桌面候选 `a5442a9f`（`faf70ce`）将达到目标精度的完整 Globe 网格交给既有几何/纹理准入，超预算时退回视野内片段，中间地形继续按视野裁剪。真实 Wasm 导航、纹理视域、地形发布及释放回归通过，核心为 358,382 B。网格报价和视线抽样均未计入正式成绩；沿途整幅 GPU 实绘及两端时间正在复核。[视线与层级](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-departure-detail/rays.json) · [几何报价](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-departure-detail/prices.json) · [发行清单](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-resident-departure/release/current/manifest.json)
- **同一斜视路线的地形与影像候选各有一次硬件计时通过。** 地形 `51157916` 的 249 次转向零漏帧，输入至提交 P95 15.0 ms，主线程 P95/P99 7.80/9.71 ms，最大后台单步 1.7 ms，满收敛 133.1 ms。影像 `bfca351d` 的 249 次转向同样零漏帧，对应数值为 2.7、3.65/8.04、0.7 ms，321.7 ms 达到 Blue Marble 实际上限 L7。两包均清零 CPU、GPU 与请求。合并修订 `49c567b` 的包 `9afd40cc` 核心为 358,371 B，五项聚焦回归通过；同一发行包的两个斜视组合已进入与 18766 功能基线交替的十轮验证。[地形回放](../viewer_verify_output/performance-W3-T-s_2ynz1r/measurements.json) · [影像回放](../viewer_verify_output/performance-W3-I-wx_x8z65/measurements.json) · [地形重复性配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-orbit-fence-bindings-T/matrix.json) · [影像重复性配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-orbit-fence-bindings-I/matrix.json)
- 对 `ce87e367` 另作上传追踪时，两个正式阶段的 `gl.getError()` 仍分别等待 17.0 和 16.2 ms。两次最后一个栅栏确实覆盖了最新绘制，但被原截止时间撤销；从提交绘制到错误查询返回分别约 41、34 ms。同一轮另有 4.4 ms 的地形准备单步与 4.22 ms 垃圾回收重叠。修订 `523c08a` 允许同一最新绘制的完成通知从提交时刻起最多等待 50 ms，新绘制不能延长最初的建栅栏窗口，视图继续正常提交，关闭和压力清理仍可抢占，发布前保留错误检查。等待停滞、被替代、真实完成等单测通过，试验包 `66c6ae07` 已构建并提交硬件复核。[逐次等待及 GC](../viewer_verify_output/orbit-upload-validation-9up98yh2/report.json) · [栅栏和最新绘制的时间线](../viewer_verify_output/orbit-upload-validation-9up98yh2/validation.json) · [候选清单](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-measured-draw-drain/release/current/manifest.json)
- **跨洲沿途细节未改善。** 在 V47 相同输入下，对照 `203a26bb` 和候选 `1d59db40` 的十处抽样均只有 L0，两端地形正确、沿途无洞。后者去返各有四次中间准备在显示前被取消。独立计时去返分别为 850、532 ms 满收敛，后台单步 6.3、9.0 ms，超过 2.5 ms。候选保留在试验分支，继续追踪实际批次的等待与取消状态。[对照实绘](../viewer_verify_output/flight-coverage-3k9vzowo/report.json) · [候选实绘](../viewer_verify_output/flight-coverage-ny_wt0hz/report.json) · [无插桩计时](../viewer_verify_output/performance-W2-T-le07ga8i/measurements.json)
- 在 10:33 已取得的 41 个正式轮次中，17 轮超出主线程帧预算、16 轮超出后台单步预算、5 轮超出滚轮输入 P95；同一轮可有多个超项。地形或影像的终点收敛均未触发超时。17 个滚轮轮次的 3,140 个可信输入中，78 个超过 16.67 ms，分别有 48 个在浏览器投递前、4 个在投递后至绘制开始前、26 个在绘制中跨过时限。单独看未通过输入门槛的六个阶段，28 个超时输入中有 15 个在绘制时跨过时限。[逐轮超项](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/desktop-formal-gaps-1034.json) · [逐事件时间](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/wheel-event-deadlines-1035.json)
- 跨洲完整粗网格的 V46 实绘回放中，去程 4 次、返程 5 次中间地形准备均在上屏前被取消。修订 `76abb1d` 在同源完整地形已获准入且待上传资源数继续下降时保留该批次，停止推进时选择最新视图，抵达直接抢占。相机调度、影像需求和地形批次单测通过，候选 `1d59db40` 核心 358,395 B。V47 在 V46 上补录前次实际缺失的三个块（一条 200，两条已验证的地形 404），封存 21,535 条响应，采集结束时上游连接为零。两包的实绘结果见上。[原始阶段与取消时间](../viewer_verify_output/performance-W2-T-xt0m6465/measurements.json) · [封存回执](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v47-acquisition.json) · [候选清单](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-funded-coarse/release/current/manifest.json)
- 在每次实际绘制提交后为正在验证的上传插入有时限的 GPU 完成通知，首个试验包 `ce87e367` 的一次斜视地形硬件回放中 249 次转向全部赶上下一帧，响应 P95 13.9 ms，满收敛 149.7 ms，主线程 P95/P99 7.90/9.52 ms，后台最长单步 3.7 ms。上一包同场景的一轮为 12.6 ms；3.7 ms 仍高于 2.5 ms，慢步归因和重复性仍待验证。修订 `7fd8c58` 另处理提交完成通知期间的上下文丢失，测试覆盖原上传错误仍被检查、超时释放和零残留。最终候选为 `51157916`。[独立硬件回放](../viewer_verify_output/performance-W3-T-5pi00wfl/measurements.json) · [上下文修正版](../viewer_verify_output/web-perf-baseline.5zOtpV/terrain-draw-submission-context/release/current/manifest.json)
- 影像绑定复用候选 `bfca351d` 七项产品回归全部通过，包含 Blue Marble、天地图滚轮更新和消费者销毁，夹具已关闭。[产品回执](../viewer_verify_output/web-product-x3eputu7/report.json)
- 完整粗网格候选 `203a26bb` 在 V46 的去返十个抽查位置均无空洞，两端拓扑与参考一致，但沿途十处均只绘出 L0。此前延后取消的候选在同样的冻结输入上有四处绘出细节。完整粗网格方案暂不纳入功能基线。另一次独立硬件计时中，抵达巴黎、北京后的地形满收敛分别为 849、600 ms；返程后台单步 8.8 ms，超过 2.5 ms。两端收敛与沿途实绘继续独立验收。[十处实绘像素](../viewer_verify_output/flight-coverage-tcgbcb5j/report.json) · [独立计时](../viewer_verify_output/performance-W2-T-qwp12srr/measurements.json)
- 在北京斜视地形的诊断回放中，两个超限后台步骤均在上传后调用 `gl.getError()` 时等待，耗时分别为 13.1、6.5 ms。追踪显示这两个查询前各有更新的地形绘制提交。七项产品用例在同包通过。影像另有一项减少重复纹理绑定数组的独立修订 `0537f63`，在 28 个固定输入回放中保持绘制计划一致，重复数组从 24,198 个降到 20,315 个，实际帧耗时收益待验证。[等待追踪](../viewer_verify_output/orbit-upload-validation-kdh23w5q/report.json) · [产品回执](../viewer_verify_output/web-product-582iwy4e/report.json) · [斜视 Blue Marble](../viewer_verify_output/web-perf-baseline.5zOtpV/imagery-stable-bindings/counts-W3-blue-marble.json) · [斜视天地图](../viewer_verify_output/web-perf-baseline.5zOtpV/imagery-stable-bindings/counts-W3-tianditu-img-c.json) · [跨洲天地图](../viewer_verify_output/web-perf-baseline.5zOtpV/imagery-stable-bindings/counts-W2-tianditu-img-c.json)
- 跨洲 V46 封存 21,532 条响应，控制包完成了一次十处无漏绘、两端拓扑正确的往返，但十处全部只显示 L0。相同输入及同一像素核对程序下，延后取消的候选 `aa0fbd35` 在去、返程 50% 和 70% 处绘出细节，其余六处为 L0；两端均匹配参考。另一轮增加深度对照得到相同的四处。余下六处把当前 GPU 批次保留的所有高层级片段单独重绘，仍得到零像素。在同批冻结数据上，复算九个实际选择相机并恢复完整数值网格，十处各取 35 条视线；这六处的 210 条视线全部命中 L0 以上片段，且片段均在原选择相机视野外。数值重放只抽样网格，整幅画质以 GPU 回放为准。候选 `203a26bb`（`e2c4ada`）在飞行的中间地形阶段允许完整粗网格进入既有几何预算检查；复算七个中间粗网格，含永久根的几何报价为 4.31–7.62 MiB，原视野裁剪为 1.20–1.83 MiB，几何池限额 64 MiB；这些是单个批次的报价，实绘覆盖、耗时及并存峰值仍待核对。[几何报价](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-stage-grace/retained-corridor-rays/prices.json) · [同程序候选回放](../viewer_verify_output/flight-coverage-8ngu81c0/report.json) · [控制回放](../viewer_verify_output/flight-coverage-nmwqda1e/report.json) · [同帧 GPU 深度对照](../viewer_verify_output/flight-coverage-o21o4419/report.json) · [数值网格与视线](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-stage-grace/retained-corridor-rays/report.json)
- 飞行地形布局修订 `700b3de` 只为当前绘制范围准备 UV 和索引布局。七个实际相机、16 次发布的对照中，布局数 124 → 111，CPU 资源申请 264 → 238，796 条请求及每次绘制使用的布局缓冲摘要一致。候选 `4d59038e` 已通过七项产品回归。[布局对照](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-layout-visibility/comparison.json) · [产品回执](../viewer_verify_output/web-product-z_5r5fkp/report.json)
- 北京斜视 Blue Marble 独立影像的前七个统一候选正式样本中，3,374 个运动帧有 39 个渲染主线程超过 12 ms；其中 28 帧占用最长的任务来自浏览器 DOM 调度。独立交替组的相机预算候选 `e44d6db4` 前五轮主线程 P99 为 6.2–8.9 ms，五轮均无下一帧漏提交；两轮全项通过，剩余三轮的唯一超项是后台单步 11.0、4.1、4.7 ms。[逐帧核对](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/orbit-blue-seven-formal-tails.json) · [A/B 原始轮次](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-preview-budget-orbit-blue/runs.jsonl)

- 地形请求在枚举时会多次检查同一组子节点是否已重建。修订 `c2c4a21` 复用一次检查得到的状态。在五个斜视相机上按原数据交替运行，前后各三轮，每轮枚举 3,135 批，累计枚举耗时中位数由 861.3 ms 降为 555.9 ms（−35.5%）。两包各请求相同的 2,039 条路径。关闭时钟切片时五处绘制顺序和字段一致；启用 1.25 ms 切片时，绘制成员和几何字段一致，槽号、高程修订序号和枚举顺序有差异。Native 三项用例、Native/Wasm 契约摘要、Direct/Worker 一致性及导航回归通过。候选 `7302f6a3` 的交互和端到端收敛仍待硬件实测。[逐轮计时与字段核对](../viewer_verify_output/web-perf-baseline.5zOtpV/terrain-request-readiness/request-parity.json) · [构建与包大小](../viewer_verify_output/web-perf-baseline.5zOtpV/terrain-request-readiness/wasm-final.log)
- 飞行候选 `aa0fbd35` 的消费者页面退出曾超时，浏览器配置已清除，夹具已关闭，但 SDK 内还留有一个影像条目。确定性复现中，旧图源的待上传影像在上一张图释放期间重新请求，销毁时无法交付，并触发 `Cannot release owned image`。修订 `69e21bb` 在图源关闭时撤销尚未交付的请求，已交付给 GPU 上传的影像继续等到持有者释放。相同时序下，销毁现能完成，条目及字节均归零；候选 `986e8ae5` 已排入产品复测。[原始产品失败](../viewer_verify_output/web-product-kmfkgwk2/report.json) · [修复前](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-image-drain/prior-drain.json) · [修复后](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-image-drain/fixed-drain.json)
- V44 跨洲控制包 `dad1b13a` 的一次完整画面对照中，十处均无漏绘、两端拓扑一致。四处绘出了 L0 以上地形：去程中点 L3 占 80,113 像素，返程 10% 处 L13 占满画面，50% 处 L7/L8 共占 968,956 像素，70% 处 L9 占 213,002 像素。六处仍全为 L0。另一次在 V41 上运行的飞行候选报出三条新的实际请求，V44 也未收录这三条，完整飞行可重复性仍待验证。[沿途像素面积和终点](../viewer_verify_output/flight-coverage-b35ahweq/report.json) · [另一轮缺失路径](../viewer_verify_output/performance-W2-T-i70c37ln/run.json)
- 在四个固定斜视视角分别重绘相同画面，关闭光照的纹理和纯白表面两次读回都逐像素一致。只保留高度着色时，分别有 80、45、35、17 个像素变化；用纯白纹理只保留光照时，分别有 28、17、11、10 个像素变化。现有证据已将问题缩小到涉及几何属性的着色路径，继续核对同一象限内的可见三角形。[着色分项像素读回](../viewer_verify_output/terrain-shading-repeat-spoj0b_q/report.json)

- 斜视测试的四幅画面各有 968,960 个像素，前后两种坐标格式绘制出的地形象限归属逐像素一致，颜色分别有 30、24、10、11 个像素不同。同格式重复绘制也有变化，严格画质对照仍待通过。地形数值核心另已修订 Wasm 内存视图复用（`e172f03`），在五个相机位置、两种任务切片配置的逐字段对照中，2,039 条请求和绘制结果一致，22,185 次访问的视图分配由 22,185 降至 701。较早一次独立计时对照有四处有序元数据摘要不同，保留原记录；实际帧耗时收益仍需硬件验证。[逐像素对照](../viewer_verify_output/relative-origin-quadrants-ops5suxw/report.json) · [Wasm 分配与对照记录](../viewer_verify_output/web-perf-baseline.5zOtpV/orbit-core-steps/view-reuse.json)
- 跨洲离线数据 V44 新增 91 条真实响应，先前失败的三个选择相机在各自阈值下均能独立收敛。完整浏览器往返仍须验证沿途实际绘出的细节、终点收敛和输入延迟。[采集与清理回执](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v44-acquisition.json) · [三处相机复算](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-transit-selection/corridor-discovery/v44-missing-browser-selections/round-10.json)

- **12 月 1 日 08:49，北京滚轮同一候选的地形、天地图影像均已各通过一次独立硬件回放。** 影像首次近景在 167 ms 出细节、664 ms 满收敛，输入至提交 P95 为 15.3 ms；退回全球、再次近景分别在 370、389 ms 满收敛。三段均无下一帧漏提交。结合地形首次近景的 6.6 ms 响应和 882 ms 满收敛，已对 `ce0ee51d` 与 `41128d37` 启动这两个 Worker 冷缓存组合的交替验证，每包各两次预热、十次正式回放。[地形回放](../viewer_verify_output/performance-W1X-T-igru62fb/measurements.json) · [影像回放](../viewer_verify_output/performance-W1X-I-qnvbq58k/measurements.json) · [重复性验证配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-selection-projection-beijing/matrix.json)
- 斜视地形的一批 8 个缓冲上传在错误检查处占用主线程约 7.0 ms。绘制 643 的栅栏已收到完成回执，绘制 644 的栅栏仅等待 11.1 ms，随总等待期限到达而丢弃，当时没有更新的绘制。另一批等到最新绘制回执，查询用时 0.4 ms。修订 `78ec93f` 在非渐变场景允许已确认过上一绘制的最新栅栏最多再等一帧；有新绘制、上下文丢失、主动清理或期限到达时仍会结束等待，上传发布前保留错误检查。回归覆盖完成、停滞和被新绘制取代三种情况，候选 `131cef12` 已构建，硬件计时待测。同轮还有一次数值核心任务单步耗时 2.8 ms，也超过 2.5 ms。[逐批栅栏](../viewer_verify_output/orbit-upload-validation-s4f8gbnd/validation.json) · [主线程归因](../viewer_verify_output/orbit-upload-validation-s4f8gbnd/report.json)
- V42 已收录两个后来报告的真实请求，并按其实际选择相机补录共 120 条地形响应。选择版本 61 已可在冻结数据上独立收敛，版本 87 尚缺后续细分依赖。采集完成，服务仍运行，上游连接为零。[V42 补录和清理回执](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v42-acquisition.json)

- 关闭颜色抖动并改用独立 RGBA8 颜色和 24 位深度缓冲后，四幅斜视画面仍出现重复绘制差异。保持 float32 的相邻绘制各变化 37、15、14、11 个像素，保持原格式各变化 25、14、8、17 个，第一次跨格式比较各变化 25、17、11、18 个。该结果排除了默认画布或抖动作为唯一原因。后续对照同时读取每个像素实际可见的地形象限，用于区分几何覆盖和着色变化。[独立缓冲实测](../viewer_verify_output/relative-origin-controlled-zuk694yj/report.json)
- V41 封存后，另两次使用旧 V40 输入的沿途画面回放分别报告一条新的实际地形请求，均未包含在 V41 中。原始记录给出了相应的选择版本 87、61 和实际相机；在 V41 以这两个相机和各自阈值独立复算，两处均未完成，当前数值请求队列还缺四条路径。交叉检索 43 个具有同一地球清单的既有冻结输入包，对这两条实际路径及此前 37 条数值依赖均无命中。[两次实际选择相机](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-transit-selection/corridor-discovery/v41-missing-browser-selections/poses.json) · [既有输入交叉查询](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-transit-selection/corridor-discovery/v41-actual-selection/other-frozen-sources.json)

- **12 月 1 日 08:40，北京原生滚轮的地形候选 `ce0ee51d` 完成一轮三段硬件回放。** Worker 冷缓存首次近景、退回全球、再次近景的输入至提交 P95 分别为 6.6、5.9、6.7 ms，满收敛分别为 882、170、161 ms，三段均通过且未错过下一可绘制帧。同期统一候选 `41128d37` 也有通过轮次。按每轮全部阶段通过统计，北京滚轮地形 2/5、北京天地图影像 3/4、跨洲地形 1/5、跨洲天地图影像 0/2、北京斜视 Blue Marble 影像 0/5。正式放行仍为地形 0/12、影像 0/24，单轮差异不能证明新候选的稳定收益。[逐轮账本摘要与两次专项实测](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/desktop-five-cells-0840.json)
- 北京斜视地形候选 `41a22bba` 单轮 249 次航向均赶上下一帧，响应 P95 为 14.2 ms，主线程 P95/P99 为 7.29/8.74 ms，满收敛 132 ms；最长后台单步 3.5 ms，超过预算 1.0 ms。在其前一候选 `be83d4d3` 的独立诊断中，两次超限分别为 5.9、3.2 ms，均落在 WebGL 上传错误查询 `getError()`，追踪未发现与主线程垃圾回收重合。正在复核查询前的上传与绘制栅栏。修订 `099f1b5` 为每个链接的地表程序只分配一次固定采样器单元，相应回归通过，候选核心 358,326 B，单独进行同输入硬件对照。[慢调用时间线](../viewer_verify_output/terrain-draw-atomic-qzptrz2p/report.json) · [候选清单](../viewer_verify_output/web-perf-baseline.5zOtpV/linked-terrain-samplers/release/current/manifest.json)
- V40 的跨洲地形独立计时请求了两条未收录路径，该轮作废。V41 补录了这两条、前次计时仍缺的一条，以及用实际选择相机继续细分得到的依赖，共 192 条响应。63 批相机按各自阈值独立完成的数量由 55 增至 58，仍有 5 批未完成。采集已退出，上游连接为零，两个候选均已排入相同 V41 的离线计时与沿途地形面积对照。[V40 失败记录](../viewer_verify_output/performance-W2-T-5wkcoc1m/run.json) · [V41 输入与清理回执](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v41-acquisition.json)

- 斜视像素复核在同一相机依次重绘两种坐标格式。四个视角中，保持 float32 的相邻两次绘制各有 37、17、7、6 个像素变化，保持原格式则分别变化 30、23、12、10 个；每幅 968,960 像素。四个视角每次抽取三个实际上传的坐标向量，两种格式的 GPU uniform 读回值全部相同。现有画面对照本身会波动，尚不能据此归因于坐标转换或确认两版画面等价。已追加关闭颜色抖动、在独立颜色和深度缓冲上重绘的对照，逐像素零差异门槛仍保留。[同格式与跨格式原始像素对照](../viewer_verify_output/relative-origin-repeat-os7uer3_/report.json)

- **12 月 1 日，跨洲候选 `dad1b13a` 在 V40 的一次有窗口回放中完整覆盖了北京至巴黎往返视口。** 十个沿途抽查均无漏绘，终点视图和拓扑与参考一致，测试退出后资源归零。本轮发起的 2,171 条不同地形路径全部命中冻结输入。以深度测试后的可见地形象限核查，只有去程中点绘出一个 L4 象限，其余九处仅绘出 L0。去程在飞行中发起 35 个地形提交，34 个被取消；返程 40 个中有 37 个被取消。同一批实际选瓦片相机在独立数值重放中若继续运行到各自阈值，仍有 8/63 批遇到未收录依赖，V40 的覆盖结论限于这次实际浏览器路径。[十个视角与终点](../viewer_verify_output/flight-coverage-1bcgk7j2/report.json) · [浏览器提交和输入记录](../viewer_verify_output/performance-W2-T-v0w6punb/measurements.json) · [按实际选择相机复算](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-transit-selection/corridor-discovery/v40-actual-selection/receipt.json)
- 飞行候选 `aa0fbd35`（提交 `36e5f24`）允许当前版本、同一图源的地形批次额外准备一个 70 ms 间隔，每个选择版本最多延期一次，抵达或显式切换视角时立即选择。相机、地表提交、交互与公开接口回归通过，发行核心为 358,334 B。该候选与 `dad1b13a` 的同输入硬件对照另按地形层级统计实际像素面积，并与整幅地表覆盖像素数核对。当前记录尚不足以判定这一修改提升了途中细节或改善了独立计时。[候选清单](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-stage-grace/release/current/manifest.json)

- **12 月 1 日 08:22，功能基线继续提供手测，性能基线仍在验收。** 统一候选 `41128d37` 有 5/36 个组合取得正式硬件样本，地形 0/12、影像 0/24 通过十轮验收。北京滚轮、Worker 冷缓存第四轮首次进入近景时，地形和天地图独立影像均未错过下一可绘制帧，但输入至提交 P95 分别为 20.6 和 18.5 ms，超过 60 Hz 的 16.67 ms 预算。新候选 `ce0ee51d` 去除了视口中心缩放的冗余地面求交（`23d29a7`），并让跨帧准备的同一地形批次按选定时的相机计算纹理误差（`9351899`）。相机、交互、纹理质量、地表提交、影像需求五项回归通过，发行包已构建，两项修订的浏览器收益待测。[地形账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-wheel-terrain/runs.jsonl) · [影像账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-wheel-imagery/runs.jsonl) · [新包清单](../viewer_verify_output/web-perf-baseline.5zOtpV/selected-imagery-projection/release/current/manifest.json)
- 斜视候选 `be83d4d3` 的四幅硬件画面分别有 24、15、16、7 个像素与对照绘制不同，每幅共 968,960 像素。该候选以及继承它的后续构建仍需逐像素复核；已安排同一视角、同一数据格式的重复绘制作为对照，以判断差异来自重复绘制还是坐标格式。已记录的响应和收敛改善来自单轮测量。[四幅画面原始测量](../viewer_verify_output/performance-W3-T-6pzvx7rp/measurements.json)

- 跨洲 V39 的一次有窗口沿途覆盖检查又遇到三条未录入的地形路径，该轮作废。使用 SDK 的实际飞行动画控制器按 4 ms 采样，加入另一次浏览器回放的相机位置，共得到 2,361 个不同视角。V39 在中间精度完成 2,307 个视角；按实际需求补录 256 条响应后，V40 完成 2,361 个。三次失败记录的七条不同路径均已收录，补录后服务在运行，上游连接数为零。取请求开始前 110 ms 内的 48 个显示视角，以终点的 1.25 px 精度全部仍有未收录依赖。显示相机与发起选瓦片的相机可以不同，测试提交 `5fa1004` 增加了每批需求对应的选择相机、版本和误差阈值。V40 的浏览器覆盖及独立计时已排队。[V39 失败原始记录](../viewer_verify_output/performance-W2-T-ahkhrybw/run.json) · [V40 采集与清理](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v40-acquisition.json)

- **12 月 1 日 08:08，斜视地形的一次同条件对照仅后台单步仍超限。** 使用 float32 眼点相对坐标的 `be83d4d3` 对比 `cdded433`，249 次转向均赶上下一可绘制帧，响应 P95 从 15.4 降至 14.4 ms。主线程 P95/P99 从 11.66/15.60 降至 7.37/9.24 ms，终点满收敛由 133 变为 150 ms，最长后台单步由 13.1 降至 4.0 ms，距 2.5 ms 预算还差 1.5 ms。后续提交 `4e43981` 允许渲染器在相容预览时提交已准备完成、尚属当前选择及当前图源的地形，并保留永久根覆盖。回归验证了转向、旧选择、换源及跨位置跳转；候选 `41a22bba` 核心为 358,387 B，已构建，沿途像素、准备计划取消阶段和帧耗时另作硬件对照。[前后两包计时](../viewer_verify_output/web-perf-baseline.5zOtpV/float32-draw-origins/oblique-terrain-pair.json) · [后续发行包](../viewer_verify_output/web-perf-baseline.5zOtpV/ready-preview-projection/release/current/manifest.json)
- 统一候选 `41128d37` 已有五个独立组合开始正式测量。跨洲地形第四轮首次两程都达标，去、返程约 800、550 ms。跨洲天地图影像 Worker 冷缓存首轮去程 268 ms 出细节、640 ms 满收敛，单步 2.7 ms 超限；返程 35 ms 出细节、532 ms 满收敛，各项通过。北京滚轮地形第四轮首次近景响应 P95 为 20.6 ms。该段唯一超过 12 ms 的显示帧中，浏览器主帧任务墙钟和线程 CPU 均约 16.14 ms，SDK 帧回调 12.0 ms，其中绘制 7.5 ms。飞行试验包 `dad1b13a` 的相同产品用例复测 7/7 通过，独立示例销毁后 CPU、GPU 和请求清零，先前的销毁超时仍保留为失败样本。36 个独立组合均未通过十轮验收。[统一候选验收状态](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/desktop-independent-qualification-0808.json) · [逐帧任务](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/fourth-desktop-formal-frames.json) · [飞行影像账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-flight-imagery/runs.jsonl) · [销毁复测](../viewer_verify_output/web-product-0pkxjw4z/report.json)

- **12 月 1 日 07:51，合并连续相机设置后的第一次北京斜视地形回放通过了一帧航向响应门槛。** 同一轨迹、Direct 热缓存、有窗口硬件模式，`65fe73d3` 和 `cdded433` 各测一轮。249 次航向两包均赶上下一可绘制帧，调用至提交 P95 从 16.70 降至 15.4 ms，停手后满收敛从 150 降至 133 ms。首末航向之间开始的地形准备计划从 91 个减至 43 个，取消数从 90 减至 43；后者途中启动的计划全部被取消。主线程 P95 从 9.77 升至 11.66 ms，P99 从 16.34 降至 15.60 ms，最长后台单步从 23.9 降至 13.1 ms。P99 和最长单步仍超过 12 ms 和 2.5 ms。后续候选 `be83d4d3` 保留双精度世界坐标，仅将眼点相减后的坐标直接写入 WebGL 所需的 float32 数组。大坐标的小位移、两个连续眼点、GPU 提交与影像可见性回归通过，核心 358,255 B。硬件逐像素对照与独立计时已排队。[两包逐项对照](../viewer_verify_output/web-perf-baseline.5zOtpV/camera-stream-selection/paired-oblique-terrain.json) · [后续候选包](../viewer_verify_output/web-perf-baseline.5zOtpV/float32-draw-origins/release/current/manifest.json)
- 跨洲 V38 的实际硬件覆盖回放仍遇到两条不同的未收录路径。取该次去返程的 444 个不同相机位置，离线执行同版数值内核。粗层级全部收敛，中间层级最初有 353 个收敛。沿内核实际请求分五轮补录 120 条地形响应（17 条 200、103 条 404），V39 在这 444 个位置均能完成中间层级选择，结束后上游连接为零。沿途真实像素与终点精度仍由浏览器回放验收。[V38 原始失败](../viewer_verify_output/performance-W2-T-bulbt55_/run.json) · [补录来源、状态码和关闭记录](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v39-acquisition.json) · [444 个视角逐项结果](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-transit-selection/corridor-discovery/v39-flight-poses/expanded/round-5.json)

- **12 月 1 日 07:40，统一候选有四个独立组合取得至少两轮正式记录，地形 0/12、影像 0/24 完成十轮验收。** 包 `41128d37` 在北京滚轮、天地图、Worker 冷缓存的前两轮中，三段全部通过。首次近景分别在 395、380 ms 出现细节，在 670、679 ms 满收敛。同条件地形首次近景分别用 895、913 ms 收敛，第二轮首次和再次近景的输入响应 P95 分别为 17.6、18.4 ms，高于 60 Hz 的 16.67 ms 预算。跨洲天地图影像两次预热去程用 600、567 ms 收敛，返程用 550、549 ms；预热单列。统一包的跨洲地形和 Blue Marble 斜视各有两轮正式记录出现超时。联合验收等待分项达标。[北京影像](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-wheel-imagery/runs.jsonl) · [北京地形](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-wheel-terrain/runs.jsonl) · [跨洲影像](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-flight-imagery/runs.jsonl)
- 跳过冗余 WebGL 参数的候选 `65fe73d3` 和对照 `150ead87` 在同一北京滚轮回放上比较。纹理渐变前、渐变中和渐变后的三幅图各比对 968,960 个像素，差异均为零；其中渐变中有 98,761 个像素实际发生混合。连续相机设置合并资源选择的后续候选 `cdded433` 已构建。另一条飞行候选 `dad1b13a` 在独立示例已截图后，销毁阶段等待超时，该轮产品用例失败，已调度原样复测。[像素与调用计数](../viewer_verify_output/opaque-surface-pixels-__lf37l2/report.json) · [连续相机设置候选](../viewer_verify_output/web-perf-baseline.5zOtpV/camera-stream-selection/release/current/manifest.json) · [独立示例销毁记录](../viewer_verify_output/web-product-z8w0b2ze/report.json)

- **12 月 1 日 07:30，减少 WebGL 参数上传后，斜视地形的首次硬件对照仍有两类超时。** 同一 Direct 热缓存轨迹，三包各运行一次。按剩余帧时间提前提交后，调用至提交 P95 从 26.9 降至 17.5 ms；再加上普通绘制跳过未使用的高程和渐变参数，候选 `65fe73d3` 为 16.70 ms，略高于 1000/60 ms。249 个目标航向全部赶上下一可绘制帧。绘制本身的 P95 依次为 10.1、6.6、5.7 ms。末包终点 150 ms 满收敛，主线程 P99 仍为 16.34 ms，后台最长单步 23.9 ms。在该阶段，唯一持续时间足以容纳这个慢步的浏览器后台 DOM 任务墙钟为 24.19 ms，线程 CPU 时间为 0.46 ms，具体调用有待插桩确认。两项修订均未部署。[三个包的同条件对照](../viewer_verify_output/web-perf-baseline.5zOtpV/camera-preview-surface-draws/oblique-terrain-three-packages.json) · [线程占用记录](../viewer_verify_output/web-perf-baseline.5zOtpV/camera-preview-surface-draws/desktop-busy-frames.json)
- 跨洲地形 `dad1b13a` 的 V37 视觉回放仍缺 6 个实际请求路径，该轮无效。用失败回放中观察到的相机位置驱动同版 Wasm，在 126 个沿途视角按数值内核的实际请求补录，累计读到 260 条 HTTP 200、340 条 HTTP 404。V38 冻结后共 20,205 条响应，代理上游连接已清零。补录达到本轮 600 条上限，126 个视角继续请求了 102 个不同的未收录键，当前全量数据覆盖与沿途细节均待验证。新的硬件视觉与计时回放已排队。[V38 采集范围与清理记录](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v38-acquisition.json)
- **12 月 1 日 07:26，北京滚轮影像第一次正式测量三个阶段都通过。** 天地图、Worker 冷缓存、统一包 `41128d37` 首次北京近景 395 ms 出细节、670 ms 满收敛；返回全球和再次近景分别为 365、383 ms 满收敛。独立地形同配置的第二次正式测量中，首次和再次近景出现输入超时，说明首轮结果尚未稳定。按输入事件逐次分解，再次近景有五个输入超过 16.67 ms，其中一个在投递前、四个在绘制过程中越过门槛。跨洲地形去程两轮都因后台单步超限，返程两轮通过；正式完成十轮的组合仍为 0/36。[分项快照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/desktop-independent-qualification-0723.json) · [北京两轮输入分解](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/wheel-terrain-first-formal-deadlines.json)
- **地形转向按当前帧剩余时间提交，已完成第一轮实际对照。** 修订 `85d7fc0` 使用上次成功绘制的耗时，在帧内剩余预算够用时提前提交，并保留动画、输入和同一显示时刻的提交顺序。Direct 热缓存下，新包 `150ead87` 的 249 次航向均赶上下一帧。与前一候选 `e44d6db4` 相比，调用至提交 P95 从 26.9 降至 17.5 ms，开始绘制前已经超时的请求从 98 降至 1；另有 22 次在绘制中越过 16.67 ms。该轮主线程 P99 为 15.49 ms，最长后台单步 16.1 ms，终点 162 ms 满收敛。试验修订 `7ca36a8` 进一步减少普通地形绘制中的高程和渐变参数上传，已通过绘制单元回归，正在核对真实画面与耗时。[真实硬件逐航向对照](../viewer_verify_output/web-perf-baseline.5zOtpV/camera-preview-display-deadline/oblique-terrain-pair.json) · [帧耗时与线程占用](../viewer_verify_output/web-perf-baseline.5zOtpV/camera-preview-display-deadline/desktop-busy-frames.json)
- **12 月 1 日 07:12，连续转向的修订在地形和影像上表现不同。** 同一台有窗口浏览器、同一路线、Direct 热缓存下，影像候选 `e44d6db4` 首次交替预热的主线程 P99 为 8.45 ms，对照 `41128d37` 为 12.48 ms。候选 249 次航向均赶上下一帧，响应 P95 为 0.8 ms，289 ms 达到 Blue Marble 的 L7 上限。独立地形中，同一修订将终点收敛由 898 ms 缩短至 144 ms，但航向响应 P95 由 17.0 ms 升至 26.9 ms。249 次航向虽均在下一可绘制帧提交，仍有 98 次在开始绘制前已经超过 16.67 ms，另有 77 次在绘制中越过门槛。候选绘制本身的 P95 为 10.1 ms。该修订仍需解决地形交互延迟。[同条件地形与影像对照](../viewer_verify_output/web-perf-baseline.5zOtpV/camera-preview-frame-budget/desktop-oblique-terrain-imagery-pairs.json) · [逐航向等待和绘制分解](../viewer_verify_output/web-perf-baseline.5zOtpV/camera-preview-frame-budget/desktop-oblique-request-to-draw.json)
- 跨洲局部地形试验包 `38d700f7` 通过七项 Web 产品回归。它在 V36 冻结输入的两轮地形回放中请求了合计 11 个未收录的路径，两轮均判无效。已通过本机代理补录这些路径及相邻格点，269 条真实响应中有 34 条 HTTP 200、235 条 HTTP 404。V37 共 19,605 条，补录结束时代理到上游的连接数为零。已排入 V37 上 `dad1b13a` 与 `41128d37` 的同输入视觉和帧时对照。[产品回归](../viewer_verify_output/web-product-coy78ev7/report.json) · [冻结输入与清理证据](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v37-acquisition.json)
- **12 月 1 日 07:03，统一候选取得三个组合的首轮正式样本。** 北京滚轮地形 Worker 冷缓存首次近景、返回全球、再次近景分别为 895、178、184 ms，三个阶段都通过该轮的完整门槛。跨洲地形 Worker 冷缓存去程、返程为 800、533 ms；去程后台单步 10.5 ms 超限，返程通过。Blue Marble 斜视 Direct 热缓存 260 ms 达到 L7 数据上限，主线程 P99 为 12.55 ms，最长后台单步 4.4 ms，两项超限。正式通过组合仍为 0/36。[首轮逐组合及阶段判定](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/desktop-independent-qualification-0703.json) · [后台任务与完整帧追踪](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/desktop-first-formal-task-attribution.json)
- **沿途细节修订正在验证。** 单独调整 GPU 上传准入的包 `64cd6b55` 在同一 V36 冻结输入的十个抽查视角仍然只绘制 L0 地形。进一步复查发现，飞行时每次重新选择地形都会重建绘制参数，丢弃局部地形继续绘制的标记。修订 `4a4edad` 将绘制资格绑定到飞行状态，每帧核对当前图源，飞行结束即使手势仍在继续也会撤销资格。相机、公开接口、地形绘制和 Worker 调度回归通过。候选包 `dad1b13a` 核心 358,316 字节，已提交硬件画面、时序与产品回归，18766 仍运行 `fd6f2810`。[上传准入包沿途实绘结果](../viewer_verify_output/flight-coverage-geukl3ga/report.json) · [修订包清单](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-transit-selection/release/current/manifest.json)
- **12 月 1 日 06:55，功能基线继续运行，独立性能验收为地形 0/12、影像 0/24。** 同一候选 `41128d37` 的 36 个组合均已列入执行顺序。4 个已开始采样，15 个已进入批次账本等候，另 17 个随前序批次结束再建立账本。此时尚无组合完成要求的十轮正式测量。跨洲地形去返各抽取五帧，十帧都覆盖了完整视口，但实际可见地形均为 L0。另一轮记录到去程 76 个、返程 85 个局部地形计划被取消，其中分别有 71、77 个已进入资源准备。试验包 `38d700f7` 保留逐帧相机更新，并允许已就绪、同源的局部地形在飞行中与根地形一起绘制。相机与绘制回归已通过，核心 358,248 字节，真实浏览器验证已排队。本机 18766 继续运行已修复北京纹理的 `fd6f2810`。[分项验收快照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/desktop-independent-qualification-0655.json) · [新增 25 个组合的调度清单](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/desktop-remaining-25.json) · [飞行沿途实绘层级](../viewer_verify_output/flight-coverage-6w8wqae1/report.json) · [局部地形计划取消记录](../viewer_verify_output/flight-plan-survival-00rxc84w/report.json)
- **12 月 1 日 06:45，连续设定相机的调度修订已通过一次斜视专项回放和七项产品回归。** 同一有窗口浏览器、冻结输入、Direct 热缓存下，统一候选 `41128d37` 两次预热的主线程 P99 为 13.87、12.62 ms；试验包 `e44d6db4` 一轮为 7.98 ms，最长后台单步 2.1 ms，249 次航向均赶上下一可绘制帧。该轮达到 Blue Marble 的 L7 数据上限。正在用同一测试器交替验证两包的重复性。[桌面完整帧对照](../viewer_verify_output/web-perf-baseline.5zOtpV/camera-preview-frame-budget/renderer-warm-orbit.json) · [七项产品回归](../viewer_verify_output/web-product-70otr7l6/report.json) · [交替验收配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-preview-budget-orbit-blue/matrix.json)
- **12 月 1 日 06:29，统一候选的桌面 A/B 已收到预热实测。** `41128d37` 的地形飞行在第一次预热去程有一次 11.1 ms 后台单步超限，第二次预热的去、返程均通过当轮计时。Blue Marble 斜视两次各提交全部 249 个航向，没有错过下一可绘制帧，主线程 P99 两次均超限。独立组合仍为地形 0/12、影像 0/24 通过正式验收。已建立 11 个组合的账本，含北京滚轮下两图源、Direct/Worker、冷/热缓存的 8 个独立影像组合。其余 25 个组合待排入同一桌面验收。[逐组合状态](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/desktop-independent-qualification-0629.json) · [新实测与后续候选](#统一候选的桌面预热与飞行上传复测)
- **12 月 1 日 06:14，桌面性能基线仍待放行。** 统一候选 `41128d37` 通过七项 Web 产品回归。按有窗口、回放后校验硬件合成的新口径，地形 0/12、影像 0/24 个组合完成验收；已为三个组合建立 A/B 账本，其余 33 个尚未进入这一口径。分项验收完成后再启动联合优化。本机 18766 继续运行功能基线 `fd6f2810`。[正式组合状态快照](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/desktop-independent-qualification-0614.json) · [统一候选产品回归](../viewer_verify_output/web-product-i8s4anw2/report.json)
- **12 月 1 日完整主线程复核。** 交互帧共用后台预算的候选通过七项 Web 产品回归。冷缓存跨洲地形一轮去、返程主线程 P95 为 11.22、11.34 ms，目标为 8 ms；首次全面计时矩阵已完成修正版对照包的第一个有效预热。斜视修订在两种图源各五个相同眼点均能保留细节，已与飞行回收修订打成同一 Web 包。独立组合仍为 0/36 完成验收。[新包、控制条件与原始证据](#单帧后台预算与两种图源的转向结果)
- **12 月 1 日 05:11 工作站进度。** 本机 18766 继续提供已修复纹理更新的功能基线 `fd6f2810`。合并候选 `d7e0f6e1` 已通过七项 Web 产品用例，包含北京滚轮两种图源。旧矩阵的 36 个独立组合中，11 个各保留一轮正式样本，25 个未开始；完成十轮并通过完整门槛的组合为 0/36。11 项旧矩阵调度已在子用例等待硬件锁、没有活动浏览器时结束，账本保留。按原帧回调计时口径，有 3 个组合首轮各阶段均通过，8 个至少一个阶段超限。完整主线程占用尚待复测。北京地形 Worker 冷缓存首次放大的输入 P95 为 20.7 ms，跨洲地形 Worker 冷缓存返回北京的收敛时间为 1,033.3 ms；七个已有正式数据的斜视组合中，六个因后台单步 3.2–4.5 ms 超限，Blue Marble Direct 热缓存以 1.4 ms 通过该轮。地形和影像分项通过后再启动联合性能验收。[产品回归](../viewer_verify_output/web-product-nlh6lnax/report.json) · [同包分项验收明细](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/isolated-qualification.json)
- **斜视影像仍有后台慢步。** 布局复用包 `5940dec7` 在 Blue Marble、Direct、热缓存下，首次专项回放的最长后台单步为 1.3 ms；交替对照的首次预热升至 8.7 ms，超过 2.5 ms 门槛。该预热提交了全部 249 次航向，均赶上下一可绘制帧，响应 P95 为 0.7 ms，38.1 ms 首见细节，263.1 ms 达到 L7 图源上限。元数据解码包 `35c31872` 也已通过七项产品回归，地形冷缓存回放的最长后台单步仍有 4.7 ms。[影像专项回放](../viewer_verify_output/web-perf-baseline.5zOtpV/surface-layout-reuse/first-hardware.json) · [影像交替预热](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-layout-blue-oblique-direct-warm/runs.jsonl) · [地形冷缓存回放](../viewer_verify_output/performance-W3-T-k_ccrzic/measurements.json) · [解码包产品回归](../viewer_verify_output/web-product-e1sjffj1/report.json)
- **斜视地形的缓存驱逐已在真实硬件上消除一次。** Direct 冷缓存修订包满收敛 103.9 ms，统一对照包三轮为 1,001.5–1,041.3 ms。修订包另一次带计数回放也没有驱逐。含相机调度的合并包已构建，正式稳定性仍待十轮对照。[分项结果与合并包](#斜视地形缓存修正与统一发行包)
- **跨洲和斜视影像要按正确可见范围复测。** 已查实部分冻结网格只覆盖录制视角，旧夹具在相机转向后仍把它们当作完整地形提交。已有十轮记录的四个影像组合中，跨洲和斜视三个受此问题影响。北京滚轮的冻结网格没有被裁剪。地形单测直接运行真实选片。四个受影响的旧影像矩阵已停止并保留账本。[范围和地形驱逐实测](#冻结影像视域与转向中的地形驱逐)
- **12 月 1 日计时条件修正。** 此前的滚轮与跨洲回放会丢弃 SDK 请求的后台任务优先级。这些记录保留为默认调度对照。24 个滚轮和跨洲组合已切换到保留优先级的探针。斜视首次提前绘制实验有 5 个航向未提交，修订包正在验证。[调度、航向及跨洲输入补录](#调度探针与斜视提前提交复核)
- **统一候选首轮。** 两种图源的北京滚轮产品用例均通过。天地图独立影像 Worker 冷缓存从北京飞抵巴黎后 583 ms 满收敛，返回北京后 571 ms 满收敛。北京独立地形 Direct 冷缓存两次预热中，各有一段原生输入超过一帧时限。斜视 12 个分项已切换到逐次核对相机调用的测试器。[端点和输入数据](#跨洲首轮与斜视相机提交) · [斜视组合迁移记录](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-heading-matrix-migration.json)
- **12 月 1 日复核。** 36 个独立组合中，地形 6/12、影像 4/24 已在至少一个包上取得两轮预热及十轮记录。跨洲地形 Worker 冷缓存有完整达标记录。四个影像组合使用旧夹具，当时只检查了几何上传；新夹具同时检查 CPU 准备。高程候选首轮硬件斜视测试 87.3 ms 满收敛，已通过七项产品回归。统一候选正在做分项验收。[组合清单](../viewer_verify_output/web-perf-baseline.5zOtpV/isolated-coverage-20261201.json) · [硬件结果及统一候选](#冻结根地形与统一候选)
- **同一合并包的六项首次复测已完成。** 天地图 Worker 冷缓存，三条路线各自分开运行地形和影像，12 个终点均在 1 s 内达到目标画质，8 个同时通过其余单轮门槛。合并包 `fec21146…` 已通过七项产品回归，仍处于候选阶段。[六项实测](#合并包六项首次复测) · [产品回执](../viewer_verify_output/web-product-1bvugizh/report.json)
- **功能基线可用。** 本机 18766 的产品页在北京缩放后实际显示了 Blue Marble L7 和天地图 L10 纹理，两个图源的近景中心各核对 1,600 个像素。[部署回执](../viewer_verify_output/web-deployment-kbtagt_h/report.json)
- **北京地形首次近景已经跨过 1 秒。** 同批十轮 Worker 冷缓存对照中，发布包到达目标画质的 P95 为 1,055 ms，地形并发候选为 933 ms。候选十轮均在 1 秒内达到目标画质，综合通过 4/10。[十轮对照](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-overlap-terrain-worker-cold-paired-v7.json)
- **同一个候选已通过功能回归，分项性能仍有波动。** 固定纹理存储包 `4276f9b8…` 通过七项产品回归。北京影像冷缓存单轮三个阶段综合通过，首次近景 570 ms 满收敛，最长后台单步恰为 2.5 ms。同包地形单轮在首次近景、返回全球和再次近景分别用 873、132、203 ms 满收敛。首次近景通过全部门槛，返回全球输入 P95 原始值为 16.70000005 ms，现有严格判定将其计为超限；再次近景为 21.3 ms，两段均在下一可绘制帧提交。[产品回归](../viewer_verify_output/web-product-m2hjviuf/report.json) · [地形分项](../viewer_verify_output/performance-W1X-T-6tt75xl6/measurements.json) · [影像分项](../viewer_verify_output/performance-W1X-I-oopx6jdd/measurements.json)
- **跨洲飞行有一项可冻结的基线。** 发布包在 Worker 冷缓存下连续十轮北京→巴黎→北京，地形两个落点均 10/10 通过，满收敛 P95 为 982/685 ms。斜视天地图影像候选 `57f3482` 的 Worker 冷缓存单轮在 42 ms 出细节、472 ms 满收敛，Direct 热缓存单轮为 40/578 ms，两轮均通过画质和后台单步检查。该候选还在做重复测量。[跨洲十轮](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-terrain-worker-cold-paired-v18.json) · [影像冷缓存](../viewer_verify_output/performance-W3-I-8qwpv3x7/measurements.json) · [影像热缓存](../viewer_verify_output/performance-W3-I-g06oz4el/measurements.json)
- **斜视地形已完成两包各十轮。** 发布包九轮在 1 秒内满收敛，最慢 1,255.5 ms，十轮收敛时间变异系数 104.8%；候选 `c0d88905…` 十轮均通过单轮门槛，最慢 340 ms，但变异系数为 23.1%，目标 ≤10%。二十轮均完整提交 249 个目标航向。[十轮汇总](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-terrain-worker-cold-paired-v23.json)
- **天地图斜视影像已能重复达到画质目标，联合性能仍待验收。** 同一冻结输入上，发布包达到 1.25 px 为 0/10，两个后续候选均为 10/10。后续两包分别只有 2/10、3/10 通过全部单轮门槛。另一个组合包单次飞行抵达巴黎和返回北京后，地形用 836/618 ms、影像用 607/555 ms 满收敛。继续验收各路线的分项稳定性和 16.7 ms 输入门槛。[发布包斜视对照](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-imagery-paired-v17.json) · [后续两包斜视对照](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-resident-focus-worker-cold-paired-v17.json) · [跨洲两组绘制间隔](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-combined-standalone-intervals.json)

北京滚轮地形组合候选 `c0d88905…` 已完成两轮预热及十轮有效 Worker 冷缓存测量。首次近景十轮均达到目标画质，耗时 870–933 ms，收敛 P50/P95 为 904/933 ms，变异系数 2.3%。十轮中 4 轮综合通过，5 轮输入到提交超限，3 轮后台单步超限，部分轮次同时触发两项。返回全球、再次近景的收敛 P95 分别为 171、263 ms，两处均 8/10 综合通过。三个落点都还有交互指标的运行间波动。[同批两包十轮逐项判定](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-overlap-terrain-worker-cold-paired-v7.json) · [原始账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-wheel-combined-v7/runs.jsonl)

同批交替测试的发布包 `fd6f2810…` 首次近景满收敛 P95 为 1,055 ms，十轮全部超过 1 s；同组候选缩短 122 ms。返回全球时，发布包和候选的综合通过从 0/10 提高到 8/10。再次近景时，两包 P95 从 276 降至 263 ms，但综合通过从 9/10 降至 8/10，候选新增一次输入超限。

这十次首次近景共收到 630 个可信滚轮事件。其中 141 个输入到绘制提交超过 16.7 ms，70 个在主线程监听器收到时就已超时；另 71 个在投递时仍有时间预算。第 7 号试验的 63 个事件全部超时，其中 46 个投递时已超时。十轮按相同物理位移分别保留各阶段的观测相位，供拆分浏览器投递和 SDK 帧内耗时。[十轮相位与输入延迟](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-overlap-terrain-observed-phase.json)

### 北京滚轮天地图影像的十轮冷缓存基线

用冻结几何、真实 GPU 和原生滚轮单测影像。两包各两轮预热、十轮有效测量，三个终点每次均达到目标画质。首次近景的后台单步门槛两包各失败十次。B 的额外一次尝试中物理滚轮总位移与规定轨迹不一致，已保留并剔除。[逐终点十轮统计](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-imagery-worker-cold-paired-v7.json) · [位移不符的原始记录](../viewer_verify_output/performance-W1X-I-u1ln_1mx/measurements.json)

| 影像独立，Worker 冷缓存 | 首次北京近景 | 返回全球 | 再次北京近景 |
| --- | ---: | ---: | ---: |
| 发布包 `fd6f2810…` 首次细节 / 满收敛 P95 | 202 / 666 ms | 188 / 396 ms | 188 / 401 ms |
| 发布包综合通过 | 0/10 | 6/10 | 4/10 |
| 保留终点选择的 `f22d58e8…` 首次细节 / 满收敛 P95 | 313 / 584 ms | 265 / 279 ms | 300 / 314 ms |
| 同一候选综合通过 | 0/10 | 7/10 | 3/10 |

同一北京轨迹的地形独立 Worker 热缓存也完成了每包十轮。发布包 `fd6f2810…` 的首次近景、返回全球、再次近景满收敛 P95 为 257、210、250 ms；各项综合通过为 6/10、0/10、5/10。回到全球有九轮后台单步超过 2.5 ms。较早的 `aff3a794…` 分别为 264、206、253 ms，综合通过 7/10、9/10、8/10。两包六个终点配置均 10/10 达到地形画质目标。[两包热缓存地形统计](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-terrain-worker-warm-paired-v7.json)

### 同一候选的北京地形与影像

同一发行包 `6501d008…` 在相同北京滚轮路线、Worker 冷缓存下分别测了一轮。首次近景地形 934 ms 满收敛，单步最长 0.9 ms，输入到提交 P95 为 21.6 ms。天地图影像 295 ms 出细节、557 ms 满收敛，输入 P95 为 10.5 ms，单步最长 14.9 ms。两组终点均达到各自画质，首次近景各有一项超标。影像返回全球时 268 ms 满收敛，输入 P95 为 19.0 ms；再次近景 287 ms 满收敛，该段综合通过。[地形时间线](../viewer_verify_output/performance-W1X-T-b_8jnr7c/measurements.json) · [影像时间线](../viewer_verify_output/performance-W1X-I-vhlo95zg/measurements.json)

调整纹理渐变期间 GL 错误校验的候选 `fdc7ce7` 在北京首次近景 300 ms 出细节、558 ms 满收敛，最长后台单步为 5.5 ms，仍超过 2.5 ms。独立插桩回放中，首次近景的 GL 错误查询最长 2.1 ms，纹理上传最长 0.2 ms。该包在斜视反向 Worker 冷缓存下有一轮 467 ms 满收敛、最长后台单步 1.8 ms，各项通过。[北京无插桩回放](../viewer_verify_output/performance-W1X-I-vkmvt5b5/measurements.json) · [逐调用耗时](../viewer_verify_output/performance-W1X-I-hkg2hwzb/measurements.json) · [斜视回放](../viewer_verify_output/performance-W3-I-6zh7kc51/measurements.json)

在同一发行包 `be55be9e…` 上，用固定相位的原生滚轮对照全屏被动监听和默认拦截。两轮均完成三个阶段规定的物理滚轮位移，页面位置、缩放和设备像素比保持一致。下表是 P95；浏览器呈现列采用 Chromium 合成报告末端时间。允许默认行为一轮的 184 个可信 DOM 事件中能关联到 183 帧提交及呈现事件，默认拦截一轮为 185/185。同一呈现帧可以响应多个输入。首次近景应用主线程和后台单步仍超限。[两种监听方式及六轮空白画布对照](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-default-fixed-phase-comparison.json) · [全屏被动监听](../viewer_verify_output/performance-W1X-I-ufirn_sx/measurements.json) · [默认拦截](../viewer_verify_output/performance-W1X-I-c_k7zhqd/measurements.json)

| 北京轨迹阶段 | 合成线程至主线程，拦截 / 被动 | 可信输入至 SDK 提交，拦截 / 被动 | 可信输入至 Chromium 呈现，拦截 / 被动 |
| --- | ---: | ---: | ---: |
| 首次近景 | 15.4 / 3.6 ms | 21.7 / 16.6 ms | 46.1 / 42.2 ms |
| 返回全球 | 15.5 / 4.3 ms | 18.7 / 6.7 ms | 33.7 / 33.3 ms |
| 再次近景 | 15.5 / 4.5 ms | 21.4 / 9.5 ms | 36.5 / 37.1 ms |

空白画布对照显示输入相位会改变结果。在同一 60 Hz 周期选取约 10 ms 的注入相位，两种监听的三个阶段输入至提交 P95 都在 9.4–9.6 ms；约 2 ms 相位下，拦截的两轮为 17.4–17.7 ms，被动两轮为 6.0–16.3 ms。固定相位用于解释浏览器投递差异，正式放行继续使用自然输入相位的重复回放。

自然相位无插桩复核中，使用同一 `be55be9e…` 全屏发行包分开跑了一轮地形和一轮影像。地形首次近景 879 ms 满收敛、输入 P95 17.6 ms；返回全球 113 ms，各项通过；再次近景 202 ms，后台最长单步 9.2 ms。正式回放检查到全部滚轮均未取消，三个终点页面均无偏移或缩放。影像首次近景 297 ms 出细节、506 ms 满收敛、输入 P95 10.8 ms，最长单步 4.2 ms；返回全球和再次近景各项通过。[地形与实际事件状态](../viewer_verify_output/performance-W1X-T-ln3yera0/measurements.json) · [天地图无插桩回放](../viewer_verify_output/performance-W1X-I-6qbnvva7/measurements.json)

另做自然相位 A、B、B、A 四次交替回放。A 使用原先的拦截绑定，首次近景输入 P95 为 19.2、12.1 ms，最长单步为 14.0、1.7 ms；B 使用被动绑定，两轮对应为 10.8、6.5 ms 和 4.2、4.5 ms。两轮 B 三个阶段输入均在 16.7 ms 内；各轮间的差异仍须纳入十轮统计。使用加入事件取消核对的正式回放再测同一个 B 包，被动模式首次近景输入 P95 为 25.4 ms、最长单步 3.6 ms；默认拦截的另一轮为 13.2、12.8 ms。自然相位下，单轮输入表现存在反转。[四次交替无插桩回放](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-default-natural-abba.json) · [被动模式](../viewer_verify_output/performance-W1X-I-2an43sj2/measurements.json) · [默认拦截](../viewer_verify_output/performance-W1X-I-iybfv3m3/measurements.json)

用每次真实滚轮的时间戳及其前后两次 rAF 回算输入相位。固定注入 2 ms 的两次 SDK 首次近景回放，事件实际处在显示周期开始后约 0.8 ms，采用被动和默认拦截的结果可按该相位对照。自然相位四次交替回放的首次近景则依次位于约 2.0、11.9、14.5、8.0 ms。正式被动模式出现 25.4 ms 输入 P95 的那轮，实际相位约为 1.2 ms。以上均使用圆周均值计算，首次近景各轮集中度约 0.99。一个滚轮序列里的 60 Hz 输入高度集中在同一相位，四次自然回放不足以排除相位差的影响。[14 组回放的实际相位](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-observed-input-phase.json) · [复算工具](../tests/benchmarks/web_performance/oracles/wheel_phase.py)

用发行包的真实输入绑定另测可滚动宿主和全屏宿主。嵌入页默认绑定接管普通滚轮和 Ctrl+滚轮；解除绑定后，一格滚轮令页面滚动 120 px。全屏被动绑定把普通滚轮交给地图，Ctrl+滚轮使浏览器 DPR 从 1 变为 1.1，未再触发地图缩放。此项使用记录交互调用的 Viewer 测试替身。产品候选只在顶层全屏 Globe 选择被动模式，首页 iframe、嵌入模式与 Planar 使用默认绑定。[五种原生输入及退出回执](../viewer_verify_output/wheel-host-input-e9ogo8ux/report.json)

后台逐步计时把地形分项的一次 5.4 ms 超时和影像分项的一次 2.8 ms 超时都定位到上传后的错误校验。一次延后一帧的影像候选在首次近景 603 ms 满收敛，后台单步达 8.2 ms；另次诊断还观察到错误查询 5.7 ms、一次上传批次 4.2 ms、组装细节绘制方案的一个步骤 3.7 ms。把该帧等待和全屏被动绑定放入同一包后，影像首次近景为 564 ms 满收敛、输入 P95 18.0 ms、最长后台单步 14.6 ms。当前继续在隔离包验证上传栅栏之后又发生绘制的情况。[地形调用位置](../viewer_verify_output/wheel-terrain-cost-xzlqtjqg/report.json) · [影像调用位置](../viewer_verify_output/wheel-fade-cost-ycabg04o/report.json) · [延后一帧](../viewer_verify_output/performance-W1X-I-qm0zcazs/measurements.json) · [逐任务复核](../viewer_verify_output/wheel-fade-cost-ndwxm7jk/report.json) · [组合包影像](../viewer_verify_output/performance-W1X-I-4yd04_n7/measurements.json)

另一候选 `ea503c0` 记录真实地形绘制版本。若上传完成之后又提交了绘制，则从原有 GL 完成队列取得额外栅栏，非阻塞检查近期绘制，等待有界，仍执行原有错误校验。无插桩北京影像首次近景一次在 549 ms 满收敛，但输入 P95 22.0 ms、后台单步 12.2 ms；返回全球各项通过，再次近景后台单步 3.5 ms。该结果尚不能支持用追加绘制栅栏解决超时。[影像独立回放](../viewer_verify_output/performance-W1X-I-ruxrftcq/measurements.json)

按需计算顶点高程的实验 `25ded13` 已通过构建。在另一份对照程序中，旧、新着色器使用各自的 GL 程序，对同一几何与相机反复绘制。两次核对均有少量像素不一致；第二次的重复绘制还观察到，同一候选的高程画面两次相差最多 4 个像素。同程序与跨程序差异重叠，当前无法证明逐像素等价。该候选未进入发布验证。[首次硬件核对](../viewer_verify_output/height-shading-m7l7qvbw/report.json) · [同程序和跨程序对照](../viewer_verify_output/height-shading-2sy1am3y/report.json)

`6501d008…` 在同一 V25 数据上分开跑跨洲地形和天地图影像，均为 Worker 冷缓存单轮。抵达巴黎、返回北京的地形满收敛分别为 834、635 ms；巴黎最长单步 6.5 ms，北京各项通过。影像分别在 257、35 ms 出细节，582、632 ms 满收敛，两处各项通过。[跨洲地形](../viewer_verify_output/performance-W2-T-e8k2rlg9/measurements.json) · [跨洲影像](../viewer_verify_output/performance-W2-I-or6jeeyw/measurements.json)

Blue Marble 的另一轮独立验证在首次和再次北京近景分别用 393、394 ms 达到源上限 L7；返回全球用 363 ms 满足目标精度。三个终点的输入到提交 P95 分别为 13.8、15.5、13.9 ms，后台单步最大 1.7 ms。北京近景的源上限时间单列，不计入天地图的 1.25 px 验收。[Blue Marble 真实滚轮回放](../viewer_verify_output/performance-W1X-I-p6106s28/measurements.json)

## 已部署版本的真实图源复验

在本机产品页用实际数据上游，从全球视图对北京连续滚轮缩放至约 17 km。记录从停手到观察到当前视图的细节，以及额外深度绘制核对中心 40 × 40 像素的完成时间。每种图源、每个版本各一次。[快照修复包](../viewer_verify_output/web-deployment-5u1j4t7e/report.json) · [桌面缓存包](../viewer_verify_output/web-deployment-6k8p0xgm/report.json) · [当前部署](../viewer_verify_output/web-deployment-kbtagt_h/report.json)

| 图源与版本 | 首次观察到当前视图细节 | 完成中心核对 | 北京中心的实际纹理 |
| --- | ---: | ---: | --- |
| Blue Marble，`70eaa2a3…` | 2.333 s | 2.357 s | 1,600 个像素全部采样当前图源 L7，已达源上限 |
| 天地图，`70eaa2a3…` | 1.597 s | 1.643 s | 1,600 个像素全部采样当前图源 L10 |
| Blue Marble，`aff3a794…` | 0.983 s | 1.010 s | 1,600 个像素全部为 L7 |
| 天地图，`aff3a794…` | 1.470 s | 1.521 s | 1,600 个像素全部为 L10 |
| Blue Marble，`fd6f2810…` | 0.740 s | 0.768 s | 1,600 个像素全部为 L7 |
| 天地图，`fd6f2810…` | 0.863 s | 0.889 s | 1,600 个像素全部为 L10 |

这项时间包含真实上游、调度和轮询，结束条件为出现 L4 或更高层级的细节。早期部署按同一首次细节口径为 2.58 s、14.13 s。另在当前发布包上实飞北京→巴黎→北京，Blue Marble 两个落点中心均为 L7，天地图分别为 L10、L11，每处均核对了 1,600 个像素。部署前七个产品用例、部署后的地球、平面、双图源滚轮及往返飞行六个用例全部通过，测试浏览器已退出，服务保持运行且复核时上游连接为零。1.25 px 满收敛和一帧输入按分项基线另行验收。[当前发行包七项回归](../viewer_verify_output/web-product-p1bcgfws/report.json) · [部署后六项及退出回执](../viewer_verify_output/web-deployment-kbtagt_h/report.json)

在冻结真实响应的影像分项中，以同一组原生滚轮事件再次检查 Blue Marble。发布包首次北京近景在 181 ms 出现细节，378 ms 达到 L7；再次放大用 372 ms 达到 L7。隔离组合包首次近景为 268/279 ms，再次放大为 268/281 ms。两者在该高度都已用尽图源分辨率，最大误差约 56.34 px。把相机拉回全球后，两包分别用 354/297 ms 达到 1.2475 px。组合包两次近景输入到绘制提交的 P95 为 18.0/18.6 ms，仍超过 16.7 ms。以上每包各一次；发布页真实上游表格和受控分项的计时条件不同。[发布包回放](../viewer_verify_output/performance-W1X-I-_dwglku6/measurements.json) · [组合包回放](../viewer_verify_output/performance-W1X-I-0mcp80q6/measurements.json) · [中心与边缘参考](../viewer_verify_output/performance-W1X-I-0mcp80q6/reference.json)

## 北京滚轮放大

硬件 WebGL2，Worker，画布 1280 × 757，DPR 1。使用真实滚轮事件，从北京区域全球视图放大至约 17 km。计时起点为最后一次滚轮事件。下表的“提交”指带该层级的切面首次绘制，渐变和目标精度另行计时。

| 图源与配置 | 停手后的绘制变化 | 终点画面 |
| --- | --- | --- |
| 早期部署，真实上游，产品 Globe | 首次采到 L4 以上且渐变结束，Blue Marble 用 2.58 s，天地图用 14.13 s，各一次 | 天地图地形已绘制时仍显示两张根纹理；其后出现 L12。[部署回归](../viewer_verify_output/web-deployment-a78dlyb6/report.json) |
| Blue Marble，候选包 `5aa5a37b…`，联合采集一次 | 0.72 s 首次绘制 L7 | 终点覆盖掩码 968,960 个像素均使用 L7。此处已达到图源上限。销毁后 CPU、GPU 受管字节及在途请求均为零。[原始时间线](../viewer_verify_output/performance-W1-J-qkars4si/measurements.json) |
| 天地图，同一候选包，联合采集一次 | 0.69 s 首次绘制 L10，1.04 s 绘制 L12，22.59 s 绘制 L13 | 22.76 s 首次稳定达标，误差上界 0.848 px；掩码中 968,958 个像素为 L13。剩余 2 个像素须和同姿态参考核对。销毁后 CPU、GPU 及请求计数归零。[原始时间线](../viewer_verify_output/performance-W1-J-9t46hb1v/measurements.json) |

两个图源的候选包样本使用本机录制代理，已有资源从保存的字节回放，缺失资源才读取上游。受控离线计时、真实上游延迟和这些采集过程分别统计。一次采集中天地图近景 42 次预取最多只有 1 个请求同时在途；随后对同一批数据还要执行实际解码、上传和提交。[原基线天地图采集](../viewer_verify_output/performance-W1-J-z_s_5k3z/measurements.json)

## 分项测量

| 用例 | 已观察到的量级 | 里程碑判定 |
| --- | --- | --- |
| T，天地图锚点需求，常驻纯色根纹理 | 首次北京近地 2.10 s，返回全球 1.22 s，再次放大 1.47 s。近地实际绘制 1,132 个片段；三段达到地形目标。该轮同步读回了 GPU 几何 | 1.0 s 分项门槛尚未验收。[地形参考录制](../viewer_verify_output/performance-W1-T-6vhx2z88/measurements.json) |
| I，Blue Marble，冻结同一套试录几何及响应字节 | 返回全球画质约 1.11 px。基线包一次 1.50 s，取消串行预取并改用浏览器任务调度的实验包一次 0.92 s；记录的原生地形交换与请求计数没有增加 | 使用早期参考录制，独立受控的十轮对照仍需完成。[对照](../viewer_verify_output/performance-W1-I-fr5qm2oh/measurements.json) · [实验](../viewer_verify_output/performance-W1-I-_ewjfyf_/measurements.json) |
| C，输入延迟对照 | 去掉 SDK，收到可信滚轮事件后直接提交 WebGL 绘制；相同 CDP 注入下有窗 P95 31.3 ms，无窗 P95 31.4 ms | 16.7 ms 验收仍需覆盖从事件时间戳至实际提交的全过程。改用测试专属 X11 显示的原生物理滚轮后，同一空载对照的 92 个事件 P95 为 2.6 ms。[原生输入对照](../viewer_verify_output/performance-W1-C-n7m8gfn9/measurements.json)[有窗](../viewer_verify_output/performance-W1-C-8yqveqyl/measurements.json) · [无窗](../viewer_verify_output/performance-W1-C-t77d6l6a/measurements.json) |
| 北京固定斜视 B2，离线，Direct 与 Worker | 两种模式都报告地形达标，初始视图申请纹理 182,801,052 B，飞行终点申请 180,703,908 B，纹理池上限 142,606,336 B。整批影像提交失败 | 验收继续使用 384 MiB 总预算和 1.25 px 目标。[逐阶段错误与质量](../viewer_verify_output/web-perf-baseline.5zOtpV/b2-lease/report.json) |

录制期间还发现两项会影响结论的问题。第一，影像重绑可能将后台新地形的误差贴到仍在显示的粗网格上，已将误差绑定到实际发布的捕获版本。第二，757 像素高的画布中心落在半像素，浏览器滚轮坐标取整后会改变缩放锚点，同一输入节奏会产生不同的地理终点。受控 W1 已对齐画布中心与整数客户区坐标，记录每个实际锚点，并在验收前比较终点视图、拓扑及覆盖掩码。[地形版本回归](../viewer_verify_output/web-perf-baseline.5zOtpV/cut-precision/report.json) · [基准驱动](../tests/benchmarks/web_performance/driver.js)

## 北京原生滚轮与斜视复测

- 校准原生 X11 滚轮后，使用每格 120 像素的独立轨迹重放。三段操作的实际中心均为北京，固定目标高度取自前一轮现场轨迹。首次地形参考采集依次用 1.87 s、0.86 s 和 0.85 s 达标。GPU 几何读回在本轮启用；热回程的单次结果尚不足以放行。[原生轨迹与逐帧记录](../viewer_verify_output/performance-W1X-T-m82wu6tf/measurements.json)
- 影像分组保留真实纹理请求、解码、上传和绘制。天地图首次北京近景、返回全球、再次近景分别用 13.23 s、0.79 s、1.08 s，近景误差 0.880 px。三段输入到实际绘制的 P95 分别为 16.0 ms、32.1 ms、21.9 ms。Blue Marble 首次、再次近景分别用 1.92 s、0.97 s 到达 L7，剩余误差 56.34 px；全球视图用 1.04 s 达到 1.248 px。两图源三个终点的姿态、拓扑均匹配参考，覆盖掩码少绘像素均为零。每个图源各采集一次，含上游未命中以及冻结网格的 GPU 上传，仍须独立测量纯影像耗时。[天地图](../viewer_verify_output/performance-W1X-I-d7sxgl97/measurements.json) · [Blue Marble](../viewer_verify_output/performance-W1X-I-4t26rpf9/measurements.json)
- 按同一原生滚轮轨迹补齐数据并冻结 4,140 项响应，清单 SHA-256 为 `a05e040b86ae8e63420d1dd9590d4b2fd245aeeff4939ab4f98f6a61d1992623`。独立 I 组在计时前将 64,198,888 B 几何存入原 GPU 配额，计时内几何准备次数为零，三个终点均无姿态、拓扑与覆盖差异。本次离线冷缓存运行在首次北京近景、全球、再次近景分别用 1.596 s、0.528 s、0.573 s 稳定达标；首个含细节且渐变完成的绘制分别为 1.585 s、0.514 s、0.564 s。输入到绘制 P95 分别为 15.9 ms、17.9 ms、10.5 ms。已冻结三个终点的中心及四侧颜色样本。本轮作为颜色参考，重复验收另计。[原始时间线](../viewer_verify_output/performance-W1X-I-kx1pjm0k/measurements.json) · [覆盖核对](../viewer_verify_output/performance-W1X-I-kx1pjm0k/reference.json) · [颜色参考](../viewer_verify_output/web-perf-baseline.5zOtpV/physical/geometry-W1X-tianditu-img-c/colors.json)
- B2 对完整目标纹理、常驻根、几何和渐变分别计价后，Direct 和 Worker 都恢复了细节绘制。最初按遍历顺序分配会让后部可见区域长期放大粗纹理。对全视区使用共同误差目标，再细分每个象限的投影估计后，北京斜视起点与飞行终点的误差上界分别为 2.4994 px 和 2.4997 px，两种模式均报告影像预算受限。两端仍未达到 1.25 px。[恢复提交](../viewer_verify_output/web-perf-baseline.5zOtpV/b2-funded/report.json) · [均匀分配](../viewer_verify_output/web-perf-baseline.5zOtpV/b2-distributed/report.json) · [细化度量](../viewer_verify_output/web-perf-baseline.5zOtpV/b2-metric/report.json)
- 在同一 B2 视图对实际 GPU 提交做离屏深度绘制，逐像素读取最后可见的片段和象限。初始姿态按保守误差会选 622 张目标瓦片，其中屏幕上写入像素的象限需要 379 张；飞行终点为 620 张和 382 张。两种模式结果相同。按现有粗层级实际绘制的纹理只有 135 张和 144 张。该结果将问题缩小到可见区域定价和预算内的目标纹理选择。[逐像素审计](../viewer_verify_output/web-perf-baseline.5zOtpV/b2-pixels-full/report.json)
- 地形 GPU 回收通知先于上传通知时，旧包能在实际浏览器里遗留 1 条已无 GL 句柄和引用的资源记录，销毁超时。已增加该顺序的确定性回归。修复包在北京原生滚轮采集后受管 CPU、GPU、在途请求均为零。WebGL1/2 基础渲染通过 76 项。[竞态回归](../tests/js/frame_surface_pipeline_test.js) · [硬件渲染复核](../viewer_verify_output/web-perf-baseline.5zOtpV/draw-hardware/report.json)
- 北京至巴黎、返航两段地形参考录制分别用 2.07 s、1.69 s 达标，截图与地形掩码均已保存。[跨洲地形参考](../viewer_verify_output/performance-W2-T-66pnml5v/measurements.json)

## 固定画质的独立核对

从 T 组保存的 GPU 顶点、UV、索引和相机出发，对每个三角形做背面剔除、齐次裁剪及方向相关的投影误差计算。下表是离线选片与常驻字节估算；运行时选择、渐变重叠和在途资源另行计量。[核对程序](../tests/benchmarks/web_performance/oracles/texture_density.js)

| 冻结终点 | 目标选片（含两张根图） | 固定锚点能达到的结果 |
| --- | --- | --- |
| 北京滚轮近景，Blue Marble | 3 张，纹理 1,048,572 B | 1,552 个象限达到图源上限，剩余误差上界 38.82 px。该尺度下继续放大同一张源图符合数据特性。[核对结果](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-triangles-blue-marble.json) |
| 同一滚轮终点，天地图 | 26 张，纹理 9,087,624 B | 上界 1.213 px，图源与地形锚点均能支持本次目标。可分别优化实际请求、绘制耗时。[核对结果](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-triangles-tianditu-img-c.json) |
| 北京反向后斜视，天地图 | 367 张，几何与纹理共 174,341,796 B，桌面 GPU 资产池为 176,160,768 B | 仍有 3 个象限受地形锚点深度约束，上界 1.346 px。可单独验证这些象限是否在最终画面写入像素，再决定是否细分局部锚点。[核对结果](../viewer_verify_output/web-perf-baseline.5zOtpV/b2-triangle-reference.json) |

## 离线影像与换源复验

| 操作 | 结果 | 验收差距 |
| --- | --- | --- |
| 北京原生滚轮，Blue Marble，I 组冷缓存，一次 | 首次近景 414 ms 达到 L7，返回全球 508 ms 达到目标，再次近景 414 ms 达到 L7。三个终点首批完成渐变的细节分别用 401、494、200 ms | 此轮用于采集颜色参考。首次近景输入到绘制 P95 为 17.4 ms，超过 16.7 ms。[时间线](../viewer_verify_output/performance-W1X-I-50rb1gkd/measurements.json) |
| 北京飞巴黎再返回，天地图，I 组冷缓存，一次 | 计时前在原配额内准备 61,907,192 B 几何，计时中几何上传为零。巴黎、北京两端达到 1.25 px 分别用 522、492 ms，首批完成渐变的细节分别用 510、480 ms | 巴黎首批细节超过 500 ms。两端相机、拓扑和覆盖匹配，用该轮建立中心及四侧颜色参考，后续轮次独立核对。[时间线](../viewer_verify_output/performance-W2-I-aku8vzg5/measurements.json) · [颜色参考](../viewer_verify_output/web-perf-baseline.5zOtpV/standard/geometry-W2-tianditu-img-c/colors.json) |
| 同一路线与颜色参考，天地图，`40f7a047…`，I 组冷缓存，一次 | 巴黎、北京首批细节均在 284 ms 内出现，分别用 665、700 ms 满足目标画质。两端各五处颜色与参考一致，丢失覆盖像素均为零 | 两端均通过本轮独立 I 组门槛，冷、热缓存十轮及运行间波动待验。[时间线](../viewer_verify_output/performance-W2-I-rhq88fki/measurements.json) · [逐点颜色与拓扑](../viewer_verify_output/performance-W2-I-rhq88fki/reference.json) |
| 同一包，北京原生滚轮，Blue Marble，I 组冷缓存，一次 | 首次与再次近景分别用 175、182 ms 出现细节，372、396 ms 达到 L7。全球视角用 477 ms 达到 1.25 px。三个终点均通过覆盖与颜色核对 | 再次近景的后台原子操作最长 2.7 ms，超过 2.5 ms。近景终点按 L7 源上限单列。[时间线](../viewer_verify_output/performance-W1X-I-_mu5krvl/measurements.json) · [核对结果](../viewer_verify_output/performance-W1X-I-_mu5krvl/reference.json) |
| 同一包、同一滚轮，天地图，I 组冷缓存，一次 | 首次近景、全球、再次近景的首批细节为 415、466、468 ms，达到 1.25 px 分别用 694、479、481 ms。三段输入到提交 P95 为 15.6、14.6、15.8 ms，中心和四侧颜色均匹配 | 全球段通过本轮门槛。首次、再次近景的最长后台原子操作为 14.3、3.0 ms，均超过 2.5 ms。[逐帧记录](../viewer_verify_output/performance-W1X-I-hhud2jta/measurements.json) · [像素核对](../viewer_verify_output/performance-W1X-I-hhud2jta/reference.json) |
| 切换图源后恢复当前视区 | 修复前，新的根影像已显示，Worker 尝试恢复旧相机的局部网格，导致当前精细切面未提交。`9a82fb2` 先恢复全球根，按当前相机重新计算，只有版本匹配时才复用局部网格。六种运行组合均通过，浏览器、临时用户目录和夹具服务均已清理 | 属于功能回归。连续缩放、跨洲飞行与同画质收敛分别跟踪。[修复前](../viewer_verify_output/performance-functional-gates.pjpMhP/web/lightweight_viewer/report.json) · [复验](../viewer_verify_output/web-perf-baseline.5zOtpV/restore-viewer/report.json) |

北京斜视的 3 个受限象限中，有 2 个在 Direct 和 Worker 的真实深度绘制中写入像素。对同姿态的冻结几何在像素中心重建透视 UV 导数并比较前后遮挡，三个象限分别写入 0、7 和 345 个像素，在各自锚点上限采样时分别有 0、0 和 1 个像素超过 1.25 px。第三个象限最大为 1.2654 px。CPU 参考与 GPU 掩码的总覆盖均为 899,149 像素。这个结果可以定位局部细分和验证边界；当前运行时在整个斜视画面报告的约 2.50 px 仍须改善。[真实可见象限](../viewer_verify_output/web-perf-baseline.5zOtpV/b2-visible-anchors/report.json) · [像素中心核对](../viewer_verify_output/web-perf-baseline.5zOtpV/b2-anchor-pixel-witness.json)

对该画面全部像素定价，CPU 参考得到的 2,576 个可见象限与 Direct、Worker 硬件回读的标识逐个相同。以象限内实际可见像素的最大误差选片，当前锚点共需 252 张纹理（含根图），88,080,048 B。可见几何与永久根需 39,367,576 B，两者合计 127,447,624 B。唯一仍超标的像素位于左上角为原点的 `(1249, 68)`。优先将 622 张保守需求收窄到实际可见需求，并单独验证该边界像素的局部细分。这里计算的是固定相机下的稳态需求，渐变、飞行中的新视区和在途上传需另行计量。[逐像素选片](../viewer_verify_output/web-perf-baseline.5zOtpV/b2-visible-pixel-tiles.json)

## 北京连续滚轮的快照等待

在标定页面连续滚轮缩放，北京的目标视图已到 19，实际画面在视图 18 保持了近 30 s，地形状态为 `waiting-capture`，影像队列已经清空。相机中断一次已经上屏的地形提交后，导航还持有更早的快照，与永久根和当前画面的快照共同占满三个名额。真实 Wasm 回归在修复前确定性地停在同一状态。提交 `6d4efaf` 在快照不足时释放已过期的导航引用，画面继续持有自己的快照。[浏览器失败记录](../viewer_verify_output/web-product-my3mdquh/wheel-blue-marble/case.json) · [Wasm 回归](../tests/js/terrain_navigation_test.js)

修复包 `70eaa2a3…` 的定向回归在真实中间地形上屏后暂缓下一次地形提交，记录到北京当前视图的中心标定像素。Blue Marble 停手后 371 ms 达到 L7，天地图停手后 124 ms 达到 L10。各一次，运行结束时 CPU、GPU、物理请求计数均为零，两个本地数据夹具正常退出。[双图源标定记录](../viewer_verify_output/web-product-jabw1loa/report.json)

同一冻结输入及天地图几何参考下，Worker 冷缓存 I 组的三个终点（近景、全球、再次近景），包 `3f40235e…` 各用 1756、1087、1613 ms 达到目标，包 `14fa3978…` 各用 640、483、455 ms。后一包的首个终点仍有 12.1 ms 后台原子操作，全球段未通过一帧输入门槛。以上各为一次硬件回放。带调用栈的独立诊断将最长原子操作定位在解码完成后唤醒的资源调度任务，具体 GL 操作可用 `--profile-actions` 分解。[对照包](../viewer_verify_output/performance-W1X-I-nfqejqr8/measurements.json) · [试验包](../viewer_verify_output/performance-W1X-I-pzvzbybd/measurements.json) · [调用栈](../viewer_verify_output/performance-W1X-I-3y6wttpa/measurements.json)

## 分项优化复测

桌面缓存包 `aff3a794…` 的北京热缓存 I 组，三个终点首批细节为 188、175、185 ms，满收敛为 401、373、384 ms；首次近景与再次近景仍有输入超时。V7 冻结输入上，快照修复包的冷缓存 T 组满收敛为 1,208、193、244 ms，拓扑和覆盖均匹配。保持相同输入顺序、推迟中间记录对的拓扑和优先级更新，试验包得到 1,124、187、217 ms。以上每包各一次，首次地形仍超出 1,000 ms。[桌面缓存包的独立影像](../viewer_verify_output/performance-W1X-I-2k74a749/measurements.json) · [有效地形对照](../viewer_verify_output/performance-W1X-T-gyjug61y/reference.json) · [地形批处理](../viewer_verify_output/performance-W1X-T-3jmjwn1s/measurements.json)

- **冷缓存影像。** 在部署包 `70eaa2a3…` 上，独立诊断记录到北京首次近景 50 批 GPU 上传共占主线程 104.4 ms，50 次同步 `gl.getError()` 共占 97.6 ms，其中 9 次超过 2.5 ms，最长 12.2 ms。相同阶段的 `texImage2D` 调用最长 0.2 ms。试验应保留上传失败检测及旧切面，比较 GPU 栅栏完成后验证的耗时和交互表现。[调用分解](../viewer_verify_output/performance-W1X-I-5e4z0zhq/measurements.json)
- **热缓存影像。** 北京近景、返回全球、再次近景的首批细节，在相同冻结输入上分别由 464、529、469 ms 降至 180、170、184 ms。对照为 `70eaa2a3…`，试验包 `75ab3ea3…` 使用空闲 GPU 配额保留可复用纹理。两边三段的中心与边缘参考色均匹配，试验包三段满收敛为 377、368、381 ms。三个终点都在可绘制的下一帧使用了新相机，后两段输入到提交 P95 为 19.2、17.5 ms，仍有时限差距。全球段仅事件到浏览器派发 P95 已为 18.7 ms。此处每包各一次。[对照](../viewer_verify_output/performance-W1X-I-_c3gzylj/measurements.json) · [缓存试验](../viewer_verify_output/performance-W1X-I-pkwqkm01/measurements.json)
- **地形输入。** V6 的硬件地形试跑还遇到一个未录制的中间姿态请求。随后按参考 GPU 网格预算遍历北京全部 123 个离散滚轮姿态，数值引擎完成全部姿态，容量中止为零。V7 封存 6,238 个响应，清单摘要为 `099321472b580863470cf2c00ba6d03f1003709b421f2d29cc211c22c8d43ae9`。硬件地形重复测量单独核对每轮的实际请求与参考拓扑。[冻结清单](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-terrain-poses-v7.inventory.json)

### 本轮独立硬件回放

| 已测条件 | 结果 | 尚待验收 |
| --- | --- | --- |
| 桌面缓存包 `aff3a794…`，天地图，Worker，冷缓存，冻结北京—巴黎 4 s 飞行及返航，I 组 | 抵达巴黎后 236 ms 出现首批细节，621 ms 满收敛。返抵北京分别为 239、788 ms。两段参考拓扑与五处参考色均匹配。主线程帧工作 P95 均为 3.9 ms，超过 50 ms 的长任务为零。 | 每个终点各一次。飞行段没有物理滚轮输入样本，滚轮响应另测。[原始回放](../viewer_verify_output/performance-W2-I-av0uuudg/measurements.json) |
| 天地图，Worker，冷缓存，北京物理滚轮，T 组，同一 V7 输入 | 逐对拓扑更新、批处理，以及批处理叠加几何计算优化的首次近景分别用 1,208、1,124、1,031 ms。最后一个候选的全球回程和再次近景分别为 194、265 ms，三段参考拓扑匹配。 | 第一次近景仍超过 1 s；首次近景和再次近景未通过一帧输入门槛。单独给同批记录增加预读的首次近景为 1,221 ms。[几何候选](../viewer_verify_output/performance-W1X-T-o2uc32y1/measurements.json) · [预读对照](../viewer_verify_output/performance-W1X-T-js9qznwq/measurements.json) |
| 天地图，Worker，北京物理滚轮，I 组，栅栏后验证上传 | 一个候选在提交前等待第二个 GPU 栅栏，初始地形一直没有上屏。复用已完成栅栏并恢复轮询后，冷缓存诊断的三个终点均绘制了正确细节。首次近景 21 次 GL 错误查询总计 6.0 ms，最长 0.6 ms。 | 带采样的首次近景 820 ms 满收敛，全球回程输入 P95 20.0 ms，再次近景后台原子步 3.7 ms。该候选留在实验包。[超时记录](../viewer_verify_output/performance-W1X-I-agla4emt/run.json) · [修正后逐调用记录](../viewer_verify_output/performance-W1X-I-qqmakl5l/measurements.json) |

桌面缓存包 `aff3a794…` 在同一跨洲路线的 Blue Marble 冷缓存 I 组，到达巴黎和北京后分别用 252、232 ms 达到全可见区域 L7。两个终点的首批细节分别出现在 241、218 ms，五处参考色匹配。L7 是该图源上限，两段均计入图源上限组。[Blue Marble 往返](../viewer_verify_output/performance-W2-I-ojq33rwq/measurements.json)

地形的单核对照复用了首次近景的 576 个片段和 2,359,296 个三角形。六轮交替测量中，误差度量计算由 104.6–106.3 ms 降至 79.5–81.8 ms，最大相对数值差为 1.86 × 10⁻¹⁶。浏览器候选同时修改了法线长度计算，表中浏览器耗时是两处变更与批处理的合计结果。[逐轮内核结果](../viewer_verify_output/web-perf-baseline.5zOtpV/w1x-geometry-metric-kernel.json)

栅栏后验证候选 `f6f7502d…` 另做了四次无插桩 I 组回放。北京首次近景、返回全球、再次近景三个终点均达到 1.25 px，十二段都在下一个可绘制帧提交了新相机。下表时间单位为 ms，同一格内的三个数按上述终点顺序排列。每种组合仅测一次。

| 执行与缓存 | 首批细节 | 满收敛 | 本轮未通过项 |
| --- | --- | --- | --- |
| Worker 冷 | 420 / 169 / 183 | 850 / 367 / 398 | 首次近景、返回全球的输入延迟 P95 为 19.2、19.3 ms。[原始回放](../viewer_verify_output/performance-W1X-I-bx4_1ihb/measurements.json) |
| Worker 热 | 189 / 175 / 179 | 389 / 356 / 393 | 首次近景输入延迟超限。[原始回放](../viewer_verify_output/performance-W1X-I-xgja0apd/measurements.json) |
| Direct 冷 | 447 / 175 / 187 | 877 / 389 / 384 | 再次近景输入延迟和后台原子步骤超限。[原始回放](../viewer_verify_output/performance-W1X-I-53_35w36/measurements.json) |
| Direct 热 | 182 / 160 / 180 | 380 / 358 / 393 | 首次近景后台原子步骤超限。[原始回放](../viewer_verify_output/performance-W1X-I-h6i64hfc/measurements.json) |

跨洲 T 组的 V8 离线回放遇到 43 个未封存的中途请求。随后按实际飞行姿态运行数值引擎，补录 3,127 个真实响应，累计 9,408 项；这些响应覆盖历次跨洲 T、J 失败日志中出现过的全部地址。采集器在继续细化中途姿态时触及地形容量上限并退出，关闭代理后工作站服务的上游连接数为零。V9 以部分姿态封存，清单摘要为 `58599dd3100912f36516924ad7ced183841a2eb361e0d864d9e4c8d8eac1493a`。跨洲耗时只采用离线运行成功并通过参考核对的轮次。[V8 失败回执](../viewer_verify_output/performance-W2-T-fqfysg_r/run.json) · [V9 输入清单](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-partial-poses-v9.inventory.json)

V9 离线复验在两个落点均恢复了目标地形，但中途有 26 个新地址未封存，整轮计为失败。两张终点截图和实际落点的达标时间都保留在该轮记录中。采集地址按真实相机轨迹扩充。[中途缺数与浏览器退出记录](../viewer_verify_output/performance-W2-T-cg0b3381/run.json)

大倾角 Blue Marble 已重新录制可用的地形参考，补录了 19 个真实响应，落点拓扑包含 2,097 个片段，实际绘制 1,333 个。记录保存了几何、覆盖掩码和相机姿态，并核验测试浏览器退出及上游连接归零。该次采集单列，独立影像另以冻结输入计时。[地形参考](../viewer_verify_output/web-perf-baseline.5zOtpV/geometry-flight-v9/geometry-W3-blue-marble/receipt.json) · [录制回执](../viewer_verify_output/performance-W3-T-qa625z6w/run.json)

北京地形另测了每次为四个输入预留资源、每两条让出一次解码的策略。两种策略各读 554 条记录，所得终点拓扑一致。顺序交替的两轮中，现有每对提交耗时 314、307 ms，四条预留耗时 421、435 ms。后者减少了 27 次交换，数值计算与总耗时均增加，继续保留每对提交。[顺序、计时与拓扑摘要](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-four-record-frontier.json)

### 北京大倾角的真实瓦片绘制

使用相同冻结几何、相机、深度测试与瓦片预算，在 Intel WebGL2 上按像素测量实际可见纹理的需求。CPU 与 GPU 都覆盖 899,149 个像素、2,576 个象限，选择的 252 张瓦片逐张一致。GPU 对 4 个象限选高了一级，均复用了集合里已有的瓦片。两者都定位到唯一超过锚点上限的像素 `(1249, 68)`，GPU 的父片误差为 1.26532 px。[CPU 逐象限参考](../viewer_verify_output/web-perf-baseline.5zOtpV/b2-pixel-demand.json) · [逐像素 GPU 回执](../viewer_verify_output/pixel-feedback-3980_vzt/report.json)

将四张真实子片上传到同地理范围的 512 × 512 纹理，逐个比对 262,144 个源纹素，再用 SDK 的地表着色器绘制相同几何。受影响象限的 345 个屏幕像素全部更新，其他像素颜色变化为零，整幅覆盖差异为零。见证像素的 RGB 从 `(29, 50, 25)` 变为 `(109, 109, 90)`。完整视区最大误差的 GPU 实测导数估计为 1.249335 px，独立 CPU 参考为 1.249307 px。这次渲染核实了固定视角的终端画质。运行时仍需验证相机中断、异步回读、上传峰值及从停手到上屏的时间。[绘制与退出回执](../viewer_verify_output/pixel-feedback-3980_vzt/report.json) · [真实影像来源与摘要](../viewer_verify_output/web-perf-baseline.5zOtpV/b2-visible-tile-images/manifest.json)

同一斜视终点进一步使用每像素 4 B 的整数反馈目标、GPU 栅栏和分段读回。硬件与全精度参考仍选中相同的 252 张瓦片，覆盖和唯一超标像素的位置均匹配。一次回放从常驻几何发起额外绘制到得到象限统计用 45.7 ms，其中 GPU 栅栏等待 26.8 ms，绘制提交阶段共 3.3 ms。最长绘制分段 1.3 ms，119 次读回与归并分段最长 0.5 ms。颜色、深度和像素传输缓冲合计 11,627,520 B，CPU 归并数组为 86,098 B。下一步在真实相机反向时丢弃过期反馈，并计入这些资源与瓦片上传、渐变同时存活时的峰值。[分段计时与逐像素核对](../viewer_verify_output/pixel-feedback-4eb1t9ld/report.json)

## 北京滚轮的十轮影像基线

在天地图、Worker、冷缓存和同一冻结几何下，`70eaa2a3…` 完成两轮预热及十轮独立测量。北京首次近景的满收敛 P50 为 642 ms，P95 为 673 ms，变异系数为 2.39%。首批细节 P50 为 184 ms，十轮最大值 380 ms，变异系数却达到 30.36%。十轮均在下一可绘制帧提交，仍有两轮输入到提交的 P95 超过 16.7 ms。十轮均出现超过 2.5 ms 的后台原子操作，最大值为 14.1 ms。同版本的一次独立插桩中，最慢的上传操作为 12.4 ms，其中 GL 错误查询占 12.2 ms；将验证延后到 GPU 栅栏后，另一候选同项为 0.6 ms。后续应同时验证输入延迟和验证通过前的纹理可见性。[同版本逐调用记录](../viewer_verify_output/performance-W1X-I-5e4z0zhq/measurements.json) · [延后验证对照](../viewer_verify_output/performance-W1X-I-qqmakl5l/measurements.json)

同组对照包 `3f40235e…` 也完成两轮预热和十轮测量。两包使用相同的回放输入、几何、原生滚轮事件和测试脚本。两者在三个停手位置的满收敛 P50 如下。首次北京近景从 1,636 ms 降到 642 ms，缩短约 61%。十轮中，`70eaa2a3…` 在首次近景同时满足全部门槛的次数为 0，返回全球和再次近景各为 5。首批细节和输入延迟的波动仍需继续优化。[两包逐阶段十轮汇总](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-paired-ten.json)

| 同一 Worker 冷缓存轨迹 | 首次北京近景 | 返回全球 | 再次北京近景 |
| --- | ---: | ---: | ---: |
| `3f40235e…` 满收敛 P50 | 1,636 ms | 1,087 ms | 1,674 ms |
| `70eaa2a3…` 满收敛 P50 | 642 ms | 479 ms | 465 ms |

最快轮和最慢轮交接前后的地形修订均为 4363，均含 576 个片段。最快轮在相机版本 16 的 124 ms 首次绑定 L13，随后版本 17 在 174 ms 提交时已带细节。最慢轮的版本 16 只提交了根图，版本 17 到 228 ms 才提交带细节的渐变，380 ms 完成。后续优化应检验相机投影和地形均相同的版本交接能否承接正在准备的首批细节，同时用真实反向滚轮检查旧相机的结果能及时丢弃。[174 ms 运行](../viewer_verify_output/performance-W1X-I-jbfhgaqd/measurements.json) · [380 ms 运行](../viewer_verify_output/performance-W1X-I-i6riqxrr/measurements.json)

## 北京斜视反向飞行的 SDK 候选

在实验分支 `experiment/web-visible-imagery-feedback`，浏览器用已经上屏的网格测量可见象限的纹理误差。只有相机、图源、地形版本和 WebGL 上下文仍匹配时，才据此提交细节。一个象限到达地形锚点上限后，候选使用它的四张真实子片；受源上限或内存约束的象限继续报告实际画质。工作站手工服务仍使用本页开头的发行包。

| W3，天地图，冷缓存 | 实际 SDK 报告的结果 | 本轮限制 |
| --- | --- | --- |
| 仅按可见像素选片 | 终点误差由约 2.50 px 降到 1.265625 px，独立参考定位的受限象限仍需要更高分辨率 | 途中有 23 个地址未录入。[原始运行](../viewer_verify_output/performance-W3-I-0nsonplb/run.json) |
| 保留相同地形，增加真实子片 | Worker 首批细节 364 ms，619 ms 达到 1.25 px 并持续 250 ms。CPU 和 GPU 各自的峰值加 32 MiB 帧缓冲预留，保守上界为 367.56 MiB | 19 个中途地址未录入，最长后台操作 2.8 ms。[逐帧记录](../viewer_verify_output/performance-W3-I-o_e1uc2g/measurements.json) |
| 独立复核实际绘制，Worker 和 Direct | 两种模式都按 2,576 个可见象限的 GPU 句柄、实有尺寸和 UV 足迹重算出最大误差 1.249307 px。实际 512 × 512 纹理的 262,144 个纹素与四张独立解码的源图完全一致。保持同一着色、相机和地形后，换回父片，见证像素 RGB 从 (105, 105, 86) 变为 (28, 48, 24) | 两轮归还全部受管 CPU、GPU 与请求。途中各缺 9、32 个地址，最长后台操作为 2.7、3.1 ms。[Worker 实际绘制](../viewer_verify_output/performance-W3-I-xur0qmf4/measurements.json) · [Direct 实际绘制](../viewer_verify_output/performance-W3-I-fruqb1jk/measurements.json) |

补录实际可选的中途影像祖先后，V15 清单含 12,902 个响应。Blue Marble 的 W3 冷缓存回放覆盖 899,149 个像素，全部使用源上限 L7，首批细节 294 ms，309 ms 达到源上限。输入缺失为零，终点拓扑和覆盖匹配，测量中无超过 50 ms 的长任务。最长后台操作 3.0 ms，仍高于 2.5 ms；该轮生成了供后续独立回放使用的颜色参考。[源上限回放](../viewer_verify_output/performance-W3-I-igjgnoru/measurements.json) · [拓扑及覆盖](../viewer_verify_output/performance-W3-I-igjgnoru/reference.json)

同一 V15 的一次完整天地图 Worker 冷缓存回放，首次细节为 395 ms，659 ms 达到 1.25 px 并稳定 250 ms。相机、拓扑匹配，丢失覆盖像素为零，在途请求及受管 CPU、GPU 全部归零。该轮为后续独立回放冻结五处颜色。主线程帧 P95 为 2.2 ms，最长后台操作 2.6 ms，超出 2.5 ms；含帧缓冲预留的受管内存保守上界为 374.98 MiB。V15 的另一次独立运行在中途切换网格时查到了 86 个未录入的地址，已保留失败记录。[完整回放](../viewer_verify_output/performance-W3-I-3dosil0r/measurements.json) · [覆盖核对](../viewer_verify_output/performance-W3-I-3dosil0r/reference.json) · [未录入地址](../viewer_verify_output/performance-W3-I-hmfz5lff/run.json)

候选 `da0ba33` 通过七项产品功能回归，包括两种图源的北京滚轮、Direct、Worker 和 WebGL1。实验分支的中断测试覆盖相机变化、换源、上下文丢失和反馈缓冲分配失败。通过本地产品回归与单帧画质核对后，仍需在冻结输入齐全的独立回放中检验首次细节、满收敛、主线程耗时和不同轮次之间的波动。[产品回归](../viewer_verify_output/web-product-6w1l4w3z/report.json)

### 冷缓存显存占用与热缓存对照

同一 V17 冻结输入下，候选 `4dddb9a8…` 的 Worker 冷缓存回放完整取得全部请求，终点相机版本 252、地形修订 5906、图源与屏幕切面全部匹配。GPU 只余 480,492 B，池内还有 313 个空闲缓存条目，11,627,520 B 的反馈附件申请被拒绝。终点误差停在 2.499163 px，2,576 个可见象限均有覆盖，实际子片图集数量为零。Direct 热缓存的同一终点达到了 1.25 px，首次细节 379 ms，满收敛 639 ms；该轮带性能插桩，首次细节高于热缓存 250 ms 要求。[冷缓存资源回执](../viewer_verify_output/performance-W3-I-iev9hv3w/measurements.json) · [热缓存计时](../viewer_verify_output/performance-W3-I-te591ky9/measurements.json)

实验提交 `b2558dd` 按缺口回收空闲 GPU 条目，等待物理退役后才使用返回的配额，每次等待期间检查相机、图源和上下文。永久根和当前画面的引用继续固定。此包的一次独立运行在 654 ms 达到 1.25 px，见证像素显示了真实子片；全屏父子替换对照在标记范围外还有 5 个像素变化，该回执计为失败。[候选原始记录](../viewer_verify_output/performance-W3-I-v3ilf77x/measurements.json)

进一步用原样子图连续重画，两次默认帧缓冲之间也有 8 个像素发生变化。独立核对改为在通过同一次深度测试的片元上同时计算父、子两种采样，再用未经修改的产品着色器核对见证像素。Worker 的完整离线回执显示，终点仅剩 7,121,448 B 显存，有 294 项空闲缓存；回收后 11,627,520 B 的反馈成功完成。2,576 个可见象限的误差上界为 1.249307 px，四张源图的 262,144 个纹素完全一致。正好 345 个覆盖像素变化，区域外为零；两条绘制路径均将见证像素从父片的 RGB (28, 48, 24) 更新为子片的 (105, 105, 86)。[重复绘制对照](../viewer_verify_output/performance-W3-I-cpc6ufqi/measurements.json) · [同片元核验及显存回执](../viewer_verify_output/runtime-feedback-rwla_l9k/report.json)

Direct 的独立冷缓存核对也得到同样的 345 个变化像素、零个区域外变化和 1.249307 px 最大误差。两个执行模式使用同一不可变发行包和冻结输入。[Direct 同片元核验](../viewer_verify_output/runtime-feedback-xonzklre/report.json)

同一回收候选的标准冷缓存回放取得全部输入并通过颜色、相机和拓扑核对。首次细节 702 ms，满收敛 719 ms，主线程帧工作 P95 为 1.9 ms，最长后台操作 2.5 ms，受管内存保守上界 378.23 MiB。这轮只剩首次细节超过冷缓存 500 ms 门槛。[标准计时](../viewer_verify_output/performance-W3-I-3oq0yw2s/measurements.json) · [独立参考](../viewer_verify_output/performance-W3-I-3oq0yw2s/reference.json)

候选 `f2e897c` 将中心瓦片先提交上屏，再在同一地形上测量精细需求。一次标准 Worker 冷缓存回放在 333 ms 显示首批细节，630 ms 满收敛，稳定 250 ms，误差 1.25 px。五处参考颜色、视图、拓扑和覆盖均匹配，内存保守上界 369.90 MiB。该轮主线程帧 P95 为 1.6 ms，无超过 50 ms 的长任务；最长后台原子操作 4.5 ms，仍超过 2.5 ms。与先做精细测量的候选各测一次，先积累重复样本，再判断波动与收益。[中心优先回放](../viewer_verify_output/performance-W3-I-tlw680o4/measurements.json) · [画质参考](../viewer_verify_output/performance-W3-I-tlw680o4/reference.json)

中心优先候选在 Direct 热缓存的一次无插桩回放中，首批细节 298 ms，满收敛 1,191 ms，最长后台原子操作 3.5 ms。终点画质达到 1.25 px，五处颜色和覆盖匹配；热缓存 250 ms 首批和 1,000 ms 满收敛门槛均未达到。需要分别排查已缓存纹理绑定和临时反馈附件的回收开销，再决定是否采用同一提交顺序。[Direct 热缓存](../viewer_verify_output/performance-W3-I-5eyrg6f5/measurements.json)

## 北京—巴黎往返地形

将已采集的 15,999 个真实响应封存为 V18。先前触发采集中断的地形地址在有界复查中返回了服务定义的 `404 patch_not_found`，已按原状态及原始响应保存。采集结束后本机服务仍运行，上游连接为零。V18 覆盖本次回放的全部请求，其他中途姿态仍需逐轮核查。[输入清单](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-targeted-v18-partial.inventory.json)

正式包 `fd6f2810…` 的一次 Worker 冷缓存 T 组回放，两次抵达后的地形均达到 1.25 px 并稳定 250 ms。地形使用真实记录，纹理固定，两端相机、拓扑和覆盖匹配。完整飞行中没有缺失输入，退出后受管 CPU、GPU 和请求计数全部为零。该轮可作为后续重复测量的对照。[计时和退出记录](../viewer_verify_output/performance-W2-T-cmscn_22/measurements.json) · [终点参考](../viewer_verify_output/performance-W2-T-cmscn_22/reference.json)

| 正式包 T 组，冷缓存 | 满收敛 | 主线程帧工作 P95 | 最长后台原子操作 | 超过 50 ms 的长任务 |
| --- | ---: | ---: | ---: | ---: |
| 去程抵达巴黎 | 952 ms | 0.4 ms | 2.0 ms | 0 |
| 返程抵达北京 | 668 ms | 0.3 ms | 1.7 ms | 0 |

## 北京地形顶点准备对照

从首次近景的 576 个真实片段恢复出地形顶点，单独测试精确落在三角形第三个顶点时直接拷贝位置和法线的路径。六轮交替运行中，原版本用 114.1–116.5 ms，候选用 104.5–108.0 ms，两者的 20,376,576 B GPU 输入均与冻结网格逐字节匹配。相同候选的 Worker 原生滚轮硬件回放则用 1,110 ms 才达到首次近景目标，全球及再次近景为 208、247 ms。三段的视图、拓扑和覆盖匹配，第一次仍超过 1,000 ms，暂保留为独立实验。[内核测量](../viewer_verify_output/web-perf-baseline.5zOtpV/w1x-third-corner-kernel.json) · [硬件回放](../viewer_verify_output/performance-W1X-T-zqaq_sbd/measurements.json) · [参考核对](../viewer_verify_output/performance-W1X-T-zqaq_sbd/reference.json)

在同一北京终点恢复 576 个片段，单独做四轮 Node 工作线程对照。位置、法线和误差结果共 20,892,672 B，逐字节与同一输入的主线程结果匹配，顶点还与浏览器冻结网格匹配。每批 8 个片段，主线程直接准备共用 202–211 ms；移入工作线程后，主线程复制和派发共用 3.3–4.1 ms，但含往返传输的耗时为 220–246 ms。该实验只递交一次 4 种布局，共 452,064 B，若按片段重复传递则为 65,097,216 B。工作线程有望释放交互线程时间，是否能缩短地形满收敛还需在真实浏览器验证流水处理与 GPU 上传重叠的收益。[逐字节与传输计时](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-worker-mesh-transfer.json) · [复现实验](../tests/benchmarks/web_performance/oracles/worker_mesh.js)

### 滚轮停止后的重复选片

候选 `4e8faf8` 在输入结束时检查最后一次预览是否已经交给选择器。若仍有新预览待处理，立即安排选择；若当前版本已在细化，保留已启动的地形和影像任务。受限或失败的视图可重新发起选择。真实原生滚轮的首次北京近景在相机版本 16、地形修订 4363 上完成全部影像提交。三个终点各五处参考色全部匹配。[I 组逐帧证据](../viewer_verify_output/performance-W1X-I-ww3c230t/measurements.json) · [颜色核对](../viewer_verify_output/performance-W1X-I-ww3c230t/reference.json)

| 同一候选，Worker 冷缓存，各一次 | 首次北京近景 | 返回全球 | 再次北京近景 |
| --- | ---: | ---: | ---: |
| I 组首批细节 | 282 ms | 251 ms | 264 ms |
| I 组满收敛 | 562 ms | 264 ms | 281 ms |
| T 组满收敛 | 1,052 ms | 130 ms | 186 ms |

候选站点已通过七项离线产品回归，包括默认 Globe、Planar、Direct、WebGL1、独立接入和两种图源的北京滚轮。两个本地数据夹具服务均以 0 退出。[产品回执](../viewer_verify_output/web-product-5d8nlg9j/report.json)

I 组首次近景的输入到提交 P95 为 17.9 ms，最长原子操作为 13.1 ms。T 组首次近景仍超 1 s，再次近景仍有输入延迟超限。首次近景的最后一次整批地形提交在停手后约 673 ms 发起，约 1,039 ms 上屏，这个阶段占 366 ms。当前 Worker 返回采样位置后，主线程仍通过分段任务生成带法线顶点并计算纹理误差。进一步按阶段计时，再比较把这些运算移入 Worker 的收益；需要同时计入布局传递和结果缓冲的内存。[T 组逐帧证据](../viewer_verify_output/performance-W1X-T-y6qosm3m/measurements.json)

同一候选的 T 组另跑一次逐调用插桩。首次北京近景阶段有 184 批上传，合计 91.7 ms，其中 184 次同步 GL 错误查询占 84.2 ms，最长单次 12.1 ms。653 次 `bufferData` 合计 2.6 ms，单次最长 0.1 ms。上传等待同时影响 T、I 两组。下一次 T 实验优先检验几何缓冲上传的验证时机，保留失败回退和新切面上屏前的正确性检查。[地形上传调用分解](../viewer_verify_output/performance-W1X-T-yjs_peu2/measurements.json)

把滚轮停止时保留视区任务与纹理上传栅栏验证组合后，包 `c85f6555…` 的一次无插桩 Worker 冷缓存 I 组，首次近景 332 ms 出现细节，763 ms 满收敛，最长后台原子步 1.9 ms，输入到提交 P95 为 15.2 ms。该终点达到了单次收敛、画质与输入要求。返回全球用 255 ms 满收敛。该包的纹理错误查询在栅栏 Promise 回调中执行，未进入后台单步计时；1.9 ms 仅是已计时任务的最大值，这两处终点的完整原子耗时仍待核验。再次近景用 287 ms 满收敛，虽然没有错过下一可绘制帧，输入到提交 P95 达到 22.1 ms，仍超限。该段事件产生到浏览器派发 P95 为 18.6 ms，派发到 SDK 提交 P95 为 4.6 ms。三个终点的五处颜色和覆盖均与参考匹配。[组合候选时序](../viewer_verify_output/performance-W1X-I-fez3k1h_/measurements.json) · [独立参考](../viewer_verify_output/performance-W1X-I-fez3k1h_/reference.json)

同一工作站的空白 WebGL 对照页在三个阶段分别收到 63、59、63 个可信滚轮事件，监听器立即提交一次清屏。事件产生到提交的 P95 分别为 2.7、2.8、2.7 ms，监听器内的 P95 不超过 0.2 ms。这说明该设备的输入路径可以达到一帧，SDK 工作负载下的派发延迟仍须计入端到端门槛。对照与 SDK 分轮串行运行。[原生输入对照页](../viewer_verify_output/performance-W1X-C-fi0_mw0v/measurements.json)

原来的空白页在滚轮监听器中立即清屏。另用同一硬件、同一原生滚轮轨迹，给空白页加上与 SDK 测量页相同的连续帧时钟。无连续帧时钟、监听器内清屏的三段输入 P95 均为 2.6 ms；开启连续帧时钟后，监听器内清屏为 5.4/13.4/14.7 ms；在下一帧清屏为 15.6/9.7/9.4 ms。最后一种对照的 185 个可信事件全部在下一帧提交，各段派发到提交 P95 都为 0.2 ms。两个有帧时钟的对照说明派发延迟会随显示调度变化，原先的 2.7 ms 数值只代表无帧时钟的输入下界。产品仍按端到端 16.7 ms 和下一可绘制帧双门槛判定。这三种对照各一次，不能直接用两个 P95 相减估算 SDK 耗时。[逐阶段统计](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-frame-clock-controls.json) · [下一帧原始事件](../viewer_verify_output/performance-W1X-C-id_vasow/measurements.json)

### 一帧期限在何处被越过

将每个可信滚轮的事件时间戳、捕获监听器入口、该事件对应绘制的开始及提交逐一配对。发布包冷缓存 T 组十轮共 1,850 个事件，其中 397 个超过 16.7 ms。310 个在捕获监听器收到时已经超时，23 个在监听器入口到绘制开始之间越过期限，64 个在绘制期间越过期限。浏览器派发等待可能受之前的 SDK 或 GPU 工作影响，单凭这些时间戳无法确定原因。保留端到端门槛，同时用这个分解选择后续实验。[十轮逐事件汇总](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-release-ten-deadline-origins.json) · [计算方式](../tests/benchmarks/web_performance/oracles/input_deadlines.py)

按事件时间戳在相邻浏览器 rAF 时间戳之间的位置，将每个帧间隔等分为四段。十轮中，第一至第四段分别有 198/471、3/414、0/409、196/556 个事件超时。397 个超时中有 394 个落在第一或第四段，第四段的 196 个事件均在监听器收到之前已越限。当前滚轮发生器和帧时钟同为 60 Hz，后续对照需要覆盖不同输入相位。该关联保留全部失败样本，物理显示器的呈现仍须独立测量。[各相位的事件与提交计数](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-release-ten-deadline-origins.json)

同一组合包各跑一次，首次近景 I 组 63 个事件中，49 个到监听器时已超时、9 个在绘制开始前越限、4 个在绘制中越限、1 个按时。T 组返回全球时，59 个事件中有 57 个到监听器时已经超时，而监听器入口到启动绘制的 P95 仅 0.4 ms。后续复测同时保留浏览器帧时钟对照、输入派发相位、前一帧开销和当帧绘制开销。[分项逐阶段统计](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-event-deadline-origin.json)

在组合包 `c0d88905…` 的冷缓存影像回放中，进一步固定滚轮事件的起始相位。相对浏览器 60 Hz 帧时钟延后 2 ms 开始，185 个事件全部落在帧周期的第一四分位，三个阶段输入到提交 P95 为 21.9/18.4/22.9 ms；改在 10 ms 开始，184 个落在第三四分位，P95 为 13.5/10.0/11.6 ms。三段位移、终点画质与所用发行包相同，两轮均无错过下一可绘制帧。前一轮 184 个事件超过一帧时间，后一轮为 1 个。相位控制仅用于诊断；标准十轮保留原始输入方式和全部运行结果。[相位对照与实际落点](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-controlled-phase-comparison.json)

在同样的两个相位，空白 WebGL 页只接收原生滚轮并在下一帧清屏。2 ms 起始相位的三段 P95 均为 17.6 ms，185 个事件中有 126 个超过 16.7 ms；10 ms 起始相位三段为 9.6/9.7/9.7 ms，无一超时。两个相位均无错过下一帧。2 ms 对照中的事件从发出到空白页监听器入口的 P95 已有 17.5–17.6 ms。因此下一步将浏览器派发和 SDK 收到输入后绘制的开销分别归因，端到端验收仍保留原门槛。每种相位各一次，采用专用 X11 显示和硬件 Chromium。首次调用误带地形参考参数，浏览器退出后参考后处理报错，两次均未计入；移除该参数重跑成功。[空白页相位对照](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-controlled-blank-phases.json) · [2 ms 真实事件](../viewer_verify_output/performance-W1X-C-2h44xq0c/measurements.json) · [10 ms 真实事件](../viewer_verify_output/performance-W1X-C-iv8x1hfc/measurements.json)

在 2 ms 触发相位的空白 WebGL 对照页上，用 Chromium 跟踪将 185 个可信滚轮事件逐一对应到包含监听器的输入派发、包含实际绘制提交的主帧，以及该帧的渲染表面、显示交换和已呈现状态。185 个事件全部匹配。首次近景、返回全球、再次近景的“渲染器输入线程收到事件至主线程开始处理”P95 分别为 15.38、15.50、15.56 ms；“监听器至清屏提交”分别为 0.25、0.27、0.26 ms。事件至提交分别为 17.72、17.78、17.95 ms。Chromium 报告该帧呈现结束分别为 32.54、32.24、32.48 ms（自事件产生计）。这是硬件 GPU 加虚拟 X11 显示的浏览器时间，物理显示器延迟缺测。跟踪用事件 ID、主帧序号、表面及显示 ID 交叉核对。SDK 页面须按同一流程独立测量。[逐输入关联](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-control-presented-frames.json) · [原始 Chromium 跟踪](../viewer_verify_output/performance-W1X-C-zoukgycp/wheel-trace.json.gz)

相同触发相位、同一工作站，`5ea81514…` 的天地图影像回放也逐一关联到 185 个可信输入及其完整呈现帧。下表每列分别从该阶段的全部事件计算 P95，分位数不可相加。SDK 首次近景的输入到提交比空白对照多约 4.2 ms；这两次诊断继续单列于十轮无插桩统计之外。[SDK 逐事件关联](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-sdk-presented-frames.json) · [对应的 SDK 时间线](../viewer_verify_output/performance-W1X-I-z5ima9en/measurements.json)

| 天地图滚轮阶段 | 渲染器输入线程到主线程处理 | 监听器到开始绘制 | 绘制本身 | 事件到提交 | 事件到 Chromium 报告该帧呈现结束 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 首次北京近景 | 15.66 ms | 0.6 ms | 4.3 ms | 21.90 ms | 42.04 ms |
| 返回全球 | 15.53 ms | 0.5 ms | 0.6 ms | 18.61 ms | 31.90 ms |
| 再次北京近景 | 15.49 ms | 0.6 ms | 2.8 ms | 20.77 ms | 37.18 ms |

再用同一候选、同一 2 ms 输入相位，只观察应用及路线本来就会请求的动画帧。185 个输入均匹配到 Chromium 的实际主帧、该主帧的首次合成绘制和包含对应表面的显示交换。首次近景、返回全球、再次近景的输入到提交 P95 为 20.95、18.74、22.01 ms，至 Chromium 完整呈现为 44.40、34.05、40.58 ms。首次近景的 63 个主帧全部在下一个合成序号才首次绘制，后两段 122 个均在原序号。额外帧时钟会影响帧的排期，两个测量条件继续并列保存。[无额外帧时钟的逐事件回放](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-sdk-existing-frames.json) · [按主帧、合成表面及显示编号关联](../tests/benchmarks/web_performance/oracles/wheel_compositor.py)

无额外帧时钟的回放中共记录 16 次 GL 错误校验。一次耗时 12.7 ms，调用栈来自已收到栅栏回执的纹理上传。它出现在渐变绘制结束后 0.8 ms，与 Chromium 同时记录的缓冲交换重叠 12.0 ms，其余 15 次各不超过 0.9 ms。时间重叠给出了可检验的调度假设；后续候选将这类纹理校验最多延后到当前渐变结束，再复测错误处理、后台预算和满收敛耗时。[16 次校验与交换区间](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-validation-swap-overlap.json)

## 北京滚轮地形的十轮发布包基线

在本机发布包 `fd6f2810…` 上，用同一批 V7 冻结地形数据、硬件 WebGL2、Worker 和原生滚轮测量。每轮从冷缓存开始，按首次北京近景、返回全球、再次北京近景运行，先做两轮预热，再统计十轮。表中 P95 为十个对应阶段收敛时间的 P95，通过轮数同时要求画质、输入、主线程、内存和时限达标。[原始记录](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-geometry-frontier-release/runs.jsonl)

| 发布包 T 组阶段 | 收敛 P50 | 收敛 P95 | 收敛时间变异系数 | 全部门槛通过 |
| --- | ---: | ---: | ---: | ---: |
| 首次北京近景 | 1,045 ms | 1,075 ms | 1.52% | 0/10 |
| 返回全球 | 198 ms | 213 ms | 4.10% | 5/10 |
| 再次北京近景 | 243 ms | 266 ms | 11.62% | 6/10 |

相同条件下，前一个对照包 `aff3a794…` 首次近景的收敛 P50、P95 分别为 1,207 ms、1,230 ms。发布包的 P50 缩短约 161 ms。[两包各十轮汇总](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-terrain-paired-v7.json)

首次近景十轮都得到与参考一致的地形，全部超过 1 s 和 2.5 ms 单步预算，其中三轮还超过输入到提交 P95 的一帧门槛。最慢轮次的输入 P95 为 22.0 ms，最长后台单步为 13.9 ms。三个阶段合计没有错过任何一次输入后的下一可绘制帧。首次近景的瓶颈可以稳定复现，返回近景的收敛波动仍高于 10%。

### 分别核对主线程网格准备和 GPU 上传

用同一 V7 输入测试三个隔离候选，各一次无插桩 Worker 冷缓存。三者的首次近景地形与终点参考匹配；输入延迟和单步耗时仍超过门槛。

| 候选及首次近景 | 收敛 | 输入到提交 P95 | 最长后台单步 |
| --- | ---: | ---: | ---: |
| 每批最多上传 16 个资源，`6363a72` | 1,046 ms | 17.3 ms | 8.5 ms |
| Worker 准备带法线顶点及误差，`d5eedeb` | 1,051 ms | 22.8 ms | 10.5 ms |
| 缓冲和纹理在 GPU 栅栏后校验，`2fadbd7` | 1,051 ms | 22.1 ms | 5.7 ms |

每批 16 个资源将首次近景的 GL 错误查询从 184 次降至 66 次，查询总耗时从 84.2 ms 降至 36.0 ms。加入缓冲栅栏后，一次插桩回放中的 53 次上传提交合计 5.5 ms，单次最长 0.2 ms，后续的 53 次 GL 错误查询仍耗时 20.0 ms，最长 6.5 ms。校验仍计入后台任务计时；在错误查询通过前，产品继续显示已验证的地形。[16 项批次](../viewer_verify_output/performance-W1X-T-lzxoqb4h/measurements.json) · [栅栏插桩](../viewer_verify_output/performance-W1X-T-w9_sjoec/measurements.json) · [栅栏无插桩](../viewer_verify_output/performance-W1X-T-nqmamgek/measurements.json)

将网格计算移入 Worker 后，首次近景结束时主线程后台步骤累计从 127,954 降至 25,666。最后一批地形仍花了 371 ms 准备、上传并上屏；对照为 366 ms。该候选的真实 Wasm 与 Direct 输出逐字节一致，七项离线产品回归通过，两项本地夹具服务均以 0 退出。保留这些结果用于拆分流水线成本。[Worker 无插桩](../viewer_verify_output/performance-W1X-T-9ru4gbn7/measurements.json) · [产品回执](../viewer_verify_output/web-product-_pmdlyuf/report.json)

### 重叠已发现的地形输入

候选 `03fb27d` 在前一对地形记录解码时，允许后一对已发现的记录先下载。两对各自预留响应、复制和解码空间；只有前一对返回且当前相机工作仍有效，后一对才能进入数值核心。真实 Wasm 导航回放同时检查了中途换相机、终点拓扑和退出时的资源归还。

一次无插桩北京原生滚轮中，首次近景用 944 ms 满收敛，输入到提交 P95 为 14.9 ms，最长后台单步为 7.3 ms。相对于同源实验基线，停手到发起最后一批地形从 674 ms 缩短到 550 ms，两次都在停手后读了 496 个地形响应，终点均无缺失像素。返回全球、再次近景分别用 139 ms、215 ms；再次近景输入 P95 为 19.1 ms。已启动该包与当前发布包的独立交替十轮，首次近景单轮低于 1 s 尚不足以放行。[一次无插桩回放](../viewer_verify_output/performance-W1X-T-n6c9vgry/measurements.json) · [独立参考](../viewer_verify_output/performance-W1X-T-n6c9vgry/reference.json) · [交替测试配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-wheel-input-overlap/matrix.json)

将有序读取与 GPU 栅栏校验合并为仅桌面浏览器使用的方案后，源码 `a70858c`、发行包 `c0d88905…` 在相同输入上分别测了 T、I，各一次，无插桩。T 组首次近景 912 ms 满收敛，63 个原生输入的 P95 为 16.3 ms，最长后台单步为 0.6 ms，本轮首次近景通过全部门槛。返回全球与再次近景分别为 136 ms、205 ms，返回全球的输入 P95 为 21.4 ms。I 组三个终点分别在 303/266/260 ms 出现细节，550/278/274 ms 满收敛；首次近景输入 P95 为 21.1 ms，最长后台单步为 12.5 ms。三处终点均与独立画质参考匹配。同一包的七项产品入口回归全部通过，测试页面已关闭，两个本地夹具服务均以 0 退出。[产品回执](../viewer_verify_output/web-product-kwfl75d8/report.json)

两个分项在同一包上暴露了不同的失败阶段。[T 组回放](../viewer_verify_output/performance-W1X-T-a2k1nsy7/measurements.json) · [I 组回放](../viewer_verify_output/performance-W1X-I-8rccnj3n/measurements.json) · [影像颜色核对](../viewer_verify_output/performance-W1X-I-8rccnj3n/reference.json)

对 `c0d88905…` 的 I 组单独插桩。首次近景的 72 次纹理上传调用合计 6.1 ms，单次最长 0.2 ms；15 次校验查询合计 37.0 ms，单次最长 12.3 ms，与该阶段记录的最长后台单步一致。60 次零超时 GPU 栅栏探测合计 0.6 ms。后续优先验证查询发生时是否仍有较新的绘制命令在途，并保留真实错误时整批回退的行为。[影像逐调用计时](../viewer_verify_output/performance-W1X-I-9hofzsst/measurements.json)

同一组合包在 V18 冻结输入上的一次跨洲地形回放，北京飞抵巴黎后 836 ms 满收敛，从巴黎返回北京后 618 ms 满收敛。两个落点的视图、地形拓扑和全屏覆盖均与参考一致，最长后台单步分别为 2.4 ms 和 1.1 ms，均未出现超过 50 ms 的长任务。[跨洲地形回放](../viewer_verify_output/performance-W2-T-na3wifiv/measurements.json) · [终点参考](../viewer_verify_output/performance-W2-T-na3wifiv/reference.json)

同次回放还单列了飞行中的实际绘制提交。两段各 4 s，抵达前各记录 240 帧；去程/回程提交间隔 P95 分别为 18.3/18.1 ms，最大间隔为 24.5/18.7 ms。相邻两次提交之间，未出现超过两个 60 Hz 周期的间隔，帧时钟也没有出现中间回调空过。发布包对照的两段同为 240 帧、零次超过两个周期。这一结果描述浏览器内的绘制提交；屏幕实际呈现仍缺少独立测量。[飞行中帧间隔](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-terrain-submit-intervals.json) · [计算方式](../tests/benchmarks/web_performance/oracles/flight_pacing.py)

候选 `d558b2c` 在上传后又有绘制提交时，最多再等一次覆盖该绘制的栅栏，仍通过普通后台任务执行校验。一次无插桩天地图 I 组，首次近景 301 ms 出现细节、532 ms 满收敛，最长单步为 1.7 ms；三个阶段均命中输入后的下一可绘制帧，但输入 P95 分别为 20.3/19.2/21.6 ms。另一次插桩中，首次近景 14 次 GL 错误查询合计 13.1 ms，仍有一次用了 10.7 ms。新增栅栏尚未消除长尾，发布包继续沿用已有功能基线。[无插桩](../viewer_verify_output/performance-W1X-I-n1o73gv2/measurements.json) · [逐调用计时](../viewer_verify_output/performance-W1X-I-cx49uy3r/measurements.json)

### 斜视反向的缓存与执行模式交叉对照

在同一包 `865c4c26…`、V17 影像字节和固定地形上，分别测量 Worker、Direct 的冷、热缓存，各一次。纹理淘汰数是本次测量阶段的增量；影像准备次数从抵达视角开始统计，包括重新取得已缓存的输入。

| W3 影像单次回放 | 首次细节 | 满收敛 | 阶段内纹理淘汰 | 抵达后影像准备 |
| --- | ---: | ---: | ---: | ---: |
| Worker，冷 | 333 ms | 630 ms | 4 | 4 |
| Worker，热 | 334 ms | 1,130 ms | 172 | 103 |
| Direct，冷 | 300 ms | 终点 2.499 px | 187 | 150 |
| Direct，热 | 298 ms | 1,191 ms | 266 | 142 |

两个热缓存样本都经过一次完整反向及视角复位，首次细节超过 250 ms，满收敛超过 1 s。Direct 冷缓存终点相机、地形和图源均正确，误差超过 1.25 px，继续归为画质失败。四次回放均无冻结输入缺失。后续比较反馈附件申请时等待物理回收的成本，并单列输入预算、可回收空间和回收超时。在每种执行模式拿到十轮前，保留各自的观察值。[Worker 冷](../viewer_verify_output/performance-W3-I-tlw680o4/measurements.json) · [Worker 热](../viewer_verify_output/performance-W3-I-p5bxxtom/measurements.json) · [Direct 冷](../viewer_verify_output/performance-W3-I-t3ar3y1h/measurements.json) · [Direct 热](../viewer_verify_output/performance-W3-I-5eyrg6f5/measurements.json)

候选 `f25af64` 将满足反馈附件所需空间的空闲资源分小批排入退役队列，再等待物理回执；每批之间让出主线程。已显示切面和根切面的资源继续由原引用持有。Direct 各一次无插桩回放中，冷缓存首次细节 324 ms、满收敛 612 ms，热缓存首次细节 321 ms、满收敛 856 ms。两次终点误差均为 1.25 px，长后台单步分别为 3.1 和 2.9 ms。冷缓存这次通过画质核对，热缓存仍超过 250 ms 首次细节目标。已有回放的缓存占用量不同，耗时差异还需要配对重复验证。[冷缓存回放](../viewer_verify_output/performance-W3-I-6gqpltrg/measurements.json) · [热缓存回放](../viewer_verify_output/performance-W3-I-wsb4wgzm/measurements.json)

独立 GPU 对照也验证了这一候选的 Direct 冷缓存终点。申请附件时空闲 GPU 字节为 10,267,164，低于需要的 11,627,520，池内有 279 项可回收资源。收到物理回执后，在 2,576 个可见象限中复核到一个需要四张子片的象限；262,144 个图集纹素均匹配，345 个实际改变的像素全部位于采样掩码内。独立计算的最大误差为 1.24930736 px，CPU/GPU 各自峰值加帧缓冲预留的上界为 395,558,029 B，低于 384 MiB。[GPU 像素、内存及回执](../viewer_verify_output/runtime-feedback-8bslhhpy/report.json)

在同一斜视轨迹测实时地形时，两次 V17 回放合计访问了冻结库以外的 19 个不同地形地址。即使最终切面达到精度，这两次计时也已剔除。通过工作站数据代理分别读取这 19 个地址，取得 2 个有效记录及 17 个服务明确返回的 `404 patch_not_found`，共 6,701 B。V19 在 V18 的 15,999 个真实响应上加入这 19 个，保存状态、原始内容和摘要；采集结束时服务运行、上游连接为零。[组合包缺项](../viewer_verify_output/performance-W3-T-v3mo3dbp/run.json) · [发布包缺项](../viewer_verify_output/performance-W3-T-grcg82nq/run.json) · [V19 清单](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-terrain-v19.inventory.json)

V19 的两次回放合计还缺 28 个不同地址。V20 按真实服务响应补录这些地址及相邻项后，发布包与组合包仍各有 22、9 个不同地址未被覆盖；四次结果均已剔除。随后改用架构仓库中已有的北京连续导航目录，覆盖 14.5° 至 158.5° 共 145 个航向。验证其固定身份以及全部 2,643 项的响应状态，156 个有效地形记录的内容摘要也逐一相符。补录共读取 1,809 个目录内响应、176,470 B；另从组合包轨迹实取目录外的一个 1,187 B 有效地形块。采集结束时工作站服务仍运行，上游连接为零。V21 封存共 17,955 个真实响应，后续逐包离线验证沿途资源是否已完整覆盖。[原始航向目录](../testdata/benchmarks/beijing-navigation/README.md) · [校验与采集入口](../tests/benchmarks/web_performance/oracles/acquire_oblique_terrain.py) · [V21 输入清单](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-terrain-v21.inventory.json)

V21 两包的斜视地形回放仍发现四个目录之外的地址。V22 对这四处所在层级及邻近层级补录 86 个原始响应（32 个 200、54 个 404，共 59,009 B），两包随后的回放合计再遇到六个未录制的地址。这些轮次不计入地形性能结果。后续采集改为使用发布包 Wasm 和实际相机轨迹推导需求，保留每个响应的来源和摘要。[V22 清单](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-terrain-v22.inventory.json) · [发布包未捕获项](../viewer_verify_output/performance-W3-T-um3cc0dz/run.json) · [组合包未捕获项](../viewer_verify_output/performance-W3-T-0w0s1lf9/run.json)

V23 用当前发布包的 Wasm 数值核心按实际相机函数逐一访问 W3 的 249 个采样点（含起点和终点），记录了 9,501 次逻辑地形需求和 146 次容量停止。先读冻结数据，只把缺项交给工作站代理。连同 V22 两个浏览器试验的已知缺项，本次新增 23 个有效地形块、7 个明确的缺块响应，共 40,215 B，封存后为 18,071 个响应。代理采集、数值进程均已结束，复核时上游连接为零。这个采样过程用于补齐原始数据，浏览器计时仍需按实时导航和绘制的实际请求重新验证。[输入差异与摘要](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-terrain-wasm-poses/inventory-delta.json) · [相机与数值需求采集](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-terrain-wasm-poses/terra-w3-trace-catalog.cjs)

在 V23 上，两包首次都完成了零缺项的 W3 实时地形离线回放。Worker 冷缓存各一次，发布包在反向抵达后 307 ms 达到参考精度，组合包为 339 ms；两者终点均无缺失像素、无超过 50 ms 的主线程长任务，最长后台单步均为 1.5 ms，受管内存峰值通过。8 s 航线按 248 个步长改变航向，两包均依次实际绘制了含起点在内的 249 个规定航向。两次绘制提交的最大间隔分别为 51.1/50.2 ms；此轨迹按约 32 ms 间隔更改相机，绕过静止相机的帧回调仍可涵盖全部采样姿态。尚需多轮、两种执行模式及冷/热缓存验收。[发布包回放](../viewer_verify_output/performance-W3-T-6yfvxuj0/measurements.json) · [组合包回放](../viewer_verify_output/performance-W3-T-xl_yc48_/measurements.json) · [249 个航向与帧间隔](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-terrain-v23-pacing.json)

## 北京斜视影像的十轮对照

同一 V17 输入、Worker 冷缓存、真实 GPU，两包各两轮预热、十轮有效回放。发布包十轮均出现了当前视图的细节，但十轮终点都受纹理配额限制，停在约 2.499 px。早期反馈候选 `4dddb9a8…` 有六轮达到了 1.25 px，四轮继续受限；十轮后台单步均超过 2.5 ms，综合通过数为零。[两包各十轮汇总](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-imagery-paired-v17.json)

| 斜视反向终点 | 首次细节 P50 / P95 | 达到 1.25 px | 达标子集收敛 P50 / P95 | 各项同时通过 |
| --- | ---: | ---: | ---: | ---: |
| 当前发布包 `fd6f2810…` | 307 / 329 ms | 0/10 | 无有效耗时 | 0/10 |
| 早期反馈候选 `4dddb9a8…` | 361 / 386 ms | 6/10 | 629 / 691 ms，按六轮统计 | 0/10 |

汇总工具现逐项检查终点画质，将配额受限时首次保持稳定的时间排除在目标画质耗时之外。只有 Blue Marble 的有效 L7 上限可以单列，须同时核对实际绘制的层级掩码。十轮分母包含全部有效回放。后续反馈回收候选 `f25af64` 的冷、热缓存各一次结果另行保留，尚未达到相同的重复测量规模。[汇总判定](../tests/benchmarks/web_performance/oracles/matrix_report.py)

## 复用当前图源已上传的纹理

北京斜视反向中，前一影像候选 `ecd77d72…` 的 Direct 热缓存样本在抵达 38 ms 后已提交新地形，但绑定仍全为 L0。155 ms 才开始渐变，321 ms 首次显示已完成渐变的细节。实验提交 `4862ee0` 让首次地形绘制复用同一图源、同一 WebGL 上下文中已上传的纹理。按永久根和地形最大配额预留内存，只将余下配额用于可复用的纹理。新上传细节继续走原有渐变和画质核对。[原候选时间线](../viewer_verify_output/performance-W3-I-wsb4wgzm/measurements.json)

| 影像独立回放，天地图，候选包 `a9c3b52c…` 各一次 | 首次绘制细节 | 满收敛 | 最长后台单步 |
| --- | ---: | ---: | ---: |
| Worker，冷缓存 | 54 ms | 701 ms | 2.9 ms |
| Direct，热缓存 | 55 ms | 952 ms | 3.5 ms |

两次终点均达到 1.25 px，掩码和参考颜色通过。热缓存首次细节已低于 250 ms，而满收敛比前一候选的单次 856 ms 更慢。两组都超过 2.5 ms 后台单步门槛。候选已通过构建和 350 KiB 包体检查，仍在隔离验证。[冷缓存时间线](../viewer_verify_output/performance-W3-I-50yvu9at/measurements.json) · [热缓存时间线](../viewer_verify_output/performance-W3-I-0nlvhlge/measurements.json)

另以硬件 GPU 对两个候选各做一次 Direct 热缓存重绘，在首个已完成渐变的细节画面直接编码每个屏幕像素所采样的层级和图源，核对实际纹理句柄。899,149 个地形像素中，前一候选首批有 70,428 个超过 L0，中心 40 × 40 有 1,587 个；复用候选首批有 871,448 个超过 L0，中心 1,600 个全部更新。两次的覆盖缺口和错误图源像素均为零。这两次 GPU 读回验证画面，耗时另取无插桩回放。[前一候选像素掩码](../viewer_verify_output/first-detail-3swjoipm/report.json) · [复用候选像素掩码](../viewer_verify_output/first-detail-kjt_x6hd/report.json) · [核对方法](../tests/benchmarks/web_performance/oracles/verify_first_detail.py)

同包也通过了离线产品入口七项回归，覆盖 Worker、Direct、WebGL1、平面图以及北京滚轮两种图源。用例记录的首次细节分别为 Blue Marble 126 ms、天地图 125 ms。这是当地固定数据下的产品回归时间。各用例结束时受管 CPU、GPU 和物理请求计数归零，浏览器进程正常退出并清理配置目录。工作站在线部署耗时继续独立记录。[产品回归及清理记录](../viewer_verify_output/web-product-y58pl7gq/report.json)

独立的 Direct 冷缓存终点重绘还核对了 2,576 个实际可见象限。需要细分的象限使用的 262,144 个图集纹素与子片一致，仅有掩码内的 345 个像素改变，最大误差为 1.24930736 px。CPU 与 GPU 分别取峰值、再加帧缓冲预留，合计 396,540,548 B，约 378.2 MiB，在 384 MiB 预算内。[图集、像素与内存明细](../viewer_verify_output/runtime-feedback-ruxyvi_g/report.json)

实验提交 `ccbcb10` 在当前视图的中心候选瓦片已显示同源细节时，直接从这次绘制计算剩余可见细节的需求，省去中间一次中心瓦片提交。只有相机、几何、图源和已绘制瓦片都匹配且反馈成功时才跳过该步骤。这次 Worker 冷缓存从抵达到首次细节为 39 ms、满收敛 484 ms、最长后台单步 2.5 ms，单轮全部门槛通过；Direct 热缓存分别为 40 ms、569 ms 和 2.8 ms，超出后台单步预算。两组实际提交全部 249 个航向，终点画面覆盖和参考颜色一致。已开始与 `a9c3b52c…` 在同一冻结输入上的十轮冷缓存配对。[Worker 冷缓存](../viewer_verify_output/performance-W3-I-z6xmvkqb/measurements.json) · [Direct 热缓存](../viewer_verify_output/performance-W3-I-7ytppzr9/measurements.json)

同一包 `8379219c…` 又完成了跨路线的天地图 Worker 冷缓存回放，各路线一次。北京首次滚轮近景 182 ms 出细节、663 ms 满收敛，输入 P95 为 16.6 ms，但最长后台单步达 11.7 ms；回到全球为 66/381 ms，全部可测门槛通过；再次近景为 71/402 ms，输入 P95 为 21.5 ms，最长单步为 2.8 ms。跨洲抵达巴黎首次细节/满收敛为 236/617 ms，返京为 35/937 ms；两段各绘制 240 帧，两处终点均通过，最大提交间隔分别为 20.1 和 19.3 ms。以同一包另做斜视终点独立 GPU 重绘，2,576 个可见象限最大误差为 1.24930736 px，图集 262,144 个纹素与子片一致，受管内存上界 395,554,699 B。[北京滚轮](../viewer_verify_output/performance-W1X-I-g0ku9awp/measurements.json) · [跨洲飞行](../viewer_verify_output/performance-W2-I-sr4p30jw/measurements.json) · [斜视画质](../viewer_verify_output/runtime-feedback-j7p4lx1x/report.json)

针对前一候选 `a9c3b52c…` 的独立插桩把斜视反向的两次后台超时定位到具体任务。生成绘制方案的单步用 4.0 ms，随后校验和复制提交资源的单步用 2.6 ms。该轮普通上传最长 1.3 ms。两个实验分别减少祖先查找时构造的临时绑定对象，以及重复投影同一相机时计算的参数。最终耗时以无插桩对照为准。[后台任务调用位置](../viewer_verify_output/feedback-cost-zvp8kirh/report.json)

减少临时绑定的实验 `e2ee9c3` 单轮 Worker 冷缓存 40/561 ms 出细节和满收敛，最长后台单步 3.5 ms；Direct 热缓存为 54/575 ms、2.8 ms，均超过 2.5 ms 的单步门槛。另一次独立插桩区分了两种 WebGL 读回。SDK 将可见性写入 GPU 缓冲，119 次分块提取合计 7.2 ms、每次最多 0.2 ms。另有一次 11.3 ms 同步读回属于终点像素核验工具。北京滚轮的另一处 12.5 ms 已定位在 SDK 纹理上传后的 GL 错误校验，发生在正常绘制路径。分别保留这三种观测的归属。[无插桩冷缓存](../viewer_verify_output/performance-W3-I-giu5ndfc/measurements.json) · [热缓存](../viewer_verify_output/performance-W3-I-7qkw315c/measurements.json) · [两种读回](../viewer_verify_output/feedback-cost-m77v51v7/report.json) · [北京滚轮逐调用](../viewer_verify_output/performance-W1X-I-cvtkm53a/measurements.json)

另一实验 `57f3482` 按相机更新预计算视锥平面和焦距，在同一视角的各象限复用。对北京滚轮、跨洲飞行、斜视反向六个冻结终点，从真实网格和三种 UV 比例算出的 48,336 个误差上界全部与原值严格相等。Node 中只计整幅可见网格的这部分投影，六个终点的中位耗时下降到原来的约 57%–72%；斜视为 0.277→0.200 ms。天地图斜视无插桩 Worker 冷缓存首次细节/满收敛为 42/472 ms、最长后台单步 2.3 ms，Direct 热缓存为 40/578 ms、2.5 ms。两次的参考颜色、覆盖、250 ms 稳定期和当轮各项门槛均通过。Direct 热缓存已开始与原候选配对重复十轮。[六终点数值与 CPU 耗时](../viewer_verify_output/web-perf-baseline.5zOtpV/prepared-projection-cpu-results.json) · [Worker 冷缓存](../viewer_verify_output/performance-W3-I-8qwpv3x7/measurements.json) · [Direct 热缓存](../viewer_verify_output/performance-W3-I-g06oz4el/measurements.json)

帧间隔汇总现在同时检查 W3 的整条航向序列。在此前的十轮对照中，发布包和早期反馈候选各十轮都按序提交了全部 249 个航向。最长相邻提交间隔分别是 49.2 和 41.7 ms。这条 8 s 轨迹按约 32 ms 的间隔给出新航向，期间可有动画回调沿用相同相机。报告分别统计提交间隔和遗漏的目标航向。[十轮帧间隔与航向核对](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-imagery-flight-pacing-v17.json)

另一候选 `2f7169a` 协调纹理上传后的错误检查和可见性反馈，等待 GPU 栅栏后再做校验。北京首次滚轮近景一次为 203 ms 出细节、667 ms 满收敛，但最长后台单步仍为 12.7 ms，输入到提交 P95 为 20.9 ms。返回全球各项通过，再次近景时单步 3.0 ms。斜视 Worker 冷缓存一次为 38/500 ms、最长单步 2.9 ms，Direct 热缓存一次为 40/469 ms、3.3 ms。该改动单独使用未解决后台耗时长尾，继续保留工作站功能基线。[北京滚轮](../viewer_verify_output/performance-W1X-I-oxl5wxia/measurements.json) · [斜视冷缓存](../viewer_verify_output/performance-W3-I-y428j7q7/measurements.json) · [斜视热缓存](../viewer_verify_output/performance-W3-I-lcm5pco3/measurements.json)

候选 `2f7169a` 另一次带逐调用计时的北京首次近景回放，`getError()` 单次最长 13.4 ms，`texImage2D()` 最长 0.2 ms。该候选还通过了七项离线产品回归，浏览器全部退出、受管资源归零。独立实验提交 `bc4ab70` 在没有纹理渐变的绘制批次减少四个纹理单元的绑定。它的无插桩滚轮首次近景在 306 ms 出细节、552 ms 满收敛，最长后台单步仍有 12.8 ms；返回全球和再次近景分别在 247、275 ms 满收敛，两段各项通过。两项实验均未达到首次近景的后台预算。[GPU 逐调用](../viewer_verify_output/performance-W1X-I-0zkxsx6p/measurements.json) · [七项产品回归](../viewer_verify_output/web-product-5yh23dtr/report.json) · [减少绑定实测](../viewer_verify_output/performance-W1X-I-lxo_0fy_/measurements.json)

预计算投影的候选 `57f3482` 在 Blue Marble 斜视反向、Worker 冷缓存下完成一次复核。抵达后 38.5 ms 首次绘制细节，290.4 ms 到达数据上限，全部 899,149 个可见像素采样 L7，最长后台单步 1.9 ms。此终点列入图源上限压力组。天地图的 1.25 px 和 Blue Marble 可满足精度的全球视图分别验收。[Blue Marble 时间线及层级掩码](../viewer_verify_output/performance-W3-I-0phnjyqa/measurements.json) · [参考像素](../viewer_verify_output/performance-W3-I-0phnjyqa/reference.json)

减少稳定画面纹理绑定的实验另外用前一发行包的原始绘制函数重绘同一组纹理、几何及相机。渐变前、渐变中、渐变后各核对 968,960 个 RGBA 像素，三帧均完全相同。渐变中强制改为只显示新纹理会改变 98,761 个像素，验证了该帧确实在混合两层。首次校验脚本拼接影响了覆盖采集函数，已修正后重跑；首次失败回合已剔除。[同帧像素和独立参考](../viewer_verify_output/draw-bindings-4w7aj8k7/report.json)

同一候选 `6724b15` 同时包含桌面地形并发读取、呈现已有细节和复用相机投影。发行包 `6501d008…` 通过构建和七项离线产品回归。框架同时验证了中途取消后的地形拓扑、上传失败处理和包内属性名复用的词法作用域。首次地形独立滚轮近景为 934 ms 满收敛，最长单步 0.9 ms，输入 P95 21.6 ms；返回全球和再次近景分别为 136、246 ms，两段各项通过。该包继续分组测试。[产品回归及退出回执](../viewer_verify_output/web-product-hk84u_r5/report.json) · [北京地形独立回放](../viewer_verify_output/performance-W1X-T-b_8jnr7c/measurements.json)

在该合并包上另跑一次斜视天地图影像分项，Worker 冷缓存首次细节 39 ms，满收敛 441 ms，最长后台单步 2.4 ms，当轮通过。在另一份专门计时的北京滚轮回放中，选择每八个输入响应中的一帧，三个阶段各八帧。首次和再次近景的地形绘制分别占用 GPU 最长 4.48、4.78 ms，返回全球最长 0.56 ms。三段背景绘制最长分别为 1.18、0.76、1.81 ms（按首次近景、再次近景、返回全球排列）。定时查询全数得到结果，未观察到时钟失效。[合并包斜视独立回放](../viewer_verify_output/performance-W3-I-d1_koh7m/measurements.json) · [分阶段 CPU 和 GPU 计时](../viewer_verify_output/wheel-draw-cost-7dfvvt5y/report.json)

## 跨洲地形的十轮发布包基线

发布包 `fd6f2810…`、W2 地形分项、冻结 V18、Worker 冷缓存。两轮预热后，十次北京→巴黎→北京均通过地形精度、实际覆盖、内存、主线程和收敛时间门槛。在每段 4 s 的飞行中，去程每轮提交 240–241 帧，回程每轮 240 帧。二十段飞行的相邻提交均在两个 60 Hz 周期内，未观察到中间帧回调没有绘制的情况。这一配置可以作为跨洲地形的性能基线。[十轮独立计时、判定与飞行帧间隔](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-terrain-worker-cold-paired-v18.json)

| 包与落点 | 地形满收敛 P50 / P95 | 变异系数 | 综合通过 | 飞行中最长提交间隔 |
| --- | ---: | ---: | ---: | ---: |
| 发布包，巴黎 | 967 / 982 ms | 1.1% | 10/10 | 25.6 ms |
| 发布包，北京 | 655 / 685 ms | 2.9% | 10/10 | 20.0 ms |
| 保留滚轮终点任务的候选 `f22d58e8…`，巴黎 | 967 / 1,020 ms | 2.3% | 8/10 | 25.5 ms |
| 同一候选，北京 | 650 / 699 ms | 2.9% | 9/10 | 21.0 ms |

候选巴黎落点有一轮超出 1 s、两轮超出 2.5 ms 后台单步预算，北京落点有一轮超出单步预算。保留发布包作为这一场景的对照；Direct、热缓存、影像及产品联合场景分别验收。

跨洲地形热缓存预热时，旧数据集缺一个地形地址，该轮作废。V24 在上述跨洲冷缓存输入上加入该地址及邻区的 60 个真实响应，均为上游明确返回的缺片，共 4,560 B。新清单含 16,059 项，采集结束时服务正常且上游连接为零。热缓存从新数据集重新计数。[旧输入失败记录](../viewer_verify_output/performance-W2-T-2m13cgwb/run.json) · [热缓存 V24 清单](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-warm-v24.inventory.json)

用 V24 重跑此前缺数据的同一包和同一 Worker 热缓存条件，北京到巴黎、返回北京分别在 168、167 ms 达到地形精度，最长后台单步为 1.7、1.6 ms，两处无缺项和参考差异。该次用于复核新数据，十轮稳定性独立统计。[热缓存复测](../viewer_verify_output/performance-W2-T-mnsgqm73/run.json) · [终点及耗时](../viewer_verify_output/performance-W2-T-mnsgqm73/measurements.json)

另一候选在 V24 热缓存预热时又遇到一个未封存的请求，已剔除该轮。按实际飞行姿态补采时有一个上游请求超时，采集已关闭，复核时服务正常且上游连接为零。V25 只纳入已成功取得并校验的响应。相对 V24，新增 4 个真实有效记录和 1,326 个确认缺片响应，共 17,389 项。未完成全部姿态的数值补采，V25 从浏览器实际回放重新检查输入完整性。[V24 缺项](../viewer_verify_output/performance-W2-T-gz_ooshn/run.json) · [V25 冻结清单](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-warm-v25.inventory.json)

## 同一组合包的跨洲地形与影像分项

同一包 `c0d88905…`、V18 冻结输入、Worker 冷缓存，北京→巴黎→北京。地形和天地图影像各跑一次，飞行均为每段 4 s，只在抵达后计收敛时间。地形对照准确拓扑；影像复核实际绘制的中心和四处边缘颜色。两组在两个终点的缺失像素均为零。[地形终点](../viewer_verify_output/performance-W2-T-na3wifiv/reference.json) · [影像终点](../viewer_verify_output/performance-W2-I-7w_4whzt/reference.json)

| 独立测量 | 抵达巴黎 | 回到北京 |
| --- | ---: | ---: |
| 地形达到参考精度 | 836 ms | 618 ms |
| 影像首次出细节 | 259 ms | 252 ms |
| 影像达到参考精度 | 607 ms | 555 ms |
| 影像飞行中提交间隔 P95 / 最大 | 18.2 / 20.4 ms | 18.0 / 18.6 ms |

影像两段各提交 240、241 帧，主线程单帧 P95 分别为 3.5、3.4 ms，最长后台单步为 2.5、2.1 ms。两种分项在此航线上均未观察到超过两个 60 Hz 周期的绘制提交间隔；联合竞争和屏幕呈现时间仍待验证。[影像时间线](../viewer_verify_output/performance-W2-I-7w_4whzt/measurements.json) · [两组飞行中的帧间隔](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-combined-standalone-intervals.json)

## 北京首次近景的 GPU 等待

在冻结几何的天地图影像回放中，候选 `0b9c98e9…` 对 16 批纹理逐批记录了上传、绘制、GPU 栅栏和错误检查。15 次错误检查在 1 ms 内完成。最慢一批有 12 张纹理，调用 `gl.getError()` 占用主线程 16.4 ms。上传时绘制序号为 96，序号 97 的栅栏于 17.7 ms 后完成。等待序号 98 时触及 32 ms 的总等待期限，程序释放了该探针并执行错误检查。此时已提交第 99 次绘制，距上一次渐变绘制仅 2.6 ms，同一切面在检查开始 28.2 ms 后才首次完全显示新纹理。该样本说明旧栅栏完成时后续绘制仍可能在途。按渐变结束时间调整检查时机的效果须另行验证。[16 批逐次时间线](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-gpu-receipt-blend-timeline.json) · [原始调用](../viewer_verify_output/draw-receipt-cost-ax6n646h/report.json)

独立的全屏滚轮候选 `44e40c18…` 通过七项产品回归，包括两种北京滚轮图源、独立接入、Worker、Direct、WebGL 1 和平面视图。回放服务和受测进程均已退出。同包地形首次近景在 952 ms 满收敛，输入 P95 为 12.2 ms，最长后台单步仍为 7.8 ms，超过 2.5 ms 门槛。[七项产品回归](../viewer_verify_output/web-product-2pktr8kf/report.json) · [地形分项](../viewer_verify_output/performance-W1X-T-jsrlidg_/measurements.json)

候选 `f0689e98…` 按正在显示的渐变结束时间，等末次绘制的 GPU 栅栏后再校验上传。一次无插桩天地图冷缓存回放中，北京首次近景在 335 ms 出现细节、599 ms 满收敛，最长后台单步 1.8 ms，输入 P95 仍为 21.1 ms。返回全球在 243 ms 满收敛且当轮通过，再次近景在 294 ms 满收敛但出现 3.2 ms 的后台单步。三处均通过几何和颜色参考，缺失像素为零。此前只等 32 ms 的另一候选在独立单轮首次近景为 549 ms 满收敛、最长后台单步 12.2 ms。本次单轮支持继续对照两种等待策略，十轮稳定性仍待验证。[新策略分项](../viewer_verify_output/performance-W1X-I-37yau2z3/measurements.json) · [画质参考](../viewer_verify_output/performance-W1X-I-37yau2z3/reference.json) · [此前策略](../viewer_verify_output/performance-W1X-I-ruxrftcq/measurements.json)

同一全屏包 `be55be9e…` 的原生输入对照固定注入相位为 2 ms。首次北京近景实际相位分别为 0.6 ms（拦截滚轮默认行为）和 0.9 ms（被动监听）。拦截组 63 个事件全部超过 16.7 ms，其中 56 个在浏览器投递时已超限。被动组有 57/62 个按时提交，5 个超时分别发生在投递前 2 个、投递后至绘制开始 1 个、绘制中 2 个；该组首次近景的输入 P95 为 19.1 ms。两组返回全球的 P95 分别为 18.2、7.7 ms。这里按每个事件关联同一绘制提交，保留浏览器合并的滚轮位移。固定相位数据仅用于诊断。[可信输入分段和相位](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-controlled-deadline-stages.json)

另一轮对 `f0689e98…` 的逐调用诊断中，16 批上传的错误校验均在 0.3 ms 左右或以内完成。有一批等待 132.5 ms，先后收到第 138、139 次绘制的 GPU 栅栏，随后实际校验用时 0.3 ms。同轮仍有两个后台超限：首次近景的一批实际上传耗时 2.6 ms（调度步骤 2.7 ms），再次近景准备第一批中心纹理的生成器有一个步骤耗时 3.7 ms。该调用栈定位到 `firstDetailTiles`，尚未确定超限发生在遍历、末尾排序或运行时暂停。[逐批栅栏、调用和慢步骤](../viewer_verify_output/draw-receipt-cost-t5slxmnh/report.json)

相同包的第二组固定相位对照也已完成。首次近景的实际相位为 8.8 ms（被动）和 8.9 ms（拦截），输入到提交 P95 分别为 14.2、11.1 ms。返回全球分别为 10.1、10.2 ms，再次近景为 11.9、12.4 ms，两种策略三段均在 16.7 ms 内。结合较早相位的结果，浏览器是否拦截滚轮对延迟的影响取决于事件落在显示周期的哪个位置，正式十轮须保留各轮实际相位。[四组固定相位和逐阶段截止时间](../viewer_verify_output/web-perf-baseline.5zOtpV/controlled-wheel-default-two-phases.json)

对 `f0689e98…` 另一次组装绘制方案的逐步测量捕获到 4.3 ms 的步骤。它发生在含 1,212 个片段的再次近景细节方案中，第 525 步处理了一个地块的几何报价，该步新增纹理描述数为零。首次近景另有一个同类步骤耗时 1.6 ms。该回放没有复现上一轮 `firstDetailTiles` 的 3.7 ms 慢步；两个生成器对应不同调用位置。[生成器逐步时间及调度调用栈](../viewer_verify_output/wheel-build-steps-b4h0osqy/report.json)

## WebGL 2 纹理存储对照

候选 `d73f4e9`（包 `4276f9b8…`）在上述末帧栅栏策略上，为 WebGL 2 一次分配 RGBA8 纹理的各级存储，再上传原始影像、生成 mip 并检查上传结果。WebGL 1 使用其原有上传路径。无插桩的天地图影像独立 Worker 冷缓存回放，三个阶段均通过当轮门槛。

| 北京原生滚轮阶段 | 首次细节 / 满收敛 | 输入到提交 P95 | 最长后台单步 |
| --- | ---: | ---: | ---: |
| 首次近景 | 275 / 570 ms | 6.2 ms | 2.5 ms |
| 返回全球 | 56 / 237 ms | 5.0 ms | 0.3 ms |
| 再次近景 | 74 / 288 ms | 8.2 ms | 0.5 ms |

该轮 185 个可信滚轮事件全部按时提交。三个阶段的实际输入相位分别为 14.8、14.2、13.6 ms，距离下一显示周期较近，跨相位和十轮表现仍待复核。另用同一张真实解码的北京瓦片在相同 GPU 上分别走新旧上传路径，从 256×256 至 1×1 的 9 个 mip 层共读取并逐字节核对 349,524 B，差异为零。此核对单独执行。候选包核心大小为 348,943 B。[三阶段计时](../viewer_verify_output/performance-W1X-I-oopx6jdd/measurements.json) · [单瓦片各级像素](../viewer_verify_output/immutable-mip-check-5pu51_jn/report.json)

同一固定纹理存储包 `4276f9b8…` 已通过七项离线产品回归，包括独立接入、平面、Globe Worker、Direct、WebGL 1 和两种北京滚轮图源。两个临时原生服务进程均以 0 退出，数据回放已关闭，仓库响应差异为零。地形与影像的十轮性能复测独立计数。[产品回归与退出回执](../viewer_verify_output/web-product-m2hjviuf/report.json)

在同一包 `be55be9e…` 上另行比较 WebGL 上下文的 `desynchronized` 提示。浏览器分别确认开启和关闭，两轮均使用被动滚轮和 2 ms 注入时机。开启时首次近景输入 P95 为 19.3 ms、最长后台单步为 14.1 ms；关闭时分别为 9.8、3.6 ms。本机此次对照没有给出启用提示的性能依据。[开启](../viewer_verify_output/wheel-gl-context-p0bdc3r8/report.json) · [关闭](../viewer_verify_output/wheel-gl-context-zkeab7zf/report.json)

## 同包跨洲影像及斜视地形的剩余差距

候选包 `4276f9b8…` 使用 V25 冻结输入和 Worker 冷缓存，完成一次天地图影像独立跨洲往返。抵达巴黎后首次细节 / 满收敛为 258 / 600 ms，返回北京为 34 / 565 ms。两处最长后台单步为 2.5 / 1.3 ms，均通过当轮门槛。每段 4 s 飞行各有 240 次绘制提交，相邻提交间隔 P95 为 18.3 / 18.0 ms，最大为 21.6 / 22.1 ms。此包仍需与地形分项共同完成十轮验收。[终点计时](../viewer_verify_output/performance-W2-I-swax6_m7/measurements.json) · [飞行提交间隔](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-immutable-imagery-worker-cold-v25.json)

高倾角反向的地形独立测试有两种收敛路径。V23、Worker 冷缓存，发布包 `fd6f2810…` 和候选包 `c0d88905…` 的前九个有效轮次均在 1 s 内达到参考地形，但满收敛时间的样本变异系数分别为 50.2% 和 24.6%，目标为 ≤10%。快路径在终点直接提交 1,333 个可见片段，约 105–106 ms 满收敛。慢路径先后提交 68、92 个片段，再提交相同的 1,333 个片段，约 290–340 ms 满收敛。两个代表轮次均按序绘制了 249 个目标航向。发布包这九轮中，终点与上一次完整提交视角的航向差超过 0.5 弧度时，五轮都进入慢路径；其余四轮都直接细化。该关联对应导航器选择中间地形精度的条件。复测需同时检查突变视角的覆盖和连续转向回到原视角时的稳定性。[两包原始轮次](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-oblique-terrain-v23/runs.jsonl) · [直接细化](../viewer_verify_output/performance-W3-T-qy5sbgi4/measurements.json) · [两次中间提交](../viewer_verify_output/performance-W3-T-axw2jku9/measurements.json)

北京滚轮有两项单独核对的优化。候选 `76b18a09…` 对全球、中距离和近景三个实际帧分别减少 1、27、6 个地块提交；每帧核对 968,960 个像素，差异为零。另一候选 `fdbaabdf…` 复用相邻地形片段的影像绑定，三组冻结视角、各七种缓存及预算条件下，生成的绘制方案摘要均相同。首次近景的最终方案从 26,896 次绑定计算降到 11,520 次。上述两项的输入延迟和收敛收益须在无插桩浏览器中独立测量。[深度裁剪像素对照](../viewer_verify_output/preview-depth-pixels-0dx_v5fk/report.json) · [影像绑定逐方案对照](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-neighbor-binding-plans.json)

首次无插桩天地图 Worker 冷缓存回放中，深度裁剪包在北京首次近景为 569 ms 满收敛、输入 P95 为 20.4 ms，输入和后台单步超限；返回全球和再次近景均通过。相邻绑定复用包首次近景 611 ms 满收敛、输入 P95 为 16.6 ms，但主线程帧耗时超限；再次近景输入 P95 为 17.2 ms。进一步跳过没有驻留瓦片的祖先层后，同一近景方案从 11,520 次绑定再降到 2,304 次，全部 21 组方案摘要仍相同。这些实验结果支持分别追踪提交帧和后台步骤的成本。[深度裁剪计时](../viewer_verify_output/performance-W1X-I-btwtnzni/measurements.json) · [相邻绑定计时](../viewer_verify_output/performance-W1X-I-6tsrjmus/measurements.json) · [驻留层逐方案对照](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-resident-level-binding-plans.json)

### 斜视地形第十轮与返回原航向的实验

V23 地形 Worker 冷缓存两包均已完成两轮预热加十轮测量。发布包第十轮有 736 次地形驱逐，先后在终点后 65、148、1,237 ms 提交 68、92、1,333 个地块，1,255.5 ms 满收敛；其余九轮没有地形驱逐。候选 `c0d88905…` 十轮均无驱逐，全部达到时限与画质，但直接细化和经历两次中间提交的耗时仍有明显差异。发布包与候选的 P50 为 305.1 / 305.7 ms，P95 为 1,255.5 / 340.0 ms，变异系数为 104.8% / 23.1%。[各轮提交与驱逐](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-terrain-endpoint-cost-v23.json) · [十轮与航向完整性](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-terrain-worker-cold-paired-v23.json)

返回已达到目标精度的同一航向时，实验 `24219be` 尝试直接重建精细地形。离线导航回归通过。首次硬件回放仍在 34、51、272 ms 分别提交 68、92、1,333 个地块，287.4 ms 满收敛。该次命令未传入参考几何目录；另行核对已保存的图像掩码、参考收据摘要、终点相机和拓扑，缺失像素为零，249 个航向完整。此轮作为诊断单列。后续实验 `c848ff7` 覆盖旧地形句柄已释放、永久根仍可绘制的情况，核心大小 349,335 B。[独立补核和终点时间线](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-settled-return-independent-reference.json)

### 影像规划工作量与实际响应

从固定纹理存储包到只搜索驻留层的候选，21 组冻结几何方案的绑定计算总数从 1,109,360 降至 243,279。首次近景最终方案从 26,896 降至 2,304；包括当前及前一纹理坐标在内的绘制内容、资源次序、质量状态的摘要均逐组相同。候选的一次无插桩 Worker 冷缓存回放中，首次近景、返回全球、再次近景分别在 573 / 260 / 281 ms 满收敛，最长后台单步为 2.4 / 0.3 / 0.3 ms。再次近景输入 P95 为 17.8 ms，仍超过 16.7 ms。[逐方案核验](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-bindings-from-immutable.json) · [浏览器计时](../viewer_verify_output/performance-W1X-I-0xsajdop/measurements.json)

同一固定纹理存储包 `4276f9b8…` 的 Blue Marble 跨洲 Worker 冷缓存测试分别在抵达巴黎后 250 ms、返回北京后 237 ms 达到并保持实际图源上限，两处最长后台单步为 1.7 / 1.2 ms。北京滚轮首次和再次近景达到 L7 分别用 293 / 278 ms；返回全球在 284 ms 满足 1.25 px，但返回的输入延迟和再次近景的后台单步各有一项超限。[跨洲独立结果](../viewer_verify_output/performance-W2-I-dz4y55et/measurements.json) · [北京独立结果](../viewer_verify_output/performance-W1X-I-mqkasli3/measurements.json)

同包的 Blue Marble 斜视反向也已完成一次。首次细节 39 ms、到达源上限 272 ms，终点 899,149 个地形像素均采样 L7。最长后台单步 3.5 ms，超出 2.5 ms 门槛。[斜视上限及完整计时](../viewer_verify_output/performance-W3-I-79qekuk2/measurements.json)

对 `c0d88905…` 的十轮地形原生输入，进一步按轮比较 16.7 ms 截止时间。首次近景有五轮的提交 P95 超限，其中三轮到页面记录监听器取样时 P95 已超限。返回全球与再次近景各有两轮提交超限，四轮在记录监听器取样时均已超限。记录点位于事件捕获回调内读取画布边界后；从这一时间点开始压缩 SDK 绘制成本，只能覆盖部分超限轮次。[每轮可信输入的取样及提交 P95](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-input-time-remaining-at-recorder.json)

候选 `830db05` 对连续地块仅上传发生变化的采样矩形和渐变权重。与固定纹理存储包在同一真实 GPU 上逐帧重画，渐变前的四维矩形数组上传由 758 次降至 577 次，渐变中和渐变后均由 1,152 次降至 862 次。每个画面核对 968,960 个像素，三次与原渲染器的差异均为零。过渡中的画面与其强制不透明对照相差 98,761 个像素，确实测到了可见渐变。该实验的实机计时另行记录。[三帧逐像素及 GL 调用对照](../viewer_verify_output/quad-uniform-pixels-t3w4mtco/report.json)

## 斜视返回及跨洲影像的十轮对照

斜视地形诊断显示，终点相机与已达到目标精度的相机所有字段相同，地形驱逐计数均为零，但导航器的旧细节句柄已经释放，初版候选仍从 0.02 精度开始重建。修正 `c848ff7` 允许在永久根覆盖下直接重建目标精度。其离线导航、句柄释放和驱逐回退测试均通过。首轮带参考几何的实际反向在终点后 89 ms 直接提交 1,333 个地块，104.2 ms 满收敛。249 个航向均按序提交，终点拓扑一致、缺失像素为零；该轮最长后台单步 2.7 ms，仍超出 2.5 ms 门槛。已启动与父版本的交替十轮。[实际决策条件](../viewer_verify_output/oblique-nav-inspect-qowhih8z/report.json) · [直接重建回放](../viewer_verify_output/performance-W3-T-d8jg3m_u/measurements.json) · [十轮配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-oblique-settled-orbit-cold/matrix.json)

天地图跨洲影像 Worker 冷缓存，两包均完成预热后的十轮，北京和巴黎均十轮达到目标画质，每段飞行的最大提交间隔均在两个显示周期以内。下表按到达终点计算满收敛时间。发布包返回北京虽每轮都通过单轮门槛，十轮耗时波动仍超出 10%。[分项时间、帧间隔及内存](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-imagery-tianditu-worker-cold-paired.json)

| 包及终点 | 满收敛 P95 | 满收敛变异系数 | 综合通过 |
| --- | ---: | ---: | ---: |
| 发布包 `fd6f2810…`，巴黎 | 640 ms | 1.2% | 6/10 |
| 发布包，北京 | 951 ms | 23.1% | 10/10 |
| 候选 `c0d88905…`，巴黎 | 608 ms | 1.5% | 5/10 |
| 候选，北京 | 788 ms | 9.9% | 7/10 |

两包共十二个未通过的终点样本均超出后台单步预算。固定纹理存储包在 V25 上的地形、影像十轮对照已单独建档。[同包 V25 配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-flight-immutable-worker-cold-v25/matrix.json)

### 实际滚轮投递与影像选片

减少矩形上传包的首轮无插桩天地图滚轮，首次近景 586 ms 满收敛，但输入 P95 为 22.0 ms。63 个事件中有 59 个在页面捕获监听器取样时已经超时；返回全球和再次近景的输入 P95 为 9.1 / 13.6 ms，均通过当轮门槛。另用固定纹理存储包在相同的 2 ms 注入相位对照两种提交时机。在窗口捕获监听器入口立即取时，三个阶段从事件产生至窗口入口的 P95 均为 17.5–17.6 ms。把真实地形绘制提前到滚轮回调内，185 个事件均在记录到的同一显示周期完成提交，首次近景输入 P95 仍为 24.0 ms；常规下一帧提交为 22.7 ms。此结果对应默认拦截绑定与这一次早相位，其他宿主及相位独立测量。[减少上传的计时](../viewer_verify_output/performance-W1X-I-g9mphev1/measurements.json) · [窗口入口与同周期提交](../viewer_verify_output/wheel-early-submit-0ldwgjdy/report.json)

首批选片实验 `001c8ef` 复用了同一纹理的瓦片编号，并将片段中心投影延迟至确有冷瓦片要排列时。北京三处和斜视终点的 16 组冻结条件选片次序相同；全热条件的投影次数均降至零，混合缓存首次北京近景从 576 降至 192 次，斜视从 1,333 降至 432 次。一次真实北京滚轮的三段满收敛为 563 / 216 / 272 ms，返回全球输入 P95 为 17.3 ms。斜视独立回放在 39 ms 出现细节、635 ms 满收敛，最长后台单步 2.9 ms。[北京选片等价性](../viewer_verify_output/web-perf-baseline.5zOtpV/focus-tiles-wheel-geometry.json) · [斜视选片等价性](../viewer_verify_output/web-perf-baseline.5zOtpV/focus-tiles-oblique-geometry.json) · [北京计时](../viewer_verify_output/performance-W1X-I-_tl1nh8l/measurements.json) · [斜视计时](../viewer_verify_output/performance-W3-I-5st4q3ee/measurements.json)

斜视影像分项在起点和返回终点各做了一次完整的 GPU 可见误差测量，分别耗时 205 / 230 ms。终点覆盖 1,333 个有序片段，GPU 着色器程序链接状态检查 0.8 ms；首末地块提交横跨 196 ms，119 个分块读回累计占用调用线程 9.2 ms。与起点逐片段核对，绘制顺序、槽位编号及四个象限的误差均相同。影像夹具在两次相同姿态选择了相同的冻结几何，真实地形重新选片时顺序可以变化。候选 `34744e5` 逐项检查投影、视口、图源、GL 上下文及有序几何资源，只对完全匹配的测量结果执行复用，缓存计入受管字节并可被驱逐。离线缓存所有权及失效回归通过，候选核心为 350,031 B。[实际 GPU 测量](../viewer_verify_output/oblique-feedback-timing-thsud4qd/report.json) · [独立采集中的槽位与顺序变化](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-return-captured-mesh-order.json)

### 新候选在斜视反向和全屏滚轮上的复核

天地图斜视影像 Worker 冷缓存，两轮预热后每包十轮。两包每轮都完成 249 个航向并在 1 s 内达到参考画质。压缩中心细节提交后，满收敛中位数由 765 ms 降至 466 ms，但运行间变异系数由 7.9% 升至 19.7%。首批细节的变异系数两包均超过 10%。两包的受管内存上界均小于 379 MiB。[逐轮判定与统计](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-resident-focus-worker-cold-paired-v17.json)

| 候选包 | 首批细节 P95 | 满收敛 P95 | 十轮中后台单步的最大值 | 综合通过 |
| --- | ---: | ---: | ---: | ---: |
| `a9c3b52c…` | 57 ms | 846 ms | 3.8 ms | 2/10 |
| `8379219c…` | 58 ms | 728 ms | 4.4 ms | 3/10 |

Direct 热缓存的独立十轮对照也已完成。`8379219c…` 九轮达到目标画质，一轮停在 1.265625 px；达到画质的九轮满收敛 P95 为 838 ms。投影优化包 `fe9157fd…` 十轮都达到目标画质，满收敛 P95 为 825 ms、变异系数 13.6%。两包均有五轮通过所有单轮门槛，投影优化包的五个失败样本均超出后台单步预算。[Direct 热缓存十轮](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-projection-direct-warm-paired-v17.json) · [未达到画质的样本](../viewer_verify_output/performance-W3-I-gyy5i4yo/measurements.json)

斜视地形直接返回候选 `5abf3406…` 的第二次无插桩回放也直接提交了 1,333 块目标地形，绕过中间粗地形。首次提交在终点后 256 ms，满收敛 272 ms，最长后台单步 2.3 ms，当轮各项通过。首轮同一路线为 89 / 104 ms，两轮尚不足以证明波动已经解决。[第二轮](../viewer_verify_output/performance-W3-T-outsn71j/measurements.json) · [参考拓扑和覆盖](../viewer_verify_output/performance-W3-T-outsn71j/reference.json)

斜视影像硬件分段计时中，返回后第一批与第二批反馈绘制之间有 168 ms 空档，期间页面仍提交了五帧。各反馈绘制及读回命令所在分段的 GPU 计时合计约 9.3 ms。候选 `c1ffbca9…` 的一次无插桩 Worker 冷缓存回放 49 ms 出细节、453 ms 满收敛；参考颜色完全一致、缺失像素为零，受管内存上界 395,463,586 B，销毁后 CPU/GPU 和请求计数归零。该轮未记录测量缓存命中，最长后台单步 2.7 ms。另在合并候选中跟踪同一实现的缓存生命周期，并对可见反馈绘制的调度做独立对照。[GPU 分段](../viewer_verify_output/oblique-feedback-sections-o4bl8838/report.json) · [无插桩计时](../viewer_verify_output/performance-W3-I-5mof35ac/measurements.json) · [终点参考](../viewer_verify_output/performance-W3-I-5mof35ac/reference.json)

全屏 Globe 允许浏览器普通滚轮默认行为、页面固定且监听器使用被动模式时，同一早相位的两次真实滚轮回放都没有错过下一可绘制帧。按常规帧调度，三段输入到提交 P95 为 20.8 / 7.2 / 10.8 ms；实验性地在滚轮回调内提前提交，为 10.7 / 7.4 / 10.8 ms。首次近景两次均超过主线程帧预算；两次实际交付的事件数也有差异。该对照保留了原生总位移、逐事件时间和固定页面位置检查，两轮不足以决定产品输入调度。[早相位、窗口入口及真实提交](../viewer_verify_output/wheel-passive-early-submit-6qwkojxm/report.json)

### 合并包六项首次复测

同一包 `fec21146…`（提交 `84700b4`）在受控天地图数据、Worker、冷缓存下分别测试。W1X 使用工作站原生滚轮，W2 为北京至巴黎往返，W3 为北京斜视反向。每个分项独立运行一次。三条路线的画质、参考拓扑与覆盖均通过，六次退出后的 CPU/GPU 字节和在途请求均归零。构建核心为 350,427 B。七项独立的产品回归包括 WebGL1、两种执行方式及两种图源滚轮，均通过并已关闭浏览器。[逐终点原始数据和受管内存上界](../viewer_verify_output/web-perf-baseline.5zOtpV/resident-orbit-imagery-worker-cold-six-cells.json) · [产品回归](../viewer_verify_output/web-product-1bvugizh/report.json)

| 路线及终点顺序 | 地形满收敛（ms） | 影像首批细节 / 满收敛（ms） | 单轮未通过项 |
| --- | --- | --- | --- |
| 北京快速缩放，首次近景、全球、再次近景 | 902、180、219 | 291/586、46/228、78/297 | 地形再次近景输入 P95 21.3 ms；影像首次近景输入 P95 22.0 ms、后台单步 2.6 ms。两组六段均零次错过下一可绘制帧 |
| 跨洲飞行，巴黎、北京 | 836、618 | 242/569、37/666 | 巴黎影像后台单步 2.8 ms。地形、影像四段飞行均无间隔超过两个 60 Hz 周期 |
| 北京斜视，返回原航向 | 270 | 39/413 | 影像后台单步 3.2 ms。两组均提交全部 249 个航向 |

斜视影像的受管内存上界是这六项中的最高值，约 377.1 MiB，预算为 384 MiB。该轮没有记录到 GPU 误差测量缓存命中。下一轮需验证缓存实际生命周期，归因巴黎与斜视影像的后台单步，并在同一候选上重测滚轮输入。冷、热缓存及 Direct、Worker 分组按原规定独立验收。

逐事件检查两个输入超限的终点，影像首次近景有 56/63 个事件晚于 16.7 ms 提交，地形再次近景为 61/63。这 117 个事件在页面捕获监听器读取画布位置后取时，均已超过 16.7 ms。两个终点从此处到绘制提交的 P95 分别为 5.4、2.2 ms。固定全屏 Globe 和嵌入页分别以其产品滚轮策略复查，保留从可信事件产生时开始计时的同一门槛。[影像事件](../viewer_verify_output/performance-W1X-I-przxoxy_/measurements.json) · [地形事件](../viewer_verify_output/performance-W1X-T-xgz17xh7/measurements.json)

进一步跟踪同包斜视影像缓存，在起点成功写入 176,208 B。约 299 ms 后，首批纹理加载使输入池占用达到 15,784,723 / 16,777,216 B；回收器删除该条目。回到原航向时输入池已降至约 3.0 MB，此时仍需重测。候选 `a7eaad6` 优先回收其他空闲输入，预算或条目数要求时仍可回收最近测量。已验证独占、替换失败、条目及字节压力、换源和销毁，包 `b11f9894…` 进入硬件复核。另用独立参考核对前一测量候选的 2,576 个可见象限和图集 262,144 个纹素，实测最大误差为 1.249307 px。[写入、驱逐和再次读取](../viewer_verify_output/oblique-cache-lifetime-xtyxt_np/report.json) · [独立逐像素参考](../viewer_verify_output/runtime-feedback-dgu6iokz/report.json)

在保留原驱逐策略的 `c1ffbca9…` 上，Direct 热缓存回放的命中计数从重置结束时的 1 增至正式终点的 2。该轮 39 ms 出细节、534 ms 满收敛，后台单步 2.9 ms。合并包的跨洲影像另加任务来源跟踪，巴黎和北京最长后台单步为 2.5 / 1.6 ms，该诊断轮未复现巴黎先前的 2.8 ms。[Direct 热缓存时间线](../viewer_verify_output/performance-W3-I-cxz3hzmb/measurements.json) · [跨洲任务跟踪](../viewer_verify_output/flight-imagery-cost-fjf95cna/report.json)

驱逐修正包 `b11f9894…` 在第一次 Worker 冷缓存回放中，返回终点的测量缓存命中计数已由 0 增至 1。首批细节 40.5 ms，满收敛 402.6 ms，中心及边缘参考颜色差为零，受管内存上界 395,636,833 B，销毁后 CPU/GPU 和请求计数均为零。最长后台单步 7.1 ms，未达 2.5 ms；这次回放已证实缓存能跨越首批纹理压力，单轮计时仍不足以归因耗时改善。[无插桩冷缓存回放](../viewer_verify_output/performance-W3-I-be87clsu/measurements.json) · [像素及拓扑](../viewer_verify_output/performance-W3-I-be87clsu/reference.json)

候选 `5547709` 在一次地形绘制方案内复用相同纹理的采样矩形。北京三个滚轮终点和斜视终点各跑七种选片、配额和缺片条件，28 组绘制内容及顺序摘要均与父版本相同。北京首次近景最终方案的独立绑定对象从 4,608 减到 2,046，斜视从 10,664 减到 6,435。两组的浏览器后台耗时另测。[北京 21 组对照](../viewer_verify_output/web-perf-baseline.5zOtpV/pooled-bindings-wheel.json) · [斜视 7 组对照](../viewer_verify_output/web-perf-baseline.5zOtpV/pooled-bindings-oblique.json)

单独的顶点属性绑定实验 `506f5ad` 减少了重复的 GL 调用，但首次近景不透明画面与参考有 2 / 968,960 个像素不同。渐变中和渐变后两帧差异为零。保留首次失败样本；须通过同一帧缓冲内的新旧重复绘制检查，再考虑采用。[逐帧像素和绑定调用](../viewer_verify_output/terrain-attribute-pixels-4nothoy6/report.json)

### 全屏北京滚轮与 Direct 热缓存

在同一个 `e113c86f…` 包、天地图、Worker 冷缓存和固定页面上，按地形及影像分别回放了一次允许默认滚轮和一次拦截滚轮。四次回放均未错过下一可绘制帧。表中为可信事件产生至新相机实际绘制提交的 P95，单位 ms。首轮样本不能确定两种策略的性能排序。[四次原始回放](../viewer_verify_output/wheel-host-combined-7ff2ikfi/report.json) · [交替十轮配置与账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-wheel-host-policy-responsive/matrix.json)

| 测量路径 | 首次近景 | 返回全球 | 再次近景 |
| --- | ---: | ---: | ---: |
| 地形，全屏允许默认滚轮 | 15.7 | 9.0 | 15.4 |
| 影像，全屏允许默认滚轮 | 9.8 | 4.8 | 15.3 |
| 地形，拦截默认滚轮 | 13.3 | 9.2 | 22.0 |
| 影像，拦截默认滚轮 | 9.7 | 6.4 | 10.9 |

全屏允许默认滚轮时，首次近景地形和影像分别在 948 和 604 ms 满收敛；影像主线程 P99 为 12.4 ms，超过 12 ms 门槛，地形和影像共六个终点中五个综合通过。另用 `50787f31…` 的默认交互绑定做 Direct 热缓存单次回放，三个地形终点分别在 184、151、198 ms 满收敛，三个终点的输入 P95 和后台单步均超限，最长单步分别为 4.9、4.9、5.1 ms。影像三个终点在 289、238、262 ms 满收敛，仅再次近景输入超限。[Direct 热缓存两项结果](../viewer_verify_output/screen-routes-vf560vus/report.json)

同包 Direct 热缓存的跨洲地形首次回放遇到八个未冻结的地形响应，已保留失败记录。单独补录获得两个 200 和六个有明确缺片代码的 404，服务检查确认采集后的上游连接为零。新库 V26 共 17,397 个响应，摘要 `a74239f8…`，与使用 V25 的既有冷缓存十轮独立统计。[失败记录](../viewer_verify_output/performance-W2-T-es84bpwa/run.json) · [补录回执](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-direct-warm-v26-acquisition.json)

### 斜视终点的纹理与地形开销

对缓存驱逐修正包 `b11f9894…` 的斜视终点重新独立核验。2,576 个可见象限、图集上的 262,144 个纹素均通过检查，测得最大误差 1.249307 px。另一轮慢步跟踪中，返回终点的纹理绘制句柄解析和地形绘制方案构建各有一次超限，分别为 2.8 和 2.9 ms。此轮未复现之前的 7.1 ms 慢步。共享纹理矩形候选 `50787f31…` 的天地图跨洲冷缓存独立回放中，巴黎、北京分别在 587、570 ms 满收敛，最长单步分别为 2.3、3.0 ms。[独立画质验证](../viewer_verify_output/runtime-feedback-efhu3cfo/report.json) · [慢步来源](../viewer_verify_output/feedback-cost-_kj318jv/report.json) · [跨洲原始回放](../viewer_verify_output/performance-W2-I-y20rc2vm/measurements.json)

跟踪 `fec21146…` 的一次斜视地形返回，终点后约 4 ms 开始细化，212 ms 开始发布，272 ms 完成发布。期间有 70 次没有新地形输入的数值推进、31 次读取依赖游标，以及一次地形快照获取。候选 `82aa5cf` 允许在取得可读快照前连续运行至多八个原预算步，每步均向调度器让出执行，在容量压力或快照可读时返回。实际 Wasm 在正常及加载中途换视图的两个离线回归中，分别从 557 / 550 次交换减至 550 / 543 次。底层推进次数仍为 549 / 546，输入均为同一批 494 个记录，最终参考拓扑、取消和资源清理回归通过。该计数尚不能证明硬件斜视耗时的十轮波动已降低。[斜视时间线](../viewer_verify_output/orbit-stage-time-bfm0vnlk/report.json) · [Wasm 逐组计数](../viewer_verify_output/numeric-snapshot-rounds-naa4_6sb/report.json)

### 跨洲热缓存的十轮结果

V25 北京—巴黎往返，两个包各经过两轮预热及十轮 Worker 热缓存地形测量。两包两地均有十轮达到 1.25 px，飞行中最大提交间隔分别为 23.9 和 23.6 ms。北京返回已可单独复现；整条线路的验收还取决于巴黎。[十轮汇总及逐项判定](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-terrain-worker-warm-paired-v25.json)

| 包及落点 | 满收敛 P95 | 满收敛变异系数 | 单轮综合通过 |
| --- | ---: | ---: | ---: |
| 发布包 `fd6f2810…`，巴黎 | 185 ms | 4.07% | 9/10 |
| 发布包，北京 | 216 ms | 9.00% | 10/10 |
| 候选 `c0d88905…`，巴黎 | 217 ms | 10.36% | 10/10 |
| 候选，北京 | 216 ms | 9.22% | 10/10 |

发布包巴黎有一次 2.6 ms 后台单步。候选巴黎的第 0 轮在抵达后 48、82、201 ms 依次提交 10、27、592 个地块，第 1 轮的相同提交在 33、50、152 ms；两轮最后均通过参考检查。实验 `a590115` 只记住两个已收敛的相机及精度。回访时使用当前预算重建，发现缺失输入或容量不足就恢复分级收敛。离线实际 Wasm 导航及中断、缺片回退、第三个地点淘汰测试已通过。[逐轮原始账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-flight-terrain-warm-v25/runs.jsonl)

斜视地形的第二次终点跟踪也记录到 70 次无新输入的推进、31 次游标读取和一次快照获取，约在终点后 219 ms 开始、274 ms 完成发布。另在斜视影像上对照共享绑定候选和父包：单次首批细节 / 满收敛各为 39 / 385 和 39 / 396 ms，后台最大单步为 6.0 和 2.8 ms，均超出门槛。[地形时间线](../viewer_verify_output/orbit-stage-time-ht9816dt/report.json) · [影像候选](../viewer_verify_output/performance-W3-I-jogc56xc/measurements.json) · [父包](../viewer_verify_output/performance-W3-I-znry3iq_/measurements.json)

顶点数组候选在真实 GPU 上按候选、参考、参考、候选的顺序重画。首次不透明画面两对交叉比较分别相差 0 和 3 个像素，同一候选重复重画相差 1 个像素，同一参考重复重画相差 2 个像素。可见渐变和渐变后的各次比较均为零差异，渐变对照涉及 98,761 个像素。首帧的顶点指针设置由 1,427 次降至 1 次，两者都提交 379 次地形绘制。保留不透明帧差异，继续独立检查天空和地形的贡献。[同帧重复绘制及 GL 调用记录](../viewer_verify_output/terrain-vao-pairs-6a82uusd/report.json)

### Direct 地形慢步与浏览器预算

北京滚轮 Direct 冷缓存已完成两包各两轮预热和十轮测量。发布包 `fd6f2810…` 首次近景十轮达到参考画质，满收敛 P95 为 1,110 ms，十轮均超过 1 s；三个滚轮阶段各十轮均有后台单步超过 2.5 ms。首次近景、返回全球和再次近景的最慢单步分别为 9.7、7.6、6.2 ms。较早的 `aff3a794…` 首次近景 P95 为 1,267 ms。[Direct 冷缓存十轮](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-terrain-direct-cold-paired-v7.json)

对 `50787f31…` 的 Direct 热缓存回放跟踪了真实 Wasm 调用。首次近景的 149 次数值推进中有 7 次超过 2.5 ms，最长 4.7 ms；再次近景 123 次中有 6 次超限，最长 4.0 ms。两段读取依赖游标都未超过 1.1 ms。再次近景有 49 个超时输入，只有 2 个与已记录的后台慢步时间重叠。其中 11 个输入在页面记录监听器取时已超时，23 个在开始绘制前已超时。改善后台单步和输入延迟需要分别验证。[分项调用](../viewer_verify_output/direct-terrain-cost-_oi7dzaz/report.json) · [逐事件及绘制时间](../viewer_verify_output/direct-terrain-cost-_oi7dzaz/event-overlaps.json)

候选 `4b3ee4a` 给浏览器 Direct 数值规划分配调度单步的一半，当前为 1.25 ms，已有更紧预算的调用继续使用原值。该预算在原生拓扑单元之间生效。真实 Wasm 用同一组冻结相机跑两遍全球、近景及返回，两种设置都使用相同的 767 个输入，八个终点的地形成员均与独立参考摘要一致。无限时设置共 928 次推进，45 次超过 2.5 ms；限时设置共 1,175 次推进，1 次超限，发生在启动阶段，为 5.85 ms。这项数值对照不含浏览器绘制或滚轮投递。[相机、输入及拓扑对照](../viewer_verify_output/native-endpoint-slices-s37m0hsw/summary.json) · [限时推进的最慢样本](../viewer_verify_output/native-endpoint-slices-s37m0hsw/bounded.json)

同包 `5b80391f…` 的两次硬件 Direct 热缓存滚轮都达到画质，且六个阶段的最长后台单步均在 2.5 ms 以内。默认拦截绑定的三段最长单步为 1.8、1.6、1.4 ms；全屏允许默认滚轮为 2.0、1.7、2.4 ms。全屏三段输入 P95 为 9.4、9.4、17.7 ms。最后一段四个晚于 16.7 ms 的事件，在页面记录监听器取时均已超时。这两轮不能代替冷缓存或十轮验收。[默认绑定](../viewer_verify_output/performance-W1X-T-6g04ni45/measurements.json) · [全屏绑定](../viewer_verify_output/performance-W1X-T-tgzgoxr0/measurements.json)

对跨洲返航候选 `a590115` 单测真实数值核心。使用冻结的初始及两个落点相机，热缓存重置到已完成的北京相机。父版本返回巴黎依次发布 200、292、1,166 个片段，返回北京发布 220、298、1,136 个；候选各只发布最终的 1,166 和 1,136 个。两者使用相同的 1,380 个输入，两地完整地形成员与外部参考相同。硬件 V25 初测也在两个落点直接提交精细地形，但中途有两个未冻结响应，整次回放未计入达标数据。[冻结相机数值对照](../viewer_verify_output/native-flight-endpoints-s41ka3v8/summary.json) · [V25 失败回执](../viewer_verify_output/performance-W2-T-ood8f0oh/run.json)

### 返航时的地形依赖扫描

候选 `56d1636` 只对已经按目标精度收敛、此后未发生驱逐的相机位置合并依赖查询。每次交换最多推进八个原有预算步，每步仍可让出执行。发现待处理输入、高程或容量压力时交回导航层。实际 Wasm 的取消、资源清理、Worker 与 Direct 几何一致性测试通过，包 `bf02dee3…` 的核心大小为 351,298 B。

在同一条 249 航向斜视轨迹上，对每个中间航向分别限制数值推进次数。两包逐航向执行的推进次数、使用的输入、发布的地形和终点依赖缺失记录均可核对。四种设置下，完整地形均为 2,097 个片段，其中 1,333 个可见片段均与外部参考一致。下表只计返回终点的工作。[逐组数据及重放程序](../viewer_verify_output/native-orbit-frontier-5v_7b2_b/fixed-summary.json)

| 每航向最多推进步数 | 终点数值推进，两包相同 | 依赖读取行数，父包 → 候选 | 导航与内核交换次数，父包 → 候选 |
| --- | ---: | ---: | ---: |
| 4 | 10 | 1,050 → 1,050 | 5 → 5 |
| 10 | 51 | 20,099 → 2,100 | 55 → 13 |
| 12 | 13 | 3,150 → 2,100 | 11 → 8 |
| 16，途中驱逐 1,368 次 | 169 | 27,447 → 27,447 | 199 → 199 |

跨洲数值回放中，两包冷启动和首次抵达两地的推进及交换次数一致。热缓存回访巴黎的交换从 56 降到 18 次，返回北京从 55 降到 16 次，均保持地形成员、精度、发布序列及输入集合。上一版返航候选 `a590115` 在完整 V26 离线硬件回放中，巴黎和北京各一次提交目标地形，分别为 592、588 个可见地块，满收敛分别为 203、184 ms。北京有一次 3.0 ms 后台单步。合并依赖扫描后的硬件表现另行测量。[跨洲数值对照](../viewer_verify_output/native-flight-endpoints-s41ka3v8/frontier-checkpoint-summary.json) · [V26 硬件回放](../viewer_verify_output/performance-W2-T-p9pp7a8i/measurements.json)

合并依赖扫描包 `bf02dee3…` 的首轮真实 Worker 冷缓存斜视返回在 172 ms 提交 1,333 个目标地块，188 ms 满收敛。缺失像素为零，后台单步最长 1.4 ms，退出后的 CPU/GPU 受管字节和在途请求均为零。8 秒动作依次绘制了全部 249 个目标航向，实际提交间隔 P95 为 34.5 ms、最长 50.6 ms。轨迹按离散航向更新。逐次相机调用到绘制以及十轮收敛波动仍须复核。[返航时间线](../viewer_verify_output/performance-W3-T-pg_5x761/measurements.json) · [终点独立参考](../viewer_verify_output/performance-W3-T-pg_5x761/reference.json)

### 北京冷缓存与内核排序

Direct 限时包 `5b80391f…` 在一轮北京冷缓存硬件回放中，首次近景、返回全球、再次近景分别在 1,021、121、194 ms 满收敛。三段输入 P95 为 7.6、6.6、13.2 ms，均赶上下一可绘制帧；最长后台单步为 2.0、2.0、1.9 ms。仅首次近景超出收敛门槛 21 ms。七项独立产品入口回归通过。[冷缓存端到端计时](../viewer_verify_output/performance-W1X-T-9nc9j_48/measurements.json) · [产品回归](../viewer_verify_output/web-product-xhht1hhv/report.json)

在同一批冻结输入上，无时间上限的父包 `42047068…` 单次 Direct 冷缓存三段满收敛为 996、132、180 ms，后台单步为 3.4、2.7、4.2 ms。全屏允许默认滚轮的热缓存单次三段最长后台单步为 5.8、2.6、6.2 ms。限时后另一次热缓存跟踪中三段数值推进均无一次超过 2.5 ms；增加分片也增加了依赖游标读取次数，首次近景由原诊断的 167 次升至 251 次。[父包冷缓存](../viewer_verify_output/performance-W1X-T-s5sbc2wk/measurements.json) · [父包全屏热缓存](../viewer_verify_output/performance-W1X-T-5jqkstpq/measurements.json) · [限时后的真实调用](../viewer_verify_output/direct-terrain-cost-3nmeayek/report.json)

地形细化与依赖排序使用反向 Morton 顺序。候选 `eb90c1d` 直接比较坐标各位，在同一位按 z、y、x 的顺序判断，省去两次逐位展开编码。对 32 个位位置、轴间同位决胜、相等点及随机坐标进行了 1,162,322 次新旧实现比较，顺序全部相同。Native 与 Wasm ABI 输出也与发布基线逐字节一致。候选发行包 `7aba4db9…` 为 351,379 B，JavaScript 相同的原内核包为 `35baad79…`。[坐标比较结果](../viewer_verify_output/web-perf-baseline.5zOtpV/direct-morton-order/order-equivalence.json) · [编译与发行验证](../viewer_verify_output/web-perf-baseline.5zOtpV/direct-morton-order/wasm-build.log)

在同一组 767 个输入上跑北京全球与近景八个终点，两种内核各交错执行三次。关闭时间上限、固定每次数值工作量时，每轮均为 928 次推进，八个终点的地块顺序逐一相同；推进调用累计耗时中位数由 700 ms 降至 305 ms。开启 1.25 ms 时间预算后，两包仍在全部终点达到外部参考地形成员和精度，但按时间分片会改变实际地块提交顺序。该组数值计时不包含浏览器输入、绘制和网络。Direct 冷缓存十轮使用相同 JavaScript 的两包做端到端对照。[分轮结果与 Wasm 摘要](../viewer_verify_output/web-perf-baseline.5zOtpV/direct-morton-order/numeric-summary.json) · [硬件对照配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-direct-morton-cold/matrix.json)

新排序包 `7aba4db9…` 的首轮硬件北京 Direct 冷缓存回放已完成。首次近景、返回全球、再次近景满收敛为 924、120、150 ms；三段均匹配参考拓扑、视图且无缺口，最长后台单步为 1.5、1.3、1.4 ms。三段输入 P95 为 11.4、4.8、21.3 ms；再次近景的 63 个滚轮事件全部超过 16.7 ms，其中 56 个在页面捕获监听器取样时已超时。三段均赶上下一可绘制帧。首次近景和全球阶段通过本轮全部门槛，十轮放行仍待交替对照。[端到端时间及逐事件记录](../viewer_verify_output/performance-W1X-T-0cgo3lsb/measurements.json) · [三个落点的独立参考](../viewer_verify_output/performance-W1X-T-0cgo3lsb/reference.json)

### 影像资源绑定与十轮覆盖

在真实硬件斜视终点，两包均逐项核对 1,333 个地块上的 10,664 个纹理绑定槽，其中 5,332 个用于上一帧纹理渐变。两包的采样矩形、GPU 句柄、当前地形的资源引用和参考颜色均通过。共享绑定包 `4e31fc8d…` 在原始、暂存和已解析三个阶段各使用 6,399 个不同绑定对象，父包暂存和解析后各有 10,664 个。[共享绑定硬件核对](../viewer_verify_output/displayed-binding-audit-or454sxs/report.json) · [父包硬件核对](../viewer_verify_output/displayed-binding-audit-rvbj9x4a/report.json)

后续候选 `ccb0cd6` 通过当前地形已占有的资源表解析绘制句柄。在北京三个终点及斜视终点，各用七种纹理选择和配额条件复算。28 组前后实际传给绘制层的参数摘要一致。斜视最终画面原需 13,100 次带源前缀的全局查找，候选改为 11,767 次批次内查找；地块位置与投影度量共用一次查找。此项核对使用冻结几何与模拟的已驻留句柄，真实 GPU 绑定和端到端慢步独立测量。[北京 21 组](../viewer_verify_output/web-perf-baseline.5zOtpV/pinned-lookup-diagnostic/wheel.json) · [斜视 7 组](../viewer_verify_output/web-perf-baseline.5zOtpV/pinned-lookup-diagnostic/oblique.json)

另一顶点数组候选 `7ef6c699…` 完成七项离线产品入口回归。独立着色器及同帧缓冲的对照中，正常输出在不透明、渐变、渐变后三帧的交叉及自身重复比较均为零像素差，首次只画地形时参考重复绘制有 1 像素差。标准斜视 Worker 冷缓存回放在 38 ms 出细节、593 ms 满收敛，后台单步 5.3 ms。[分层逐帧像素](../viewer_verify_output/terrain-vao-components-ro58thz9/report.json) · [七项产品回归](../viewer_verify_output/web-product-i_2zw0c5/report.json) · [斜视计时](../viewer_verify_output/performance-W3-I-1q5ccyqr/measurements.json)

截至 12 月 1 日零时，三条路线 × 两种执行方式 × 冷热缓存，地形固定概览共 12 种组合，影像按两种图源共 24 种组合。按两轮预热和十轮有效样本检查磁盘账本，36 种独立组合中有 10 种已至少在一个包上完成十轮（地形 6 种、影像 4 种）。有完整汇总且同一包所有终点同时达到画质、交互、单步与重复性门槛的为 1 种，即发布包跨洲地形 Worker 冷缓存。其余组合包括已测未过、已有单轮结果和仍待测量三种情况。联合测试及换源、反向等额外产品场景另计。[按组合、发行包及完整轨迹核对](../viewer_verify_output/web-perf-baseline.5zOtpV/isolated-coverage-20261201.json)

### 十二月一日组合候选与交互差额

北京再次拉近的 63 个超时滚轮事件中，56 个在页面捕获监听器收到事件时已超过 16.7 ms，5 个在监听器到开始绘制之间超时，2 个在绘制期间超时。三个区间各自的 P95 为 17.9、0.4、3.7 ms。端到端 P95 为 21.3 ms，距目标 4.6 ms。该结果来自一轮 Direct 冷缓存，后续按相同输入时间戳复测。该地形包 `7aba4db9…` 已通过全部七个产品入口用例，两种图源的北京滚轮均通过，七个浏览器均正常退出并清理配置目录。[逐事件分解](../viewer_verify_output/performance-W1X-T-0cgo3lsb/wheel-deadlines.json) · [七项产品回归](../viewer_verify_output/web-product-kbjc27k8/report.json)

组合提交 `4fb81a5` 已构建出核心 353,613 B 的包 `d342aa30…`，包含地形排序、已驻留地形依赖查询、绘制资源查找、顶点数组以及按变化更新纹理采样矩形。该包已进入独立硬件回归。跨洲 Direct 热缓存上一次回放遇到冻结输入中缺少的地块，其耗时不计入性能结论。补采的 V28 保存 227 个实测响应，采集结束时本机服务正常、对上游连接数为零。[组合包清单](../viewer_verify_output/web-perf-baseline.5zOtpV/hardware-surface-baseline/current/manifest.json) · [跨洲冻结数据与清理记录](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-routing-v28-acquisition.json)

### 北京滚轮、返航和网格准备复测

排序包 `7aba4db9…` 的北京 **Worker 冷缓存** 单轮三个阶段均通过。首次近景、退回全球、再次近景分别用 860、156、173 ms 满收敛，输入至绘制提交 P95 分别为 13.4、8.2、9.0 ms。返航依赖合并包 `bf02dee3…` 的跨洲 **Worker 热缓存** 单轮在巴黎 100 ms、北京 117 ms 满收敛，最长后台单步各为 1.5、1.2 ms。十轮继续按包、路线和缓存条件分别验收。[北京原始结果](../viewer_verify_output/performance-W1X-T-j2jld931/measurements.json) · [跨洲原始结果](../viewer_verify_output/performance-W2-T-4zy7ufkz/measurements.json)

组合包 `d342aa30…` 已通过七项产品回归。北京同一实际画面分别用组合包和地形排序包的独立程序重画。正常帧缓冲的渐变中、渐变结束两帧交叉比较均为零差异；首次不透明帧的两次交叉比较相差 0 和 1 个像素，参考自身重复绘制也相差 1 个像素。全屏热缓存另做一次任务调度对照，仅在手势期间降低后台任务优先级。常规调度三个阶段输入 P95 为 10.8、11.2、13.9 ms，降低优先级后为 8.0、6.0、8.2 ms。两轮均通过当轮指标；此前失败的冷缓存和早投递相位仍须独立复现。[产品入口及清理](../viewer_verify_output/web-product-s7myknh9/report.json) · [逐帧像素](../viewer_verify_output/hardware-surface-components-uy6i7gmv/report.json) · [调度对照](../viewer_verify_output/wheel-task-priority-xcdbowtx/report.json)

斜视反向的逐航向跟踪记录了 `7aba4db9…` 的 249 次实际相机调用。249 个目标航向均在当前或下一可绘制帧提交，调用至提交 P95 为 18.3 ms，最长 25.4 ms。返回终点后先画出 68、92 个地块，最后画出参考要求的 1,333 个，满收敛用时 **1,472 ms**，超过地形门槛 472 ms。从终点开始，导航与内核交换了 758 次，传入 564 条记录。该轮带调用计时。[逐航向提交](../viewer_verify_output/orbit-heading-submit-lyuhiwr1/report.json) · [终点提交及参考](../viewer_verify_output/performance-W3-T-ayc0s66_/reference.json)

在相同 Wasm、相机序列和内存预算下，固定每个中间航向最多 16 步，可复现终点重读 242 个不同记录，其中 237 个曾被驱逐。改变驱逐顺序、优先保留最近一次收敛视区后，重读降至 4 个，终点数值推进由 169 降为 18 次，两包最终 2,097 个地形片段相同。但每航向允许 18 步时，该策略触及容量上限；允许每批释放部分旧视区后又能收敛，终点仍需 177 次推进，对照只需 27 次。这两种驱逐策略均留在实验工作区。[分压力档位的记录及参考摘要](../viewer_verify_output/web-perf-baseline.5zOtpV/orbit-record-pressure/summary.json)

另提交 `3a9dbf6`。完全落在一个影像象限的三角形可直接输出；跨界三角形仍逐边裁剪。用实际 Wasm 提供的八种原始 UV 布局和条带索引测试，各含 4,096 个三角形。八种布局的顶点来源、权重、UV、象限和索引均与浏览器冻结几何逐字节一致；另有 15,625 组含公共边、退化点及相邻浮点坐标的对照均相同。八轮交替测量，生成全部八种布局的 Node 耗时中位数由 25.0 ms 降至 3.8 ms。候选包 `5f039d48…` 已构建，核心 353,884 B；地形测试将另外记录布局任务实际发生在哪个阶段。影像分项的冻结路径直接借用已有布局，其后台超时须按任务独立归因。[布局对照与计时](../viewer_verify_output/web-perf-baseline.5zOtpV/contained-terrain-triangles/layouts.json) · [发行包](../viewer_verify_output/web-perf-baseline.5zOtpV/contained-terrain-triangles/release/current/manifest.json)

Blue Marble 斜视影像、Direct 热缓存的 V8 跟踪捕获两次超过 2.5 ms 的后台单步。构建绘制方案耗时 2.90 ms，其中 2.84 ms 与主线程垃圾回收重叠；CPU 资源准备耗时 3.10 ms，其中 3.01 ms 与垃圾回收重叠。两处均观测到年轻代回收。计时按同一线程的事件区间合并，图像与地形参考核对通过。这一轮将调查方向缩小到对象分配，需要调用栈采样定位产生这些对象的代码。[逐步耗时与 GC 重叠](../viewer_verify_output/oblique-task-gc-bzylw5n2/report.json) · [画面参考](../viewer_verify_output/performance-W3-I-f67d8vor/reference.json)

### 高程压力及影像分项复核

斜视反向回放的原实现曾在高程驻留约 79.9 MiB 时触发驱逐，高程预算为 80 MiB。候选 `545bca4` 对可用 16 位偏移精确表示的不可变高程片段保存最小值与偏移，其余片段保留 32 位样本。相同的五档数值工作量下，五档均无驱逐。原来触发驱逐的三个档位，返回终点分别从 169、27、128 次推进降至 13、13、13 次。最高压力档高程峰值为 59,001,288 B（56.3 MiB）。五档均恢复相同的 2,097 个地形片段；另对终点所有 1,333 个可见片段核对高程范围、采样间距和 47,800,688 B 顶点与法线数据，结果与浏览器参考逐字节相同。[原实现分档数据](../viewer_verify_output/web-perf-baseline.5zOtpV/orbit-record-pressure/summary.json) · [最高压力档](../viewer_verify_output/web-perf-baseline.5zOtpV/orbit-storage-pressure/offsets-final-20.json) · [最终几何核对](../viewer_verify_output/web-perf-baseline.5zOtpV/lossless-height-offsets/rendered-geometry-final.json)

最终候选包 `a94d9771…` 的 Native 和 Wasm 合约摘要一致，23 项原生地形相关测试全部通过。另通过实际 Wasm 的 Direct、Worker 以及地形导航回归。在相同 JavaScript、冻结地形和浏览器条件下，对照原 Wasm 测量反向斜视的收敛时间、输入延迟和轮间波动。[原生回归](../viewer_verify_output/web-perf-baseline.5zOtpV/lossless-height-offsets/native-final.log) · [发行包](../viewer_verify_output/web-perf-baseline.5zOtpV/lossless-height-offsets/release/current/manifest.json) · [十轮对照配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-height-offsets-oblique-terrain-cold/matrix.json)

Blue Marble 斜视影像 Direct 热缓存的带采样回放中，几何 GPU 上传计数为零，但有四次成功发布回退到了根地形。测试夹具在回退时把原生根地形交给普通布局生成路径。测量阶段 V8 堆分配采样估算约 7.13 GB 的累计分配发生在象限网格遍历，占采样字节约 98%；该数值计入已回收对象。现有上传计数无法发现这些 CPU 工作。需将根地形也固定为已记录的几何，核实原生布局生成次数为零，再复测受影响的影像组合。本机产品入口另有独立的画面比对记录。[回放选择和上传计数](../viewer_verify_output/performance-W3-I-i6zw5gtc/measurements.json) · [堆采样](../viewer_verify_output/oblique-heap-samples-vyb9l7pa/report.json)

### 冻结根地形与统一候选

影像夹具修复 `d8343c0` 使用与永久根地形位置缓冲标识完全匹配的冻结根地形。六份真实几何档案涵盖北京滚轮、跨洲飞行、斜视反向和两种图源，重放中实际取用的布局、位置和度量缓冲逐字节一致。Blue Marble 斜视 249 个航向有 239 个使用冻结根地形。真实浏览器用原问题包 `d342aa30…` 复测 Direct 热缓存，记录了 445 次完成的根地形发布（包括预热），CPU 实时几何准备、GPU 几何上传和退出后在途请求均为零。终点参考视角、拓扑、像素颜色匹配，缺失像素为零。55.0 ms 出现细节，285.9 ms 达到源上限 L7；最长后台单步 3.0 ms，超过 2.5 ms 门槛。这一轮保留为性能未通过。[冻结档案复算](../viewer_verify_output/web-perf-baseline.5zOtpV/frozen-imagery-roots/W3-blue-marble.json) · [硬件计数和逐帧数据](../viewer_verify_output/performance-W3-I-kpepyecg/measurements.json) · [实际画面核对](../viewer_verify_output/performance-W3-I-kpepyecg/reference.json)

无损高程包 `a94d9771…` 的首轮无插桩硬件斜视地形 Worker 冷缓存回放在 87.3 ms 满收敛，主线程无超过 50 ms 的长任务，最长后台单步 2.5 ms。终点视角、拓扑和覆盖匹配，关闭后 CPU、GPU 和在途请求清零。该包七项产品入口回归全过。斜视十轮波动和逐航向延迟继续单列。[首轮计时](../viewer_verify_output/performance-W3-T-c1f13sm2/measurements.json) · [七项产品入口](../viewer_verify_output/web-product-45y1z0pm/report.json)

在北京地形返回全球的带计数回放中，象限三角形快速处理已把布局规划与生成累计 CPU 时间从 229.7 ms 降至 66.7 ms；仍执行了 5,840 次生成器推进。对四种重复出现的共享 UV 布局，候选 `8b4c0be` 将已完成的布局留在原 CPU 配额内供下次使用，遇到输入、地形上传或元数据容量压力会回收。用真实 Wasm 与北京冻结布局复现十次切换，八种布局的实际生成总数从 44 次降至 8 次；后九次取得四种布局的耗时中位数从 3.13 ms 降至 0.07 ms，两版峰值受管 CPU 内存相同，退出时资源清零。该计时覆盖布局取得，整段滚轮仍按端到端标准验收。[浏览器布局任务](../viewer_verify_output/terrain-layout-activity-uffxbxl7/report.json) · [原实现](../viewer_verify_output/web-perf-baseline.5zOtpV/resident-canonical-layouts/lossless-height-offsets.json) · [候选复现](../viewer_verify_output/web-perf-baseline.5zOtpV/resident-canonical-layouts/resident-canonical-layouts-final.json)

统一候选分支 `integration/web-performance-candidate` 的代码提交为 `d7bfcd5`，发行摘要为 `d96fa475…`，核心 356,828 B。该包包含无损高程、可回收的共享布局与交互期间降低后台协作任务优先级的调整。北京地形和 Blue Marble 斜视影像已对同一包启动验收。单包测量用于覆盖尚缺的场景，保留两次预热、十次有效测量、硬件锁、独立画质参考和重复性门槛。优化收益及最终放行仍须使用相同夹具与基线包交替做 A/B 验证。[发行验证](../viewer_verify_output/web-perf-baseline.5zOtpV/integrated-performance-candidate/release.log) · [北京地形验收配置](../viewer_verify_output/web-perf-baseline.5zOtpV/qualification-integrated-wheel-terrain/matrix.json) · [斜视影像验收配置](../viewer_verify_output/web-perf-baseline.5zOtpV/qualification-integrated-oblique-blue/matrix.json)

高程候选的另一轮逐航向回放核对了每个请求的角度、实际提交的角度和帧号。249 个航向都在当前或下一可绘制帧提交。第 181 次的绘制与第 182 次输入共享同一个浏览器时钟读数，绘制使用第 181 次的目标角度。原诊断的半开时间区间漏计了这一帧。按实际角度复核后，调用至提交 P95 为 17.3 ms，与 16.7 ms 相差约 0.6 ms；该带插桩回放满收敛为 70.3 ms。任务优先级候选 `2fc28b21…` 的一次北京 Direct 冷缓存回放中，三段均赶上下一可绘制帧，输入 P95 为 11.0、14.3、15.0 ms；三段满收敛为 973.4、112.6、146.1 ms。首次近景最长后台单步 3.4 ms，另外两段当轮通过。[逐航向角度及帧号](../viewer_verify_output/orbit-heading-submit-zrazevyb/verified-heading-boundaries.json) · [北京可信滚轮事件](../viewer_verify_output/performance-W1X-T-iniow7as/measurements.json)

在具备布局缓存的实验包 `90357de1…` 上，硬件北京滚轮的布局构建全部发生在启动期，返回全球阶段的重复构建消失。该轮三段满收敛为 980.4、107.0、148.4 ms，首次近景仍有输入和后台单步超限，再次近景有输入超限。[实际任务与端点记录](../viewer_verify_output/terrain-layout-activity-j79pvnn5/report.json)

跨洲地形 Direct 热缓存使用 V30 时遇到 13 个不同的未录入地形地址，已排除该轮计时。V31 核对了在线数据集清单的摘要，补录这 13 个地址及两段飞行走廊的邻近记录，共 568 项，封存后共有 18,712 项。采集进程正常退出，服务管理状态正常且上游连接清零。V31 已用于统一候选的跨洲分项，正式轮次仍必须零缺失并匹配终点参考。[V30 原始回执](../viewer_verify_output/performance-W2-T-aouvq3x_/run.json) · [V31 采集与清理](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v31-acquisition.json) · [同输入地形对照](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-integrated-flight-terrain-v31/matrix.json)

### 十二月一日统一包的首轮实测

发行包 `d96fa475…` 的七项浏览器产品用例全部通过，包括北京滚轮 Blue Marble 和天地图、Worker 和 Direct 球面、平面、WebGL 1 及消费端加载。七个浏览器均正常退出。统一包首次北京 Direct 冷缓存预热中，首次拉近、返回全球、再次拉近分别在 965.7、105.2、139.1 ms 满收敛，三段都赶上了下一可绘制帧。三段滚轮事件到绘制提交的 P95 分别为 19.3、6.7、9.1 ms。首次拉近超过 16.7 ms 预算 2.6 ms；该段浏览器把事件交给页面的 P95 已达 17.2 ms，页面收到事件到提交的 P95 为 2.6 ms。两个分段的 P95 不能直接相加。[七项入口及退出状态](../viewer_verify_output/web-product-oh6k_v39/report.json) · [北京预热逐段计时](../viewer_verify_output/web-perf-baseline.5zOtpV/qualification-integrated-wheel-terrain/runs.jsonl)

同包 Blue Marble 斜视 Direct 热缓存首次预热在 55.7 ms 出现细节，286.1 ms 达到图源上限。参考颜色逐点匹配、无缺口，主线程帧耗时 P99 为 7.0 ms，最长后台单步 1.3 ms。这是图源上限计时，独立于目标分辨率的满收敛计时；十轮及轮间变异仍待验收。[斜视预热及画质参考](../viewer_verify_output/web-perf-baseline.5zOtpV/qualification-integrated-oblique-blue/runs.jsonl)

对同包 `d342aa30…`、同一路线和图源重复堆采样，影像测试夹具固定根地形后，累计分配估算从 7.31 GB 降至 187 MB（十进制，含已回收对象）。剩余分配中约 53 MB 来自 GPU 资源准入检查中的集合写入及遍历。实验代码 `50e3e1b` 复用已驻留根地形和画面资源的预算统计。2,048 组对照覆盖容量拒绝、根地形过渡及驱逐，准入结果均与原算法一致。用实际斜视资源清单做八轮交替微基准，每 100 次检查的耗时中位数从 13.5 ms 降至 0.36 ms。该局部结果仍需同条件浏览器复测以确定端到端收益。[修正前采样](../viewer_verify_output/oblique-heap-samples-vyb9l7pa/report.json) · [修正后采样](../viewer_verify_output/oblique-heap-samples-3fqr0356/report.json) · [准入决策和微基准](../viewer_verify_output/web-perf-baseline.5zOtpV/surface-coverage-accounting/final-comparison.json)

### 跨洲首轮与斜视相机提交

统一包 `d96fa475…` 在 V31 上完成了天地图独立影像、Worker 冷缓存首轮预热。巴黎首次细节 257.8 ms、满收敛 582.6 ms，北京返程首次细节 35.9 ms、满收敛 570.9 ms。两段各有 240 次飞行中提交，最大提交间隔 23.2 和 20.4 ms。按 CPU 与 GPU 各自峰值加 32 MiB 帧缓冲保留量估算，受管内存上界分别为 355.3 和 378.0 MiB，预算 384 MiB。两地参考视图、拓扑及颜色匹配，退出后 CPU、GPU 和请求清零。当前证据覆盖一个冷缓存来回，尚缺轮间变异。同期斜视地形 Worker 冷缓存首轮在 84.8 ms 收敛，画面呈现了全部 249 个航向。[跨洲影像及参考](../viewer_verify_output/performance-W2-I-0pjirqxn/reference.json) · [两地分段计时](../viewer_verify_output/web-perf-baseline.5zOtpV/qualification-integrated-flight-imagery-v31/runs.jsonl) · [飞行提交间隔和航向顺序](../viewer_verify_output/web-perf-baseline.5zOtpV/integrated-flight-first-pacing.json) · [分项内存上界](../viewer_verify_output/web-perf-baseline.5zOtpV/integrated-first-phase-memory.json)

统一包的第二次北京 Direct 冷缓存地形预热中，三段收敛为 976.6、108.5 和 163.2 ms，原生输入 P95 分别为 13.2、9.8 和 16.8 ms。第一次预热超时出现在首次近景，第二次出现在再次拉近。斜视天地图独立影像 Direct 热缓存首轮 47.1 ms 出现细节，435.3 ms 到达 1.25 px，参考颜色与拓扑匹配，最长后台单步 3.4 ms，仍超出 2.5 ms。[北京两次预热](../viewer_verify_output/web-perf-baseline.5zOtpV/qualification-integrated-wheel-terrain/runs.jsonl) · [斜视天地图首次回放](../viewer_verify_output/performance-W3-I-ru18z9uo/measurements.json)

GPU 准入实验包 `e55ce01e…` 通过七项浏览器产品回归，测试夹具关闭且七个浏览器正常退出。该包完成首轮 Blue Marble 斜视 Direct 热缓存硬件回放。首次细节 40.8 ms，296.6 ms 达到图源上限，最长后台单步 2.1 ms，参考颜色匹配。统一包相同条件的首轮是 55.7、286.1 和 1.3 ms。首次细节提前，但两轮的源上限时间和单步耗时没有同步改善，端到端收益还须交替复测。[七项入口与退出回执](../viewer_verify_output/web-product-d9pfjzkc/report.json) · [实验的时序和资源清理](../viewer_verify_output/performance-W3-I-i72ecl3x/measurements.json) · [画面核对](../viewer_verify_output/performance-W3-I-i72ecl3x/reference.json)

斜视轨迹用公开相机 API 更新航向。对两份已有硬件记录逐次拆分，249 次调用均在当前或下一可绘制帧提交，但调用至绘制开始的 P95 分别为 17.1 和 18.1 ms，绘制本身均为 0.3 ms，调用到提交分别为 17.3 和 18.3 ms。新版工具 `6f3ba2c` 记录调用前成功提交的帧数，用记录顺序处理浏览器时钟相同的相邻操作。缺少调用凭据的历史矩阵仍可报告画质和收敛，并会标明一帧响应缺测。桌面实验 `1b16eb2` 将同一批外部相机设置合并，在下一次帧回调前最多提前提交一次；有待处理的输入或动画时保留原帧顺序。已验证合并、暂停、销毁和无重复绘制。实验包 `50745245…` 进入同输入硬件对照。北京滚轮的验收继续以原生可信事件为起点。[逐航向延迟分解](../viewer_verify_output/web-perf-baseline.5zOtpV/heading-call-draw-breakdown.json) · [历史矩阵缺测复核](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-legacy-heading-evidence-audit.json) · [相机方案对照条件](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-external-camera-oblique-worker-cold/matrix.json)

### 调度探针与斜视提前提交复核

SDK 在滚轮手势和公开飞行动画期间会将后台续作设为 `background`。旧测试探针记录零延时任务的等待时间时仅向原计时器转发回调及延时。用统一候选的真实 TaskRunner 和浏览器适配器对照，八次投递里有四次应为后台优先级；不加探针和修正后的探针均正确转发了四次，旧探针转发了零次。测试提交 `78864a9` 保留定时器句柄、接收对象、参数和回调，并在逐阶段结果中按请求优先级报告等待时间。此前披露的北京和跨洲收敛时间、画面及输入超时均保留，优先级调整对性能的作用以新探针实测为准。[适配器调用对照](../viewer_verify_output/web-perf-baseline.5zOtpV/timer-priority-host-arguments.json) · [相同条件的矩阵切换](../viewer_verify_output/web-perf-baseline.5zOtpV/priority-trace-matrix-migration.json)

Blue Marble 斜视 Direct 热缓存各一次，统一包 `d96fa475…` 实际提交 249/249 个航向，调用到提交 P95 为 5.9 ms，最长后台单步 7.7 ms。提前绘制包 `50745245…` 提交 244/249 个航向，所提交航向的 P95 为 4.9 ms，轨迹完整性失败。未采到的航向为 3、7、12、20、37。其前一次相机调用分别在同一个 rAF 内紧接已有绘制，距前次提交仅 0.0–0.1 ms，前次绘制耗时 4.8–10.1 ms。两包终点参考均匹配，提前绘制包的七项产品用例全部通过。地形 Worker 冷缓存上，统一包完整显示了 249 个航向，P95 为 17.4 ms，收敛为 68.7 ms。修订 `5352199` 读取画布所属文档的显示时间，若当前显示机会已提交过画面，保留正常的下一帧回调。发行包 `6bb8c120…` 已通过构建和体积检查，硬件回放与产品回归另计。[三份实测与漏采前的逐帧时间](../viewer_verify_output/web-perf-baseline.5zOtpV/external-camera-oblique-first-comparison.json) · [未加显示帧约束时的产品用例](../viewer_verify_output/web-product-vwju30er/report.json) · [修订包](../viewer_verify_output/web-perf-baseline.5zOtpV/camera-preview-display-time/release.log)

对 GPU 准入检查单独计数，统一包斜视测量段检查 483 个计划、18,928 个目标条目，合计 72,738 步、133.5 ms。预算统计复用包 `e55ce01e…` 检查 480 个计划、17,530 个目标条目，合计 1,206 步、7.6 ms。两次回放的实际计划数量略有差异，单项累计耗时降低约 94%。两次仍各有其他后台单步超限。[统一包计数](../viewer_verify_output/surface-budget-audit-9tox048c/report.json) · [统计复用包计数](../viewer_verify_output/surface-budget-audit-arwga475/report.json)

跨洲地形 Direct 热缓存用 V31 回放统一候选时，另有 7 个不同的地块地址未录入，该轮排除。V32 对照数据清单后补采 357 个响应，其中这 7 项均是上游明确返回的缺片。输入库现有 19,069 项，采集进程已退出，服务正常，上游连接清零。跨洲地形与影像两组已使用同一份 V32 输入。[V31 失败回执](../viewer_verify_output/performance-W2-T-n88xa380/run.json) · [V32 补录](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v32-acquisition.json) · [组间条件与清理](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-priority-v32-migration.json)

### 真实后台优先级与 GPU 回收

修正后的统一候选北京滚轮预热已在支持 `scheduler.postTask` 的 Chromium 上实际运行。首次地形拉近记录到 372 次后台优先级和 734 次默认优先级的零延时任务，首次影像拉近分别为 93 和 90 次。Direct 冷缓存地形三段满收敛 972.8、106.1、163.9 ms，可信滚轮输入 P95 为 11.5、7.0、16.70 ms。最后一段略超测试器使用的精确 60 Hz 周期 16.6667 ms。Blue Marble 独立影像 Worker 冷缓存三段输入 P95 为 22.7、8.2、20.4 ms；两次近景到页面采样时已经分别达到 18.9 和 17.9 ms。两组每个事件都赶上下一可绘制帧。这是各自第一轮预热。[原始条件、各阶段计时及任务优先级](../viewer_verify_output/web-perf-baseline.5zOtpV/first-priority-preserved-wheel.json)

同一硬件及地形夹具下，Worker 冷缓存斜视首轮对照中，统一包和提前绘制包均提交 249/249 个航向。调用至提交 P95 从 17.4 ms 降到 0.4 ms，满收敛从 68.7 ms 变为 86.6 ms，最长后台单步从 4.5 ms 降到 0.5 ms。影像首次实验漏过五个航向的记录仍独立判为失败。[地形首次交替回放](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-external-camera-oblique-worker-cold/runs.jsonl)

统一包的斜视地形 Direct 冷缓存首次预热在 1,018.2 ms 达到目标，超出 18.2 ms。终点提交从停手后约 77 ms 持续至 1,003 ms，测量期内 GPU 几何缓存发生 1,429 次驱逐；同包 Worker 冷缓存的终点提交约为 29–53 ms，几何缓存驱逐为零。对生产资源管线单独重放六次快速更换目标，发现旧目标安排的 GPU 回收尚在等待物理回执时，新目标会为同一缺口额外驱逐缓存。只需腾出一或两个句柄的两组测试，旧实现最终各驱逐四个，修正 `d140359` 分别只驱逐一个和两个；两版均在物理回执前保留原字节计数。此问题已在资源管线复现。该次硬件回放中 1,429 次驱逐的具体触发仍需查实。[Direct 冷缓存逐阶段记录](../viewer_verify_output/performance-W3-T-d3d19tuw/measurements.json) · [六次替换与回收数据](../viewer_verify_output/web-perf-baseline.5zOtpV/retiring-surface-budget/replacement.json) · [修复包](../viewer_verify_output/web-perf-baseline.5zOtpV/retiring-surface-budget/release.log)

### 北京、跨洲与斜视的验收差距

修正调度探针后，统一包在 V32 上完成一次天地图影像 Worker 冷缓存跨洲往返。巴黎在 238.9 ms 出现细节，570.6 ms 满收敛；北京返程分别为 34.8、538.2 ms。两段飞行分别提交 241、240 帧，最长提交间隔 21.2、18.2 ms，后台单步最长 0.6、1.2 ms。该轮支持继续测量两地的收敛稳定性。[端点记录](../viewer_verify_output/performance-W2-I-qwswczul/measurements.json) · [飞行中提交间隔](../viewer_verify_output/web-perf-baseline.5zOtpV/priority-v32-tdt-flight-pacing.json)

显示时间修订包 `6bb8c120…` 通过七项浏览器产品用例。斜视影像 Direct 热缓存恢复到 249/249 个航向，各次均赶上下一可绘制帧，但调用至提交 P95 达到 24.2 ms，超过 60 Hz 一帧约 7.5 ms。Blue Marble 达到 L7 图源上限用时 293.0 ms，后台单步最长 2.6 ms。同包斜视地形 Worker 冷缓存也提交 249/249 个航向，该轮 P95 为 16.5 ms、满收敛 84.4 ms、后台单步最长 1.5 ms。后续实验包 `8b18321e…` 根据上次实际绘制耗时决定能否提前绘制，同条件影像及地形分别验证。[影像回放](../viewer_verify_output/performance-W3-I-3wk_60d4/measurements.json) · [地形回放](../viewer_verify_output/performance-W3-T-fy0wwjp_/measurements.json) · [七项产品用例](../viewer_verify_output/web-product-afsl54hu/report.json)

### 冻结影像视域与转向中的地形驱逐

Blue Marble 斜视参考在北京初始视角只录制了 1,333 个可见地块。旧夹具在重建绘制计划时丢失了只适用于该视角的标记。在显示时间修订包的原始回放中，相机改变航向后有 70 帧继续提交这组地块，方向偏差最大 46.38°。此前的终点截图和航向提交记录仍可重查，转向过程的覆盖与响应须在修正夹具上验收。修订 `cf56ace` 在每个粗略、细节和渐变计划进入渲染管线时保留原视域，`cb5f2cf` 同时覆盖了因内存预算裁剪的情况。复算实际 64 MiB 几何配额，跨洲两个图源各有 9 个参考切面会被裁剪，北京滚轮两个图源均为零。[逐帧回查](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-projected-fixture-audit.json) · [夹具影响范围](../viewer_verify_output/web-perf-baseline.5zOtpV/geometry-coverage-scope.json) · [停止的旧测试及保留轮数](../viewer_verify_output/web-perf-baseline.5zOtpV/retired-projected-imagery-matrices.json)

统一包 Direct 冷缓存斜视地形两轮无插桩预热的收敛时间分别为 1,018.2 和 1,001.5 ms，分别驱逐了 1,429、1,417 个缓存几何资源。第三轮增加驱逐归因后，三个中间计划分别为目标腾出 173、783、486 个资源，随即在首次驱逐后的 3.5、4.8、1.7 ms 内结束，三个计划都没有画出。终点的 1,358 个资源中，有 1,235 个曾在这三次腾挪中被驱逐。实验提交 `1124206` 在已有可绘制画面、拟驱逐的资源超过一个上传批次时，给新视图一个 60 Hz 周期来取消大批量驱逐。同一确定性测试中，旧实现为随即取消的计划驱逐 6 个资源，修订后为 0 个，随后稳定计划仍能腾出 6 个资源并完成呈现。核心包 357,384 B，低于 350 KiB 上限，真实 GPU 收益以复测为准。[第二次无插桩预热](../viewer_verify_output/performance-W3-T-a7ho0oxh/measurements.json) · [驱逐和实际提交对应关系](../viewer_verify_output/web-perf-baseline.5zOtpV/oblique-transient-gpu-cuts.json) · [驱逐原因和资源峰值](../viewer_verify_output/orbit-gpu-pressure-rms5btc_/report.json) · [发行包检查](../viewer_verify_output/web-perf-baseline.5zOtpV/transient-surface-eviction/release.log)

### 修正夹具后的首轮硬件对照

Blue Marble 斜视 Direct 热缓存使用同一冻结几何与同一发行包比较。修正夹具后，`6bb8c120…` 在转向后沿用初始局部地形的帧数由 70 降至 0。第一与第三个计划航向之间间隔 48.5 ms，测试驱动错过第 1 号采样，实际只发出并提交 248/249 个航向，完整性失败。限时提前绘制包 `8b18321e…` 修正前还出现过 2 帧旧视域复用，修正后为 0 帧。该轮发出并提交 249/249 个航向，均赶上下一可绘制帧，响应 P95 为 0.7 ms、P99 为 0.9 ms、最大为 24.4 ms。首次细节 38.6 ms，265.1 ms 达到 L7，参考颜色、覆盖及拓扑均匹配。最长后台单步 3.3 ms，超过 2.5 ms 门槛。同包地形斜视 Worker 冷缓存单轮完整显示 249 个航向，响应 P95 为 16.6 ms、收敛 87.5 ms、后台单步最长 1.5 ms。两个图源的斜视影像均已在新夹具上开始十轮测量。[显示时间修订包前后对照](../viewer_verify_output/web-perf-baseline.5zOtpV/projected-heading-6bb8c120.json) · [限时提前绘制包前后对照](../viewer_verify_output/web-perf-baseline.5zOtpV/projected-heading-8b18321e.json) · [地形分项](../viewer_verify_output/performance-W3-T-0q98x45s/measurements.json) · [七项产品回归](../viewer_verify_output/web-product-qux9h27r/report.json)

在统一包、Blue Marble、Worker 冷缓存的北京动线上，固定 2 ms 原生滚轮注入相位，允许默认滚轮和拦截滚轮各跑一次。允许时首次近景、返回全球、再次近景的输入到提交 P95 为 18.1、8.2、12.2 ms，拦截时为 19.6、18.3、20.5 ms。两组回执分别确认 0/185 和 185/185 个事件被取消，均未错过下一可绘制帧。这个指定相位的诊断保留在常规十轮之外。[逐段输入、默认行为及端点](../viewer_verify_output/web-perf-baseline.5zOtpV/fullscreen-priority-wheel-ab.json)

GPU 回收修订包 `1697137d…` 通过七项产品用例。同条件带驱逐归因回放中，三个未画出的中间计划仍驱逐 1,121 个资源，终点需要其中 1,061 个，满收敛 835.4 ms。航向响应 P95 为 18.3 ms，最长后台单步 6.5 ms。该结果用于核实仍有中间目标触发批量驱逐。[GPU 回收硬件回放](../viewer_verify_output/orbit-gpu-pressure-5m41279s/report.json) · [产品回归](../viewer_verify_output/web-product-8tthvg0x/report.json)

跨洲地形 Direct 热缓存的 V32 回放又遇到两个未录入地址。实取确认一项 HTTP 200，另一项是 404 缺片。V33 保留全部 19,069 个原始条目，新增 108 项，其中 4 项 HTTP 200、104 项 HTTP 404，共 19,177 项。采集进程已退出，上游连接清零。新输入已用于地形交替对照。跨洲影像已在修正视域的夹具上用 V32 恢复八个组合，分项采用各自的输入摘要。[缺失地址](../viewer_verify_output/performance-W2-T-x_t6l38c/run.json) · [实取回执和清理](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v33-acquisition.json) · [V33 地形矩阵](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-flight-terrain-v33/matrix.json) · [V32 影像矩阵](../viewer_verify_output/web-perf-baseline.5zOtpV/qualification-projected-flight-imagery-v32/matrix.json)

### 斜视地形缓存修正与统一发行包

同一冻结输入、Direct 冷缓存、相同终点拓扑，统一对照包三轮分别驱逐 1,429、1,417、1,418 个缓存几何资源，满收敛 1,018.2、1,001.5、1,041.3 ms。批量驱逐修订包 `017804f9…` 首轮无插桩回放驱逐数为 0，满收敛 103.9 ms，单次绘制计划暂存最长耗时从对照的 909.1–943.6 ms 降至 33.8 ms。该轮 249 个航向全部提交，响应 P95 为 18.4 ms，后台单步最长 6.8 ms。另一次独立驱逐归因回放中，终点 1,358 个资源里有 0 个因途中驱逐而需要重新取得，对照为 1,235 个；该插桩轮收敛 69.2 ms。[无插桩对照及回归门槛](../viewer_verify_output/web-perf-baseline.5zOtpV/transient-surface-eviction/direct-cold.json) · [修订包驱逐归因](../viewer_verify_output/orbit-gpu-pressure-v3alb_hx/report.json)

候选提交 `4d49406` 合入 GPU 预算统计复用、物理回收记账、批量驱逐延迟和限时相机提前绘制。相机、资源管线、WebGL、任务调度及冻结几何的六项回归均通过，合并发行包 `d7e0f6e1…` 核心 357,921 B，ABI 52、Worker 协议 3。测试站点已暂存。分别针对 Direct 冷缓存地形与 Blue Marble Direct 热缓存影像启动交替对照，每包两轮预热、十轮测量。两项分开验证缓存修正和相机修正同时启用时的收益与回归。[发行包](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/release.log) · [地形对照配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-rendering-latency-direct-terrain/matrix.json) · [影像对照配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-rendering-latency-blue-imagery/matrix.json)

### 统一发行包首次硬件预热

在同一合并包上分别回放北京斜视反向。两组都提交了全部 249 次航向，错过下一可绘制帧 0 次，主线程超过 50 ms 的长任务 0 次。计时单位为 ms。

| 组合 | 航向到提交 P95，目标 ≤16.7 | 收敛或图源上限，目标 ≤1,000 | 最长后台单步，目标 ≤2.5 |
| --- | ---: | --- | ---: |
| 地形 Direct 冷缓存 | 15.4 | 73.2 达到目标地形精度，GPU 几何缓存驱逐 0 次 | 3.3 |
| Blue Marble 影像 Direct 热缓存 | 0.7 | 55.0 首见细节，284.2 达到 L7 图源上限 | 4.8 |

两项预热均因后台单步超限失败。地形与影像按独立轨迹记录，L7 上限单列；稳定性、真实滚轮输入和跨洲飞行要由各自组合检验。34 个组合与 18766 基线交替对照，表中两个组合各自沿用专项对照（地形 `d96fa475`，影像 `8b18321e`）。[地形逐轮记录](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-rendering-latency-direct-terrain/runs.jsonl) · [影像逐轮记录](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-rendering-latency-blue-imagery/runs.jsonl) · [其余组合配置](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/paired-suite.json)

### 同包北京滚轮与跨洲飞行

合并包 `d7e0f6e1` 的原生滚轮采用 SDK 默认嵌入式绑定。天地图独立影像 Worker 冷缓存首次拉近 328.7 ms 出细节、604.7 ms 满收敛，输入到提交 P95 为 9.4 ms；再次拉近时收敛用时 275.4 ms，输入 P95 升至 20.4 ms。这段 63 个可信事件中，43 个在画布捕获监听器读取画布边界并取时后已超过 16.7 ms，余下 20 个均按时提交。独立地形的返回全球阶段 P95 为 17.8 ms，59 个事件中有 17 个在同一捕获取样点已超时，另有 15 个在投递后至绘制开始前超时、11 个在绘制中超时。这些记录点包含读取画布边界的耗时，更早的浏览器派发与主线程占用另做对照。[两组逐事件截止时间](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/first-wheel-phases.json)

| 固定北京—巴黎—北京轨迹，首次预热 | 抵达巴黎后满收敛 | 返回北京后满收敛 | 去程 / 返程最长提交间隔 | 去程 / 返程后台最长单步 |
| --- | ---: | ---: | ---: | ---: |
| 独立地形，Worker 冷缓存 | 767.7 ms | 934.3 ms | 22.2 / 24.0 ms | 0.8 / 1.3 ms |
| 天地图独立影像，Direct 热缓存 | 220.1 ms | 235.4 ms | 23.7 / 22.5 ms | 0.3 / 0.3 ms |

上述两组去程、返程各有 240 次飞行中提交，均无超过两个 60 Hz 周期的提交间隔。影像在两地分别用 18.8、32.9 ms 出现首个正确细节。两组各为一次预热，逐轮画质、时限和变异系数继续通过同一包的十轮样本验收。[地形回放](../viewer_verify_output/performance-W2-T-wcugdl4e/measurements.json) · [影像回放](../viewer_verify_output/performance-W2-I-83kjay10/measurements.json)

在 Direct 冷缓存斜视地形的另一次带计数回放中，有 4 个超时单步出现在绘制方案构建（3.0–4.0 ms），另 2 个出现在地形数值核心的控制和几何任务（4.8、3.9 ms）。该轮定位到执行路径，原始计时保留单独统计。布局复用试验 `4554cbf` 将同一绘制方案内的共享 UV、索引和几何字节报价按布局复用，每个地块的位置和纹理绑定仍单独创建；候选 `5940dec7` 核心 358,194 B，已暂存供画面等价和计时对照。[超时执行栈](../viewer_verify_output/oblique-terrain-cost-ylypoekc/report.json) · [试验包构建](../viewer_verify_output/web-perf-baseline.5zOtpV/surface-layout-reuse/release.log)

同一 `d7e0f6e1` / `d96fa475` 硬件对照的首次冷缓存地形预热均已完成。旧包出现 1,440 次 GPU 几何缓存驱逐，满收敛 1,021.2 ms、航向到提交 P95 18.3 ms；合并包相应为 0 次、73.2 ms、15.4 ms。合并包 Direct 热缓存也保持零驱逐，67.7 ms 满收敛，但最长后台单步达 14.8 ms。相机提交和收敛的改善没有消除后台峰值。[同条件逐轮对照](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-rendering-latency-direct-terrain/runs.jsonl) · [热缓存原始回放](../viewer_verify_output/performance-W3-T-8y2ly_j0/measurements.json)

逐操作诊断在独立地形 Direct 冷缓存复现了 4 次绘制方案构建慢步（2.7–4.7 ms），另有一次核心推进（4.8 ms）和两次读取绘制元数据（2.9、4.3 ms）。独立影像 Blue Marble Direct 热缓存另有一次 7.5 ms 慢步，位于包含 1,333 个片段的粗方案第一次生成器推进。两个修订各自打包并独立计时。

- 布局复用修订 `4554cbf` 的北京三段轨迹共 21 种几何、缓存及预算条件全部得到相同的有序绘制描述、UV 绑定、资源字节和质量结果。几何字节报价调用总数从 21,020 降至 216 次。浏览器端单步峰值仍须以无插桩回放验证。[逐方案等价与调用计数](../viewer_verify_output/web-perf-baseline.5zOtpV/surface-layout-reuse/wheel-plans.json)
- 元数据读取修订 `34021df` 将启用主线程时间预算的每批绘制描述从 64 行降至 32 行，解码三分量坐标时直接读取对应字节偏移。实际 Wasm 的 Direct/Worker 几何一致性、取消、引用及退出回归通过。试验包 `35c31872` 核心 357,936 B，保留相同 Wasm，另行测量分批读取对收敛和单步耗时的影响。[发行包实测](../viewer_verify_output/web-perf-baseline.5zOtpV/terrain-draw-decode/release.log) · [Direct 地形逐操作诊断](../viewer_verify_output/oblique-operation-cost-2pigzzgo/report.json) · [独立影像逐操作诊断](../viewer_verify_output/oblique-operation-cost-adqwjv33/report.json)

### 斜视慢步与全屏滚轮复测

布局复用包 `5940dec7` 通过七项 Web 产品用例。斜视 Blue Marble Direct 热缓存首轮中，249 个航向全部赶上下一可绘制帧，P95 为 0.7 ms，54.8 ms 首见细节，279.0 ms 达到 L7，最长后台单步 1.3 ms；同条件合并包预热为 4.8 ms。独立地形 Direct 冷缓存同样提交全部航向、零几何驱逐、71.0 ms 满收敛，但最长后台单步仍达 4.6 ms。影像两版正在同一测试器上交替各测十轮。[分项原始回放和画面核对](../viewer_verify_output/web-perf-baseline.5zOtpV/surface-layout-reuse/first-hardware.json) · [七项产品回归](../viewer_verify_output/web-product-rnml798_/report.json) · [交替对照配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-layout-blue-oblique-direct-warm/matrix.json)

对 `d7e0f6e1` 的独立地形 Direct 热缓存做 Chromium 主线程跟踪。同一轮 18 个超时单步中，16 个与垃圾回收重叠。构建绘制方案的 12 个慢步累计 38.3 ms，其中 30.8 ms 与回收重叠；地形核心任务的 6 个慢步累计 20.8 ms，其中 19.7 ms 与回收重叠。地形元数据的独立测试使用同一 Wasm 快照，三种读法返回的 3,002 行数据摘要完全相同。十轮读取整份快照的中位数为原解码 64 行/批 1.550 ms、新解码 64 行/批 0.895 ms、新解码 32 行/批 0.886 ms；对应原生调用累计中位数在 0.709–0.736 ms 之间。元数据修订包 `35c31872` 的无插桩 Direct 冷缓存回放在 70.0 ms 满收敛，航向提交 P95 为 16.2 ms，最长后台单步为 4.7 ms，仍超出 2.5 ms 门槛。[浏览器回放](../viewer_verify_output/performance-W3-T-k_ccrzic/measurements.json)[主线程回收区间](../viewer_verify_output/oblique-task-gc-zvmhfraa/report.json) · [同快照三种读取方式](../viewer_verify_output/web-perf-baseline.5zOtpV/terrain-draw-decode/native-draws.json)

在全屏 Globe 的被动绑定下，`d7e0f6e1` 的地形与天地图影像各做一次 Worker 冷缓存自然滚轮。地形首次近景、回到全球、再次近景的输入至提交 P95 为 19.6 / 12.3 / 5.7 ms，影像为 16.0 / 4.6 / 11.8 ms。两轮均无错过的下一可绘制帧，分别记录 184 和 185 个可信事件。地形首次近景在画布记录点的延迟 P95 已达 18.4 ms。单独试验包 `382b01b8` 将桌面交互中的协作任务每轮预算从 2.5 ms 缩到 1.0 ms；常规原子步仍按 2.5 ms 计量。固定输入相位的对照额外记录窗口捕获入口、画布记录点和各后台执行区间。[全屏两组计时](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/fullscreen-natural-wheel.json) · [短切片试验包](../viewer_verify_output/web-perf-baseline.5zOtpV/desktop-interaction-slices/release.log)

对跨洲两组首次预热另按每次提交的相机经纬度复算大圆航线。地形和天地图的去返四段每段均有 240 次不同相机位置的提交，顺序正确，覆盖完整航线的四个四分段，最大横向角误差小于 0.000001°。影像这轮在飞行中的 480 帧使用固定根几何和 L0 纹理，两个落点的首个正确细节及满收敛耗时见上表。沿途相机更新和落点纹理质量分别取证。[逐航段相机进度](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/first-flight-pacing.json) · [逐帧绑定](../viewer_verify_output/performance-W2-I-83kjay10/measurements.json)

### 北京滚轮的后台预算对照和地形依赖分配

在全屏 Globe、Worker 冷缓存下，按原包、短预算包、短预算包、原包顺序运行同一条北京地形轨迹。相位固定为 2 ms，四轮各收到 184 个可信滚轮事件。首次近景的输入至提交 P95 依次为 16.0、18.5、17.7、13.4 ms。736 个事件中，30 个超过一帧；其中 26 个到窗口捕获监听器时已超时，3 个在绘制开始前超时，1 个在绘制中超时。前述 26 个事件中，有 21 个从事件时间戳到窗口入口之间与 SDK 后台任务执行完全没有重叠，26 个在截止时刻均无 SDK 后台任务执行。短预算包通过七项产品用例；本次对照未显示缩短单轮预算能解决首次放大延迟，维持原有默认值。[分阶段事件和任务区间](../viewer_verify_output/wheel-gesture-occupancy-thqun1xg/report.json) · [逐轮超时计数](../viewer_verify_output/wheel-gesture-occupancy-thqun1xg/deadline-stages.json) · [产品回归](../viewer_verify_output/web-product-0cjl5f_b/report.json)

在合并包的 Direct 热缓存斜视地形回放中，对 V8 堆按 32 KiB 间隔采样，并计入窗口内已回收的对象。38,697 个样本的累计估计分配量为 1.19 GiB。绘制计划构建占 236.2 MiB，Wasm 绘制元数据解码占 180.4 MiB，依赖请求解码占 159.8 MiB；另外有 140.1 MiB 的数组字符串拼接直接来自依赖扫描。这些数字描述回放期间多次申请的累计流量，常驻内存仍按分项预算峰值核算。候选 `abbd2975` 简化了依赖坐标解码和键构造，已构建并启动同条件复测。[浏览器堆采样和调用栈](../viewer_verify_output/oblique-heap-samples-op96dd63/report.json) · [依赖修订发行包](../viewer_verify_output/web-perf-baseline.5zOtpV/terrain-dependency-identities/release.log)

从布局复用包的斜视影像回放中抽取 17 个航向，每个视图在画布上发射 25 条射线，与冻结根网格的全部 16 个片段求最近交点。425 条射线中 340 条命中地表，所有最近交点均位于冻结根网格标为可见的 6 个片段内。此检查覆盖所抽取的视点和像素；逐帧完整性与最终画质继续由各自的验收证据核对。[采样位置和逐帧命中结果](../viewer_verify_output/web-perf-baseline.5zOtpV/surface-layout-reuse/root-coverage-rays.json)

候选 `cd7a0b47` 在同一个地形快照的 3,002 个槽位中，仅为 2,097 个有效片段创建行对象，移除 905 个空槽对象和 2,097 次有效行浅拷贝。两版所有保留字段的 SHA-256 相同。十轮交替读取中，构造整份快照的中位耗时由 1.610 ms 降至 1.418 ms。Direct 热缓存的无插桩北京斜视回放在 70.1 ms 满收敛，提交全部 249 次航向，响应 P95 为 16.3 ms，最长后台单步为 3.8 ms，仍比 2.5 ms 门槛高 1.3 ms。[同快照逐轮对照](../viewer_verify_output/web-perf-baseline.5zOtpV/owned-capture-rows/frozen-draws.json) · [浏览器回放](../viewer_verify_output/performance-W3-T-lqmtd8i3/measurements.json)

### 跨洲飞行中的绘制计划取消

对合并候选的北京—巴黎往返，将每个飞行途中启动的绘制计划 ID、取消回执和实际提交的画面逐一匹配。地形 Worker 冷缓存去返程分别启动 152、223 个计划，影像 Direct 热缓存分别启动 240、239 个。全部在提交前取消。每段仍有 240 个不同相机位置的提交，使用已驻留的根网格。两轮的四个航段均通过该次回放的计时和画质检查。最长提交间隔为 22.2–24.0 ms，地形后台最长单步为 0.8 / 1.3 ms，影像为 0.3 / 0.3 ms。[计划 ID 对照及相机轨迹](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/flight-staging.json) · [地形逐帧记录](../viewer_verify_output/performance-W2-T-wcugdl4e/measurements.json) · [影像逐帧记录](../viewer_verify_output/performance-W2-I-83kjay10/measurements.json)

试验提交 `813c9e8` 对桌面飞行复用滚轮的 70 ms 选片调度间隔，逐帧提交相机，抵达时立即调度最终精化。调度测试覆盖连续移动仍能到期选片、抵达立即选片以及外部直接设置视图。候选包 `416130c5` 已构建。与上述两轮使用相同图源、V33 输入和测试器，复测途中真正呈现的计划、沿途覆盖、落点收敛及帧间隔。[候选发行包](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-selection-cadence/release.log)

### 依赖扫描、滚轮反向与纹理绑定复核

在相同浏览器、冻结输入和采样器下，依赖解码修订 `abbd2975` 的斜视地形热缓存采样分配总量为 1,102 MiB，对照为 1,220 MiB。依赖解码函数本身由 159.8 MiB 降至 103.7 MiB，依赖扫描函数仍占 261.1 MiB。该修订通过七项 Web 产品用例。单独重建同一斜视终点，数值核心返回 41,281 条依赖记录、1,050 个不同标识，其中 38,902 条为本地已有且就绪的地形片段。已分别构建试验包，将已驻留片段按数值页传输（`da98b6d4`），或对可精确表示的整型地形坐标直接使用数值查找键（`8fef6277`）。对照同时核对拓扑、实际请求与受驱逐保护的片段。[同条件浏览器堆采样](../viewer_verify_output/web-perf-baseline.5zOtpV/terrain-dependency-identities/paired-allocations.json) · [冻结依赖流](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/oblique-dependency-stream.json) · [产品用例](../viewer_verify_output/web-product-ja_mkrfk/report.json)

把滚轮事件按方向连续排列，将开始或反向后的前三个可信事件归为一组。固定相位四轮中，52 个起步或反向事件有 26 个抵达窗口时超过一帧；684 个持续同向事件全部在一帧内抵达。另两轮自然相位分别在画布读取边界后取时，地形的 5 个、影像的 2 个派发超时也都出现在起步或反向组。端到端 P95 仍统计全部事件。[逐轮边界与持续滚动计时](../viewer_verify_output/wheel-gesture-occupancy-thqun1xg/burst-boundaries.json)

不透明表面采样器修订 `506091b8` 通过七项产品用例。在北京天地图的第一个不透明取样画面中，纹理绑定从 2,221 次降至 1,195 次，矩形参数上传从 577 次降至 371 次，但 968,960 个像素中有 1 个与对照不同，严格画面对照失败。中间渐变和随后的不透明画面均逐像素一致。该修订继续单独定位差异。[逐帧对照和调用数](../viewer_verify_output/opaque-sampler-pixels-563rnla_/report.json) · [七项产品用例](../viewer_verify_output/web-product-i3_ze1_d/report.json)

### 飞行调度的沿途覆盖和落点画质

在天地图独立影像、Direct 热缓存、相同 V33 输入下，飞行调度候选 `416130c5` 将北京—巴黎往返途中随后取消的计划从 479 个降至 96 个。两版每程都提交 240 个不同相机位置，飞行中均使用根纹理 L0。候选抵达巴黎、北京后分别用 34.2、36.9 ms 显示当前细节，236.6、232.8 ms 满收敛，两端参考像素和拓扑均匹配。对照的满收敛为 220.1、235.4 ms。这轮证实了重复选片减少，沿途画质仍停留在 L0。[逐航段同输入对照](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-selection-cadence/first-imagery.json) · [七项 Web 产品回归](../viewer_verify_output/web-product-9ogrwsll/report.json)

独立画面检查在每程进度达到 10%、30%、50%、70%、90% 时，取实际提交的绘制列表，与同一相机下全部根网格逐像素比较。往返共十个视图，每个视图覆盖 968,960 个参考地表像素；缺失、错源和高于 L0 的像素均为零。该检查单独运行，插桩耗时排除在正式矩阵外。补充的 850 条射线使用 34 个提交位置的经纬度和距离，但沿用根网格录制时的目标高程 0 m。实测返京终点的目标高程约为 10,093 m。这组射线仅用于检查固定高程下的片段分布，沿途画面覆盖以使用真实眼点的十组 GPU 掩膜为准。[逐视图覆盖与结束回收](../viewer_verify_output/flight-coverage-es288rrc/report.json) · [射线采样](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-selection-cadence/root-visible-rays.json)

同一候选的地形冷缓存回放遇到两个 V33 未录入的地形请求，该轮作废。已补录并封存 V34，共 19,264 条记录；采集结束时本地服务正常，上游连接为零。对照包与候选包均使用 V34 重测该组合。[补录范围和退出状态](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v34-acquisition.json)

飞行调度候选在 V34 又请求到一处尚未封存的沿途地形，三次请求同一地址；该轮退出清理正常，未计入速度对照。通过本机代理复核后，该地址及邻域共 71 条均为上游实际返回的 404。V35 保留这些原始响应，共 19,335 条；采集完成时上游连接为零，已对候选和对照分别启动同输入复测。[V34 无效尝试](../viewer_verify_output/performance-W2-T-xi8r6teb/run.json) · [V35 封存及关闭记录](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-corridor-v35-acquisition.json)

### 跨洲地形返京的最终绘制批次

从合并包的同一 Worker 冷缓存矩阵提取两轮预热和首轮正式记录。返京后最后一项地形传输分别在 233、242、255 ms 完成。随后，最终 588 个地形片段从送入绘制管线到提交画面分别花费 675、848、752 ms，三轮满收敛为 934、1,120、1,033 ms。同轮巴黎的最终批次为 592 个片段，用时 322、364、315 ms。巴黎终点累计 GPU 几何缓存驱逐均为零，返京终点分别为 191、384、211 个。阶段耗时包含准备、上传、等待和提交，具体各项继续分别测量。[同包逐航段的传输、暂存与展示时间](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/flight-terrain-final-stage.json)

在可控 GPU 回执测试中，已确认的六个待驱逐缓冲区原先触发六个独立回收栅栏。修订 `a04801c` 按平台已配置的批量上限一起回收；测试上限为 2 时触发三个栅栏。测试同时检查物理回执前预算未释放、取消过时视图以及替换方案成功提交。试验包 `6bcf2d05` 核心为 357,995 B，已构建并进入 V34 硬件对照。首次正式记录的 33.3 ms 收敛差距继续以无插桩回放验收。 同包 `d7e0f6e1` 在 V34 输入的一轮无插桩复测中，巴黎 752.7 ms 达标，返京 1,003.9 ms，超出 3.9 ms。两程各有 240 次在途提交，资源回收检查通过。[修订构建](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-retirement-batches/release.log) · [V34 对照回放](../viewer_verify_output/performance-W2-T-lwmn2r29/measurements.json)

在同一北京斜视地形依赖流上，精确数值键试验的十轮查找中位耗时为 1.153 ms，原字符串键为 10.556 ms；该数字仅衡量整批查找。另一次不透明表面采样器对照按旧、新、新、旧顺序重复绘制，相同的三个画面分别有 968,960 个像素，画面内各次比较差异均为零。第一次实验的单像素差异保留，继续作为合并前复核项。[冻结依赖查找](../viewer_verify_output/web-perf-baseline.5zOtpV/numeric-tracked-patch-keys/lookup-comparison.json) · [重复像素检查](../viewer_verify_output/sampler-repeat-pixels-vee4_3vp/report.json)

### 原地转向期间的细节回退

核对合并包的首轮正式北京斜视轨迹。Blue Marble Direct 热缓存提交了全部 249 个请求航向。途中 479 次绘制中有 247 次使用全部 16 个根片段和 L0 纹理，根方案与其他方案之间相邻帧切换 460 次。天地图 Worker 冷缓存的 479 次绘制中相应为 245 次根方案、456 次切换。独立地形 Direct 热缓存则有 470/477 次根方案。这里按提交给渲染器的方案统计，屏幕上有多少像素保留细节另做逐像素复核。[七个正式组合的逐帧方案统计](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/oblique-first-trial-plans.json)

在已显示的片段仅覆盖上一个视区时，合并包遇到航向变化就回退到根方案。试验提交 `93e04ea` 对相同注视点、距离和俯仰的原地转向保留可重投影的片段，使用新视锥裁剪，并在其下绘制永久根网格。帧管线回归覆盖原地转向、沿轴拉近、跨位置回退和资源回收。试验包 `203d22d1` 已构建，沿途真实覆盖、可见纹理层级、单帧成本及抵达后画质按同一条轨迹复核。[构建记录](../viewer_verify_output/web-perf-baseline.5zOtpV/orbit-projected-detail/release.log)

在空白 WebGL 页上复用全屏被动监听、2 ms 起始相位、60 Hz 原生滚轮和相同浏览器。三个阶段共 185 个可信事件，13 个起步或反向事件中有 6 个在到达窗口前超出 16.67 ms，持续滚动 172 个均按时到达；端到端 P95 分别为 6.7、6.2、6.7 ms，错过下一可绘制帧为零。SDK 的四轮固定相位对照中，两个未通过首次拉近的短预算样本各有三个已超时送达的事件，均另有一个送达时尚在时限内的事件超时。两轮该事件的窗口延迟、等候绘制和绘制时间分别为 5.9 / 0.4 / 12.2 ms 及 16.4 / 0.6 / 3.2 ms。[空白页端到端记录](../viewer_verify_output/wheel-burst-control-f38ns28r/end-to-end.json) · [SDK 逐事件剩余时间](../viewer_verify_output/wheel-gesture-occupancy-thqun1xg/sdk-deadline-slack.json)

精确数值查找键在同条件斜视热缓存堆采样中，将依赖扫描处累计分配从 261.1 MiB 降到 54.4 MiB，全程估算从 1,101.8 MiB 降到 967.0 MiB；带采样的最长单步仍为 6.1 ms。该包通过七项产品用例。另一试验包 `da98b6d4` 的已驻留依赖走紧凑数值页，也通过七项产品用例；无插桩回放 70.5 ms 满收敛，249 个航向全部按下一可绘制帧提交，响应 P95 为 15.9 ms，但最长单步 15.7 ms。两种改动仍需按后台门槛验证。[数值键分配对照](../viewer_verify_output/web-perf-baseline.5zOtpV/numeric-tracked-patch-keys/paired-allocations.json) · [数值键产品回归](../viewer_verify_output/web-product-_ljfjdb0/report.json) · [紧凑页无插桩回放](../viewer_verify_output/performance-W3-T-b_4szeb4/measurements.json) · [紧凑页产品回归](../viewer_verify_output/web-product-vvs7_xgw/report.json)

### 返京回收修订首轮与主线程计时复核

在同一 V34 输入、测试器、硬件浏览器、Worker 冷缓存条件下比较两个包。分批 GPU 回收候选 `6bcf2d05` 返京满收敛为 652.8 ms，对照 `d7e0f6e1` 为 1,003.9 ms。最后 588 个片段从送入绘制管线到提交，由约 728 ms 降至 332 ms；候选这一批启动反而晚约 47 ms。抵达巴黎的收敛分别为 767.0、752.7 ms。两包每程各 240 次不同位置提交，参考视图和拓扑一致，无缺失参考像素，资源均回收。此结果为一次同条件对照。达到 1 秒预算的重复性和完整主线程单帧预算均待验收。该修订包通过七项本地 Web 产品用例。[逐航段对照与回收](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-retirement-batches/first-terrain.json) · [七项产品回归](../viewer_verify_output/web-product-iszeg9k3/report.json)

另一组使用相同 V34 输入，记录 WebGL 回收调用及其物理完成回执。复核探针代码时发现，它转发上传操作时漏传了延迟校验参数，导致这两轮提前调用 GL 校验。以下批次和时间描述该诊断路径，使用产品原有延迟校验的批次数另行复测。对照返京最终批次回收 440 个缓冲区，提交 268 个回收批次，其中 256 个批次仅含一个缓冲区。修订包回收 442 个缓冲区，提交 28 个回收批次，单缓冲批次为零。两轮最终绘制批次耗时分别为 877.3、378.3 ms；计入收敛的无插桩时间沿用上一段。无插桩收敛对照保持独立。[对照物理回执](../viewer_verify_output/flight-gpu-batches-g6evxanw/report.json) · [修订包物理回执](../viewer_verify_output/flight-gpu-batches-s0iskcmp/report.json)

原矩阵的 `mainFrameMs` 来自 `frameClock.tick`，遗漏同一显示周期间由任务调度器独立执行的后台工作。在已有逐任务区间的四轮北京全屏滚轮诊断中，按实际显示帧边界截取从首次可信输入至最后一次画面提交的区间，并合并帧回调、绘制和主线程后台任务的重叠时间。对照包两轮首次拉近的 P95 分别从 2.5、3.8 ms 升至 8.5、9.5 ms，P99 为 13.2、12.6 ms，超过 Worker 的 8 / 12 ms 预算。该计算仍仅覆盖已记录的 SDK 工作。原矩阵的十轮结果可用于比较各已有指标；完整主线程验收须使用能捕获渲染主线程任务的回放，并逐帧核对。[每轮分项和合并值](../viewer_verify_output/wheel-gesture-occupancy-thqun1xg/main-work-per-frame.json) · [旧矩阵停止时的进程核对](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/frame-budget-matrix-retired.json)

在同一北京斜视终点，Direct 和 Worker 分别用普通行与紧凑页完整回放，四次均提交相同 2,097 个片段，取得相同 1,021 个请求标识、保护相同 1,013 个已知片段。紧凑页把 41,281 条普通依赖行降至 2,337 条，另有 38,944 个已驻留标识分 390 页传递。Worker 关闭回执及资源清零均已核对。[四组依赖与拓扑散列](../viewer_verify_output/web-perf-baseline.5zOtpV/packed-resident-requests/dependency-navigation-drained.json)

### 浏览器完整主线程占用与斜视画面对照

首次完整渲染主线程追踪在两端时钟标记间核对实际绘制提交。北京滚轮地形 Worker 冷缓存，对照包首次拉近、返回全球、再次拉近的主线程 P95 分别为 9.10、5.66、6.61 ms，首次超出 8 ms 预算。跨洲地形 Worker 冷缓存，分批回收包 `6bcf2d05` 去、返程 P95 为 14.28、14.23 ms，P99 为 16.03、15.80 ms。返京约四秒内，2,737 个浏览器 DOM 调度任务共占用约 956 ms，其中约 946 ms 为线程 CPU 时间。Worker 回调共占用约 233 ms。当前在相同 V34 输入上交替运行对照和回收包，每包两轮预热、十轮测量。[滚轮追踪](../viewer_verify_output/performance-W1X-T-zbb9tl8m/renderer-tasks.json.gz) · [飞行逐帧占用](../viewer_verify_output/performance-W2-T-92_u1kyd/renderer-frames.json) · [返京任务来源](../viewer_verify_output/performance-W2-T-92_u1kyd/renderer-task-sources-beijing.json) · [交替矩阵配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-complete-main-flight-retirements/matrix.json)

北京 Blue Marble 斜视转向使用相同冻结输入、Direct 热缓存，对照包和重投影包在第 25、75、124、174、224 个航向采样点的实绘眼点一致。对照五处均只显示 L0。修订包四处全部地表像素高于 L0，另一处为 644,598 / 876,090（73.6%）。两包五处均无遗漏地表、无错源像素，终点参考与回收均通过。另一次无掩膜采样的对照中，新旧包分别在落点后 0.3、37.4 ms 首见细节，297.8、295.8 ms 达到 L7 图源上限。两包均提交全部 249 个航向，后台最长单步均为 3.4 ms，高于 2.5 ms 预算。修订包通过七项 Web 产品回归。[对照画面](../viewer_verify_output/flight-coverage-zzkpwdp0/report.json) · [修订画面](../viewer_verify_output/flight-coverage-wx57kv0l/report.json) · [修订包无掩膜回放](../viewer_verify_output/performance-W3-I-1x609ddq/measurements.json) · [产品回归](../viewer_verify_output/web-product-1i0o08ko/report.json)

仅降低飞行选片频率的候选 `416130c5` 在补齐沿途 404 的 V35 地形冷缓存输入中，巴黎和北京分别用 773.6、1,117.2 ms 满收敛，对照为 768.7、999.7 ms。此次返京比对照慢 117.5 ms，超出地形 1 秒预算。后续比较保留这项负结果，优先验证已使返京最终批次加快的 GPU 回收修订。[同输入调度候选](../viewer_verify_output/performance-W2-T-rfiqo_kv/measurements.json) · [对照](../viewer_verify_output/performance-W2-T-0o4v7nuh/measurements.json)

### 单帧后台预算与两种图源的转向结果

候选 `93271990`（提交 `c219e06`）在交互和飞行期间，让同一显示帧内的多个后台调度任务共用 2.5 ms。交互结束后立即恢复完整调度，页面长时间没有 rAF 回调时由有界定时器保证队列能清理。它通过七项 Web 产品用例。与分批回收包 `6bcf2d05` 使用相同 V34 输入、浏览器和页面计时代码的一轮冷缓存飞行中，去、返程渲染主线程 P95 从 14.28、14.23 ms 降至 11.22、11.34 ms；两段 P99 为 15.58、12.45 ms。落点满收敛为 782.9、555.4 ms。返京最忙的 5% 显示帧中，DOM 调度任务平均每帧占用从 7.35 ms 降至 3.29 ms；浏览器开始处理主帧的任务仍平均占用 7.07 ms。继续以原定 Worker P95 8 ms、P99 12 ms 验收。[完整帧记录](../viewer_verify_output/performance-W2-T-_pzg4us6/renderer-frames.json) · [任务分项](../viewer_verify_output/web-perf-baseline.5zOtpV/interactive-frame-work/renderer-occupancy-sources.json) · [产品回归及关闭状态](../viewer_verify_output/web-product-thnayg5x/report.json)

同一候选在 SDK 默认拦截滚轮的北京地形 Worker 冷缓存回放中，首次近景、返回全球和再次近景主线程 P95 为 6.63、5.26、6.44 ms，满收敛为 952.3、151.1、204.3 ms。三段各次输入均已在监听器记录后的下一可绘制帧提交，输入时间戳至提交 P95 分别为 20.4、19.2、6.9 ms。前两段分别有 56/63、59/59 个事件到画布采集点时已超过一帧。独立全屏 Globe 的滚轮策略允许浏览器默认行为，已另行配置相同策略的原生滚轮 A/B，保留取消状态、实际位移、页面位置与缩放校验。[默认绑定回放](../viewer_verify_output/performance-W1X-T-m9gsg1ur/measurements.json) · [全屏测量配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-fullscreen-renderer-wheel-work/matrix.json)

对相同的五个转向航向补做天地图 Worker 冷缓存逐像素比较。对照五处均只有 L0，重投影包五处均保留正确图源的细节，像素数依次为 395,475、244,433、543,464、341,533、568,512；两包均无地表缺口和错源像素。Blue Marble 的另一次无掩膜回放中，对照在 479 次运动提交中有 248 次退回 16 个永久根片段和 L0，修订包 481 次运动提交中的相应次数为零。已将重投影和 GPU 分批回收统一构建为 `5fbf1cbe`，共享核心为 358,012 B，两个场景仍需用此包复核。[天地图对照](../viewer_verify_output/flight-coverage-pz75f2ls/report.json) · [天地图修订](../viewer_verify_output/flight-coverage-yndd0__q/report.json) · [Blue Marble 对照](../viewer_verify_output/performance-W3-I-44mhm1b0/measurements.json) · [Blue Marble 修订](../viewer_verify_output/performance-W3-I-1x609ddq/measurements.json)

飞行矩阵的首个预热在运动前收到两个完全相同的 rAF 时间戳，原解码器将其记为无效。修订 `a4f9835` 按相邻时间戳之间的实际正时长建立显示区间，保留原索引，拒绝倒退或非有限时钟。三个计时回归通过，旧追踪中该次去、返程各有 241 个实绘提交可以核对；两个先前有效的轨迹重算结果一致。该次失败仍保存在原账本，修订后的两轮预热与十轮交替重新计数。[原失败记录](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-complete-main-flight-retirements/runs.jsonl) · [修订后矩阵](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-renderer-intervals-flight-retirements/matrix.json)

### 飞行中浏览器图层合成的同步回读

在 V34 跨洲地形 Worker 冷缓存轨迹上，为交互调度包 `93271990` 增加浏览器图层和 GPU 追踪。两段各 4 秒的运动中，渲染主线程分别执行了 240 次 `GLES2::ReadPixels`。回读位于浏览器主帧的图层更新内，分别累计占用 834、878 ms；其中等待 GPU 命令缓冲区分别占用约 780、819 ms。去、返程浏览器主帧任务总占用约 1,192、1,321 ms，对应线程 CPU 时间约 428、515 ms。此轮在 1280×757、Intel Vulkan WebGL2、无窗口 Chromium 下取得，终点参考与回收通过。使用相同尺寸的空 WebGL 画布及有窗口回放核对显示路径，在分析中保留同步等待计入的完整帧预算。[Chrome 分层计时](../viewer_verify_output/flight-renderer-stages-bqljwu45/begin-main-frame.json) · [同轮参考及回收](../viewer_verify_output/flight-renderer-stages-bqljwu45/report.json)

同包组合验证中，`5fbf1cbe` 通过七项产品用例。斜视 Blue Marble 的 Direct 热缓存一轮全部 249 次航向均赶上下一可绘制帧，P95 响应 0.7 ms，272 ms 到达 L7 图源上限；完整主线程 P95/P99 为 10.53/15.59 ms，后台最长单步 4.5 ms，超过 P99 和单步门槛。将已独立实测的交互帧调度合入同一工作分支，提交 `c34a216` 的发行包为 `41128d37`，核心 358,015 B，发行包重建一致性、平台边界、调度和帧管线回归均通过。其产品回归和三个地形、影像分项从同一包执行。[组合包产品回归](../viewer_verify_output/web-product-7gb7o9n1/report.json) · [斜视完整帧](../viewer_verify_output/performance-W3-I-1emf9p_j/renderer-frames.json) · [三项修订合并包](../viewer_verify_output/web-perf-baseline.5zOtpV/browser-interactive-flight-orbit/release/current/manifest.json)

在保留产品的延迟上传校验后再比较 V34 跨洲地形，每一批都核对原调用参数、校验回执及首次真正引用句柄的成功绘制。对照包返京最终阶段用 161 批回收 161 个缓冲区，分批回收版用 8 批回收 128 个，全部为 16 个一批；阶段耗时分别为 659.5、338.1 ms。这次诊断验证了原产品路径中的批次变化。分批回收版在去程运动中又上传了 443 个 GPU 资源，其中 3 个在抵达后被绘制、440 个全轮都没有被绘制。返程运动中上传的 271 个资源全轮都没有被绘制。两段未被使用的上传合计 25,658,496 B。对照包同样出现 795 个全轮未被绘制的在途上传资源。下一项 SDK 优化可在快速换视区时推迟短命计划的首次 GPU 上传，保留根覆盖、驻留资源的重投影以及抵达后的立即精化；效果以沿途画面、上传量和落点收敛同时核对。[保留延迟校验的对照包](../viewer_verify_output/flight-upload-use-tfcqc03v/report.json) · [保留延迟校验的分批回收包](../viewer_verify_output/flight-upload-use-05ms6zzn/report.json)

全屏 Globe 滚轮对照已取得第一个 A/B 预热。共享后台预算候选首次近景 911 ms 满收敛、输入到提交 P95 15.6 ms、完整主线程 P95 7.0 ms，三个阶段均通过该次计时。对照首次近景 935 ms、17.3 ms、9.6 ms，首次近景未通过，另外两个阶段通过。修订后的飞行矩阵首个 A/B 预热中，对照返京 1,068 ms、分批回收包 604 ms，两者的完整主线程预算仍超限。所有预热都排除在十轮正式分布以外。[全屏滚轮账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-fullscreen-renderer-wheel-work/runs.jsonl) · [跨洲飞行账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-renderer-intervals-flight-retirements/runs.jsonl)

### 桌面硬件合成与飞行上传准入

对同一工作站、浏览器、Intel Vulkan 设备、DPR 1 和 1280×757 的 WebGL2 空画布，连续 160 次 rAF 用颜色和深度清屏。两种模式的可视窗口内部尺寸均为 1280×614，因此这些数值只用于同尺寸显示路径之间的比较。无窗口模式报告 `gpu_compositing=disabled_software`、`webgl=enabled_readback`，完整主线程 P95/P99 为 6.70/8.15 ms。有窗口模式报告两项均 `enabled`，P95/P99 为 0.61/0.75 ms。两次均已关闭浏览器并回收目录。同包 `93271990` 在有窗口的完整 V35 地形飞行中，去、返程 P95 为 6.45、5.97 ms，满收敛 800、533 ms，去程后台单步仍超限。它与前文 V34 无窗口回放使用不同输入，两者只分开报告。[无窗口环境](../viewer_verify_output/compositor-control-tykmabpl/headless/gpu-features.json) · [有窗口环境](../viewer_verify_output/compositor-control-tykmabpl/headed/gpu-features.json) · [有窗口飞行](../viewer_verify_output/performance-W2-T-3r8h_m7s/renderer-frames.json)

一次无窗口 SDK 回放在启动时读到硬件合成已启用，而上述空画布及浏览器阶段追踪都观察到回读。正式测试器 `43fd428` 使用有窗口模式，在真实画布回放后读取 GPU 状态，连同浏览器启动程序一起冻结摘要。统一 SDK 包 `41128d37` 已通过七项本地产品回归。该包的跨洲地形、北京全屏滚轮、Blue Marble 斜视三项已建立正式 A/B 账本。旧无窗口飞行矩阵在等待硬件锁时退出，保留已完成的对照和分批回收各一次预热。[统一包产品用例](../viewer_verify_output/web-product-i8s4anw2/report.json) · [飞行配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-flight-terrain/matrix.json) · [滚轮配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-wheel-terrain/matrix.json) · [斜视配置](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-orbit-blue/matrix.json)

针对在途上传从未被绘制的问题，试验提交 `fea33c8` 在桌面飞行中已有未上屏方案被取代时，让需要新 GPU 资源的后续方案经过一个显示周期的确认。根覆盖和全部资源已驻留的方案可以直接提交；取消会回收等待定时器，到达目标时立即恢复正常准入。帧管线回归覆盖被取代、复用驻留资源、确认到期和飞行结束四种情况。发行包 `64cd6b55` 核心 358,382 B，350 KiB、一致性和重建检查通过。实际节省的上传量、沿途覆盖和落点收敛以同输入硬件 A/B 实测为准。[待比较的发行包](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-upload-admission/release/current/manifest.json)

### 北京天地图滚轮与跨洲地形的桌面回放

北京全屏原生滚轮、天地图影像独立、Worker 冷缓存的有窗口专项回放中，统一候选 `41128d37` 首次拉近在 373.6 ms 出现首个细节，666.1 ms 满收敛。首次拉近、返回全球、再次拉近的输入到提交 P95 为 11.6、8.0、8.3 ms，三段都没有错过下一可绘制帧。首次拉近主线程 P95 为 5.67 ms，P99 为 12.79 ms，超出 12 ms 门槛；另外两段分别在 373.8、377.8 ms 满收敛，通过该轮各项计时。此轮早于正式测试器，不能计入十轮验收。[输入、终点与参考画质](../viewer_verify_output/performance-W1X-I-8rmol4dn/measurements.json) · [逐帧主线程占用](../viewer_verify_output/performance-W1X-I-8rmol4dn/renderer-frames.json)

同一专项包 `93271990` 使用相同 V35 输入、相同跨洲地形 Worker 冷缓存轨迹。有窗口时去、返程主线程 P95 为 6.45、5.97 ms，无窗口时为 10.82、11.68 ms；两种模式去程满收敛均约 800 ms，返程分别为 533、552 ms。有窗口去程最长后台单步仍为 9.8 ms，较 2.5 ms 预算多 7.3 ms。正式桌面验收保留有窗口合成校验和逐帧占用两项。[有窗口完整帧](../viewer_verify_output/performance-W2-T-3r8h_m7s/renderer-frames.json) · [无窗口完整帧](../viewer_verify_output/performance-W2-T-lr48jxvk/renderer-frames.json)

### 统一候选的桌面预热与飞行上传复测

在正式测试器上，`41128d37` 的首次跨洲地形 Worker 冷缓存预热去、返程分别在 766.6、549.4 ms 满收敛，主线程 P95 为 6.42、6.06 ms。去程后台单步为 11.1 ms，返程各项通过。第二次预热两段均通过，满收敛为 799.1、533.0 ms，最长单步降到 2.0、0.9 ms。北京滚轮地形首次预热的近景单步也曾达到 5.6 ms。在两轮对应的完整主线程追踪中，去程与近景各只有一个浏览器 DOM 调度任务长到足以容纳该超时单步。两项任务的墙钟耗时分别为 11.53、5.69 ms，线程 CPU 时间分别为 0.395、0.200 ms。等待期间是否涉及 GPU、操作系统调度或其他同步点，需用单步标记区分。[跨洲账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-flight-terrain/runs.jsonl) · [完整帧任务区间](../viewer_verify_output/web-perf-baseline.5zOtpV/rendering-latency/desktop-warmup-task-attribution.json)

在相同 V35 输入、有窗口模式、硬件及采集代码下，统一候选在去程运动期间产生 1 个始终没有被绘制的 GPU 上传（35,376 B），返程为零；上传确认试验包 `64cd6b55` 两段均为零。两包在落点仍实际上传资源，参考视图、地形拓扑、覆盖及关闭检查均通过。与此同时，两包途中被取消的绘制计划数去、返程分别为 67/85 和 172/223。独立的无插桩同条件回放中，统一候选的两段满收敛为 799.6、533.1 ms，试验包为 816.8、500.2 ms，两包均通过当轮计时。较早 V34 无窗口对照中发现的 711 个无效上传属于不同包和运行环境。当前证据不足以据此替换统一候选。[V35 实际上传及取消](../viewer_verify_output/web-perf-baseline.5zOtpV/flight-upload-admission/paired-physical-use-v35.json) · [统一候选完整帧](../viewer_verify_output/performance-W2-T-62mhqe41/renderer-frames.json) · [试验包完整帧](../viewer_verify_output/performance-W2-T-w1zlyrdq/renderer-frames.json)

Blue Marble 斜视 Direct 热缓存首次预热中，统一候选在落点后 0.3 ms 已显示细节，265.1 ms 达到 L7 上限；航向响应 P95 为 0.8 ms，完整主线程 P99 为 13.87 ms。482 个运动显示帧中有 8 个主线程耗时超过 12 ms，一个帧的 DOM 调度任务累计占用 15.33 ms，另一个帧有 12.41 ms 属于 V8 年轻代回收及增量标记任务。重复调用公开的 `camera.setView()` 不会触发滚轮或内置飞行的交互状态。试验提交 `49b5009` 为连续相机预览共用每帧后台额度，在最后一次预览后 50 ms 到期。单次设定视角与连续预览、无 rAF 恢复的调度测试均通过；发行包 `e44d6db4` 核心 358,067 B，已通过重建一致性和 350 KiB 门槛。[斜视预热账本](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-orbit-blue/runs.jsonl) · [候选包](../viewer_verify_output/web-perf-baseline.5zOtpV/camera-preview-frame-budget/release/current/manifest.json)

连续预览修订的该次斜视回放用相同的 482 个运动显示区间计时。两轮统一候选分别有 8、7 帧的主线程占用超过 12 ms，修订包有 1 帧。修订包主线程 P95 为 2.62 ms，航向调用至提交 P95 为 0.6 ms。落点后 0.2 ms 已有细节，303.7 ms 到达 L7；两轮对照为 265.1、262.3 ms。终点覆盖的 899,149 个像素全为 L7，画面五处参考颜色吻合，GPU、CPU 和在途请求均已释放。修订包该轮到达 L7 比这两轮对照慢约 39–41 ms。[终点画质及清理](../viewer_verify_output/performance-W3-I-v8zldrj5/measurements.json) · [中心和边缘像素](../viewer_verify_output/performance-W3-I-v8zldrj5/reference.json)

北京全屏天地图影像、Worker 冷缓存的前两次正式测试器预热中，`41128d37` 首次近景分别用 402、380 ms 出现细节，693、684 ms 满收敛。第一轮三个阶段均通过该轮计时。第二轮首次近景后台最长单步 3.0 ms，再次近景主线程 P99 为 13.39 ms，两个指标超限。两次预热均排除在正式十轮之外。[北京两图源影像矩阵](../viewer_verify_output/web-perf-baseline.5zOtpV/matrix-desktop-release-wheel-imagery/runs.jsonl)

## 放行条件

工作站已验证两种图源均能在北京滚轮和跨洲飞行后提供当前视区的细节。保留每次实际部署包的摘要、截图和复核结果作对照。在经过校验的冻结轨迹上，两项分组分别达到 1.0 s 后，再对默认联合路线验收 1.5 s、首个可绘制帧响应、冷/热缓存及连续 250 ms 稳定画质。北京滚轮、跨洲飞行和斜视反向各自保存所有失败轮次；任何新增资源、绘制、关闭异常均标入原始结果。[运行与复现](../tests/benchmarks/web_performance/README.md)
