# WiFi Test for Windows x64

This preview targets Windows 10 and 11 on Intel or AMD x64. The installer checks the native CPU and rejects Windows ARM64 and 32-bit Windows. It installs under `%LOCALAPPDATA%\Programs\WiFi Test` for the current user, adds a Start menu shortcut and uses the default browser. The installer is unsigned. Windows installation and runtime acceptance are tracked in [issue 9](https://github.com/TerryZhang95/wifi-test-all-in-one/issues/9).

## Start a test

1. Open **WiFi Test**. The launcher starts idle. Choose English or 简体中文, leave **Native iPerf3** selected and click **Start**. The dashboard listens on this PC at `127.0.0.1:17865`, using another loopback port if needed. The iPerf3 listener starts only when you request it in **Server**.
2. For a local check, select `127.0.0.1` and port `5201` in **Server**. Start the server, switch to **Client** and use the same address and port. Select TCP or UDP and run the test. Loopback traffic stays on the PC.
3. For a LAN test, use the server's LAN IPv4 address on a trusted network. Enter the address and port manually on the client. Local detection checks IPv4 TCP listeners owned by `iperf3.exe` without consuming a connection. Discovery via Bonjour is unavailable. A firewall may block incoming connections. UDP tests also need the TCP control connection.
4. **Stop** in the launcher closes the dashboard and managed client and server. Closing the launcher also stops them. Closing only the browser tab leaves the launcher running. Independent iPerf3 processes are left alone.
5. To offer a browser-only test, stop the dashboard and switch to **Browser quick test**. Click **Start** and share a displayed LAN address on port 8080. Guests cannot control the native engine.

The network path is estimated from the IPv4 route and checked against the source reported by iPerf3. Virtual adapters can appear as unknown. The app queries [WLAN signal strength and channel](https://learn.microsoft.com/en-us/windows/win32/api/wlanapi/ne-wlanapi-wlan_intf_opcode) and the [interface transmit link speed](https://learn.microsoft.com/en-us/windows/win32/api/netioapi/ns-netioapi-mib_if_row2) when available. It does not query current connection details, network names or access point IDs. Drivers and policy may omit some fields. Noise, SNR, band, channel width and PHY mode are left blank. Local radio readings may accompany Ethernet or loopback results. ICMP round trips use millisecond resolution and can be unavailable if filtered.

Native client results are stored in `%APPDATA%\WiFi Test\Results`. Up to three manually saved configurations live in `%APPDATA%\WiFi Test\Profiles.json`. History supports Explorer selection and requests recycling on fixed local drives. Redirected network storage and removable drives cannot use this delete action. Uninstalling through **Settings → Apps** preserves these records.

## Build and inspect

Use a full, clean Git checkout, Go 1.26.12+, Node.js 22.12+ with npm, Python 3.10+, curl, NSIS 3.13 and 7-Zip with NSIS extraction support. Use `makensis` and `7zz` or `7z` on PATH or set the `MAKENSIS` and `SEVENZIP` executable paths. A relocated NSIS installation may need `NSISDIR` set to the directory containing Include and Stubs. Run from the repository root on Windows x64, macOS or Linux.

```sh
python3 packaging/windows.py
```

On Windows, use `py -3 packaging/windows.py`. The script builds the dashboard, derives the version from Git, produces the x64 launcher, generates a multi-resolution icon from Sample Gate, stages the engine and licenses, and compiles the per-user NSIS installer. It extracts the installer with 7-Zip, compares every payload file against staging, verifies the x64 PE headers and checks the embedded dashboard version and commit. NSIS itself uses a 32-bit bootstrap executable. The installer, build metadata and SHA-256 file are under `bin/installers/<commit>/windows/`. Verify the installer with PowerShell `Get-FileHash -Algorithm SHA256 <file>` against `SHA256SUMS.txt`.

For a local development preview, run `npm ci --prefix web`, `npm run build --prefix web` and `python3 packaging/windows.py --preview`. This reuses the existing dashboard in `web/dist` and writes only to `bin/windows-preview/` and the download cache. It labels the installer as a preview and uses 0.0.0 as the Windows installer version.

### Engine provenance

[ESnet does not officially support Windows](https://software.es.net/iperf/faq.html). This package uses the non-OpenSSL x64 Cygwin build from [userdocs/iperf3-static 3.22.2](https://github.com/userdocs/iperf3-static/releases/tag/3.22.2). The [packaging script](../packaging/windows.py) pins SHA-256 for the ZIP, both binaries and the matching Cygwin binary and source archives. It verifies the DLL against the Cygwin distribution and obtains the iPerf3 license from [the pinned upstream source](../packaging/iperf3.json). Verified downloads are cached under `bin/windows-cache/`. If a mirror removes a version, obtain the same archive from a trusted mirror and check its pinned digest before reuse.

The installer includes [Cygwin's licensing terms](https://cygwin.com/licensing.html), the GPL and LGPL texts and the full matching `cygwin-3.6.12-1-src.tar.xz` source package alongside the separate `cygwin1.dll`. Keep these together when redistributing. No engine download is required at runtime.

## Windows acceptance

Windows builds run Go tests against the extracted engine. To repeat them after installation, run the following in PowerShell from a checkout with a built dashboard.

```powershell
$env:IPERF3 = Join-Path $env:LOCALAPPDATA 'Programs\WiFi Test\iperf3.exe'
go vet -tags desktop ./...
go test -count=1 -tags desktop . ./internal/control ./internal/iperf ./internal/network
```

The tests cover listener ownership, one-off servers, cancellation and port reuse, TCP and UDP loopback, idle and loaded RTT, the local dashboard and radio conversions. An optional recycle test moves one disposable file from a temporary directory into the signed-in user's Recycle Bin. Set `WIFI_TEST_RECYCLE=1` only on a test desktop for that check.

Before publishing, verify installation, upgrade and uninstall with a Windows x64 account whose path contains spaces and Chinese characters. Check idle startup, both languages and modes, simultaneous client and server, a busy port, denied firewall access, cancellation, Explorer and the Recycle Bin. Close the launcher during a transfer and verify only its managed processes exit. Restart and confirm saved history and profiles remain. On a wireless PC, check the route and radio samples against driver readings. Repeat TCP and UDP in each direction with a wired LAN peer. Record the OS build, adapter and driver, installer hash, test parameters and raw results. Cross-compilation and extraction alone leave these checks open.
