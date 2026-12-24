# 泰安地形补充集第二版

2026-12-24 09:14 UTC，工作站通过
`GET http://127.0.0.1:18766/terra/v1/datasets/globe/patches/-134217728/96468992/-8388608`
核实了冻结轨道 `interaction-orbit-tilt-worker` 第二次转向缺失的地形块。离线回放器此前
因缺少该键返回 503。线上响应为 200，正文 10 字节，前 4 字节按小端表示后续 6 字节的长度。
该记录的 SHA-256 为 `f8b259c769f2e94a3321f2825cd85eaed229de2181904cddd333b54cc1cf9770`。

现场清单的地形参数和哈希与[首版](../taian-interaction-20261224/README.md)一致。
同一个 `records.json` 保留前三条记录共用的来源、其余记录各自的采集时间和观测哈希。
本版保留首版四项及其二进制前缀，新增一项。首版与历史冻结文件独立保存。回放时只对
9,457 条父集应用本版一次，得到 2,888 条成功响应和 6,574 条已核实的无数据响应。

| 校验对象 | SHA-256 |
| --- | --- |
| 本版清单 | `7b68fd2b4320feb80fc90ca162cda5273e5eef2222a2086cc3aa731dbd6486e5` |
| 合并后全部 9,462 条记录 | `b32acd3f091f8fd9f3a66491e919896ebfb8bbdb32f9c683868ef6a8074ce2c0` |
| 原生仓库的 2,888 条成功响应 | `334ea220440c76cd51bc87b348195c4ed32709fa3682dcdc7757e28adfe45ea6` |

父集、响应和记录集的校验方式沿用首版。执行
`python3 -B tests/web_sdk/web_terrain_supplement_test.py` 可核对两个版本的继承关系、清单、
二进制内容、响应范围和回放身份。参见[双轨回放与计分](../../../docs/SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md)。
