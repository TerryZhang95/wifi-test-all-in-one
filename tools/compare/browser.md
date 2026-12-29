# Browser comparison driver

[The driver](browser.js) is an async JavaScript expression for a local experiment. Run one mode at a time, in a fresh foreground Chrome tab on the corresponding server. No benchmark code is installed on either server. The host controller supplies the source, schedules runs and measures system resource usage.

## Invocation

Read the expression as text. After the page has finished loading, use the following as the expression for a single CDP `Runtime.evaluate` call. Here `driver` is the contents of `browser.js`, `mode` is a string from the table below and `source` defaults to an empty string.

```js
const expression = `void (${driver})(${JSON.stringify(mode)}, ${JSON.stringify(source)})`
```

Disconnect immediately, with network events disabled. The driver sets `window.__result` to null, waits 800 ms and starts a dedicated worker. Reconnect after the expected duration and read `JSON.stringify(window.__result)`. A null result means the test is still pending. The worker watchdog is 75 seconds. Keep any result containing `error` separate from successful runs. Close the page before running the next trial.

| Mode | Origin | Workload |
| --- | --- | --- |
| `lsDefault` | LibreSpeed standalone Classic | Actual page settings and browser adaptations, omitting IP lookup and telemetry. Includes ping, download and upload. |
| `ls1`, `ls3` | LibreSpeed standalone Classic | Upload only, one or three XHR streams, 8 MiB bodies, 1 s grace, 10 s target, no automatic shortening, compensation 1.00. |
| `wifi1` | WiFi Test | Auto with the parallel capability omitted from the observed info response. One request at a time, upload only, latency probes, 1 s warm-up and 10 s target. |
| `wifiAuto` | WiFi Test | Same upload-only workflow with the actual server capabilities, including adaptive concurrency when supported. |
| `fetch`, `xhr` | Same WiFi Test origin | API comparison using one reusable 8 MiB Blob, one POST at a time, 1 s warm-up and 10 s target. |

Only `wifi1` requires `source`. Supply the reviewed WiFi Test version with Advanced settings and adaptive Blob reuse. Concatenate `web/src/settings.js`, a newline and `web/src/measure.js` with its settings import removed. Keep the exports or remove the export keywords. Use the same revision as the server's embedded UI. The driver runs this code as a module worker. The API comparison modes use their own upload loops and need no application source.

## Reading results

All speeds are decimal Mbps. `wallMs` covers setup after the initial delay through receipt of the result. `elapsedMs` covers the measured upload phase. `protocols` lists protocol labels observed in worker Resource Timing entries. These samples can be incomplete. Obtain TCP connection counts and server-side acceptance separately from server observations.

### LibreSpeed

The checked [upstream worker](https://github.com/librespeed/speedtest/blob/8f748db016a370358077269b8b16cae50ea69f04/speedtest_worker.js) is loaded unchanged with `importScripts`. The wrapper resolves endpoints against the page origin, observes XHR events and timer ticks, and requests status every 200 ms. Check the active design before testing. The standalone Classic page sets options directly on its Speedtest instance. The driver records the served `settings.json` as `settingsFile` for comparison and uses the Classic instance to build `overrides`. The worker exposes its effective `settings` after applying browser-specific changes.

For the checked Classic configuration on desktop Chrome, expect five download streams and three upload streams, 20 MiB upload bodies, a 1.06 factor, automatic shortening and 15 s targets with 1.5 s download and 3 s upload grace. The default order after omitting IP lookup is `P_D_U`. Allow about 40 s for a full default run. Controlled runs normally finish within 14 s. The worker checks boundaries on its own timer and uses strict greater-than comparisons, so actual durations can exceed the configured targets.

Use the worker's `upload` and optional `download` for comparisons. `status` retains the original strings and `display` records Classic formatting for the default mode. Each direction under `stats` has an observed peak in-flight XHR count (`peakXHR`), request and response counts, progress bytes, warm-up and measured durations. Upload `blocks` includes the warm-up and final interrupted requests. The observed last timer tick before the first rate approximates the grace reset when bytes have arrived. The final rate tick marks the end. Timer observation uses a monotonic clock while the original worker uses integer wall-clock milliseconds.

LibreSpeed upload bytes come from client progress events. Pending requests may be aborted at normal phase completion. Retain the status counts and check the server logs. An HTTP success alone does not establish how many bytes the server consumed.

### WiFi Test and API comparison

For `wifi1` and `wifiAuto`, check `all8MiBBlob` before admitting a trial to the matched comparison. `blocks` counts measured request bodies by type and byte length. `stats.warmupBlocks` lists earlier requests. If Auto used any other size or type during measurement, keep that run separate. The measured peak count in `stats.peak` covers requests from dispatch through JSON consumption. Confirm that it matches the intended concurrency before comparing to a fixed stream count. The product checks every acknowledgement, and the driver cross-checks total body bytes against throughput and actual elapsed time.

For `fetch` and `xhr`, both loops send binary bodies to `/api/upload`, use a 15 s request timeout and require HTTP 200 with an exact `receivedBytes` match. Each phase finishes its last acknowledgement before proceeding. `warmup` and `stats` contain the two phase records. Compute the final rate from `bytes * 8 / elapsedMs / 1000`. Compare `confirmedAtCutoff` with `confirmedAfterCutoff` and `extraWaitMs` to see how the last full request affects the result.

XHR also records cumulative progress observed by the deadline (`progressAtCutoff`), later progress (`progressAfterCutoff`), the final request's progress at that deadline (`lastProgressAtCutoff`) and its last progress event time from phase start (`lastProgressMs`). Events are sampled by the browser. These counts describe progress visible to the worker and cannot establish the server's byte count at that instant.
