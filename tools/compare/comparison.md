# Browser upload comparison on macOS loopback

**No stable separation.** Over 5 matched rounds on Docker Desktop, the median absolute deviation from each round's TCP receiver rate was **13.40% for WiFi Test** and **9.76% for LibreSpeed**. WiFi Test's paired upload difference relative to LibreSpeed was -3.56%. This comparison measures proximity to TCP throughput. It cannot establish the accuracy of either browser's readings on Wi-Fi.

[Individual observations](trials.csv) · [Reproduction steps](runbook.md) · [Pair calculations](paired.py)

## Matched single-request uploads

The browser used HTTP/1.1 and one 8 MiB POST at a time. Each upload used a 1 s warm-up and a 10 s target. Both factors were 1.00. Each round used its own Docker single-stream iPerf3 receiver rate. Values are decimal Mbps. The last two columns show signed differences from that rate.

| Round | TCP | WiFi Test | LibreSpeed | WiFi Test vs TCP | LibreSpeed vs TCP |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 2561.6 | 2277.6 | 2361.7 | -11.09% | -7.80% |
| 2 | 2572.8 | 2293.7 | 2321.7 | -10.85% | -9.76% |
| 3 | 2653.4 | 2297.8 | 2204.1 | -13.40% | -16.93% |
| 4 | 2552.7 | 2126.0 | 2362.2 | -16.71% | -7.46% |
| 5 | 2546.8 | 2067.2 | 2263.1 | -18.83% | -11.14% |

The absolute deviation ranges were 10.85–18.83% and 7.46–16.93%, respectively. The separation rule requires disjoint ranges. The paired difference in absolute deviations was +3.28 percentage points at the median. This is a small-sample comparison. The rule does not imply statistical significance.

LibreSpeed was closer in four of five rounds. Round 3 reversed the order. The median absolute difference between the two browser rates relative to LibreSpeed was 4.25%. All reported percentage comparisons use the median of within-round ratios or differences. The rates shown in the summary table are separate medians.

The [WiFi Test worker](https://github.com/TerryZhang95/wifi-test-all-in-one/blob/fa609c970186b682a8677094c3bffdaeb922be87/web/src/measure.js) checked the final byte count for every POST, including the last response. Every measured Auto request used an 8 MiB Blob. The [LibreSpeed worker](https://github.com/librespeed/speedtest/blob/8f748db016a370358077269b8b16cae50ea69f04/speedtest_worker.js) accumulated XHR upload progress and stopped pending transfers on a timer. Its HTTP status does not establish the server's received byte count. The actual measurement windows ranged from 10.006 to 10.031 seconds for WiFi Test and 10.000 to 10.201 seconds for LibreSpeed.

## Defaults and deployment

Medians are shown below. Default browser runs retain the actual display, including the 1.06 factor in LibreSpeed Classic and its adaptive duration. WiFi Test uses the raw acknowledged upload. The controlled rows are upload-only.

| Path and client | Upload | Download | Browser wall time |
| --- | ---: | ---: | ---: |
| Native iPerf3, one stream | 9,604.9 | 10,119.8 | — |
| Native iPerf3, three streams | 8,848.4 | — | — |
| Native WiFi Test, default | 4,980.0 | 8,775.0 | 22.04 s |
| Docker iPerf3, one stream | 2,561.6 | 2,524.5 | — |
| Docker iPerf3, three streams | 2,737.9 | — | — |
| Docker WiFi Test, default | 2,196.0 | 2,298.0 | 22.06 s |
| Docker LibreSpeed, default | 2,636.0 | 2,622.0 | 17.20 s |
| Docker WiFi Test, controlled | 2,277.6 | — | 11.05 s |
| Docker LibreSpeed, controlled | 2,321.7 | — | 11.41 s |
| Docker LibreSpeed, controlled, three requests | 2,519.6 | — | 11.41 s |

- WiFi Test's default Docker display differed from LibreSpeed by -17.69% across paired runs. Dividing LibreSpeed's displayed median by 1.06 gives approximately 2,487 Mbps. This arithmetic removes only the multiplier.
- With fixed settings, LibreSpeed's three-request upload changed by +8.82% against its single-request run. Its median paired deviation from three-stream Docker TCP was -7.97%. The default test also changes body size, scheduling and duration. Those effects cannot be added together.
- Single-stream Docker TCP differed from native TCP by -72.93%. The native WiFi Test upload reached 51.88% of native single-stream TCP. The comparison includes virtualization, port forwarding, the server OS and a small iPerf3 version difference. We did not run a native LibreSpeed server. The Docker comparison cannot establish its performance on that faster path.

## Fetch and XHR on the same Go endpoint

An inconsistency in the LibreSpeed progress cross-check prompted this follow-up. No matched browser pair crossed the 10% investigation threshold. In each trial the same Go endpoint confirmed complete 8 MiB requests. Rates include the time spent waiting for the last response.

| Round | Fetch (Mbps) | XHR (Mbps) | Fetch extra wait (ms) | XHR extra wait (ms) | XHR vs Fetch |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 2212.7 | 2260.0 | 8.7 | 7.1 | +2.14% |
| 2 | 2331.7 | 2259.0 | 16.0 | 11.4 | -3.12% |
| 3 | 2337.3 | 2239.6 | 20.7 | 8.2 | -4.18% |

Each of the six trials received confirmation for one final 8 MiB block after the 10 s cutoff. At the cutoff, XHR progress and acknowledged bytes agreed in all three trials. Both counts increased by the same 8 MiB before completion. The median paired difference was -3.12% and the order reversed once. These data give no consistent advantage to switching browser APIs. They also cannot validate byte delivery at the PHP endpoint.

## Validation and sensitivity

The analysis includes 48 valid trials. Two initial single-request LibreSpeed trials failed the observer checks and were retained locally outside the CSV. Each was repeated once with unchanged criteria.

| Round | Initial worker result (Mbps) | Reason for repeating |
| ---: | ---: | --- |
| 3 | 2341.40 | Observed 9.8047 s, below the 9.98 s lower bound |
| 4 | 1809.31 | Recalculated 1805.08 Mbps, a 0.234% discrepancy against a 0.2% tolerance |

Substituting both initial readings for the repeats as a sensitivity check gives a median absolute LibreSpeed deviation of 11.14% and a paired WiFi Test difference of -1.86%. LibreSpeed remains closer in four rounds and the ranges still overlap. The observer and worker use different clocks and can mark the warm-up boundary differently. Neither discrepancy establishes packet loss. All 4,209 upload POST responses found in the local LibreSpeed access log had HTTP status 200. The CSV separately records client aborts at the worker's stop timer.

## What to test next

The larger native gap remains unexplained. First compare one versus three in-flight uploads on the native Go endpoint with identical per-request sizes, timing and server byte confirmations. Then measure how much time is spent waiting between one response and the next request. A native LibreSpeed run with its server configuration recorded would help separate deployment limits from browser behavior. A radio-path comparison would require separate devices.

## Resource observations

For the controlled upload window, the table reports medians of each run's mean browser CPU and sampled process-tree peak RSS sum. Shared pages can be counted multiple times. Docker memory and CPU are sampled container peaks. They exclude the host forwarding process. Socket counts include idle sockets, while the separately verified request concurrency was one, one and three.

| Workload | Chrome CPU | Chrome peak RSS sum (MiB) | Container peak CPU | Container peak memory (MiB) | Median open TCP sockets |
| --- | ---: | ---: | ---: | ---: | ---: |
| WiFi Test | 62.5% | 946 | 21.8% | 19.6 | 2 |
| LibreSpeed | 61.3% | 929 | 12.4% | 38.6 | 1 |
| LibreSpeed ×3 | 61.8% | 990 | 15.0% | 36.3 | 3 |

## Environment and evidence

Apple M5 Pro on AC power, macOS 26.6.2, Chrome 159.0.8154.113, arm64 Docker Desktop 4.99.0 with 15 virtual CPUs and 7.75 GiB. The host client and native iPerf3 server used 3.22.2. The container server used 3.22.1. Both paths used IPv4 loopback. TCP tests excluded one second, measured ten seconds and retained the 128 KiB default write size. The three Docker services shared one bridge with loopback-only published ports. The host ran all clients sequentially. The debugger disconnected before transfers. No radio link was involved.

The application combined the [web source](https://github.com/TerryZhang95/wifi-test-all-in-one/tree/fa609c970186b682a8677094c3bffdaeb922be87/web), [server](https://github.com/TerryZhang95/wifi-test-all-in-one/tree/e5e5a582d7505f936853cbb4304bf77f14e441b4/internal) and [launcher](https://github.com/TerryZhang95/wifi-test-all-in-one/tree/bde1faff0434b63ef36600c629d1774f45fc86b8). The [environment manifest](https://github.com/TerryZhang95/wifi-test-all-in-one/blob/d8aef640757d6dd0020a521f22c6d7ebf05be906/tools/compare/compose.yaml) pins all three images. The [controlled browser driver](https://github.com/TerryZhang95/wifi-test-all-in-one/blob/5557991ce2e2d5de7e47f12de6bb84ae7129b701/tools/compare/browser.js) recorded the effective worker settings and upload progress events. Classic used three staggered upload requests with 20 MiB bodies by default. ISP lookups and telemetry were disabled.
