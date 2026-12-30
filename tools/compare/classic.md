# Classic upload comparison (archived)

The Classic Go adapter and its runner were retired after this experiment. The links to the method and code below point to the original revision.

On this Mac, switching to the Classic client and adapting the Go endpoints **did not improve the typical upload result**. WiFi Test's existing page measured 2.90% below Classic on PHP in the median paired comparison. Running Classic itself on Go measured 5.71% below PHP. One slow Go trial affected the magnitude of the gap. Even when that round is set aside for a sensitivity check, both comparisons are about 3% below PHP.

[All trial results](classic.csv) · [Original method and field definitions](https://github.com/TerryZhang95/wifi-test-all-in-one/blob/d327100622095112fd7234e965c3d7a9e0b5f368/tools/compare/classic-run.md) · [Earlier tests](parallel.md)

## Six rounds on the Docker bridge

Each browser ran once in each round. The order rotated through all six permutations. Rates are decimal Mbps. Each percentage compares a candidate with PHP within the same round. The last row gives the median of each column independently.

| Round | WiFi Test up | Classic on Go up | Classic on PHP up | WiFi Test vs PHP | Classic on Go vs PHP |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 2,172 | 2,219.30 | 2,238.80 | −2.98% | −0.87% |
| 2 | 2,310 | 2,203.20 | 2,405.76 | −3.98% | −8.42% |
| 3 | 2,215 | 2,055.03 | 2,320.67 | −4.55% | −11.45% |
| 4 | 2,216 | 994.41 | 2,280.17 | −2.81% | −56.39% |
| 5 | 2,461 | 2,433.86 | 2,509.15 | −1.92% | −3.00% |
| 6 | 2,235 | 2,312.57 | 2,084.35 | +7.23% | +10.95% |
| Median | 2,225.50 | 2,211.25 | 2,300.42 | −2.90% | −5.71% |

Classic on Go trailed WiFi Test itself by 2.86% in the paired median. The median absolute difference between the two Classic arms was 9.68% on upload. The observations vary too much to claim a reproducible backend advantage or equivalence.

On download, the respective medians were 2,160.50, 2,222.69 and 2,332.75 Mbps. The paired differences from PHP were −8.30% for WiFi Test and +0.48% for Classic on Go. The latter hides a 10.52% median absolute difference. The download handler and client both changed, so the results cannot establish the effect of stream count alone.

## Where time went

- All six Go trials reached three overlapping upload handlers 590–598 ms after the first POST. Handler overlap reached three for 89.0–89.7% of the upload span, including the staggered start. There were just 3–4 ms per trial with no upload in the handler.
- The Go logs recorded 605 complete uploads and 9 partial requests. All partial requests ended within 11 ms of their phase's last upload, consistent with the Worker aborting in-flight requests at the cutoff. No mid-phase failures or capacity rejections appeared. Apache logged 679 upload responses with status 200. Its access log cannot establish receipt of each payload byte.
- Round 4 reached three streams in 596 ms and had three handlers outstanding for 89.7% of the phase. Ten completed requests took at least 500 ms. The longest took 1,588 ms, compared with a maximum of 365 ms across the other five rounds. The stall occurred with requests in progress, after startup.
- Go read 1.436 GB in 8.457 seconds that round, about 1,358 Mbps including warm-up. The Worker reported 994 Mbps over the shorter measured window. The slowdown was visible in server reads as well. Those two rates cover different intervals and cannot be subtracted to estimate measurement error.
- A spot check just after the slow run found background compilation on the Mac. No synchronized host profile is available for that interval. The measurements cannot distinguish host contention, Docker forwarding, Chrome scheduling and Go socket reads. Omitting round 4 changes the paired upload differences to −2.98% and −3.00%. All six remain in the primary results.

## TCP reference and follow-up

After the browser rounds, three iPerf3 uploads used the same Docker bridge and three TCP streams. Each omitted the first second and measured ten seconds. Receiver rates were 2,465, 2,730 and 2,540 Mbps. Relative to the 2,540 Mbps median, the browser upload medians were 12.4% lower for WiFi Test, 12.9% lower for Classic on Go and 9.4% lower for Classic on PHP. These comparisons use separate batches. TCP provides context for the local path and cannot calibrate individual browser trials.

Two additional pairs checked for another stall. They ran after the TCP tests and local validation and are excluded from the six-round medians.

| Order | Classic on Go up | Classic on PHP up | Difference | Longest complete Go POST |
| --- | ---: | ---: | ---: | ---: |
| Go then PHP | 2,182.02 | 2,412.40 | −9.55% | 384 ms |
| PHP then Go | 2,482.93 | 2,407.75 | +3.12% | 292 ms |

The large stall did not recur, but the relative ordering changed. The evidence favors keeping WiFi Test's server-confirmed accounting and its current startup policy. The Classic client removes differences in browser scheduling between the two backends. It also changes the measurement window, payload size and accounting compared with the product. This experiment cannot assign a separate speed gain to any of those changes.

The PHP endpoint sets response headers without reporting a byte count. The Go handler reads and checks each body before responding, even with the adapter hiding the acknowledgement. The next diagnostic would timestamp body reads and response completion on the same host while sampling the forwarding process. That would help separate transport stalls from processing time after the final byte.

## What changed

Two arms executed the same Classic page, JavaScript controller and [upstream Worker](https://github.com/librespeed/speedtest/blob/8f748db016a370358077269b8b16cae50ea69f04/speedtest_worker.js). All three files matched byte for byte. Both pages ran on the local network with telemetry and external ISP queries disabled. The driver set `overheadCompensationFactor` to `1` before clicking Start. The results use the Worker's actual readings. No displayed speed was scaled after the run.

| Behavior | WiFi Test default | Both Classic arms on desktop Chrome |
| --- | --- | --- |
| Sequence | Latency, download, upload | Local IP, 10 pings, 1 s pause, download, 1 s pause, upload |
| Download | Single Fetch stream | Five XHR streams, 100 MiB responses |
| Upload | Fetch from 64 KiB up to 8 MiB, adaptive 1–3 requests | Three XHR streams, reusable 20 MiB Blob |
| Start | Increase after fast responses | Stagger new streams by 300 ms |
| Warm-up | 1 s per direction, drain pending uploads | 1.5 s down and 3 s up, reset counters while streams run |
| Duration | 10 s per direction | 15 s target with automatic shortening and 200 ms updates |
| Upload accounting | Validate each Go response and include the final wait | Count browser progress and abort remaining requests at cutoff |

Classic on PHP used the pinned [Apache/PHP image](compose.yaml). Classic on Go used the [adapter](https://github.com/TerryZhang95/wifi-test-all-in-one/blob/d327100622095112fd7234e965c3d7a9e0b5f368/tools/compare/classicgo/README.md) around the production upload handler, with the body limit raised for this benchmark, compatible request headers and empty success responses. It also used a separate download handler matching Classic's finite responses. Neither the adapter nor the Classic files ship in the application. The production upload limit remains 8 MiB.

## Scope

The host was an Apple M5 Pro on AC running macOS 26.6.2 and Chrome 159.0.8154.113. Docker Engine 29.9.3 used arm64 images, 15 virtual CPUs and 7.75 GiB RAM. All clients ran on macOS and contacted loopback ports forwarded to the same Docker bridge. No wireless hop was involved. Browser trials used a fresh profile each time and ran sequentially. The debugger disconnected before each start. A paired difference is the median of six within-round percentages, computed as 100 × (candidate / reference − 1). This can differ from dividing the two column medians.

The [product build](https://github.com/TerryZhang95/wifi-test-all-in-one/tree/a89d8318348e2729bd753a91d6ff881f97ba8dbe) had binary SHA-256 `3379a8cb87878ff663544805a2cd23d035fe57992d028ccdabd1805db0fbaadc`. The [Go comparison build](https://github.com/TerryZhang95/wifi-test-all-in-one/tree/a8b948d91bc306e88476df6c5a0a3298964279f9/tools/compare/classicgo) had SHA-256 `da8dfeea74444e2e7b092bd7d54e83b0c400f4cb7abd6c56cee5b58c0c55baf7`. The [runner](https://github.com/TerryZhang95/wifi-test-all-in-one/blob/d327100622095112fd7234e965c3d7a9e0b5f368/tools/compare/classic.py) recorded the three browser asset hashes.
