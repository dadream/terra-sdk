# 已收敛影像一致性与冷态拉平相机修复

日期：2026-12-08。范围：首版 Web，Desktop Direct / Worker；承接
`7cc4b3bd327d7a1a7e54ebdb376417b77ff3cdc0` 本地人工验证基线。
不改变 CBDAM 数据格式、数值 ABI54 / Worker protocol8 或 CPU/GPU 资源预算。

> 相机部分为原证明版历史记录。用户后续明确不要求普通浏览的绝对高程证明，
> 当前控制策略已改为 [驻留地形实时约束](../SDK_LIGHTWEIGHT_RESIDENT_CAMERA_CONTROL.md)。
> 本文关于影像来源及一致性修复的结论不变。

> 2026-12-09：本文的固定宽视距影像处理已由[地理影像切面一致性修复](../SDK_LIGHTWEIGHT_GEOGRAPHIC_IMAGERY_COHERENCE.md)替代。历史复现及图源色差证据保留；新实现不依赖固定视距。

## 1. 用户现场反例与实际原因

### 1.1 1600 km 视距的天地图影像

用户位置 36°09′16.5″N 114°37′16.6″E，视距 1600397.6 m，
报告 ready、Terrain / Imagery / pending 均为 0。此时不能再用
“正在加载中”解释已显示的多边形拼接。

用已部署发行包、实际天地图回执、1919×936 GPU framebuffer
复现正视、45° 斜视与正视回访。实际提交的纹理 handle、资源 pin、
纹理矩形和图源代号均正确，无 GL 错误。独立像素证据：

| 姿态 | 实际 L6 像素 | 实际 L7 像素 | 实际 L8 像素 | L0 像素 | 影像最大像素误差 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 原正视 | 0 | 1,796,184 | 0 | 0 | 1.0727 |
| 原斜视45° | 280,878 | 1,515,059 | 246 | 1 | 1.2496 |
| 候选斜视45° | 0 | 1,796,183 | 0 | 1 | 1.0439 |

L6/L7 实际画面跨级边界的平均 RGB 绝对差约 23，远大于同一图块内
的约 4–5。独立拼接原始、未经 SDK 采样的天地图 L7 相邻 JPEG
（逻辑行34–37、列214–217）也能看到海陆与多边形区域的突变。
例如行36、列216/217 的原始相邻边平均绝对 RGB 差 41.89，
256 个边界像素中 166 个差值超过30；原始 L6 父级与 L7 子级对应区域
平均 RGB 差约19.7–38.7。**原始图源自身存在拼接色差，且各层级不一定
来自同一辐射一致的底图。** 这和 SDK 引入的按几何分片混用 LOD
是两个独立问题。正视已经全 L7 的情况下，任意调整 SDK LOD、
等待更多请求或扩容都不能消除原图中的色差。

证据（忽略生成目录，由已挂载数据盘保存）：

- `viewer_verify_output/handan-ready-texture-audit.FBj1bduL/`：
  原始请求 SHA-256、实际画面、独立层级/纹理身份像素图、清理回执，
  以及 `raw-level7-mosaic.png` 和 `parent-child-*.png`。
- `viewer_verify_output/ready-texture-cold-orbit-repair.n4C3UJbU/wide-iteration/`：
  融合修复候选的同一位置、同一视距、真实天地图对照。

### 1.2 11917.5 m 冷态拉平

用户位置 36°13′47.3″N 117°07′09.9″E，视距11917.5 m，
实际角54.2°、请求73.4°，约束 unknown → unknown，Terrain4/0，
输入提交 P95 15.3 ms。输入提交时间只证明已处理输入，不证明眼点移动。
使用真实冻结的地形回执并按100–200 ms 有界延迟复现；
不模拟高程证据，不关闭相机地表约束。

原始路径：初始 54.2° 已接受、地形仍 refining，开始真实 CDP
右键拖动后取消了预取；第一独立证明耗时约8.71 s。
证明覆盖较近角度，但下一步直接请求更远的4° 目标，又等待约1.68 s，
最后到达73.4° 总约13.0 s。相邻证明的157条记录身份完全相同，
其中150条真实200、7条真实局部404；显示代和证明代对同一记录的
cache:false 释放及 NoData 不复用造成重复请求。原始诊断期间无
浏览器50 ms长任务，不能简单归因于渲染线程停顿。

证据：

- `viewer_verify_output/taian-cold-refining-orbit.BjdWOu6X/`：
  原始相机请求/接受角、提交帧、真实查询批次及结束回执。
- `viewer_verify_output/ready-texture-cold-orbit-repair.n4C3UJbU/camera-iteration/`：
  回执复用与预取交接候选，同一路径总约0.67 s，首次实际响应约0.21 s。
- 同目录 `dense-cold-refining-collect/`：
  1233片旧几何仍在绘制、heading 变化后新 selection refining、
  unknown → unknown 的额外实际数据反例，真实新回执已冻结。

## 2. 实现与约束

- **影像**：宽视距、非近地平线的实测可见需求若只跨少数 LOD，
  尝试按最高所需的基础源层级构建完整一致视域。按每个真实纹理
  及永久根切面、几何、合成 atlas 的实际字节和 tile-equivalent
  数量完整定价；不满足预算、可用性或 anchor 时，不发布该候选，
  保留原精度策略。完整一致目标不经过逐片焦点发布或混层淡变。
  实际已申请资金的四子级 atlas 被同一父块的其他几何分片复用，
  而不是只升级触发误差超限的单个多边形。pixel witness 将
  `/children` 正确计为实际子层级。近地平线/高跨度情形仍使用
  实际投影误差和受限自适应细分，不强制整屏最高层级。
- **相机**：地形显示和独立高度会话复用相同的已验证的200与严格
  `patch_not_found` 404 回执；保留现有有界、可逐出的输入 LRU，
  不增设无信用缓存；错误 HTTP 或未通过验证的输入不作为 NoData。
  细化时即可机会式预取下一段 orbit 的真实证据。相同 orbit 的新
  拉平手势接管已有证明生产者；跨轴、新位置、反向手势仍取消过期
  请求。证据完成时先呈现实际已证明的较近姿态；当前指针请求的
  已证明邻近姿态可以替代旧的未知步骤，范围不变。自动追赶仍
  按至多4° 的受时钟控制步长逐次校验，活跃指针替换至多8°；
  每一个实际接受的眼点都经过原约束检查。未通过证据的下降
  仍保持原来的高度保护，不用粗地形高度或任意全球最高值伪造证明。

## 3. 回归口径

`tests/web_sdk/ready_overview_orbit_driver.js` 新增四个产品用例：
`interaction-wide-ready-{direct,worker}` 及
`interaction-cold-refining-{direct,worker}`。
宽视距正视/45°斜视/回访分别等待真实当前 ready 后检查独立 framebuffer
的实际有效影像层级和源身份、覆盖及精度。冷态不是等待所有预热结束
后才操作，而是在实际已接受54.2°、地形仍细化时使用真实鼠标拉平；
继续拉回、保留至少300片可见地形进入新 heading 的冷细化，重复拉平及拉回。
记录首次实际眼点运动、最后期望角达到耗时、最大实际姿态停顿及跳变；
校验每个已经获得终层证据的眼点的最小地表间距。
夹具延迟真实地形字节100–200 ms，不延迟/伪造 SDK 的证明结果。
每个未冻结且仍被请求的 terrain 地址均失败，不把未知数据当404。
相关单元回归验证已验证记录再借用和取消、预取接管、已经安全的
邻近姿态、atlas 同块、预算和缺数据回退。

`testdata/benchmarks/taian-interaction/` 从3319条扩展至3740条，
新增421条真实来源回执（359条200，62条严格404）；原全部记录
及前809159个 payload 字节不变。新增 raw 天地图 JPEG 仅留在
已挂载诊断输出目录，未复制到 Git 夹具。

## 4. 适用边界

- 天地图原始镶嵌块的颜色/分辨率突变仍在。同层一致只是避免 SDK
  放大该问题。彻底消除原图拼接需要数据源生产阶段的辐射一致化/
  统一概览金字塔，或用户明确更换本身更一致的图源。
- 对完全冷的新区域，目前上游仍没有与内容版本绑定的区域高程
  上界，首次真实终层证明仍可能受网络多级依赖限制（本次延迟
  回放的初始全新绝对姿态约7.5 s）。不能宣称全新未知下降
  恒定一帧通过。需要单独推进生产者区域包围界、独立证明关键路径
  与正式冷/热 16.7 ms、1.5 s 联合性能门禁。

## 5. 最终新增场景验收

发行包 `7a78506add2e7db03d1f8e6389cef92346d9558fcad8e58f8cacd943c3a690cc`；四个用户现场反例回归全部通过，无未冻结请求、browser profile 全部移除、两套离线地形服务退出0。

| 执行方式 | 场景 | 开始绘制片数 | 首次实际变化 ms | 达最新角 ms | 最大停顿 ms | 最大实际跳变 ° |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| direct | cold-flatten | 16 | 1.2 | 269.8 | 95.2 | 3.20 |
| direct | pullback | 16 | 0.3 | 196.6 | 17.1 | 1.60 |
| direct | dense-flatten | 1237 | 87.9 | 348.2 | 103.5 | 6.40 |
| direct | dense-pullback | 1234 | 2.6 | 332.5 | 33.0 | 1.60 |
| worker | cold-flatten | 16 | 50.4 | 526.4 | 132.8 | 4.72 |
| worker | pullback | 16 | 0.4 | 197.3 | 17.2 | 1.60 |
| worker | dense-flatten | 1237 | 83.4 | 310.1 | 84.6 | 6.40 |
| worker | dense-pullback | 1234 | 2.6 | 294.9 | 30.7 | 1.60 |

两种执行方式的第二次拉平均在已有1237片几何绘制、refining、ground unknown → unknown 开始；并非在预热完成的 ready 状态测试。
三次宽视距实际像素见证在 Direct/Worker 均满足单一有效细节 L7、根覆盖比例≤0.01%、几何/影像误差达标。

证据：`viewer_verify_output/web-product-ovl78foj/report.json` 及各 case.json。
最终 Web 三件套：Browser 612657 B、Worker 84319 B、Wasm 122209 B，总819185 B（799.985 KiB，现有800 KiB 门禁之下），不新增导出或数据格式。
上述姿态耗时来自有界受控地形延迟和真实提交，而非正式16.7 ms输入性能认证。

最终包真实天地图离线复播：viewer_verify_output/ready-texture-cold-orbit-repair.n4C3UJbU/final-real-wide
（正视、45°与回访），上游请求0、未捕获地址0、绑定错误0、GL错误0；实际像素直方图与第1节一致。

## 6. 既有回归、构建与发布门禁

最终同一发行包严格产品回归 17/17：新增现场4项、原有缩远与拉平专项4项、加载中打断2项、Globe基本操作2项、联合平移2项、泰安连续操作及压力3项。
缩远反转测试按实际输入被消费时已接受的 range×exp(0.12) 校验，避免把较早的受约束快照当作新的手势原点；仍校验物理提交、取消、资源和最终精度。
所有已接受用例浏览器关闭、fixture 停止、Core/GPU/CPU/请求清零，未获取的有效请求必须失败。

- viewer_verify_output/web-product-ovl78foj/report.json：4项通过。
- viewer_verify_output/web-product-vl61x9dt/report.json：4项通过。
- viewer_verify_output/web-product-lhdevtus/report.json：9项通过。

适用的 Web/CMake baseline 与 lightweight numeric core gate 均通过，原生/Wasm 几何同构校验通过，编译日志无 warning；最终数值 Wasm 与原发行字节一致。
全 SDK 发布门禁在现有非 Web 的 Mini Program Wasm transport_hal_test.js:121 失败（实际 Unfunded collector attempted a read，期望 collector allocation failed）；与上一版已知失败一致，本轮 Web 首版范围不掩盖该非 Web 失败。
精确候选 Git 源树构建的45个发行文件和21个产品站点文件与验证包逐字节一致。
部署仅限工作站原18766后台服务；不部署到49数据服务器、不执行 preflight。
