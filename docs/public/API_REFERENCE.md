# TerraViewer API

[快速上手](QUICKSTART.md)演示创建与卸载。完整类型随包提供，入口为 `terra_viewer.d.ts`。Web ESM 从 `@terra/sdk` 导入，独立浏览器脚本从 `TerraWebSdk.viewer` 读取。

## 一次点击能取到什么

```js
function onClick(event) {
  const rect = canvas.getBoundingClientRect()
  const hit = viewer.pickGround({x: event.clientX - rect.left, y: event.clientY - rect.top})
  if (!hit) return
  if (hit.mode === 'globe') {
    console.log(hit.longitudeDegrees, hit.latitudeDegrees, hit.heightMeters, hit.status)
  } else {
    console.log(hit.x, hit.y, hit.heightMeters, hit.status)
  }
}
canvas.addEventListener('click', onClick)
// 卸载前调用 canvas.removeEventListener('click', onClick)
```

此例假设画布没有边框和 CSS 缩放变换。屏幕原点在画布左上角，单位为 CSS 像素，不乘设备像素比。Globe 坐标依次为经度、纬度和米制高程，Planar 使用数据集的本地 x、y 和米制高程。相机 `rangeMeters` 指眼点到目标的距离。

| 需求 | 调用 | 结果和代价 |
| --- | --- | --- |
| 点击可见地表 | `pickGround({x,y})` | 同步，依据最后提交的画面和最近可见交点。返回含 `coordinate`、`revision`、`mode` 的结果。天空、越界或没有可信帧时返回 `null` |
| 把坐标标在屏幕上 | `project(coordinate)` | 读取返回的 x、y 与可见性，随相机更新标签 |
| 在已知坐标读取显示地表 | `sampleRenderedSurface(coordinate)` | 同步，结果随显示切面变化 |
| 从驻留地形获取高程 | `await sampleTerrain(coordinate)` | 无额外请求。无数据时高度为 `null` |
| 主动查询地形 | `await queryTerrain(coordinate, {signal})` | 可能下载独立记录，支持取消。检查可用性和采样间距 |

`source: 'rendered-surface'` 表示当前显示几何，状态可能是 `ready` 或 `approximate`。同步拾取可能等待 GPU，适合点击或节流后的指针操作。参考球面返回 `source: 'reference-sphere'`、`status: 'reference'` 和零高程，它的真实高程采样与查询均为 `unavailable`。

## 运行时操作

| 入口 | 用途 |
| --- | --- |
| `TerraViewer.create(options)` | 异步初始化。必填画布、模式与视口。Globe 下可传 `terrain: false` 使用参考球面，传 `imagery: false` 关闭影像 |
| `bindInteraction(viewer, canvas)` | 绑定浏览器输入。自定义控制器可投递 `interaction.begin/update/end/cancel`，避免重复绑定 |
| `viewer.camera` | `getView/setView`、`flyTo/showGlobe`、`zoomBy/panBy/orbitBy`、`setTilt/topDown/northUp`、`playRoute`、`stopMotion` |
| `resolveImageryProfile(name, credential, textureId, proxyOrigin)` | 内置 `tianditu-img-c`、`tianditu-img-w` 和 `blue-marble`。参见[矩阵与服务路径](DATA_AND_IMAGERY.md) |
| `viewer.imagery.setSource(source)` | 切换图源。Globe 传 `false` 切至仅地形，状态 ID 为 `none`。实际生效与请求状态分别见 `getStatus().imageryId`、`requestedImageryId` |
| `viewer.setPois / clearPois / pickPoi` | 更新、清空与拾取兴趣点 |
| `viewer.setRoute / getRouteView / clearRoute` | 显示、取景与清除路线 |
| `viewer.pause / resume / resize` | 处理后台、恢复、尺寸及 DPR 变化 |
| `viewer.destroy()` | 解除宿主事件与输入绑定后调用并等待完成。调用方负责取消自身的异步加载 |

## 进度、限制和错误

`statechange` 不携带完整状态。在监听器中读取 `getStatus()`，卸载前用同一函数调用 `off`。画面已覆盖、相机已抵达和精度已达标可分别观察 `scene.coverage.available`、`scene.camera.arrived`、`scene.ready`。只有 `coverage.current` 表示当前视图已有相应覆盖。

加载中查看 `waitingReasons`。终态为 `source-limited` 或 `capacity-limited` 时查看 `limitationReasons` 和两类 `targetMet`，区分图源上限与资源不足。修复配置或网络后调用 `retryFailed()`。只记录必要状态和错误分类，不复制含密钥的请求地址。
