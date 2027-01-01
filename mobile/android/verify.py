#!/usr/bin/env python3
"""Check the signed debug APK itself before copying it to the output directory."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parents[2]
PACKAGE = "com.github.terryzhang95.wifitest"
MACHINES = {"arm64-v8a": 183, "x86_64": 62}
PERMISSIONS = {"android.permission.INTERNET", "android.permission.ACCESS_NETWORK_STATE", "android.permission.ACCESS_WIFI_STATE"}
LICENSES = ("WiFi-Test-LICENSE.txt", "Go-LICENSE.txt", "Preact-LICENSE.txt", "uqr-LICENSE.txt", "iperf3-LICENSE.txt")
JNI = {"Java_" + PACKAGE.replace(".", "_") + "_NativeBridge_" + method
       for method in ("start", "stop", "cancel", "radioTarget", "observeRadio")}
PAGE = 16 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def run(*args):
    return subprocess.check_output([str(arg) for arg in args], text=True)


def check_manifest(badging, version, code):
    package = re.search(r"^package: (.*)$", badging, re.M)
    require(package, "missing package metadata")
    fields = dict(re.findall(r"(\w+)='([^']*)'", package[1]))
    for field, expected in (("name", PACKAGE), ("versionName", version), ("versionCode", code),
                            ("compileSdkVersion", "36")):
        require(fields.get(field) == expected, f"unexpected {field}: {fields.get(field)}")
    for field, expected in (("minSdkVersion", "28"), ("targetSdkVersion", "36")):
        require(re.search(rf"^{field}:\s*'{expected}'$", badging, re.M), f"unexpected {field}")
    permissions = set(re.findall(r"^uses-permission[^:]*:\s*name='([^']+)'", badging, re.M))
    require(permissions == PERMISSIONS, f"unexpected permissions: {sorted(permissions)}")
    require(re.search(r"^uses-permission[^:]*:\s*name='android\.permission\.ACCESS_WIFI_STATE'.*maxSdkVersion='30'", badging, re.M),
            "Wi-Fi state permission must be limited to Android 11 and older")
    require(f"launchable-activity: name='{PACKAGE}.MainActivity'" in badging, "missing launcher activity")
    require("application-debuggable" in badging, "expected a debuggable app")


def check_elf(data, abi, readelf):
    # EI_CLASS=64, EI_DATA=little-endian, ET_DYN=shared object.
    require(data[:6] == b"\x7fELF\x02\x01" and data[16:18] == b"\x03\x00", "expected an ELF64 shared object")
    require(int.from_bytes(data[18:20], "little") == MACHINES[abi], "ELF machine does not match ABI")
    with tempfile.TemporaryDirectory() as tmp:
        lib = Path(tmp) / "libwifitest.so"
        lib.write_bytes(data)
        listing = run(readelf, "--wide", "--program-headers", "--dyn-syms", "--dynamic", lib)
    loads = [line.split() for line in listing.splitlines() if line.lstrip().startswith("LOAD ")]
    require(loads, "no ELF LOAD segments")
    for row in loads:
        offset, address, align = (int(row[i], 0) for i in (1, 2, -1))
        require(align >= PAGE and (align & (align - 1)) == 0 and (address - offset) % align == 0,
                f"invalid ELF LOAD alignment: {' '.join(row)}")
    exported = set(re.findall(r"\bFUNC\s+GLOBAL\s+DEFAULT\s+\d+\s+(Java_\w+)", listing))
    require(exported == JNI, f"unexpected JNI exports: {sorted(exported)}")
    needed = set(re.findall(r"\(NEEDED\).*?\[([^]]+)\]", listing))
    require("libc.so" in needed and needed <= {"libc.so", "libm.so", "liblog.so", "libdl.so", "libandroid.so"},
            f"unexpected ELF dependencies: {sorted(needed)}")
    print(f"{abi}: {len(loads)} LOAD segments aligned to at least 16 KiB, "
          f"{len(exported)} JNI exports, dependencies {', '.join(sorted(needed))}")


def check_contents(apk, abi, readelf):
    with zipfile.ZipFile(apk) as package:
        names = package.namelist()
        require(len(names) == len(set(names)), "duplicate ZIP entries")
        path = f"lib/{abi}/libwifitest.so"
        native = [name for name in names if name.startswith("lib/") and not name.endswith("/")]
        require(native == [path], f"unexpected native files: {native}")
        require(package.getinfo(path).compress_type == zipfile.ZIP_STORED, "native library must be uncompressed")
        check_elf(package.read(path), abi, readelf)
        for name in LICENSES:
            data = package.read("assets/" + name)
            require(data.strip() and data == (ROOT / "bin/mobile/licenses" / name).read_bytes(),
                    f"missing or mismatched license: {name}")
            if name == "iperf3-LICENSE.txt":
                pin = json.loads((ROOT / "packaging/iperf3.json").read_text())
                require(hashlib.sha256(data).hexdigest() == pin["licenseSha256"], "wrong iPerf3 license")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    parser.add_argument("--abi", required=True, choices=MACHINES)
    parser.add_argument("--version", required=True)
    parser.add_argument("--code", required=True)
    args = parser.parse_args()
    tools = Path(os.environ["ANDROID_HOME"]) / "build-tools/35.0.0"
    host = "darwin-x86_64" if sys.platform == "darwin" else "linux-x86_64"
    readelf = Path(os.environ["ANDROID_NDK_HOME"]) / "toolchains/llvm/prebuilt" / host / "bin/llvm-readelf"
    run(tools / "apksigner", "verify", "--verbose", args.apk)
    run(tools / "zipalign", "-c", "-P", "16", "4", args.apk)
    check_manifest(run(tools / "aapt2", "dump", "badging", args.apk), args.version, args.code)
    manifest = run(tools / "aapt2", "dump", "xmltree", "--file", "AndroidManifest.xml", args.apk)
    links = [block for block in manifest.split("E: intent-filter")[1:] if '"android.intent.action.VIEW"' in block]
    require(len(links) == 1 and all(f'"{value}"' in links[0] for value in (
        "android.intent.category.DEFAULT", "android.intent.category.BROWSABLE", "wifitest", "connect"
    )), "missing or unexpected wifitest://connect intent filter")
    check_contents(args.apk, args.abi, readelf)
    print(f"Verified {PACKAGE} {args.version} ({args.code}), minimum SDK 28, target SDK 36, permissions, "
          "debug manifest, signature, 16 KiB ZIP alignment and five licenses")


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, ValueError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        sys.exit(f"APK verification failed: {error}")
