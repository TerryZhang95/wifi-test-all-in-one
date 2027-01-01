# Apple Silicon preview packaging

Use an Apple Silicon Mac with Xcode Command Line Tools and the Go and Node.js toolchains listed in [Contributing](../CONTRIBUTING.md#set-up-a-working-copy). Start from a clean Git checkout with history through the [numbering baseline](../docs/versioning.md). Source archives lack the Git revision required for packaging.

Run this command from the repository root in an arm64 terminal.

```sh
./packaging/build.sh
```

The build downloads npm packages and the pinned iPerf3 source. It builds the engine locally, so you can package the app without installing iPerf3 separately.

The script builds the web assets, the Go AppKit launcher with the `desktop` tag and a separate arm64 iPerf3 executable. The app and installer target macOS 12 or later. For the browser-only console program, follow the [source build](../README.md#build-from-source). The script does not install the app or publish the package.

## App icon

The installer includes the [shared Sample Gate icon](../assets/brand/README.md) in the signed app bundle. Inspection checks the icon entry, file digest and ten icon representations with macOS `iconutil`. The normal build uses the committed icon.

## Engine and licenses

[ESnet iPerf3 3.22.2](https://github.com/esnet/iperf/releases/tag/3.22.2) ships unpatched. [The source pin](iperf3.json) records the [official release archive](https://downloads.es.net/pub/iperf/iperf-3.22.2.tar.gz), its published SHA-256 and the digest of the archive's full LICENSE. When changing the pin, verify the digest against the upstream release asset and review the license again. GitHub's automatically generated source snapshots have different hashes.

The build checks the archive before extraction and links libiperf statically into `Contents/MacOS/iperf3`. OpenSSL and iPerf3 authentication are disabled. Use only a trusted local network. The app includes `WiFi-Test-LICENSE.txt`, `Go-LICENSE.txt`, `Preact-LICENSE.txt`, `uqr-LICENSE.txt` and `iperf3-LICENSE.txt` in `Contents/Resources`. The engine is ad hoc signed first, followed by the app. The installer has no Developer ID signature or notarization. macOS may block this preview installer.

## Check a package without installing

The build expands the package and checks its architecture, signatures, library paths, license files, version and source revision. The freshly built launcher must report the expected version and commit. Inspection checks the compiler and any Go VCS metadata in the packaged launcher. Go can omit VCS metadata in a linked worktree. The compiler version appears as `goVersion` in `build.json`. Each commit has its own `bin/installers/<full Git revision>/` directory. It contains `WiFi-Test-<version>-macOS-arm64.pkg`, `WiFi-Test-<version>-SHA256SUMS.txt` and `build.json`. Keep these files together.

Run the following checks from the project root after building. The last digest should match `iperf3.sha256` in `build.json`.

```sh
version=$(node tools/version.mjs --check)
dir="bin/installers/$(git rev-parse HEAD)"
cat "$dir/build.json"
(cd "$dir" && shasum -a 256 -c "WiFi-Test-$version-SHA256SUMS.txt")
work=$(mktemp -d)
pkgutil --expand-full "$dir/WiFi-Test-$version-macOS-arm64.pkg" "$work/expanded"
app="$work/expanded/server.pkg/Payload/WiFi Test.app"
engine="$app/Contents/MacOS/iperf3"
codesign --verify --strict "$engine"
codesign --verify --deep --strict "$app"
go version -m "$app/Contents/MacOS/WiFiTest"
otool -L "$engine"
shasum -a 256 "$engine"
```

For a trusted local build, check the extracted executable in the same shell. This starts a one-shot listener on loopback for each direction. Choose another unused port if 55201 is occupied.

```sh
"$engine" --version
for direction in download upload; do
  "$engine" -s -1 -B 127.0.0.1 -p 55201 --idle-timeout 5 &
  server=$!
  sleep 1
  reverse=
  if [ "$direction" = download ]; then reverse=-R; fi
  "$engine" -c 127.0.0.1 -p 55201 -O 1 -t 5 -P 1 $reverse --json-stream
  wait "$server"
done
```

Confirm each run ends with a positive receiver summary. Loopback checks the packaged engine only. For installation acceptance, use a separate Apple Silicon Mac without development tools or iPerf3. Check fresh installation in Applications, launch, stop, restart, upgrade, removal and port release on exit. Record two-device Wi-Fi tests separately.
