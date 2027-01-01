"""Check the built Debug app, including platform differences on arm64 Macs."""
import plistlib
import subprocess
import sys
from pathlib import Path


def require(condition, message):
    if not condition:
        raise SystemExit(f"Invalid iOS bundle: {message}")


def tool(*args):
    return subprocess.check_output(["xcrun", *args], text=True).strip()


sdk, bundle, version, code = sys.argv[1:]
app = Path(bundle)
platform = {"iphoneos": "IOS", "iphonesimulator": "IOSSIMULATOR"}[sdk]
info = plistlib.loads((app / "Info.plist").read_bytes())
for key, value in {
    "DTPlatformName": sdk,
    "MinimumOSVersion": "16.0",
    "CFBundleShortVersionString": version,
    "CFBundleVersion": code,
    "UIDeviceFamily": [1, 2],
}.items():
    require(info.get(key) == value, f"expected {key} = {value}")
require(info.get("NSLocalNetworkUsageDescription"), "missing local network notice")
require(info.get("CFBundleIcons"), "missing app icon")
require([item.get("CFBundleURLSchemes") for item in info.get("CFBundleURLTypes", [])] == [["wifitest"]],
        "missing or unexpected deep link scheme")

binary = app / info["CFBundleExecutable"]
require(tool("lipo", "-archs", binary) == "arm64", "expected arm64")
commands = [line.split() for line in tool("vtool", "-show-build", binary).splitlines()]
require(["platform", platform] in commands, f"expected Mach-O platform {platform}")
require(["minos", info["MinimumOSVersion"]] in commands, "inconsistent deployment target")
symbols = set(tool("nm", "-gU", binary).split())
for name in ("WiFiStart", "WiFiFree", "WiFiCancel", "WiFiStop", "iperf_run_client"):
    require("_" + name in symbols, f"missing {name}")

for locale in ("en", "zh-Hans"):
    for resource in ("InfoPlist", "Localizable"):
        path = app / f"{locale}.lproj" / f"{resource}.strings"
        require(path.is_file() and path.stat().st_size, f"missing {path.name} for {locale}")
for name in ("Go", "Preact", "uqr", "WiFi-Test", "iperf3"):
    path = app / "licenses" / f"{name}-LICENSE.txt"
    original = Path("bin/mobile/licenses") / path.name
    require(path.is_file() and path.stat().st_size and path.read_bytes() == original.read_bytes(),
            f"missing or outdated {path.name}")
print(f"Verified {sdk} arm64 app {version} ({code})")
