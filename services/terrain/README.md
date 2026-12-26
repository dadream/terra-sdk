# Terrain Delivery Service

The C++14 service reads an existing CBDAM repository through VIC and Berkeley DB.
Use the common path of the `.xml`, `.root` and `.data` files as `--terrain`.
Mount all three files read-only and keep them immutable for the entire lifetime
of a release. VIC stays inside the service. The
[v1 HTTP contract](../../docs/miniprogram/TERRAIN_SERVICE_V1.md) and public SDK
do not require a database client.

## Prepare a release

Run the following from a configured build directory with the database mounted
at `/db` and a writable staging volume at `/out`.

```bash
set -eu
base=/db/global_srtm_tol2
stage=$(mktemp -d /out/globe.XXXXXXXX)
sha256sum "$base.xml" "$base.root" "$base.data" > "$stage/database.sha256"
./terra_terrain_service --dataset-id globe --terrain "$base" --max-level 30 \
  --export-index "$stage/globe" --bootstrap-level 4
sha256sum --check "$stage/database.sha256"
cat "$stage/globe.availability.json"
wc -c "$stage/globe.bootstrap.bin"
```

Export runs without a listening socket. It checks the complete root inventory
and verifies the compressed streams of **all** root and detail records. A
cursor error, malformed record, invalid key or incomplete root set fails the
export. Output files are written separately. Publish both files together only
after successful exit and database verification. Keep the previous release
until the replacement passes its checks. The
[gateway](../../scripts/terrain_gateway.js) serves the exported assets and
builds versioned URLs from the database revision and the two files.

The index counts physical records independently of traversal. It checks
reachability from the roots and all in-bounds parent links of shared children.

* `max_detail_record_level` gives the highest physical detail level, or `-1`
  when the detail store is empty. `detail_counts_by_level[0]` includes details
  at root keys. Roots and details are separate records.
* On a closed graph, `max_reconstructable_level` and its v1 alias
  `data_max_level` give the highest surface level, capped by `--max-level`.
  A root provides level 0 and a level L detail refines the surface to L+1.
* If `unreachable_count` or `missing_parent_count` is nonzero, the export
  reports `prefix_closed: false`, null surface bounds and an empty `roots`
  summary. The bootstrap remains usable for exact lookups. A missing key
  gives no information about its descendants.

The bootstrap contains every root and every distinct grid key for detail levels
0 through `--bootstrap-level` inclusive (0–4, default 4). It starts with ASCII
`TBT1` and a little-endian uint32 entry count. Each 18-byte header is followed
by the original length-prefixed CBDAM record. Limits are 4,096 entries and
4 MiB for the entire file.

| Offset in entry | Field | Encoding |
| --- | --- | --- |
| 0 | Kind | uint8, 1 root or 2 detail |
| 1 | Level | uint8 |
| 2, 6, 10 | Grid key i, j, k | Three signed little-endian int32 values |
| 14 | Payload bytes | Little-endian uint32, zero only for an exact missing detail |

## Serve the same repository

```bash
./terra_terrain_service --dataset-id globe --terrain /db/global_srtm_tol2 \
  --bind 127.0.0.1 --port 18081 --workers 4 --timeout-ms 5000 --max-level 30
```

Keep this listener behind a proxy. If the `PORT` environment variable is set,
the default bind address becomes `0.0.0.0`. Explicit CLI options take priority.
Each worker owns independent read-only database handles. `--workers` accepts
1–16 and defaults to 1. The pending queue holds `max(32, 8 * workers)`
connections. Overflow receives a best-effort 503. The socket deadline starts
at accept and includes time spent in the queue. `--timeout-ms` accepts
100–30,000 and defaults to 5,000. Each connection closes after one response.

* `GET /healthz` checks the process. `GET /readyz` rechecks the required
  roots and any corresponding level 0 detail streams. Startup also runs this
  check for each reader.
* `GET /terra/v1/datasets/globe/manifest` returns the v1 routes. Reads use
  one database lookup and compute one FNV-1a digest for the checksum and ETag.
  HEAD and a matching If-None-Match omit the payload. Keep successful record
  URLs immutable across releases.
* Normal reads check record framing and dimensions. Use `--verify-records`
  for full compressed-stream verification on each request. A database read
  failure, detected corruption or missing required root returns 500 with
  `Cache-Control: no-store`. An ordinary absent detail returns 404.
* `--prefix-closed` requests an independent full scan during server startup.
  Only a proven closed graph allows `X-Terra-No-Descendants: 1` on a missing
  detail. With an already verified offline export, leave this option off and
  let the gateway add the hint only on matching revision URLs.

## Verification

From the repository root, set `BUILD` to an isolated CMake build configured
with `BUILD_TESTING=ON` and Python 3 available.

```bash
cmake --build "$BUILD" --target terra_terrain_service terra_web_fixture_repository \
  terra_terrain_availability_index_test terra_terrain_service_contract
(cd "$BUILD" && ctest -R 'terrain_(availability|service_contract|server_test)' --output-on-failure)
```

The three tests cover byte parity, HTTP conditions, malformed keys, root-only
and level 0 datasets, missing parents, unreachable records, corrupt streams,
bootstrap framing and slow clients. For a bounded throughput comparison, run
the benchmark against an isolated **globe** candidate with its own snapshot.

```bash
python3 -B scripts/benchmark_terrain_service.py --host 127.0.0.1 --port 18081 \
  --snapshot "$stage/globe.bootstrap.bin" --requests 268
```

Run once per worker configuration. The client accepts only literal loopback
or RFC 1918 IPv4 addresses. It issues 32–1,024 GETs per group at 1, 4, 8, 16
and 32 concurrent clients. It checks exact 200 bytes and validators or the
expected 404 problem code. JSON includes throughput, p95/p99 latency, errors,
`clientsStopped` and `passed`. Timings include Python and TCP setup. The
benchmark never starts or stops the server.

On 2026-12-27 the isolated CMake build passed all three tests. The captured
globe subset had 8 roots and 2,880 details through level 20, a surface maximum
of 21 and no missing parents or unreachable records. Two level 4 exports
produced identical 36,302-byte bootstraps with 144 present records and 124
exact misses. The one- and four-worker runs checked 2,680 responses in total
without errors. These counts describe the captured fixture only.
