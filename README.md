# WiFi Test All-in-One

Run a small Go server on a computer and open its local URL on a phone or laptop. A single browser test measures HTTP download, upload, latency, and jitter over the local network.

**Development preview.** The first release is in progress. The steps below target a checkout containing both the [server](https://github.com/TerryZhang95/wifi-test-all-in-one/issues/1) and the [browser interface](https://github.com/TerryZhang95/wifi-test-all-in-one/issues/2).

## Run a test

1. Connect the server to your access point by Ethernet if possible. Use a trusted LAN with client isolation disabled.
2. Run `./wifi-test` (Windows users can run `wifi-test.exe`). Allow LAN access if your firewall prompts you.
3. Connect the test device to Wi-Fi and open a printed LAN address, for example `http://192.168.1.50:8080`. Choose the address on the device's network.
4. Start a test and keep the tab visible. The two transfers each take about 11 seconds and can use several gigabytes. Press Ctrl+C in the server terminal when finished.

There is no login or TLS. Avoid running on an untrusted network or exposing the port to the internet. Bind a specific interface with `./wifi-test -addr 192.168.1.50:8080`. Use `127.0.0.1:8080` for a same-machine check.

Download and upload are relative to the browser. Results include browser, server, and network overhead. Jitter describes variation in HTTP round-trip times. A loopback check does not measure Wi-Fi. If both devices use Wi-Fi, they can share airtime.

## Build from source

Use Go 1.25 or later, Node.js 22.12+ on a supported LTS line, and npm. Run from the repository root.

```sh
npm ci --prefix web
npm test --prefix web
npm run build --prefix web
go test -race ./...
go build -trimpath -o wifi-test .
```

The frontend build creates `web/dist`. Go embeds those files, so rebuild the executable after changing the UI. Only the executable is needed at runtime. A server-only checkout without a web package can use `mkdir -p web/dist && cp web/index.html web/dist/` for an asset delivery smoke test.

See the [development plan](docs/development-plan.md) for measurement definitions and the [HTTP contract](docs/api.md) for implementation details.
