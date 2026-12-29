# WiFi Test All-in-One

Run a small Go server on a computer and open its local URL on a phone or laptop. A single browser test measures HTTP download, upload, latency, and jitter over the local network.

## Desktop preview

Install the server only on the computer running the test. Other devices use a browser. These preview installers have no publisher signature or notarization. Your OS may block them or ask for confirmation. Use a trusted source and compare the SHA-256 checksum with the supplied manifest.

| Server | Install | Remove |
| --- | --- | --- |
| macOS, Apple Silicon or Intel | Open the universal `.pkg`, then launch **WiFi Test** in Applications. | Quit the app and move it from Applications to Trash. |
| Windows x64 | Open `Setup.exe`, then launch **WiFi Test** from Start. It installs for the current user. | Close the window and uninstall **WiFi Test** from Installed apps. |

Launch on a trusted LAN. The app starts the server on TCP port 8080 and opens a local browser page. Copy a LAN address from the window to use on your phone. The local address 127.0.0.1 works only on the server computer. **Stop Server** or closing the window ends all tests. Use **Start Server** to resume. If port 8080 is occupied, stop the other server or use the CLI with a different port.

The app does not configure firewall rules, start at login or install a system service. Quit before upgrading. See [local packaging](packaging/README.md) for build and validation steps.

## Quick start on macOS

Choose one of the two Terminal workflows below. This private preview has no published release yet. If you do not already have a binary, use [the source build](#build-from-source).

### Install an existing binary

Open Terminal in the directory containing the supplied `wifi-test` executable. Run `uname -m` to check your architecture. Use the macOS arm64 build for Apple Silicon or the macOS amd64 build for Intel (`x86_64`). You do not need Go, Node.js, or administrator access.

```sh
mkdir -p "$HOME/.local/bin"
install -m 755 ./wifi-test "$HOME/.local/bin/wifi-test"
"$HOME/.local/bin/wifi-test"
```

This replaces any previous copy at the same destination. To start it again, run `"$HOME/.local/bin/wifi-test"` from any directory. If `~/.local/bin` is already on your PATH, just run `wifi-test`.

### Build from source

Use Git, Go 1.25 or later, Node.js 22.12+ on a supported LTS line, and npm. For a fresh clone, use GitHub CLI (`gh`) signed in to an account with repository access. Run `gh auth login` if needed.

Clone the repository and enter the project directory. Skip this step if you already have the current version of `main`.

```sh
gh repo clone TerryZhang95/wifi-test-all-in-one
cd wifi-test-all-in-one
```

Build from the repository root on either Apple Silicon or Intel. The frontend build creates `web/dist`, which Go embeds in the executable.

```sh
npm ci --prefix web
npm run build --prefix web
go build -trimpath -o wifi-test .
./wifi-test --version
./wifi-test --revision
./wifi-test
```

To install this build for your user account, stop the server with Ctrl+C and follow [the binary installation steps](#install-an-existing-binary) from the repository root. Rebuild both the frontend and executable after switching commits, including server-only updates. Use `--version` for the [numeric version](docs/versioning.md) and `--revision` for the full Git commit. A running server returns both fields at `/api/info`.

## Run a test

1. Connect the server to your access point by Ethernet if possible. Use a trusted LAN with client isolation disabled.
2. Keep the server running in Terminal. Allow LAN access if your firewall prompts you.
3. Connect the test device to Wi-Fi and open a printed LAN address, for example `http://192.168.1.50:8080`. Choose the address on the device's network.
4. Start a test and keep the tab visible. The two transfers each take about 11 seconds and can use several gigabytes. Press Ctrl+C in the server terminal when finished.

There is no login or TLS. Avoid running on an untrusted network or exposing the port to the internet. Bind a specific interface with `./wifi-test -addr 192.168.1.50:8080`. Use `127.0.0.1:8080` for a same-machine check.

Download and upload are relative to the browser. Results include browser, server, and network overhead. Jitter describes variation in HTTP round-trip times. A loopback check does not measure Wi-Fi. If both devices use Wi-Fi, they can share airtime.

## Advanced measurements

Choose **Advanced** next to the server address, adjust the test, then choose **Apply**. The settings last until you reload the page. **Cancel** discards edits. **Restore defaults** takes effect after **Apply**.

| Setting | Effect |
| --- | --- |
| Direction | Download, upload, or download followed by upload. Both directions are selected by default. |
| Duration | Measured seconds per direction, excluding warm-up. Default 10 s. |
| Transfer block size | Auto adjusts upload bodies and uses 128 KiB server writes. A fixed size controls HTTP payloads and server writes. The OS determines network packet sizes. |
| Report interval | Time between live rate samples, 200 ms by default. Slower transfers can delay updates. |
| Warm-up | Time excluded from each transfer, 1 s by default. |
| Runs | Repeat the selection 1, 3 or 5 times. The summary shows the median of completed runs for each metric. |
| Pause | Wait between runs only. The default is 5 s. |

The time estimate excludes idle latency probes and network overhead. For example, three 10 s downloads with a 1 s warm-up and two 5 s pauses take about 43 s. Live speed uses recent bytes and elapsed time. The final reading uses all measured bytes and the actual elapsed time. Upload includes the last server acknowledgement. The dial stops at 2,500 Mbps while numeric results retain higher readings.

Keep the page in the foreground throughout a sequence. Cancelling during a pause prevents the next run. Older servers may limit durations or disable fixed download blocks.

## Verify a source build

After building the frontend, run the browser logic and Go tests from the repository root.

```sh
npm test --prefix web
go test -race ./...
```

See the [development plan](docs/development-plan.md) for measurement definitions and the [HTTP contract](docs/api.md) for implementation details.
