# 桌面地形在跨区导航后的容量与回访回归

2026-12-27，离线验证。Web v1 签发标签已经能复现这两个问题。公开分支接入新图源和地形启动包之前，节点回收和切面保护就存在缺口。

## 复现范围

远景相机取自问题面板，中心为 35°21′42.9″N、100°57′00.5″E，距离 10,700,089.7 m，方位与倾角均为 0°。原报告没有视口和操作序列。测试采用 1919 × 936、30° 垂直视场角，构造如下两条路径。首次直接打开该远景可以收敛。

- 稠密地形从远景开始，在 100°E 至 114°E、35°N 至 39°N 内逐行访问 75 个 45 km 近景。第 25 站和第 75 站后分别回到同一远景，共 78 个停靠视角。
- 稀疏地形保留 48 次跨区高倾角跳转、连续与非连续相机替换、请求取消、暂停和销毁检查，共 53 个停靠视角。

两条路径都使用真实 Wasm 和仓库内的 [CBDAM 导航样本](../testdata/miniprogram/navigation_terrain/README.md)。根记录必须命中。稠密路径在实录正样本外返回样本库中一份合法的 64 × 64 零残差 DETAIL，稀疏路径在这些位置模拟带无后代证明的 404。两条路径均不访问服务器。这里验证数值切面收敛和资源回收。实际地形库与浏览器的独立验证见[网关方案](SDK_TERRAIN_IMAGERY_GATEWAY_PLAN.md)。

## 版本对照

每版使用相应 Git 版本的 JS、Wasm 适配器和对应 Wasm。各版沿用同一份回归程序和相机参数。桌面预算为 8,192 个节点、20 MiB 解码记录、80 MiB 高度和 160 MiB Wasm，目标误差 1.25 px。

| 版本 | 原导航回放 | 新稠密回归，Direct 和 Worker 的结果一致 |
|---|---|---|
| Web v1，`346d1c8` | 通过 | 第 21 站快照失败，第 25 站节点满，回到远景仍受限 |
| 公开分支修复前，`22994e1` | 通过 | 与 Web v1 相同 |
| 首轮修复，`1c9baa3` | 通过 | 第 21 站快照失败，容量问题未再出现，整项仍判失败 |
| 加入活动拓扑保护 | 通过 | 78/78 收敛，成功回收 9,444 次，停靠时采样峰值 4,139 个节点 |

最后一行两次回访分别为 4,095 和 4,139 个节点，地面高度与首次一致。另测稀疏路径，两种执行方式各通过 53/53 个视角，实际取消 6 次模拟传输，清理后无残存任务、切面或 Worker。

另用同一修复版 Wasm 在 Direct 下做两组离线压力测试。每组使用 36,302 字节的真实启动包和合成补充数据。两组停止操作、回访给定远景、重试和返回首页均收敛。销毁后 CPU 计费和残余任务均为零。压力测试单独记录，常规门禁采用上表的短路径。

| 缺少实录的 DETAIL 处理 | 快速换区 | 取消次数 | 节点采样峰值 | 挂载输出目录 |
|---|---:|---:|---:|---|
| 有效零残差 | 2,200 | 7,830 | 4,096 | `storage-probe-new-cancel-pcNtlW/` |
| 仅精确 404 | 550 | 2,268 | 8,188 | `storage-probe-new-sparse-aGKeBG/` |

旧版 [terrain_navigation_test.js](../tests/js/terrain_navigation_test.js) 以 65,536 个节点运行三档精度切面回放和调度检查。它在四版上用 Web v1 的同一份 `replay.json` 都通过。此次新增的稠密路径在同一实例内持续换区，要求触发实际回收，每个停靠视角都需满足相机版本、误差、零待重建高度和请求排空检查。中途受限会保留错误明细，在回访时一并判失败。

### Web v1 的用例如何延续

从 `346d1c8` 到 `62ddfdb`，[数值导航](../tests/js/terrain_navigation_test.js)和 [WebGL 完整切面回放](../tests/web_sdk/lightweight_full_navigation_test.js)的脚本内容均未改变。公开分支调整了生成对照输入的方式。本轮给 WebGL 失败路径加了诊断记录，原来的切面成员和预算断言仍然生效。

| 检查内容 | 原始输入和当前入口 |
|---|---|
| 历史渲染器可见块 | Web v1 每次使用旧 Wasm 生成输入。当前 [verify_miniprogram_wasm.sh](../scripts/verify_miniprogram_wasm.sh) 仍独立运行旧 Wasm，用 `surface_reference.js --check` 比对原几何摘要及[固定样本](../testdata/miniprogram/lightweight_terrain/README.md)中的 79、110、450 个可见绘制项 |
| 轻量核心和 WebGL 闭合切面 | [verify_lightweight_core.sh](../scripts/verify_lightweight_core.sh) 和 [verify_web_sdk.sh](../scripts/verify_web_sdk.sh) 各自用当前 Wasm 从地形记录生成完整切面，对照同一固定样本，再运行各自的导航回放。对照样本独立保存，候选版本不会重写它 |
| 桌面长距离回访 | [terrain_storage_navigation_test.js](../tests/js/terrain_storage_navigation_test.js) 直接读取桌面配置。首轮修复加入稀疏路径，本轮保留该路径并增加稠密路径。两种执行方式都在轻量核心门禁中运行 |

因此旧用例通过可以证明给定的切面和调度行为符合当时的预期。若要检出本次故障，还需在同一实例、实际桌面额度下积累足够多的异地节点并检查回访。无法仅凭用户面板推断当时的完整操作轨迹。

## 两条失效路径

1. **存储没有可回收的候选。** [地形重建](../sdk/src/frame/terrain_storage.cpp)一次可生成四个子级高度节点。其中部分节点从未触发外部下载。旧版宿主只追踪已成功提交的 DETAIL，也会漏掉已观察但被取消的请求。第 25 站达到 8,192 个节点，回到远景仍有 8,191 个节点和 19 个待重建高度。当前请求、排队请求均为零，此时没有可唤醒重建的网络事件。首轮修复增加有界扫描，并在 [JS 导航](../sdk/js/terrain/terrain_navigation.js)中保留中断请求的身份以便回收。
2. **回收误删切面所需的高度。** 宿主按相机版本识别候选。当前请求列表可能略过已有高度的祖先、视野外叶片和地平线依赖。第 21 站的诊断记录显示，宿主删除了仍在活动拓扑中的 `L8/-134217728/125829120/-58720256`。该块没有显示在屏幕上，完整切面仍需其片段。读取时所需片段掩码为 1，实际为 0，最终出现 `Complete terrain capture unavailable`。这时只有 4,058 个节点。修复后，[批量回收接口](../adapters/wasm/lightweight/terra.cpp)调用 [evict_inactive_node](../sdk/src/frame/terrain_model.cpp)，先检查活动拓扑。被拒绝的候选留待后续视角再判断。原生显式 `erase_node`、C ABI 布局和节点预算保持原状。

## 复跑与证据

在公开工作树中使用已构建的 Wasm 单独复跑。末尾可追加 `direct dense` 或 `worker sparse` 等组合。完整构建入口为 [verify_lightweight_core.sh](../scripts/verify_lightweight_core.sh)。原生 [terra_sdk_frame_terrain_model](../tests/sdk/terra_frame_terrain_model.cpp) 另查活动节点拒绝缓存回收、显式删除和快照租约。

```bash
scripts/with_public_output.sh timeout 180s node tests/js/terrain_storage_navigation_test.js \
  viewer_verify_output/lightweight_batch/build/terra_batch.wasm
```

历史对照用 `git archive` 分别导出每个版本的 `sdk/js`、`adapters/wasm/lightweight`、`adapters/wasm/terra_imports.js` 及导航样本，把同一份 [terrain_storage_navigation_test.js](../tests/js/terrain_storage_navigation_test.js) 放在各自的 `tests/js/`，从该版本目录使用对应 Wasm 分别执行 `direct dense` 和 `worker dense`。旧版本应以断言失败退出。保留相应错误明细，避免将加载失败误判成复现成功。

本机证据位于挂载输出目录 `viewer_verify_output/storage-webv1-FdEKGQ/`。前三版依次对应 `webv1/`、`public/`、`fixed/` 中的 `release-direct.log`、`release-worker.log`。本次修复结果在 `rebuilt/release.log`。各目录的 `legacy.log` 保存旧回放验证。隔离诊断记录在 `inspect/audit.log`。

| Wasm | SHA-256 |
|---|---|
| Web v1 与公开分支修复前 | `bbdd9ad91e72478dbe27f88df23df59edd1e0e870f565c2e04edc4a55858388b` |
| 首轮修复 | `2f9fc958fde8451fc00ffd059c8315e080b3aff3a21558438a04491884560e62` |
| 加入活动拓扑保护 | `983d31fbaa0596154f5a005f6b086b0abbf7aa6f3e7df21278654126b3b32d26` |
