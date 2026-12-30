#!/bin/bash
# Build one Apple Silicon preview. No installation or upload is performed.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $(uname -sm) != "Darwin arm64" ]]; then
  echo "Run this build on an Apple Silicon Mac in a native terminal." >&2
  exit 1
fi
for tool in git node npm go clang make curl shasum tar plutil lipo otool codesign iconutil pkgbuild productbuild pkgutil xmllint; do
  command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done
# Let Go enforce the minimum version in go.mod before fetching build inputs.
go list -m >/dev/null
npm ci --prefix web --no-audit --no-fund
npm run build --prefix web
version=$(node tools/version.mjs --check)
revision=$(git rev-parse HEAD)
work=$(mktemp -d)
trap 'find "$work" -depth -delete' EXIT
app="$work/WiFi Test.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
node packaging/licenses.mjs "$app/Contents/Resources"
install -m 644 assets/brand/SampleGate.icns "$app/Contents/Resources/SampleGate.icns"
mkdir -p "$app/Contents/Resources/zh-Hans.lproj"
install -m 644 packaging/zh-Hans.lproj/InfoPlist.strings "$app/Contents/Resources/zh-Hans.lproj/"
prefix="WiFi-Test-$version"
mac="$prefix-macOS-arm64.pkg"

export MACOSX_DEPLOYMENT_TARGET=12.0
export CGO_CFLAGS="-O2 -g -mmacosx-version-min=12.0"
export CGO_LDFLAGS="-mmacosx-version-min=12.0"
CGO_ENABLED=1 GOOS=darwin GOARCH=arm64 go build -tags desktop -trimpath -ldflags="-s -w" \
  -o "$app/Contents/MacOS/WiFiTest" .

# A linked worktree can lack Go VCS stamps. Check what this fresh build reports.
launcher="$app/Contents/MacOS/WiFiTest"
if [[ "$("$launcher" --version)" != "$version" || "$("$launcher" --revision)" != "$revision" ]]; then
  echo "Launcher identity does not match this checkout. Rebuild in a separate checkout." >&2
  exit 1
fi

# Use ESnet's release tarball. Verify it before extracting or running configure.
pin() { plutil -extract "$1" raw -o - packaging/iperf3.json; }
engine_version=$(pin version)
source_url=$(pin source)
source_sha=$(pin sourceSha256)
engine="$app/Contents/MacOS/iperf3"
(
  cd "$work"
  export PATH=/usr/bin:/bin:/usr/sbin:/sbin
  curl --proto '=https' --fail --silent --show-error --location --retry 2 "$source_url" -o iperf.tar.gz
  echo "$source_sha  iperf.tar.gz" | shasum -a 256 -c -
  tar -xzf iperf.tar.gz
  cd "iperf-$engine_version"
  ./configure --disable-shared --enable-static --without-openssl CFLAGS="-O2 -arch arm64"
  make -j4 -C src iperf3
  install -m 755 src/iperf3 "$engine"
  install -m 644 LICENSE "$app/Contents/Resources/iperf3-LICENSE.txt"
)
codesign --force --sign - "$engine"
"$engine" --version | grep -F "iperf $engine_version ("

cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.github.terryzhang95.wifitest</string>
<key>CFBundleDevelopmentRegion</key><string>en</string>
<key>CFBundleLocalizations</key><array><string>en</string><string>zh-Hans</string></array>
<key>CFBundleName</key><string>WiFi Test</string>
<key>CFBundleExecutable</key><string>WiFiTest</string>
<key>CFBundleIconFile</key><string>SampleGate.icns</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>$version</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>WiFiTestCommit</key><string>$revision</string>
<key>WiFiTestIperfVersion</key><string>$engine_version</string>
<key>LSMinimumSystemVersion</key><string>$MACOSX_DEPLOYMENT_TARGET</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSLocalNetworkUsageDescription</key><string>Discover or advertise a WiFi Test server when enabled and measure transfer speeds on your local network.</string>
<key>NSBonjourServices</key><array><string>_wifitest._tcp</string></array>
</dict></plist>
PLIST
plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - "$app"

# Without an explicit requirement, productbuild also advertises Intel support.
cat > "$work/requirements.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>arch</key><array><string>arm64</string></array>
<key>os</key><array><string>$MACOSX_DEPLOYMENT_TARGET</string></array>
</dict></plist>
PLIST
pkgbuild --component "$app" --install-location /Applications \
  --identifier com.github.terryzhang95.wifitest.pkg --version "$version" "$work/server.pkg"
productbuild --product "$work/requirements.plist" --package "$work/server.pkg" "$work/$mac"

# Inspect the expanded installer and recheck source identity before recording it.
output=$(node tools/version.mjs --record "$revision" "$work/$mac")
cd "$output"
shasum -a 256 -c "$prefix-SHA256SUMS.txt"
echo "Installer and build.json: $output"
