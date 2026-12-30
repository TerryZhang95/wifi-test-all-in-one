# Classic client with the Go upload handler

Use this adapter only for an isolated loopback comparison. It serves three supplied files from the same origin and implements the classic client's four PHP-style endpoint paths in Go. Keep the client files identical on both sides of a comparison and verify that telemetry and external ISP lookups are disabled.

From the repository root, use Go 1.26.12 or later, Bash and Python 3. Supply an absolute output path. The build script temporarily overlays the production upload limit from 8 MiB to 20 MiB so the classic desktop client can send its default body. A normal Go build retains the production limit.

```sh
go test -race ./tools/compare/classicgo
bash tools/compare/classicgo/build.sh --test
mkdir -p bin
bash tools/compare/classicgo/build.sh "$PWD/bin/classicgo"
```

Mount the executable read-only in a Linux arm64 container. Mount a trusted directory containing `index-classic.html`, `speedtest.js` and `speedtest_worker.js` read-only at `/client`. Run the executable with `-addr :8080 -dir /client` and publish port 8080 only on host address `127.0.0.1`. Start at `/`. The IP endpoint returns a fixed private address without consulting a network service.

The upload adapter supplies the binary media type when absent, strips a single identity encoding and delegates to the Go API. The production read deadline, body validation and transfer slots still apply. A successful upload returns HTTP 200 with an empty body. The separate download path allows five simultaneous requests, generates one random MiB per response and flushes it once per requested chunk.

Each upload or download emits one JSON line on stderr. Group by `event` and `outcome` and sum `bytes` across all outcomes to include partial transfers. Times are Unix milliseconds. For uploads, `bytes` counts bytes read by the handler and `contentLength` is the declared length or -1 if unknown. For downloads, these fields give the number of bytes accepted by the response writer and the target byte count. A write can succeed before the browser receives the data. An interrupted download can retain HTTP status 200, so inspect `outcome` for `complete`, `cancelled` or `error`. An unexpected EOF or reset is classified as cancellation and may also indicate a connection failure.
