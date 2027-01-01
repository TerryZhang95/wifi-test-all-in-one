# Browser quick test

A phone, tablet or laptop can measure HTTP throughput to a computer on the same LAN. The visiting device needs only a browser. Use the [native dashboard](native.md) for iPerf3, UDP loss and jitter, wireless samples, saved profiles or persistent test history.

## Start one server

Use a trusted network. The quick test serves plain HTTP without a login. Anyone who can reach the port can transfer data. A run can move several gigabytes.

- **Mac app** — Stop the native dashboard if it is running. Select **Browser quick test** and click **Start sharing**. Use **Stop sharing** when finished.
- **Terminal** — [Build the console executable](../README.md#build-from-source) and run `./wifi-test` from its directory. It listens on port 8080 on all interfaces by default. Press Ctrl+C to stop it. Running both servers on the same address and port will fail.

To limit the console server to one interface, substitute an IPv4 address assigned to the server. For a software check on one computer, use the loopback command instead.

```sh
# Example LAN interface
./wifi-test -addr 192.168.1.50:8080

# Local browser only
./wifi-test -addr 127.0.0.1:8080
```

### Install an existing binary

If you already have a trusted console binary for your platform, you can copy it to your user account on macOS. This replaces any earlier copy at the same destination. The Mac app bundle has a separate launcher.

```sh
mkdir -p "$HOME/.local/bin"
install -m 755 ./wifi-test "$HOME/.local/bin/wifi-test"
"$HOME/.local/bin/wifi-test" -addr 127.0.0.1:8080
```

## Run a test

1. Connect the server by Ethernet if possible. Connect the test device to Wi-Fi. If both ends use Wi-Fi, both links may consume airtime.
2. On the visiting device, open the server's displayed LAN URL, for example `http://192.168.1.50:8080`. A loopback address on the phone points back to the phone.
3. Choose **Start**. Keep the page visible until it finishes. Switching away interrupts the run. **Cancel** also stops a sequence during the pause between runs.
4. Read download and upload from the visiting device's perspective. Stop sharing when done.

If the page does not open, check the displayed port, local network permissions, firewall and access point client isolation. A busy server can reject overlapping transfers. Wait for other tests to finish and retry. See the [HTTP endpoints and limits](api.md).

## Save and export

After all runs finish, select **Save in this browser**. IndexedDB stores the settings used at start, times, HTTP samples and per-run results under the current origin. Changing the scheme, host, port or browser gives a different history. View or delete individual tests, or confirm **Clear all** to remove this origin’s saved tests. Clearing site data can also remove them.

Export JSON for the full record or CSV for one row per run. These downloads work even when local storage fails. Cancelled and interrupted tests cannot be saved. No saved record is sent to the server or added to native history.

## Advanced settings

Choose **Advanced**, adjust the fields and select **Apply**. **Cancel** discards edits. **Restore defaults** takes effect after **Apply**. Reloading clears the test configuration and unsaved results. The browser can remember language and theme separately.

| Setting | Default | Effect |
| --- | --- | --- |
| Direction | Download then upload | Run either direction alone or both in sequence. |
| Duration per direction | 10 s | Measured time after warm-up. Available durations depend on server limits. |
| Transfer block size | Auto | The client adapts upload bodies and the server writes downloads in 128 KiB blocks. A fixed size controls HTTP payloads or server writes, independent of Wi-Fi frame size. |
| Report interval | 200 ms | Target spacing of live readings. Slow reads or acknowledgements can extend the interval. |
| Warm-up per direction | 1 s | Excluded from the measured bytes and elapsed time. |
| Runs | 1 | Choose 1, 3 or 5 runs. The final summary takes the median of each metric across runs. |
| Pause between runs | 5 s | Appears for multiple runs. No pause follows the last run. |

The estimate excludes latency probes and network overhead. For example, three download-only runs at 10 s with 1 s warm-up each and two 5 s pauses take about 43 s before overhead.

## Measurement contract

- **Latency** is the median duration of ten sequential HTTP ping requests after one discarded warm-up request.
- **Jitter** is the mean absolute difference between consecutive ping durations. Ten samples give nine differences. This describes HTTP timing and uses a different method from the native UDP test.
- **Download** counts bytes read by the browser from a continuous stream during the measured phase. The last read can cross the requested time boundary.
- **Upload** counts a request only after the server confirms the exact body size. Warm-up requests finish before timing starts. At the cutoff, the browser stops issuing new requests and waits for outstanding acknowledgements.
- **Rate** in decimal Mbps equals measured bytes × 8 divided by elapsed seconds and by 1,000,000. The final result uses the whole measured window through the last read or acknowledgement. Live readings use shorter intervals.

Browser scheduling, HTTP processing and the server can all limit the result. It describes this path and workload. A local loopback run bypasses the wireless link. See [measurement code](../web/src/measure.js) and [test settings](../web/src/settings.js) for implementation details.
