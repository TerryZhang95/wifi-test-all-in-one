#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
case "${1:-ios-simulator}" in
    ios-simulator) sdk=iphonesimulator ;;
    ios) sdk=iphoneos ;;
    *) echo "Usage: mobile/ios/build.sh [ios-simulator|ios]" >&2; exit 2 ;;
esac
xcrun --sdk "$sdk" --show-sdk-path >/dev/null || {
    echo "Select a complete Xcode installation with the $sdk SDK." >&2; exit 1;
}
version=$(node tools/version.mjs | cut -d. -f1-3)
code=$(git rev-list --first-parent --count HEAD 2>/dev/null || echo 1)
./mobile/build.sh "${1:-ios-simulator}"
swift mobile/ios/icons.swift
out="$PWD/bin/mobile/ios/$sdk"
sign=(CODE_SIGNING_ALLOWED=NO)
if [[ "$sdk" == iphoneos && -n "${DEVELOPMENT_TEAM:-}" ]]; then
    sign=("DEVELOPMENT_TEAM=$DEVELOPMENT_TEAM")
fi
xcodebuild -project mobile/ios/WiFiTest.xcodeproj -target WiFiTest -configuration Debug \
    -sdk "$sdk" -arch arm64 "CONFIGURATION_BUILD_DIR=$out" "OBJROOT=$out/obj" \
    "MARKETING_VERSION=$version" "CURRENT_PROJECT_VERSION=$code" "${sign[@]}" build
python3 mobile/ios/verify.py "$sdk" "$out/WiFiTest.app" "$version" "$code"
echo "$out/WiFiTest.app"
