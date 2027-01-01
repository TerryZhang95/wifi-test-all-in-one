# How WiFi Test measures traffic

The browser controls both modes. In native mode, iPerf3 generates and measures traffic. In a quick test, the browser itself transfers the bytes and measures elapsed time.

| Mode | Test endpoints | Owner of the run | After closing the tab |
| --- | --- | --- | --- |
| Native iPerf3 | iPerf3 client and server | Go desktop host | Active tasks continue. Reopen the dashboard to see their status. |
| Mobile iPerf3 | Embedded client and a LAN server | Foreground app | Moving to the background cancels the test. |
| Browser quick test | Browser worker and Go HTTP server | Visiting browser tab | The run ends. The server can accept another test. |

Use a trusted LAN. Anyone who can reach the shared HTTP or iPerf3 port can initiate measurements. Each native host keeps its control API on loopback. See [build and test instructions](../CONTRIBUTING.md) to work on either mode.

## Entry points

[Vite](../web/vite.config.js) builds the Preact UI into `web/dist`. Both executables [embed that directory](../main.go), including the [build identity](versioning.md). [The web entry point](../web/src/app.jsx) loads the native controls at `/native` and the quick test at `/`.

- A [default Go build](../cli.go) serves only the browser quick test. Its `-addr` flag defaults to `:8080`.
- The [Apple Silicon app](../packaging/README.md) builds with the `desktop` tag and cgo. The [AppKit window](../window_darwin.m) calls the [Mac host](../desktop_darwin.go) to start one mode at a time. The window opens with both modes stopped. Switching modes requires stopping the current listener.
- The [Windows launcher](../desktop_windows.go) runs a local control server or an HTTP quick test. The [Windows installer](windows.md) bundles iPerf3 and its runtime. The launcher manages its own child processes and uses Windows APIs to inspect listeners and the network path.
- The [iOS](ios.md) and [Android](android.md) clients embed the dashboard in a WebView. The [native bridge](../mobile/bridge/main.go) binds a random loopback port. A secret in the URL fragment authenticates the initial request. Network prefix changes invalidate that session. The [embedded engine](../mobile/engine/README.md) serializes libiperf runs inside the app process. Results and saved configurations use private app storage.


## Native iPerf3 on macOS

```text
Mac browser ── HTTP on 127.0.0.1 ──► Go dashboard
                                      ├── starts and monitors iPerf3
                                      ├── samples the local network
                                      └── saves client results on this Mac

Local iPerf3 ◄──── TCP or UDP test traffic ────► Peer iPerf3
```

1. The [dashboard client](../web/src/native.js) obtains a session token from the local host and polls the two roles independently. The [controller](../internal/control/control.go) validates the session, address and settings. A server binds a selected local IPv4 address. A client can target this Mac or a peer on a directly connected IPv4 network.
2. Each [role](../internal/control/task.go) has its own [iPerf3 manager](../internal/iperf/README.md). Switching between **Client** and **Server** leaves the listener running. During a self-test, stop the client before stopping its listener. Stopping the dashboard or quitting the app ends both managed roles. External servers remain independent.
3. [Network inspection](../internal/network/network.go) checks the estimated route against the source address reported by iPerf3. Local wireless samples can exist even on Ethernet or loopback. Use `path`, `selfTest` and `pathChanged` when interpreting the chart.
4. The host saves one [JSON record](../internal/control/history.go) for each completed, failed or cancelled client task. The UI reconstructs charts from the recorded intervals and radio samples. [Saved profiles](../internal/control/profiles.go) have their own file and lifecycle.

See the [native API, storage and timing reference](native.md) for request formats, local testing and result fields.

## Browser quick test

```text
Browser worker                         Go HTTP server
      │  ──── GET /api/download ─────────────►  │
      │  ◄─── response stream ────────────────  │
      │  ──── POST /api/upload + body ───────►  │
      │  ◄─── JSON byte count ────────────────  │
```

The [worker](../web/src/worker.js) runs the [measurement sequence](../web/src/measure.js). It reads the server limits, times HTTP requests, counts download reads and verifies each upload acknowledgement. The [Go handler](../internal/server/server.go) shares a transfer budget across visitors and discards the uploaded bytes. It exposes no native control or history endpoints.

Keep the tab visible. Hiding the page interrupts the worker. A completed quick test can be saved explicitly to the browser’s origin-scoped IndexedDB. Quick tests never enter native history. See the [browser guide](browser.md) and [HTTP API](api.md) for defaults, limits and timing.
