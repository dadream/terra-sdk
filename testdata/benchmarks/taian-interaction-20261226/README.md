# 泰安地形解码诊断 · 2026-12-26

本目录用于独立的离线解码诊断和 2026-12-27 增加的 `extended-l20` 回放。`interaction-coherent-worker` 回放时，原录制集缺少下表中的两条记录，夹具各返回三次 503。保留该失败结果。这里的记录不加入 `frozen`、`extended` 或 Web v1 配对验收。

`python3 -B scripts/verify_web_product.py --terrain-fixture extended-l20 --case interaction-coherent-direct --case interaction-coherent-worker` 使用独立的 9,464 条记录版本。它先校验原 9,462 条记录的整个扩展集，再检查两条实录的服务清单、目录摘要、键、状态、长度前缀和正文摘要。其他未知键仍返回 503。报告中 `terrainFixture` 标明输入版本，`supplementMatches` 记录每个用例实际请求的补充键。

相机回放是否请求这两条记录取决于帧时序。因此该版本在浏览器启动前另走两次回环 HTTP 校验，`l20Probes` 记录各键的大小与摘要，独立于各用例的命中次数及响应统计。自动发布还执行下文的 Wasm 解码测试。

2026-12-26 11:21:40 UTC，工作站经 18766 端口向 `/terra/v1/datasets/globe/patches/{i}/{j}/{k}` 发出两次 GET，均收到 HTTP 200。现场地形清单的 SHA-256 与[前次采集](../taian-interaction-20261224-r2/records.json)一致。`records.json` 保留每次响应的精确时间、键、状态、长度和 SHA-256。`records.bin` 按该顺序直接拼接两份响应正文，含各自的 4 字节小端长度前缀。

两个 L20 细节键共用 `i = -134217728`、`j = 109182976`。下表采样点的纬度均为 36.60987854003906°，高程用于验证解码结果。

| k | 起始字节 | 字节数 | 经度 | L21 高程（米） |
| --- | ---: | ---: | ---: | ---: |
| -54394880 | 0 | 107 | 116.77711486816406° | 32.890625 |
| -52297728 | 107 | 682 | 117.48023986816406° | 151.921875 |

在仓库根目录运行下列命令，最后一个参数指向已构建的轻量批处理 Wasm。

```bash
node tests/js/taian_terrain_diagnostic_test.js viewer_verify_output/lightweight_batch/build/terra_batch.wasm
```

测试从[原泰安集](../taian-interaction/records.json)读取祖先记录。Wasm 请求目标键时，测试先提交长度前缀有效、正文截短的内存副本，确认解码器拒绝，再用原始正文完成同一高程查询。无需联网或 GPU。
