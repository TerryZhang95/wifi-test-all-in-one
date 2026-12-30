# Native iPerf3 on Apple Silicon

The [Mac app](../README.md#run-a-native-test) starts one local dashboard and at most one iPerf3 process at a time. The Go host starts the bundled binary with argument arrays and tracks one client sequence or persistent server. Native test payloads flow between the iPerf3 endpoints. The page receives status and results.

## Check an installed or extracted build

Use a trusted [app bundle](../packaging/README.md). For a local self-test, run the bundled server from Terminal on an unused loopback port. Leave the dashboard in **Client** mode.

```sh
app="/Applications/WiFi Test.app"
"$app/Contents/MacOS/iperf3" -s -B 127.0.0.1 -p 15201
```

In Client, wait for `127.0.0.1:15201` under **iPerf3 listening on this Mac** or click **Refresh**. Click **Use** and verify the address and port. This reads the macOS listening sockets without sending traffic or requiring Bonjour. It does not start a test. Start a test, reopen the dashboard during a transfer and check the download and upload results. Cancel a second test, then repeat it. Stop the Terminal server with Ctrl+C. For the other role, check the displayed interface before clicking **Server**. The listener starts immediately. On a trusted network, choose **Stop server** to edit the interface and port, select loopback and port 15201, then click **Start server**. Start a CLI client with the same port.

```sh
"$app/Contents/MacOS/iperf3" -c 127.0.0.1 -p 15201 -P 1 -O 1 -t 10 -J
"$app/Contents/MacOS/iperf3" -c 127.0.0.1 -p 15201 -P 1 -O 1 -t 10 -R -J
```

The first command uploads, the second downloads. Compare the receiver summary for each direction. For UDP add `-u -b 10M -l 1200` to each command and select UDP at 10 Mbps in the app. The listener is a standard iPerf3 server. Its protocol options also depend on the external client. Avoid untrusted networks and close the server after use. A local check tests software behavior only. Wi-Fi performance requires measurements between separate devices.

## Control boundary

The dashboard listens on IPv4 loopback, normally at `http://127.0.0.1:17865/native`. If the port is busy the app chooses an available local port. Browser preferences are separate for each port. Saved test files are shared across local dashboard sessions. The browser quick test uses a different listener with only the [HTTP transfer API](api.md). Stop one mode before starting the other.

The bundled WiFiTest executable prints its build number with `--version` and source commit with `--revision` without opening a window. For diagnostics, launch the app executable with `--no-browser` to keep the Mac window without opening a tab automatically. Use `--native-control` to print the local URL in Terminal without opening a window. Stop the latter with Ctrl+C. A missing engine disables native tests.

| Local request | Behavior |
| --- | --- |
| GET `/api/native/info` | Read the app and engine versions, revision, local interfaces, roles, availability and session token. |
| GET `/api/native/status` | Get the current task ID, sequence, spec, phase, elapsed seconds, progress, peer, receiver results, self-test flag and error. |
| POST `/api/native/start` | Submit a server or client spec and receive the starting snapshot. An active task returns 409. |
| POST `/api/native/cancel` | Submit the current task ID as `{"id":"…"}`. The host waits for process exit. A stale ID returns 409. |
| GET `/api/native/network?address=…` | Preview the route to a directly connected IPv4 target. Without a target, read available radio metrics. |
| POST `/api/native/browse` | Start or stop optional Bonjour browsing with `{"enabled":true}` or `{"enabled":false}`. |
| GET `/api/native/peers` | Return eligible discovered peers while browsing. Polling keeps the subscription open. After one idle minute it is released. |
| GET `/api/native/history` | Return up to 10 saved tasks per page, newest first, an optional `next` cursor for `?before=…`, and the number of skipped unreadable records. |
| POST `/api/native/reveal` | Reveal one managed result in Finder by task ID. |
| POST `/api/native/delete` | Move one managed result to Trash by task ID. Neither endpoint accepts paths. |

Use the exact dashboard host. All requests after info require the session token in `X-WiFi-Token`. POST requests require a matching Origin and a JSON body of at most 2048 bytes. The token changes on restart. No credentials are stored in test history. These checks limit browser access and do not isolate the dashboard from other software running locally.

## Test options and local data

Clicking **Server** starts the bundled listener. Duplicate starts for the same active configuration return the same task. Switching to **Client** waits for that listener to stop. A separately started iPerf3 process is never taken over or terminated. Changing the listening address or port requires stopping the current listener first.

On macOS, the host checks the local process and TCP listening socket with the system `lsof` command. Clicking **Start test** checks a local target before optional latency sampling. For another Mac the requested test uses iPerf3’s own control handshake, including for UDP. An extra TCP probe could consume a one-off server’s only connection.

Server requests use `role`, `address` and `port`. Optional `advertise: true` registers a random service alias, protocol version, address and port under `_wifitest._tcp` on the chosen LAN interface. The advertisement expires when the listener stops or the interface loses its address. Bonjour is disabled by default. If local network access was denied, review the system privacy settings. Entering an IP cannot override a system denial.

Client requests add `direction`, `streams`, `duration`, `warmup`, `runs`, `protocol` (tcp or udp), `latency` and an optional `note` up to 240 characters. UDP requires an integer `bitrate` in Mbps. Older clients that omit the protocol or the latency flag use TCP or disable probes respectively. The host checks the target against current interfaces at launch. See [engine behavior and limits](../internal/iperf/README.md).

Each protocol keeps its own applied settings while the page is open. The UDP form starts at 100 Mbps and the TCP form at one stream. Both default to one run, ten measured seconds per direction, one second of warm-up, and latency measurement enabled. The native chart aligns the two sequential directions at zero seconds in live and historical views.

The browser polls the task snapshot and redraws its measured intervals on refresh. The host collects wireless samples during a Wi-Fi test even when the tab closes. A route change suppresses RTT comparisons. Local self-tests are marked separately. Idle and loaded RTTs are medians of replies from the same endpoint. The HTTP guest service cannot use these controls.

A terminal client task writes one schema 1 JSON file including all rounds, saved time, build, note, addresses and available statistics. History includes completed, failed and cancelled tasks. Save time appears in local time to the second. Filenames use UTC plus a task ID. Records persist across restarts and port changes. If saving fails, export a copy from the dashboard before starting another test. Old browser-only history is not automatically imported.

History uses the last visible record ID as the next page cursor. Bulk selection can include the current page or all pages. The browser snapshots the selected IDs and uses the existing authenticated delete request for each after one confirmation. Comparison uses a separate selection of two to four records. See the [macOS client test plan](mac-client-test-plan.md) for coverage.
