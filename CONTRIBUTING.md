# Contributing to WiFi Test

Use the [architecture guide](docs/architecture.md) to locate the code for a change. The [browser quick test](docs/browser.md) and the [native Mac dashboard](docs/native.md) share a frontend but use different servers.

For platform changes, follow the [acceptance checklist](docs/platform-plan.md) and the build instructions for [Linux](docs/linux.md), [Windows](docs/windows.md), [iOS](docs/ios.md) or [Android](docs/android.md). Run [embedded engine tests](mobile/engine/README.md) on a Mac, then run `mobile/build.sh macos` and `python3 mobile/smoke.py` to check the bridge. Report target OS, architecture and which checks actually ran. Separate cross-compilation results from device measurements.

## Language

Write GitHub issues and pull requests in English, including titles, descriptions, comments and reviews. Repository documentation and the application continue to support both English and Simplified Chinese.

## Report a problem

Search the existing issues first. Include the build version, operating system, browser, test mode, reproduction steps, expected result and actual result. For measurement problems, include the protocol, direction and whether the traffic used loopback, Wi-Fi or Ethernet. A loopback run checks functionality only.

Remove addresses, profile names, notes and local paths from logs and screenshots. For security-sensitive reports, follow [SECURITY.md](SECURITY.md).

## Set up a working copy

Use Git, Go 1.26.12 or later, Node.js 22.12 or later on a supported LTS line, and npm. Go race tests need cgo and a C compiler. For the Mac desktop app, use an Apple Silicon Mac with Xcode Command Line Tools.

Fork the repository on GitHub and replace `YOUR-USERNAME` below with the owner of your fork. If you have write access, you can clone the project directly. Run subsequent commands from the repository root.

```sh
git clone https://github.com/YOUR-USERNAME/wifi-test-all-in-one.git
cd wifi-test-all-in-one
git switch -c fix/describe-the-change
npm ci --prefix web
npm run build --prefix web
go build -trimpath -o wifi-test .
```

Go embeds `web/dist`. Rebuild the web bundle after switching commits or editing frontend files, then rebuild the executable. The console binary serves HTTP quick tests. A source archive can produce a development build. Installer builds require [Git history](docs/versioning.md).

## Run locally

### Browser quick test

Start the Go server on loopback in one terminal.

```sh
./wifi-test -addr 127.0.0.1:18081
```

Open <http://127.0.0.1:18081/> to check the embedded bundle. For frontend development, run `npm run dev --prefix web` in a second terminal and open <http://127.0.0.1:18082/>. [Vite](web/vite.config.js) requires port 18082 and proxies `/api` to port 18081. Use the Vite page for live edits to the browser quick test. Stop each process with Ctrl+C.

### Native dashboard on macOS

The native dashboard needs the desktop host and an iPerf3 executable beside it. Use the [package inspection steps](packaging/README.md#check-a-package-without-installing) on a trusted build to set `engine` to the extracted binary. If you already installed WiFi Test, you can instead set `engine="/Applications/WiFi Test.app/Contents/MacOS/iperf3"`. Continue in the same shell from the repository root.

```sh
mkdir -p bin/dev
cp "$engine" bin/dev/iperf3
npm run build --prefix web
go build -tags desktop -o bin/dev/WiFiTest .
test_home=$(mktemp -d) && HOME="$test_home" bin/dev/WiFiTest --native-control
```

Open the printed URL and try the [local self-test](docs/native.md). This temporary home keeps test history and saved profiles separate from your normal data. Use Ctrl+C to stop the dashboard and its managed tasks. The temporary directory remains available for inspection.

## Check your change

Run the checks that cover the change. For a typical code change, first run the frontend tests and rebuild the embedded assets.

```sh
npm test --prefix web
npm run build --prefix web
go vet ./...
go test -race -count=1 ./...
```

For desktop changes on macOS, also run the desktop checks. Set `IPERF3` to the absolute path of a trusted bundled engine to include loopback tests. Set `WIFI_TEST_LOCAL_BONJOUR=1` to exercise the local discovery daemon. Without those settings, the corresponding integration tests skip.

```sh
go vet -tags desktop ./...
IPERF3="$PWD/bin/dev/iperf3" WIFI_TEST_LOCAL_BONJOUR=1 \
  go test -race -count=1 -tags desktop ./...
```

- **Frontend** — Follow the [design system](docs/frontend-design-system.md) and [frontend guide](docs/frontend-plan.md). Use the shared theme and controls. Check English and Simplified Chinese, both themes, narrow windows and keyboard access. Keep UI strings in the translation layer and preserve raw data and units.
- **Measurement and history** — Include regression cases for any changed calculation or stored format. Use isolated records for deletion tests. See the [Mac client cases](docs/mac-client-test-plan.md) and [wireless timeline](docs/mac-wifi-timeline.md).
- **Comparison tools** — Run `python3 -m unittest discover -s tools/compare -p 'test_*.py'`. The [Docker experiments](tools/compare/README.md) are optional for application development.
- **Documentation** — Check relative links and run affected examples from a fresh working copy when practical.

## Send a pull request

Keep the diff focused and target `main`. Describe the user-visible effect, link the relevant issue, and list the commands you ran, their results and anything untested. Include sanitized screenshots for visual changes. Keep local logs, binaries, raw measurements and personal settings out of the commit.

Maintainers review the final diff and rerun affected checks when the branch changes. They build distribution packages from the merged commit on `main`. Contributors can leave version numbering and release artifacts to the [build tools](docs/versioning.md).
