# Native TCP and UDP engine

Create a client with `iperf.New(absoluteExecutablePath)`. Use
`client.NewIndependent()` for a listener that can run alongside it.
The [Mac host](../../docs/architecture.md) selects the trusted executable,
authorizes [local requests](../../docs/native.md), checks the subnet and
interface, and keeps the browser quick test on a separate listener.
Give the manager a validated IPv4 address and a port from 1024 to 65535.
The manager never invokes a shell or looks up the executable on PATH.

- `Start(spec)` reserves the manager and immediately returns the starting
  snapshot. Invalid requests fail synchronously. Binding, connection and
  engine errors arrive in later snapshots. Use the task ID to discard stale
  responses and the increasing sequence to order updates.
- `Snapshot()` returns a copy, including previous successful directions in the
  current task. Elapsed time refers to the current phase on the host clock in
  seconds, refreshed on polling at 100 ms resolution. An absent rate is null.
- `Cancel(id)` waits for the active process to exit. The manager can then start
  another task. `Close()` waits in the same way and permanently disables starts.
  The idle, complete, cancelled and error phases hold no active child.
- `SetOnFinish(fn)` receives one private copy of each terminal snapshot,
  including server stops and client cancellations. It runs without the manager
  mutex. New starts remain blocked until it returns. Do not call `Close` from
  this callback because `Close` waits for the handler to finish.

## Roles

A server spec includes only role `server`, address and port. The manager tests
the bind, launches iPerf3 and checks the child process's listening socket
using `/usr/sbin/lsof` on macOS. If socket inspection is unavailable, it falls
back to a TCP connection to check its own listener. A disconnected client or
a probe can generate an iPerf3 error event while the listener remains usable.
A connected peer appears only after the iPerf3 start event. The listener
stays active between tests until the user stops it or the host shuts down.
The server sets a 35-second duration limit and a 35-second watchdog from
the start event.
A watchdog timeout stops the listener. Reopen it to accept more tests.

For a client targeting this Mac, the host sets `Spec.LocalTarget` using its
interface list. The manager checks local listening sockets without opening a
test connection. If inspection is unavailable, it lets the iPerf3 handshake
determine reachability. Remote targets go straight to the actual test without
a separate TCP probe, preserving one-off servers.

A client spec adds direction (`download`, `upload` or `both`), streams,
protocol (`tcp` or `udp`), optional latency probing (`latency`),
duration (5, 10 or 30 seconds), warmup (0 or 1 second), and runs (1 or 3).
Omitting the protocol selects TCP. TCP uses 1 or 3 streams and no bitrate
target. UDP uses a single stream, 1200-byte payloads and a required integer
`bitrate` from 1 to 1000 Mbps. The control connection still uses TCP. Allow
both TCP and UDP to the selected server port for a UDP test.
Both directions run sequentially, reverse download first. Rounds have a
five-second gap. A refused or busy connection gets one retry after 250 ms
before transfer starts. The per-direction deadline in seconds is
`min(35, duration + warmup + 5)`, including connection and retry.

## Reading measurements

The bundled iPerf3 3.22.2 CLI emits line-delimited JSON. Each snapshot retains
the measured `samples` across all directions and rounds. Each interval has
engine start and end times in seconds within that direction, a Mbps rate and
the local `sender` flag. Upload samples show sending speed. Download samples
show receiving speed. Omitted warmup intervals are excluded.

Final rates come from the receiver's `sum_received.bits_per_second` divided by
1,000,000. Each direction requires an ordered start and end, a receiver summary
covering the requested duration within a half-second lower tolerance, and a
clean process exit. UDP also requires receiver packet counts, loss percentage
and jitter in ms. Zero received bytes and rate are valid only for an explicit
100% loss report with a positive packet count. A missing report fails the
test. The UDP result adds `payloadBytes`, `packets`, `lostPackets`,
`lostPercent` and `jitterMs`. TCP omits these fields.

With `latency: true`, the macOS engine enters `latency` once for five idle
ICMP probes to the same IPv4 target. It samples again at one-second intervals
during each measured direction. A median `idleMs` or `loadedMs` needs at
least three distinct valid replies and 60% of planned probes. Failure to run
`/sbin/ping` or insufficient replies leaves the affected RTT absent. The
iPerf3 test continues. `localAddress` is the first observed stream source.
If streams, directions or the idle probe disagree on that address,
`pathChanged` becomes true and RTT values are suppressed.

## Local checks on macOS arm64

Run from the repository root. Set `IPERF3` to the absolute path of the trusted
binary to include loopback tests. Without it, these integration tests skip.

```sh
go vet ./internal/iperf
IPERF3="/Applications/WiFi Test.app/Contents/MacOS/iperf3" go test -race -count=1 ./internal/iperf
```

The integration tests use ephemeral IPv4 loopback ports and generate sustained
local traffic. They cover a bare TCP disconnect, cancellation and immediate
reuse, three-stream TCP, UDP in both directions, idle and loaded RTTs on
macOS, cancellation of a probe, a standard CLI client, occupied and
closed ports and explicit listener cleanup. Fixture tests
exercise malformed output, receiver selection, nonzero exits, three rounds,
cancellation during a pause and concurrent callers. Loopback validates
interoperability on one computer. Wi-Fi comparisons require a separate peer.
