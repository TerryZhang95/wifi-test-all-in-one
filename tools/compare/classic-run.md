# Reproduce the Classic client comparison

Use a Mac on AC with native arm64 Docker Desktop. Reserve IPv4 loopback ports 18201–18205 and keep the machine idle. Install the [runner prerequisites](runbook.md#prerequisites). Start the pinned [comparison stack](README.md) with the current WiFi Test binary. Run all commands from the repository root.

The extra service uses the [Go adapter](classicgo/README.md). It needs three files from the local Classic service. Keep the files temporary and outside the repository. The runner checks both origins against the pinned SHA-256 values before starting Chrome. A changed image, template or script requires a new review of the defaults and hashes.

```sh
set -eu
export RAW="$(mktemp -d)"
echo "Private output directory $RAW"
export IPERF_CONTAINER=wifi-compare-iperf-1
export GO_CONTAINER=wifi-compare-wifi-1
export LS_CONTAINER=wifi-compare-libre-1
export CLASSIC_CONTAINER=wifi-compare-classicgo
mkdir "$RAW/client"
for f in index-classic.html speedtest.js speedtest_worker.js
do
  curl -fsS "http://127.0.0.1:18203/$f" -o "$RAW/client/$f"
done
bash tools/compare/classicgo/build.sh --test
bash tools/compare/classicgo/build.sh "$RAW/classicgo"
docker run -d --name "$CLASSIC_CONTAINER" --network wifi-compare_default \
  --platform linux/arm64 -p 127.0.0.1:18205:8080 \
  -v "$RAW/client:/client:ro" -v "$RAW/classicgo:/classicgo:ro" \
  busybox@sha256:5b0da975d434fb4475a57a353c505122dffbe8b066b7414a3a4391e20bc41028 \
  /classicgo -addr :8080 -dir /client
python3 -B tools/compare/classic.py run
python3 -B tools/compare/classic.py repeat
python3 -B tools/compare/classic.py export > "$RAW/results.csv"
python3 -B tools/compare/classic.py report "$RAW/results.csv"
```

The [driver](classic.py) runs six permutations of three browser modes, followed by three TCP uploads. The separate repeat command runs two additional pairs in opposite orders, Go then PHP and PHP then Go. Keep these follow-up pairs separate from the six original rounds. Each browser gets a fresh profile. Both Classic modes open the same page, set the multiplier to 1 and click Start. The page records the first update observed in each phase. CDP disconnects before the click. Check the logs and retain any failed trial for diagnosis. Use a fresh output directory when repeating a series. Remove the adapter before tearing down the bridge, including after an interrupted test.

```sh
docker stop "$CLASSIC_CONTAINER"
docker container rm "$CLASSIC_CONTAINER"
tools/compare/compare.sh down
```

## Read the results

Run `python3 -B tools/compare/classic.py report` to recalculate the [published sample](classic.csv). The rows follow execution order. Round numbers group the three browser modes. TCP round numbers are independent. Speed is in decimal Mbps. Blank cells indicate unavailable observations.

- `wifi` uses the displayed whole Mbps. Both Classic modes use the final Worker fields, with two decimal places. The upload byte source is XHR progress. WiFi Test counts server-acknowledged payloads.
- `wall_ms` spans the whole page test. `upload_start_ms` is the first observed upload state, with the page's polling resolution. It includes earlier phases.
- `apache_200` counts successful HTTP responses logged for POSTs. Apache does not report received body sizes here. Keep this separate from `go_posts`, which includes incomplete requests at shutdown.
- On Go, each ramp runs from the first handler start to the first overlap of five download or three upload requests. `idle_ms` and `full_ms` count time with zero and three upload handlers active. These statistics use millisecond timestamps. Overlap measures outstanding requests. A handler can be blocked waiting for data. The POST duration fields include only completed Go requests. The slow count uses a 500 ms threshold for diagnostics.
- For Go, `read_bytes` includes partial bodies, and `span_ms` covers the entire upload phase including warm-up. The exporter rejects early cancellations, unexpected lengths, request failures and missing overlap. The 250 ms tail check is a diagnostic heuristic. Inspect the original log before attributing a cancellation to the Worker. For iPerf3 these fields cover the receiver's timed interval after the omitted second.
