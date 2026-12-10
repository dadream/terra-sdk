# Web 浏览相机：驻留地形实时约束

日期：2026-12-08。用户明确要求借鉴 Ratman 相机控制，不要求绝对高程证明。
本方案替换此前普通浏览相机的终层证明关键路径，适用 Globe Web。
`queryTerrain` 的独立精确数值查询、显式地形跟随 `walkBy` 不取消；
它们不再是普通平移、缩放、拉平、拉回、setView 的隐式前置条件。
历史证明版结果见 SDK_LIGHTWEIGHT_READY_TEXTURE_AND_COLD_ORBIT_REPAIR.md。

## 一、参考 Ratman 与产品边界

Ratman 在 grid_diamond_graph_incore.cpp 的 set_bounding_volume 中根据
当前驻留分片顶点实际高程计算包围体；qgl_scene_view.cpp 的眼点约束
查询 current_representation_ground_elevation_from_uv，再应用地表间距。
它不要求所有尚未到达的 CBDAM 残差都已有证明。
本版借鉴当前表示、实际眼点约束和独立局部采样，而不照搬固定200m
间距、缺失地形伪造海平面高度、阻塞查询或直接修改 orbit 枢轴高度。

本产品是地球可视化浏览，不作为保证未加载地形绝对无碰撞的系统。
未知区允许按参考球或当前较粗表示运动；细化出现更高实际地表时
可对当前姿态做一次必要校正。不能把参考球当作已经证明的地形高度，
也不能把驻留分片极值当作全部未加载后代的高程上界。

## 二、实现

### 1. 同步实时控制

- 每个实际发布的近地 Globe 切面利用已经拥有的 CBDAM draw metadata
  建立轻量地理索引，根覆盖也具有索引。按照 geographic anchor
  (90° / 2^level) 及原生 UV triangle pattern 定位当前代表性三角形；
  explicit UV 回退仅表示近似 anchor 邻域。索引按 capture/restriction
  复用，保存已有 draw 引用而非第二份高度数组。多级查询有固定深度，
  不调用 Worker、不扫描当前数千个绘制分片、不拉取网络地形。
- 优先使用同一当前 capture 的驻留点样本/局部网格插值；较小驻留
  三角形可以用当前表示的最大值作为即时近似地板。大概览不能用
  远方山峰的最大值抬高谷地相机，采用当前表示的最小值（参考球
  为下界）作为暂时地板，并在接近地面时异步采样实际眼点。
  眼点在屏幕后方而只能命中根覆盖时，近地也主动查询当前 native
  capture 的实际表示，不能把平坦根瓦片误当作局部精细地形。
- 输入在 guardCamera 中直接得到当前实际眼点和允许的请求姿态。
  默认 clearance 仍为2m，可由既有选项配置。只有估算表明当前
  地表相交时才约束；orbit/pan 优先保距反解 tilt，zoom 反解真实
  range，保留 pivot 与锚点。真实硬限位饱和到已接受姿态，
  不积累未被接受的角度或缩放债务；低一级或更低新地形不复播旧输入。
- 原 unknown-floor、orbitHold、terminal clearance producer、预热证书、
  deferred orbit catch-up 全部从普通浏览运行时删除，无两套默认路径。

### 2. 非阻塞当前地形采样及修正

ResidentEyeGround 仅调用 TerrainScene.queryGround；该方法借用当前
capture（必要时永久根 capture），由现有 Direct/Worker 的分片
数值查询读取当前驻留高程，不调用独立 TerrainHeightQueries，
不发起任何新的高程数据请求。最多一个采样生产者、有限32个邻域
标量样本、实际 capture revision 及距离校验，旧位置/旧捕获结果不能
改变新相机。高于地表足够距离时不进行无意义的点查询。
pause/destroy 取消，物理回执归还 capture。
新 terrain capture / 可见地形包围界变化时异步重新评价最新姿态；
单纯影像更新不触发相机移动。仅真实当前地表需要时才提出校正，
没有为了等待证明而产生的旧姿态重放。

诊断源区分 rendered-surface（驻留点/网格估算）、resident-region
（驻留区域近似约束）、reference-sphere（没有局部地形估计）。
terrainHeightMeters 在参考球兜底时为 null，minimumEyeHeightMeters
表示本次近似地板，而非数据生产者认证的最大高程。sampling 仅表示
驻留点采样中；普通浏览 pending 恒 false，不再把绝对高程证明
计入 scene ground 等待或精度降级。

## 三、回归重点

- 两个执行方式：冷态绝对定位、用户泰安11917.5m视距54.2°→73.4°，
  在真实冻结地形回执100–200ms延迟下、不等待细化，实际提交和每个
  可信鼠标包的接受姿态延迟；保留数百片以上已绘制地形、改变 heading
  再次进入 refining 时复测拉平/拉回，自动独立高程查询数必须为0。
- 泰安27步连续场景及小预算压力档：平移/缩放互逆、重复拉平不抬升
  range、真实近地平线限制、采样实际已驻留的眼点地形，校验调和后
  眼高不低于该估计+clearance；不把没有局部样本作为失败或等待理由。
- 原缩远和影像一致性、加载中中断以及局部投影和交互锚点回归仍保留；
  独立精确查询 API 仍由原数值核心和显式调用验证。
- 单元覆盖 geographic anchor/triangle 匹配、经度接缝、根概览近似、
  当前表示采样、一次生产者、过期 revision 拒收、取消归还、真地表
  接触时的 range/tilt 饱和及无隐藏输入债务。

不修改 CBDAM 记录格式、C++/Wasm ABI54、Worker protocol8，
不扩容当前 Desktop CPU/GPU，不更新远程数据服务。

## 四、验收和发布

最终发行包 `1611ba1b94583ce8fd174a0184758524373582c12681eb75b3576bea5bc8dc0a`。目标 Web 产品回归 17/17，所有测试浏览器 profile 移除、临时地形服务退出0、CPU/GPU/请求及 Core drain 回执完整。
无合成未知地形回执，冻结数据已存在记录完全保留。

| 执行方式 | 冷态定位首次实际提交(ms) | 1237片地形时首次拉平(ms) | 冷态拉平实际姿态P95(ms) | 高负载拉平实际姿态P95(ms) | 自动独立高程查询 |
| --- | ---: | ---: | ---: | ---: | ---: |
| direct | 2.5 | 2.8 | 1.3 | 4.2 | 0 |
| worker | 12.5 | 7.8 | 1.3 | 7.8 | 0 |

P95按真实鼠标包第一次呈现其已接受位移计算（允许后续合并帧），不是仅统计输入回执。本次冷态定位和拉平不依赖地形已收敛；该场景实测达标不替代完整硬件性能矩阵。

| 执行方式 | 近地平线距离(m) | 驻留眼点高程(m) | 最后实际眼高(m) | 最后实际倾角(°) |
| --- | ---: | ---: | ---: | ---: |
| direct | 4202.3 | 131.250 | 133.257 | 88.202 |
| worker | 4202.3 | 131.250 | 133.257 | 88.202 |

真实地表限制仍保留；保持 orbit 距离，反解实际 tilt，拉回从接受姿态立即响应。

证据：
- viewer_verify_output/web-product-7q_0q7ib/report.json：5项通过。
- viewer_verify_output/web-product-cjbyz8_s/report.json：12项通过。

Web三件套814822 B（Browser 608294、Worker 84319、Wasm 122209），较上次819185 B减少4363 B。
适用Web/CMake baseline、轻量核心门禁通过，无编译warning；精确提交候选的45个发行文件和21个站点文件逐字节匹配。
全 SDK 发布门禁仍在既有非Web Mini Program Wasm transport_hal_test.js:121 失败；实际 Unfunded collector attempted a read，期望 collector allocation failed。未宣称该门禁通过。
仅更新工作站18766后台人工服务，不更新49数据服务器、不执行preflight。
