# Native iPerf3 on Apple Silicon

The [Mac app](../README.md#run-a-native-test) opens with no active listeners. Click **Start dashboard** to open the local controls. The dashboard can run one client and one server at the same time. The Go host starts the bundled binary with argument arrays and tracks each role independently. Native test payloads flow between the iPerf3 endpoints. The page receives status and results.

## Check an installed or extracted build

Use a trusted [app bundle](../packaging/README.md). For a local self-test, choose **Server** and verify that the status shows **Ready to listen**. Select **This device only (Loopback)** and click **Start server**. Switch to **Client**, click **Use** next to the listener and then **Start test**. The server remains available for another test. Stop the listener when finished.

To check discovery of a separately managed server, run the bundled server from Terminal on an unused loopback port. Leave the dashboard in **Client** mode.

```sh
app="/Applications/WiFi Test.app"
"$app/Contents/MacOS/iperf3" -s -B 127.0.0.1 -p 15201
```

On that Mac, wait for `127.0.0.1:15201` under **External iPerf3 on this Mac** or click **Refresh**. Click **Use** and verify the address and port. This reads the macOS listening sockets without sending traffic or requiring Bonjour. It does not start a test. Start a test, reopen the dashboard during a transfer and check the download and upload results. Cancel a second test, then repeat it. Stop the Terminal server with Ctrl+C. For the other role, choose **Server**, select loopback and port 15201, then click **Start server**. In Terminal, use the same port. Set the path again if you opened a new shell.

```sh
app="/Applications/WiFi Test.app"
"$app/Contents/MacOS/iperf3" -c 127.0.0.1 -p 15201 -P 1 -O 1 -t 10 -J
"$app/Contents/MacOS/iperf3" -c 127.0.0.1 -p 15201 -P 1 -O 1 -t 10 -R -J
```

The first command uploads, the second downloads. Compare the receiver summary for each direction. To repeat with UDP, add `-u -b 10M -l 1200` to each CLI client command. When the app is the client, select **UDP** and set the target to 10 Mbps in **UDP settings**. The server accepts either protocol. The listener is a standard iPerf3 server. Its protocol options also depend on the external client. Avoid untrusted networks and close the server after use. A local check tests software behavior only. Wi-Fi performance requires measurements between separate devices.

## Control boundary

See the [architecture guide](architecture.md) for the relationship between the two listeners and the iPerf3 data path.

The local HTTP server listens on IPv4 loopback, normally at `http://127.0.0.1:17865/native`. If the port is busy the app chooses an available local port. Saved profiles and test files are shared across local dashboard sessions. The browser quick test uses a different listener with only the [HTTP transfer API](api.md). Stop one mode before starting the other.

The bundled WiFiTest executable prints its build number with `--version` and source commit with `--revision` without opening a window. For diagnostics, launch the app executable with `--no-browser` to suppress automatic tab opening when you start the dashboard or sharing. **Open browser** still works. Use `--native-control` to print the local URL in Terminal without opening a window. Stop the latter with Ctrl+C. A missing engine disables native tests.

| Local request | Behavior |
| --- | --- |
| GET `/api/native/info` | Read the app and engine versions, revision, local interfaces, roles, availability and session token. |
| GET `/api/native/status?role=client` or `?role=server` | Get a role snapshot. Without a role, return the most recently started task. |
| GET `/api/native/local-servers` | Return a `servers` array of local iPerf3 listeners with `address` and `port`. Wildcard listeners appear as `127.0.0.1`. |
| GET `/api/native/profiles` | List saved client profiles. |
| POST `/api/native/save-profile` | Send `name` and a nested client `spec`. Include the current `id` to replace a profile. Use the new ID returned in `profiles` for subsequent edits. |
| POST `/api/native/delete-profile` | Remove one profile by ID. |
| GET `/api/native/templates` | List up to 12 templates under the same `profiles` response key. |
| POST `/api/native/save-template`, `/api/native/delete-template` | Same payloads as profiles. Pass the latest ID for rename, overwrite or delete. |
| POST `/api/native/start` | Submit a server or client spec and receive the starting snapshot. A conflicting task in the same role returns 409. |
| POST `/api/native/cancel` | Submit the current task ID as `{"id":"…"}`. The host waits for process exit. A stale ID returns 409. |
| GET `/api/native/network?address=…` | Preview the route to a directly connected IPv4 target. Without a target, read available radio metrics. |
| POST `/api/native/browse` | Start or stop optional Bonjour browsing with `{"enabled":true}` or `{"enabled":false}`. |
| GET `/api/native/peers` | Return eligible discovered peers while browsing. Polling keeps the subscription open. After one idle minute it is released. |
| GET `/api/native/history` | Return up to 10 saved tasks in `records`, newest first. Optional fields include the `next` cursor for `?before=…` and a `skipped` count for unusable records. |
| POST `/api/native/reveal` | Reveal one managed result in Finder by task ID. |
| POST `/api/native/delete` | Move one managed result to Trash by task ID. Neither endpoint accepts paths. |

Use the exact loopback host and port returned by the launcher. Every native API route except `GET /api/native/info` requires the `token` from that response in `X-WiFi-Token`. POST requests require a matching HTTP `Origin` and one `application/json` object of at most 2,048 bytes. The host rejects unknown fields. Restarting the dashboard rotates the token. The host keeps the token out of test history. These checks limit browser access and do not isolate the dashboard from other software running locally.

## Starting and tracking a task

For a local self-test, submit the following JSON bodies to `POST /api/native/start` in order. Use an available port on this Mac. Wait until `GET /api/native/status?role=server` reports `"phase": "listening"` before submitting the client request.

```json
{"role":"server","address":"127.0.0.1","port":15201}
```

```json
{"role":"client","address":"127.0.0.1","port":15201,"protocol":"tcp","direction":"both","streams":1,"duration":10,"warmup":1,"runs":1,"latency":true}
```

A successful start accepts the task. Poll `status` for that role and track `id` and `seq`. A later bind or connection failure appears in the snapshot as `"phase": "error"` with an `error` message. After the client reaches `complete`, `error` or `cancelled`, send the server task ID to `POST /api/native/cancel` to close the listener.

For rejected requests to these routes, the API returns a non-2xx status and a JSON `error` field. Check the request for 400, refresh the dashboard session for 403, and re-read the relevant state for 409. A missing engine or unavailable local socket inspection can return 503. If a command loses its response, read the role snapshot before retrying.

## Test options and local data

Selecting **Server** only opens its settings. Click **Start server** to start the bundled listener. Repeating a start for the same active server configuration, including the advertisement setting, returns the existing task. Switching views keeps both roles active. A local transfer protects its own listener against cancellation until that transfer ends. Stopping the dashboard closes both managed roles. A separately started iPerf3 process is never taken over or terminated. Changing the listening address or port requires stopping the current listener first.

On macOS, the host checks the local process and TCP listening socket with the system `lsof` command. Clicking **Start test** checks a local target before optional latency sampling. For another Mac the requested test uses iPerf3’s own control handshake, including for UDP. An extra TCP probe could consume a one-off server’s only connection.

Server requests use `role`, `address` and `port`. Choose an address from `info.addresses` and a port from 1024 to 65535. Optional `advertise: true` registers a random service alias, protocol version, address and port under `_wifitest._tcp` on the chosen LAN interface. The advertisement expires when the listener stops or the interface loses its address. Bonjour is disabled by default. If local network access was denied, review the system privacy settings. Entering an IP cannot override a system denial.

Client requests add `direction`, `streams`, `duration`, `warmup`, `runs`, `protocol` (tcp or udp), `latency` and an optional `note` up to 240 characters. UDP requires an integer `bitrate` in Mbps. Older clients that omit the protocol or the latency flag use TCP or disable probes respectively. The host checks the target against current interfaces at launch. See [engine behavior and limits](../internal/iperf/README.md).

Each protocol keeps its own applied settings while the page is open. The UDP form starts at 100 Mbps and the TCP form at one stream. Both default to one run, ten measured seconds per direction, one second of warm-up, and latency measurement enabled. The native chart opens in Comparison mode. Switch to Timeline to see all directions and rounds in chronological order.

A running, app-managed LAN server shows an offline QR code while its address is available. Opening `wifitest://connect?host=192.168.1.50&port=5201` in the installed client sets the address and port only. Check the destination before starting. The link supplies no credentials or proof of server identity.

**Save profile** stores up to three named client configurations in `~/Library/Application Support/WiFi Test/Profiles.json`. Use a unique, case-insensitive name of up to 40 characters. Each profile stores the selected protocol and its applied settings, port and optional address. Notes are excluded. Applying a profile with a blank address keeps the address in the form. No profile is applied automatically. Use **Save profile** or **Manage profiles** to replace or delete an existing entry.

**Templates** keeps up to 12 more settings in a separate `Templates.json`. The three original profiles remain readable by older builds. **Use these settings** in a history detail restores the test parameters without copying notes or starting a transfer.

The browser polls each task snapshot and redraws its measured intervals on refresh. The host collects wireless samples during the test even when the tab closes. Raw timestamped readings live in `wifiSamples`. The optional `wifiReport` contains distinct PHY, band, channel and width values and per-metric sample counts, minima, averages and maxima for RSSI, noise, SNR and transmit rate. Missing readings are excluded. These values describe the Mac’s radio, including on loopback and Ethernet. The path is recorded separately. A route change suppresses RTT comparisons. Local self-tests are marked separately. Idle and loaded RTTs are medians of replies from the same endpoint. The HTTP guest service cannot use these controls.

## Result files

When a client task ends, the host writes one schema 1 JSON file under `~/Library/Application Support/WiFi Test/Results/`. A task includes all its rounds. Server sessions do not create client records.

| Fields | Interpretation |
| --- | --- |
| `id`, `spec`, `phase`, `note` | Task ID, accepted settings including the target, outcome and user note. |
| `version`, `revision`, `engineVersion`, `startedAt`, `savedAt`, `fileName` | Build identity, times and managed filename. |
| `path`, `selfTest`, `localAddress`, `pathChanged` | Route classification and available source information. Check these before comparing runs. |
| `samples`, `results` | Interval rates and final receiver summaries by run and direction. A failed task can retain earlier successful directions. |
| `idleMs`, `results[].loadedMs` | Optional ICMP round-trip times in milliseconds. Missing values indicate unavailable measurements. |
| `wifiSamples`, `wifiReport` | Available local radio observations and summary statistics. |

Review the target address, note and radio details before sharing a JSON file.

History includes completed, failed and cancelled tasks. Save time appears in local time to the second. New files use local save time in `WiFi-Test-YYYYMMDD-HHMMSS.json`. A name collision adds a numeric suffix starting at `-2` before the extension. The record keeps its unique ID and precise timestamp. History sorts by that timestamp and reads existing UTC filenames without renaming them. JSON and CSV downloads use the shorter naming format. Records persist across restarts and port changes. If saving fails, export a copy from the dashboard before starting another test. Browser quick tests have no entry in this history.

The host reads regular files up to 512 KiB, checks the schema and filename against the record, and skips ambiguous duplicate IDs. History uses the last visible record ID as the next page cursor. If the cursor disappears, restart from the first page. The history endpoint filters before pagination. It accepts RFC 3339 `from` (inclusive) and `to` (exclusive) saved times, exact IPv4 `address`, `protocol` (tcp or udp), `phase` (complete, cancelled or error) and a case-insensitive `note` substring. The UI converts inclusive local dates to those bounds. Changing filters clears the deletion selection. Bulk selection can include the current page or all matching pages. The browser snapshots the selected IDs and uses the existing authenticated delete request for each after one confirmation. Comparison uses a separate selection of two to four records. See the [macOS client test plan](mac-client-test-plan.md) for coverage.

## Time-aligned measurements

New schema 1 client snapshots set `timeline` to true. Each throughput interval in `samples` keeps iPerf3’s original relative `start` and `end` in seconds, plus `startAt` and `endAt` on the Mac’s clock. The host anchors each direction separately using local receipt of the engine start or warm-up completion event. These timestamps estimate the interval boundaries. Process scheduling and macOS radio updates limit the timing accuracy. Each `wifiSamples` entry carries its own `at`, `run`, `direction` and `phase`.

**Comparison** aligns the measured seconds of one run. Only a running observation in the same run and direction with `startAt ≤ at < endAt` can be paired. Ambiguous overlaps stay unpaired. The cursor uses the closest observation inside that interval. Missing readings stay blank. **Timeline** includes independent observations outside measured traffic. Older results without absolute interval timestamps keep their throughput chart and separate radio readings.

In **Test history → View**, choose **Export JSON** for the entire result or **Export CSV** for raw data. CSV uses UTF-8, comma separators and RFC 3339 timestamps with a time zone. Each row contains one pairing or an unpaired measurement. Repeated `interval_id` values indicate multiple radio readings within the same throughput interval. Count that interval once when computing rate statistics. Both `interval_id` and `wifi_id` are one-based indices into the corresponding JSON arrays. Empty fields indicate unavailable data. Read `sender` to distinguish the sending side from the receiving side. The CSV excludes the note and endpoint address.

See [wireless sample alignment](mac-wifi-timeline.md) for examples and checks.
