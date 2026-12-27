# 数据与影像接入 · 桌面 Web 0.2.0

[快速上手](QUICKSTART.md) · [API 手册](API_REFERENCE.md) · [架构](ARCHITECTURE.md) · [发行说明](RELEASE_NOTES.md)

SDK 读取宿主指定的地形和影像。下文的服务路径是接口示例。发布包不含生产数据、托管服务、供应商密钥或第三方数据使用权。上线前请按各服务的授权范围确认访问、展示、署名、缓存及再分发条件。

## 选择地形

使用已部署的 Terra v1 服务时，传入 `serviceOrigin` 与 `manifestPath`，或直接提供清单 `manifest`。检查数据集标识、地形变换、根记录与细节记录地址。地形与影像可以来自不同服务。

地形上限指可重建的最高高程层级。例如 L20 细节记录能用于重建 L21。SDK 依次查找清单 `availability` 中的 `max_reconstructable_level`、`data_max_level`、`max_data_level`，取第一个有效值，再与格式上限和宿主显式传入的 `terrainDataMaxLevel` 取最小值。宿主选项支持 0 到 39 的整数。未知时省略，误填较低值会截断可用地形。影像最高层级需在图源中单独配置。

Globe 会自动尝试加载清单中可选的 `bootstrap` 浅层包。服务需提供 `version: 1`、相对地形服务根目录的 `url`、总字节数 `bytes` 和 `checksum`（`fnv1a64:` 后接 16 位小写十六进制）。包内最多 4,096 条 L0 至 L4 记录，包体上限 4 MiB。某一条细节记录缺失时，SDK 仍可查询其子级。校验失败、超时或预算不足时继续逐条 GET。设置 `terrainBootstrap: false` 可禁用此优化。`viewer.diagnostics.snapshot().resources.terrainCache.bootstrap` 记录加载结果。

浏览器默认按 HTTP 响应头缓存。自定义地形请求适配器应遵守 `cacheMode`、`header`、超时和取消要求，在接收过程中限制响应体大小。确保 `abort()` 可终止传输，传输退出后再让 `promise` 结束。部署长期缓存前，为每版数据提供独立的资源路径，确保清单与根记录、细节、启动包属于同一版本。

仅需影像时，Globe 可传 `terrain: false`，同时提供具有纹理描述的图源。不要再传地形清单、清单路径、数据集或地形上限。此模式在本地使用半径 6,378,137 米的零高程参考球面。真实服务失败时 SDK 不自动进入此模式。Planar 仍需对应的平面数据。

## 选择图源

### 仅显示地形与内置的天地图

Globe 在创建时传 `imagery: false` 可直接按高程和光照显示地表，保留地形加载、拾取与相机交互。此模式不请求、解码或上传影像瓦片。省略 `imagery` 时仍使用原默认图源。同时传入 `terrain: false` 和 `imagery: false` 可离线显示参考球面。零高度的参考球面或地形库无起伏的区域没有卫星影像所显示的地物和海岸线。

| 内置名称 | 坐标系与首级矩阵 | SDK 级别 L 和服务级别 Z | 同源代理路径 |
|---|---|---|---|
| `tianditu-img-c` | EPSG:4490，CGCS2000 经纬度，2 × 1 | L0–17，Z = L + 1 | `/terra/v1/imagery/tianditu/img-c/{L}/{x}/{y}.jpg` |
| `tianditu-img-w` | EPSG:3857，Web Mercator，2 × 2 | L0–17，Z = L + 1 | `/terra/v1/imagery/tianditu/img-w/{Z}/{x}/{y}.jpg` |
| `blue-marble` | EPSG:4326，经纬度，2 × 1 | L0–7，Z = L | `/terra/v1/imagery/blue-marble/{L}/{x}/{y}.jpg` |

两套天地图均以左上为原点。服务端将 `img_c` 的代理级别加 1 后请求 WMTS 矩阵集 `c`，将 `img_w` 的代理级别原样交给矩阵集 `w`。例如 SDK 请求 L0 时，`img_c` 的代理瓦片从 `img-c/0/0/0.jpg` 开始，`img_w` 则从 `img-w/1/0/0.jpg` 开始。它们都对应 WMTS 第 1 级，行数分别为 1 和 2。缓存键应区分图源、矩阵、行列、数据版本与授权范围。Globe 的地形与拾取 API 始终使用经纬度。

```js
import {resolveImageryProfile} from '@terra/sdk'

const sources = new Map([['none', false]])
for (const id of ['tianditu-img-c', 'tianditu-img-w', 'blue-marble']) {
  sources.set(id, resolveImageryProfile(id, '', '', location.origin))
}

function setBasemap(viewer, id) {
  if (!sources.has(id)) throw Error('未知图源')
  viewer.imagery.setSource(sources.get(id))
}
```

代理地址使用 HTTPS 或本机回环 HTTP。由代理保存访问凭据。如果应用获准直接访问 WMTS，可调用 `resolveImageryProfile('tianditu-img-w', clientKey)`，经纬度图源使用 `'tianditu-img-c'`。此时请求里的前端密钥对用户可见，不能传入服务端密钥。IIFE 对应入口是 `TerraWebSdk.imagery.resolveImageryProfile`。

### 通用图源

| 数据网格 | 配置 |
| --- | --- |
| 经纬度 | 沿用清单中匹配的 `EPSG:4326`、`EPSG:4490` 或 `CRS:84` 描述，可使用 `createTmsImagerySource` 或 `createWmtsImagerySource`。检查原点、层级偏移、矩阵标识和范围 |
| EPSG:3857 WMTS | 使用 `createWmtsImagerySource`，声明投影、图层、矩阵集、瓦片尺寸和服务级别。服务从矩阵 1 开始时有四张根图 |
| EPSG:3857 XYZ | 使用 `createXyzImagerySource`。列号 x 自西向东，行号 y 自北向南，服务 z 从 0 或 1 开始，方形瓦片为 256 或 512 像素 |
| EPSG:3857 QuadKey | 在同一个工厂中使用 `{quadkey}`，不要再混用 z/x/y。默认从服务 z1 开始。若模板需要 `{s}` 或 `{subdomain}`，提供 `subdomains` 列表 |
| Bing Imagery Metadata | 把已获授权的元数据对象或支持取消的加载器交给异步工厂。动态提供商署名随可见瓦片更新 |

经纬度和墨卡托采用不同矩阵。不能靠交换 x、y 把一种投影当作另一种。Mercator 纬度有效范围约为南北 85.051129°。日界线按经度环绕，行号不环绕。使用 HTTPS、回环 HTTP 或站点根相对路径。

### WMTS 墨卡托矩阵

示例使用同源网关提供的球面墨卡托 WMTS 服务。网关负责凭据。经纬度矩阵集要按实际服务声明经纬度网格。

```js
import {createWmtsImagerySource} from '@terra/sdk'

const imagery = createWmtsImagerySource({
  id: 'wmts-aerial', url: '/images/img_w/wmts',
  projection: 'EPSG:3857', layer: 'img', matrixSet: 'w',
  minimumLevel: 1, maximumLevel: 18, tileSize: 256,
  style: 'default', format: 'tiles'
})
```

### MapServer 行列次序

接入 Esri World Imagery 一类的 MapServer 服务时，先从服务描述中核实空间参考、层级、瓦片宽高和版权。示例假设宿主提供同源的 EPSG:3857 服务，并保留有效的缺图标志。注意 MapServer 路径中的行号 `y` 在列号 `x` 之前。

```js
import {createXyzImagerySource} from '@terra/sdk'

function worldImagery(description) {
  const {tileInfo, copyrightText} = description
  const levels = tileInfo.lods
  return createXyzImagerySource({
    id: 'world-imagery', projection: 'EPSG:3857',
    url: '/imagery/world/MapServer/tile/{z}/{y}/{x}?blankTile=false',
    minimumLevel: levels[0].level, maximumLevel: levels[levels.length - 1].level,
    tileSize: tileInfo.cols, attribution: copyrightText
  })
}
```

### 使用宿主的元数据服务

```js
import {createBingMapsImagerySource} from '@terra/sdk'

async function switchToAerial(viewer, signal) {
  const source = await createBingMapsImagerySource({
    id: 'aerial', culture: 'zh-Hans', signal,
    async metadata({signal}) {
      const response = await fetch('/imagery/aerial/metadata', {signal})
      if (!response.ok) throw Object.assign(Error('元数据不可用'), {status: response.status})
      return response.json()
    }
  })
  if (!signal.aborted) viewer.imagery.setSource(source)
}
```

由宿主持有 `AbortController`，换源或销毁前取消未完成的元数据请求，并处理请求拒绝。服务返回 Bing Imagery Metadata 的 `resourceSets[].resources[]` 结构，其中包含有效模板、子域、宽高和层级。保留 `copyright`、`imageryProviders`、覆盖范围与层级。每个图源使用稳定且不同的 ID。

## 鉴权、署名和故障排查

- 把长期密钥放在服务端，向浏览器返回可公开的模板或同源瓦片路径。代理仅允许预设图源，限制请求数量、尺寸和超时。跨域服务需允许页面来源，并按需公开缺图和重试响应头。
- 默认 Web 角标使用画布父容器。可通过 `attributionContainer` 指定专用文本节点。自定义 UI 时依据 `viewer.getStatus().imageryAttributions` 展示屏幕上实际图源的署名，并按供应商要求补齐标识和其他信息。
- `X-VE-Tile-Info: no-tile` 与 `blank-tile: true` 可标明无图。细节缺失时允许显示同源父级。若根覆盖缺失，先核查图层、最低层和寻址。不要把未知的占位图或认证错误缓存为有效影像。
- 401/403 先核实访问权限。429 查看重试提示。超时和 5xx 暂停后再试，避免无限重建 Viewer。完整性排查要同时核对实际显示源、署名、覆盖和最终精度。
- 墨卡托瓦片请求遇到临时错误时，图源适配器通常重试一次。连续两次收到 502 或 504 时，最多再发起一次请求。未给出等待时间时，429 默认等待 1 秒，5xx 的两次等待间隔分别为 250 和 500 毫秒。服务给出的等待时间超过 2 秒时，适配器停止本次自动重试。更换图源或销毁 Viewer 会取消待执行的重试。
- 若 `viewer.getStatus().scene.limitationReasons` 包含 `image-failure`，检查图源设置和网络。恢复后调用 `viewer.retryFailed()`。已有可用画面会继续显示。首次加载缺少必要根瓦片时，可能暂时没有画面。

**分享诊断信息前先脱敏。** 建议只提供 SDK 版本、浏览器和渲染模式、图源类型、服务层级、HTTP 状态、`waitingReasons` 与 `limitationReasons`。删除完整请求地址、查询参数、授权头、Cookie、账户信息、精确经纬度和可定位的瓦片编号。检查截图与网络记录中的同类信息，避免直接上传原始请求或整份诊断快照。
