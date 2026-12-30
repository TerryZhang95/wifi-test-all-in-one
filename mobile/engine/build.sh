#!/usr/bin/env bash
# Build only the pinned in-process client. Never use the host's installed iPerf.
set -euo pipefail
engine=$(cd "$(dirname "$0")" && pwd)
target=${1:?usage: build.sh macos|ios|ios-simulator|android-arm64|android-x86_64 /absolute/output}
out=${2:?absolute output directory required}
[[ "$out" = /* && "$out" != / ]] || exit 2
work=$(mktemp -d /tmp/wifi-iperf.XXXXXXXX)
trap 'rm -rf "$work"' EXIT
pin="$engine/../../packaging/iperf3.json"
read_pin() { python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$pin" "$1"; }
check() {
    python3 -c 'import hashlib,sys
if hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest()!=sys.argv[2]:
    sys.exit("SHA-256 mismatch: "+sys.argv[1])' "$1" "$(read_pin "$2")"
}
export CFLAGS="-O2 -fPIC" AR=ar RANLIB=ranlib ZERO_AR_DATE=1
configure=()
case "$target" in
    macos) export CC=clang ;;
    ios|ios-simulator)
        # The iOS 27 SDK ships an endian.h without be64toh/htobe64.
        # Let iPerf3 use sys/endian.h or its Apple byte-order fallback.
        export ac_cv_header_endian_h=no
        sdk=iphoneos
        triple="arm64-apple-ios${IOS_MIN_VERSION:-16.0}"
        if [[ $target == ios-simulator ]]; then
            sdk=iphonesimulator
            triple="$triple-simulator"
        fi
        sdkroot=$(xcrun --sdk "$sdk" --show-sdk-path)
        compiler=$(xcrun --sdk "$sdk" -f clang)
        # Keep spaces in Xcode paths out of Autoconf's unquoted flag lists.
        ln -s "$sdkroot" "$work/sdk"
        export PATH="$(dirname "$compiler"):$PATH"
        export CC=clang SDKROOT="$sdkroot"
        export CPPFLAGS="-target $triple -isysroot $work/sdk"
        export CFLAGS="$CFLAGS $CPPFLAGS"
        configure+=(--build="$(uname -m)-apple-darwin$(uname -r)" --host=aarch64-apple-darwin)
        ;;
    android-arm64|android-x86_64)
        case "$(uname -s)" in Darwin) host=darwin-x86_64;; Linux) host=linux-x86_64;; *) exit 2;; esac
        bin="${ANDROID_NDK_HOME:?set ANDROID_NDK_HOME}/toolchains/llvm/prebuilt/$host/bin"
        triple=aarch64-linux-android
        if [[ $target == android-x86_64 ]]; then triple=x86_64-linux-android; fi
        export PATH="$bin:$PATH"
        export CC="${triple}${ANDROID_API:-28}-clang" AR=llvm-ar RANLIB=llvm-ranlib NM=llvm-nm
        configure+=(--host="$triple")
        ;;
    *) echo "Unknown target: $target" >&2; exit 2 ;;
esac
archive=${IPERF_ARCHIVE:-"$work/iperf.tar.gz"}
if [[ -z ${IPERF_ARCHIVE:-} ]]; then
    curl --proto '=https' -fsSL --retry 3 "$(read_pin source)" -o "$archive"
fi
check "$archive" sourceSha256
tar -xzf "$archive" -C "$work"
cd "$work/iperf-$(read_pin version)"
check LICENSE licenseSha256
python3 "$engine/prepare.py"
# Never build the daemon fallback (fork is unavailable on iOS).
ac_cv_func_daemon=yes ./configure ${configure[@]+"${configure[@]}"} --disable-shared --enable-static --without-openssl --without-sctp --without-ldconfig >configure.log || { tail -60 config.log >&2; exit 1; }
make -s -C src -j4 libiperf.la
"$CC" $CFLAGS -Isrc -c "$engine/client.c" -o client.o
"$AR" rcs src/.libs/libiperf.a client.o
"$RANLIB" src/.libs/libiperf.a
mkdir -p "$out/include" "$out/lib"
cp src/.libs/libiperf.a "$out/lib/"
cp "$engine/mobile_iperf.h" "$out/include/"
cp LICENSE "$out/"
