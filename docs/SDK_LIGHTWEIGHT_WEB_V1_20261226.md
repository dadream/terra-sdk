# Web v1 发布前性能复验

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

**暂缓签发 `milestone-m3-green` 和 `web-product-v1-ready`。** 功能、完整发布构建与三轮 B2 均通过。扩展集上的满收敛时间、首段缩近的改善间隔和快网单步仍未达标。原集对照、工作站部署与在线结果另见[本机签发复核](../viewer_verify_output/web-v1-convergence-PkAXZUEg/verification.md)。体积只作建议。保留 18766 作为候选体验入口，正式签发前还需对应版本的人工结论。
