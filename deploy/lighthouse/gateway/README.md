# 49 增量发布与 18766 回环验收

本目录实现 [地形与影像代理方案](../../../docs/SDK_TERRAIN_IMAGERY_GATEWAY_PLAN.md)。适用于现有工作站、SSH 别名 `cloud-bj` 对应的 49 服务器和 `terra_default` 网络。沿用已经安装的 Caddy、Node 22.19 镜像、影像服务和地形服务运行库。旧 globe 容器留作回退。无需上传或重建数据库。

## 发布

1. 从 `terra-sdk-public` 根目录使用 `scripts/with_public_output.sh` 运行基线与 SDK 发布门禁。发布输入为 `workspace_old/build/cmake/terra_terrain_service`、`workspace_old/site`、本目录及指定 Node 源文件。运行 `scripts/with_public_output.sh bash scripts/deploy_gateway.sh pack` 可单独校验并组包。检查本地工作树和提交号，确认 Web、npm、源码包均为同一 SDK。
2. 在普通工作站用户下运行 `bash scripts/deploy_gateway.sh stage`。脚本自行挂载工作目录，SSH 在挂载命名空间外执行。记下输出的 `tgw-` 发布标识。候选保存在服务器 `/srv/terra/gateways/<标识>`，每次采用独立目录、项目和缓存。失败后保留日志与文件，重新 stage 会使用新标识。
3. 服务器先复核包内文件与登记的三个数据库摘要。离线索引器使用只读数据挂载、单核、600 MiB、无网络，校验真实记录并导出完整浅层包和闭合证明。随后启动无宿主端口的候选服务，校验下载物、站点、版本化接口、L20 细节、缺失语义、Blue Marble 和天地图 W 的 GET 与批流。受控基准仅访问内部网段，每档 268 条。结果见 `snapshot.sha256`、`benchmark.json` 和 `candidate.ok`。当前断言绑定本批数据库，换库需先复核预期记录、统计和回归样本。
4. 运行 `bash scripts/deploy_gateway.sh activate <标识>`。重新检查哈希、现有站点、路由布局及候选 Caddy 配置。实际操作仅替换 Terra 路由、静态缓存规则与站点指针，并单独重建 edge。因现有 Caddy 关闭管理接口，共享入口会短暂重启。新版本保留其他站点、原地形、影像与 1k 容器。入口必须通过站点、SDK 下载、地形、影像及旧 1k 数据验证后才写入 `active.ok`。
5. 从工作站运行 `scripts/with_public_output.sh bash scripts/verify_lighthouse_services.sh`。仅做有界验收。收尾核查 SSH 命令、测试进程、容器状态与连接，不用循环请求业务地址检测空闲。
6. 在挂载命名空间外运行 `bash scripts/verify_gateway_public.sh --live-49 <标识> blue-marble`。按已配置源分别替换最后一个参数。每次只验收一个首次视角，最多 600 次逻辑数据请求。浏览器使用唯一测试标记，结束后比对边缘访问计数及三个容器实例。

## 恢复

- 切换前，原 Caddyfile 和站点位置保存在候选的 `rollback/`，只对部署用户开放。切换异常自动恢复，并用旧站点 release.json 校验恢复结果。SSH 中断后检查 `rollback/pending.json`、`active.ok` 和 `rollback/restored.ok`。
- 必要时执行 `bash scripts/deploy_gateway.sh rollback <标识>`。恢复前核对新旧指针与配置摘要。出现其他人的新配置时停止覆盖。恢复完成后确认原入口指向旧版本，候选保留供排查。不要将仓库内的旧 Caddyfile 直接覆盖到服务器。
- 发布目录与数据版本分别标识。切换地形数据前应保留旧版记录和路径直到客户端清单过期。本次不换库。更新影像源、凭据或图层版本时使用新缓存目录或设置 `TERRA_IMAGERY_REVISION`。

## 代理配置

公网入口沿用当前 `TERRA_PUBLIC_ORIGIN` 的 HTTP IP，同源航拍只在该入口启用。Esri 使用 `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}` 并请求 `blankTile=false`。可在服务器私有文件 `/opt/terra/gateway.env` 配置 `TERRA_ESRI_TOKEN` 和以下 Bing 选项。每项单行赋值一次，省略未启用的变量。文件由 root 持有，权限 0600。新候选读取该文件，回滚只恢复路由和站点，持久配置需独立维护。

1. 设置 `BING_MAPS_KEY` 时优先通过官方元数据发现图层。认证失败直接报告，不切换到其他来源。
2. 49 的测试方式为单独指定 `TERRA_BING_AERIAL_GENERATION`，取与本机无标注 Aerial 一致的正整数版本号（1 到 9 位）。仅网关拼接 HTTPS 四分片 QuadKey 请求，范围为 1 到 19 级。此方式不需要额外令牌，版本过期时需重查并重新发布。它使用固定署名，不提供官方元数据的动态提供商列表。
3. 两项均省略时隐藏 Bing。启用时可打开 `/demo/globe/?imagery=bing-aerial`。浏览器只访问同源描述、单片和 v2 批流。候选和切换后均验证配置、菜单、描述、首片 JPEG 与批流一致性。切换版本后建议用新浏览器配置核验，避免已有浏览器私有缓存干扰结果。

### 天地图矩阵与部署

两个矩阵集共用 `deploy/cloudbase/imagery/server.js` 中的 WMTS 地址生成与坐标校验。49 的 `img_c` 仍经已有 `imagery:8080` 回源。`img_w` 由候选网关直接向天地图发起 HTTPS 请求，每源最多并发 12 片，禁止重定向。部署时 Compose 从 49 现有的 `/opt/terra/.env` 读取 `TIANDITU_TOKEN`，仅注入候选的 gateway 容器。保留该文件的 root 0600 权限，避免输出展开后的容器配置。工作站、上传包、候选目录和浏览器均无需保存此密钥。此增量发布不重建原有影像容器。

| 图层 | 同源瓦片路径 | 路径层号与 WMTS 矩阵 | 批流 |
|---|---|---|---|
| `tianditu-img-c` | `/terra/v1/imagery/tianditu/img-c/{z}/{x}/{y}.jpg` | z 为 0 至 17，矩阵为 z + 1 | v1 |
| `tianditu-img-w` | `/terra/v1/imagery/tianditu/img-w/{z}/{x}/{y}.jpg` | z 为 1 至 18，矩阵为 z，行列均从 0 至 2ᶻ − 1 | v2 |

两端的 `/terra/v1/imagery/tianditu-img-c/manifest` 与 `/terra/v1/imagery/tianditu-img-w/manifest` 由当前网关直接返回，分别声明 EPSG:4490 与 EPSG:3857。SDK 级别从 0 起算，加 `matrix.matrix_level_offset` 得到 WMTS 矩阵号，加 `url_level_offset` 得到对应代理地址中的 z。根矩阵分别为 2×1 和 2×2。

两端均以 `POST` 请求图层路径下的 `batch`。W 使用 `application/vnd.terra.tiles-v2`，逐片传送状态与重试时间。18766 优先查本地缓存，只将缺片以 GET 请求发往 49。两层使用各自的缓存目录。候选和切换后都验证 W 的根瓦片、批流内容及越界请求，外网服务检查另取北京附近一片。回退到尚未提供 W 路由的网关时，工作站也应回退到对应版本。

运行 `scripts/with_public_output.sh node tests/web_sdk/tianditu_w_gateway_test.js` 可在回环环境离线验证两层网关。该脚本使用模拟 WMTS，无需天地图密钥。

天地图 W 的服务端固定请求不带浏览器 Cookie。实测上游根片返回 `max-age=432000` 及两个边缘会话标识。仅当设置项恰好为 `HWWAFSESID` 和 `HWWAFSESTIME` 这一对，网关丢弃它们，按剩余有效期与本地上限的较小值缓存有效图块。服务端不保存或回传 Cookie。存在其他 Cookie、禁止共享、未声明有效期或不支持的 Vary 时拒绝写入缓存。

### 工作站配置

工作站保留 `terra-sdk-web-local.service` 及既有 `public-sdk.conf`。将本目录 `18766-cache.conf` 安装到用户服务同名的 `.service.d/`，执行 `systemctl --user daemon-reload` 和 `systemctl --user restart terra-sdk-web-local.service`。服务在私有挂载中构建站点。回退前保留旧站点及对应的已验证 SDK 快照。

**默认回源**　浏览器打开 `http://127.0.0.1:18766/`，同源访问全球地形和五套影像。工作站的固定上游为 49。未设置 `TERRA_AERIAL_MODE` 或设为 `gateway` 时，Bing 和 Esri 使用 `/terra/v1/imagery/aerial/` 下的描述、单片与 v2 批流。现有本机 PowerMap、CONNECT 和 Esri 设置不生效。49 重启丢失图源状态时，仅在整次请求返回 HTTP 409 后重新发现。描述相同才允许重试一次。若描述变化，需重新选择图源。不会静默改用本机上游。

**显式对照**　仅需调试两套航拍的本机出口时，在工作站用户服务的独立 drop-in 中设置 `[Service]` 下的 `Environment=TERRA_AERIAL_MODE=local`，重新加载并重启服务。本机需已有合法图源配置。恢复 `gateway` 后重启并重新载入页面。两种模式均限制航拍和 `/__local/imagery/status` 为本机回环访问，状态中的 `modes` 应随模式改变。全球地形、天地图和 Blue Marble 的上游不随开关改变。

| 项 | 49 | 18766 |
|---|---:|---:|
| 影像总并发上限 | 24 | 32 |
| 单个 v2 图层并发上限 | 12 | 12 |
| 每源内存上限 | 16 MiB | 16 MiB |
| 每源磁盘上限 | 128 MiB | 64 MiB |
| 地形内存上限 | 16 MiB | 16 MiB |
| 地形回源并发 | 12 | 12 |

`TERRA_IMAGERY_MEMORY_MIB`、`TERRA_IMAGERY_DISK_MIB`、`TERRA_IMAGERY_TTL_SECONDS` 可加后缀 `_BLUE_MARBLE`、`_TIANDITU`、`_TIANDITU_W`、`_BING`、`_ESRI`。默认 TTL 上限一天，取上游剩余有效期与上限的较小值。未声明有效期、private、no-store、no-cache、错误、尺寸不符和占位图均不入缓存。批量传输保留单片状态，HTTP 批响应自身不缓存。

默认模式下航拍批次由 49 调度。18766 按帧校验并流式转发，单片保留私有缓存有效期与 ETag，不将 49 的私有响应写入工作站共享缓存。表中工作站的单航拍源并发和缓存上限适用于本机独立回源。

## 本机验收

在已挂载目录中使用硬件 Chromium。以下命令分开串行运行，避免多组实网用例相互影响。可用 `--expect-release` 锁定运行时。浏览器初次打开使用新配置，代理仍可能有缓存。首次拉平单独使用 `--scenario tilt`，`all` 会先经历缩近预热。

```bash
scripts/with_public_output.sh python3 -B scripts/verify_web_product.py --deployed
scripts/with_public_output.sh python3 -B scripts/verify_gateway_demo.py --live-18766 \
  --source tianditu-img-c --execution worker --scenario all --transport batch --bootstrap required
scripts/with_public_output.sh python3 -B scripts/verify_gateway_demo.py --live-18766 \
  --source blue-marble --execution direct --scenario initial --transport get --bootstrap off
```

分别替换为 `tianditu-img-w`、`bing-aerial` 和 `esri-world-imagery` 核对 v2。使用 `--scenario revisit` 验证同一 Viewer 先进入青海上空的远景，再前往泰安 45 km、6 km，最后返回原视角。每一步均校验地形与影像精度、独立存储上限、待重建高度数和容量停止计数。长路径与取消压力由离线 `tests/js/terrain_storage_navigation_test.js` 承担。检查浏览器退出、临时目录删除、资源归还、上游连接为零及控制面连续 3 秒无新增请求。保留失败样本，分别报告功能、真实耗时和固定回放结果。
