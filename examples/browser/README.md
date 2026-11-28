# Terra Web SDK

将压缩包解压到一个空目录。对照 `manifest.json` 中的 SHA-256 校验文件，按原目录结构通过 HTTP 提供静态文件。清单列出 SDK 版本、Web Wasm ABI 和 Worker 协议。

打开 `example.html?service=<地形与影像服务的源地址>`，例如将目录放在本机 Terra 服务的静态站点下，使用同源的 `example.html`。跨源接入时数据服务须允许页面的源访问。示例从 `/terra/v1/datasets/globe/manifest` 加载地形声明。

通过 `TerraWebSdk.viewer.TerraViewer.create(options)` 创建实例。示例中的三个运行时文件来自同一份清单。指定 `workerUrl` 启用 Worker，传入 `null` 使用 Direct。公共 API 类型见 `terra_viewer.d.ts`。结束使用时解除输入绑定并等待 `viewer.destroy()`。
