# WiFi Test All-in-One · v0.1.0 development plan

> **Archived proposal.** This proposal predates the native iPerf3 dashboard and persistent history. See the [current user guide](../../README.md), [architecture](../architecture.md) and [packaging targets](../../packaging/README.md).

**Status** Proposed MVP. This document describes planned behavior. No performance results have been collected.

## What the first release should do

A user starts one executable on a computer connected to the local network. The server prints the local URLs that a phone, tablet, or laptop can open. On the device under test, the user opens one URL and taps **Start**. The page shows progress, live throughput, and four final readings. The user can cancel or repeat a run without reloading.

The recommended setup connects the server to the access point by Ethernet. A wired connection fast enough for the expected traffic helps isolate the Wi-Fi client. If both endpoints use Wi-Fi, the result includes both wireless links and any shared airtime.

The MVP measures application performance between the browser and the local server. Browser processing, the server, and the wired path can all limit the result. The readings do not establish the Wi-Fi PHY rate or raw TCP capacity.

## Scope

| Included in v0.1.0 | Deferred |
| --- | --- |
| One local server and one active browser test | Multiple coordinated clients and automatic discovery |
| Download, upload, idle HTTP latency, and jitter | Native UDP, packet loss, and iPerf3 integration |
| Live speed, progress, cancellation, retry, and clear errors | Historical data, accounts, exports, and advanced settings |
| Responsive page with all assets served locally | Native mobile apps and background mobile testing |

Use only on a trusted LAN. The first release assumes the client can reach the server directly. Guest networks with client isolation may block access. The page should explain that a test can transfer significant data and should stay in the foreground.

## Architecture

| Component | Planned implementation | Responsibility |
| --- | --- | --- |
| Server | Go standard library, including net/http and embed | Serve the page, stream download bytes, count upload bytes, and enforce resource limits |
| UI | Preact, JavaScript, and CSS | Present controls, live measurements, results, and recovery actions |
| Measurement | Dedicated Web Worker and browser HTTP APIs | Run each phase, time reads and requests, and report progress independently of rendering |
| Build | Vite followed by go build | Bundle the frontend locally and embed its output in a single binary per OS and architecture |

Go is the backend choice. Preact and Vite are the frontend defaults. Keep the measurement code independent of the UI. End users should need only the binary and a browser. A clean build must document the developer tools required and the order of the build steps.

### Proposed source layout

```text
main.go                 server startup and embedded assets
internal/server/        HTTP handlers and Go tests
web/src/                Preact components, styles, and worker
web/tests/              browser logic and calculation tests
web/dist/               generated assets embedded during the build
docs/                   architecture, API, and measurement notes
```

Keep handler tests independent of generated assets. Develop the UI against a same-origin proxy or fixtures until the server is available. Use the embedded production build for final acceptance.

## Measurement contract

Run one measurement phase at a time. The default sequence is idle latency sampling, download, then upload. Use a one-second warm-up and a ten-second target measurement window for each direction. Record actual elapsed time with a monotonic clock. Keep warm-up bytes and time out of the reported rates. Update the screen at most five times per second.

| Reading | Calculation |
| --- | --- |
| Latency | Warm the HTTP connection, then take the median of 10 sequential successful small request durations in milliseconds. Exclude the warm-up request. |
| Jitter | Mean absolute difference between consecutive latency samples in acquisition order. Label it as HTTP RTT variation. |
| Download | Count response body bytes read by the worker during the measured window. Divide the received bits by elapsed seconds and by 1,000,000. |
| Upload | Count each measured POST once after its acknowledgement matches its body size. Divide total confirmed bits by the shared elapsed seconds through the last acknowledgement and by 1,000,000. |

Use up to the number of concurrent uploads advertised in [the HTTP contract](../api.md#run-sequence). Send one POST at a time if the server omits `maxParallelUploads`. Reuse bounded request bodies.

Wait for all upload warm-up acknowledgements before starting one shared measurement clock. At the target boundary, stop starting new requests and allow each outstanding POST to finish within its deadline. The live upload number reflects completed requests. Never count bytes merely queued for sending. Report an interrupted phase as incomplete. Discard late events from previous runs.

Use decimal Mbps. For example, 12,500,000 bytes transferred in one second should display 100 Mbps. Latency samples of 10, 14, and 11 ms should yield a median of 11 ms and jitter of 3.5 ms.

### Initial HTTP interface

| Method | Path | Expected behavior |
| --- | --- | --- |
| GET | / | Serve the embedded application and local assets |
| GET | /api/info | Return the server version and supported test limits |
| GET | /api/ping | Return an empty 204 response without caching |
| GET | /api/download | Stream uncompressed binary data until cancellation or a server limit |
| POST | /api/upload | Consume a bounded binary body and return the actual receivedBytes as JSON |

See [the HTTP contract](../api.md) for response fields, request sizes, limits, error codes and cancellation behavior. Disable caching and compression on measurement routes. Use same-origin requests, reject unexpected upload content types, and avoid permissive CORS. Bound request lifetimes and concurrent transfers. Stop work when a client disconnects.

## Implementation milestones

- [x] **M1 · Contract and build.** Define the endpoint examples, timing rules, and fixtures. Verify that a minimal local page can be embedded and served by a single Go binary.
- [ ] **M2 · Server.** Implement startup, LAN address reporting, HTTP handlers, cancellation, and resource limits. Verify byte counts with known payloads.
- [ ] **M3 · Browser.** Implement the worker, controls, results, and responsive layout. Verify calculations with fixed samples. M2 and M3 can proceed in parallel.
- [ ] **M4 · Integration.** Run the production binary with no WAN access. Exercise the complete browser flow and record the tested environments.
- [ ] **M5 · Release review.** Document quick start, build steps, measurement limitations, and unresolved issues. Review the evidence before tagging a release.

## Acceptance checklist

| Area | Evidence required |
| --- | --- |
| Build and packaging | Build from a clean checkout. Run the host binary from an empty directory. Cross-compile for macOS, Windows, and Linux. Record each target separately from runtime tests. |
| Server correctness | Verify status codes, headers, exact upload counts, download reads, oversized requests, and cancellation. Run Go tests and the race detector on a supported host. |
| Measurement | Check the numeric examples above, warm-up exclusion, delayed acknowledgements, interrupted runs, and elapsed-time handling. |
| Browser behavior | Complete five consecutive tests. Cancel during each transfer direction, restart, and recover from a stopped server. Verify no stale result replaces a new run. |
| Layout and devices | Inspect desktop and narrow mobile layouts. Record actual phone/browser tests separately from viewport emulation. |
| Offline operation | Load from a fresh browser session on a LAN without WAN access. Confirm the page requests only locally served resources. |
| Performance | Record transfer rates, CPU, memory, browser, device, and network topology. Investigate bottlenecks before claiming a maximum supported speed. |

Record each check as passed, failed, or untested, with the relevant command or observation. A loopback run verifies functionality only. When hardware permits, compare repeated runs with iPerf3 TCP on the same devices and path, matching direction and stream count. Document the differences without assuming equivalence.

Before a public release, review dependency licenses, choose a project license, and check repository history for private material.
