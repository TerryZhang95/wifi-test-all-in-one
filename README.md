# WiFi Test All-in-One

English · [简体中文](README.zh-CN.md)

Measure throughput on your local network and see how it changes with Wi-Fi signal strength. The Mac and Linux desktop apps include iPerf3 and open their controls in your browser. Tests run locally without an account or internet connection.

| What you want to measure | Mode | What you need |
| --- | --- | --- |
| TCP throughput, UDP loss and jitter, or latency under load | [Native iPerf3](#run-a-native-test) | A supported desktop or phone and an iPerf3 server on the same LAN |
| HTTP download, upload, latency and jitter on a phone or tablet | [Browser quick test](#share-a-browser-quick-test) | A host running WiFi Test and a browser on the visiting device |

> **Use a trusted LAN.** Anyone who can reach a shared test port can run a test without signing in. Keep the ports off the public internet and stop sharing when you finish. A test can transfer several gigabytes.

![WiFi Test dashboard showing download and upload results on a Mac](docs/images/native-en.png)

*This screenshot shows a single-Mac loopback test. Its speeds reflect local transfers that bypass Wi-Fi.*

## Other native platforms

| Target | Available for testing | Remaining verification |
| --- | --- | --- |
| [Linux x86-64 / ARM64](docs/linux.md) | Portable desktop archive with iPerf3 client, server and browser quick test | Physical Wi-Fi, native x86-64 and additional distributions |
| [Windows 10/11 x64](docs/windows.md) | Build an unsigned per-user installer with native client, server and browser quick test | [Windows installation and runtime](https://github.com/TerryZhang95/wifi-test-all-in-one/issues/9) |
| [iPhone and iPad, iOS 16+](docs/ios.md) | Build an arm64 simulator app or a device app with Xcode | [Simulator and signed device tests](https://github.com/TerryZhang95/wifi-test-all-in-one/issues/45) |
| [Android 9+](docs/android.md) | Build a debug APK for arm64-v8a or x86_64 | [Physical device and x86_64 runtime tests](https://github.com/TerryZhang95/wifi-test-all-in-one/issues/47) |

For a phone test, start an iPerf3 server on a computer on the same LAN. Enter its IPv4 address and port on the phone or open the QR link shown by a running LAN server in WiFi Test. Check the destination before starting. Opening the link only fills the form. Keep the app in the foreground. The mobile apps use native iPerf3 for traffic and the shared dashboard for controls, history and export. See the [platform plan and acceptance checklist](docs/platform-plan.md).

## Install the Mac preview

The app requires **Apple Silicon and macOS 12 or later**. [Build the installer from source](#build-from-source) or use a trusted arm64 `.pkg` with its matching SHA-256 checksum. Verify the checksum, quit any running copy of WiFi Test and open the installer. The app and engine are ad hoc signed. The installer has no Developer ID signature or notarization, so macOS may block it.

Open **WiFi Test** in Applications. No server starts on launch. Switch languages at the bottom left of the Mac window or the top right of the web page.

## Run a native test

For a Wi-Fi measurement, connect the server Mac to the router by Ethernet and the client Mac by Wi-Fi. On both Macs, choose **Native iPerf3 → Start dashboard**.

1. **Server Mac** — Select **Server**, choose the wired LAN address and keep port `5201`. Click **Start server**. When you see **Waiting for a connection**, click **Copy address**.
2. **Wi-Fi Mac** — Select **Client**, paste the address and port into **Server IPv4**, then choose **TCP → Start test**. You can also enter the IPv4 address and port of an existing iPerf3 server on the same subnet.
3. **Try UDP** — Choose **UDP → UDP settings**, set a sending rate (default 100 Mbps), then click **Apply → Start test**. Check the received rate, loss and jitter. Reaching the target does not establish the maximum bandwidth.
4. **Finish** — Click **Stop server** on the server Mac. Closing a browser tab leaves tasks running. Choose **Stop dashboard** or quit the app to end the tasks it manages.

For automatic discovery, enable **Advertise with Bonjour** before starting the server. On the client, select **Find servers with Bonjour** and click **Use** beside the server.

**Only one Mac?** In **Server**, choose **This device only (Loopback)** (`127.0.0.1`) and click **Start server**. Switch to **Client**, click **Use** beside the running server, then **Start test**. Switching roles keeps the server running. Click **Stop server** when done.

### Read and save results

- Check that the test path shows **Wi-Fi**. Select **Timeline** and **RSSI** to follow signal strength alongside throughput. **Comparison** aligns download and upload at zero even though they run in sequence. The Mac can report wireless readings on other paths too.
- **Test history** lets you filter all pages, compare two to four records, reuse settings and export JSON or CSV. Keep three profiles and up to 12 separate templates. Native client records are saved automatically in `~/Library/Application Support/WiFi Test/Results/`. Review addresses, notes and wireless samples before sharing files. See the [native guide](docs/native.md) for details and troubleshooting.

## Share a browser quick test

In the Mac window, stop the dashboard if active, then choose **Browser quick test → Start sharing**. On another device on the same LAN, open the displayed LAN address on port `8080`, click **Start** and keep the tab visible. Click **Stop sharing** on the Mac when finished. Guests need no installation and cannot control the native engine. See the [browser and CLI guide](docs/browser.md).

After a complete test, choose **Save in this browser** to keep it for this address and port. Export a full JSON record or a CSV summary before clearing site data. See the [local test guide](docs/local-testing.md) for emulator checks and the optional UDP echo experiment.

## Build from source

Use Git, Go 1.26.12+, a supported Node.js LTS release (22.12+) and npm. Clone the full history for [build numbering](docs/versioning.md).

```sh
git clone https://github.com/TerryZhang95/wifi-test-all-in-one.git
cd wifi-test-all-in-one
```

**Mac app with iPerf3** — On Apple Silicon with Xcode Command Line Tools, run the following in a clean checkout. The script prints the [installer location](packaging/README.md) when it finishes.

```sh
./packaging/build.sh
```

**Standalone browser server** — Build the frontend first so Go can embed it. This executable serves only the HTTP quick test. Press Ctrl+C to stop it.

```sh
npm ci --prefix web
npm run build --prefix web
go build -trimpath -o wifi-test .
./wifi-test
```

## Project resources

[Contributing](CONTRIBUTING.md) · [Architecture](docs/architecture.md) · [HTTP API](docs/api.md) · [Design system](docs/frontend-design-system.md) · [Security](SECURITY.md)

WiFi Test is available under the [MIT License](LICENSE). Bundled components retain their [own licenses](packaging/README.md#engine-and-licenses).
