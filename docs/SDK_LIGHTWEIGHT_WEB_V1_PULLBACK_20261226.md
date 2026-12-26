# Web v1 缩远修复与签发复核

2026 年 12 月 26 日 · 桌面 Chromium · `feature/lightweight-sdk`

## 签发结论

**签发桌面 Web v1 产品标签 `web-product-v1-ready`，保留已知性能限制。** 负责人批准沿用既有功能走查结论，并在完成缩远复验后接受本次 UX 和 B2 计时超限。最终运行时在 Direct 和 Worker 的离线与实网回放中均未复现旧精细纹理残留或闪回。画质、SDK 收到 DOM 事件后的输入响应、资源、覆盖、下载一致性和清理要求均通过。此决定仅适用于下列发布 ID 和下载包。保留原有门槛，不签发 `milestone-m3-green`。

[严格报告](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/candidate.json)的 `automatedChecksPassed=false`，退出码为 1。13 个证据字段中 12 项为真，`orderedB2` 为假。UX 原始计分为 345/384，B2 为 1/3。[计时例外复核](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/review.json)与原始结果分开保存。完整记录位于本机挂载的 `viewer_verify_output/`，未随 Git 标签分发。

## 版本与修复

- 运行时提交为 `80edeb0`，版本 0.1.0，Wasm ABI 55，Worker 协议 9。三件套为 669,609 B，超过 650 KiB 建议值 4,009 B。Wasm 为 132,826 B。
- 发布 ID 为 `d39f8270c5a27473cc719562e3e34c156cfc0b2707173385ef49c403dfa90fbc`。独立 Web 下载包 SHA-256 为 `4e447ad2157f33e5a880e269b8946b65a775d892729adec4d6e143607966973f`。
- `2158bdc` 修复旧精细层残留、边缘回闪和淘汰后的错误重绑。`e1b30db` 修复父瓦片已缓存时，第一次停顿短暂偏离前景测量层级的问题。冻结地形对照又发现，缩远 21 格后过多保留了热缓存 L14，Direct 的 L13 覆盖率降到 94.45%。`80edeb0` 限制保留范围并增加了单测。[原断言复测](../viewer_verify_output/web-product-tpp81eih/report.json)中，Direct 与 Worker 都用 97 张瓦片，L13 占 98.66%，误差 1.2265625 px。
- [上版记录](SDK_LIGHTWEIGHT_WEB_V1_20261226.md)的人工走查对应 `dba873f`。本次改动的核验方式是自动回放。以下各项使用相同的最终发布包，历史记录另列。

## 缩远问题复验

### 修复范围

- 最高分辨率的地面纹理已在缓存时，原先的补图流程会跳过中间层。现在从实测的同层可见瓦片计算共享的上两级父瓦片，去重补缺。L17 视图会准备 L15，完整的 L16 仍可用于第一段缩远。预算不足、请求失败或图源缺图时，额外准备工作不挤出必需纹理，也不触发降低目标分辨率的重试。滚轮预取先排除已驻留和不可用的父瓦片，每次最多选 4 张。
- 估算阶段优先使用完整的相邻覆盖，防止局部热缓存把细纹理带回新露出的区域。停稳后按 GPU 测量选层。混层切换时保留已经显示且符合当前前景尺度的细节，避免连续切面对同一片地面先降两级再升一级。保留规则只适用于最近一次同层视图及其上两级，跨度更大时直接按当前画面的测量结果选层。仍执行 1.25 px、资源预算和混层请求节省比例检查。
- 瓦片退出缓存时，四象限与细分绘制都沿用原选层规则。内存紧张时直接结束淡变，释放上一张纹理的引用，避免重新选择缓存中最精细的子瓦片。

[渐进选层](../tests/js/progressive_imagery_test.js)覆盖缺失父瓦片、部分与完整 L16、露出边缘、连续缩远、停顿、反向恢复和第五个待补父瓦片。[绑定回归](../tests/js/imagery_residency_pool_test.js)同时检查退役回调、下一帧、替换纹理的淡变和提前释放引用。

### 检验方式

离线套件保留原有图像延迟、首个 L17 清除时限、层级断言和两路像素检查。实网采用真实响应时序。[实网脚本](../viewer_verify_output/web-v1-pullback-T8UA92w5/field/outward_live.py)和[逐帧检查](../viewer_verify_output/web-v1-pullback-T8UA92w5/field/interaction_visual_driver.js)另验合法的相邻混合层级，连续缩远终态只接受 L14 或 L13/L14，平移只接受 L15 或 L14/L15。混层须达到实测目标，地面覆盖至少 99%，中心至少 99.9% 达到较细一级，无错源、无父子重叠。保留停稳、再交互和反向恢复检查。

实网大跨度缩远保留至少 95% 画面为 L13、前景含 L14、最多 110 张目标瓦片和 11 秒的检查。真实地形存在少量远处 L12 时，要求 L12 不足全屏 1%，中心不得有 L12，且 GPU 实测达标。这个补充检查只用于实网对照。先前固定 L13/L14 的实网断言在旧候选包上失败，保留[原始报告](../viewer_verify_output/web-v1-pullback-T8UA92w5/accept/controlled-1/report.json)。仓库离线回归仍严格要求 L13/L14。

### 同包证据

[全仓基线](../viewer_verify_output/web-v1-pullback-T8UA92w5/baseline.log)通过。补充 JS 修复后复用基线 CMake 构建，按原时限和预算完成[整套 SDK 发布检查](../viewer_verify_output/web-v1-pullback-T8UA92w5/release-8c.log)。两份通过日志均未检出编译警告。保留复验过程中出现的两次失败。

- [首次执行](../viewer_verify_output/web-v1-pullback-T8UA92w5/release-8.log)中，2 MiB 固定预算的 Worker 原生影像交接未在 30 秒内完成。用同一份 Wasm 在断网容器中单独执行 [1](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/native-grant-1.log)、[2](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/native-grant-2.log)、[3](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/native-grant-3.log) 三次都通过，后续整套执行中该项均通过。
- [第二次执行](../viewer_verify_output/web-v1-pullback-T8UA92w5/web-release8/lightweight_full_navigation/report.json)的固定 L0 导航在切面交接前被 GPU 准入检查拒绝。该场景不进入缩远保留分支。失败报告没有记录触发的具体预算。独立复测 [1](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/full-navigation-1/report.json)、[2](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/full-navigation-2/report.json)、[3](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/full-navigation-3/report.json) 都通过，几何峰值最高 20,409,120 B。[最终整套执行](../viewer_verify_output/web-v1-pullback-T8UA92w5/web-release8c/lightweight_full_navigation/report.json)中峰值 20,330,208 B，低于 20 MiB 限额。两项间歇失败的原因均未确证。

[产品与独立下载](../viewer_verify_output/web-product-83l8209b/report.json) 42/42，[图源和渲染组合](../viewer_verify_output/web-product-z3srdtvn/report.json) 12/12，[像素校准](../viewer_verify_output/web-v1-pullback-T8UA92w5/web-release8c/lightweight_surface/report.json) 78/78，[本机部署](../viewer_verify_output/web-deployment-rrxo371w/report.json) 6/6。清单中 45 个文件通过哈希检查，[18766 的运行时和下载包](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/service.json)均与验证包一致。本次只更新本机用户服务。

| 回放 | 用例 | 连续缩远帧 | 停稳再操作帧 | 第 8 格起旧 L17 像素 | 停稳再操作时两路 L16/L17 像素 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 离线扩展集 | 6/6 | 316 | 282 | 0 | 0 |
| [18766 受控缓存](../viewer_verify_output/web-v1-pullback-T8UA92w5/field/controlled-2/report.json) | 6/6 | 352 | 249 | 0 | 0 |
| [18766 自然缓存](../viewer_verify_output/web-v1-pullback-T8UA92w5/field/natural-2/report.json) | 4/4 | 325 | 305 | 0 | 0 |

[逐帧汇总](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/frames.json)分别核对 Direct 和 Worker。连续缩远 17.25 格共检查 993 帧，最后一次选取 L17 的采样距离为 2.60 km。到 2.93 km 时锚点已切换到 L15，之后未见 L16/L17 重新选入，L17 淡出结束后没有再出现。冷、热往返和第 1、6、12 格停顿中，可比较像素未检出过细纹理。停稳后分别测试平移、滚轮放大、倾斜、继续缩远，自然缓存额外覆盖首次停稳 500 ms 后再操作。合计检查 836 帧，两路纹理均未检出旧 L16/L17。

实网两端缩远 21 格各用 96 张目标瓦片，实测误差 1.232421875 px，Direct 和 Worker 分别用时 5.25 和 4.37 秒。14,091 个远处 L12 像素占可见地面 0.78%，中心均为 L13/L14。反向放大均恢复 L17。

## B2 北京斜视飞行

[三次连续执行](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/exits.log)均运行 Direct 和 Worker。下表每格按 Direct / Worker 排列，单位为毫秒。原始判定为 1/3 通过，未达到连续三轮通过要求。

| 轮次 | 最大单步，限值 2.5 | 渲染主线程 P99，限值 12 | 到站稳定，限值 1,500 | 原始判定 |
| --- | ---: | ---: | ---: | --- |
| [1](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/trace1/report.json) | 1.7 / 1.1 | 7.43 / 9.50 | 878.0 / 945.4 | 通过 |
| [2](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/trace2/report.json) | 3.7 / 1.1 | 7.24 / 14.05 | 987.2 / 907.4 | Direct 的 `cpu-asset` 单步、Worker 的渲染主线程 P99 超限 |
| [3](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/trace3/report.json) | 2.7 / 2.4 | 8.04 / 14.18 | 871.2 / 1,009.1 | Direct 的 `surface-prepare` 单步、Worker 的渲染主线程 P99 超限 |

[逐轮复核](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/b2-checks.json)检查了冻结输入、运行时哈希、场景参数、三个独立且连续的导航窗口、提交与帧间隔、覆盖、精度和释放。未出现超过 50 ms 的渲染主线程任务。签发只接受 B2 的单步和渲染主线程 P99 计时偏差。调整大跨度选层之前的[两组 B2](../viewer_verify_output/web-v1-pullback-T8UA92w5/final/b2-checks.json)各为 2/3，对应上一个运行时，未与本包合并计分。

## UX 计时限制

[严格报告](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/candidate.json)的 SHA-256 为 `ccf822a02f7bd8ce64918a14553d72572bddce24314ce6072c277a5ed7d14f29`。下表单位为毫秒，每格按 Direct / Worker 排列。保持全屏完成口径、1.25 px 终态误差标准和单源 HTTP/1.1 离线代理。拟真档使用原 6 连接模型、影像 P50 50 ms、P95 1,100 ms、最高注入延迟 2,300 ms。

| 指标 | [快网 121/128](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/extended-fast/report.json) | [拟真 113/128](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/extended-realistic/report.json) | [实网 111/128](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/ux-live/report.json) |
| --- | ---: | ---: | ---: |
| 冷启动全屏完成 | 1,743.3 / 1,361.6 | 4,856.6 / 4,901.1 | 4,329.9 / 2,893.6 |
| 45 km 至 7.4 km 全屏完成 | 543.4 / 594.0 | 4,641.3 / 4,655.8 | 5,373.5 / 5,128.6 |
| 7.4 km 至 2.5 km 全屏完成 | 431.0 / 417.1 | 1,710.2 / 1,709.5 | 2,581.1 / 1,339.5 |
| 首次拉平全屏完成 | 1,549.1 / 1,404.4 | 11,123.7 / 10,967.6 | 11,345.2 / 12,498.3 |
| 首段缩近最长无可见改善间隔 | 184.0 / 202.5 | 1,094.0 / 1,106.5 | 1,193.9 / 1,092.5 |
| 第二段缩近最长无可见改善间隔 | 208.1 / 149.6 | 449.8 / 495.3 | 1,098.9 / 424.2 |

39 个原始超限项按以下范围记录。

- 从浏览器事件时间戳到提交共 18 项，P95 为 27.7 至 35.2 ms，超过 16.7 ms。SDK 从接收 DOM 事件至提交 30/30 通过，最慢 P95 为 5.3 ms。
- 冷启动、缩近、拉平全屏完成共 12 项。拟真和在线各 6 项超限，原目标分别为 4,000、2,500、3,000 ms。
- 缩近最长无改善间隔共 5 项。实网首段缩近至首次改善另有 2 项，Direct 为 1,172.9 ms，Worker 为 1,092.5 ms。按[原统计](../tests/web_sdk/ux_streaming_common.js)首次改善前的等待也计入最长无改善间隔，两项均保留原 500 ms 限值和失败记录，纳入缩近等待的计时例外。
- UX 单步共 2 项，快网 Direct 第二段缩近 3.1 ms，拟真 Direct 拉平 2.6 ms，限值均为 2.5 ms。

[冻结地形产品对照](../viewer_verify_output/web-product-z2ggwuvz/report.json) 42/42，通过全部缩远断言。[冻结快网](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/frozen-fast/report.json) 120/128，[冻结拟真](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/frozen-realistic/report.json) 113/128，单独归档。两档拉平在两端各有两个原采集范围外的地形请求。扩展集没有此缺口。两套地形的离线 LRU、目标实测和输入响应均通过。

[退出与连接检查](../viewer_verify_output/web-v1-pullback-T8UA92w5/recheck/cleanup.log)确认用户服务保持运行，测试进程和浏览器容器为零，上游连接为空。未向 49 服务器部署，未推送远端标签。
