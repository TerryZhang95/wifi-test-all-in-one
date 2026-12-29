# Adaptive uploads on macOS loopback

The browser now starts with one request and can overlap three uploads on a fast path. On the same Docker bridge, WiFi Test's paired median difference from LibreSpeed was **+3.23%** with matched settings and **-10.86%** on the two default pages. The native application changed by **+13.72%** in upload and **+0.46%** in download against the serial build.

All speeds are decimal Mbps. Each percentage is the median of the ratios calculated within each pair, minus one, expressed as a percentage. The rates shown as medians are computed separately. These local tests contain no wireless hop. They establish neither device-wide equivalence nor Wi-Fi accuracy.

[Native samples](parallel-native.csv) · [Docker samples](parallel-docker.csv) · [Run instructions](runbook.md#parallel-upload-comparison)

## Why overlap requests?

The previous uploader did not start the next POST until it had received and checked the previous response. A single request can leave browser, network and server work waiting on each other. The old Go service also rejected a third simultaneous transfer. A controlled scan changed only the number of in-flight requests. All three configurations used one diagnostic Go build with four shared slots, a reusable 8 MiB Blob, the same Fetch API and complete server acknowledgements. Order rotated across rounds (123, 231, 312).

| In flight | Trials | Median | CPU seconds per Gbit | Extra wait at cutoff (ms) |
| --- | --- | ---: | ---: | ---: |
| 1 | 4,575.9, 4,852.6, 4,898.6 | 4,852.6 | 0.390 | 2.0 |
| 2 | 4,841.0, 5,470.1, 5,263.3 | 5,263.3 | 0.374 | 11.0 |
| 3 | 5,580.0, 5,579.1, 5,535.8 | 5,579.1 | 0.353 | 30.3 |

Three requests improved on one by 14.97% and two by 5.18%. All three comparisons against a single request were positive. The scan supports overlapping work. It cannot isolate individual browser, kernel or server costs.

The [browser](https://github.com/TerryZhang95/wifi-test-all-in-one/blob/388f16341837a3a5c0da7436a87c940c67b88093/web/src/measure.js) requires two consecutive 8 MiB Blob acknowledgements under 100 ms before increasing concurrency. One completion frees one slot. A parallel request over 400 ms returns the run to serial operation with a smaller next block. A fixed block size, missing capability or slow ramp keeps one request in flight. The [server](https://github.com/TerryZhang95/wifi-test-all-in-one/blob/7c42bb6aa15efb0aaccf1d867efa232e284510fd/internal/server/server.go) advertises three, caps total transfers at four and permits up to two downloads. The spare slot is shared across clients.

All warm-up responses must arrive before timing starts. At ten seconds, dispatch stops. Each POST must receive a matching count, and the denominator includes the last response. The application applies no correction factor. Both sides retain the 8 MiB and 15-second per-request limits.

## Default pages on native macOS

| Round | New upload | Serial upload | Difference | New download | Serial download |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 5,038.0 | 4,430.0 | +13.72% | 8,662.0 | 8,695.0 |
| 2 | 5,138.0 | 4,298.0 | +19.54% | 8,701.0 | 8,620.0 |
| 3 | 5,231.0 | 4,893.0 | +6.91% | 8,797.0 | 8,808.0 |
| 4 | 5,012.0 | 4,995.0 | +0.34% | 8,775.0 | 8,735.0 |
| 5 | 5,349.0 | 4,521.0 | +18.31% | 8,662.0 | 8,572.0 |

Upload medians were 5,138.0 and 4,521.0. The first three pairs improved by +13.72%, +19.54%, +6.91%. The median gain was close to the initial baseline range relative to its median, so two extra pairs were included. All five pairs were positive. The median gain cleared 10%, but did not exceed the full five-run baseline spread of 15.42% (range divided by median). This misses the stricter native repeatability target. The feature remains a preview.

The first three rounds include local iPerf3 references. The serial browser reached 45.89% of single-stream TCP. Auto reached 57.53% of three-stream TCP. A substantial difference from native TCP remains.

| Build | Chrome CPU | Go CPU | CPU seconds per Gbit | Chrome RSS sum (MiB) | Go RSS (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| old | 130.1% | 59.9% | 0.420 | 955.7 | 15.1 |
| new | 135.6% | 64.8% | 0.393 | 1,061.0 | 16.8 |

The paired median CPU cost per Gbit fell 6.25%. Sampled Chrome peak RSS rose 2.84% by paired median. CPU figures are medians of trial means. Peak RSS is sampled and summed across Chrome processes, which can double-count shared pages. Samples 13–22 approximate the upload in the full-page workflow. The probe used samples 2–11. A process can use more than one core.

## Matched Docker uploads

The host ran Chrome and the native iPerf3 client. The three container servers shared a bridge with ports published to 127.0.0.1. Both browser runs used 8 MiB HTTP/1.1 bodies, a 1 s warm-up, a 10 s target and a 1.00 multiplier. WiFi Test verified each server acknowledgement. LibreSpeed counted XHR upload progress through its stop timer. Its HTTP endpoint does not confirm the received count. The last column compares WiFi Test to LibreSpeed.

| Round | TCP ×3 | WiFi Test Auto | LibreSpeed ×3 | Difference |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 2,208.2 | 1,835.8 | 1,927.7 | -4.77% |
| 2 | 2,753.2 | 2,471.1 | 2,480.9 | -0.39% |
| 3 | 2,751.0 | 2,519.3 | 2,440.4 | +3.23% |
| 4 | 2,735.0 | 2,174.8 | 2,059.1 | +5.62% |
| 5 | 2,672.5 | 2,448.8 | 2,355.6 | +3.95% |

Medians were 2,735.0 for TCP, 2,448.8 for WiFi Test and 2,355.6 for LibreSpeed. The paired differences from TCP were -10.25% and -11.86%, respectively. The driver independently checked each timed request count, total confirmed bytes and measured duration. The median absolute difference from LibreSpeed was 3.95%. WiFi Test was faster in three pairs and slower in two. Both the raw rates and the deviations from TCP overlapped. This meets the target of being within 5% on the paired median, without establishing a stable winner.

In rounds 1, 4 and 5 the observer also hid the parallel capability from the client. Each fallback ran one request at a time. Compared with those runs, Auto changed by -16.57%, +3.04% and +9.04%. Docker did not show a consistent throughput gain from concurrency. The first round also had a lower TCP reference than the other rounds. All rounds remain in the analysis.

## Default pages on Docker

| Round | WiFi Test upload | LibreSpeed upload | Difference | WiFi Test download | LibreSpeed download |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 2,019.0 | 2,265.0 | -10.86% | 1,621.0 | 2,317.0 |
| 2 | 2,412.0 | 2,686.0 | -10.20% | 2,276.0 | 2,604.0 |
| 3 | 2,297.0 | 2,733.0 | -15.95% | 2,269.0 | 2,464.0 |

Displayed medians were 2,297.0 and 2,686.0 for upload. Classic uses a 1.06 multiplier, 20 MiB upload bodies, staggered starts and adaptive duration. These readings describe the default experience. The default gap exceeded the 10% diagnostic threshold. Dividing only the LibreSpeed display by 1.06 leaves a paired median difference of -5.51%. That calculation cannot correct for timing, concurrency or the different byte accounting.

To check body size alone, the same LibreSpeed driver ran three extra upload-only trials, changing only the 8 MiB setting to 20 MiB. The [paired differences](parallel-blocks.csv) were -2.01%, +19.24% and +1.57%. The inconsistent effect provides little basis for enlarging the application's request limit. The browser did not report the protocol for every resource in these auxiliary trials. All 2,722 upload POST responses recorded by Apache across the experiment used HTTP/1.1 with status 200. The client still stopped pending XHRs at the end of its timed phases.

## Scope and reproduction

Tests ran sequentially on an Apple M5 Pro on AC, macOS 26.6.2 and Chrome 159.0.8154.113, using fresh headless profiles. The debugger disconnected during measurements. Native iPerf3 was 3.22.2 and the pinned container ran 3.22.1. Docker Desktop used arm64 images, 15 virtual CPUs and 7.75 GiB of memory. The [original comparison](comparison.md) records the serial application inputs and the image references. Absolute loopback rates vary across sessions, so compare within a round.

The native serial application used the upload body from [#14](https://github.com/TerryZhang95/wifi-test-all-in-one/pull/14). The candidate combines [#18](https://github.com/TerryZhang95/wifi-test-all-in-one/pull/18) and [#19](https://github.com/TerryZhang95/wifi-test-all-in-one/pull/19). The first three native pairs used the same upload scheduling code before the final empty-result guard. The guard rejects a phase that ends with no measurable transfer. The final browser and server were used for Docker and the two additional native pairs. No native PHP server, Windows installation or physical Wi-Fi test was included.

## Acceptance checks

The application passed all 24 JavaScript tests, the Go race checks for both command-line and desktop builds, Go vet and Windows cross-vet. The browser checks covered cancellation, immediate retry, simulated page hiding, fixed 16 KiB and 1 MiB uploads, and recovery from HTTP 429 with all slots occupied. An additional detached run cancelled during full-size uploads and observed no further uploads while idle. Retry completed with 875 confirmed 8 MiB requests across three connections and no request errors.

The local preview packages passed SHA-256 checks. The extracted macOS app passed ad hoc signature and universal architecture verification. The Windows archive contained the x64 executable and uninstaller. Neither package is publisher-signed. No installer was run.
