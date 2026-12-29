# Local desktop packaging

Run `./packaging/build.sh` from the project root on macOS. Install the Go and Node toolchains described in the [source build](../README.md#build-from-source), Xcode Command Line Tools and NSIS 3 (`brew install makensis`). Make sure `makensis` can find its standard include files. No Windows VM is needed to create the installer.

The script bundles the client once and builds the server with the `desktop` tag. Both native launchers use the same embedded assets and HTTP server as the CLI. The macOS app uses AppKit and the Windows executable uses Win32. A standard `go build .` still builds the console application.

Use a clean checkout with history through the [numbering baseline](../docs/versioning.md). Each source commit gets its own `bin/installers/<full Git revision>/` directory. Two branches can therefore produce the same [numeric version](../docs/versioning.md) without overwriting each other’s files. For example, a build of version `0.1.3` produces the following files.

- `WiFi-Test-0.1.3-macOS-universal.pkg`
- `WiFi-Test-0.1.3-Windows-x64-Setup.exe`
- `WiFi-Test-0.1.3-SHA256SUMS.txt`
- `build.json` with the version, full revision and SHA-256 digest for each installer

The macOS Info.plist and Windows installer comments retain the full Git revision. Keep the manifest and checksums alongside the installers. To check a build from the current commit, run these commands from the repository root.

```sh
cd "bin/installers/$(git rev-parse HEAD)"
cat build.json
shasum -a 256 -c WiFi-Test-*-SHA256SUMS.txt
```

## Preview checks

Run these commands from the repository root after bundling the client.

```sh
go test -race ./...
go test -race -tags desktop ./...
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go vet -tags desktop ./...
```

The desktop test uses a loopback listener to check port contention, repeated starts, a successful HTTP response, shutdown and restart. On macOS inspect the extracted package with `pkgutil --expand-full`, check both architectures with `lipo -archs`, and verify the application with `codesign --verify --strict --all-architectures`. The app has an ad hoc signature. The package has no Developer ID signature or notarization. The Windows installer has no Authenticode signature.

For the macOS preview, test installation, launch, duplicate launch, stop, restart, port conflicts, upgrades and removal. Confirm the listening port is released on exit.

For the Windows preview, verify the installer checksum against the generated SHA-256 manifest. Test and extract the NSIS archive, then check for the x64 GUI executable and uninstaller. Record this as package verification only. It gives no evidence of Windows runtime behavior.
