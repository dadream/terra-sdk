# Web v1 发布前性能复验

> 本文保留候选包 `515559cc1f5e` 当时的失败记录。修复后的运行时、逐帧复验和签发结论见[缩远修复与签发复核](SDK_LIGHTWEIGHT_WEB_V1_PULLBACK_20261226.md)。

2026 年 12 月 26 日 · 桌面 Chromium · `feature/lightweight-sdk`

产品功能范围已冻结。用户已确认 `dba873f` 整体人工验收通过。该结论对应运行时 `3853e607240b`，未将它转记为下列新包的人工签收。旧版和新版分别保留[原始对照](../viewer_verify_output/web-v1-review-kp4jmx3v/assessment.md)和[本次证据](../viewer_verify_output/web-v1-convergence-PkAXZUEg/)。签发判定执行[同包复验](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md)及[输入与画质定义](SDK_LIGHTWEIGHT_EVALUATION_SYSTEM.md)。

## 候选包

- Web 版本 `0.1.0`，Wasm ABI 55，Worker 协议 9。发布 ID 为 `515559cc1f5e9f284c00f030e1302619a031f989623632856b8488b9b3fccb96`。独立下载包 SHA-256 为 `8d44b7a5093dbb4d85194ef83e2044a6d7e93e74758506301941f339f921ceee`。
- 三件套 668,134 B，高于 650 KiB 建议值 2,534 B。Wasm 132,826 B，低于 150 KiB 建议值。继续限制 `terra_*` 导出少于 25 个，校验产品页、下载归档与发布清单的一致性。Direct 和 Worker 的 Wasm 读取上限为 180 KiB 与构建时实际文件大小中的较大值。
- 冷启动在根影像已有覆盖时直接请求浅层全景目标。近俯视缩近时，只有实测误差、层级跨度和减少的请求量都满足[约束](SDK_LIGHTWEIGHT_WEB_INTERACTION_PRODUCT_CONTRACT.md#71-缩远产品契约)才采用相邻层级。接近尺度分界时，预取最多四张共享父级，测量后补齐子级。首张与最后一批立即请求绘制，静止时中间批次最多合并 12 张，60 ms 到期主动请求绘制，切换视图或销毁时清理计时器。
- 图片检查、Wasm 几何调用、上传资源索引和任务挑选减少临时分配。高倾角已有覆盖且仍有本地地形工作时，延长中间切面的合并间隔。等待网络时继续使用原有短间隔。保留首次和最终切面的提交条件。
- 按计划限定的六个文件相对 `baseline-dec10-abi54` 净减 2,015 行。本轮将影像需求提取到独立的 [imagery_demand.js](../sdk/js/terrain/imagery_demand.js)，该数字只统计指定的六个文件。

## 构建与产品

[全仓基线](../viewer_verify_output/web-v1-convergence-PkAXZUEg/baseline.log)通过。首次[发布检查](../viewer_verify_output/web-v1-convergence-PkAXZUEg/release.log)在预取断言失败，旧用例固定期待 8 个 L15 请求。保留确定需要细节时的 8 个 L15 请求检查，增加临界尺度 4 个 L14 父级的验证。最终版本通过[轻量核心对照](../viewer_verify_output/web-v1-convergence-PkAXZUEg/core-final.log)和[整套发布检查](../viewer_verify_output/web-v1-convergence-PkAXZUEg/release-final.log)，后者复用基线的 CMake 构建。编译日志未出现 `warning:`。

[产品套件](../viewer_verify_output/web-product-ywnxaaoi/report.json) 42/42，[图源、WebGL 与执行方式](../viewer_verify_output/web-product-k727um93/report.json) 12/12，[像素校准](../viewer_verify_output/web-v1-convergence-PkAXZUEg/pixels/report.json) 78/78。同一发布包的两端缩远目标均为 97 张，使用 L13 和 L14，最大误差 1.2265625 px，重叠数为零。反向放大后均恢复 L17。

## 扩展集性能

采用原始单源 GET、原有场景和时限，打开逐块跟踪。同一工作站串行回放，毫秒数按 Direct / Worker 排列。单轮结果只描述这次运行。[快网](../viewer_verify_output/web-v1-convergence-PkAXZUEg/fast/report.json)原始门禁通过 3/8 个场景、120/128 项。[拟真](../viewer_verify_output/web-v1-convergence-PkAXZUEg/realistic/report.json)通过 0/8 个场景、114/128 项。两档均满足 M3 缓存指标，未放宽超时、画质或内存限制。

| 指标 | 快网 ms | 快网上限 | 拟真 ms | 拟真上限 |
| --- | ---: | ---: | ---: | ---: |
| 冷启动全屏完成 | 1695.2 / 1555.8 | 2500 | 4759.7 / 4863.2 | 4000 |
| 45 km 到 7.4 km 全屏完成 | 462.9 / 516.9 | 1500 | 4636.7 / 4597.8 | 2500 |
| 7.4 km 到 2.5 km 全屏完成 | 376.2 / 389.5 | 1500 | 1708.7 / 1704.0 | 2500 |
| 首次拉平全屏完成 | 1927.2 / 1457.6 | 1800 | 11055.4 / 11085.3 | 3000 |
| 首段缩近最长无可见改善间隔 | 182.1 / 185.2 | 500 | 1055.6 / 1065.1 | 500 |
| 第二段缩近最长无可见改善间隔 | 133.0 / 183.6 | 500 | 433.2 / 416.5 | 500 |

- 两档的 DOM 接收到相机画面提交合计 20/20 达标，最慢 P95 为 6.1 ms。包含浏览器派发的原始时间戳指标每档各 6 项超限。快网 Direct 拉平中 `core-geometry` 单步 3.9 ms，超过 2.5 ms。
- 首段缩近的最终目标从 135 张 L15 减为 27 张 L14 和 52 张 L15，最大误差 1.2393 px。两端均完成 90 张下载（原为 150 张），其中 11 张用于过渡，无完整重复下载。总量由 1,148,727 B 减至 701,919 B，减少 38.9%。首段在最终父级合并后无法从早期子域绑定唯一还原逐像素改善时间，`fixedPose` 标注 `ambiguous-pixel-history`。表中使用原始画面进度门禁，未把诊断区间当作实测改善。
- 首次拉平仍需 288 张目标，手势前命中 61 张，拟真在松手后约 1.5 秒时仍有 16.11% 前景比最终画面至少低一级，0.081% 至少低两级。两端耗时与原先约 11 秒接近。
- 拟真首段缩近的实测传输占用除以 6 路峰值约 3.90 秒，拉平约 9.39 / 9.43 秒。最后一张完成到全屏收敛分别为 56.7 / 35.2 ms 和 34.0 / 60.2 ms。这个估算包含过渡响应和手势中的传输，只刻画当前请求集合与链路，不能当成所有方案的下限。后续需继续检验时限内可获取的有效纹理数量及其覆盖，单独测量真实传输并发，保留单源对照。

## 北京斜视飞行

[第 1 轮](../viewer_verify_output/web-v1-convergence-PkAXZUEg/trace1/report.json)、[第 2 轮](../viewer_verify_output/web-v1-convergence-PkAXZUEg/trace2/report.json)、[第 3 轮](../viewer_verify_output/web-v1-convergence-PkAXZUEg/trace3/report.json)的 Direct 与 Worker 均通过。到站后最慢 942.7 ms，最长单步 2.1 ms，三轮渲染线程预算均通过。浏览器、配置目录和回放服务均已清理。

## 签发判定

**已批准性能例外。缩远画质复核未通过，暂缓签发 `web-product-v1-ready`。** 负责人接受下表列出的计时超限，并指定本包复验缩远期间旧精细纹理残留及闪回作为签发条件。上版人工走查与本包自动复验分别归档。本次计时例外只适用于上述发布 ID 和下载包摘要。沿用包版本 `0.1.0`、ABI 55 与 Worker 协议 9。保留 1.25 px 最终画质、功能正确性、输入响应、资源、B2、下载一致性和清理要求。未签发 `milestone-m3-green`。

具体画质阻断项见下方[真实图源复验](#18766-真实图源复验)。

### 已知性能限制

[首次复核](../viewer_verify_output/web-v1-convergence-PkAXZUEg/verification.md)按原门槛暂缓签发。批准例外后重算[严格报告](../viewer_verify_output/web-v1-signoff-6zqKPMwq/strict.json)，与原文件逐字节相同，SHA-256 为 `8e7bb983039c696d3c14e4deb3306e037106bc4bc6c74e061c6a56a01042ea70`。13 项证据齐全，`automatedChecksPassed=false`，退出码 1。快网 120/128、单源拟真 114/128、在线 111/128，合计 345/384。原集缺键仍按独立对照归档。

| 本版接受的原始超限项 | 数量 | 实测影响 |
| --- | ---: | --- |
| 浏览器输入时间戳至提交 | 18 | 三组各 6 项 P95 为 28.1–41.2 ms，超过 16.7 ms。SDK 从 DOM 接收至提交 30/30 通过，最慢 P95 6.1 ms。 |
| 冷启动、缩近、首次拉平全屏完成 | 13 | 快网 1 项、拟真 6 项、在线 6 项。在线冷启动最长 6.87 秒，首次拉平最长 12.04 秒。松手约 1.5 秒时，在线前景仍有 61.76% / 58.54% 的像素至少落后一级。 |
| 缩近时最长未计入改善的间隔 | 5 | 拟真 2 项、在线 3 项，679.1–1065.1 ms，目标 500 ms。局部更新可能未达到计分条件。 |
| 快网 Direct 拉平的 UX 单步 | 1 | `core-geometry` 3.9 ms，目标 2.5 ms。独立 B2 三轮的硬件单步均达标。 |
| 在线 Direct 首帧和首次改善 | 2 | 1937.6 / 2013 ms，目标 1200 / 2000 ms。 |

保留[单源与八域诊断](../viewer_verify_output/web-v1-feasibility-zhODObBy/analysis.md)。六路传输限制了相同瓦片集合的收敛速度，快网和在线也有波动。验收继续使用单源满收敛计时。八域、请求 P95 和屏幕前景覆盖率均单列，未替换原有成绩。

### 离线精细纹理回归

在泰安 45° 倾角、1920 × 1080 桌面视口，从约 1.61 km 的 L17 精细画面起步。先按[原用例](../viewer_verify_output/web-product-gkgigp1t/report.json)复测 6/6。随后对 18766 所用站点文件执行[增强回归](../viewer_verify_output/web-product-k2rfsv1o/report.json)，Direct 与 Worker 共 6/6 通过。离线扩展集的延迟影像使用原有 179 / 725 ms 两档。用[测试驱动](../tests/web_sdk/interaction_visual_driver.js)按实际 GPU 绘制的可见区域分别检查传入与淡出纹理，保留原有中心覆盖和画质断言。下表只计增强回归。

| 检查 | Direct | Worker |
| --- | ---: | ---: |
| 连续缩远 17.25 格，L17 → L15 → L14 | 144 帧 | 153 帧 |
| 锚点进入 L15 至首次观测 L17 淡出完毕 | 169.0 ms | 156.6 ms |
| 停稳在约 6.79 km 后平移、滚轮放大、倾斜、继续缩远 | 105 帧 | 114 帧 |
| 其中继续缩远的帧数 / 存在纹理混合的帧数 | 92 / 59 | 100 / 70 |
| 停稳后再交互，两路出现 L16 或 L17 的帧数 | 0 | 0 |
| 缩远 21 格的终态瓦片 / 最大误差 | 97 / 1.22461 px | 97 / 1.22461 px |

连续缩远时地面覆盖率均为 100%，旧细节淡出后没有再次出现。停稳再缩远时保留 L15 和 L17 缓存，移走 L14 以覆盖目标未到齐的刷新过程。21 格测试的终态只有 L13 与 L14，纹理区域无重叠，反向放大均恢复 L17。结果适用于上述正常桌面缓存及路径。相邻覆盖全部缺失时，SDK 可短时使用仍可用的细层保底，参见[资源退役用例](../tests/js/progressive_imagery_test.js#L158)。

### 18766 真实图源复验

使用同一包、同一泰安起点与可信鼠标事件，在工作站 18766 回放。每轮先从服务读取三件套与下载归档，与验证清单逐项比对。在线专项沿用增强驱动，移除离线代理的延迟开关。保留以下原始失败，结果不并入历史 42 项产品套件。

- [首轮](../viewer_verify_output/web-v1-signoff-6zqKPMwq/live/report.json)中 Worker 两项通过。Direct 连续缩远前按原用例移走 7 张 L14。锚点在约 2.93 km 切到 L15 时，仍有 69,265 个像素使用传入的 L17。到约 9.73 km 为止，L17 连续残留 21 帧，首末相隔 1,204 ms。最初的 L17 淡出在零基第 7 帧结束，第 25–27 帧又有一部分 L17 进入淡出。期间沿用同一地形切面。由此确认局部精细纹理持续存在。仅凭分层直方图不能认定同一像素曾切粗又闪回。
- Direct 的另一条路径在首次缩远期间未人为清理缓存。约 4.20 km 时同样有 30,753 个 L17 像素。到约 6.79 km 时，锚点采样区有 1,186 / 6,612 个像素暂时比终态低一级。原用例在此处失败。新增第 8 格检查后[回放已存像素记录](../viewer_verify_output/web-v1-signoff-6zqKPMwq/step8.log)，能在前一个位置直接检出 L17。
- [自然缓存对照](../viewer_verify_output/web-v1-signoff-6zqKPMwq/natural/report.json)不移走瓦片。Direct 连续缩远通过，Worker 的锚点进入 L15 时仍有 21,894 个 L16 像素，触发原用例的层级一致性断言。该段 L17 正常淡出，不能把 L16 与 L17 残留混记。两端从首次缩远直接开始平移时，终态为 L14/L15 混合，触发原先针对均一 L15 的断言。
- [再交互专项](../viewer_verify_output/web-v1-signoff-6zqKPMwq/restart/report.json)只用冷启动后首次缩远，停稳 500 ms 后逐项操作。Direct 121 帧、Worker 131 帧，平移、滚轮放大、倾斜和继续缩远时两路均未检出 L16/L17。两端浏览器内的断言通过。该专项省略了完整套件的热缓存往返，外层脚本要求同时提供冷、热两套像素记录，因此报告仍为失败，仅使用逐帧观察结果。

### 复现与判定依据

[纹理选择代码](../sdk/js/imagery/tile_binding_resolver.js#L97)先找目标层，再尝试其直接父层。两者都缺失时，会向更细的层级查找仍可用的纹理。相邻区域的父层覆盖不一致时，旧精细纹理可能持续显示到可替换的层级出现。全局缓存中存在 L15 不保证每个区域都已覆盖。

在[最小对照](../viewer_verify_output/web-v1-signoff-6zqKPMwq/partial-parents.js)中，四个 L17 瓦片位于第 0 行，列号为 0、1、4、5。两侧共用 L13，仅第 1 列 L15 在缓存。第 5 至 15 格的绑定为 `[17,17,15,15]`。仅补齐第 0 列 L15，四格都变为 L15。[逐档结果](../viewer_verify_output/web-v1-signoff-6zqKPMwq/partial-parents.jsonl)复现了局部残留机制。首轮在线样本没有保留每个父层的请求和淘汰历史，尚无法确定触发缺口的具体操作。

加入第 8 格断言后，[离线冷、热缓存及再交互复跑](../viewer_verify_output/web-product-c7_n2edt/report.json)两端通过。[基线首段](../viewer_verify_output/web-v1-signoff-6zqKPMwq/baseline.log)完成 CMake 和原生检查后因默认镜像的旧 Node 无法解析可选链中止。使用工作站 Node 24 镜像[从 Wasm 继续](../viewer_verify_output/web-v1-signoff-6zqKPMwq/baseline-node24.log)，剩余基线全部通过，编译零告警。验证包的 45 个文件和 18766 的三件套、下载摘要一致。测试进程与浏览器容器均已退出，服务保持运行，上游连接为空。

本轮只改动测试和验收文件，无需重新部署。待局部中间层缺失时的旧纹理残留解决后，再核实真实图源下两端的连续缩远、停稳再操作及反向放大恢复 L17，保持 1.25 px 标准。
