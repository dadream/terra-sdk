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
    'common.developerPreview': ['开发者预览版', 'Developer Preview'],
    'common.checksumPending': ['校验和随 Release 一同发布。', 'Checksum is published with the release.'],
    'common.footer': ['面向原生、Web 和微信小程序的轻量级地形可视化。', 'Lightweight terrain visualization for native, Web, and Mini Program hosts.'],

    'home.title': ['Terra SDK | 轻量级地形可视化', 'Terra SDK | Lightweight terrain visualization'],
    'home.description': ['Terra SDK 是面向原生、Web 和微信小程序的轻量级 C++14 与 WebAssembly 地形可视化运行时。', 'Terra SDK is a lightweight C++14 and WebAssembly terrain visualization runtime for native, Web, and WeChat Mini Program applications.'],
    'home.hero.frameTitle': ['Terra SDK 交互式地球', 'Interactive Terra SDK globe'],
    'home.hero.summary': ['紧凑的地形运行时，让同一套 CBDAM 核心从原生应用运行到 Web 与微信小程序。', 'A compact terrain runtime that carries one CBDAM core from native applications to the Web and WeChat Mini Programs.'],
    'home.hero.globe': ['体验球面地形', 'Explore globe'],
    'home.hero.planar': ['打开平面演示', 'Open planar demo'],
    'home.cap.eyebrow': ['一套运行时，三类终端', 'One runtime, three surfaces'],
    'home.cap.title': ['只在视口需要的位置呈现地形细节', 'Terrain detail where the viewport needs it'],
    'home.cap.body': ['CBDAM 细化、层级影像和确定性相机状态保持平台无关；应用只需提供渲染、传输和交互适配器。', 'CBDAM refinement, hierarchical imagery, and deterministic camera state remain platform-neutral. Applications supply only rendering, transport, and interaction adapters.'],
    'home.cap.planar.title': ['平面与球面', 'Planar and globe'],
    'home.cap.planar.body': ['使用同一套公开 Viewer 门面加载本地地形仓库与全球大地坐标数据集。', 'Use the same public viewer facade for local terrain repositories and global geodetic datasets.'],
    'home.cap.imagery.title': ['渐进式影像', 'Progressive imagery'],
    'home.cap.imagery.body': ['根节点优先覆盖和有界细化，让更清晰的瓦片到达前地表始终可见。', 'Root-first coverage and bounded refinement keep the surface visible while sharper tiles arrive.'],
    'home.cap.core.title': ['可移植核心', 'Portable core'],
    'home.cap.core.body': ['C++14 库与版本化 C ABI 不依赖 Qt、OpenGL、网络和操作系统。', 'C++14 libraries and a versioned C ABI avoid Qt, OpenGL, network, and operating-system dependencies.'],
    'home.cap.observe.title': ['可观测行为', 'Observable behavior'],
    'home.cap.observe.body': ['结构化相机、地形、纹理、缓存和帧状态，让集成问题可诊断。', 'Structured camera, terrain, texture, cache, and frame state make integration failures diagnosable.'],
    'home.packages.eyebrow': ['Release 产物', 'Release artifacts'],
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
    'home.workflow.create.body': ['实例化 ABI，并传入宿主 Canvas 与请求适配器。', 'Instantiate the ABI and pass the host canvas and request adapter.'],
    'home.workflow.control': ['控制', 'Control'],
    'home.workflow.control.body': ['使用相机、交互、POI、路线和生命周期 API。', 'Use camera, interaction, POI, route, and lifecycle APIs.'],
    'home.workflow.observe': ['观测', 'Observe'],
    'home.workflow.observe.body': ['通过结构化状态判断就绪，而不是猜测等待时间。', 'Gate readiness with structured state instead of timing guesses.'],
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
    'home.open.eyebrow': ['开源方向', 'Open source direction'],
    'home.open.title': ['采用之前，先检查软件包边界。', 'Inspect the package boundary before you adopt it.'],
    'home.open.body': ['Terra SDK 是多协议代码库。每个 Release 都包含上游声明、包清单、校验和与 SPDX 2.3 发布记录。', 'Terra SDK is a multi-license codebase. Every release includes upstream notices, package inventories, checksums, and an SPDX 2.3 release record.'],
    'home.open.get': ['获取 v0.1.0', 'Get v0.1.0'],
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
    'services.origins.title': ['备案期间的访问地址', 'Origins during filing'],
    'services.origins.body': ['备案完成前使用临时地址 http://49.233.185.96；域名解除拦截后使用 https://terra.tapirs.top。浏览器演示采用同源 URL，不会为临时 HTTP 访问降低 SDK 安全策略。', 'The temporary pre-filing origin is http://49.233.185.96. After the domain filing block is removed, use https://terra.tapirs.top. The browser demos use same-origin URLs, so no SDK security policy is weakened for temporary HTTP access.'],
    'services.use.title': ['合理使用', 'Responsible use'],
    'services.use.body': ['请勿批量下载公开测试数据、将端点作为 CDN 使用或嵌入服务商凭据。生产环境应部署独立的地形服务和影像策略。自动化测试结束时必须停止轮询并关闭浏览器上下文。', 'Do not bulk-download the public test datasets, use the endpoints as a CDN, or embed provider credentials. For production, deploy your own terrain service and imagery policy. Automated tests must stop all polling and close their browser contexts when validation completes.'],
    'services.footer': ['用于 SDK 评估的参考基础设施。', 'Reference infrastructure for SDK evaluation.'],

    'downloads.title': ['下载 | Terra SDK', 'Downloads | Terra SDK'],
    'downloads.heading': ['经过验证的 Release 软件包', 'Verified release packages'],
    'downloads.intro': ['下载本页演示使用的轻量 SDK，并核对对应的 SHA-256。', 'Download the lightweight SDK used by this demo and verify its SHA-256 digest.'],
    'downloads.npm.kind': ['npm 安装包', 'npm package'],
    'downloads.npm.body': ['可直接安装的 .tgz，包含与浏览器独立包相同的文件。', 'Install this .tgz directly. It contains the same files as the browser archive.'],
    'downloads.source.kind': ['轻量源码', 'Lightweight sources'],
    'downloads.source.body': ['包含独立构建所需的 C++、JavaScript、CMake 配置和文件清单。', 'Includes C++, JavaScript, CMake configuration and an inventory for standalone builds.'],
    'downloads.mini.kind': ['轻量小程序', 'Lightweight Mini Program'],
    'downloads.mini.body': ['适合微信小程序的运行时、Wasm 和类型声明。', 'Runtime, Wasm and type declarations for WeChat Mini Programs.'],
    'downloads.archive': ['下载归档', 'Download archive'],
    'downloads.web.kind': ['桌面 Web', 'Desktop Web'],
    'downloads.web.title': ['Wasm 与宿主运行时', 'Wasm and host runtime'],
    'downloads.web.body': ['Wasm 模块、浏览器和 Worker 运行时、类型声明、接入示例、清单和许可声明。', 'Wasm module, browser and Worker runtime, types, integration example, manifest, and license.'],
    'downloads.metadata.title': ['Release 元数据', 'Release metadata'],
    'downloads.metadata.body': ['Web 归档内的 manifest.json 列出版本、Wasm ABI、Worker 协议和逐文件 SHA-256。各发行包的校验和与 SPDX 清单随对应版本提供。', 'The Web manifest.json lists the version, Wasm ABI, Worker protocol and per-file SHA-256. Each release includes archive checksums and an SPDX inventory.'],
    'downloads.release': ['打开 GitHub Release', 'Open GitHub Release'],
    'downloads.guide': ['集成指南 →', 'Integration guide →'],
    'downloads.footer': ['带校验和与清单的确定性软件包。', 'Deterministic packages with checksums and inventories.'],

    'quickstart.title': ['快速开始 | Terra SDK', 'Quickstart | Terra SDK'],
    'quickstart.eyebrow': ['快速开始', 'Quickstart'],
    'quickstart.heading': ['接入轻量 Web SDK', 'Get started with the Web SDK'],
    'quickstart.intro': ['从同一版本的归档加载脚本、Worker 和 Wasm。选择 ES 模块或全局脚本入口。', 'Use the script, Worker and Wasm from one release. Choose the ES module or the global script entry point.'],
    'quickstart.esm.intro': ['安装下载的 npm 归档，或从 Web 包直接导入 terra.mjs。', 'Install the downloaded npm archive or import terra.mjs directly from the Web package.'],
    'quickstart.esm.body': ['模块会自动加载对应 Worker 和 Wasm。应用也可以显式传入 workerUrl 和 wasmUrl。', 'The module locates the corresponding Worker and Wasm files automatically. Applications can override workerUrl and wasmUrl.'],
    'quickstart.web.title': ['桌面 Web', 'Desktop Web'],
    'quickstart.terrainLevel': ['上例假设地形库最高为 20 级。terrainDataMaxLevel 接受 0 到 39 的整数，实际最高层级未知时请省略。影像矩阵编号由图源独立指定。', 'This example assumes terrain data up to level 20. Set terrainDataMaxLevel to an integer from 0 to 39 or omit it if the limit is unknown. The imagery source defines its own matrix identifiers.'],
    'quickstart.web.intro': ['解压 Web 发行包，通过 HTTPS 或本机回环 HTTP 打开 example.html。下例使用同源数据服务和同包的 terra_browser_bundle.js、Worker 与 Wasm。传入 workerUrl 为 null 可使用 Direct。', 'Extract the Web archive and serve example.html over HTTPS or loopback HTTP. This example uses same-origin data and the terra_browser_bundle.js, Worker and Wasm files from one archive. Set workerUrl to null for Direct mode.'],
    'quickstart.web.imagery': ['接入标准 TMS 或 WMTS 时，请参考包内 README.md。单域 HTTP/2 可使用固定地址，多域可在地址中使用 {s} 并提供 subdomains。工作站代理可选。', 'See README.md in the archive for TMS and WMTS examples. Use a fixed URL for a single HTTP/2 origin, or supply a URL containing {s} and a subdomains list. The workstation proxy is optional.'],
    'quickstart.web.limits': ['桌面 Web 默认并发 8 个影像请求，maximumTextureRequests 上限为 48。maximumTileBytes 默认每片 512 KiB，超限响应会被拒绝。请按图源保证的最大响应体大小配置。', 'Desktop Web defaults to 8 concurrent imagery requests and supports up to 48 via maximumTextureRequests. maximumTileBytes defaults to 512 KiB per tile. Larger responses are rejected. Use a bound guaranteed by the source.'],
    'quickstart.web.body': ['使用 viewer.camera 控制相机。将 viewer.resize、pause、resume 接入宿主生命周期，卸载时调用并等待 closeMap()。', 'Control the camera with viewer.camera. Call viewer.resize, pause and resume with the host lifecycle, then await closeMap() when the host unmounts.'],
    'quickstart.verify.title': ['验证下载内容', 'Verify the download'],
    'quickstart.verify.body': ['Web 包内的 manifest.json 可逐文件校验。下载全部发行归档后，可用 SHA256SUMS 一次性检查。', 'Verify individual Web files with manifest.json. Use SHA256SUMS to verify a complete set of downloaded archives.'],
    'quickstart.download': ['下载 v0.1.0', 'Download v0.1.0'],
    'quickstart.footer': ['以软件包为起点，通过可观测运行时状态完成集成。', 'Package-first integration with observable runtime state.'],

    'license.title': ['许可协议 | Terra SDK', 'Licensing | Terra SDK'],
    'license.eyebrow': ['许可协议', 'Licensing'],
    'license.heading': ['轻量 SDK 采用 MIT 许可', 'The lightweight SDK uses the MIT license'],
    'license.intro': ['轻量源码、Web、npm 和轻量小程序包分别在根目录附带一份 LICENSE。请随分发副本保留其中的版权和许可声明。', 'Each lightweight source, Web, npm and Mini Program archive has a single LICENSE at its root. Keep its copyright and license notice with redistributed copies.'],
    'license.files.title': ['仓库与历史归档', 'Repository and earlier archives'],
    'license.files.body': ['仓库、历史原生包及旧小程序归档保留各自的许可文件。请核对对应版本中的 LICENSE、NOTICE、spacelib/COPYING 和 ratman/LICENSE。', 'The repository, earlier native packages and legacy Mini Program archives retain their own terms. Check LICENSE, NOTICE, spacelib/COPYING and ratman/LICENSE in the applicable version.'],
    'license.evidence.title': ['Release 证据', 'Release evidence'],
    'license.evidence.body': ['release_manifest.json 和 SHA256SUMS 列出本次发行的归档及其摘要。SPDX 2.3 清单记录每个归档的许可和校验值。', 'See release_manifest.json and SHA256SUMS for the archives shipped in each release. The SPDX 2.3 inventory records the license and checksum of each package.'],
    'license.data.title': ['托管数据与影像', 'Hosted data and imagery'],
    'license.data.body': ['地形数据集和托管影像属于评估基础设施，不包含在 SDK 归档中。NASA Blue Marble 与天地图各自有来源和版权要求；使用天地图的应用必须显示 © 天地图，并遵守服务商当前条款。', 'Terrain datasets and hosted imagery are evaluation infrastructure and are not part of the SDK archives. NASA Blue Marble and Tianditu have their own source and attribution requirements. Applications using Tianditu must display © 天地图 and follow the provider\'s current terms.'],
    'license.warranty.title': ['无服务保证', 'No service warranty'],
    'license.warranty.body': ['公开端点与开发者预览软件包仅供工程评估，不承诺生产服务等级。安全、可用性、数据权利和服务商凭据由应用所有者负责。', 'The public endpoints and Developer Preview packages are supplied for engineering evaluation without a production service-level commitment. Security, availability, data rights, and provider credentials remain application-owner responsibilities.'],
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

  function assignRelease(release) {
    document.querySelectorAll('[data-runtime-version]').forEach(element => {
      element.textContent = 'WebAssembly ABI ' + release.runtime.abi + ' · Worker ' + release.runtime.workerProtocol
    })
    document.querySelectorAll('[data-release-version]').forEach((element) => {
      element.textContent = release.version
    })
    document.querySelectorAll('[data-release-url]').forEach((element) => {
      element.href = release.releaseUrl
    })
    document.querySelectorAll('[data-release-asset]').forEach((element) => {
      const kind = element.dataset.releaseAsset
      if (release[kind]) element.href = release[kind]
    })
    document.querySelectorAll('[data-checksum]').forEach((element) => {
      const checksum = release[element.dataset.checksum + 'Sha256']
      element.textContent = checksum || t('common.checksumPending')
    })
  }

  function loadRelease() {
    if (!document.querySelector(
      '[data-release-version], [data-release-url], [data-release-asset], [data-runtime-version]')) return
    fetch('/assets/release.json', { cache: 'no-store' })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Release metadata HTTP ${response.status}`)
        }
        return response.json()
      })
      .then(assignRelease)
      .catch(() => {
        document.documentElement.dataset.releaseStatus = 'unavailable'
      })
  }

  window.TerraSiteI18n = {
    get language() { return language },
    setLanguage,
    t
  }

  installSwitcher()
  applyTranslations(document)
  loadRelease()
  window.addEventListener('storage', (event) => {
    if (event.key === storageKey) setLanguage(event.newValue, false)
  })
})()
