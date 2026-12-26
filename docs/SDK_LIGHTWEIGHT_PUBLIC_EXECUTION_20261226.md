# 轻量 SDK 公开预览实施记录

2026-12-26 · `feature/public-sdk` · 从桌面 Web v1 的 `346d1c8` 开始。本文与[发布计划](SDK_LIGHTWEIGHT_PUBLIC_RELEASE_PLAN.md)配套。记录分为当前候选、前期试验和待验收项。预览包仅供本机验证。

## 候选身份

| 项目 | 结果 |
| --- | --- |
| 轻量发行 ID | `5308adfe9acdc663c914e6f282755a312c58933192bdb55d3fd991b02435f014` |
| Wasm SHA-256 | `bbdd9ad91e72478dbe27f88df23df59edd1e0e870f565c2e04edc4a55858388b`，Web 与小程序相同，与原 Web v1 字节一致 |
| 接口 | SDK 0.1.0 预览，轻量 ABI 55，Worker 协议 9。历史 Native ABI 49 独立回归 |
| Web 原始体积 | 浏览器包 523,736 B、Worker 49,516 B、Wasm 132,826 B。三件套 706,078 B，相对 Web v1 增加 36,469 B，超过 650 KiB 参考值 40,478 B。Wasm 在 150 KiB 内 |
| 小程序 | 压缩 JS 和 Wasm 共 518,929 B，在 512 KiB 参考值内。设备内存另验 |

下文的相对证据路径都以 public 的 `viewer_verify_output/` 为根。通过[工作站启动器](WORKSTATION_TEST_STORAGE.md)访问。工作树外可从 light 的 `viewer_verify_output/public_sdk/` 只读复查。下载包、报告和实测数据不进 Git。

## R0 工程边界

- 主机、Docker 在同一数据盘子目录读写。私有 bind 挂载随进程树退出而释放。保留 light 的旧发行包、构建树和回滚目录。原引导脚本、Web 三件套、下载包及两份冻结输入共七项对照见 `storage.Pl2VFM/frozen.sha256` 和 `boundary-final.122620.log`。
- 将旧 Web 调度、渲染和测量实现及其金样生成器放在[历史对照目录](../tests/reference/README.md)。当前 SDK 和示例只走轻量路径。旧源码与参考 Wasm 仍用于独立回归，完全替代这部分测试前保留它们。
- [轻量核心清单](../sdk/cmake/LightweightSources.cmake)由批处理 Wasm 和独立 Native 目标共用。保持 codec、LOD 和数据格式原样。轻量包以 [sdk/LICENSE](../sdk/LICENSE) 为单一 MIT 文本来源，仓库原许可与第三方文件不变。检查覆盖包内容、依赖和编译边界，未作代码血缘或授权鉴定。
- `baseline-archive.121927.log` 记录 `bash scripts/verify_baseline.sh` 全量通过，保留构建器、服务、viewer、nav3d、Native 及小程序回归，编译日志无 `warning:`。冻结的区域压缩和表面投影金样保持原哈希。

### 全量验证顺序

1. 首轮在 `ff380dbd` 跑完旧模块、Web、打包和隔离重建。站点的行走控制测试手工创建 Viewer 时缺少纹理和宿主配置，补齐后重跑通过。随后在 Firefox 发现单槽解码问题，停止原候选重复验证并清理进程，不把中断算作通过。
2. CMake 的测试枚举曾报已注册用例缺失。改为一次完整读取 CTest 输出，再校验名称和数量，避免 `pipefail` 下匹配程序提前退出。16 个 smoke 测试全部执行并通过。另用端口 18778 复验旧 Planar 对照，见 `public-accept-20261226/planar.log`。
3. 修正版 `release-full.125312.log` 的两项验证共用一次 Wasm 检查。先运行 `RUN_MINIPROGRAM_WASM=0 bash scripts/verify_baseline.sh`，再运行 `SDK_RELEASE_SKIP_BUILD=1 LIGHTWEIGHT_IMAGE_HEADED=1 bash scripts/verify_sdk_release.sh` 复用刚完成的 CMake 构建。发布脚本执行完整的 `verify_miniprogram_wasm.sh`。两项依赖它的基准分别为 `node tests/benchmarks/wasm_execution_test.js`、`node tests/benchmarks/imagery_reference_test.js`。常规独立执行仍使用计划第 8.1 节的完整命令。
4. Chromium 硬件浏览器 `web_sdk_wx/summary.json` 记录八组轻量测试，共 111 项。包括真实图像 4、像素 80、帧管线 8、实时核心 4、导航 4、Viewer 6、Mercator 2、完整回放 3。各组分别核对清理状态。

## R1 使用与拾取

参见[快速上手](public/QUICKSTART.md)和[API](public/API_REFERENCE.md)。浏览器包保留全局入口并增加 ESM、类型和相对资源加载。带地形的 Globe 继续使用已有服务。显式 `terrain: false` 通过本地恒零地形记录走同一网格和生命周期，真实高程查询返回不可用。服务错误不会切换成参考球面。

`pickGround` 使用最近一次提交的相机和几何，通过独立 1×1 深度绘制取最近可见表面。它可区分 Globe、Planar 和参考球面，点击天空和无有效帧返回空。测试覆盖查询不发请求、回投、遮挡、上下文丢失和销毁。WebGL1 既无片元深度扩展又缺打包深度模板时，16 位深度回退仍有远距离遮挡精度风险。

### 外部项目验证

用实际 npm 归档及缓存的依赖离线安装，见 `npm-local/consumers-wx/consumer-report.json`。ESM、IIFE、本地网格、真实 CBDAM 根记录夹具、Vite 7.3.8、Webpack 5.114.4 六组共 16 个用例通过。覆盖 React 19.3.1、Vue 3.5.48、TypeScript 6.0.3 strict、Direct 和 Worker，以及单独的 CDN Wasm。三项故障分别定位到 Wasm 404、ABI 和 Worker 协议错误。Vite 提示较大 JS 分块。临时服务和浏览器均已清理。

同机复跑用下列命令。保持输出目录唯一。首次配置外部构建工具时需要联网安装对应依赖，以下工作站已备有 npm 缓存。

```bash
scripts/with_public_output.sh python3 -B scripts/verify_web_consumers.py \
  --release-dir workspace_old/package/release \
  --output "viewer_verify_output/npm-local/consumers-$(date +%Y%m%d-%H%M%S)" \
  --cache viewer_verify_output/npm-local/npm-cache \
  --browser "$PWD/viewer_verify_output/host_vulkan_chrome.sh"
```

## R2 图源和高纬度

- 公开接口为 XYZ、QuadKey 和宿主提供的 Bing Metadata。Esri 复用 XYZ，顺序为 `z/y/x`。官方 Metadata 工厂以合成响应覆盖异步取消、模板、层级和动态署名。实景 Bing 使用 PowerMap 已有的无标注固定模板。该模板未要求额外令牌，当前环境没有 `BING_MAPS_KEY`，不计作在线发现通过。
- 本机代理只向同源回环客户端开放测试路由。配置、上游密钥与代理规则不随公开包分发。单 GET 保留缺图信号，认证、限流及网络错误单列。新源就绪前保留已显示画面及其署名，缺图只用本源父级。
- 墨卡托按片元映射纬度，按行列交集分段，极冠独立闭合。保留多于四行的正确绘制路径。对齐几何边界时去掉重复的片元裁剪，修复 Firefox 的单像素缺口。Linux Firefox 161 的 WebGL1 Direct 与 WebGL2 Worker 共核验 450,560 个覆盖像素，证据见 `ff-final.XlBGRo/mercator/report/report.json`。
- `mercatorParentOptimization` 为可选项，默认关闭。启用后仍需实测误差满足目标才允许退级。高纬跨行数量只是候选筛选条件。保留无优化、超过四行、超过三行三组原始数据。

### 受控对照

`web_sdk_wx/lightweight_mercator/report.json` 对应当前候选 `5308adfe9acd`。Chromium 的 WebGL1 Direct 与 WebGL2 Worker 各自使用 z6、z18、z22 共 519 个 512 像素源精度探针，最坏偏差 0.04627 源纹素。另查 450,560 个覆盖像素。颜色通道差与源纹素偏差分别记录。

WebGL2 Worker 同一轨迹，每组 30 个视图、冷缓存、合成图源。CPU、GPU 和稳定时间均列 P95。实网数据另列。

| 触发条件 | 请求 | 绘制 P95 | 纹理切换 P95 | 纹理峰值 B | CPU / GPU ms | 稳定 ms | 最坏误差 px |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 关闭 | 1,354 | 369 | 303 | 201,325,824 | 0.30 / 0.277 | 859.8 | 1.240234375 |
| 超过 4 行 | 327 | 122 | 101 | 101,012,436 | 0.20 / 0.252 | 284.3 | 1.240234375 |
| 超过 3 行 | 318 | 122 | 101 | 98,216,244 | 0.20 / 0.250 | 292.7 | 1.240234375 |

三组的覆盖变化和反向层级跳变计数均为零。4 行与 3 行的绘制 P95 一致，暂时保留更保守的 4 行触发条件。仍需相对回归后再决定是否默认开启。

### 实景终态检查

冷启动使用 `--require-ready` 单独要求精度收敛。本机实景依赖外部服务，不能把可见覆盖等同于最终画质。

- `aerial-live-lp989c35` 的 Bing 初始化有 5 次瓦片请求，其中 3 次返回影像、2 次报错，根覆盖未齐。随后按原配置独立请求四个根坐标，各返回 HTTP 200 JPEG，耗时约 2.1–6.0 秒。诊断见 `public-accept-20261226/bing-root-check.json`，保留首次失败。
- `aerial-live-qpsee8uu` 的 Esri 获得当前覆盖及署名，12 次响应返回影像，1 次服务错误，Viewer 报错，未达到终态。两次均释放 Viewer 和临时回环进程，连接归零，三秒观察无新增请求。未把错误归因于特定外部服务。

## R3 前期试验

在开发包 `71571adbbcb6` 上用 `LIGHTWEIGHT_MERCATOR_DISTANCE=1` 依次跑严格、放宽、放宽、严格四轮，见 `lightweight_mercator_20261226_121241/report.json`。超过 60° 后按距离放宽远景误差，近景最坏 1.245117 px，远景从 1.10254 升至 1.56641 px，有 64 个样本超过原目标。绘制调用 P95 仍为 284，目标数从 1,786 增至 1,837，请求从 823 增至 831 和 830。未测设备功耗。该策略仅保留在离线试验中。

用 [L0–L4 离线试验](../tests/benchmarks/lightweight/shallow_availability.js)在同一哈希的 Wasm 上对照 44 个视图。仅预热已有 `patch_not_found` 记录的精确键，不外推后代。对照每组已选切面、目标高程、成功请求和缺失集合，保持 1.25 CSS px 目标。

| 输入与视口 | 冷启动 | 已知同组其他视图负键 | 预知本视图负键的理想上限 |
| --- | ---: | ---: | ---: |
| 全球 40 视图，384×216 | 1,269 | 1,245 | 1,245 |
| 特选南印度洋缺失样本 2 视图，256×160 | 130 | 120 | 112 |
| 北京缩近及斜视 2 视图，640×360 | 712 | 712 | 712 |

数字为模拟传输次数。全球样本降幅约 1.89%，北京样本没有下降。冻结清单未声明可用性，数据不覆盖所有大视口。该实验没有测量网络时延，不支持默认内联掩码或承诺固定加速比例。

### Firefox 受信输入与解码等待

第一轮 Viewer 测试使用了只有 Chromium 驱动能发出的输入序列。补充 geckodriver 受信输入后，实测 WebGL1 的 Direct、Worker 先通过，小程序模拟在首张影像上传后停住。单槽解码器要等上传释放图片，缺少可轮询的 GPU 完成信号时，第二张图片没有后续唤醒。现在仅在存在待上传数据、排队解码、解码槽已满且 GPU 需要阻塞完成时触发释放。浏览器与小程序解码器分别测试有、无可轮询信号的四个组合，只有小程序无信号组合需要一次强制完成。

`ff-final.XlBGRo/` 中 Viewer 6/6、Surface 80/80、Mercator 2/2 通过。受信事件为 60 次滚轮与一次按下，负、正累计位移为 −4,000 和 +2,800。Firefox 161 的高纬三组请求依次为 1,348、315、308，绘制 P95 分别为 369、122、122，最坏误差 1.240234375 px，覆盖变化为零。GPU 计时不可用。采用禁网容器和软件渲染，结果限于该环境。驱动、会话、浏览器、站点和临时配置均已清理。

## R4 平台范围

- R4a 补充六组轻量场景、状态显示和[真机回执格式](../testdata/miniprogram/evidence/README.md)。验证器自测通过。触控合成样本 `aerial-fixture-0ytjoeh5` 在 DPR 1.25 下测得缩放比约 0.7143、锚点偏差小于 0.001 CSS px。Safari、手机 H5、微信开发者工具和 iOS / Android 真机留待对应设备验收，不能据此确认真机 96 MiB 预算。
- R4b 在断网容器中独立构建 `Terra::lightweight`，安装目录重定位后 C 与 C++14 外部消费均通过。24 个 `terra_*` 导出与清单一致。Linux x86_64 静态包 SHA-256 为 `c6e8821b1e6407551608d8c9b0ba445f93f4d9cd230ab7ff8bd7d24c7b29b6c2`。仅作单独预览，默认站点不宣称其他平台已验收。

## R5 发布条件

默认分发目标是轻量源码、Web 下载包和 npm 压缩包。小程序验收后通过 `--with-mini` 单列，历史对照归档用 `--reference` 隔离。公开说明见[文档入口](README.md)。本轮不执行远端发布、打标签、合流、删除工作树或更新上游数据服务。

在禁网容器中只挂载解压后的轻量源码和空构建目录，生成的 Web 目录与实际 Web 归档逐文件一致。当前候选见 `lightweight-source.LtfO6brh/`。独立构建 `build_workspace/package/public-wx-check/` 与正式构建 `build_workspace/package/release/` 的三份归档 SHA-256 完全一致。仓内的完整发行 ID 还覆盖小程序演示，独立源码编译不附带该演示。检查分别核对实际交付目标的文件。

| 默认包 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `terra-sdk-0.1.0-web.tar.gz` | 431,155 | `d1d934d7e8f10b769caf973e8c22412ebfbabb51ef222d2f7d17a370628ab3e4` |
| `terra-sdk-0.1.0-npm.tgz` | 430,231 | `7d934829c51207277b7a988603f64990eb0d2f2dc3cba44256e0f9b4ad65190f` |
| `terra-sdk-0.1.0-source.tar.gz` | 389,362 | `5cf69c3c354f7486415fe4937fd9991ae2d5568f5100674cac0abea52c0a932e` |

严格发布检查使用 `report_web_candidate.py --require-current`。日常相对比较需要独立的 A/A 校准、冻结容差和交替 A/B 样本，输入格式见[基线脚本](../scripts/web_baseline_gate.py)。缺少这些证据时不声明性能零退化，不沿用原 Web v1 的签发例外。

## 交付与回归实测

源码提交 `be4b3da`。完整构建、发布与独立 Wasm 基准的串行执行记录为 `release-full.125312.log`，退出 0，没有编译器 `warning:`。Linux 原桌面参考程序的 XCB 与 Mesa 驱动诊断仍可见，1k builder、viewer、nav3d 的加载和交互断言均通过。未另跑需要外部全量地形仓库的桌面 Globe 回归。测试树始终使用本机数据盘。

| 验证 | 结果 | 报告目录 |
| --- | --- | --- |
| 独立 Web 示例与产品页 | 扩展地形 42/42 | `web-product-z1flbiiq/` |
| 图源、WebGL、执行后端 | 12/12 | `web-product-cwflax5r/` |
| 独立硬件像素 | WebGL1/2 共 80/80 | `public-accept-20261226/pixels/` |
| 独立 Native | 安装后重定位 2/2 | `lightweight-native.C0lj4kRJ/` |
| 18766 交付 | Globe、Planar、两源滚轮及飞行 6/6 | `web-deployment-lr5luxjx/` |

### 本机部署与回退

服务 `terra-sdk-web-local.service` 保持后台运行。用 `public-sdk.conf` 覆盖工作目录及站点重建与启动命令。每次进入私有挂载后再启动 Node。原 unit 保持原样。服务启动后逐项下载比对运行清单、浏览器脚本、Worker、Wasm、Web、npm 与源码包。元数据及 SPDX 指向代码提交。站点为 [18766](http://127.0.0.1:18766/)，[下载目录](http://127.0.0.1:18766/downloads/) 提供三个包。本机实景入口为 [Bing Aerial](http://127.0.0.1:18766/demo/globe/?imagery=bing-aerial) 和 [Esri World Imagery](http://127.0.0.1:18766/demo/globe/?imagery=esri-world-imagery)，均只对回环客户开放。普通 Globe 入口保留 Blue Marble。

`workstation_web/deployment-public-20261226/` 保存当前身份记录和启动覆盖配置。`previous/` 留存原 unit、站点、验证包、Web 归档、服务入口和 73 个文件的校验清单。回退时先验证原文件与 light 的运行输入，再将本次覆盖配置移出用户服务目录，执行 `systemctl --user daemon-reload` 和 `systemctl --user restart terra-sdk-web-local.service`，复核旧包身份和出图。没有改动 49 数据服务。

### B2 连续三轮

`public-accept-20261226/trace1` 到 `trace3` 使用同一冻结输入及修正版运行包。第一轮在服务出图检查完成、释放硬件锁后才启动浏览器。三轮输入核验、执行顺序和清理检查通过。表中数值以毫秒计，每格按 Direct / Worker 排列。

| 轮次 | 单步上限 2.5 | 渲染线程 P95 | 渲染线程 P99 上限 12 | 飞行后稳定上限 1,500 | 严格结果 |
| --- | --- | --- | --- | --- | --- |
| 1 | 1.4 / 1.1 | 5.662 / 5.055 | 11.787 / 14.629 | 962.9 / 902.2 | Worker P99 超限 |
| 2 | 2.7 / 1.2 | 5.379 / 4.999 | 10.915 / 13.772 | 846.9 / 946.5 | Direct 单步和 Worker P99 超限 |
| 3 | 2.5 / 0.8 | 5.164 / 4.790 | 9.217 / 12.452 | 1,020.4 / 938.1 | Worker P99 超限 |

三个回放均无渲染线程长任务。计时通过 0/3，原始退出码全部为 1。与桌面 Web v1 的 1/3 分列。尚无冻结容差与交替样本判断差异来源。

### 影像实测边界

开发期间临时站点上的 `aerial-live-ctud95iy` 完成 Bing → Esri → Bing，`aerial-live-tzq8t33k`、`aerial-live-cft40c3z` 分别完成北京、泰安、68° 高倾角、日界线观察与拾取，回投误差均低于 1 CSS px。这些是覆盖与切换的前期试验。未绑定正式部署身份，不能代替本候选的逐源签收。

本候选 `aerial-live-3p241ifp` 在 18766 用 Bing 冷启动后尝试双向切换。根瓦片有 6 次请求，其中 3 次返回图像，3 次报错，未凑齐根覆盖，停在第一步。Esri 没有被请求。真实服务的两源联动不通过。该次测试 CPU、GPU、请求、解码、图源归零，浏览器已停，代理套接字和待处理请求为零，连续 3 秒无新增请求。

为区分两源的失败原因，在同一 18766 服务逐源运行 `--tour`。每条路线依次经过北京、泰安、68° 高倾角和日界线。分别记录可见覆盖、拾取与精度收敛。

- Bing 的 `aerial-live-m8m0dl2o` 使用 512 次请求上限。四处均可拾取，最大回投误差小于 0.001 CSS px。浏览器退出且临时配置已删除，但首次清理观察窗口结束时代理仍未空闲，故该轮失败。再次检查同一服务，代理已空闲，上游套接字为零，连续三秒无新增请求。
- Esri 的 `aerial-live-f4bvybnm` 使用脚本默认的 192 次请求上限。显示影像和署名，前三处可拾取，随后触发测试客户端请求上限，未完成日界线检查。浏览器和临时配置已清理，三秒观察通过。这一轮不用于比较两源耗时。
- Esri 的 `aerial-live-4gqmfk0k` 将测试上限与 Bing 对齐至 512 次，四处覆盖、署名、拾取和清理均通过，最大回投误差小于 0.001 CSS px。代理收到 30 次影像瓦片请求，返回 1 张图像，另外 29 次取消。最终独立复查确认 18766 服务运行中，上游连接为零，连续三秒无新增请求。

两源各自的 512 次上限测试中，初始帧和四个位置均有署名与可见覆盖，五次采样的 `ready` 均为假。拾取回投只检验几何一致性。两轮均未证明高清影像收敛。

### 网络回放

`public-accept-20261226/` 保存日志、原始退出码与各轮报告。每个网络档位均测冷启动、连续缩近、首次拉平和连续打断，分开统计整场和单项检查。下表顺序为 Direct / Worker，时间单位为毫秒。

| 档位 | 整场 | 单项 | 冷启动达标耗时 | 首次拉平达标耗时 | DOM 到提交最大 P95 |
| --- | --- | --- | --- | --- | --- |
| 扩展快网 | 3/8 | 121/128 | 1,738 / 1,392.7 | 2,242 / 1,525.9 | 5.6 / 4.8 |
| 扩展拟真 | 0/8 | 113/128 | 4,793.2 / 4,912.5 | 11,130.2 / 11,053.1 | 4.4 / 4.2 |
| 18766 实网 | 1/8 | 111/128 | 3,108.2 / 4,114.9 | 13,277.2 / 11,335.4 | 4.1 / 5.0 |

快网的 7 个失败中有 6 个端到端输入 P95 超限，另一个为 Direct 首次拉平超过 1,800 ms。拟真仍有冷启动、缩近、首次拉平、无明显改善的最长间隔和端到端输入超限。两个档位的 SDK DOM 到提交 P95 都在 16.7 ms 内。两个离线档位首次拉平 GPU 总峰值最多 180.70 MiB、几何最多 29.98 MiB。首次拉平地形及影像 L0 峰值均为零。两端混合场景 LRU 检查均通过。

实网仅 Direct 冷启动整场通过。长距离缩近、拉平、端到端输入和部分间隔仍超时，混合打断中一次 Direct 单步为 5.2 ms。实网档位是既有 18766 体验基准，不用它代替 Bing 或 Esri 各自的收敛测试。

### 放行结论

**可在本机使用本预览，暂不签发公开版。** 工程脚本通过。严格 `report_web_candidate.py --require-current` 返回 1，`automatedChecksPassed=false`，原始参数、退出码和结果分别在 `public-accept-20261226/candidate-args.txt`、`candidate.exit` 和 `candidate.json`。同包、产品、下载、部署、图源组合、B2 输入和扩展档位证据完整。三轮 B2 时间条件未过，因此 `orderedB2=false`。原始顺序另以 `ordered_b2(..., require_timing=False)` 校验通过。

本轮两小时内未完成原始 frozen 产品及快网、拟真整套对照，`frozenReference=false`。未完成独立 A/A 容差冻结和多轮 A/B 对照，不能判定相对性能无退化。保留旧运行时作为测试对照，未合入主分支。后续优先补双源实景终态、定位 Worker P99 与拟真拉平等待，再补同包对照、真机证据和人工签收。机外 CI 未运行，开发机的挂载方式不代表托管 runner 已配好。
