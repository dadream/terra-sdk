# Terra SDK 0.2.0 · 桌面 Web

在产品站的 `/downloads/` 下载 Web 静态包、npm 安装包或 MIT 源码包。下载后先核对归档的 SHA-256。文档位于站点 `/docs/public/` 和源码包的 `docs/public/`。手机 H5、微信小程序和 Native 未在本版发布。

## 离线查看第一帧

在解压后的 Web 包根目录执行 `python3 -m http.server 8000 --bind localhost`，打开[本地示例](http://localhost:8000/example.html?sample=grid)。页面从同目录加载 SDK，在本地生成带有 z/x/y 编号的彩色方格，支持拖动和缩放。此模式不需要图源账号或地形服务。关掉页面后按 Ctrl+C 停止临时服务器。

## npm 与浏览器 ES 模块

将站点下载的 npm 归档放在应用目录并执行以下命令。安装后用 `@terra/sdk` 导入，无需从公共 npm 仓库查找此版本。

```sh
npm install ./terra-sdk-0.2.0-npm.tgz
```

浏览器原生模块可把下面的模块名换成解压后的 `./terra.mjs`。在页面挂载并且画布有实际宽高后调用 `openMap(canvas)`，在卸载时调用并等待返回的清理函数。

```js
import { TerraViewer, bindInteraction, createXyzImagerySource } from '@terra/sdk'

export async function openMap(canvas) {
  const viewer = await TerraViewer.create({
    canvas, mode: 'globe', terrain: false,
    viewport: {width: canvas.clientWidth, height: canvas.clientHeight, devicePixelRatio},
    imagery: createXyzImagerySource({
      id: 'base', url: '/tiles/{z}/{x}/{y}.jpg', maximumLevel: 19,
      attribution: '请替换为图源要求的署名'
    })
  })
  const input = bindInteraction(viewer, canvas)
  return async () => {
    input.destroy()
    await viewer.destroy()
  }
}
```

上例需要将 `/tiles/` 配成自己获准使用的 EPSG:3857 XYZ 服务。`terrain: false` 采用参考球面，不会请求地形。要加载真实地形，将该选项换为 `serviceOrigin: location.origin` 和 `manifestPath: '/terra/v1/datasets/globe/manifest'`。

仅查看地形时改用 `imagery: false`，运行中也可调用 `viewer.imagery.setSource(false)`。若同时设置 `terrain: false`，就能在没有数据服务的情况下查看参考球面。内置天地图经纬度和墨卡托图源分别使用 `resolveImageryProfile('tianditu-img-c', '', '', location.origin)` 和 `resolveImageryProfile('tianditu-img-w', '', '', location.origin)`，需在同源部署相应代理。ESM 从 `@terra/sdk` 导入该函数，全局脚本从 `TerraWebSdk.imagery` 获取。

模块默认使用相对于 `terra.mjs` 的 `terra_worker.js` 和 `terra_sdk.wasm`，通过静态 `new URL(..., import.meta.url)` 定位。生产构建后请核对这两个文件的输出路径与哈希。若应用需要独立托管资源，可在 `TerraViewer.create` 中同时传入 `workerUrl: '/assets/terra_worker.js'` 与 `wasmUrl: 'https://cdn.example.org/sdk/terra_sdk.wasm'`。保持 Worker 与页面同源，Wasm 服务器需允许页面源的 CORS 请求。脚本及模块请使用 JavaScript MIME 类型，Wasm 使用 `application/wasm`。页面 CSP 需允许对应的 `worker-src`、`connect-src` 和 Wasm 执行。传入 `workerUrl: null` 启用 Direct 模式。

## 全局脚本与 HTML 示例

1. 解压归档，对照 `manifest.json` 的 `files` 校验每个文件的 SHA-256。本版使用 Wasm ABI 55 和 Worker 协议 9。部署时同时更新同包的 `terra_browser_bundle.js`、`terra_worker.js` 和 `terra_sdk.wasm`。
2. 按原目录结构托管静态文件，通过 HTTPS 或本机回环 HTTP 打开 `example.html`。另需提供 Terra 数据服务，示例默认从同源读取 `/terra/v1/datasets/globe/manifest`、清单指定的地形及 `/terra/v1/imagery/blue-marble/` 下的影像。若页面只托管静态文件，用 `?service=https://data.example.org` 指定数据服务的源（协议、域名和可选端口）。跨源访问需要数据服务允许页面的源，页面的 CSP 也要允许连接这些地址。
3. 示例默认通过 `workerUrl` 启用 Worker，优先使用 WebGL 2。用 `?execution=direct` 切换到 Direct，等价于传入 `workerUrl: null`。用 `?webgl=1` 强制 WebGL 1，两项可组合为 `?execution=direct&webgl=1`。公共 API 类型见 `terra_viewer.d.ts`。

示例用 `ResizeObserver` 同步画布的 CSS 尺寸，监听窗口变化更新像素比，并在画布上设置 `touch-action: none`。切到后台或进入浏览器的往返缓存时暂停，返回页面时恢复。初始化成功后仍可能出现数据加载错误，可监听 `statechange` 并通过 `viewer.getSceneState()` 查看进度与错误。

地形清单用 `availability.max_reconstructable_level` 声明能重建的最高地形层级，旧清单还可读取 `data_max_level` 或 `max_data_level`。已知最高可重建到 20 级时，可打开 `example.html?terrainDataMaxLevel=20`。该选项接受 0 到 39 的整数，与清单中的上限取较小值。未知时省略，避免截断可用地形。影像层级由图源单独声明。

## 接入 TMS 或 WMTS

把下面的域名、图层和矩阵集换成自己的服务参数，将 `tms` 或 `wmts` 传给 `TerraWebSdk.viewer.TerraViewer.create` 的 `imagery` 选项。两例均使用全世界经纬度网格，零级为 2 列 1 行，每片 256 × 256。Web Mercator XYZ 服务请使用上面的 `createXyzImagerySource`。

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

以上图源使用标准 GET。应用卸载时断开观察器和事件监听，执行 `binding.destroy()` 解除输入绑定，再等待 `viewer.destroy()` 释放资源。示例可通过 `await mapReady.then(map => map.destroy())` 完成清理。

## 范围与使用条件

本版主要在 Linux Chromium 验证，Firefox 仅有前期软件渲染验证。网络加载时间和连续交互的性能目标尚未全部通过，请在目标设备上复测。SDK 使用包内 `LICENSE` 的 MIT 许可。宿主负责取得数据访问、展示、缓存和分发授权，按服务要求保留署名。服务端凭据保留在代理端，分享日志和截图前移除密钥、请求头、完整请求地址和敏感位置。
