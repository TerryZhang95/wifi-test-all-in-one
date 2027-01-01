# WiFi Test All-in-One

English · [简体中文](README.zh-CN.md)

Test Wi-Fi between two devices on your LAN. Traffic stays local, so your broadband plan doesn’t cap the result. Check the signal when throughput drops, then repeat the test with the same settings after moving your router. No account or internet access required.

[Install on Mac](#install-the-mac-preview) · [Other platforms](#other-native-platforms) · [Run iPerf3](#run-a-native-test) · [Share a browser test](#share-a-browser-quick-test)

> **Use a trusted LAN.** Anyone who can reach a shared test port can run a test without signing in. Keep the ports off the public internet and stop sharing when you finish. A test can transfer several gigabytes.

## Features

| Feature | What you can do |
| --- | --- |
| **Native iPerf3** | Start a server from the desktop dashboard or connect a computer, phone or tablet to an existing iPerf3 server on the LAN. |
| **TCP throughput** | Test download, upload or both in sequence. Choose one or three parallel streams and compare receiver rates. |
| **UDP loss and jitter** | Set a target from 1 to 1,000 Mbps and check the received rate, packet loss and jitter at that load. |
| **Latency under load** | On desktop, compare median round-trip time at idle, during download and during upload when the server answers ICMP probes. |
| **Network path** | Check whether traffic used Wi-Fi, Ethernet or a local self-test. The dashboard flags path changes and labels uncertain paths as unknown. |
| **Signal timeline** | Match throughput dips to signal strength (RSSI). On Mac, check noise and signal-to-noise ratio too. Android can report frequency and link rates when available. |
| **Server discovery** | Use Bonjour on Mac to find advertised servers on the LAN without typing an IP address. |
| **QR setup** | A running WiFi Test LAN server generates a QR code offline. Open the link in the installed iOS or Android app to fill in the IPv4 address and port without starting a test. |
| **Searchable history** | Native tests save locally. Filter all pages by date, server address, protocol, outcome or note, then select matching records for batch deletion. |
| **Side-by-side results** | Compare 2–4 native tests using the first as a baseline. If settings or paths prevent a fair comparison, the dashboard explains why a difference is missing. |
| **Repeatable tests** | Reuse settings from history or save three quick profiles and up to 12 more templates. Run three rounds to see the median for each direction. |
| **Browser quick test** | Open a shared LAN address on another device to measure HTTP download, upload, latency and jitter without installing an app. |
| **Browser history** | Choose which completed quick tests to keep. Revisit or delete them in the same browser at the same server address and port. |
| **Local export** | Keep a full JSON record or use CSV for analysis. Native CSV contains samples and browser CSV summarizes each round. |

![WiFi Test dashboard showing download and upload results on a Mac](docs/images/native-en.png)

*This screenshot shows a single-Mac loopback test. Its speeds reflect local transfers that bypass Wi-Fi.*

## Other native platforms

| Target | Available for testing | Remaining verification |
| --- | --- | --- |
| [Linux x86-64 / ARM64](docs/linux.md) | Portable desktop archive with iPerf3 client, server and browser quick test | Physical Wi-Fi, native x86-64 and additional distributions |
| [Windows 10/11 x64](docs/windows.md) | Build an unsigned per-user installer with native client, server and browser quick test | [Windows installation and runtime](https://github.com/TerryZhang95/wifi-test-all-in-one/issues/9) |
| [iPhone and iPad, iOS 16+](docs/ios.md) | Build with Xcode and try the client in the arm64 simulator | [Signed device and Wi-Fi tests](https://github.com/TerryZhang95/wifi-test-all-in-one/issues/45) |
| [Android 9+](docs/android.md) | Build a debug APK for arm64-v8a or x86_64 | [Physical device and x86_64 runtime tests](https://github.com/TerryZhang95/wifi-test-all-in-one/issues/47) |

On mobile, enter the server address and port or open the QR link. Verify the destination, start the test manually and keep the app in the foreground. iOS leaves RSSI unavailable. Android labels emulator readings separately. See the [platform plan and acceptance checklist](docs/platform-plan.md).

## Install the Mac preview

The app requires **Apple Silicon and macOS 12 or later**. [Build the installer from source](#build-from-source) or use a trusted arm64 `.pkg` with its matching SHA-256 checksum. Verify the checksum, quit any running copy of WiFi Test and open the installer. The app and engine are ad hoc signed. The installer has no Developer ID signature or notarization, so macOS may block it.

Open **WiFi Test** in Applications. No server starts on launch. Switch languages at the bottom left of the Mac window or the top right of the web page.

## Run a native test

The Mac and Linux apps bundle iPerf3 and open the dashboard in your browser. For a two-Mac test, connect the server to the router by Ethernet and the client by Wi-Fi. On both Macs, choose **Native iPerf3 → Start dashboard**.

1. **Server Mac** — Select **Server**, choose the wired LAN address and keep port `5201`. Click **Start server**. When you see **Waiting for a connection**, click **Copy address**.
2. **Wi-Fi Mac** — Select **Client**, paste the address and port into **Server IPv4**, then choose **TCP → Start test**. You can also enter the IPv4 address and port of an existing iPerf3 server on the same subnet.
3. **Try UDP** — Choose **UDP → UDP settings**, set a sending rate (default 100 Mbps), then click **Apply → Start test**. Check the received rate, loss and jitter. Reaching the target does not establish the maximum bandwidth.
4. **Finish** — Click **Stop server** on the server Mac. Closing a browser tab leaves tasks running. Choose **Stop dashboard** or quit the app to end the tasks it manages.

For automatic discovery, enable **Advertise with Bonjour** before starting the server. On the client, select **Find servers with Bonjour** and click **Use** beside the server.

**Only one Mac?** In **Server**, choose **This device only (Loopback)** (`127.0.0.1`) and click **Start server**. Switch to **Client**, click **Use** beside the running server, then **Start test**. Switching roles keeps the server running. Click **Stop server** when done.

### Read and save results

**Did moving the router help?** Keep the client in the same spot and use the same wired server for both tests.

1. Set the note to `Office before` and run three rounds. Check that the path shows **Wi-Fi**. A Mac can report wireless readings even during an Ethernet or loopback test.
2. Move the router. In **Test history**, click **View** on the first record, choose **Use these settings**, add the note `Office after` and start again.
3. Filter notes by `Office`. Click **Compare** on the earlier record, then **Compare** on the later one to see the change in median speeds.
4. Click **View** on either record. In **Timeline**, show **RSSI** to see whether speed and signal dipped together.

The chart’s **Comparison** view aligns download and upload at zero even though they run in sequence. On Mac, native client records are saved in `~/Library/Application Support/WiFi Test/Results/`. Review addresses, notes and wireless samples before sharing files. See the [native guide](docs/native.md) for details and troubleshooting.

## Share a browser quick test

In the Mac window, stop the dashboard if active, then choose **Browser quick test → Start sharing**. On another device on the same LAN, open the displayed LAN address on port `8080`, click **Start** and keep the tab visible. Click **Stop sharing** on the Mac when finished. Guests need no installation and cannot control the native engine. See the [browser and CLI guide](docs/browser.md).

After a complete test, choose **Save in this browser**. Export any results you want to keep before clearing site data.

## Local developer tools

- [Two Android emulators on one Mac](docs/local-testing.md#two-clients-on-one-mac) — Check whether transfers overlap and whether one client finishes when the other stops. The HTML and JSON reports describe the virtual network. Use physical devices to measure Wi-Fi capacity and fairness.
- [UDP echo experiment](docs/local-testing.md#optional-udp-echo-experiment) — A dedicated test build and a separate loopback service measure application-level round-trip time at idle and during download and upload. Standard builds leave echo disabled.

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
