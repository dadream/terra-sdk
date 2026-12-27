# TerraViewer API · 桌面 Web 0.2.0

[快速上手](QUICKSTART.md) · [架构](ARCHITECTURE.md) · [数据与影像](DATA_AND_IMAGERY.md) · [发行说明](RELEASE_NOTES.md)

Web 包中的 `terra_viewer.d.ts` 列出完整参数和返回类型。ESM 从 `@terra/sdk` 或静态包的 `./terra.mjs` 导入。全局脚本的 Viewer、输入绑定和图源工厂位于 `TerraWebSdk.viewer`，内置图层解析函数位于 `TerraWebSdk.imagery`。

## 创建与配置

`await TerraViewer.create(options)` 返回实例。实例创建成功后数据可能仍在加载。先处理创建时的异常，再按[场景状态](#进度限制和错误)更新页面。

| 配置 | 含义 |
| --- | --- |
| `canvas`、`viewport` | 传入已挂载的画布，以及 CSS 像素宽高 `width`、`height` 与像素比 `devicePixelRatio`。尺寸变化时调用 `viewer.resize(viewport)` |
| `mode` | `'globe'` 使用经纬度，`'planar'` 使用数据集的平面坐标 |
| `serviceOrigin`、`manifestPath` | 配置 Terra v1 服务。已有清单对象时可用 `manifest`，相对记录路径仍需能解析到数据服务 |
| `terrain: false` | 仅 Globe 可用，改为零高程参考球面。同时提供含纹理描述的图源或 `imagery: false`，省略地形清单及地形层级配置 |
| `imagery` | 传入图源，或省略以使用清单中的影像。Globe 传 `false` 关闭影像 |
| `workerUrl`、`wasmUrl` | ESM 默认按模块相对位置加载。使用全局脚本时显式指定对应文件，`workerUrl: null` 选择 Direct |
| `terrainPixelError`、`imageryPixelError` | 控制地形和影像的屏幕误差目标。桌面默认均为 1.25 CSS 像素。调整时一并检查内存占用与加载时间 |

## 一次点击能取到什么

```js
function onClick(event) {
  const rect = canvas.getBoundingClientRect()
  const hit = viewer.pickGround({x: event.clientX - rect.left, y: event.clientY - rect.top})
  // 只在当前页面显示，避免向日志服务发送精确位置。
  const result = document.getElementById('ground-height')
  if (result) result.textContent = hit ? hit.heightMeters.toFixed(1) + ' m (' + hit.status + ')' : ''
}
canvas.addEventListener('click', onClick)
// 卸载前调用 canvas.removeEventListener('click', onClick)
```

示例使用页面中的 `<output id="ground-height"></output>`，假设画布没有边框和 CSS 缩放变换。屏幕原点在画布左上角，单位为 CSS 像素，不乘设备像素比。Globe 坐标依次为经度、纬度和米制高程，Planar 使用数据集的本地 x、y 和米制高程。相机 `rangeMeters` 指眼点到目标的距离。

| 需求 | 调用 | 结果和代价 |
| --- | --- | --- |
| 点击可见地表 | `pickGround({x,y})` | 同步，依据最后提交的画面和最近可见交点。返回含 `coordinate`、`revision`、`mode` 的结果。天空、越界或没有可信帧时返回 `null` |
| 把坐标标在屏幕上 | `project(coordinate)` | 读取返回的 x、y 与可见性，随相机更新标签 |
| 在已知坐标读取显示地表 | `sampleRenderedSurface(coordinate)` | 同步，结果随显示切面变化 |
| 从驻留地形获取高程 | `await sampleTerrain(coordinate)` | 无额外请求。无数据时高度为 `null` |
| 主动查询地形 | `await queryTerrain(coordinate, {signal})` | 可能下载独立记录，支持取消。检查可用性和采样间距 |

`source: 'rendered-surface'` 表示当前显示几何，状态可能是 `ready` 或 `approximate`。同步拾取可能等待 GPU，适合点击或节流后的指针操作。参考球面返回 `source: 'reference-sphere'`、`status: 'reference'` 和零高程，它的真实高程采样与查询均为 `unavailable`。

`queryTerrain` 的 `sampleSpacingMeters` 表示采样间距，`verticalAccuracyMeters` 为 `null`。无法从屏幕误差或采样间距推断数据源的垂直精度。暂停、销毁或中止 `AbortSignal` 都可能取消查询，调用方需处理 Promise 拒绝。

## 运行时操作

| 入口 | 用途 |
| --- | --- |
| `bindInteraction(viewer, canvas)` | 绑定浏览器输入。自定义控制器可投递 `interaction.begin/update/end/cancel`，避免重复绑定 |
| `viewer.camera` | `getView/setView`、`zoomBy/panBy/orbitBy`、`setTilt/topDown/northUp`。Globe 环绕视图可用 `flyTo/showGlobe`、`playRoute`、`stopMotion` |
| `resolveImageryProfile(name, credential, textureId, proxyOrigin)` | 内置 `tianditu-img-c`、`tianditu-img-w` 和 `blue-marble`。参见[矩阵与服务路径](DATA_AND_IMAGERY.md) |
| `viewer.imagery.setSource(source)` | 切换图源。Globe 传 `false` 切至仅地形，状态 ID 为 `none`。实际生效与请求状态分别见 `getStatus().imageryId`、`requestedImageryId` |
| `viewer.environment` | 通过 `getAtmosphere()` 和 `setAtmosphere(options)` 查看或调整光照与雾效 |
| `viewer.setPois / clearPois / pickPoi` | 更新、清空与拾取兴趣点 |
| `viewer.setRoute / getRouteView / clearRoute` | 显示、取景与清除路线 |
| `viewer.pause / resume / resize` | 处理后台、恢复、尺寸及 DPR 变化 |
| `viewer.destroy()` | 解除宿主事件与输入绑定后调用并等待完成。调用方负责取消自身的异步加载 |

## 进度、限制和错误

`statechange` 通知宿主重新读取状态。卸载前用同一函数调用 `off`。

```js
function refresh() {
  const scene = viewer.getSceneState()
  if (scene.error) return '加载失败'
  if (scene.ready) return '当前视图已达标'
  if (scene.settled) return '已停止细化，请检查限制原因'
  return scene.coverage.available ? '正在更新' : '等待首帧'
}
const renderStatus = () => { statusElement.textContent = refresh() }
viewer.on('statechange', renderStatus)
renderStatus()
// 卸载时调用 viewer.off('statechange', renderStatus)
```

`statusElement` 为宿主提供的状态文本节点。`coverage.available` 表示已有完整覆盖，`coverage.current` 表示准备和显示的视图已与请求一致。`camera.arrived` 表示飞行完成。切换图源时应以 `getStatus().imageryAttributions` 显示实际署名。

加载中查看 `waitingReasons`。`settled` 表示当前没有待完成的工作且没有场景错误，达到来源或资源上限也可能进入此状态。需要最终精度时检查 `ready`，并处理 `source-limited`、`capacity-limited`、`degraded` 和 `failed`，避免无限等待。通过 `limitationReasons`、`terrain.targetMet` 和 `imagery.targetMet` 定位原因。网络恢复后可调用 `viewer.retryFailed()`。只记录必要状态和错误分类，分享前按[凭据和诊断说明](DATA_AND_IMAGERY.md#鉴权署名和故障排查)脱敏。
