# 固定选级输入的 Web 回放

本工具用相同的完整 LOD 元数据，连接 Native SDK 目标参考与实际 Web 的记录生产、
高程重建、网格交接、影像调度和 WebGL 显示。它用于隔离问题，不提供产品性能验收。
普通流式场景的期限、精度和首尾集合检查继续保留。

## 输入与就绪边界

不可变的离线源文件不等于不变的选级输入。C API 根据当前记录及高程缓存生成
`lod_resource_state`，包含根就绪、细节就绪、不可用细节和高程区间四个部分。
同一批源字节在不同阶段可形成不同输入；单个摘要也不等于已经归档的输入快照。

2026-11-08 的三次连续反向旋转诊断中，Direct 和 Worker 在第三次运动里仍各有
三种实际输入摘要，尽管两次返回的地形集合已经相同。热缓存不能替代输入冻结。
证据为 `viewer_verify_output/globe_input_replay_20261108/warm-analysis.json`。

数据就绪也不能由快照替代。首次冷启动直接安装完整元数据时，内核在原30秒内
到达1371个可见片段，实际高程生产及显示交接仍未赶上；该次准备失败保留在
`replay-v1/`。当前工具先执行正常发现，再在没有高程续作和未发布网格计划的边界
安装快照。发现、冻结后的准备和返回收敛各自仍使用原30秒期限。它们是独立阶段，
不应把总准备成本或暖缓存结果当作冷启动性能。

## 私有构建和所有权

`tests/wasm/terrain_input_replay` 通过一个私有翻译单元编译原来的 C API 文件。
四个选级入口在测试中经过输入保护，记录安装后的真实入口及新选级次数。
新选级前后检查整个元数据的 SHA-256；实际记录与高程版本继续递增。
初始化和销毁沿用原实现。产品源码、ABI48、Worker协议49和分发导出不增加回放接口。

这里固定的是提供给选级器的可用性和高程描述，并不声称这些载荷在 Web 生产端
已经驻留。生产端仍依据实际记录、高程和 GPU 状态补齐依赖。这是反事实隔离，
不能用其耗时或就绪声明替代普通流式场景的验收。

私有输入格式为24字节小端头、三个16字节空间键区段和32字节高程区间行。
最多16384行，要求唯一且按数值排序，拒绝非有限或倒置的高程区间。
安装失败不会替换旧状态；在途生产返回忙状态，不能被强制打断。
安装时记下选级调用序号，之后才出现的新调用必须消费该快照；先前保留的显示
与回执继续保有原来的来源，不能重新标成冻结输入。

测试运行时在共享账本预留2MiB，覆盖快照、编码及跨 Worker 的数值工作空间。
实际 C++ 快照容量单独回报并核对。发现阶段已经准备的普通载荷仍受原预算管理。
Worker终止后才归还测试额度；源重置与销毁清除私有上下文。回放符号、构建产物及
输入数据只放在测试输出目录，不能进入 SDK 分发包或手工应用。

## 复现

先确认数据盘挂载可读。下面每次采集均使用新的输出目录。

```bash
mountpoint -q viewer_verify_output
node scripts/benchmark_globe_core.js viewer_verify_output/NEW_NATIVE_SOURCE
```

这个 Native 诊断保留原桌面运行时的停止结果，整体退出2不代表 SDK 冻结段失败。
回放准备器单独检查 SDK 的17个冻结姿态、完整元数据、独立摘要、目标和关闭回执；
不能把桌面目标参考适配器说成原桌面运行时性能。

私有 Wasm 构建及 Node 合同已经加入 `scripts/verify_miniprogram_wasm.sh`。
定向迭代可在仓库的 Emscripten 镜像内运行：

```bash
emcmake cmake -S tests/wasm/terrain_input_replay \
  -B viewer_verify_output/native_terrain_input_replay_contract/build -DCMAKE_BUILD_TYPE=Release
cmake --build viewer_verify_output/native_terrain_input_replay_contract/build --parallel 4
node tests/wasm/terrain_input_replay_contract.js \
  viewer_verify_output/native_terrain_input_replay_contract/build/terrain_input_replay.wasm \
  workspace_old/build/wasm/terra_sdk.wasm
```

在工作站用真实硬件浏览器采集：

```bash
python3 -B scripts/benchmark_navigation.py --case oblique-reverse --backend both \
  --wasm viewer_verify_output/native_terrain_input_replay_contract/build/terrain_input_replay.wasm \
  --tile viewer_verify_output/terrain_capacity_20261022/hardware/site/tile.png \
  --browser viewer_verify_output/vertical_scale_20261016/hardware_chrome155/chromium.sh \
  --input-replay-source viewer_verify_output/NEW_NATIVE_SOURCE/report.json \
  --output viewer_verify_output/NEW_WEB_REPLAY --visual
python3 -B scripts/check_navigation.py viewer_verify_output/NEW_WEB_REPLAY
```

目前该模式限定于既有八秒反向旋转案例，不与实时影像、源采集、CPU采样、可信
指针性能或另一份 SDK 快照混用。声明、完整快照、Native原报告和实际测试二进制
都归档并散列。报告使用 `fixed-lod-metadata-test-build` 标识，
`productTimingEligible=false`；应用仍消费正常分发包。

## 独立验收

Python 验收器独立编码完整输入，核对 Native 的17个姿态、每个完成的 Web 回执、
原生入口的前后保护计数、实际端点的空间集合和原收敛条件。测试覆盖缺失快照、
伪造保护计数、错源、错所有者、遗漏回执、源数据篡改及把发现阶段延长到30秒以上。

启用 `--visual` 后，两份端点 PNG 都必须来自实际提交，并携带同次显示的空间
集合与回执。验收核对文件散列、尺寸、非空内容和提交来源，再独立解码并比较
全部RGBA字节。不同压缩方式及等价RGB存储可以相同；任意颜色或alpha像素变化、
空白图和错误提交均被拒绝。失败回报实际变化的像素数、通道数和最大通道差值，
不使用采样或容差替代精确比较。
这是固定端点的重复性，不是每帧连续画质、地理纹理接缝、真实网络或设备验收。

## 当前结果和未闭合问题

`replay-final/` 的四次复验均满足完整元数据保护、Native1371片段目标、原精度和
各阶段30秒期限，首尾四类空间集合均相同。但其中一次 Direct 的实际端点图像
有1个像素、3个颜色通道变化，最大通道差值为2。因此整组严格验收失败；
不能把集合重复性记为图像稳定性通过。原采集、编码字节检查失败和完整RGBA
检查结果分别保留在 `replay-final/`、`replay-final-acceptance.json` 和
`replay-final-rgba-acceptance.json`。

独立的 `render-diagnostic-v1/` 两次 Direct 诊断再次出现一次单像素变化。
其首尾相机和投影矩阵、1409条命令的顺序及所记录CPU几何指纹相同，但该观察
没有完整GPU索引和纹理载荷身份，不能据此归因于驱动或排除渲染器问题。
这批额外观察有开销，只用于定位，不用于产品耗时或内存验收。

`render-diagnostic-v2/` 进一步只读回查全部几何GPU缓冲，首尾指纹相同，仍有
一次单像素差异。`render-diagnostic-v3/` 还回查实际影像的全部九级mip及采样
参数，两次的内容指纹与像素均相同；这两次观察没有复现失败，不能替代原失败
样本的纹理证据，也不能把读回操作视为修复。额外检查使用FNV1a64定位变化，
不是完整渲染状态、浏览器合成状态或驱动归因证明。

完整工程门禁还暴露了普通SDK路径的容量丢唤醒：生产端清理已经释放容量，
异步失败返回后才登记的等待却错过了该通知。修复及确定性反例见
[SDK_GLOBE_CAPABILITIES.md](SDK_GLOBE_CAPABILITIES.md#imagery-capacity-notification-handoff)
和 `imagery-wake-proof.json`。该修复位于SDK运行时，不依赖回放模式；它不解释或
豁免前述像素变化。修复后的采集另存 `replay-repaired-final/`，保留旧版本的全部失败。
首次修复后准备因失败门禁尚未重建分发包而停止，未创建浏览器或临时HTTP服务；
该次另存 `replay-repaired-staging-failure.json`，不能算作一次飞行采集。

修复后重新采集的四次测试（每后端两次）全部通过完整输入、Native1371片段目标、
原精度/期限及端点RGBA比较，八份端点图像的解码散列也相同。独立结果见
`replay-repaired-final-acceptance.json` 和 `functional-isolation-repaired.json`。
这是一组通过的隔离案例，不能据此关闭先前单像素变化的原因调查，或接受普通
流式返回一致性、连续画质和50ms可见响应。

所有页面、上下文、进程和临时 HTTP 服务均在采集的 finally 路径关闭，运行时额度
归零；最终服务观察使用控制面。18766手工服务保持运行，不部署49服务器。

## 普通流式输入的只读捕获

`--capture-native-inputs` 使用同一私有测试构建，在普通准备和返回端点读取
Native 实际使用的四个完整输入区段，不安装或冻结元数据。56字节小端头另外
保存选级调用、控制器代际、记录版本和高程版本；每个字段都必须与同次消费
回执一致。空目标查询尺寸，短缓冲不写入，最多16384行，返回的 JS 数组拥有
自己的数据。产品 Wasm 不导出捕获函数；普通应用、ABI48及Worker协议49不变。

可选的 `--capture-height-keys` 读取最多16个明确空间键的 JSON 数组。探针记录
该区间是否仍与当前生产者一致、实际/有效高程片段掩码、细节就绪及重建掩码，
帮助区分旧输入、缺失唤醒与同一节点内的片段边界。它不是完整高程载荷证明。
测试账本预留2MiB诊断工作空间，Worker终止后归还；报告归档及额外 JS 观察
对象不用于产品内存或延迟验收。此模式拒绝冻结回放、CPU/管线采样、实时源和
另一份 SDK 快照，保留原精度、容量配置、八秒动作及各端点30秒期限。

```bash
python3 -B scripts/benchmark_navigation.py --case oblique-reverse --backend both \
  --wasm viewer_verify_output/native_terrain_input_replay_contract/build/terrain_input_replay.wasm \
  --tile viewer_verify_output/terrain_capacity_20261022/hardware/site/tile.png \
  --browser viewer_verify_output/vertical_scale_20261016/hardware_chrome155/chromium.sh \
  --output viewer_verify_output/NEW_NATIVE_INPUT_CAPTURE --capture-native-inputs --trusted-input
python3 -B scripts/check_native_input_capture.py viewer_verify_output/NEW_NATIVE_INPUT_CAPTURE
python3 -B scripts/check_navigation.py viewer_verify_output/NEW_NATIVE_INPUT_CAPTURE
```

两个校验器有不同的退出条件。前者独立编码、散列完整输入并核对操作来源及
关闭回执，输出 `captureEvidencePassed`；后者仍执行普通功能验收。前者通过
时仍保留后者的完整失败，始终写入 `sdkProductAccepted=false` 和
`productTimingEligible=false`。六组反例测试和真实 Wasm 合同覆盖篡改区间、
错操作、冻结混用、非规范/超限输入、伪造掩码、短缓冲及观察后产品行为不变。

### 已隔离的高度区间依赖，2026-11-09

证据保存在 `viewer_verify_output/globe_lod_inputs_20261108/`，保留目录创建时的日期。
`live-input-v2/`、`live-input-v3/` 的两个后端都满足完整输入与同次回执的关联。
普通首尾可见集合仍为1361和1371；没有冻结上下文，清理后运行时额度为零。

将捕获输入送入独立 Native 选级器，固定相机、阈值和原生产库，得到：

| 根/细节可用性 | 高程区间 | 可见片段 | 内核收敛 |
| --- | --- | ---: | --- |
| 初始 | 初始 | 1361 | 是 |
| 返回 | 初始 | 1361 | 是 |
| 初始 | 返回 | 1361 | 否 |
| 返回 | 返回 | 1371 | 是 |

保留控制器从初始输入切换到返回输入，与全新控制器消费返回输入得到相同1371集合。
因此这批差异不需要控制器历史才能出现；完整元数据中的可用性与高程共同改变
了已收敛目标。它是因果隔离，不是浏览器性能或真实载荷就绪证明。

Worker有80个原区间变化和207个新增区间，Direct分别为86和225；没有一个变化
属于初始已就绪细节。44次有界缩减找到下面三个已有区间变化，在返回可用性下
就足以产生完整1371目标（不声称它是唯一原因或全局最小集合）：

| 空间键 level/i/j/k | 初始区间（米） | 返回区间（米） | 初始片段掩码 |
| --- | --- | --- | ---: |
| 29/-134217728/121487360/-55123968 | 682.484375..887.140625 | 604.4375..887.140625 | 1 |
| 29/-134217728/121487360/-55107584 | 643.859375..832.71875 | 583.828125..832.71875 | 2 |
| 31/-134217728/121405440/-55103488 | 351.359375..493.296875 | 351.359375..533.875 | 2 |

三个节点有效片段掩码均为3。初始仅有一个片段实际显示和缓存，探针的区间与
生产者版本均为当前；返回时两个片段齐备且细节就绪。因此已观察端点不支持
“旧区间没有重新选级”的解释。当前 C API 将任意已缓存片段合成一个节点区间，
选级器再用整节点包围盒计算投影误差；未活动一侧后来进入缓存会扩大区间。
下一步需要验证片段高程边界、实际活动域和精度就绪的契约，不能由缓存偶然性
决定误差范围。这个问题与此前已经修复的后代区间污染祖先不同。

只在私有副本中试验“两个有效片段齐备才发布区间”，仍得到1371→1376，
两个后端均失败。删除未就绪细节的区间也使 Native 无法收敛。所有失败保存于
`complete-range-pilot/`、`height-trials.json` 及原始日志；这些候选没有进入产品。
后续修复必须给缺失边界提供正确的保守来源，并分别验证片段活动、细化和合并
使用的边界，不能冻结三个键、过滤区间或改小阈值来通过这个场景。

本次交付只增加可复用测试和证据，不修改生产 SDK 或手工服务。普通流式一致性、
历史单像素原因、连续变化影像、全事件可见50ms、剩余 Native 生命周期及通用
协调层提取仍未完成。

归因边界复核：三个节点的重建掩码也从0变为3，现有整节点区间不能区分原活动
片段继续细化与新增另一侧片段各自的贡献。因此未活动一侧进入缓存不是已证明
的唯一原因；需要先逐片段捕获独立区间、样本身份和重建来源，再决定产品修复。

本里程碑完整基线和 SDK 发布门禁通过，包括38个 SDK Native 测试、402个 Web
检查和9份捕获，三个门禁日志均无 `warning:`。门禁结束时12份冻结输入均一致；
之后仅补充本段归因边界和结果说明。重建的生产浏览器、Worker、Wasm 与18766
手工服务资产散列全部相同，部署不适用。五组采集的九次尝试（含失败）均关闭
自有进程与浏览器，运行时额度归零；控制面审计确认手工服务实例未变，连续10秒
观察无其持有的IPv4上游49连接。提交和最终交付回执见该证据目录。
