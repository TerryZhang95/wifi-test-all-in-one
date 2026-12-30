# Native iPerf3 on Apple Silicon

The [Mac app](../README.md#run-a-native-test) opens with no active listeners. Click **Start dashboard** to open the local controls. The dashboard can run one client and one server at the same time. The Go host starts the bundled binary with argument arrays and tracks each role independently. Native test payloads flow between the iPerf3 endpoints. The page receives status and results.

## Check an installed or extracted build

Use a trusted [app bundle](../packaging/README.md). For a local self-test, choose **Server** and verify that the status shows **Ready to listen**. Select **This Mac only (Loopback)** and click **Start server**. Switch to **Client**, click **Use** next to the listener and then **Start test**. The server remains available for another test. Stop the listener when finished.

To check discovery of a separately managed server, run the bundled server from Terminal on an unused loopback port. Leave the dashboard in **Client** mode.

```sh
app="/Applications/WiFi Test.app"
"$app/Contents/MacOS/iperf3" -s -B 127.0.0.1 -p 15201
```

In Client, wait for `127.0.0.1:15201` under **External iPerf3 on this Mac** or click **Refresh**. Click **Use** and verify the address and port. This reads the macOS listening sockets without sending traffic or requiring Bonjour. It does not start a test. Start a test, reopen the dashboard during a transfer and check the download and upload results. Cancel a second test, then repeat it. Stop the Terminal server with Ctrl+C. For the other role, choose **Server**, select loopback and port 15201, then click **Start server**. Start a CLI client with the same port.

```sh
"$app/Contents/MacOS/iperf3" -c 127.0.0.1 -p 15201 -P 1 -O 1 -t 10 -J
"$app/Contents/MacOS/iperf3" -c 127.0.0.1 -p 15201 -P 1 -O 1 -t 10 -R -J
```

The first command uploads, the second downloads. Compare the receiver summary for each direction. For UDP add `-u -b 10M -l 1200` to each command and select UDP at 10 Mbps in the app. The listener is a standard iPerf3 server. Its protocol options also depend on the external client. Avoid untrusted networks and close the server after use. A local check tests software behavior only. Wi-Fi performance requires measurements between separate devices.

## Control boundary

The dashboard listens on IPv4 loopback, normally at `http://127.0.0.1:17865/native`. If the port is busy the app chooses an available local port. Saved profiles and test files are shared across local dashboard sessions. The browser quick test uses a different listener with only the [HTTP transfer API](api.md). Stop one mode before starting the other.

The bundled WiFiTest executable prints its build number with `--version` and source commit with `--revision` without opening a window. For diagnostics, launch the app executable with `--no-browser` to suppress automatic tab opening when you start the dashboard or sharing. **Open browser** still works. Use `--native-control` to print the local URL in Terminal without opening a window. Stop the latter with Ctrl+C. A missing engine disables native tests.

| Local request | Behavior |
| --- | --- |
| GET `/api/native/info` | Read the app and engine versions, revision, local interfaces, roles, availability and session token. |
| GET `/api/native/status?role=client` or `?role=server` | Get a role snapshot. Without a role, return the most recently started task. |
| GET `/api/native/profiles` | List saved client profiles. |
| POST `/api/native/save-profile` | Supply a name and client spec. Include the current ID to replace a profile. |
| POST `/api/native/delete-profile` | Remove one profile by ID. |
| POST `/api/native/start` | Submit a server or client spec and receive the starting snapshot. A conflicting task in the same role returns 409. |
| POST `/api/native/cancel` | Submit the current task ID as `{"id":"…"}`. The host waits for process exit. A stale ID returns 409. |
| GET `/api/native/network?address=…` | Preview the route to a directly connected IPv4 target. Without a target, read available radio metrics. |
| POST `/api/native/browse` | Start or stop optional Bonjour browsing with `{"enabled":true}` or `{"enabled":false}`. |
| GET `/api/native/peers` | Return eligible discovered peers while browsing. Polling keeps the subscription open. After one idle minute it is released. |
| GET `/api/native/history` | Return up to 10 saved tasks per page, newest first, an optional `next` cursor for `?before=…`, and the number of skipped unreadable records. |
| POST `/api/native/reveal` | Reveal one managed result in Finder by task ID. |
| POST `/api/native/delete` | Move one managed result to Trash by task ID. Neither endpoint accepts paths. |

Use the exact dashboard host. All requests after info require the session token in `X-WiFi-Token`. POST requests require a matching Origin and a JSON body of at most 2048 bytes. The token changes on restart. No credentials are stored in test history. These checks limit browser access and do not isolate the dashboard from other software running locally.

## Test options and local data

Selecting **Server** only opens its settings. Click **Start server** to start the bundled listener. Duplicate starts for the same active configuration return the same task. Switching views keeps both roles active. A local transfer protects its own listener against cancellation until that transfer ends. Stopping the dashboard closes both managed roles. A separately started iPerf3 process is never taken over or terminated. Changing the listening address or port requires stopping the current listener first.

On macOS, the host checks the local process and TCP listening socket with the system `lsof` command. Clicking **Start test** checks a local target before optional latency sampling. For another Mac the requested test uses iPerf3’s own control handshake, including for UDP. An extra TCP probe could consume a one-off server’s only connection.

Server requests use `role`, `address` and `port`. Optional `advertise: true` registers a random service alias, protocol version, address and port under `_wifitest._tcp` on the chosen LAN interface. The advertisement expires when the listener stops or the interface loses its address. Bonjour is disabled by default. If local network access was denied, review the system privacy settings. Entering an IP cannot override a system denial.

Client requests add `direction`, `streams`, `duration`, `warmup`, `runs`, `protocol` (tcp or udp), `latency` and an optional `note` up to 240 characters. UDP requires an integer `bitrate` in Mbps. Older clients that omit the protocol or the latency flag use TCP or disable probes respectively. The host checks the target against current interfaces at launch. See [engine behavior and limits](../internal/iperf/README.md).

Each protocol keeps its own applied settings while the page is open. The UDP form starts at 100 Mbps and the TCP form at one stream. Both default to one run, ten measured seconds per direction, one second of warm-up, and latency measurement enabled. The native chart opens in Comparison mode. Switch to Timeline to see all directions and rounds in chronological order.

**Save profile** stores up to three named client configurations in `~/Library/Application Support/WiFi Test/Profiles.json`. Each stores the selected protocol and its applied settings, port and optional address. Notes are excluded. Applying a profile with a blank address keeps the address in the form. No profile is applied automatically. Use **Save profile** or **Manage profiles** to replace or delete an existing entry.

The browser polls each task snapshot and redraws its measured intervals on refresh. The host collects wireless samples during the test even when the tab closes. Raw timestamped readings live in `wifiSamples`. The optional `wifiReport` contains distinct PHY, band, channel and width values and per-metric sample counts, minima, averages and maxima for RSSI, noise, SNR and transmit rate. Missing readings are excluded. These values describe the Mac’s radio, including on loopback and Ethernet. The path is recorded separately. A route change suppresses RTT comparisons. Local self-tests are marked separately. Idle and loaded RTTs are medians of replies from the same endpoint. The HTTP guest service cannot use these controls.

A terminal client task writes one schema 1 JSON file including all rounds, saved time, build, note, addresses and available statistics. History includes completed, failed and cancelled tasks. Save time appears in local time to the second. New files use local save time in `WiFi-Test-YYYYMMDD-HHMMSS.json`. A name collision adds a numeric suffix starting at `-2` before the extension. The record keeps its unique ID and precise timestamp. History sorts by that timestamp and reads existing UTC filenames without renaming them. JSON and CSV downloads use the shorter naming format. Records persist across restarts and port changes. If saving fails, export a copy from the dashboard before starting another test. Old browser-only history is not automatically imported.

History uses the last visible record ID as the next page cursor. Bulk selection can include the current page or all pages. The browser snapshots the selected IDs and uses the existing authenticated delete request for each after one confirmation. Comparison uses a separate selection of two to four records. See the [macOS client test plan](mac-client-test-plan.md) for coverage.

## Time-aligned measurements

New schema 1 client snapshots set `timeline` to true. Each throughput interval in `samples` keeps iPerf3’s original relative `start` and `end` in seconds, plus `startAt` and `endAt` on the Mac’s clock. The host anchors each direction separately using local receipt of the engine start or warm-up completion event. These timestamps estimate the interval boundaries. Process scheduling and macOS radio updates limit the timing accuracy. Each `wifiSamples` entry carries its own `at`, `run`, `direction` and `phase`.

**Comparison** aligns the measured seconds of one run. Only a running observation in the same run and direction with `startAt ≤ at < endAt` can be paired. The cursor uses the closest observation inside that interval. Missing readings stay blank. **Timeline** includes independent observations outside measured traffic. Older results without absolute interval timestamps keep their throughput chart and separate radio readings.

In **Test history → View**, choose **Export JSON** for the entire result or **Export CSV** for raw data. CSV uses UTF-8, comma separators and RFC 3339 timestamps with a time zone. Each row contains one pairing or an unpaired measurement. Repeated `interval_id` values indicate multiple radio readings within the same throughput interval. Count that interval once when computing rate statistics. Both `interval_id` and `wifi_id` are one-based indices into the corresponding JSON arrays. Empty fields indicate unavailable data. Read `sender` to distinguish the sending side from the receiving side. The CSV excludes the note and endpoint address.

See the [macOS wireless measurement test plan](mac-wifi-timeline.md) for coverage.
