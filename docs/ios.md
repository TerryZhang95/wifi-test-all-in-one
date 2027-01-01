# WiFi Test for iPhone and iPad

This foreground client targets iOS and iPadOS 16+ on arm64. It links the pinned iPerf3 client into the app. The dashboard runs in a WKWebView and makes control requests to a random loopback port. The phone does not listen for incoming iPerf3 tests.

## Build

Use an Apple Silicon Mac, full Xcode with the iOS SDK and an installed arm64 simulator runtime, Git with the full repository history, Go 1.26.12+, Node.js 22.12+ with npm, Python 3, curl and make. Select Xcode in its Locations settings. In a clean checkout, run these commands from the repository root.

```sh
mobile/ios/test.sh
mobile/ios/build.sh ios-simulator
xcrun simctl list devices available
# Boot the desired simulator in Xcode first.
xcrun simctl install booted bin/mobile/ios/iphonesimulator/WiFiTest.app
xcrun simctl launch booted com.github.terryzhang95.wifitest
```

The build fetches and verifies the pinned engine, builds the dashboard, compiles the two static libraries, generates an opaque icon from the shared artwork and bundles licenses. The script checks the finished app for the expected arm64 platform, deployment target, version, bridge and iPerf3 symbols, localizations and licenses. Rerun the script after changes to Go, iPerf3 or the dashboard. The simulator build and the device build use different libraries even on the same CPU.

For a device, run `mobile/ios/build.sh ios` to produce an unsigned compile check in `bin/mobile/ios/iphoneos/`. Open `mobile/ios/WiFiTest.xcodeproj`, select the WiFiTest target, choose your development team and a bundle ID available to it, then run on a connected device. If the default ID is already provisioned for your team, `DEVELOPMENT_TEAM=YOUR_TEAM_ID mobile/ios/build.sh ios` requests signing with that team. Keep signing changes local. An unsigned build cannot be installed on an iPhone. This process does not submit anything to the App Store.

## Use and privacy

1. Start an iPerf3 server on another device on the same network. Keep that device reachable while testing.
2. Enter its IPv4 address and port (usually 5201) or open the server QR link with the app. Check both fields, select TCP or UDP and start a test. Allow local network access when prompted. If the first request timed out during the prompt, retry. After a denial, enable WiFi Test in Settings → Privacy & Security → Local Network.
3. Keep the app visible. Entering the background cancels the test. A changed Wi-Fi or Ethernet IPv4 prefix resets the local session. No eligible prefix disables testing.
4. Results live under the app’s private Application Support/Results directory. New filenames use the device’s local time to the second. Save JSON or CSV through the Files picker before removing the app. Each export accepts up to 1 MiB. Deleting a record permanently removes the private file. Exported copies remain.

The app requests no location permission. Only a unique interface match to the actual source can identify Wi-Fi or Ethernet. Uncertain paths remain unknown. The simulator does not supply measured RSSI for this feature. See [local testing](local-testing.md). It does not expose desktop-only Wi-Fi radio readings, server controls, Bonjour browsing or RTT tools. The [ATS exception](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsexceptiondomains) names only 127.0.0.1. Both the page and its export messages must come from the current loopback session. The local network permission applies separately to outbound tests.

## Verification

`mobile/ios/test.sh` uses macOS command-line tools to parse the project, resources and Swift sources, compile the URL and export guards, and exercise the interface reader. It does not type-check UIKit or link the iOS libraries. For a target check, run both builds above, then test portrait, landscape, keyboard, light and dark dashboard themes, English and Chinese, cancellation, Files save and cancel, relaunch and deletion. Verify that the safe area leaves all controls accessible.

Use a physical device for [local network permission](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy), actual Wi-Fi throughput, switching networks and background cancellation. Check TCP and UDP in each direction against the same wired peer. Compare the saved receiver values with the peer’s output. Simulator network behavior cannot validate radio performance.
