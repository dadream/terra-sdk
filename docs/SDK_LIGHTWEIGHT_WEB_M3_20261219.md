# Web 交互与影像收敛复验

**2026-12-20 结论**　工作站可继续人工试用，保留 M2 为已通过里程碑。当前不签发 `milestone-m3-green` 或 `web-product-v1-ready`。已部署的 [Globe 天地图](http://127.0.0.1:18766/demo/globe/?imagery=tianditu-img-c) 对应 `8477b01d`。首要体验缺口见[泰安拉平对比](../viewer_verify_output/web-m3-1219-2142/taian-tilt-compare.html)。

| v42 验收项 | 结果 |
| --- | --- |
| 构建、功能、交付 | 编译无警告，38/38 产品用例，6/6 本机部署，12/12 带窗口补测通过 |
| B2 双端到站 | 三轮六次均在 1.5 秒内开始稳定。计入最长单步和帧间隔后整轮仅通过 1/3 |
| 离线原始路径 | 快速 2/8，拟真 0/8 |
| 离线工作站批量路径 | 快速 3/8，拟真 2/8 |
| 在线工作站 | 0/8，清理通过。首次进入新区和滚轮交互未达标 |
| 低层级与缺图 | 根层和严重塌陷检查通过。新诊断仍可检出大面积短时低清晰度 |

本轮从 `072fc68` 继续[桌面 Web 产品化](SDK_LIGHTWEIGHT_PRODUCTIZATION_PLAN.md)。范围包括 SDK、浏览器适配器、产品演示和工作站服务。远端 `49.233.185.96` 仅作为既有数据源。本页中的 `v23` 至 `v42` 是[本轮记录目录](../viewer_verify_output/web-m3-1219-2142/)里的实验编号。

## 本轮解决的问题

### 泰安拉平后回转时短暂变糊

在 10,783 米视角的第 5 次转动中反向旋转 90°，[失败回放](../viewer_verify_output/web-product-_aljljsp/interaction-orbit-resident-direct/case.json)有 106,078 / 1,799,040 个像素回落到根纹理。前一视图的 419 张纹理只剩 389 张。地形尚在更新时，切面一度要求 493 张纹理，最终只需要 409 张。前后两次稳定视图合计 528 个不同键，原有 192 MiB 纹理池足以容纳。临时切面提前回收了返回上一视图所需的纹理。

现在地形细化期间的中间切面优先复用驻留影像，空间不足时等待下一次地形更新。只有最终测量确认缺口时，才允许回收前一视图的资源。新增的四槽测试模拟了这个时序。浏览器用例同时检查重叠像素和前一视图的纹理保留情况。[第一次](../viewer_verify_output/web-product-akame2lj/)和[第二次](../viewer_verify_output/web-product-rkhntci9/)针对性复测覆盖 Direct 和 Worker。

### 旋转结束后仍在计算过期地形

北京斜视 B2 是固定中心的 8 秒旋转。相机到达第 80 版时，Worker 曾继续为第 79 版准备几何约 0.3 秒。松手时现在取消同一场景尚未发布的旧切面，保留已显示切面和在途地形输入。等待 GPU 回执期间允许短间隔检查，空闲几何缓存优先让出超过 30 MiB 目标的部分。仍使用完整精度与既有硬预算。

支持 `pointerrawupdate` 的浏览器可以提前处理捕获中的鼠标移动，并按指针和位置去重。触摸、笔及不支持的主机继续使用 `pointermove`。[原平移用例](../viewer_verify_output/web-product-2bbma1oc/pan-terrain-direct/case.json)最后一次已在 245.6 ms 提交，原测试在 245.7 ms 收到合并事件才开始等待。修订后从每个可信物理样本的首次派发开始检查，仍须提交改变相机的画面，仍检查每一帧的地形和影像。

### 深缩放和斜视时等待大量图片

旧版[拟真网络诊断](../viewer_verify_output/web-m3-1219-2142/v23/delay/)显示，45 km 缩到 7.4 km 时影像请求合计占用约 47.5 秒，浏览器单源并发峰值为 6。只考虑请求占用就需要约 7.9 秒。单靠减少绘制耗时无法把这段时间压到 2.5 秒。

* 工作站在天地图根图响应中宣告 `X-Terra-Imagery-Stream: 1`。支持该能力的桌面浏览器通过同源 `POST /terra/v1/imagery/tianditu/img-c/batch` 发送最多 512 组三个无符号 32 位整数，按层级、列、行排列。服务按完成顺序向浏览器回传序号、状态、长度、开始和完成偏移及图片内容。客户端检查序号、大小、重复和流结束。
* 工作站仅向固定数据源发送普通 GET，不转发凭据。服务同时接受最多四个批次，这些批次合用 32 个在途上游请求。可用 `TERRA_IMAGERY_CONCURRENCY` 配置 1 至 64。该数字仅限制批次路径，普通地形与回退 GET 独立。取消、超时或服务退出均释放请求和连接。
* SDK 在原有输入预算内缓存编码数据，沿用解码、上传、驻留和误差判断。相同视角的多个地形切面可以复用正在下载的图片。近乎垂直的深缩放可用先前实测误差估算预取范围，最多 160 张，预取本身不能使画面进入 ready。
* 无协商、Blue Marble 或调用方指定纹理请求上限时保持原有 GET。流中断只补取缺失记录。普通 GET 在收到响应头前遇到网络拒绝时最多重试一次，共用原终止信号和超时。早期一次 `Failed to fetch` 缺少具体请求记录，根因未确认。

### 离线数据盘延迟

冻结 B2 数据使用同一张 1,708 字节的图片。工作站在反复打开同一文件时曾出现 542 ms 耗时，逐行写访问日志也会阻塞响应。离线服务器启动时读取已校验的固定图片，日志缓冲写入并在退出时刷盘。浏览器仍逐次发出 HTTP 请求，保留 Last-Modified、200 和 304 语义。真实数据采集、业务服务、普通产品回放及拟真延迟模型不使用这个处理器。

六路并发的[文件读取对照](../viewer_verify_output/web-m3-1219-2142/b2-logger.log)和[预读对照](../viewer_verify_output/web-m3-1219-2142/b2-logger-memory.log)各有 257 个 200 和 256 个 304，全部成功响应与原图逐字节一致。最慢请求从 552.3 ms 降到 3.84 ms。该对照用于定位测试环境问题。

## 第一版候选 v38 的构建与功能检查

SDK 实现截至 `1265a69`。桌面包 ID 为 `9cfb9d9b32bb3acedd4b01a6ae07d3a0b98fe4deb37d17e5c6acce68e06c0d25`，ABI 55，Worker 协议 9。三个文件未压缩合计 **660,115 字节**，低于 650 KiB 限值 5,485 字节。按计划指定六个路径的 `git diff --numstat` 计算，现有 3,086 行，较 `54bda9c` 净减 2,028 行，较 M2 的 `8ad0e48` 净减 282 行。该统计仅涵盖指定路径，不包含新增的模块和测试。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `terra_browser_bundle.js` | 476,323 | `51728e33bf5265a188ca8243a24d96d7ff4a1e9b53533c3cb8759b17d355c624` |
| `terra_worker.js` | 52,258 | `8a197689b450052e9f01e637d89adba421dd0fa94752f18b2c0c0c1913b53e93` |
| `terra_sdk.wasm` | 131,534 | `3a72c267cc460a25528d73230a9aa20a6f854a95f738752688fa93976000deba` |

[完整基线](../viewer_verify_output/web-m3-1219-2142/baseline2.log)通过，包括 44 个原生测试、实际 Wasm、安装、服务、1k 重建及两个桌面客户端，编译警告为零。[首次发布检查](../viewer_verify_output/web-m3-1219-2142/release1.log)通过真实图像解码、五组共 25 个轻量版 WebGL 用例、打包和站点检查，在第 22 个产品用例停下。

[第 22 项记录](../viewer_verify_output/web-product-qst3bntd/interaction-orbit-tilt-direct/case.json)中 106 次移动有 73 次被记为超过一帧，这 73 次的目标姿态都已在相应 `pointermove` 前提交。旋转测试现与平移共用输入样本匹配逻辑，仍逐步检查航向及俯仰。[六项复测](../viewer_verify_output/web-product-nh497c33/)全部通过。8,828.7 米处七段拉平和旋转各产生 106 次原始移动，Direct / Worker 从首次派发到目标姿态提交的 P95 为 7.4 / 6.5 ms。10,783 米处反向再转回的两段，各端均保留前一视图的 419/419 和 409/409 个键，恢复时间为 202–235 ms。

## v38 硬件 B2

冻结 4,882 条记录，保留原有 1.25 px 目标、250 ms 稳定窗口、1,500 ms 收敛上限和 2.5 ms 原子步上限。使用硬件 Chromium 155，Direct 和 Worker 共用同一组输入。耗时单位为 ms。任何单次超限均保留在结论中。

| 测试 | Direct 收敛 | Worker 收敛 | Direct 最大单步 | Worker 最大单步 | 整组 |
| --- | ---: | ---: | ---: | ---: | --- |
| [逐次读盘 1](../viewer_verify_output/web-m3-1219-2142/v38/trace/report.json) | 9086 | 8454 | 13.1 | 1.8 | 未通过 |
| [逐次读盘 2](../viewer_verify_output/web-m3-1219-2142/v38/trace2/report.json) | 2378 | 2211 | 1.8 | 1.0 | 未通过 |
| [逐次读盘 3](../viewer_verify_output/web-m3-1219-2142/v38/trace3/report.json) | 2754 | 2038 | 1.4 | 1.5 | 未通过 |
| [固定图片预读 1](../viewer_verify_output/web-m3-1219-2142/v38/trace4/report.json) | 1200 | 1067 | 1.9 | 1.6 | 通过 |
| [固定图片预读 2](../viewer_verify_output/web-m3-1219-2142/v38/trace5/report.json) | 1050 | 1040 | 1.9 | 1.4 | 通过 |
| [固定图片预读 3](../viewer_verify_output/web-m3-1219-2142/v38/trace6/report.json) | 1075 | 1032 | 3.4 | 10.3 | 未通过 |

预读后三轮收敛和渲染线程帧预算均合格。第三轮的 `core-geometry` 和 `surface-prepare` 在飞行开始前出现单步超限。验收统计覆盖整个会话，不能排除冷启动成本。

## v38 桌面 UX 分项

使用工作站同源服务指向冻结数据，32 路批量上游请求，保留截图与全部阈值，未使用 `--allow-gate-failures`。每种网络包含四个场景各跑 Direct 和 Worker。[快速网络](../viewer_verify_output/web-m3-1219-2142/v38/fast/report.json)通过 108/116 项，[拟真网络](../viewer_verify_output/web-m3-1219-2142/v38/realistic/report.json)通过 101/116 项。按整个场景都达标计，两组均为 2/8。各列数据单位为 ms，斜线前后依次为 Direct 和 Worker。

| 指标 | 快速 | 拟真 |
| --- | ---: | ---: |
| 冷启动收敛 | 1400 / 1430 | 3093 / 2983 |
| 45 km → 7.4 km | 509 / 418 | 3209 / 3159 |
| 7.4 km → 2.5 km | 252 / 293 | 1204 / 1212 |
| 首次拉平至 78° | 2012 / 1964 | 4078 / 4167 |
| 地平线首次出现细节 | 105 / 53 | 53 / 54 |
| 同区域再次拉平 | 482 / 378 | 802 / 1348 |
| 暖视图旋转 60° 收敛 | 1670 / 1481 | 4524 / 4301 |
| 暖视图旋转输入至提交 P95 | 5.1 / 6.3 | 6.1 / 7.5 |
| 首段缩放输入至提交 P95 | 33.8 / 33.7 | 86.3 / 33.5 |
| 首段缩放页面收到输入至提交 P95 | 6.2 / 6.8 | 6.6 / 6.0 |

四个拉平用例的地形和影像根层占比、前景塌陷时长均为零。几何显存峰值不超过 29.79 MiB，总显存峰值不超过 211.14 MiB。拟真 Worker 拉平出现 3.3 ms 上传校验。首段拟真缩放需要继续缩短约 0.7 秒，拉平约 1.1 秒。拟真两段缩放最长无细节改善间隔为 745–783 ms，目标为 500 ms。间隔按提交画面的变化计算，不能由此推断鼠标阻塞时长。

拟真 Direct 首段滚轮的派发 P95 为 84.5 ms。派发和页面内耗时是不同分布，不能相加估算端到端百分位。继续保留事件时间戳到提交的 16.7 ms 验收口径。

### 同包传输对照

按[原始命令](SDK_LIGHTWEIGHT_PRODUCTIZATION_PLAN.md)不传 `--local-gateway` 时，每张图片使用单独的浏览器 GET。[快速](../viewer_verify_output/web-m3-1219-2142/v38/get-fast/report.json)通过 106/116 项、2/8 例，[拟真](../viewer_verify_output/web-m3-1219-2142/v38/get-realistic/report.json)通过 97/116 项、0/8 例。工作站路径另测，不能代替原始结果。下表对比同一候选在拟真网络的两次完整运行，单位为秒，数值按 Direct / Worker 排列。未做多轮均值估计。

| 场景 | 浏览器逐张 GET | 工作站批量传输 |
| --- | ---: | ---: |
| 首次启动 | 5.39 / 5.50 | 3.09 / 2.98 |
| 45 km → 7.4 km | 9.84 / 8.46 | 3.21 / 3.16 |
| 7.4 km → 2.5 km | 2.20 / 2.11 | 1.20 / 1.21 |
| 初次拉平 | 14.21 / 14.21 | 4.08 / 4.17 |
| 同区域再次拉平 | 1.40 / 1.19 | 0.80 / 1.35 |
| 暖视图旋转 60° | 15.90 / 15.56 | 4.52 / 4.30 |

冷视图和大幅转向主要受未驻留图片的加载限制。已驻留区域的再次拉平没有稳定的同方向变化，仍需分别观察地形更新、GPU 回执与复用率。

### v38 本地交付与在线检查

[第二次发布检查](../viewer_verify_output/web-m3-1219-2142/release2.log)完成了 25 个轻量版 WebGL 集成用例和 [38/38 个产品用例](../viewer_verify_output/web-product-99v5z9e3/)。8,828.7 米拉平旋转的 106 次移动，Direct / Worker 的派发到提交 P95 为 6.6 / 6.7 ms。10,783 米反向和转回分别保留 419/419 和 409/409 个键，恢复需 178–219 ms。

18766 服务在本机完成[部署复核](../viewer_verify_output/web-deployment-vpje7hf8/)，6/6 通过。[固定 32 路的在线交互](../viewer_verify_output/web-m3-1219-2142/live/report.json)通过 95/116 项、0/8 例，清理通过。首次拉平要 15.39 / 14.05 秒，同区域再拉平只需 395 / 334 ms。旋转新区域传输了约 6.7–7.1 MB，出现失败请求，需 20.38 / 20.72 秒。已驻留与首次进入区域的体验差距很大。

## 后续修复与独立证据

### 缩远时同一画面的局部采样异常

* 第一个子瓦片需要设置 UV 变换时，原来的短路判断会跳过复制。[失败用例](../viewer_verify_output/web-m3-1219-2142/uv-before.log)捕获到全零矩形，期望为 `[2,2,0,0]`。现在本帧和淡入前一帧的变换都先写入，再决定是否更新 GPU。
* WebGL2 四象限路径曾将 Y 方向采样梯度乘以偏移量。使用祖先纹理缩小时，会选错 mip 层。[实际像素测试](../viewer_verify_output/web-m3-1219-2142/pixels-before/report.json)在一级祖先上出现 30,030 个通道超差，最大误差 117。修复后两个方向都乘以 UV 缩放量。测试使用人工标定纹理，不能据此断言所有天地图影像接缝都已消除。
* 无头浏览器启动阶段出现过 WebGL 上下文丢失，错误码 37442。测试在创建上下文前等待首个动画帧，仍要求真实 WebGL1、WebGL2 及像素比对通过。[三轮无头中的最后一次](../viewer_verify_output/web-m3-1219-2142/pixels-headless-3/report.json)与[有头复测](../viewer_verify_output/web-m3-1219-2142/pixels-headed/report.json)均为 78/78。该项已加入 SDK 发布检查。

### 视图到站后没有新的地形工作

[一次附加诊断](../viewer_verify_output/web-m3-1219-2142/v40/gc2/report.json)中，Worker 的期望视图为 80，准备到 75，画面仍是视图 2，30 秒超时。事后在相同代码上增加导航阶段、快照释放序号、计算工作与待取数量，再运行 10 轮共 20 次到站，全部恢复更新。其中一轮在 `waiting-capture` 等待后正常恢复。原始记录缺少内部阶段，尚不能确认唯一触发条件。

[新增回归](../tests/js/terrain_navigation_test.js)复现了首次地形计算被取消后遗留旧输入池，以及当前任务中止或连续无进展后没有后续调度的问题。[修复前](../viewer_verify_output/web-m3-1219-2142/nav-before.log)的首个断言失败。现在首次计算也在清理范围内，同一轮调度中的当前视图最多重新启动一次，再次失败会显式报错。暂停、恢复、已被替代的姿态和等待快照释放分别处理。[真实 Wasm 导航回归](../viewer_verify_output/web-m3-1219-2142/nav-releases.log)还覆盖了释放通知早于及晚于名额耗尽回复的两种顺序。

### 降低持续交互中的分配与重复计算

子瓦片解析器根据当前代次清理未命中的格子。投影变化和新图片到达同帧发生时，完整可见且与新增图片没有祖先或后代关系的地块沿用已绑定的纹理。曾被裁剪、着色策略改变、淡入或有资源回收的路径仍处理相应更新。多个地块共享同一驻留项的稳定绑定，淡入状态按格子单独保存。[回归](../tests/js/progressive_imagery_test.js)要求最终绑定与强制重算一致。对投影边界和子瓦片遍历的[交叉比对](../viewer_verify_output/web-m3-1219-2142/geometry-parity-checked.log)覆盖 5,456 次误差计算与 400 次裁剪、合并遍历。

在同一飞行场景开启 `TERRA_PROFILE_RENDERER_ALLOCATIONS=1`，浏览器渲染进程跨两个执行模式的累计分配估计如下。采样扰动了计时，每版各一次，不能从小幅差异推断稳定收益。该值包含可回收的短期对象，与 GPU 占用、Wasm 内存和常驻堆峰值口径不同。候选汇总脚本拒绝把分配采样计入正式 B2。

| 实验 | v38 | v39 | v40 | v41 | v42 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 采样累计 MiB | 858.4 | 659.6 | 629.4 | 614.2 | 606.5 |

独立 GC 跟踪表明超限来源不止一种。v40 的 10 轮附加诊断中，Direct 有 6 次原子步超过 2.5 ms，均与 GC 重叠。例如[第 6 轮](../viewer_verify_output/web-m3-1219-2142/v40/debug6/report.json)的 3.9 ms 几何计算和 8.4 ms Worker 侧页面任务分别与 GC 重叠约 3.8 / 8.3 ms。其余无对应跟踪的样本不能归因于 GC。v39 第三轮曾在浏览器启动前因采集脚本语法错误中止，修复后另存为 `trace3b`。这些实验不参与 v42 计分。

### 工作站传输

早期固定窗口在真实图源上容易累积多张未接收完的大图。工作站按在途批次共享窗口，起始最多 8 个探测请求，收到 4 张图后按平均大小调整，以 256 KiB 为估算目标，从第 8 张起每张新样本权重为 1/8。32 路配置保留为硬上限。最后一个批次退出后清空估计并关闭连接，服务没有新增常驻图片缓存。连续 4 秒无传输进展的图片请求返回 504，回退和取消仍受已有预算约束。[本机测试](../tests/web_sdk/workstation_imagery_test.js)覆盖请求规模、错误响应和中断清理。

## 当前候选 v42

运行时 ID 为 `8477b01d762d6df891aaa12316e9a579197454af5361a370244110c33d664908`。三个 Web 文件合计 **661,527 字节**，比 650 KiB 上限小 4,073 字节。产品化计划指定的六个文件比 `54bda9c` 净减 2,009 行，比 M2 的 `8ad0e48` 净减 263 行。两个基点分别报告，避免把更早的工作计为本阶段新增的删减。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `terra_browser_bundle.js` | 477,715 | `6b0f950856ab68737e021c7e8d2a5c12a7df83e1d894467eae61a2890966319b` |
| `terra_worker.js` | 52,278 | `6b7b021157b29e176988db2f7c1734cd4ec9bbfdb9336ed390afcb95d2662975` |
| `terra_sdk.wasm` | 131,534 | `3a72c267cc460a25528d73230a9aa20a6f854a95f738752688fa93976000deba` |

### v42 硬件 B2

三轮连续运行采用同一冻结数据、图像、浏览器、J 组、硬件渲染及渲染进程跟踪。表内顺序为 Direct / Worker，单位为 ms。没有空白样本，六次都满足 1,500 ms 到站目标，导航诊断中没有启动补偿性重试。**整轮通过 1/3**。

| 轮次 | 到站至稳定开始 | 原子步峰值 | 连续帧间隔峰值 | 提交 P95 | 结果 |
| --- | ---: | ---: | ---: | ---: | --- |
| [1](../viewer_verify_output/web-m3-1219-2142/v42/trace1/report.json) | 1101.8 / 1077.8 | 2.2 / 1.2 | 22.5 / 60.2 | 2.6 / 2.5 | Worker 间隔超限 |
| [2](../viewer_verify_output/web-m3-1219-2142/v42/trace2/report.json) | 1163.8 / 1039.9 | 1.7 / 1.2 | 21.3 / 22.0 | 2.6 / 2.5 | 通过 |
| [3](../viewer_verify_output/web-m3-1219-2142/v42/trace3/report.json) | 1150.8 / 1152.6 | 2.8 / 1.1 | 21.5 / 22.8 | 2.7 / 2.4 | Direct 地形计算超限 |

第一轮 Worker 的长间隔在正式飞行前出现。页面动画帧时间从 12,948.8 跳到 13,015.4 ms，飞行开始于 14,366.4 ms。对齐[浏览器跟踪](../viewer_verify_output/web-m3-1219-2142/v42/trace1/renderer-tasks.json.gz)后，GPU 主线程在 12,952.6 ms 开始一个 66.8 ms 任务，与该间隔重叠。现有记录无法区分着色器编译、驱动等待和其他 GPU 工作。完整门槛仍包含启动期。

### 自动发布检查与泰安操作

[全量基线](../viewer_verify_output/web-m3-1219-2142/baseline3.log)、[SDK 发布检查](../viewer_verify_output/web-m3-1219-2142/release3.log)均退出 0，编译日志均无 `warning:`。发布包的 ID 和三个文件的摘要与硬件 B2 候选一致。[实际像素校验](../viewer_verify_output/web-m3-1219-2142/web-release3/lightweight_surface/report.json)为 78/78，最大误差 0。另有 25 个真实 WebGL 集成用例和 [38/38 个桌面产品用例](../viewer_verify_output/web-product-evd_itaj/report.json)通过。

| 关注操作 | Direct | Worker |
| --- | ---: | ---: |
| 8,828.7 米拉平、旋转 106 次，派发至目标姿态提交 P95 | 5.6 ms | 6.5 ms |
| 同组最大耗时 | 15.2 ms | 14.2 ms |
| 10,783 米反向 90°，保留张数及恢复时间 | 419/419，237 ms | 419/419，214 ms |
| 回转，保留张数及恢复时间 | 409/409，202 ms | 409/409，208 ms |
| 缩远，冷、热各比较 3,598,080 像素，层级超差 | 0 | 0 |
| 缩放期间打断，59 个输入回执 P95 | 33.0 ms | 38.6 ms |

缩远的四次比较均未发现错源、根层回退或超出上限的层级。交互打断用例检验新输入能被处理，仍能观察到慢于一帧的回执。表中的派发至提交耗时与外部事件时间戳起算的 UX 指标有不同起点。

主要变更可追溯至 `4e9e3a4` 的 GPU 采样、`a6aa749` 的地形导航、`af7ecfc` 的绑定及测量、`aafb5bd` 的工作站传输、`fd658eb` 的性能记录和 `b33bb49` 的交互类型声明。

### 本机更新与真实图源

`terra-sdk-web-local.service` 于 2026-12-20 00:55:52 重启，监听 `0.0.0.0:18766`，服务进程号为 1712852。本地入口的启动文件 `viewer_verify_output/workstation_web/server.cjs` 现在加载仓库内的 `scripts/serve_workstation_web.js`。服务重启时仍由原有 systemd 配置重建站点。未修改远端应用或服务。

[部署验证](../viewer_verify_output/web-deployment-glv3_2w_/report.json)覆盖 Globe、Planar、天地图与 Blue Marble 的滚轮和飞行，6/6 通过。实际下载包与产品用例中的下载包 SHA-256 均为 `1bad0e21ba215e647530edf8d7790902d54fb426382424a10c2962547d93421d`。[部署清理](../viewer_verify_output/web-m3-1219-2142/deployed2.cleanup.log)和[八例在线清理](../viewer_verify_output/web-m3-1219-2142/live2.cleanup.log)核对了服务状态、测试进程、临时浏览器目录和上游连接。原有手工服务继续运行，`onlineCleanupPassed=true`，`upstreamSockets=[]`。

[在线八例](../viewer_verify_output/web-m3-1219-2142/live2/report.json)共通过 **94/116 项，0/8 例**，命令退出 1。主测试器与资源清理均通过。以下为单次观测，真实上游和机器负载可变，v38 与 v42 的耗时差异不能全部归因于代码改动。

| 指标，单位 ms | v38 Direct / Worker | v42 Direct / Worker |
| --- | ---: | ---: |
| 启动至收敛 | 5825 / 4340 | 4353 / 4853 |
| 45 km → 7.4 km | 7731 / 14271 | 6683 / 6647 |
| 7.4 km → 2.5 km | 2451 / 3540 | 2699 / 2456 |
| 首次拉平至 78° | 15394 / 14046 | 14033 / 14704 |
| 同一区域再次拉平 | 395 / 334 | 424 / 653 |
| 旋转 60° 进入新区域 | 20380 / 20719 | 15352 / 15241 |

新候选首次拉平的地平线细节在 64.9 / 58.7 ms 出现，地形和影像 L0 占比均为 0，前景塌陷时长为 0。几何峰值 29.03 / 28.47 MiB，总显存峰值 202.41 / 203.26 MiB。旋转的输入至提交 P95 为 5.8 / 4.9 ms。首段滚轮输入至提交 P95 为 32.3 / 33.4 ms，事件派发本身的 P95 为 31.2 / 32.1 ms，页面收到输入至提交为 4.7 / 6.1 ms。混合操作分别为 28.0 / 28.7 ms，只有一次可测量的细节提升，期望至少两次。

| v42 操作 | 批量张数 | 批量字节 | 上游并发峰值 | 最后地形 / 最后影像结束 ms | 之后至收敛 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Direct 拉平 | 309 | 6,026,697 | 16 | 4871 / 13999 | 34 |
| Worker 拉平 | 297 | 5,761,546 | 21 | 2391 / 14612 | 92 |
| Direct 旋转 | 354 | 7,221,110 | 25 | 2333 / 15212 | 140 |
| Worker 旋转 | 357 | 7,251,727 | 25 | 1810 / 15167 | 74 |

这四段的批量请求错误数均为零。若把同样的首次拉平批量字节全部放在 3 秒窗口内传完，仅图片净载荷就需 15.4–16.1 Mbit/s。这里用于估算数据量与时间的关系，部分请求实际在手势结束前启动，普通 GET、地形、协议开销与计算时间没有计入。应优先核对屏幕可见目标、过期请求字节和传输吞吐。继续扩大显存无法缩短这些首次到达之前的等待。

### 同包、同夹具的两种离线传输路径

全部命令保留原阈值和截图。下表是固定测试集首次完成的整组结果，未在各次运行间挑选最好值。每行的收敛时间按 Direct / Worker 排列，单位为 ms。

| 网络与传输 | 通过项 | 完整通过 | 冷启动 | 45 km → 7.4 km | 首次拉平 | 再拉平 | 旋转 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [快速，单张 GET](../viewer_verify_output/web-m3-1219-2142/v42/get-fast/report.json) | 107/116 | 2/8 | 1523 / 1446 | 461 / 542 | 1950 / 2014 | 606 / 385 | 1720 / 1559 |
| [快速，批量](../viewer_verify_output/web-m3-1219-2142/v42/fast/report.json) | 109/116 | 3/8 | 1450 / 1505 | 462 / 541 | 1526 / 1432 | 512 / 377 | 1483 / 1669 |
| [拟真，单张 GET](../viewer_verify_output/web-m3-1219-2142/v42/get-realistic/report.json) | 97/116 | 0/8 | 5186 / 5393 | 8539 / 8437 | 14170 / 14196 | 424 / 1184 | 15601 / 16086 |
| [拟真，批量](../viewer_verify_output/web-m3-1219-2142/v42/realistic/report.json) | 100/116 | 2/8 | 3136 / 3105 | 3249 / 3204 | 4151 / 4231 | 385 / 541 | 4167 / 4229 |

快速批量两端首次拉平满足 1,800 ms。七个失败项包括两段深缩放和混合操作的六个端到端输入 P95，以及 Worker 拉平时一次 2.6 ms 的单步峰值。拟真批量首次拉平比 3,000 ms 目标慢 1.15–1.23 秒，首段缩放比 2,500 ms 目标慢 0.70–0.75 秒。拟真夹具两端首次拉平批次合计分别只有 2.52 / 2.54 MB，实际图源的图片更大，不能将两者等同。四组斜视的根地形、根影像占比和前景塌陷时长均为零，首个地平线细节最晚在 152.8 ms 出现。

[逐张 GET 汇总](../viewer_verify_output/web-m3-1219-2142/certification-get2.json)和[工作站传输汇总](../viewer_verify_output/web-m3-1219-2142/certification2.json)均验证了发布 ID、三个运行时文件、产品、部署、B2、两种网络和在线证据的关联。两份报告均退出 1，表示证据完整，存在未通过项。

## 独立回归与现场复核

### 有窗口交互和输入对照

第一组补测的启动进程在第 5 项后收到终止信号，退出码 143。确认测试容器与专属临时目录的归属后完成清理，未动其他会话的容器。[中断记录](../viewer_verify_output/web-m3-1219-2142/headed42.log)不参与验收。以同一包从头运行的[第二组](../viewer_verify_output/web-product-seuv5xxn/report.json)通过 **12/12**，两端各有快速拉平拉回、连续拉平旋转、反向纹理复用、层级一致性、远景稳定、冷态细化六例。两端各 106 个样本，派发至提交 P95 为 7.1 / 5.5 ms，最大 17.4 / 15.0 ms。反向及转回时完整保留 418/418 和 409/409 个纹理键，恢复用时 196–228 ms。

附加的两轮缩放测试使用临时认证的 Xvfb 和 XTest，在原驱动的滚轮位置及间隔生成滚轮按键。沿用原版 SDK、离线快速网络、工作站路径和输入计时定义。DevTools 与 XTest 发送指令的确认时机不同，不能当成等速真人实测。

| XTest 缩放输入至提交 P95，ms | Direct 第一段 / 第二段 | Worker 第一段 / 第二段 |
| --- | ---: | ---: |
| [第一次](../viewer_verify_output/web-m3-1219-2142/xtest/zoom/report.json) | 17.7 / 17.7 | 18.9 / 17.6 |
| [第二次](../viewer_verify_output/web-m3-1219-2142/xtest/repeat/report.json) | 17.6 / 16.5 | 21.4 / 16.7 |

另在[独立副本](../viewer_verify_output/web-m3-1219-2142/xtest/)比较允许默认滚动和主动阻止默认滚动。顺序为允许、阻止、阻止、允许、允许、阻止。每种设置下每端有 6 段，取各段 P95 的中位数。当前独立 Globe 页的被动监听为 19.1 / 18.25 ms，主动阻止为 22.9 / 23.75 ms。主动阻止在这组对比中没有带来所需改善，工作站继续采用原有设置。未使用 XTest 数据替换正式的 16.7 ms 考核结果。

### 拉平时的局部清晰度回退仍未解决

正式在线浏览器容器没有中文字体，界面标签显示为方框。额外只读挂载工作站已有的 Noto CJK 字体后，使用原服务、Direct 和真实天地图复查。此项[单独记录](../viewer_verify_output/web-m3-1219-2142/live-zh/report.json)为 14/15，收敛时间为 17.20 秒，清理通过。结果未合并到八例评分。

[离线拖动对比页](../viewer_verify_output/web-m3-1219-2142/taian-tilt-compare.html)内嵌三张原始截图，可复制至本地浏览器断网查看。也可分别查看[松手](../viewer_verify_output/web-m3-1219-2142/live-zh/ux-tilt-horizon-direct/tilt-release.png)、[约 1.5 秒](../viewer_verify_output/web-m3-1219-2142/live-zh/ux-tilt-horizon-direct/tilt-+1500ms.png)与[终态采样](../viewer_verify_output/web-m3-1219-2142/live-zh/ux-tilt-horizon-direct/tilt-settled.png)。截图与层级读取不同步，末张的页面标签仍为“细化中”。首次自动核验等待异步解码时未能确认切图完成，随后预加载三张原图，在断网 Chromium 中检查 1919 × 936 尺寸、两次切换和分隔线位置，[结果通过](../viewer_verify_output/web-m3-1219-2142/taian-html-validation2.log)。

位置为泰安 36°12′21.2″N、117°05′56.3″E，距离 6,000 米，俯角从 0° 变化至 78°。松手后，下方道路和楼群中央出现边界明显的低细节块。底部 35% 的 627,513 个前景像素均有纹理，层级分布如下。

| 相对松手时刻 | L13 | L14 | L15 | L16 |
| --- | ---: | ---: | ---: | ---: |
| 0 ms | 627513 | 0 | 0 | 0 |
| 630 ms | 397472 | 230041 | 0 | 0 |
| 1547 ms | 200423 | 427090 | 0 | 0 |
| 2926 ms | 85277 | 508895 | 33341 | 0 |
| 终态 | 0 | 0 | 85277 | 542236 |

原有检测侧重整片根纹理和严重层级塌陷。此例前景中位数从倾斜前 L15 降到最低 L13，整帧还存在 L15，仍满足原有检查。倾斜前后看到的地面不同，单用起点或全帧最大层级无法描述倾斜后每个区域是否足够清晰。

新增[独立分析工具](../scripts/report_web_tilt_detail.py)仅使用已有的 GPU 层级采样。在相机、前景面积和有效覆盖一致时，对每个层级 k 计算当前不高于 k 的像素数，减去终态低于 k+2 的像素数。取各 k 的最大差值，即为至少落后两级的像素数下界。例中 1547 ms 时所有像素均不高于 L14，终态低于 L16 的只有 85,277 个，因此至少 542,236 个像素落后两级。不能由直方图推出具体位置，零下界也不能证明没有局部回退。[测试](../tests/web_sdk/web_tilt_detail_test.py)对三像素、四层级的所有 400 对直方图分别检查一级和两级下界，枚举其所有配对方式，并覆盖缺样、相机不一致和无效计数。

| 估计下界，Direct / Worker | 约 1.5 秒 | 约 3 秒 |
| --- | ---: | ---: |
| 快速，单张 GET | 23.1% / 0% | 0% / 0% |
| 快速，批量 | 0% / 0% | 0% / 0% |
| 拟真，单张 GET | 86.4% / 86.4% | 81.1% / 81.1% |
| 拟真，批量 | 11.7% / 38.6% | 0% / 0% |
| 本机服务真实图源 | 81.0% / 86.5% | 71.0% / 86.4% |

[全部 11 份记录](../viewer_verify_output/web-m3-1219-2142/tilt-detail.json)均可读取，额外诊断 `--check-at plus1500ms` 返回 1，表示该时点可以证明存在至少两级差异。该检查不修改原发布标准。对同一场景，快速批量的两端已在约 1.5 秒达到终态前景分布，拟真和在线更慢。下一次改动应对照可见区域，先排查前景目标排在远方细化请求之后、旧视图占用下载窗口以及同一屏内相邻瓦片发布不同步的情况。现有证据没有精确到具体瓦片的请求次序。

### 额外到站诊断

在 v42 上预先安排十轮 GC 跟踪，输出目录为 `v42/debug1` 至 `v42/debug10`。20 次飞行都在 982–1,202 ms 内开始稳定，没有触发导航重试，所有浏览器和核心清理通过。包含全部性能项时仅第 8 轮整轮通过。十轮 Direct 中有八轮的最长原子步超过 2.5 ms，其中七轮存在明显 GC 重叠。[第 3 轮](../viewer_verify_output/web-m3-1219-2142/v42/debug3/report.json)的 8.3 ms 地形步未记录到 GC 重叠。[第 1 轮](../viewer_verify_output/web-m3-1219-2142/v42/debug1/report.json)还出现 84.5 ms 连续帧间隔。上述跟踪引入额外负载，仅用于核对风险，不改变三轮正式成绩。一次旧版 30 秒的到站停滞在这批运行中没有复现，不能据此宣布已根治。

## 复核方法

在 `terra-sdk-lightweight` 仓库下复核已保存的记录。以下两条分析命令不会访问数据服务。带 `--check-at` 时，0 表示未检出正下界，1 表示已证明有差距，2 表示数据无效或缺样。

```bash
D=viewer_verify_output/web-m3-1219-2142
python3 -B tests/web_sdk/web_tilt_detail_test.py
python3 -B scripts/report_web_tilt_detail.py --check-at plus1500ms \
  "$D"/live2/ux-tilt-horizon-*/case.json
python3 -B scripts/report_web_candidate.py \
  --release "$D/v42/sdk/current" --product viewer_verify_output/web-product-evd_itaj \
  --b2 "$D/v42/trace1" --b2 "$D/v42/trace2" --b2 "$D/v42/trace3" \
  --fast "$D/v42/fast" --realistic "$D/v42/realistic" \
  --deployed viewer_verify_output/web-deployment-glv3_2w_ --live "$D/live2"
```

重新执行离线复测时，先确认数据盘已挂载且能读取，使用新目录，避免覆盖上述证据。以下命令展示正式条件，工作站需有可用的硬件 Chromium 155 和本轮用到的工具镜像。产品及各组性能测试依次执行，避免争用 GPU。

```bash
mountpoint -q viewer_verify_output && ls -A viewer_verify_output >/dev/null || exit 1
export TERRA_SDK_WASM_IMAGE=terra-sdk-wasm:emscripten-3.1.5-node24-terser5-clean
export WEB_SDK_BROWSER_BIN="$PWD/viewer_verify_output/host_vulkan_chrome.sh"
export TERRA_PRODUCT_SITE_OUTPUT="$PWD/viewer_verify_output/build_workspace/site"
export TERRA_SDK_DOCKER_IMAGE=qt-dev-env
D=viewer_verify_output/web-m3-1219-2142
OUT=$(mktemp -d "$PWD/viewer_verify_output/web-recheck-XXXXXXXX")
for profile in realistic fast; do
  python3 -B scripts/verify_web_ux_benchmark.py --browser "$WEB_SDK_BROWSER_BIN" \
    --site "$D/v42/site" --network-profile "$profile" --execution both --scenario all \
    --output-dir "$OUT/get-$profile"
  python3 -B scripts/verify_web_ux_benchmark.py --browser "$WEB_SDK_BROWSER_BIN" \
    --site "$D/v42/site" --network-profile "$profile" --execution both --scenario all \
    --local-gateway --output-dir "$OUT/$profile"
done
export LIGHTWEIGHT_FROZEN_NAVIGATION="$PWD/viewer_verify_output/baseline/20261126-b1-navigation-oblique"
export LIGHTWEIGHT_B2_RECORDS="$PWD/viewer_verify_output/candidate-b2.pcZIZo/suite/records.json"
export LIGHTWEIGHT_TEST_RELEASE="$PWD/$D/v42/sdk/current"
export LIGHTWEIGHT_TEST_TIMEOUT=200 LIGHTWEIGHT_B2_HEADED=1 LIGHTWEIGHT_B2_RENDERER_TRACE=1
for index in 1 2 3; do
  LIGHTWEIGHT_OUTPUT_DIR="$OUT/trace$index" bash scripts/verify_lightweight_surface.sh
done
```

工作站使用现有的用户级后台服务。SSH 客户端可运行 `ssh -N -L 18766:127.0.0.1:18766 holo@工作站地址`，然后打开 [Globe](http://127.0.0.1:18766/demo/globe/?imagery=tianditu-img-c)。手工检查可关注泰安拉平时街区纹理的局部变糊、立即反向拖动能否打断、连续缩远到大范围视角后局部层级是否恢复，以及重复回转能否保持上一视图。尚未取得本轮人工验收结论。

如需回退，保留原工作区和数据盘，在独立工作树构建此前通过的基线与对应下载包，先比对站点文件摘要，再切换本地服务。仅回退工作站传输时，原先的入口备份是 [server.previous.cjs](../viewer_verify_output/web-m3-1219-2142/server.previous.cjs)，恢复它并重启后重新验收逐张 GET。恢复前先保存现有入口。仅降低 `TERRA_IMAGERY_CONCURRENCY` 会限制并发，不会禁用协商。

## 后续全仓检查中的平面 Worker 风险

在已部署包之外增加独立的前景检查脚本和测试后，再检查全仓。两次基线分别在[第 4 份日志](../viewer_verify_output/web-m3-1219-2142/baseline4.log)和[第 5 份日志](../viewer_verify_output/web-m3-1219-2142/baseline5.log)记录了相同的超时。执行路径为 `verify_miniprogram_wasm.sh`、`terra_worker_contract.js`、`ordered_handoff_contract.js` 和 `native_imagery_recovery_contract.js`。这是使用 `TerraPlanarRuntime`、FakeGl 和 2 MiB 预算的旧平面渲染器测试，与前述轻量球面 B2 到站场景分开记录。

两次均在层级 0 → 1 → 0 后再次切至 1 时停在 3 个绘制源，目标为 4 个。30 秒终止时没有在途刷新，`ready=false`，`overBudgetBytes=0`。第 4 份日志还显示已用 1,675,390 字节，影像 `targetMet=true`，`missingCount=0`。[同一镜像的三次独立复跑](../viewer_verify_output/web-m3-1219-2142/ordered-replay.log)均通过。尚不能区分测试顺序、异步交接时序和具体运行时缺陷。不能用单独复跑覆盖原失败，也没有修改原检查及截止时间。下一步应在第三次到第四次模型交接间记录被中断候选的唤醒、重试和空覆盖单元证明。

[最后一次完整基线](../viewer_verify_output/web-m3-1219-2142/baseline6.log)保持相同配置，于 01:40:45 通过，包含上述交接用例，编译警告为零。两次超时仍作为未解决的复现风险保留。`8fb2434` 为独立的离线诊断与回归脚本，测试三项通过，命令行分别验证了 0、1、2 三种退出状态。此诊断及本文档不参与 SDK 打包，无单独编译和部署步骤。最终部署仍为 `b33bb49` 对应的运行时。

## 下一步优先验证前景请求顺序

为检验此前的排队假设，在[隔离的诊断副本](../viewer_verify_output/web-m3-1219-2142/order/)中加入分层请求时间记录，并只改变同一批次的上游 GET 发起顺序。保留原始返回索引、目标集选择、硬并发限制与图像内容。使用相同 SDK、拟真离线夹具、泰安首次拉平。首次启动时全仓基线正在重建本地数据夹具，未启动浏览器。夹具就绪且 Worker 交接检查结束后再执行。与后续的非浏览器基线有时间重叠，每种设置每端一次，仅用于确定下一步方向。

| 指标 | [原顺序](../viewer_verify_output/web-m3-1219-2142/v42/order-reference2/report.json) | [批次内层级从高到低](../viewer_verify_output/web-m3-1219-2142/v42/order-near2/report.json) |
| --- | ---: | ---: |
| L15 及以上批量图片数，Direct / Worker | 129 / 129 | 129 / 129 |
| 其中属于最终目标的张数 | 119 / 119 | 119 / 119 |
| L15 及以上上游开始时间中位数，距松手 ms | 1762 / 1555 | 619 / 583 |
| 低于 L15 上游开始时间中位数，距松手 ms | 825 / 786 | 1163 / 1127 |
| 约 1.5 秒时前景至少落后两级的比例下界 | 42.1% / 25.4% | 0% / 1.8% |
| 地平线首细节 ms | 118 / 29 | 60 / 39 |
| 整体收敛 ms | 4166 / 4087 | 4075 / 3959 |

原顺序中不同层级的浏览器批量请求时间中位数几乎相同，但进入上游下载的顺序不同。换序后高层级实图提前开始，低层级相应推迟。下一步优先按屏幕前景覆盖面积和误差改善量分配名额，保留远景及地平线首细节的服务机会，同时验证缩远、连续反转、过期取消和 B2。当前仅有一次拟真对照，整体仍超出 3 秒，尚未将诊断排序用于正式服务。

[最终控制面检查](../viewer_verify_output/web-m3-1219-2142/control-final.log)确认本机工作站与验证包摘要相同，临时浏览器配置及上游连接均为零。
