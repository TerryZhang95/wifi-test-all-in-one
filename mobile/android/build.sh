#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
case "${1:-arm64-v8a}" in
    arm64-v8a) abi=arm64-v8a; target=android-arm64 ;;
    x86_64) abi=x86_64; target=android-x86_64 ;;
    *) echo "Usage: mobile/android/build.sh [arm64-v8a|x86_64]" >&2; exit 2 ;;
esac
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK directory}"
: "${ANDROID_NDK_HOME:?Set ANDROID_NDK_HOME to the NDK directory}"
command -v gradle >/dev/null || { echo 'Gradle 8.14.3 is required.' >&2; exit 1; }
version=$(node tools/version.mjs)
if [[ ${WIFI_TEST_ECHO_QA:-0} == 1 ]]; then version="$version-echoqa"; fi
code=$(git rev-list --first-parent --count HEAD 2>/dev/null || echo 1)
./mobile/build.sh "$target"
gradle -p mobile/android --no-daemon -PwifiAbi="$abi" -PwifiCode="$code" -PwifiVersion="$version" :app:assembleDebug
apk=mobile/android/app/build/outputs/apk/debug/app-debug.apk
dest="bin/mobile/WiFi-Test-$version-android-$abi-debug.apk"
python3 mobile/android/verify.py "$apk" --abi "$abi" --version "$version" --code "$code"
cp "$apk" "$dest"
echo "$dest"
