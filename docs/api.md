# HTTP contract for v0.1.0

Serve the UI and API on one origin. Use HTTP on a trusted local network. The default listen address is :8080. Use `-addr 127.0.0.1:18081` for local tests. No credentials, cross-origin access, caching, or compression are required. Send Cache-Control no-store on every API response.

| Request | Success response |
| --- | --- |
| GET /api/info | 200 application/json with the limits below |
| GET /api/ping | 204 with an empty body |
| GET /api/download | 200 application/octet-stream, streamed until client cancellation or the 20 s limit |
| POST /api/upload | 200 application/json reporting the byte count of the complete body |

## Fixtures

The info response uses seconds for the two limits on transfer time.

```json
{"version":"0.1.0","maxUploadBytes":8388608,"downloadLimitSeconds":20,"uploadLimitSeconds":15}
```

POST three binary bytes with Content-Type application/octet-stream. A successful response must match the payload size exactly.

```json
{"receivedBytes":3}
```

Reject an empty upload (400), a cross-origin browser request (403), an unsupported method (405), an oversized upload (413), an unsupported upload media type (415), and a busy transfer slot (429). Return short plain-text error messages. Clients must check status before reading the body. A timeout may close the connection. Never count a partial request as successful.

## Run sequence

Use a single foreground browser and serialize the phases. Bound concurrent transfers on the server (up to two to allow cancellation overlap). Close the download reader before uploading. If a transfer ends early, a request fails or a page becomes hidden, end the run and allow a clean retry. Treat aborted streams as expected on the server.

Use the [measurement contract](development-plan.md#measurement-contract). Take ten HTTP samples after one warm-up request. Download one continuous stream for a one-second warm-up and ten measured seconds. Exclude reads through the warm-up boundary. Upload bounded requests sequentially with one second of warm-up and ten measured seconds. Start a fresh timing window after the last warm-up acknowledgement. Allow the final measured request to finish within its deadline. Use the worker's actual elapsed time and confirmed bytes. No remote scripts or fonts.
