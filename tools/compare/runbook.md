# Comparing browser uploads with iPerf3

These tools measure a local software path on an Apple Silicon Mac. Keep the client on macOS for every trial. The native and Docker Desktop paths each need their own TCP reference.

## Prerequisites

Use an isolated development checkout containing the [environment](https://github.com/TerryZhang95/wifi-test-all-in-one/tree/d8aef640757d6dd0020a521f22c6d7ebf05be906/tools/compare), the [browser worker driver](https://github.com/TerryZhang95/wifi-test-all-in-one/tree/5557991ce2e2d5de7e47f12de6bb84ae7129b701/tools/compare), and this runner. The application source must include the Advanced controls and the [8 MiB Auto implementation](https://github.com/TerryZhang95/wifi-test-all-in-one/tree/fa609c970186b682a8677094c3bffdaeb922be87/web/src). Record the actual commits used. The example below assumes these changes have been integrated. Run from the checkout root.

Use Chrome, Node.js 24 or later with built-in WebSocket, Python 3.11 or later, Go 1.26.12 or later, iPerf3 and Docker Desktop with Compose. Verify that the computer uses AC power and keep other network loads idle. Use clean profiles, a stable Docker CPU and memory allocation and the pinned native arm64 images. Reserve IPv4 loopback ports 18200–18204. Never run trials concurrently.

```sh
npm ci --prefix web
npm run build --prefix web
mkdir -p bin
go build -trimpath -o bin/wifi-mac .
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -o bin/wifi-linux .
tools/compare/compare.sh up bin/wifi-linux
export APP="$PWD/bin/wifi-mac"
export RAW="$PWD/output/compare"
export IPERF_CONTAINER=wifi-compare-iperf-1
export GO_CONTAINER=wifi-compare-wifi-1
export LS_CONTAINER=wifi-compare-libre-1
```

Use the [environment checks](https://github.com/TerryZhang95/wifi-test-all-in-one/blob/d8aef640757d6dd0020a521f22c6d7ebf05be906/tools/compare/README.md) before timing. Confirm the default page is Classic, no remote test server is configured, telemetry and ISP lookup are off, and the origin matches the expected port. Verify the Chrome executable, iPerf3 version, server versions, build hashes and Docker architecture. Set CHROME or IPERF for nonstandard executable locations. Use only trusted local packages and scripts.

## Run in order

Each key creates a unique directory. Keep failures separately. The checks require a measured upload window of 9.98–10.60 s, a rate within 0.2% of the observed byte and time calculation, the configured block size and request count, and no unexpected HTTP failures. LibreSpeed checks its stopping condition on timer ticks. Record observer times separately from the target. Move an incomplete directory out of the raw tree before repeating its key. Never replace valid observations with faster retries.

```sh
python3 tools/compare/run.py 1-native1 1-native3 1-nativeR 1-mac 1-docker1 1-docker3 1-dockerR 1-wifi 1-wifi1 1-ls1 1-ls3 1-lsDefault
python3 tools/compare/run.py 2-lsDefault 2-ls3 2-ls1 2-wifi1 2-wifi 2-dockerR 2-docker3 2-docker1 2-nativeR 2-mac 2-native3 2-native1
python3 tools/compare/run.py 3-native3 3-mac 3-native1 3-nativeR 3-wifi 3-lsDefault 3-docker1 3-wifi1 3-ls1 3-docker3 3-ls3 3-dockerR
python3 tools/compare/summarize.py "$RAW" "$RAW/trials.csv"
python3 tools/compare/paired.py "$RAW/trials.csv"
```

The controller launches one new headless Chrome profile per trial, schedules the workload and disconnects before traffic starts. It reads the completed result after a fixed wait. It does not enable network capture. The full-page modes click the actual Start button. For LibreSpeed the controller reads Classic's final displayed numbers and retains the unrounded worker values separately. The independent driver is used only for controlled measurements.

| Keys | Interpretation |
| --- | --- |
| native1, native3, nativeR | Host TCP server, one and three forward streams and one reverse stream |
| docker1, docker3, dockerR | Same client with the published port of the container TCP server |
| mac, wifi, lsDefault | Visible defaults of native Go, container Go and container LibreSpeed Classic |
| wifi1, ls1 | Docker, one in-flight HTTP upload, 8 MiB, factor 1, 1 s warm-up and 10 s target |
| ls3 | Same controlled LibreSpeed setup with three staggered requests |
| fetch, xhr | Optional single-request API comparison against the same Go container |

For each TCP test the receiver summary includes the measured window after the omitted second. For each controlled browser trial confirm HTTP/1.1, the effective settings, sizes, final transfer treatment and status counts. Inspect the server logs for HTTP failures. The sampled sockets include idle keep-alive connections. Use the request counters to establish concurrency. A successful HTTP response from the empty PHP endpoint does not provide an independent byte receipt.

### Parallel upload comparison

Use the same pinned services and one current application revision for both the embedded page and the local worker source. For a server that advertises three uploads, compare the actual Auto behavior to LibreSpeed with three concurrent requests. Use a fresh RAW directory separate from the single-stream experiment. Keep all requests on the same computer.

```sh
export RAW="$PWD/output/parallel"
python3 tools/compare/run.py 1-docker3 1-wifiAuto 1-ls3 1-wifi 1-lsDefault 1-wifi1
python3 tools/compare/run.py 2-lsDefault 2-wifi 2-ls3 2-wifiAuto 2-docker3
python3 tools/compare/run.py 3-wifi 3-lsDefault 3-docker3 3-wifiAuto 3-ls3
python3 tools/compare/summarize.py "$RAW" "$RAW/trials.csv" --parallel
python3 tools/compare/paired.py "$RAW/trials.csv" --streams 3
```

If the ranges overlap, add two alternating rounds before ranking. Then repeat the export and pairing commands.

```sh
python3 tools/compare/run.py 4-ls3 4-wifiAuto 4-wifi1 4-docker3
python3 tools/compare/run.py 5-docker3 5-wifi1 5-wifiAuto 5-ls3
```

Each extra wifi1 trial checks fallback when the observer removes the concurrency field from the API response. The Auto mode leaves the server response intact. Check the measured peak request count and request sizes for each trial. A peak of three does not imply that all three slots were busy continuously. A trial that stays serial cannot be compared to a three-stream baseline. The pairing command rejects such a mismatch. The default pages have distinct timings, transfer sizes and accounting rules. Keep their displayed results separate from the matched comparison.

## Make the decision

Compute absolute percentage deviation from the same round's Docker single-stream receiver rate. Compare the two ranges over all pairs. If they touch or overlap, add two alternating pairs and repeat the summary commands.

```sh
python3 tools/compare/run.py 4-ls1 4-wifi1 4-docker1 5-docker1 5-wifi1 5-ls1
```

If the five-pair ranges overlap, leave the ranking open. A repeatable difference over 10% between the two controlled browser rates, inconsistent accounting, or a substantial common shortfall warrants the optional API comparison. Run it separately and compare XHR progress with confirmed bytes at the cutoff and after the last response.

```sh
python3 tools/compare/run.py 1-fetch 1-xhr 2-xhr 2-fetch 3-fetch 3-xhr
```

Save raw evidence privately. Logs may contain host information. The CSV exports trial-level measurements without hostnames, executable paths or connection identifiers. After verifying the results remove the comparison stack.

```sh
tools/compare/compare.sh down
```

### Reading the CSV

Speeds are decimal Mbps. The bytes column uses each row's labelled source. Browser wall time includes setup and, for full-page tests, every phase. The seconds column covers the measured direction only where available. Controlled LibreSpeed response and abort counts include warm-up. Empty cells mean unavailable or inapplicable. The default WiFi Test page does not expose the upload width. For these rows the streams column stays empty, even if the socket samples show several connections.

Browser CPU is the mean summed Chrome process-tree percent sampled once per second during a default run or seconds 3–11 for upload-only runs. Browser peak memory sums resident sizes and can count shared pages multiple times. Native Go uses process samples. iPerf3 reports its own CPU figures. Container peaks are Docker CLI samples over the entire trial, including startup and observation time. These figures exclude the host forwarding process and should not be compared as total system cost.
