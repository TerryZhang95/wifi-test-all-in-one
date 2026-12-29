#!/bin/bash
# Build both desktop installers on macOS. No installation or upload is performed.
set -euo pipefail
cd "$(dirname "$0")/.."
for tool in git node npm go lipo codesign pkgbuild productbuild makensis; do
  command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done
npm ci --prefix web --no-audit --no-fund
npm run build --prefix web
build=$(node tools/version.mjs --check)
version=${build%%+*}
revision=$(git rev-parse HEAD)
work=$(mktemp -d)
trap 'find "$work" -depth -delete' EXIT
app="$work/WiFi Test.app"
mkdir -p "$app/Contents/MacOS" bin/installers
prefix="WiFi-Test-$build"
mac="$prefix-macOS-universal.pkg"
win="$prefix-Windows-x64-Setup.exe"

export MACOSX_DEPLOYMENT_TARGET=12.0
export CGO_CFLAGS="-O2 -g -mmacosx-version-min=12.0"
export CGO_LDFLAGS="-mmacosx-version-min=12.0"
for arch in arm64 amd64; do
  CGO_ENABLED=1 GOOS=darwin GOARCH=$arch go build -tags desktop -trimpath -ldflags="-s -w" -o "$work/$arch" .
done
lipo -create "$work/arm64" "$work/amd64" -output "$app/Contents/MacOS/WiFiTest"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.github.terryzhang95.wifitest</string>
<key>CFBundleName</key><string>WiFi Test</string>
<key>CFBundleExecutable</key><string>WiFiTest</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>$version</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>WiFiTestCommit</key><string>$revision</string>
<key>LSMinimumSystemVersion</key><string>12.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSLocalNetworkUsageDescription</key><string>Serve local speed tests to devices on your network.</string>
</dict></plist>
PLIST
plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - "$app"
codesign --verify --strict --all-architectures "$app"
pkgbuild --component "$app" --install-location /Applications \
  --identifier com.github.terryzhang95.wifitest.pkg --version "$version" "$work/server.pkg"
productbuild --package "$work/server.pkg" "$work/$mac"

CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -tags desktop -trimpath \
  -ldflags="-s -w -H=windowsgui" -o "$work/WiFiTest.exe" .
makensis -V2 "-DVersion=$version" "-DBuild=$build" "-DRevision=$revision" "-DInput=$work/WiFiTest.exe" "-DOutput=$work/$win" packaging/windows.nsi
# Refuse to publish mismatched architectures if the checkout moved mid-build.
node tools/version.mjs --check >/dev/null
[[ $(git rev-parse HEAD) == "$revision" ]] || exit 1
cp "$work/$mac" "$work/$win" bin/installers/
cd bin/installers
shasum -a 256 "$mac" "$win" > "$prefix-SHA256SUMS.txt"
shasum -a 256 -c "$prefix-SHA256SUMS.txt"
