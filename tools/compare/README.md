# Local arm64 comparison environment

[Classic client comparison](classic.md) · [Run with identical clients](classic-run.md)

Use Docker Desktop with a native Linux arm64 engine and Docker Compose v2 or later. Run from the repository root. Supply a trusted, executable, statically linked Linux arm64 server with its matching web bundle. Record the source revision and binary checksum for each comparison. These commands build the checked-out revision locally.

```sh
npm ci --prefix web
npm run build --prefix web
mkdir -p bin
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -o bin/wifi-linux .
shasum -a 256 bin/wifi-linux
tools/compare/compare.sh up bin/wifi-linux
```

The script reserves the Compose project `wifi-compare` and its bridge `wifi-compare_default`. All three [images are pinned by digest](compose.yaml). The Go executable is mounted read-only. Keep it unchanged until teardown.

| Container | Host endpoint | Service |
| --- | --- | --- |
| `wifi-compare-iperf-1` | `127.0.0.1:18201` | iPerf3 3.22.1 TCP server on port 5201 |
| `wifi-compare-wifi-1` | [WiFi Test](http://127.0.0.1:18202/) | Supplied Go server on port 8080 |
| `wifi-compare-libre-1` | [LibreSpeed](http://127.0.0.1:18203/) | Standalone Apache/PHP server on port 8080 |

The pinned [LibreSpeed revision](https://github.com/librespeed/speedtest/tree/8f748db016a370358077269b8b16cae50ea69f04) opens the classic page by default. The startup command disables classic client telemetry and ISP lookups. The backend also disables telemetry. Use the default classic page for local tests. Its transfer parameters come from [the worker](https://github.com/librespeed/speedtest/blob/8f748db016a370358077269b8b16cae50ea69f04/speedtest_worker.js), including browser-specific overrides. The separate settings.json file does not control that page.

Before timing, check that the Go API acknowledges three bytes, LibreSpeed serves the local upload endpoint and the iPerf3 container reports its version. Stop checks during measurements.

```sh
curl -fsS -H 'Content-Type: application/octet-stream' --data-binary abc http://127.0.0.1:18202/api/upload
curl -fsS -o /dev/null -w '%{http_code}\n' --data-binary abc http://127.0.0.1:18203/backend/empty.php
docker exec wifi-compare-iperf-1 iperf3 --version
```

Remove the comparison containers, project network and attached anonymous volumes after testing. This leaves downloaded images in the Docker cache.

```sh
tools/compare/compare.sh down
```
