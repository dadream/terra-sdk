# Terra Web SDK

## 启动示例

1. 解压归档，对照 `manifest.json` 的 `files` 校验每个文件的 SHA-256。本版使用 Wasm ABI 55 和 Worker 协议 9。部署时同时更新同包的 `terra_browser_bundle.js`、`terra_worker.js` 和 `terra_sdk.wasm`。
2. 按原目录结构托管静态文件，通过 HTTPS 或本机回环 HTTP 打开 `example.html`。另需提供 Terra 数据服务，示例默认从同源读取 `/terra/v1/datasets/globe/manifest`、清单指定的地形及 `/terra/v1/imagery/blue-marble/` 下的影像。若页面只托管静态文件，用 `?service=https://data.example.org` 指定数据服务的源（协议、域名和可选端口）。跨源访问需要数据服务允许页面的源，页面的 CSP 也要允许连接这些地址。
3. 示例默认通过 `workerUrl` 启用 Worker，优先使用 WebGL 2。用 `?execution=direct` 切换到 Direct，等价于传入 `workerUrl: null`。用 `?webgl=1` 强制 WebGL 1，两项可组合为 `?execution=direct&webgl=1`。公共 API 类型见 `terra_viewer.d.ts`。

示例用 `ResizeObserver` 同步画布的 CSS 尺寸，监听窗口变化更新像素比，并在画布上设置 `touch-action: none`。切到后台或进入浏览器的往返缓存时暂停，返回页面时恢复。初始化成功后仍可能出现数据加载错误，可监听 `statechange` 并通过 `viewer.getSceneState()` 查看进度与错误。

地形服务可在清单的 `availability.data_max_level` 或 `availability.max_data_level` 声明实际数据最高层级。已知最高为 20 级时，可打开 `example.html?terrainDataMaxLevel=20`。该选项接受 0 到 39 的整数，与清单中的上限取较小值。未知时省略，避免截断可用地形。影像层级由图源单独声明。

## 接入 TMS 或 WMTS

把下面的域名、图层和矩阵集换成自己的服务参数，将 `tms` 或 `wmts` 传给 `TerraWebSdk.viewer.TerraViewer.create` 的 `imagery` 选项。两例均使用全世界经纬度网格，零级为 2 列 1 行，每片 256 × 256。Web Mercator 数据需要先重投影。

```js
const {createTmsImagerySource, createWmtsImagerySource} = TerraWebSdk.viewer
const subdomains = ['t0', 't1', 't2', 't3']
const tms = createTmsImagerySource({
  id: 'aerial-tms', url: 'https://{s}.example.org/tiles/{z}/{x}/{y}.jpg',
  subdomains, texture: {origin: 'bottom-left', maximum_level: 17, matrix_level_offset: 0}
})
const wmts = createWmtsImagerySource({
  id: 'aerial-wmts', url: 'https://{s}.example.org/wmts',
  subdomains, layer: 'aerial', matrixSet: 'geodetic', format: 'image/jpeg',
  texture: {origin: 'top-left', maximum_level: 17, matrix_level_offset: 1}
})
```

`{s}` 从 `subdomains` 选取服务标签，所有子域应提供同一套影像。单域 HTTP/2 服务可直接使用固定地址并省略 `subdomains`。TMS 的 `{z}` 表示服务矩阵号，`{x}`、`{y}` 表示列、行。WMTS 自动生成 GetTile 查询参数。示例中的 WMTS 将内部影像级别 0 到 17 映射为服务矩阵 1 到 18。矩阵使用自定义名称时，可按级别填写 `texture.matrix_ids`。

桌面 Web 默认最多并发 8 个影像请求，每片响应体上限 `maximumTileBytes` 为 512 KiB。服务支持时可在创建选项中设置 `maximumTextureRequests`，桌面上限为 48。输入缓冲额度和浏览器连接数还会限制实际并发。只有在所有使用和切换的图源都保证每片至多 128 KiB 时，才可设置 `maximumTileBytes: 128 * 1024`。超限响应会被拒绝，平均大小和抽样峰值都不能作为保证。

以上图源使用标准 GET。工作站同源天地图代理的批量传输为可选加速，显式设置 `maximumTextureRequests` 时使用标准请求。应用卸载时断开观察器和事件监听，执行 `binding.destroy()` 解除输入绑定，再等待 `viewer.destroy()` 释放资源。示例可通过 `await mapReady.then(map => map.destroy())` 完成清理。
