# WiFi Test All-in-One

Measure TCP and UDP throughput between two Macs with native iPerf3, or let visitors open a browser-only HTTP test. The Apple Silicon app includes iPerf3 and serves its own web interface. No internet connection, extra command-line tools or account are needed to run a test.

> **Use only on a trusted local network.** Anyone who can reach the iPerf3 server or browser quick test can start a test without signing in. Keep these ports off the public internet and stop sharing when you finish.

## 简体中文 / English

在 Mac 窗口左下角点击 **中文**，再点 **启动控制面板**。网页右上角也可随时点击 **中文** 或 **English**。切换语言不会中断测速或启动服务。详见[中文使用说明](docs/mac-chinese-plan.md#使用方式)。

The Mac launcher and both dashboards support English and Simplified Chinese. The launcher follows macOS until you choose a language. When you open a new local page from the launcher, its explicit choice takes precedence. Other browsers start in their preferred language and remember your selection for each site when storage is available. Switching the launcher language leaves open tabs unchanged.

## Frontend design

Both dashboards use [03 Sample Gate](docs/frontend-design-system.md). The header switches between the default dark theme and a light theme. The browser remembers this choice for the current origin when storage is available. The [shared app icon](assets/brand/README.md) is available for other apps. See the [frontend plan](docs/frontend-plan.md) and [client test cases](docs/mac-client-test-plan.md) for implementation and review.

## Install the Mac preview

Use the arm64 `.pkg` on an Apple Silicon Mac with macOS 12 or later. Check the supplied SHA-256 manifest before opening the installer. This private preview has an ad hoc signed app and engine. The installer has no Developer ID signature or notarization, so macOS may block it. Quit WiFi Test before upgrading. To remove the app, quit it and move **WiFi Test** from Applications to Trash.

Open **WiFi Test** from Applications. The app opens with all listeners stopped. In **Native iPerf3**, click **Start dashboard** to open the controls on this Mac. The native engine stays idle until you choose **Start test** or **Start server**. Closing the browser tab leaves the task running. Use **Open browser** to reconnect. **Stop dashboard** or quitting the app ends the task. The app does not change firewall settings or install a background service.

## Run a native test

1. Connect one Mac to the access point by Ethernet. Select **Server**, check the interface and port (default 5201), and optionally enable Bonjour. Only **Start server** opens the listener. To change these settings later, choose **Stop server** first. Wait for **Waiting for a connection**. Switching to **Client** keeps the listener running. Only use a trusted LAN. Other devices that can reach the port may run unauthenticated tests.
2. On the Wi-Fi Mac choose **Client**. Paste the server address or select it with **Find servers with Bonjour** if the listening Mac enabled **Advertise with Bonjour**. Standard iPerf3 servers can always be entered manually. Both modes require a directly connected IPv4 address and local network access. Use the other Mac’s IP. A local address bypasses Wi-Fi.

   The Client panel also checks for iPerf3 servers already running on this Mac. **Use** fills in a detected IP and port without running a test. For a single-Mac check, choose **Server** → **This Mac only (Loopback)** → **Start server**, switch to **Client**, select **Use** next to your running server, then click **Start test**. **This Mac only (Loopback)** means 127.0.0.1. Other devices cannot connect to that address.
3. Select **TCP** or **UDP** first. The button below the protocol opens **TCP settings** or **UDP settings** with the current values filled in. TCP defaults to one stream and also supports three. UDP defaults to a 100 Mbps target and accepts whole numbers from 1 to 1,000 Mbps with one stream and a 1,200-byte payload. The target sets the sending rate, so a successful run does not establish the maximum available bandwidth. Allow both TCP control and UDP traffic on the server port. The UDP receiver reports throughput, lost and total packets, loss percentage and jitter. Start at a modest rate on a shared network.
4. Add an optional note and press **Start test**. The default uses a one-second warm-up and ten measured seconds per direction, download first. Tests can move several gigabytes. Both dialogs offer direction, duration (5, 10 or 30 seconds), warm-up (0 or 1 second), one or three runs and latency measurement. Runs have a five-second pause. **Apply** saves the settings for that protocol within the current page. **Save profile** stores up to three named configurations on this Mac. **Use profile** applies a saved configuration without starting a test. **Cancel** in the settings dialog discards edits and **Restore defaults** resets the draft for that protocol.
5. Inspect **Test history** for the local save time, filename, note and results. **View** replays the recorded chart. **Export JSON** saves the full record and **Export CSV** saves its raw intervals and wireless readings. Navigate with **Previous** and **Next**. Each page has up to ten records, newest first. Use **Compare** on two to four tests, including across pages. Matching completed tests on a stable non-local path also show differences and overlaid curves by direction and run. Use **Show in Finder** to locate a file. **Delete** asks for confirmation before moving just that managed file to the Trash. For batch deletion, check individual rows or **Select page**. To include records on other pages, choose **Select all pages** after selecting the page. Check the count beside **Delete selected** and confirm once. A test saved after selection is excluded. Failed items stay selected for retry. Exported copies remain intact.

### Reading results

Use **Comparison** to line up the two directions at zero for a single run. The orange RSSI traces belong to the corresponding download (solid) and upload (dashed). These measurements happen at different times. **Timeline** shows the actual order of all runs, including pre-test sampling, warm-up and pauses. Move the pointer over the chart or focus the chart cursor and use the arrow keys to inspect the readings.

Use the chart controls to show or hide download, upload, RSSI, noise, SNR and transmit link rate. The signal readings describe the local Mac. Only tests routed over Wi-Fi can be used to relate wireless conditions to measured Wi-Fi throughput. The Mac cannot report the access point’s received signal for an upload.

Download plots the receiving side and upload plots the sending side. The final number uses the receiver summary. Three runs show the median for each direction. **Measure latency** is on by default. It adds about five seconds for idle ICMP probes and reports loaded RTT during each direction. Insufficient replies leave the value blank (—) without cancelling the transfer.

Before a test the path is an estimate. The app checks it against the source used by iPerf3 and flags changes. The Mac Wi-Fi environment panel and saved results include available PHY mode, band, channel, channel width, signal, noise, SNR and transmit link rate. Link rate and measured throughput are separate readings. The app does not request location permission or collect SSID or BSSID.

Each native client task, including an interrupted or failed attempt, is saved automatically under `~/Library/Application Support/WiFi Test/Results/`. Files use local save time, for example `WiFi-Test-20261230-095514.json`. Additional saves in that second use `-2`, `-3` and so on. Older files keep their names. Records contain addresses, any note, settings, samples and results. They stay on this Mac until you remove them. History details include the sample count, observation times and minimum, mean and maximum radio readings. A local test can include Wi-Fi readings even though the traffic stays on this Mac. Only explicitly saved profiles are available for reuse after restart. Check the contents before sharing a copy.

The server keeps listening between tests until you choose **Stop server**, stop the dashboard or quit the app. Finish or cancel a local test before stopping the listener it uses. If the port is busy, choose another port from 1024 to 65535 on both devices. If a connection fails, check the selected interface, firewall and access point's client isolation. See [native controls and self-test](docs/native.md) for local checks and [packaging](packaging/README.md) for a source build.

## Share a browser quick test

In the Mac window, choose **Stop dashboard** if it is running, select **Browser quick test**, then **Start sharing**. Open a displayed LAN address on the visiting device. Only this mode exposes the HTTP measurement service on port 8080. The guest page measures HTTP download, upload, latency and jitter. It cannot start native tasks. Choose **Stop sharing** before switching back to **Native iPerf3**.

## Browser server from Terminal

For a standalone HTTP server, use the console binary or the source build below. The Mac app above includes native controls. The console binary only serves the browser test.

### Install an existing binary

Open Terminal in the directory containing the supplied `wifi-test` executable. Use the macOS arm64 build on Apple Silicon. You do not need Go, Node.js, or administrator access.

```sh
mkdir -p "$HOME/.local/bin"
install -m 755 ./wifi-test "$HOME/.local/bin/wifi-test"
"$HOME/.local/bin/wifi-test"
```

This replaces any previous copy at the same destination. To start it again, run `"$HOME/.local/bin/wifi-test"` from any directory. If `~/.local/bin` is already on your PATH, just run `wifi-test`.

### Build from source

Use Git, Go 1.26.12 or later, Node.js 22.12+ on a supported LTS line, and npm. For a fresh clone, use GitHub CLI (`gh`) signed in to an account with repository access. Run `gh auth login` if needed.

Clone the repository and enter the project directory. Skip this step if you already have the current version of `main`.

```sh
gh repo clone TerryZhang95/wifi-test-all-in-one
cd wifi-test-all-in-one
```

Build from the repository root. The frontend build creates `web/dist`, which Go embeds in the executable.

```sh
npm ci --prefix web
npm run build --prefix web
go build -trimpath -o wifi-test .
./wifi-test --version
./wifi-test --revision
./wifi-test
```

To install this build for your user account, stop the server with Ctrl+C and follow [the binary installation steps](#install-an-existing-binary) from the repository root. Rebuild both the frontend and executable after switching commits, including server-only updates. Use `--version` for the [numeric version](docs/versioning.md) and `--revision` for the full Git commit. A running server returns both fields at `/api/info`.

## Run a browser test

1. Connect the server to your access point by Ethernet if possible. Use a trusted LAN with client isolation disabled.
2. Keep the server running in Terminal. Allow LAN access if your firewall prompts you.
3. Connect the test device to Wi-Fi and open a printed LAN address, for example `http://192.168.1.50:8080`. Choose the address on the device's network.
4. Start a test and keep the tab visible. The two transfers each take about 11 seconds and can use several gigabytes. Press Ctrl+C in the server terminal when finished.

There is no login or TLS. Avoid running on an untrusted network or exposing the port to the internet. Bind a specific interface with `./wifi-test -addr 192.168.1.50:8080`. Use `127.0.0.1:8080` for a same-machine check.

Download and upload are relative to the browser. Results include browser, server, and network overhead. Jitter describes variation in HTTP round-trip times. A loopback check does not measure Wi-Fi. If both devices use Wi-Fi, they can share airtime.

## Advanced browser measurements

Choose **Advanced** next to the server address, adjust the test, then choose **Apply**. The settings last until you reload the page. **Save profile** stores up to three named configurations on this Mac. **Use profile** applies a saved configuration without starting a test. **Cancel** in the settings dialog discards edits. **Restore defaults** takes effect after **Apply**.

| Setting | Effect |
| --- | --- |
| Direction | Download, upload, or download followed by upload. Both directions are selected by default. |
| Duration | Measured seconds per direction, excluding warm-up. Default 10 s. |
| Transfer block size | Auto adjusts upload bodies and uses 128 KiB server writes. A fixed size controls HTTP payloads and server writes. The OS determines network packet sizes. |
| Report interval | Time between live rate samples, 200 ms by default. Slower transfers can delay updates. |
| Warm-up | Time excluded from each transfer, 1 s by default. |
| Runs | Repeat the selection 1, 3 or 5 times. The summary shows the median of completed runs for each metric. |
| Pause | Wait between runs only. The default is 5 s. |

The time estimate excludes idle latency probes and network overhead. For example, three 10 s downloads with a 1 s warm-up and two 5 s pauses take about 43 s. Live speed uses recent bytes and elapsed time. The final reading uses all measured bytes and the actual elapsed time. Upload includes the last server acknowledgement. The chart scales to the readings and uses the selected sample interval. Guest results stay separate from native history.

Keep the page in the foreground throughout a sequence. Cancelling during a pause prevents the next run. Older servers may limit durations or disable fixed download blocks.

## Verify a source build

After building the frontend, run the browser logic and Go tests from the repository root.

```sh
npm test --prefix web
go test -race ./...
```

See the [development plan](docs/development-plan.md) for measurement definitions and the [HTTP contract](docs/api.md) for implementation details.

## License

WiFi Test is available under the [MIT License](LICENSE). Bundled components retain their [own licenses](packaging/README.md#engine-and-licenses).
