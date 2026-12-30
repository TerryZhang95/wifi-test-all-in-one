# Native TCP engine

Create one `iperf.New(absoluteExecutablePath)` per app. The host owns session
authorization, selection of a trusted executable, local subnet and interface
checks, and exclusion of HTTP transfers. Give the manager a validated IPv4
address and a port from 1024 to 65535. The manager never invokes a shell or
looks up the executable on PATH.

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

## Roles

A server spec includes only role `server`, address and port. The host checks
that the address can be bound and probes the local TCP listener before reporting
readiness. A probe or a disconnected client can generate an iPerf3 error event
even while the listener remains usable. A connected peer appears only after
the iPerf3 start event. The server closes after ten idle minutes. It sets a
35-second server duration limit and a 35-second watchdog from the start event.
A watchdog timeout stops the listener. Reopen it to accept more tests.

A client spec adds direction (`download`, `upload` or `both`), streams (1 or 3),
duration (5, 10 or 30 seconds), warmup (0 or 1 second), and runs (1 or 3).
Both directions run sequentially, reverse download first. Rounds have a
five-second gap. A refused or busy connection gets one retry after 250 ms
before transfer starts. Each direction, including connection and retry, has
at most 35 seconds.

The bundled iPerf3 3.22.2 CLI emits line-delimited JSON. Interval sums supply
live rates only, excluding omitted samples. Only the client publishes results.
Each direction requires an ordered start and end, a positive receiver summary
covering the requested duration within a half-second lower tolerance, and a
clean process exit. Mbps is the final receiver bits per second divided by
1,000,000. Bytes and seconds come directly from the same receiver summary.
The snapshots omit terminal output and host details.

## Local checks on macOS arm64

Run from the repository root. Set `IPERF3` to the absolute path of the trusted
binary to include loopback tests. Without it, these integration tests skip.

```sh
go vet ./internal/iperf
IPERF3="/Applications/WiFi Test.app/Contents/MacOS/iperf3" go test -race -count=1 ./internal/iperf
```

The integration tests use ephemeral IPv4 loopback ports and generate sustained
local traffic. They cover a bare TCP disconnect, cancellation and immediate
reuse, three-stream download and upload, a standard CLI client, occupied and
closed ports, an accelerated idle timeout and listener cleanup. Fixture tests
exercise malformed output, receiver selection, nonzero exits, three rounds,
cancellation during a pause and concurrent callers. Loopback validates
interoperability on one computer. Wi-Fi comparisons require a separate peer.
