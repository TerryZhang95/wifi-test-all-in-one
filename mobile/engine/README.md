# In-process iPerf3 client

The mobile apps build this private static library through
[`mobile/build.sh`](../build.sh). The desktop app continues to use a bundled
executable. The Go binding is enabled only with cgo and the `libiperf` build
tag. `iperf.NewEmbedded()` accepts client tests, skips desktop listener probes
and disables the external ping helper. It receives JSON events through a C
callback, so the same Go validation and result parser apply to both engines.

## Building the engine on its own

Run these commands from the repository root on an Apple Silicon Mac with
Command Line Tools, Go, Bash, Python 3, curl and make. Set `IPERF3` to the
absolute path of the pinned iPerf3 CLI to run the local peer for the
integration test. Without that variable only the loopback transfer test
is skipped in the embedded suite.

```sh
out=$(mktemp -d /tmp/wifi-engine.XXXXXXXX)
mobile/engine/build.sh macos "$out"
CGO_ENABLED=1 CGO_CFLAGS="-I$out/include" CGO_LDFLAGS="-L$out/lib" \
  go test -race -tags libiperf -run '^TestEmbedded' -count=1 ./internal/iperf
```

Use a fresh output directory for each rebuild so Go invalidates its external
library cache. Each target writes `include/mobile_iperf.h`, `lib/libiperf.a`
and `LICENSE`. Include the license with the app and link the archive in the
final iOS link step.

| Target | Required toolchain |
| --- | --- |
| `macos` | Host clang for engine tests |
| `ios`, `ios-simulator` | Xcode with the matching SDK, arm64, iOS 16 minimum by default |
| `android-arm64`, `android-x86_64` | Android NDK at `ANDROID_NDK_HOME`, API 28 by default, Linux x86-64 or Mac host |

`IOS_MIN_VERSION` and `ANDROID_API` override the deployment targets for
standalone builds. The Android archive contains position-independent code.
The final shared library linker controls ELF page alignment.

## Source and lifecycle

The build verifies the source and license SHA-256 values in
[`packaging/iperf3.json`](../../packaging/iperf3.json) before using the
release. Set `IPERF_ARCHIVE` to use a cached tarball with the same verification.
`prepare.py` adapts only a temporary source tree. Review those changes when
updating the pin. They remove server and CLI entry points, signal and exit
helpers, replace file-backed buffers with anonymous memory, and replace
thread cancellation with socket shutdown and joined workers. The client
uses platform randomness and does not install a process-wide signal handler.

One native session runs at a time because iPerf3 shares error and timer
state. A queued caller can cancel independently. During cancellation, the
engine signals an active peer and shuts down the tracked sockets. It waits
for workers to finish before releasing descriptors and callback state.
The next test allows a short interval for a persistent peer to reset.
The tests exercise refused connections, stalled handshakes, cancellation
in both directions, restart, TCP and UDP samples and receiver summaries.
Host tests do not verify device permissions or physical Wi-Fi throughput.
