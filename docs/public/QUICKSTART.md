# 第一次运行 Terra SDK

## 不接入任何数据服务

解压 Web 下载包，在含有 `example.html` 的目录启动本地静态服务器。

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

用浏览器打开 [编号网格地球](http://127.0.0.1:8000/example.html?sample=grid)。地球上每块方格写着层号、列号和行号。拖动旋转地球，滚轮缩近。这个示例使用参考球面和本地生成的图案，无需账号、地形或卫星底图。页面依然需要加载同目录里的 Worker 和 Wasm。关闭浏览器标签页后，在终端按 Ctrl+C 停止服务。

## 在应用里加载自己的影像

在已有前端项目中安装下载的 npm 包。

```sh
npm install ./terra-sdk-0.1.0-npm.tgz
```

在页面中放置一个有实际尺寸的画布，并让容器为默认署名提供定位基准。

```html
<div style="position:relative;height:60vh">
  <canvas id="map" style="width:100%;height:100%;display:block;touch-action:none"></canvas>
</div>
```

把应用的 `/tiles/` 映射到已获授权的 EPSG:3857 XYZ 瓦片，填写服务声明的最高层级和署名。在组件挂载后调用下面的函数。

```js
import { TerraViewer, bindInteraction, createXyzImagerySource } from '@terra/sdk'

export async function openMap(canvas, attribution, maximumLevel) {
  const size = () => ({width: canvas.clientWidth, height: canvas.clientHeight,
    devicePixelRatio: window.devicePixelRatio})
  const viewer = await TerraViewer.create({
    canvas, mode: 'globe', viewport: size(), terrain: false,
    imagery: createXyzImagerySource({
      id: 'satellite', url: '/tiles/{z}/{x}/{y}.jpg', maximumLevel, attribution
    })
  })
  const gestures = bindInteraction(viewer, canvas)
  const observer = new ResizeObserver(() => {
    if (canvas.clientWidth && canvas.clientHeight) viewer.resize(size())
  })
  observer.observe(canvas)
  viewer.camera.flyTo([116.4, 39.9], {rangeMeters: 220000, durationMs: 1500})
  return {viewer, async close() {
    observer.disconnect()
    gestures.destroy()
    await viewer.destroy()
  }}
}
```

组件卸载时等待 `close()` 完成，再用同一个画布创建下一实例。若组件在创建过程中已卸载，等创建 Promise 完成后立即清理返回的实例。需要处理后台恢复和窗口像素比变化时，可参考包内 `example.html`。

## 使用真实地形

把上例的 `terrain: false` 替换为这两项，保留影像配置。宿主应提供清单和清单指向的地形记录。

```js
serviceOrigin: location.origin,
manifestPath: '/terra/v1/datasets/globe/manifest',
```

读取 `viewer.getSceneState().coverage.available` 判断是否已有画面，读取 `ready` 判断精度是否达标。切换成真实地形后，点击山地可以取得当前显示地表的高程。详见[拾取与查询](API_REFERENCE.md)和[数据与影像](DATA_AND_IMAGERY.md)。

## 部署时检查

- 浏览器原生模块可从 `./terra.mjs` 导入。全局脚本版从 `TerraWebSdk.viewer` 取相同入口，像示例页面一样显式提供资源路径。
- ESM 按模块相对位置定位 Wasm 和 Worker。先检查生产构建产物与子路径，再核对服务器是否把资源路径重写成了首页。JavaScript 应返回脚本 MIME，Wasm 应返回 `application/wasm`。
- 独立托管可同时指定 `workerUrl: '/assets/terra_worker.js'` 和 `wasmUrl: 'https://cdn.example.org/sdk/terra_sdk.wasm'`。保持 Worker 同源，配置 Wasm 的 CORS，检查 CSP 中的 Worker、网络和 Wasm 执行权限。使用 HTTPS 或回环 HTTP。
- Worker 启动失败时可显式设 `workerUrl: null` 测试 Direct。检查版本与文件哈希，避免混用不同批次的脚本和 Wasm。
