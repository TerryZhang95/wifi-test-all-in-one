# Security and privacy

## Report a security concern

If the repository offers **Security → Report a vulnerability**, use [GitHub's private reporting flow](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately). Otherwise, ask for a private contact in a new issue without describing the problem publicly. Wait for a private channel before sharing details.

In private, include the version or commit, operating system and version, whether you used native iPerf3 or browser sharing, what you expected and what happened. Replace personal addresses, hostnames and notes with examples. Keep session tokens, full browser captures and unredacted records out of public issues and pull requests.

## Run on a trusted network

| Entry point | Who can reach it | How to stop it |
| --- | --- | --- |
| Native dashboard | Local browser on the same computer, bound to IPv4 loopback | **Stop dashboard** or quit the app |
| iPerf3 server | Clients that can reach the selected interface and port, normally 5201 | **Stop server**, stop the dashboard or quit the app |
| Browser quick test | Anyone who can reach the shared HTTP address, normally on port 8080 | **Stop sharing** in the app or Ctrl+C in the console |

The bundled iPerf3 server accepts unauthenticated tests. The quick test uses unencrypted HTTP without authentication. Keep both services off the public internet. Do not forward their ports. Use loopback for local checks. Disabling discovery does not close a listener. Closing a dashboard tab or switching to **Client** leaves a running native server available.

## Before sharing a record

The Mac saves native test records and named profiles under `~/Library/Application Support/WiFi Test/`. Linux uses `$XDG_DATA_HOME/wifi-test/`, defaulting to `~/.local/share/wifi-test/`. Records can contain IP addresses, timestamps, notes, interface information and wireless measurements. Check JSON, CSV and screenshots before sharing. Removing an app-managed record does not remove exported copies. The browser quick test does not add records to native history.

See [native controls](docs/native.md), [browser sharing](docs/browser.md) and [package verification](packaging/README.md) for operational details.
