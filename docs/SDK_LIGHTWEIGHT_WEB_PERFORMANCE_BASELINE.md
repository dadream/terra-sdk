# 桌面 Web 地形与影像性能基线方案

[12 月 25 日的 R28b 同包测量](SDK_LIGHTWEIGHT_WEB_M3_20261224.md)记录两版地形数据、标准 GET、输入双时钟、前景像素和 B2 各次结果。北京至广州往返使用单独的长途回放数据，结果与 B2 分列。

2026-12-18 的桌面 Web 联合验收单列在 [M3、M4 记录](SDK_LIGHTWEIGHT_WEB_M3_STATUS.md)。其固定场景和网络档位与下文的分项十轮对照分别计分。

保留 `02500e7` 作为功能对照。北京缩放的影像修复通过功能回归后，以修复提交和实际部署包的 SHA-256 建立下一轮的起点。先用同一套输入分别测地形和影像，两条路径都达到各自目标后，再优化产品默认配置下的联合表现。范围为桌面浏览器 Globe。

## 当前桌面 Web 联合验收

按同一份发布清单核对 Wasm ABI 55、Worker 协议 9、发布 ID、Web 三件套和下载包 SHA-256。可运行的 [Web 示例](../examples/browser/README.md) 也在下载包中。修改示例后须重新生成并核对清单。下文的早期实测和 T、I、J 分项实验保留各自的视口、输入、预算与轮数。

记录图源、地形库、实际画布尺寸、浏览器和 GPU。地形的 `terrainDataMaxLevel` 取数据实际最高级，未知时省略。它与影像的 `maximum_level`、`matrix_level_offset` 分开配置。比较同一视图时保留以上设置，分别报告 Direct 和 Worker。

从 2026 年 12 月 26 日起，Web v1 功能范围冻结。三件套 650 KiB、Wasm 150 KiB 仅作体积建议值。查看打包日志及严格报告 `checks.bundle` 的实际字节数与对照标志。超出建议值不会阻断签发。清单、哈希、ABI、协议、导出数和资源预算继续校验。产品回归在旧版 38 项基础上增加缩远连续帧和尺度各两种执行方式，汇总逐项检查用例名称。

### 输入与清晰度

| 观测量 | 起止点和判定 |
| --- | --- |
| 端到端对照 `inputToSubmitP95Ms` | UX 驱动优先使用 `flushToSubmitMs`，从浏览器输入时间戳计至相机变更应用后的首次绘制提交，包含浏览器派发。保留 60 Hz 下 ≤16.7 ms 的原始判定和全部失败样本。SDK 响应按下行的 DOM 到提交单独签收。 |
| 同一批可信输入的分段耗时 | `effectiveDispatchMs` 从输入时间戳到 DOM 监听器。`domToSubmitMs` 从监听器到使用对应相机的提交，须完整匹配输入批次且 P95 ≤16.7 ms。`timestampToSubmitMs` 给出同一批输入的全程耗时。分段 P95 不能相加推算全程 P95。 |
| 其他延迟记录 | 历史 `eventToSubmitMs` 从 DOM 到后续首帧，未逐个匹配相机。`sdkInputToSubmitP95Ms` 来自 SDK 帧协调器。记录驱动回退所用的字段和缺失的输入回执。显示器实际呈现另测。 |
| 拉平与打断 | 分开记录地平线首细节、前景像素和全屏满收敛。用 [前景统计](../scripts/report_web_tilt_detail.py) 对比松手后 500、1500、3000 ms 与稳定画面，优先读取 `sameScreen` 的逐像素差值和实际采样时刻。旧报告的直方图只有下界，零值仍可能有局部模糊。GL 验证期间跳过的读回标记缺测。混合打断分别核对全程 `progressiveSteps` 和末次输入后固定视角的 `fixedPoseProgressiveSteps`。 |

字段定义见 [输入分析](../tests/web_sdk/ux_streaming_common.js) 和 [回放驱动](../tests/web_sdk/ux_streaming_driver.js)。同时报告终态所需下载字节、取消和重复请求、最后回包到绘制的耗时，以及 CPU、GPU、几何、纹理与 Wasm 的峰值。流式体验、B2 和历史分项各自使用对应的门槛。

### 离线复测

从仓库根目录运行。以下路径对应已构建的工作站站点和验证包，使用其他候选时同时指定匹配的站点及 SDK 目录。硬件浏览器用例串行运行，每次保留新的输出目录。循环中逐轮检查各自的报告和退出码。

```bash
mountpoint -q viewer_verify_output && ls -A viewer_verify_output >/dev/null || exit 1
export WEB_SDK_BROWSER_BIN="$PWD/viewer_verify_output/host_vulkan_chrome.sh"
SITE="${TERRA_PRODUCT_SITE_OUTPUT:-$PWD/viewer_verify_output/build_workspace/site}"
SDK="$PWD/viewer_verify_output/lightweight_batch/verified-release"
BIN="$PWD/workspace_old/build/cmake"
OUT=$(mktemp -d "$PWD/viewer_verify_output/web-accept-XXXXXXXX")

(
  unset LIGHTWEIGHT_TERRAIN_INPUTS LIGHTWEIGHT_FRAME_PIPELINE LIGHTWEIGHT_CORE_WORKER
  unset LIGHTWEIGHT_NAVIGATION LIGHTWEIGHT_PUBLIC_VIEWER LIGHTWEIGHT_FULL_REPLAY LIGHTWEIGHT_FROZEN_NAVIGATION
  LIGHTWEIGHT_SURFACE_HEADED=1 LIGHTWEIGHT_OUTPUT_DIR="$OUT/pixels" bash scripts/verify_lightweight_surface.sh
)
python3 -B scripts/verify_web_product.py --site "$SITE" --native-bin "$BIN" --browser "$WEB_SDK_BROWSER_BIN" --suite modes
for fixture in frozen extended; do
  python3 -B scripts/verify_web_product.py --site "$SITE" --native-bin "$BIN" \
    --browser "$WEB_SDK_BROWSER_BIN" --suite all --terrain-fixture "$fixture"
  for profile in fast realistic; do
    TERRA_UX_TRACE_TILES=1 python3 -B scripts/verify_web_ux_benchmark.py --site "$SITE" --native-bin "$BIN" \
      --browser "$WEB_SDK_BROWSER_BIN" --network-profile "$profile" --execution both \
      --terrain-fixture "$fixture" --output-dir "$OUT/$fixture/$profile"
  done
done
```

像素校准用当前源码构建独立渲染用例，核对 WebGL1/2 共 78 项。产品套件从下载包启动独立示例，`all` 跑 42 项，另用 `modes` 核对 12 个图源、执行后端和 WebGL 组合。产品脚本打印各自的证据目录。`fast` 和 `realistic` 都运行四个场景、两种执行后端，逐项检查 `harnessPassed`、`gatesPassed`、脚本退出码与清理记录。

原集 `frozen` 有 9,457 条记录。加入[首版补充集](../testdata/benchmarks/taian-interaction-20261224/README.md)得到 9,461 条。当前桌面 Web 验收使用原集与[第二版补充集](../testdata/benchmarks/taian-interaction-20261224-r2/README.md)合并后的 `extended`，共 9,462 条。用 `terrainFixture` 核对地形数据版本，用 `fixtureKnownMatches` 与 200、404 的响应总数核对回放覆盖。`supplementMatches` 列出每个用例实际匹配到的补充记录。列表为空表示该用例没有触发这些键。扩展集出现未采集键、响应不匹配或代理错误时，当前证据不完整。

对照组也须用同包跑完 42 个产品用例和两档各 8 个 UX 场景。产品回放使用 `frozen` 时，如果已核实的缺键触发 503 且用例已清理，脚本会继续其余用例，保留失败状态并以非零码退出。汇总只将这类缺键计作已完成对照，原始通过数照实记录。未关联到补充集的缺键、运行异常、清理失败或版本不一致均阻断完整对照。

默认离线回放走单源 GET。工作站可选的同源代理用 `--local-gateway` 单独对照。多域 GET 可在独立输出目录加 `--imagery-origins 8`，只在本机临时响应中配置 8 个端口、48 个影像并发和每片 128 KiB 的硬上限。此配置属于诊断，报告标记 `releaseAcceptance=false`，与代理及在线模式互斥。产品接入标准 TMS 或 WMTS 时按服务能力选择单域 HTTP/2 或多子域，按所有图源保证的响应上界设置 `maximumTileBytes`。逐组保留原有画质和满收敛判定。

混合打断保留回放驱动的缓存命中率 ≥20% 和淘汰数 ≤100 两项原始判定。汇总的 `m3Lru` 另按[产品化计划 M3](SDK_LIGHTWEIGHT_PRODUCTIZATION_PLAN.md#3-master-kpi-progression-scorecard-baseline--m5)逐端检查命中率 ≥30%、淘汰数 ≤60。命中率按操作期间的命中数除以命中数与淘汰数之和计算。分母为零、缺少计数或比率不一致时标记缺测。`--require-current` 要求扩展集两档离线回放都达到 M3 目标。

B2 用冻结的[北京斜视飞行](../testdata/benchmarks/beijing-oblique-flight-v1.json)和同一验证包连续测三轮。每轮均须 Direct、Worker 通过，核对两端抵达后 1.5 s、后台原子步 2.5 ms 和渲染主线程追踪。保留每轮的 `site/`、时钟和追踪文件。汇总核对 4,882 条合并地形的索引与载荷哈希、原地形指纹、场景、驱动和三件套，并通过浏览器导航标识与时钟确认三次独立回放。是否漏报中间轮次仍需核对运行日志。采集、仅地形和额外分配采样单独归档。

```bash
(
  unset LIGHTWEIGHT_B2_ACQUIRE LIGHTWEIGHT_B2_TERRAIN_ONLY LIGHTWEIGHT_B2_OBSERVE_MS
  unset LIGHTWEIGHT_B2_RELEASE_SOURCE LIGHTWEIGHT_B2_TILE_AUDIT LIGHTWEIGHT_B2_COLD_TRACE
  unset TERRA_PROFILE_RENDERER_ALLOCATIONS TERRA_TRACE_RENDERER_GC LIGHTWEIGHT_FRAME_PIPELINE
  for i in 1 2 3; do
    LIGHTWEIGHT_FROZEN_NAVIGATION="$PWD/viewer_verify_output/baseline/20261126-b1-navigation-oblique" \
    LIGHTWEIGHT_B2_RECORDS="$PWD/viewer_verify_output/candidate-b2.pcZIZo/suite/records.json" \
    LIGHTWEIGHT_TEST_RELEASE="$SDK" LIGHTWEIGHT_TEST_TIMEOUT=200 LIGHTWEIGHT_B2_HEADED=1 LIGHTWEIGHT_B2_RENDERER_TRACE=1 \
    LIGHTWEIGHT_OUTPUT_DIR="$OUT/trace$i" bash scripts/verify_lightweight_surface.sh
  done
)
```

### 工作站 18766 签收

当前 Web v1 运行时为 `d39f8270c5a2`。[缩远修复与签发复核](SDK_LIGHTWEIGHT_WEB_V1_PULLBACK_20261226.md)记录该包两种缓存状态下的逐帧结果、独立下载摘要和负责人接受的 UX、B2 计时限制。下列常规验收标准保持不变。

2026 年 12 月 26 日，负责人批准桌面 Web v1 发布包 `515559cc1f5e` 按[本版签发条件](SDK_LIGHTWEIGHT_WEB_V1_20261226.md#签发判定)复核。沿用上一版的功能走查结论，本包补验精细到粗的连续缩远、停稳再操作和反向放大。分别记录人工走查所用版本、本包自动复测和批准的计时例外。以下常规流程及全量报告继续保留。

同一验证包部署到本机后台服务后顺序执行以下两项。`--deployed` 固定读取 `viewer_verify_output/lightweight_batch/verified-release/manifest.json`，核对站点、下载归档和六个在线用例。`--live-18766` 使用真实服务回放，单列网络波动、错误与清理结果。结束时所有测试创建的浏览器和配置目录须释放，服务保持运行，`upstreamSockets` 为空。

```bash
python3 -B scripts/verify_web_product.py --browser "$WEB_SDK_BROWSER_BIN" --deployed
TERRA_UX_TRACE_TILES=1 python3 -B scripts/verify_web_ux_benchmark.py --browser "$WEB_SDK_BROWSER_BIN" \
  --live-18766 --execution both --output-dir "$OUT/live"
```

将各次脚本打印的报告目录分别记为 `PRODUCT`、`FROZEN_PRODUCT`、`MODES`、`DEPLOYED`。在同一验收工作目录执行严格汇总。

```bash
python3 -B scripts/report_web_candidate.py --require-current --release "$SDK" \
  --product "$PRODUCT" --modes "$MODES" --deployed "$DEPLOYED" --live "$OUT/live" \
  --fast "$OUT/extended/fast" --realistic "$OUT/extended/realistic" \
  --b2 "$OUT/trace1" --b2 "$OUT/trace2" --b2 "$OUT/trace3" \
  --frozen-product "$FROZEN_PRODUCT" --frozen-fast "$OUT/frozen/fast" \
  --frozen-realistic "$OUT/frozen/realistic" > "$OUT/candidate.json"
```

`frozenReference` 单列原集，`checks` 保留扩展集与在线原始门禁。严格汇总仍对原始端到端超限返回非零码。SDK 处理时间、浏览器派发、传输区间、实际画面进度需分别判断。核对 B2 原始日志、像素校准、编译基线及人工签收后才能决定是否打标。

最后由验收人在 [18766 球面演示](http://127.0.0.1:18766/demo/globe/?imagery=tianditu-img-c) 实际操作北京、泰安深缩放与反向缩远、平移、拉平至 78°、整圈旋转、拉回、换源及快速打断。记录包 ID、视角、图源、等待时间、局部模糊或画面回退及能否立即打断。自动报告和人工结论分别归档，缺少人工结论时保留待签收状态。

## 已知起点

| 证据 | 实测 | 用于判断 |
| --- | --- | --- |
| 首版包 `8cfaad72…`，飞至北京，距离 14 km | 45 s 观察结束时，已绘制地形版本与目标均为 162，可见影像全部为 L0，根纹理共 2 张 | 复现地形更新后影像停留在概览的故障。[原始轨迹](../viewer_verify_output/imagery-diagnosis.KY7g4b/trace.json) |
| 修复包复测相同北京飞行与上游 | 观察结束时已绘制版本与目标均为 163，可见绑定包括 L7 和 L0；最大影像误差上界仍为 67.09 px | 已恢复细节更新，当前仍有祖先回退和画质差距。需在分项基线中记录各层级可见面积与实际误差。[复测轨迹](../viewer_verify_output/imagery-flight-fixed-erk00rov/trace.json) |
| 早期 `703dc82` 硬件浏览器 | 输入到提交 P95 为 30.0 ms；B2 在固定画质与预算下未达标；B1 对照 Direct 和 Worker 分别用 23.067 s 和 19.782 s 收敛 | 提供历史量级。当前修复版的分项基线须重新采集。[配置与原报告](SDK_LIGHTWEIGHT_V1_RELEASE_TARGET.md#51-固定画质与交互性能) |
| 首版真实上游，北京滚轮放大至约 17 km | 停手后首次观察到当前画面有 L4 以上细节且渐变完成，Blue Marble 为 13.10 s（L7），天地图为 16.42 s（L12）。各一次 | 说明旧版也可能在长时间等待后更新。Blue Marble 的源上限为 L7，天地图的内部层级上限为 L17。[Blue Marble](../viewer_verify_output/wheel-before-14eq3agk/wheel-blue-marble/case.json) · [天地图](../viewer_verify_output/wheel-before-14eq3agk/wheel-tianditu/case.json) · [图源定义](../sdk/js/imagery/terra_imagery_profiles.js) |
| 修复包 `3f40235e…`，同一滚轮操作，受控本地输入 | 在真实中间地形绘制后暂缓下一次地形细化，两图源仍分别在停手后 1.46 s、1.70 s 显示 L7、L10，北京中心实际像素与各自标记一致。各一次 | 只在 L4 及以上绘制图源专属地理标记，检出根纹理放大、错图源和错位采样。此处时长用于定位现象；分项性能基线按下文重复采集。[双图源报告](../viewer_verify_output/web-product-oelprn66/report.json) · [滚轮驱动](../tests/web_sdk/imagery_wheel_driver.js) |
| 本机 18766 已部署 `5d101c4`，真实上游，北京滚轮至约 17 km | 同一观察口径下，Blue Marble 为 2.58 s（L7，地形仍在细化），天地图为 14.13 s（L12）。两个用例退出后 CPU/GPU 受管字节与物理在途请求均为零。各一次 | 天地图的当前视图地形已提交后，画面仍保持 L0 约 11.5 s 才观察到 L12。优先在 I 组拆分每批选片、逐片请求、解码与整批提交的耗时，再确定优化点。[部署与逐次采样](../viewer_verify_output/web-deployment-a78dlyb6/report.json) |

在相同的地形等待条件下回放首版包，30 s 后北京可见绑定仍全部为 L0；相机与已绘制地形版本均为 19。这项反向验证使滚轮回归可以发现“影像需等地形终态”的退化。[旧包结果](../viewer_verify_output/web-product-tuuzn1xg/wheel-blue-marble/case.json)

## 共用实验条件

- 主测工作站硬件 WebGL2、60 Hz、`1280×757` 绘图区、DPR 1。记录 CPU、GPU、驱动、浏览器版本、后端、提交、包哈希和资源包哈希。Direct、Worker 各自出表，保留 WebGL1 功能回归。
- W1X 固定北京中心，用原生滚轮回放连续缩放、反向、停手和二次放大，覆盖全球到近地及回程。冻结输入包、相机距离和实际画布尺寸。长距离飞行主验收用 W2G 北京至广州往返，去、返程各 4 秒，两端相机距离 14 km。先用冻结的实取响应和参考画面核对两端覆盖及各图源可达精度，再计入性能验收。W2 北京至巴黎往返保留为跨洲压力对照，按各自路线统计。W3 复用北京斜视反向轨迹，在同一参考画质下核对。泰安已有轨迹作为另一地形样本。[京广参考与实测](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_RESULTS.md#当前判断) · [北京 B2](../testdata/benchmarks/beijing-oblique-reverse-v1.json) · [泰安缩放](../testdata/benchmarks/taian-rapid-zoom-v1.json)
- 地形和影像目标均为 1.25 px。桌面 Web 工作树默认受管预算为 416 MiB，其中 CPU 184 MiB、共享 GPU 200 MiB、帧缓冲 32 MiB。384 MiB 档用于容量压力对照。每轮锁定参考配置、相机、FOV、可见性和各池配额，分项试验将另一条路径的配额留空。测得持续触顶、反复驱逐或切面因容量停住时，按 CPU、输入暂存、几何、纹理和共享 GPU 实际压力校准桌面配额。候选与原档在相同输入、轨迹和画质下配对。正式 T、I、J 使用发行清单中签名的配额核对实际峰值。动态画质另列。
- 冻结合法可回放的数据，包括细节不同的多级影像、两地高程、字节摘要和已知缺失响应。先以相同本地响应条件比较，再单列固定 RTT、带宽的压力组及真实上游抽查。区分有数据的目标区、数据上限和暂时传输失败。
- 先用参考数据标出每个终点对每个图源所需的层级。北京近地场景若超过 Blue Marble 的 L7，上限压力组记录到达 L7 的耗时、覆盖和剩余误差；另设 Blue Marble 可满足 1.25 px 的终点做满收敛验收。天地图用同一近地视图在其数据有效范围内验收。两个图源的对照选择双方均可达到参考精度的视图。
- 每一组按“模式 × 路线 × 图源（适用时）× 冷/热缓存”独立统计。环境预热两轮后，各测十轮；冷组每次清空浏览器 HTTP 与 SDK 缓存，热组先完整回放一次相同路线再计时。A/B 交替运行并保存所有超时和慢样本。主测不并行运行其他 GPU 用例。记录每轮帧数、有效输入数、P50/P95/P99、最差轮及运行间中位数的变异系数；主要耗时指标变异系数超过 10% 时先排查噪声再冻结基线。

## 三组测量与验收

下表为拟定门槛。第一轮产生分项实测值，并记录与门槛的差距。1.0 s 是地形和影像各自的工程预算；联合模式两条流水线可并行，必须独立实测 1.5 s。

| 组别 | 固定什么、测什么 | 拟定达标条件（受控数据） |
| --- | --- | --- |
| T 地形 | 影像固定成常驻的同尺寸 L0 纹理；正常运行地形取数、解码、选择、网格、上传、绘制。记录期望及实绘版本、每阶段队列/耗时、精度、接缝、覆盖与内存。 | 停手或相机抵达后 ≤1.0 s，当前可见地形达到 1.25 px，参考拓扑/边界一致且无洞。交互满足下述公共帧门槛。 |
| I 影像 | 从参考地形预录各相机位置的有效几何、锚点、UV、可见性与投影度量，计时前准备好；随轨迹切换这些几何。运行真实选瓦片、缓存、请求、解码、上传、回退、渐变及绘制。分别运行 Blue Marble 和天地图的可回放样本。 | 冷缓存新视区有覆盖时，首批高于概览的正确细节 ≤500 ms，热缓存 ≤250 ms；≤1.0 s 可见影像达到 1.25 px。核对北京中心和边缘参考像素、使用的源版本和实际纹理绑定。 |
| J 联合 | 卸下测试夹具，使用公开 Web 入口、真实两条流水线、相同轨迹、相同预算；额外执行空缓存直飞、半途反向和换源后缩放。 | 全程有覆盖；停手或抵达后 ≤1.5 s，两项 1.25 px 同时满足；运动中保持下述一帧响应与长任务门槛。换源后首个已提交的新源视图只能使用新源的纹理。 |

空缓存直飞单独记录 `flyTo` 请求、首个有效地表提交、实际运动开始和抵达。实际运动开始时须已有地表覆盖。请求至地表提交的等待、实际飞行时长、抵达至满收敛分别报告，并核对航程中每次提交的覆盖。

**一帧响应。** 从浏览器可信输入事件的时间戳开始，到第一帧使用新相机并成功提交绘制为止。记录输入序号、目标相机版本、rAF 序号、提交及可取得的浏览器呈现时间。合并在同一帧的输入按最新相机验证，并保留每个事件的延迟。要求可绘制的下一帧反映该帧截止前的输入，60 Hz 下 `inputToSubmit` P95 ≤16.7 ms；另外报告跨帧次数、最慢输入和跳帧。显示器物理呈现延迟单列。交互与飞行期主线程单帧工作 P95 ≤8 ms（Direct ≤12 ms）、P99 ≤12 ms，>50 ms 长任务为 0，常规后台原子步 ≤2.5 ms。

桌面主测使用有窗口 Chromium。每轮完成画布回放后读取该浏览器的 GPU 功能状态，硬件合成和 WebGL 均须为 `enabled`。浏览器启动程序、导航场景和测量脚本一起计入测试器摘要。单独保存无窗口或软件合成的压力测量。

主线程单帧工作按浏览器渲染主线程的占用时间统计。用页面时钟标记对齐浏览器追踪，按实际相邻 rAF 边界截取任务区间并合并重叠部分。滚轮从首个可信输入计到最后一次对应提交，飞行和转向从运动开始计到抵达。同步等待也占用这一线程，线程 CPU 时间另列用于归因。保存逐帧分布和绘制提交对应关系。缺少有效追踪的轮次保留已测指标，完整帧预算验收记为未验证。

**满收敛。** 起点为最后一次输入或飞行动画抵达目标相机的时刻。从此刻开始计时，首次渲染出匹配当前视图、达到参考精度且无可见缺口的画面为终点；再连续观察 250 ms，确认没有回退、旧源、未完成的渐变或迟到的旧视图覆盖。记录首次达标的时间。队列清空、HTTP 200、发生绘制或全覆盖的模糊祖先均不能单独证明收敛。已知缺瓦片、源最大层级或配额造成的极限记录为 `limited` 并单列实际误差；在有数据的标准路线误入该状态即失败。每轮都要通过画质、覆盖、长任务和时限判定。

回放工具录制和封存 HTTP 输入，分开运行 T、I、J 并输出实际绘制与输入时间线。主工作树支持 W1X、W2G 和 W3 的独立验收矩阵、W2GB 的 Blue Marble 1.25 px 独立影像验收，以及 W2 的跨洲压力回放。W2GB 两端视距为 1,200 km、倾角为 30°，单独核对参考像素，纳入 Direct、Worker 和冷、热缓存验收。矩阵按包、测试器、冻结输入和轨迹摘要核对每轮结果。[运行方法与数据格式](../tests/benchmarks/web_performance/README.md) · [分项实测与未通过项](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_RESULTS.md)

## 实施顺序与交付

1. **冻结可复测的基线。** 固定 W1X、W2G、W3 的轨迹及资源清单，用同一时钟关联事件、视图、地形提交、影像绑定和绘制。先在修复版测 T、I、J 三组并留存原始记录，J 此时仅作对照。为同一视图保存参考图、地形拓扑摘要、可见最大 SSE 和影像覆盖分布。现有 B2 入口为 `verify_lightweight_surface.sh`，要显式设置 `WEB_SDK_BROWSER_BIN`、`LIGHTWEIGHT_FROZEN_NAVIGATION` 和 `LIGHTWEIGHT_B2_RECORDS`。[B2 驱动](../tests/web_sdk/lightweight_b2_test.js) · [复测脚本](../scripts/verify_lightweight_surface.sh)
2. **分别优化 T 和 I。** T 按等待记录、Wasm 运算、网格准备和 GPU 交接拆账，优先处理实测最长环节。I 分别统计下载字节/并发、解码、上传、旧工作取消、已绘制瓦片与祖先覆盖；据实选择请求优先级、保留祖先或逐批提交细节。每次变更使用同一输入做前后对照，分别提交分项结果。
3. **两组通过后优化 J。** 对齐 T/I/J 同一帧，查找共享主线程、传输、上传、内存保留及交换阶段的争用。候选策略包括给下一帧相机提交预留时间、在帧间拆分后台工作、按可见误差分配上传配额及按航线预取终点。每次联合调整回跑 T 和 I，再跑 J。
4. **冻结交付。** 每个格子保存原始时间线、冷/热条件、参考与实际截图、失败原因、资源池峰值及销毁后计数。表中逐项报告“对照值 / 当前值 / 目标 / 通过轮数”。硬件 GPU 查询失效或浏览器缺少呈现时间时标记缺测，保留可测的提交与 CPU 数据。最后在本机 18766 对两个真实图源回放北京滚轮与长距离飞行，关闭测试浏览器并核验连接清理。

### 当前分项实验

- **T，北京首次近景。** 对同一批已发现的地形记录，比较现有的逐对提交与“中间各对继续处理输入和高程，最后一对再更新拓扑和优先级”。在内存回放中，两组都读了 554 个记录，终点的可见几何摘要一致；两次对照用 471、491 ms，两次实验用 361、335 ms。这是数值内核与主机调度耗时。浏览器试验还需计入真实 Worker 消息、网格、上传、绘制，复核全部中间覆盖、可取消性、后台原子耗时和 1.0 s 达标轮数。[数值分项原始记录](../viewer_verify_output/web-perf-baseline.5zOtpV/wheel-native-batch-experiment.json)
- **I，北京大倾角。** 对照保守选片与已验证的像素可见性参考。先在固定几何、固定相机上验证能否按参考选片并在预算内提交，再测运行时获得可见性结果的代价。若采用 GPU 反馈，按相机、地形版本和图源绑定结果，把反馈缓冲与读回同时计入配额；延迟结果只对原视图有效。单独验证 `(1249, 68)` 的超标像素，确认局部锚点或采样足迹能覆盖该像素。将该坐标用于回归，同时用跨洲落点、视角反向及完整画面对实现做独立核对。[可见象限、纹理与像素误差](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_RESULTS.md#离线影像与换源复验)
- **交互。** 同时报告事件产生到浏览器派发、派发到使用新相机绘制的时长，以及错过的可绘制帧数。在早期地形回放的全球回程中，事件派发 P95 已达 17.3 ms，派发到提交 P95 为 0.7 ms。给后台慢操作记录任务来源，用同一原生滚轮复核主线程与输入门槛。带额外栈采样的运行单列为诊断。[回程原始事件](../viewer_verify_output/performance-W1X-T-y0413ca9/measurements.json)

北京斜视可先做一个完全保留地形顶点和索引的影像试验。超标像素属于天地图 L10 瓦片 `1690/276`，其四张 L11 子片已从工作站数据代理实取并解码，均为 256 × 256 JPEG。将四张子片拼成同地理范围的 512 × 512 纹理，可在同一 UV 上将该像素的理论误差从 1.2654 px 降至约 0.633 px。完整 RGBA8 mip 链为 1,398,100 B，保留原父片时，冻结可见集的几何和纹理估算共 128,845,724 B。I 组应核对半像素边界、四个子片的方向、接缝、实际提交的像素、解码及交接峰值。仅在覆盖等价并实际通过计时后，才考虑作为可复用的运行时策略。[单像素定位](../viewer_verify_output/web-perf-baseline.5zOtpV/b2-visible-pixel-tiles.json) · [父片及四张子片的实取记录](../viewer_verify_output/web-perf-baseline.5zOtpV/b2-anchor-child-proof.json)

北京斜视已完成固定视角硬件重绘，候选 SDK 已接入与相机、图源、地形版本及 WebGL 上下文绑定的异步反馈。用实际 GPU 纹理核对可见象限、子片方向和像素颜色，并独立报告从抵达到首次细节、达到 1.25 px 的耗时。对同一冻结输入做冷、热缓存重复回放，验证额外工作和子片上传同时存在时仍满足各资源池上限。每轮用实测 CPU、GPU 峰值加完整帧缓冲预留核对当轮签名的总额度。下一可绘制帧、后台原子耗时和重复运行波动按前述共同门槛验收。[固定视角核对结果](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_RESULTS.md#北京大倾角的真实瓦片绘制)
