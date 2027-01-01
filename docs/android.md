# WiFi Test for Android

The Android 9+ (API 28+) app is a foreground iPerf3 client. It loads the shared dashboard in Android System WebView and links the pinned measurement library via JNI. Use a current WebView when available. The Android build also targets the older WebView 66 shipped with the Android 9 AOSP emulator. The app does not open an iPerf3 server on the phone.

## Build and install a debug APK

Use macOS or Linux x86_64 with Bash, Git and full repository history, Go 1.26.12+, Node.js 22.12+ with npm, Python 3, make, curl, JDK 17 and Gradle 8.14.3. Install the Android SDK after reviewing the [SDK license terms](https://developer.android.com/studio/terms). The project uses Android Gradle Plugin 8.11.1, compile and target SDK 36, Build Tools 35.0.0, Platform Tools and NDK r28c. Set `JAVA_HOME` to the JDK and `ANDROID_HOME` to your SDK directory. From the repository root run the following commands.

```sh
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/28.2.13676358"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
mobile/android/test.sh
mobile/android/build.sh arm64-v8a
adb devices
adb install -r "bin/mobile/WiFi-Test-$(node tools/version.mjs)-android-arm64-v8a-debug.apk"
adb shell am start -n com.github.terryzhang95.wifitest/.MainActivity
```

For an x86_64 emulator substitute `x86_64` in the build command and APK path. Apple Silicon emulators normally need the arm64 build. Check with `adb shell getprop ro.product.cpu.abi`. Select a single authorized target with `adb -s SERIAL` if multiple devices are connected.

The script verifies the pinned iPerf3 source, builds the shared dashboard and native library, then packages the selected ABI and licenses. Before copying the APK to the output directory, the script checks the signature, permissions, SDK versions, native architecture, 16 KiB alignment, JNI exports and licenses. Rerun it after changes to the dashboard, Go or the engine. The APK uses local debug signing. Keep the debug key private and use a separate signing process for distribution.

## Use and privacy

1. Start an iPerf3 server on another device on the same LAN. Enter its IPv4 address and port (usually 5201) in WiFi Test. You can also open a WiFi Test server QR link to fill both fields. Verify them, choose TCP or UDP and start a test.
2. Keep the app visible. Moving it into the background cancels the active test. The app uses Wi-Fi and Ethernet IPv4 prefixes and refreshes the session when they change. Without an eligible interface the dashboard disables testing.
3. Results are stored under the app’s private files/Results directory. New filenames use the phone’s local time to the second. Earlier UTC names remain readable. Use the system document picker to save a JSON or CSV copy of up to 1 MiB. Deletion removes the private file permanently and leaves copies alone. Uninstalling removes private data. The app excludes private result files and WebView data from Android cloud backup and device transfer. Export the records you want to keep before changing phones.

The manifest requests Internet and network state access. On API 28–30 it also requests Wi-Fi state access for the legacy radio API. When the actual transfer source identifies one Wi-Fi interface, the client may record RSSI, frequency and separate transmit and receive link rates. Unavailable metrics are omitted. Emulator samples are labelled. The app does not collect SSID or BSSID. It needs no location or shared-storage permission. The WebView permits cleartext HTTP only to 127.0.0.1, checks the session’s exact origin, blocks external navigation and disables file and content URL access. The standard client has no RTT, Bonjour or server controls. See the [local test guide](local-testing.md) for emulator-only checks.

## Verification

`mobile/android/test.sh` requires a JDK only. It checks the dashboard URL, resource restrictions, export names and UTF-8 size limits. Run `gradle -p mobile/android :app:tasks` to check plugin configuration. A complete check also requires building and installing the APK.

On API 28 and API 36, verify both languages, portrait and landscape, both dashboard themes, safe areas, keyboard access, cancellation, network changes, saved results after restart and document picker save and cancel. On Android 15+ the app applies [system bar, cutout and keyboard insets](https://developer.android.com/develop/ui/views/layout/edge-to-edge) around the WebView. Check both gesture and three-button navigation. Verify TCP and UDP in each direction on a physical device with a wired peer. Compare saved receiver values with peer output. An emulator’s virtual LAN can differ from the host’s subnet and cannot establish Wi-Fi performance.
