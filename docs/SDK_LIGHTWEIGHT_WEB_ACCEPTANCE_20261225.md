# 泰安缩远、光照和天空实景复测

2026 年 12 月 25 日 16:04，工作站 18766 已更新至 `195e9cc`。用户在 R28b 上确认缩近、平移、拉平、旋转及交互响应符合当前功能要求。本次复测处理缩远闪烁和渲染效果，保留远端数据服务原状。

## 缩远闪烁

旧版将所有可见地形分区能共用的最粗祖先层级作为整幅画面的上限。边缘缺图会连带降低中心的分辨率。旧断言沿用了同一个上限，即使整屏变糊也能通过。

现在[影像规划器](../sdk/js/imagery/imagery_planner.js)根据上次实测视图估计缩远层级，优先采用相同视角的已测结果。[地形场景](../sdk/js/terrain/terrain_scene.js)拿到 GPU 反馈后用实测目标修正估计。[绑定解析器](../sdk/js/imagery/tile_binding_resolver.js)按地块查找目标，缺少对应父瓦片时可继续用已驻留的子瓦片。新露出的区域逐步补齐。最终仍按实测目标统一提交。

同一台工作站的天地图 Worker 页面，泰安 117.10241664°E、36.20285754°N，倾角 45°，从 1,609.03 m 连续滚轮缩远 12 格到 6,791.23 m。鼠标位于画布宽度的 62%、高度的 69%。两版的最终目标均为 L15。下表按到达最终相机位置后的 GPU 采样计时。

| 实景指标 | [R28b 原始记录](../viewer_verify_output/web-accept-1225-1400/r28b-real/case.json) | [修复版原始记录](../viewer_verify_output/web-accept-1225-1400/v3-real/case.json) |
| --- | --- | --- |
| 停轮后采样数 | 13 | 18 |
| 光标周围 5,300 像素 | L17 → L13 → L15 | L17 → L15 |
| 相邻样本中降至 L15 以下的像素次数 | 1,402,320 | 0 |
| 首次采到光标区域全部达到 L15 且不再变化 | 约 5.13 秒 | 约 0.63 秒 |
| 首次采到全屏目标提交 | 约 5.13 秒 | 约 5.83 秒 |

两次在线采样包含网络波动和额外的 GPU 读回，只用于定位画质变化。新露出的地面仍需等待下载。此次没有证明全屏收敛提速。

[缩远回归](../tests/web_sdk/interaction_visual_driver.js)覆盖冷缓存、热往返、单格及分段停轮。使用真实渲染资源和深度顺序，逐像素比较相同视角下前一帧、当前帧与最终目标，对同一几何额外核对对应图源及已驻留的祖先链。分段停在 L16 且只有 L17 和 L15 时，可保留对应的 L17 子瓦片直到 L16 到达。原 12 格路径仍检查过细残留，热缓存与最终提交必须准确。正式产品回归中 Direct、Worker 各 45 个采样，光标欠清和停轮回退均为零。

## 光照和大气

地表法线光照、天空散射、太阳和可选雾都已有实现。旧版把本地方位和天顶角直接当作固定世界方向，且大气密度只在光路中点取样，近地空气的贡献偏低。现在[天空和地表](../adapters/webgl/viewer_environment.js)共用按观察目标当地东、北、天顶转换的太阳方向。天空沿路径采样四次，对输出做显示编码，并随日照和大气密度衰减星光。页面“观察太阳”将相机朝向对准太阳，倾角调至 83°，避免太阳被顶栏遮挡。

实景对照位于 117.093°E、36.22358°N，距离 11,917.5 m，倾角 82°，朝向 25°。可在[工作站天地图](http://127.0.0.1:18766/demo/globe/?imagery=tianditu-img-c)打开“环境”，依次切换太阳、雾和“观察太阳”。下列截图保存在本机测试数据盘。

| 设置 | 修复前 | 修复后 |
| --- | --- | --- |
| 默认光照 | [旧画面](../viewer_verify_output/web-accept-1225-1400/r28b-real/default.png) | [新画面](../viewer_verify_output/web-accept-1225-1400/v3-real/default.png) |
| 近地平线，方位 25°、天顶角 89° | [旧画面](../viewer_verify_output/web-accept-1225-1400/r28b-real/low.png) | [新画面](../viewer_verify_output/web-accept-1225-1400/v3-real/low.png) |
| 夜间，SDK 天顶角 115° | [旧画面](../viewer_verify_output/web-accept-1225-1400/r28b-real/night.png) | [新画面](../viewer_verify_output/web-accept-1225-1400/v3-real/night.png) |
| 新版地表对照 | [关闭太阳](../viewer_verify_output/web-accept-1225-1400/v3-real/unlit.png) | [默认光照并开启雾](../viewer_verify_output/web-accept-1225-1400/v3-real/fog.png) |

在 1660 × 857 截图的天空区域（横向 355 至 1294，纵向 76 至 112），默认白天与夜间的蓝色通道均值从 39.0 / 43.2 变为 147.6 / 5.4。地表仍用环境光与漫反射乘以纹理颜色，暗纹理不会自动提亮。雾默认关闭。动态投影阴影、地表自动曝光和按高度积分的远山空气透视留待后续。

## 发布检查

运行时 `1d9c13916b86e3294578809b8c5824ce99a259941bef8f41316906b4db3be6df`，ABI 55，Worker 协议 9。Web 三文件共 665,523 B，上限 665,600 B。候选、发布目录和部署站点的 Web 下载包 SHA-256 均为 `a59d0cef339b76b0505834392fa5c28797cc54e4c2748b686853bac474237b50`。

- [全仓基线](../viewer_verify_output/web-accept-1225-1400/v3/baseline.log)和 [SDK 发布检查](../viewer_verify_output/web-accept-1225-1400/v3/sdkgate.log)通过，编译警告为零。
- [产品用例 38/38](../viewer_verify_output/web-product-otoe4zjf/report.json)、[浏览器组合 12/12](../viewer_verify_output/web-product-zvhyttu1/report.json)、[WebGL 像素校准 78/78](../viewer_verify_output/web-accept-1225-1400/v3/pixels.log)和[部署验证 6/6](../viewer_verify_output/web-deployment-xe973o2n/report.json)均通过。
- [实景检查清理记录](../viewer_verify_output/web-accept-1225-1400/v3-real/report.json)确认测试进程、浏览器临时配置、SDK 资源和上游连接均已清理，保留工作站后台服务。
- 本次为功能修复。未据此签发 M3 或 M4，完整性能门禁仍需另行复验。
