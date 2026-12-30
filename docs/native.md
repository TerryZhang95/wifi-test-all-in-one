# Native iPerf3 on Apple Silicon

The [Mac app](../README.md#run-a-native-test) starts one local dashboard and at most one iPerf3 process at a time. The Go host starts the bundled binary with argument arrays and tracks one client sequence or persistent server. Native test payloads flow between the iPerf3 endpoints. The page receives status and results.

## Check an installed or extracted build

Use a trusted [app bundle](../packaging/README.md). For a local self-test, run the bundled server from Terminal on an unused loopback port. Leave the dashboard in **Test this Mac** mode.

```sh
app="/Applications/WiFi Test.app"
"$app/Contents/MacOS/iperf3" -s -B 127.0.0.1 -p 15201
```

Paste `127.0.0.1:15201` into **Server IPv4**. Start a test, reopen the dashboard during a transfer and check the download and upload results. Cancel a second test, then repeat it. Stop the Terminal server with Ctrl+C. For the other role, use **Allow connections** on the loopback interface and start a CLI client with the same port.

```sh
"$app/Contents/MacOS/iperf3" -c 127.0.0.1 -p 15201 -P 1 -O 1 -t 10 -J
"$app/Contents/MacOS/iperf3" -c 127.0.0.1 -p 15201 -P 1 -O 1 -t 10 -R -J
```

The first command uploads, the second downloads. Compare the receiver summary for each direction. The app uses TCP as a client. The listener is a standard iPerf3 server. Its protocol options also depend on the external client. Avoid untrusted networks and close the server after use. A local check tests software behavior only. Wi-Fi performance requires measurements between separate devices.

## Control boundary

The dashboard listens on IPv4 loopback, normally at `http://127.0.0.1:17865/native`. If the port is busy the app chooses an available local port. Browser storage is separate for each port. The browser quick test uses a different listener with only the [HTTP transfer API](api.md). Stop one mode before starting the other.

The bundled WiFiTest executable prints its build number with `--version` and source commit with `--revision` without opening a window. For diagnostics, launch the app executable with `--no-browser` to keep the Mac window without opening a tab automatically. Use `--native-control` to print the local URL in Terminal without opening a window. Stop the latter with Ctrl+C. A missing engine disables native tests.

| Local request | Behavior |
| --- | --- |
| GET `/api/native/info` | Read the app and engine versions, revision, local interfaces, roles, availability and session token. |
| GET `/api/native/status` | Get the current task ID, sequence, spec, phase, elapsed seconds, progress, peer, receiver results, self-test flag and error. |
| POST `/api/native/start` | Submit a server or client spec and receive the starting snapshot. An active task returns 409. |
| POST `/api/native/cancel` | Submit the current task ID as `{"id":"…"}`. The host waits for process exit. A stale ID returns 409. |

Use the exact dashboard host. All requests after info require the session token in `X-WiFi-Token`. POST requests require a matching Origin and a JSON body of at most 2048 bytes. The token changes on restart. No credentials are stored in test history. These checks limit browser access and do not isolate the dashboard from other software running locally.

Server requests use `role`, `address` and `port`. Client requests add `direction`, `streams`, `duration`, `warmup` and `runs`. The host checks current interfaces at launch. See [engine behavior and limits](../internal/iperf/README.md). The browser polls for status and restores the latest snapshot after a refresh. Failed and cancelled tasks are excluded from completed history.
