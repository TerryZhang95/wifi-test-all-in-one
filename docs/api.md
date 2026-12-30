# Browser quick-test HTTP API

The [quick-test server](../internal/server/server.go) serves the UI and API on the same HTTP origin. The CLI defaults to `:8080`. For a local test, run `./wifi-test -addr 127.0.0.1:18081` from the repository root after building the CLI. The [Mac dashboard](native.md) uses a separate listener.

Use only on a trusted LAN. The server checks browser origin headers when present. Clients without browser headers can connect without credentials. API responses include `Cache-Control: no-store` and `Cross-Origin-Resource-Policy: same-origin`.

| Request | Success response |
| --- | --- |
| GET /api/info | 200 application/json with the limits below |
| GET /api/ping | 204 with an empty body |
| GET /api/download | 200 application/octet-stream, streamed until client cancellation or the 75 s limit |
| POST /api/upload | 200 application/json reporting the byte count of the complete body |

## Server capabilities

The info response uses seconds for the two limits on transfer time. A clean build reports a three-part number in `version`. A modified checkout adds `.dirty` and a missing numbering baseline produces `dev`. The `revision` field contains the full Git commit when available, or an empty string for a source archive. Older servers can omit it. Treat both as display strings. See [build versions](versioning.md). The following values illustrate a clean build.

```json
{"version":"0.1.3","revision":"0123456789abcdef0123456789abcdef01234567","maxUploadBytes":8388608,"maxParallelUploads":3,"downloadLimitSeconds":75,"uploadLimitSeconds":15,"blockSizesBytes":[16384,65536,131072,262144,524288,1048576]}
```

## Transfer sizes and deadlines

Omit `blockBytes` for the default 128 KiB download writes. To select a fixed size, use a single decimal value from `blockSizesBytes`, for example `GET /api/download?blockBytes=16384`. Empty, repeated, malformed or unsupported values return 400 before streaming. The size controls each server write. Browser reads may split or combine writes, and the network stack controls Wi-Fi frame size.

The download deadline includes warm-up and measurement. Allow up to 5 s of warm-up and 60 s of measurement within the 75 s stream limit. The HTTP server write timeout is 80 s. Check the advertised limits before starting. On older servers that omit `blockSizesBytes`, disable fixed download sizes because those servers ignore the parameter. Limit duration choices to fit the advertised stream deadline with room for overhead.

For fixed uploads, send the selected byte count as the entire POST body. Adaptive uploads may vary the size. Each request still has an 8 MiB ceiling and a 15 s deadline.

Send a single `Content-Type: application/octet-stream` header and omit `Content-Encoding`. The server reads and discards the complete body before reporting its size. Verify that the reported count matches the submitted byte length.

With the local CLI above, run this check from a second terminal.

```sh
curl -fsS -H 'Content-Type: application/octet-stream' --data-binary abc http://127.0.0.1:18081/api/upload
```

The server acknowledges all three bytes.

```json
{"receivedBytes":3}
```

The server returns plain-text errors for an empty or incomplete upload (400), a cross-origin browser request (403), an unsupported method (405), an oversized upload (413), an unsupported media type or encoding (415), or an exhausted transfer budget (429). Clients must check status before reading the body. A timeout may close the connection. Never count a partial request as successful.

## Run sequence

Use a single foreground browser and serialize the phases. The server shares four transfer slots across all clients, with at most two downloads. The fourth slot allows a previous request to finish or cancel, but any client can use it. No slot is reserved for a particular client. Concurrent clients can receive HTTP 429 even when each respects the advertised upload count. Close the download reader before uploading. If a transfer ends early, a request fails or a page becomes hidden, end the run and allow a clean retry. Treat aborted streams as expected on the server.

For the default run, use the [measurement contract](browser.md#measurement-contract). Take ten HTTP samples after one warm-up request. Download one continuous stream for a one-second warm-up and ten measured seconds. Exclude reads through the warm-up boundary.

The browser uses one request at a time for fixed-size uploads. Adaptive uploads can use up to `maxParallelUploads` simultaneous POSTs in one test. Older clients can continue sending requests sequentially. Use one request at a time on servers that omit this field.

Warm up uploads for one second and wait for all warm-up acknowledgements. Then start one shared ten-second measurement window. Stop issuing requests at the cutoff and wait for all outstanding acknowledgements within their individual deadlines. Verify each response against the size of its own request and count its bytes once. Divide the total confirmed bits by the actual elapsed time through the final acknowledgement. Never sum rates from separate timing windows.
