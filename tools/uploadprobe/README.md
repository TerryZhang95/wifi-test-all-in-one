# Loopback upload probe

Compare a browser with a serial HTTP/1.1 client against the same Go upload handler. Run from the repository root with Go 1.26.12 or later. For browser trials, follow the [frontend build steps](../../README.md#build-from-source) or point `-dir` at a trusted directory containing the built page.

```sh
go build -o bin/uploadprobe ./tools/uploadprobe
bin/uploadprobe serve -dir web/dist
```

The probe listens only on `127.0.0.1:18112`. In another terminal, clear previous statistics, run one trial, then collect its JSON summary. Reset only between trials. Ctrl+C prints any remaining statistics to stdout.

```sh
curl -fsS -X POST http://127.0.0.1:18112/debug/reset
bin/uploadprobe client -block 8388608 -warmup 1s -duration 10s
curl -fsS -X POST http://127.0.0.1:18112/debug/reset
```

Repeat with `-block 1048576`. For a short smoke test use `-warmup 0s -duration 1ns` to complete one POST. For a browser trial, replace the client command with a visit to [the local page](http://127.0.0.1:18112/) and run the equivalent upload workload. Keep other uploads idle.

With a 15-second deadline per request, the client repeatedly sends one zero-filled block, reads the complete acknowledgement and checks `receivedBytes`. Its JSON excludes warm-up and includes the final acknowledgement in `elapsedMs`. The measured `reused` count covers requests sent on existing connections. Throughput is acknowledged bits divided by elapsed seconds in decimal Mbps.

The server summary includes warm-up. It groups successful uploads by actual body bytes and whether the TCP connection had served any previous request. The top-level `connections` counts each connection used for uploads once per trial, including previously open connections and failed uploads. Check `errors` before interpreting a trial. Within each group, `firstReadMs`, `eofMs` and `returnMs` are mean cumulative times from handler entry to the first nonempty read, body EOF and handler return. `gapMs` averages the interval since the previous upload handler returned on the same connection in this trial. Ignore it when `gaps` is zero.

The first read may use buffered bytes. Handler return can precede delivery of the response. These timings alone cannot isolate network latency. Loopback results describe local software and transport overhead.
