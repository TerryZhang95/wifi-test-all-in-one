#!/usr/bin/env bash
# Build one mobile ABI, including the exact dashboard and license files.
set -euo pipefail
cd "$(dirname "$0")/.."
target=${1:?usage: mobile/build.sh ios|ios-simulator|android-arm64|android-x86_64|macos}
export ANDROID_API=28 IOS_MIN_VERSION=16.0
base="$PWD/bin/mobile"
tags=libiperf
if [[ ${WIFI_TEST_ECHO_QA:-0} == 1 ]]; then
    case "$target" in
        macos|android-arm64|android-x86_64|ios-simulator) tags=libiperf,echoqa ;;
        *) echo "Echo QA is limited to development hosts and emulator builds." >&2; exit 2 ;;
    esac
fi
mode=c-shared
flags=""
link=""
case "$target" in
    ios|ios-simulator)
        platform=ios arch=arm64 mode=c-archive
        sdk=iphoneos
        triple=arm64-apple-ios$IOS_MIN_VERSION
        if [[ $target == ios-simulator ]]; then sdk=iphonesimulator; triple=$triple-simulator; fi
        compiler=$(xcrun --sdk "$sdk" -f clang)
        sysroot=$(xcrun --sdk "$sdk" --show-sdk-path)
        flags="-target $triple -isysroot \"$sysroot\""
        out="$base/ios/$sdk/libwifitest.a"
        ;;
    android-arm64|android-x86_64)
        platform=android arch=arm64 abi=arm64-v8a triple=aarch64-linux-android
        if [[ $target == android-x86_64 ]]; then arch=amd64 abi=x86_64 triple=x86_64-linux-android; fi
        case "$(uname -s)" in Darwin) host=darwin-x86_64;; Linux) host=linux-x86_64;; *) exit 2;; esac
        export PATH="${ANDROID_NDK_HOME:?set ANDROID_NDK_HOME}/toolchains/llvm/prebuilt/$host/bin:$PATH"
        compiler=$triple$ANDROID_API-clang
        link=-Wl,-z,max-page-size=16384
        command -v "$compiler" >/dev/null
        out="$base/android/$abi/libwifitest.so"
        ;;
    macos)
        # Host-only smoke test of the same C ABI. Never ship this library.
        platform=darwin arch=arm64 compiler=clang
        out="$base/host/libwifitest.dylib"
        ;;
    *) echo "Unknown target: $target" >&2; exit 2 ;;
esac
work=$(mktemp -d /tmp/wifitest.XXXXXXXX)
trap 'rm -rf "$work"' EXIT
mobile/engine/build.sh "$target" "$work"
npm --prefix web ci
if [[ $platform == android ]]; then export VITE_ANDROID_WEBVIEW=1; fi
npm --prefix web run build
version=$(node -p 'require("./packaging/iperf3.json").version')
app=$platform
if [[ $target == macos ]]; then app=ios; fi
mkdir -p "$(dirname "$out")" "$base/licenses"
node packaging/licenses.mjs "$base/licenses"
cp "$work/LICENSE" "$base/licenses/iperf3-LICENSE.txt"
CGO_ENABLED=1 GOOS="$platform" GOARCH="$arch" CC="$compiler" \
    CGO_CFLAGS="$flags -I$work/include" CGO_LDFLAGS="$flags $link -L$work/lib" \
    go build -trimpath -tags "$tags" -buildmode="$mode" \
        -ldflags "-X main.engineVersion=$version -X main.platform=$app" -o "$out" ./mobile/bridge
if [[ $platform == ios ]]; then cp "$work/lib/libiperf.a" "$(dirname "$out")/"; fi
echo "$out"
