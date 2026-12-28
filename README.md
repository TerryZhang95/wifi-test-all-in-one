# WiFi Test All-in-One

Run a small Go server on a computer and open its local URL on a phone or laptop. A single browser test measures HTTP download, upload, latency, and jitter over the local network.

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

**Preview only.** Until [the server PR](https://github.com/TerryZhang95/wifi-test-all-in-one/pull/4) and [the browser PR](https://github.com/TerryZhang95/wifi-test-all-in-one/pull/5) land on `main`, use a fresh checkout and combine the two branches locally. The last command copies the browser files into the working tree. Skip this block if your checkout already contains both components.

```sh
gh repo clone TerryZhang95/wifi-test-all-in-one
cd wifi-test-all-in-one
git switch --detach origin/feat/backend
git restore --source=origin/feat/frontend -- web
```

Build from the repository root on either Apple Silicon or Intel. The frontend build creates `web/dist`, which Go embeds in the executable.

```sh
npm ci --prefix web
npm run build --prefix web
go build -trimpath -o wifi-test .
./wifi-test
```

To install this build for your user account, stop the server with Ctrl+C and follow [the binary installation steps](#install-an-existing-binary) from the repository root. Rebuild both the frontend and executable after UI changes.

## Run a test

1. Connect the server to your access point by Ethernet if possible. Use a trusted LAN with client isolation disabled.
2. Keep the server running in Terminal. Allow LAN access if your firewall prompts you.
3. Connect the test device to Wi-Fi and open a printed LAN address, for example `http://192.168.1.50:8080`. Choose the address on the device's network.
4. Start a test and keep the tab visible. The two transfers each take about 11 seconds and can use several gigabytes. Press Ctrl+C in the server terminal when finished.

There is no login or TLS. Avoid running on an untrusted network or exposing the port to the internet. Bind a specific interface with `./wifi-test -addr 192.168.1.50:8080`. Use `127.0.0.1:8080` for a same-machine check.

Download and upload are relative to the browser. Results include browser, server, and network overhead. Jitter describes variation in HTTP round-trip times. A loopback check does not measure Wi-Fi. If both devices use Wi-Fi, they can share airtime.

## Verify a source build

After building the frontend, run the browser logic and Go tests from the repository root.

```sh
npm test --prefix web
go test -race ./...
```

See the [development plan](docs/development-plan.md) for measurement definitions and the [HTTP contract](docs/api.md) for implementation details.
