(function () {
  'use strict'

  const storageKey = 'terra.siteLanguage'
  const catalog = {
    'language.label': ['语言', 'Language'],
    'nav.primary': ['主导航', 'Primary navigation'],
    'nav.home': ['Terra SDK 首页', 'Terra SDK home'],
    'nav.features': ['功能', 'Features'],
    'nav.quickstart': ['快速开始', 'Quickstart'],
    'nav.services': ['服务', 'Services'],
    'nav.downloads': ['下载', 'Downloads'],
    'nav.license': ['协议', 'License'],
    'nav.globe': ['球面演示', 'Globe Demo'],
    'nav.planar': ['平面演示', 'Planar Demo'],
    'common.desktop': ['桌面 Web', 'Desktop Web'],
    'common.release': ['正式版', 'Stable release'],
    'common.footer': ['面向桌面浏览器的轻量三维地形可视化。', 'Lightweight 3D terrain for desktop browsers.'],

    'home.title': ['Terra SDK | 桌面 Web 三维地形', 'Terra SDK | 3D terrain for desktop browsers'],
    'home.description': ['Terra SDK 为桌面浏览器提供三维地球与平面地形、渐进式影像和交互工具，支持 JavaScript 与 TypeScript。', 'Build interactive globes and planar terrain with progressive imagery in desktop browsers using JavaScript or TypeScript.'],
    'home.hero.frameTitle': ['Terra SDK 交互式地球', 'Interactive Terra SDK globe'],
    'home.hero.summary': ['在桌面浏览器中浏览三维地球与平面地形，按视野加载地形和卫星影像。', 'Explore a 3D globe or planar terrain in a desktop browser. Terrain and satellite imagery load as the view changes.'],
    'home.hero.globe': ['体验球面地形', 'Explore globe'],
    'home.hero.planar': ['打开平面演示', 'Open planar demo'],
    'home.cap.eyebrow': ['桌面 Web 功能', 'Desktop Web features'],
    'home.cap.title': ['只在视口需要的位置呈现地形细节', 'Terrain detail where the viewport needs it'],
    'home.cap.body': ['缩放或移动相机时，SDK 根据屏幕上的地形误差选择细节层级，逐步加载可见区域的影像。', 'As the camera moves or zooms, the SDK selects terrain detail from screen-space error and progressively loads imagery for visible areas.'],
    'home.cap.planar.title': ['平面与球面', 'Planar and globe'],
    'home.cap.planar.body': ['同一套 Viewer API 支持局部平面地形和全球地形。', 'Use one Viewer API for local planar terrain and global datasets.'],
    'home.cap.imagery.title': ['渐进式影像', 'Progressive imagery'],
    'home.cap.imagery.body': ['根节点优先覆盖和有界细化，让更清晰的瓦片到达前地表始终可见。', 'Root-first coverage and bounded refinement keep the surface visible while sharper tiles arrive.'],
    'home.cap.core.title': ['WebAssembly 核心', 'WebAssembly core'],
    'home.cap.core.body': ['Worker 在后台解码地形。宿主应用也可以在主线程运行同一份 Wasm。', 'A Worker decodes terrain in the background. Your app can also run the same Wasm module on the main thread.'],
    'home.cap.observe.title': ['可观测行为', 'Observable behavior'],
    'home.cap.observe.body': ['结构化相机、地形、纹理、缓存和帧状态，让集成问题可诊断。', 'Structured camera, terrain, texture, cache, and frame state make integration failures diagnosable.'],
    'home.packages.eyebrow': ['桌面 Web 发行包', 'Desktop Web packages'],
    'home.packages.title': ['选择 Web 接入方式', 'Choose a Web integration'],
    'home.packages.esm.kind': ['JavaScript 模块', 'JavaScript modules'],
    'home.packages.esm.title': ['ESM 与 TypeScript', 'ESM and TypeScript'],
    'home.packages.esm.body': ['使用命名导出和类型声明。入口模块按相对路径定位同包的 Worker 与 Wasm 文件。', 'Use named exports and type declarations. The entry module resolves the bundled Worker and Wasm files relative to its own URL.'],
    'home.packages.esm.action': ['查看接入示例', 'See integration examples'],
    'home.packages.web.kind': ['脚本标签', 'Script tag'],
    'home.packages.web.title': ['浏览器独立包', 'Browser bundle'],
    'home.packages.web.body': ['加载浏览器脚本，使用 TerraWebSdk 全局入口。下载包内含最小 HTML 示例。', 'Load the browser script to use the TerraWebSdk global. The download includes a minimal HTML example.'],
    'home.packages.web.action': ['下载 Web 包', 'Download Web package'],
    'home.workflow.eyebrow': ['集成路径', 'Integration path'],
    'home.workflow.title': ['从软件包到第一帧', 'From package to first frame'],
    'home.workflow.load': ['加载', 'Load'],
    'home.workflow.load.body': ['选择数据集清单和影像配置。', 'Choose a dataset manifest and an imagery profile.'],
    'home.workflow.create': ['创建', 'Create'],
    'home.workflow.create.body': ['传入画布与服务地址，创建 TerraViewer。', 'Create a TerraViewer with your canvas and service URL.'],
    'home.workflow.control': ['控制', 'Control'],
    'home.workflow.control.body': ['使用相机、交互、POI、路线和生命周期 API。', 'Use camera, interaction, POI, route, and lifecycle APIs.'],
    'home.workflow.observe': ['观测', 'Observe'],
    'home.workflow.observe.body': ['通过场景状态判断画面和地形精度是否就绪。', 'Check scene state to see when the view and terrain detail are ready.'],
    'home.workflow.action': ['阅读快速开始 →', 'Read the quickstart →'],
    'home.services.eyebrow': ['评估基础设施', 'Evaluation infrastructure'],
    'home.services.title': ['公开地形与影像端点', 'Public terrain and imagery endpoints'],
    'home.services.body': ['托管的 1k 平面地形、全球地形、Blue Marble 与天地图代理可用于 SDK 评估。这些是参考服务，不提供生产 SLA。', 'The hosted 1k planar terrain, global terrain, Blue Marble, and Tianditu proxy endpoints are available for SDK evaluation. They are reference services, not a production SLA.'],
    'home.services.action': ['查看服务端点', 'View service endpoints'],
    'home.services.terrain': ['地形', 'Terrain'],
    'home.services.terrain.value': ['PS 1k + 全球大地坐标', 'PS 1k + global geodetic'],
    'home.services.imagery': ['影像', 'Imagery'],
    'home.services.imagery.value': ['PS 分块 + NASA Blue Marble', 'PS tiles + NASA Blue Marble'],
    'home.services.proxy': ['代理', 'Proxy'],
    'home.services.proxy.value': ['带版权标识的天地图影像瓦片', 'Tianditu image tiles with attribution'],
    'home.open.eyebrow': ['发行与许可', 'Distribution and licensing'],
    'home.open.title': ['桌面 Web SDK 采用 MIT 许可', 'Desktop Web SDK under the MIT license'],
    'home.open.body': ['本站提供浏览器独立包、可用 npm 安装的 .tgz 和轻量源码。移动 Web、微信小程序和 Native 尚未发布。', 'Download the browser bundle, an npm-installable .tgz and lightweight source code from this site. Mobile Web, WeChat Mini Program and Native editions have not been released.'],
    'home.open.get': ['进入下载页', 'View downloads'],
    'home.open.license': ['查看许可协议 →', 'Review licensing →'],

    'services.title': ['评估服务 | Terra SDK', 'Evaluation Services | Terra SDK'],
    'services.eyebrow': ['公开评估基础设施', 'Public evaluation infrastructure'],
    'services.heading': ['地形与影像服务', 'Terrain and imagery services'],
    'services.intro': ['使用这些端点即可评估 Terra SDK，无需自行部署数据仓库。服务为尽力而为的测试基础设施，不提供生产可用性或数据保留 SLA。', 'Use these endpoints to evaluate Terra SDK without provisioning a repository. The service is best-effort test infrastructure and has no production availability or retention SLA.'],
    'services.planar.kind': ['平面地形', 'Planar terrain'],
    'services.planar.body': ['CBDAM 地形仓库及配套分块影像。', 'CBDAM terrain repository and matching tiled imagery.'],
    'services.planar.action': ['打开平面演示 →', 'Open planar demo →'],
    'services.globe.kind': ['球面地形', 'Globe terrain'],
    'services.globe.title': ['全球大地坐标', 'Global geodetic'],
    'services.globe.body': ['由 SRTM 派生的 CBDAM 记录，用于全球地形评估。', 'SRTM-derived CBDAM records for global terrain evaluation.'],
    'services.globe.action': ['打开球面演示 →', 'Open globe demo →'],
    'services.open.kind': ['开放影像', 'Open imagery'],
    'services.blue.body': ['公开球面配置默认使用的全球影像。', 'Global imagery used as the default public globe profile.'],
    'services.attribution.blue': ['版权标识：影像：NASA Blue Marble。', 'Attribution: Imagery: NASA Blue Marble.'],
    'services.proxy.kind': ['代理影像', 'Proxied imagery'],
    'services.tianditu.body': ['服务端保护访问凭据并缓存成功瓦片。应用必须保留可见的天地图版权标识，并遵守服务商条款。', 'The server keeps its credential private and caches successful tiles. Applications must preserve the visible Tianditu attribution and comply with provider terms.'],
    'services.attribution.tianditu': ['版权标识：© 天地图。', 'Attribution: © 天地图.'],
    'services.tianditu.action': ['使用 img_c 打开球面演示 →', 'Open globe with img_c →'],
    'services.tiandituW.action': ['使用 img_w 打开球面演示 →', 'Open globe with img_w →'],
    'services.origins.title': ['同源访问', 'Same-origin access'],
    'services.origins.body': ['本页路径相对于当前站点。演示通过同源代理请求地形与影像。自行部署时，请将这些路由指向自己的数据服务。', 'Paths are relative to this site. The demos load terrain and imagery through a same-origin proxy. For your own deployment, point these routes at your data services.'],
    'services.use.title': ['合理使用', 'Responsible use'],
    'services.use.body': ['请勿批量下载公开测试数据、将端点作为 CDN 使用或嵌入服务商凭据。生产环境应部署独立的地形服务和影像策略。自动化测试结束时必须停止轮询并关闭浏览器上下文。', 'Do not bulk-download the public test datasets, use the endpoints as a CDN, or embed provider credentials. For production, deploy your own terrain service and imagery policy. Automated tests must stop all polling and close their browser contexts when validation completes.'],
    'services.footer': ['用于 SDK 评估的参考基础设施。', 'Reference infrastructure for SDK evaluation.'],

    'downloads.title': ['下载 | Terra SDK', 'Downloads | Terra SDK'],
    'downloads.heading': ['下载 Terra SDK', 'Download Terra SDK'],
    'downloads.intro': ['本版适用于桌面浏览器。移动 Web、微信小程序和 Native 尚未发布。下载后请核对每个文件的 SHA-256。', 'This release targets desktop browsers. Mobile Web, WeChat Mini Program and Native editions have not been released. Verify the SHA-256 digest of each download.'],
    'downloads.npm.kind': ['npm 安装包', 'npm package'],
    'downloads.npm.body': ['下载 .tgz 后用 npm 从本地安装 @terra/sdk，使用 ES 模块和配套的类型声明。', 'Install @terra/sdk from the downloaded .tgz with npm to use ES modules and TypeScript declarations.'],
    'downloads.source.kind': ['轻量源码', 'Lightweight sources'],
    'downloads.source.body': ['包含独立构建所需的 C++、JavaScript、CMake 配置和文件清单。', 'Includes C++, JavaScript, CMake configuration and an inventory for standalone builds.'],
    'downloads.archive': ['下载归档', 'Download archive'],
    'downloads.web.kind': ['桌面 Web', 'Desktop Web'],
    'downloads.web.title': ['Wasm 与宿主运行时', 'Wasm and host runtime'],
    'downloads.web.body': ['Wasm 模块、浏览器和 Worker 运行时、类型声明、接入示例、清单和许可声明。', 'Wasm module, browser and Worker runtime, types, integration example, manifest, and license.'],
    'downloads.metadata.title': ['校验与发行清单', 'Checksums and release metadata'],
    'downloads.metadata.body': ['SHA256SUMS 列出三份归档的 SHA-256。发行清单记录版本与文件名，SPDX 清单记录各包的许可与校验值。', 'SHA256SUMS lists the digests for all three archives. The release manifest records versions and filenames. The SPDX inventory lists package licenses and checksums.'],
    'downloads.docs.title': ['开发文档（中文 Markdown）', 'Documentation (Markdown in Chinese)'],
    'downloads.docs.api': ['API 手册', 'API reference'],
    'downloads.docs.data': ['地形与影像接入', 'Terrain and imagery'],
    'downloads.docs.architecture': ['架构说明', 'Architecture'],
    'downloads.docs.notes': ['发行说明', 'Release notes'],
    'downloads.guide': ['集成指南 →', 'Integration guide →'],
    'downloads.footer': ['本站提供桌面 Web SDK 发行包。', 'Desktop Web SDK packages are available on this site.'],

    'quickstart.title': ['快速开始 | Terra SDK', 'Quickstart | Terra SDK'],
    'quickstart.eyebrow': ['快速开始', 'Quickstart'],
    'quickstart.heading': ['接入桌面 Web SDK', 'Get started with the desktop Web SDK'],
    'quickstart.intro': ['在桌面浏览器中使用 ES 模块或全局脚本。脚本、Worker 和 Wasm 必须来自同一版本。', 'Use ES modules or a global script in a desktop browser. Keep the script, Worker and Wasm on the same version.'],
    'quickstart.esm.intro': ['安装下载的 npm 归档，或从 Web 包直接导入 terra.mjs。', 'Install the downloaded npm archive or import terra.mjs directly from the Web package.'],
    'quickstart.esm.body': ['模块会自动加载对应 Worker 和 Wasm。应用也可以显式传入 workerUrl 和 wasmUrl。', 'The module locates the corresponding Worker and Wasm files automatically. Applications can override workerUrl and wasmUrl.'],
    'quickstart.web.title': ['桌面 Web', 'Desktop Web'],
    'quickstart.terrainLevel': ['上例假设地形库最高为 20 级。terrainDataMaxLevel 接受 0 到 39 的整数，实际最高层级未知时请省略。影像矩阵编号由图源独立指定。', 'This example assumes terrain data up to level 20. Set terrainDataMaxLevel to an integer from 0 to 39 or omit it if the limit is unknown. The imagery source defines its own matrix identifiers.'],
    'quickstart.web.intro': ['解压 Web 发行包，通过 HTTPS 或本机回环 HTTP 打开 example.html。下例使用同源数据服务和同包的 terra_browser_bundle.js、Worker 与 Wasm。传入 workerUrl 为 null 可使用 Direct。', 'Extract the Web archive and serve example.html over HTTPS or loopback HTTP. This example uses same-origin data and the terra_browser_bundle.js, Worker and Wasm files from one archive. Set workerUrl to null for Direct mode.'],
    'quickstart.web.imagery': ['接入标准 TMS 或 WMTS 时，请参考包内 README.md。单域 HTTP/2 可使用固定地址，多域可在地址中使用 {s} 并提供 subdomains。工作站代理可选。', 'See README.md in the archive for TMS and WMTS examples. Use a fixed URL for a single HTTP/2 origin, or supply a URL containing {s} and a subdomains list. The workstation proxy is optional.'],
    'quickstart.web.limits': ['桌面 Web 默认并发 8 个影像请求，maximumTextureRequests 上限为 48。maximumTileBytes 默认每片 512 KiB，超限响应会被拒绝。请按图源保证的最大响应体大小配置。', 'Desktop Web defaults to 8 concurrent imagery requests and supports up to 48 via maximumTextureRequests. maximumTileBytes defaults to 512 KiB per tile. Larger responses are rejected. Use a bound guaranteed by the source.'],
    'quickstart.web.body': ['使用 viewer.camera 控制相机。将 viewer.resize、pause、resume 接入宿主生命周期，卸载时调用并等待 closeMap()。', 'Control the camera with viewer.camera. Call viewer.resize, pause and resume with the host lifecycle, then await closeMap() when the host unmounts.'],
    'quickstart.verify.title': ['验证下载内容', 'Verify the download'],
    'quickstart.verify.body': ['从下载页获取 SHA256SUMS，与三份归档放在同一目录后执行以下命令。单独下载时，也可将文件的 SHA-256 与下载页中的值比对。', 'Save SHA256SUMS from Downloads alongside all three archives, then run the command below. For one file, compare its SHA-256 digest with the value on the download page.'],
    'quickstart.download': ['下载桌面 Web SDK', 'Download the desktop Web SDK'],
    'quickstart.footer': ['以软件包为起点，通过可观测运行时状态完成集成。', 'Package-first integration with observable runtime state.'],

    'license.title': ['许可协议 | Terra SDK', 'Licensing | Terra SDK'],
    'license.eyebrow': ['许可协议', 'Licensing'],
    'license.heading': ['轻量 SDK 采用 MIT 许可', 'The lightweight SDK uses the MIT license'],
    'license.intro': ['浏览器独立包、npm 安装包和轻量源码包均附带 LICENSE。请在分发时保留其中的版权和许可声明。', 'The browser bundle, npm package and lightweight source archive each include a LICENSE file. Keep its copyright and license notices with redistributed copies.'],
    'license.files.title': ['许可范围', 'License scope'],
    'license.files.body': ['本页说明适用于本站发布的桌面 Web SDK。仓库中的其他组件与历史归档各有许可，请以对应版本的许可文件为准。', 'This page covers the desktop Web SDK distributed on this site. For other repository components and older archives, consult the license files for that version.'],
    'license.evidence.title': ['发行清单', 'Release inventory'],
    'license.evidence.body': ['release_manifest.json 和 SHA256SUMS 列出本次发行的归档及其摘要。SPDX 2.3 清单记录每个归档的许可和校验值。', 'See release_manifest.json and SHA256SUMS for the archives shipped in each release. The SPDX 2.3 inventory records the license and checksum of each package.'],
    'license.data.title': ['托管数据与影像', 'Hosted data and imagery'],
    'license.data.body': ['SDK 归档不含地形数据或托管影像。使用 NASA Blue Marble、天地图、Bing 或 Esri 等影像时，请核对提供方的访问条件与署名要求。', 'Terrain data and hosted imagery are separate from the SDK archives. Check access and attribution requirements with each imagery provider, including NASA Blue Marble, Tianditu, Bing and Esri.'],
    'license.warranty.title': ['评估服务', 'Evaluation services'],
    'license.warranty.body': ['本站的演示数据端点仅供评估，不承诺生产服务等级。请为自己的应用配置服务、数据授权与访问凭据。', 'The demo data endpoints are for evaluation and have no production service-level commitment. Configure services, data permissions and credentials for your application.'],
    'license.footer': ['请检查每个归档中随附的许可声明。', 'Review the notices included in each archive.'],

    'demo.title.globe': ['Terra 球面演示', 'Terra globe Demo'],
    'demo.title.planar': ['Terra 平面演示', 'Terra planar Demo'],
    'demo.viewer.globe': ['Terra 球面地形查看器', 'Terra globe viewer'],
    'demo.viewer.planar': ['Terra 平面地形查看器', 'Terra planar viewer'],
    'demo.controls': ['地形控制', 'Terrain controls'],
    'demo.workspace': ['地球测试工作台', 'Globe test workspace'],
    'demo.workspace.planar': ['平面地形测试工作台', 'Planar test workspace'],
    'demo.tests': ['测试项目', 'Test workspace'],
    'demo.tests.subtitle': ['相机与交互', 'Camera and interaction'],
    'demo.flight.kicker': ['相机飞行', 'CAMERA FLIGHT'],
    'demo.flight.title': ['飞行动画', 'Camera flight'],
    'demo.flight.description': ['选择目的地，体验从当前位置平滑飞越地球。', 'Choose a destination and fly smoothly from the current view.'],
    'demo.flight.destination': ['目的地', 'Destination'],
    'demo.destination.paris': ['巴黎 · 埃菲尔铁塔', 'Paris · Eiffel Tower'],
    'demo.destination.beijing': ['北京 · 长城', 'Beijing · Great Wall'],
    'demo.destination.suzhou': ['苏州 · 古典园林', 'Suzhou · Gardens'],
    'demo.destination.singapore': ['新加坡 · 滨海湾', 'Singapore · Marina Bay'],
    'demo.destination.newYork': ['纽约 · 曼哈顿', 'New York · Manhattan'],
    'demo.flight.start': ['飞往目的地', 'Fly to destination'],
    'demo.flight.stop': ['停止', 'Stop'],
    'demo.flight.progress': ['飞行进度', 'Flight progress'],
    'demo.flight.ready': ['准备就绪', 'Ready to fly'],
    'demo.flight.ascend': ['抬升', 'Ascend'],
    'demo.flight.cruise': ['巡航', 'Cruise'],
    'demo.flight.descend': ['下降', 'Descend'],
    'demo.flight.direct': ['飞行中', 'Flying'],
    'demo.flight.arc': ['飞行中', 'Flying'],
    'demo.scene.label': ['画面', 'Scene'],
    'demo.flight.arrived': ['相机已到达', 'Arrived (camera)'],
    'demo.flight.stopped': ['飞行已停止', 'Flight stopped'],
    'demo.interaction': ['交互与视角', 'Interaction and view'],
    'demo.interaction.hint': ['拖动平移 · 滚轮缩放 · Shift + 拖动旋转', 'Drag to pan · Scroll to zoom · Shift + drag to rotate'],
    'demo.navigation': ['地图导航', 'Map navigation'],
    'demo.tilt': ['倾斜 45°', 'Tilt 45°'],
    'demo.view.tilt': ['倾斜', 'Tilt'],
    'demo.view.top': ['俯视', 'Top'],
    'demo.statusBar': ['地图状态', 'Map status'],
    'demo.cameraHeight': ['相机高度', 'Camera altitude'],
    'demo.cameraRange': ['视距', 'View distance'],
    'demo.center': ['中心', 'Center'],
    'demo.eyePosition': ['相机位置', 'Camera position'],
    'demo.groundHeight': ['相机下地形', 'Terrain below camera'],
    'demo.pick.ready': ['已显示地表', 'Rendered terrain'],
    'demo.pick.reference': ['参考球面', 'Reference sphere'],
    'demo.pick.approximate': ['近似地表', 'Approximate terrain'],
    'demo.pick.none': ['未拾取到地表', 'No surface hit'],
    'demo.scale': ['中心处近似比例尺', 'Approximate scale at center'],
    'demo.pointer': ['指针模式', 'Pointer mode'],
    'demo.pan': ['平移控制', 'Pan controls'],
    'demo.zoom': ['缩放控制', 'Zoom controls'],
    'demo.view': ['视角控制', 'View controls'],
    'demo.move': ['平移', 'Move'],
    'demo.look': ['视角', 'Look'],
    'demo.planar': ['平面 1k', 'Planar 1k'],
    'demo.top': ['俯视', 'Top'],
    'demo.globe': ['全球', 'Globe'],
    'demo.reset': ['复位', 'Reset'],
    'demo.debug': ['调试', 'Debug'],
    'demo.environment': ['环境', 'Environment'],
    'demo.toggleEnvironment': ['大气与雾', 'Atmosphere and fog'],
    'demo.environment.close': ['关闭环境设置', 'Close environment settings'],
    'demo.atmosphere': ['大气', 'Atmosphere'],
    'demo.sun': ['太阳', 'Sun'],
    'demo.observeSun': ['观察太阳', 'Observe Sun'],
    'demo.observeSunTitle': ['切换到近地平线视角观察太阳', 'Move to a near-horizon view of the Sun'],
    'demo.fog': ['雾', 'Fog'],
    'demo.sunAzimuth': ['太阳方位', 'Sun azimuth'],
    'demo.sunZenith': ['太阳天顶角', 'Sun zenith'],
    'demo.turbidity': ['浑浊度', 'Turbidity'],
    'demo.exposure': ['曝光', 'Exposure'],
    'demo.fogDensity': ['雾强度', 'Fog density'],
    'demo.imagery': ['影像', 'Imagery'],
    'demo.tianditu': ['天地图 img_c · EPSG:4490', 'Tianditu img_c · EPSG:4490'],
    'demo.tiandituW': ['天地图 img_w · EPSG:3857', 'Tianditu img_w · EPSG:3857'],
    'demo.terrainOnly': ['无（仅地形）', 'None (terrain only)'],
    'demo.pan.left': ['向左平移', 'Pan left'],
    'demo.pan.right': ['向右平移', 'Pan right'],
    'demo.pan.up': ['向上平移', 'Pan up'],
    'demo.pan.down': ['向下平移', 'Pan down'],
    'demo.zoom.in': ['放大', 'Zoom in'],
    'demo.zoom.out': ['缩小', 'Zoom out'],
    'demo.rotate.left': ['逆时针旋转', 'Rotate counterclockwise'],
    'demo.rotate.right': ['顺时针旋转', 'Rotate clockwise'],
    'demo.north': ['北向上', 'North up'],
    'demo.toggleDebug': ['切换诊断信息', 'Toggle diagnostics'],
    'demo.status.initializing': ['初始化中', 'Initializing'],
    'demo.status.loading': ['加载中', 'Loading'],
    'demo.status.refining': ['细化中', 'Refining'],
    'demo.status.inactive': ['已暂停', 'Paused'],
    'demo.status.contextLost': ['等待恢复画面', 'Waiting for graphics recovery'],
    'demo.status.capacity-limited': ['资源容量受限', 'Resource limit'],
    'demo.status.source-limited': ['数据源精度受限', 'Source resolution limit'],
    'demo.status.degraded': ['画质下降', 'Reduced quality'],
    'demo.status.ready': ['就绪', 'Ready'],
    'demo.status.failed': ['失败', 'Failed'],
    'demo.error.assets': ['未能加载地图组件，请刷新页面重试。', 'Map components failed to load. Refresh the page to retry.'],
    'demo.error.imagery': ['部分影像加载失败。', 'Some imagery failed to load.'],
    'demo.retryImagery': ['重试影像', 'Retry imagery'],
    'demo.frame': ['帧', 'frame'],
    'demo.patches': ['地形块', 'patches'],
    'demo.draws': ['绘制', 'draws'],
    'demo.textures': ['纹理', 'textures'],
    'demo.debug.modeLabel': ['模式', 'mode'],
    'demo.debug.diagnostics': ['诊断信息', 'Diagnostics'],
    'demo.debug.copy': ['复制诊断', 'Copy diagnostics'],
    'demo.debug.pause': ['暂停刷新', 'Pause updates'],
    'demo.debug.resume': ['继续刷新', 'Resume updates'],
    'demo.debug.copied': ['已复制', 'Copied'],
    'demo.debug.copyManual': ['已选中，请按 Ctrl/Cmd+C 复制', 'Selected — press Ctrl/Cmd+C to copy'],
    'demo.debug.copyUnavailable': ['无法自动复制，请手动选中文字', 'Unable to copy automatically — select the text manually'],
    'demo.debug.error': ['错误', 'error'],
    'demo.debug.transport': ['传输', 'transport'],
    'demo.debug.target': ['目标', 'target'],
    'demo.debug.range': ['距离', 'range'],
    'demo.debug.tilt': ['倾角', 'tilt'],
    'demo.debug.pitch': ['俯仰角', 'pitch'],
    'demo.debug.heading': ['方位', 'heading'],
    'demo.debug.terrain': ['地形', 'terrain'],
    'demo.debug.records': ['记录', 'records'],
    'demo.debug.failed': ['失败', 'failed'],
    'demo.debug.requests': ['请求', 'requests'],
    'demo.debug.terrainLod': ['地形精度', 'terrain precision'],
    'demo.debug.eyeHeight': ['眼点高度', 'eye altitude'],
    'demo.debug.terrainHeight': ['地面高度', 'ground elevation'],
    'demo.debug.eye': ['眼下地形', 'terrain under eye'],
    'demo.debug.front': ['前方地形', 'terrain ahead'],
    'demo.walk.enter': ['地面视角', 'Ground view'],
    'demo.walk.forward': ['前行5米', 'Walk 5m'],
    'demo.walk.stop': ['停止行走', 'Stop walking'],
    'demo.walk.exit': ['退出地面', 'Leave ground'],
    'demo.debug.noData': ['无细节数据', 'absent detail'],
    'demo.debug.geometry': ['几何', 'geometry'],
    'demo.debug.expected': ['预期', 'expected'],
    'demo.debug.missing': ['缺失', 'missing'],
    'demo.debug.omitted': ['省略', 'omitted'],
    'demo.debug.coverage': ['覆盖', 'coverage'],
    'demo.debug.roots': ['根节点', 'roots'],
    'demo.debug.imageryTarget': ['影像目标', 'imagery target'],
    'demo.debug.imageryLevels': ['影像层级', 'imagery levels'],
    'demo.debug.resolved': ['当前', 'resolved'],
    'demo.debug.transitionCoverage': ['过渡绘制', 'transition draws'],
    'demo.debug.exact': ['精确', 'exact'],
    'demo.debug.cache': ['纹理缓存', 'texture cache'],
    'demo.debug.presentation': ['呈现', 'presentation'],
    'demo.debug.fallback': ['回退', 'fallback'],
    'demo.debug.environment': ['环境', 'environment'],
    'demo.scenario.label': ['测试轨迹', 'Test trajectory'],
    'demo.scenario.flight': ['跨地区飞行', 'Regional flight'],
    'demo.scenario.reverse': ['旋转—反向—停止', 'Rotate, reverse, stop'],
    'demo.scenario.oblique': ['大倾角环视', 'Oblique orbit'],
    'demo.scenario.roam': ['缩放漫游', 'Zoom and roam'],
    'demo.scenario.S1': ['S1 · 滚轮缩放', 'S1 · Wheel zoom'],
    'demo.scenario.S2': ['S2 · 北京 → 巴黎', 'S2 · Beijing → Paris'],
    'demo.scenario.S3': ['S3 · 斜视拖动', 'S3 · Oblique drag'],
    'demo.scenario.S4': ['S4 · 延迟传输', 'S4 · Delayed transport'],
    'demo.scenario.S5': ['S5 · 换源与画面恢复', 'S5 · Imagery and context recovery'],
    'demo.scenario.S5Source': ['S5 · 需配置 reprojectedTiles', 'S5 · Requires reprojectedTiles'],
    'demo.scenario.S6': ['S6 · 小程序预算', 'S6 · Mini budget'],
    'demo.scenario.contextUnavailable': ['浏览器不支持模拟 WebGL 上下文丢失', 'Simulated WebGL context loss is unavailable'],
    'demo.scenario.contextTimeout': ['恢复 WebGL 上下文超时', 'WebGL context recovery timed out'],
    'demo.scenario.run': ['运行', 'Run'],
    'demo.scenario.stop': ['停止', 'Stop'],
    'demo.scenario.report': ['下载报告', 'Download report'],
    'demo.scenario.preparation': ['正在准备起点…', 'Preparing start…'],
    'demo.scenario.motion': ['正在执行轨迹…', 'Running trajectory…'],
    'demo.scenario.settlement': ['正在等待终点收敛…', 'Waiting for endpoint…'],
    'demo.scenario.complete': ['测试记录完成', 'Evidence recorded'],
    'demo.scenario.failed': ['测试未完成，可下载报告', 'Test incomplete; report available'],
    'demo.scenario.cancelled': ['测试已停止', 'Test stopped'],
    'demo.debug.frameClock': ['帧回调耗时 P95/P99', 'Frame callback P95/P99'],
    'demo.debug.cameraSubmit': ['相机到提交 P95', 'Camera to submit P95'],
    'demo.debug.inputApply': ['输入到应用 P95', 'Input to apply P95'],
    'demo.debug.inputSubmit': ['事件时间→提交 P95', 'Event to submit P95'],
    'demo.debug.receivedSubmit': ['监听器接收→提交 P95', 'Listener to submit P95'],
    'demo.debug.atomic': ['最长单步', 'Longest task step'],
    'demo.debug.streamActive': ['影像批次 活跃/待返回瓦片', 'Imagery batches active / tiles pending'],
    'demo.debug.streamTotals': ['批量瓦片 累计接收/失败/取消', 'Batch tiles received / failed / cancelled'],
    'demo.debug.feedback': ['GPU 可见性反馈', 'GPU visibility feedback'],
    'demo.debug.activeQueued': ['进行中/排队', 'Active/queued'],
    'demo.debug.pending': ['待提交', 'Pending'],
    'demo.debug.residency': ['影像驻留/加载中', 'Imagery resident/loading'],
    'demo.debug.tileHits': ['目标瓦片命中率', 'Target tile hit rate'],
    'demo.debug.subtiles': ['本帧子瓦片绘制', 'Subtile draws this frame'],
    'demo.debug.evictions': ['纹理淘汰', 'Texture evictions'],
    'demo.debug.workspace': ['CPU 输入工作区', 'CPU input workspace'],
    'demo.debug.staticIndex': ['静态索引缓冲', 'Static index buffer'],
    'demo.debug.groundSample': ['正在异步采样驻留地形', 'Sampling resident terrain asynchronously'],
    'demo.debug.drawCpu': ['绘制规划/命令/记账 P95', 'Draw plan/commands/commit P95'],
    'demo.debug.performance': ['性能', 'performance'],
    'demo.debug.full': ['完整更新', 'full'],
    'demo.debug.preview': ['相机预览', 'preview'],
    'demo.debug.render': ['渲染', 'render'],
    'demo.debug.wasmMemory': ['Wasm 实际/上限', 'Wasm actual/limit'],
    'demo.debug.terrainNodes': ['地形节点', 'Terrain nodes'],
    'demo.debug.pendingHeights': ['待重建高度', 'Pending height builds'],
    'demo.debug.terrainRecords': ['地形记录', 'Terrain records'],
    'demo.debug.terrainHeights': ['高度缓存', 'Height cache'],
    'demo.debug.constraint': ['相机约束（请求→实际）', 'Camera constraint (requested→actual)'],
    'demo.debug.phases': ['分段', 'phases'],
    'demo.debug.lod': ['LOD', 'LOD'],
    'demo.debug.read': ['读取', 'read'],
    'demo.debug.frameBuild': ['帧构建', 'frame build'],
    'demo.debug.rendererPhases': ['渲染器', 'renderer'],
    'demo.debug.submissionWait': ['提交完成等待', 'submission completion wait'],
    'demo.debug.drawSubmission': ['含绘制', 'with drawing'],
    'demo.debug.resourceSubmission': ['仅资源', 'resources only'],
    'demo.debug.geometryPrepare': ['几何准备', 'geometry'],
    'demo.debug.handoff': ['模型交接', 'model handoff'],
    'demo.debug.reserved': ['影像预留', 'imagery reserved'],
    'demo.debug.imageryRebuild': ['影像调度', 'imagery'],
    'demo.debug.on': ['开', 'on'],
    'demo.debug.off': ['关', 'off'],
    'demo.debug.loading': ['加载中', 'loading'],
    'demo.debug.direct': ['直接', 'direct'],
    'demo.debug.ipAdapter': ['同源 IP 适配器', 'same-origin IP adapter']
  }

  let language = normalizeLanguage(readStoredLanguage())

  function normalizeLanguage(value) {
    return value === 'en' ? 'en' : 'zh-CN'
  }

  function readStoredLanguage() {
    try {
      return window.localStorage.getItem(storageKey)
    } catch (_) {
      return null
    }
  }

  function storeLanguage(value) {
    try {
      window.localStorage.setItem(storageKey, value)
    } catch (_) {
      // A blocked storage API must not prevent language switching.
    }
  }

  function t(key) {
    const value = catalog[key]
    if (!value) return key
    return value[language === 'en' ? 1 : 0]
  }

  function applyTranslations(root) {
    root.querySelectorAll('[data-i18n]').forEach((element) => {
      element.textContent = t(element.dataset.i18n)
    })
    for (const attribute of ['title', 'aria-label', 'content']) {
      const dataName = `i18n${attribute.split('-').map((part) =>
        part.charAt(0).toUpperCase() + part.slice(1)).join('')}`
      root.querySelectorAll(`[data-i18n-${attribute}]`).forEach((element) => {
        element.setAttribute(attribute, t(element.dataset[dataName]))
      })
    }
    document.documentElement.lang = language
    document.querySelectorAll('[data-language]').forEach((button) => {
      button.setAttribute('aria-pressed',
        button.dataset.language === language ? 'true' : 'false')
    })
    document.querySelectorAll('.language-switcher').forEach((element) => {
      element.setAttribute('aria-label', t('language.label'))
    })
  }

  function languageSwitcher() {
    const group = document.createElement('div')
    group.className = 'language-switcher'
    group.setAttribute('role', 'group')
    for (const option of [['zh-CN', '中文'], ['en', 'EN']]) {
      const button = document.createElement('button')
      button.type = 'button'
      button.dataset.language = option[0]
      button.textContent = option[1]
      button.addEventListener('click', () => setLanguage(option[0]))
      group.appendChild(button)
    }
    return group
  }

  function setLanguage(value, persist) {
    const next = normalizeLanguage(value)
    if (persist !== false) storeLanguage(next)
    if (next === language) return
    language = next
    applyTranslations(document)
    window.dispatchEvent(new CustomEvent('terra-language-change', {
      detail: { language }
    }))
  }

  function installSwitcher() {
    const target = document.querySelector('.site-header') ||
      document.querySelector('.viewer-tools')
    if (target && !target.querySelector('.language-switcher')) {
      target.appendChild(languageSwitcher())
    }
  }

  window.TerraSiteI18n = {
    get language() { return language },
    setLanguage,
    t
  }

  installSwitcher()
  applyTranslations(document)
  window.addEventListener('storage', (event) => {
    if (event.key === storageKey) setLanguage(event.newValue, false)
  })
})()
