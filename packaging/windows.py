"""Build and independently extract the Windows x64 per-user installer."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "bin/windows-cache"
CYGWIN = "cygwin-3.6.12-1"
MIRROR = "https://mirrors.kernel.org/sourceware/cygwin"
ENGINE = "https://github.com/userdocs/iperf3-static/releases/download/3.22.2/iperf3-amd64-win.zip"


def run(*args, **kwargs):
    subprocess.run(args, check=True, cwd=ROOT, **kwargs)


def check(data, digest):
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"SHA-256 mismatch, expected {digest}")
    return data


def fetch(url, digest):
    CACHE.mkdir(parents=True, exist_ok=True)
    target = CACHE / url.rsplit("/", 1)[1]
    if target.exists():
        return check(target.read_bytes(), digest)
    with tempfile.TemporaryDirectory(dir=CACHE) as work:
        temp = Path(work) / "download"
        run("curl", "--proto", "=https", "-fsSL", "--retry", "2", "-o", temp, url)
        data = check(temp.read_bytes(), digest)
        os.replace(temp, target)
        return data


def member(data, path):
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:*") as archive:
        with archive.extractfile(path) as source:
            return source.read()


def stage_runtime(folder):
    pin = json.loads((ROOT / "packaging/iperf3.json").read_text())
    if pin["version"] != "3.22.2":
        raise ValueError("Review the Windows build and launcher before changing iPerf3")
    src = fetch(pin["source"], pin["sourceSha256"])
    license_data = member(src, "iperf-3.22.2/LICENSE")
    (folder / "iperf3-LICENSE.txt").write_bytes(check(license_data, pin["licenseSha256"]))
    bundle = fetch(ENGINE, "2055f4f6db0868570ea5e5465c25209e3b481d382bcbd4bc99512ea831f5e2ef")
    with zipfile.ZipFile(io.BytesIO(bundle)) as archive:
        exe = check(archive.read("iperf3.exe"), "3c84fcfa7a9eceaf406b8f3d0901b953eba31954ac4bee0e42a8fe93d678f967")
        dll = check(archive.read("cygwin1.dll"), "ed9d5379061e5de79c3375cc62246c2142ea1c97d94f4d16bfbea6fb1b7fc889")
    for feature in (b"iperf 3.22.2", b"--json-stream", b"--forceflush", b"--server-max-duration", b"--rcv-timeout"):
        if feature not in exe:
            raise ValueError(f"iPerf3 build missing {feature!r}")
    (folder / "iperf3.exe").write_bytes(exe)
    # Check the DLL independently against the matching Cygwin distribution.
    runtime = fetch(f"{MIRROR}/x86_64/release/cygwin/{CYGWIN}-x86_64.tar.xz",
                    "b5115799f46d4b10864aaff7a8a1b5e3e7b1bce03727c774f94d678c8dd69275")
    if member(runtime, "usr/bin/cygwin1.dll") != dll:
        raise ValueError("DLL differs from Cygwin distribution")
    (folder / "cygwin1.dll").write_bytes(dll)
    (folder / "Cygwin-LICENSE.txt").write_bytes(member(runtime, "usr/share/doc/Cygwin/CYGWIN_LICENSE"))
    (folder / "GPL-3.0.txt").write_bytes(member(runtime, "usr/share/doc/Cygwin/COPYING"))
    source = fetch(f"{MIRROR}/src/release/cygwin/{CYGWIN}-src.tar.xz",
                   "a7568019f048f95a61243b0ab389357947851a33ec50d7f6e8d8542aaee00150")
    (folder / f"{CYGWIN}-src.tar.xz").write_bytes(source)
    newlib = member(source, f"{CYGWIN}.src/newlib-cygwin-3.6.12.tar.bz2")
    (folder / "LGPL-3.0.txt").write_bytes(member(newlib, "newlib-cygwin/winsup/COPYING.LIB"))


def verify(folder, setup, work, build):
    sevenzip = os.environ.get("SEVENZIP") or shutil.which("7zz") or "7z"
    expanded = work / "unpacked"
    run(sevenzip, "x", "-y", "-o" + str(expanded), setup, stdout=subprocess.DEVNULL)
    for item in folder.iterdir():
        data = (expanded / item.name).read_bytes()
        if data != item.read_bytes():
            raise ValueError(f"Installer changed {item.name}")
        if item.suffix in (".exe", ".dll"):
            pe = struct.unpack_from("<I", data, 60)[0]
            if data[:2] != b"MZ" or data[pe:pe+6] != b"PE\0\0\x64\x86":
                raise ValueError(f"Expected x64 PE image for {item.name}")
    launcher = (expanded / "WiFi Test.exe").read_bytes()
    if build["revision"].encode() not in launcher or build["version"].encode() not in launcher:
        raise ValueError("Embedded dashboard identity mismatch")
    if os.name == "nt":
        env = dict(os.environ, IPERF3=str(expanded / "iperf3.exe"))
        run("go", "test", "-tags", "desktop", "-count=1", ".", "./internal/iperf", "./internal/control", "./internal/network", env=env)


def build_installer(work, preview):
    if not preview:
        npm = "npm.cmd" if os.name == "nt" else "npm"
        run(npm, "ci", "--prefix", "web", "--no-audit", "--no-fund")
        run(npm, "run", "build", "--prefix", "web")
        run("node", "tools/version.mjs", "--check")
    identity = json.loads((ROOT / "web/dist/build.json").read_text())
    revision = identity["revision"]
    version = "0.0.0" if preview else identity["version"]
    output = ROOT / "bin/windows-preview" if preview else ROOT / "bin/installers" / revision / "windows"
    folder = work / "payload"
    folder.mkdir()
    run("node", "packaging/licenses.mjs", folder)
    run("go", "run", "packaging/windows-icon.go", folder / "WiFi Test.ico")
    stage_runtime(folder)
    env = dict(os.environ, GOOS="windows", GOARCH="amd64", CGO_ENABLED="0")
    run("go", "build", "-tags", "desktop", "-trimpath", "-ldflags=-s -w -H=windowsgui",
        "-o", folder / "WiFi Test.exe", ".", env=env)
    name = "preview" if preview else version
    setup = work / f"WiFi-Test-{name}-Windows-x64-Setup.exe"
    opt = "/" if os.name == "nt" else "-"
    run(os.environ.get("MAKENSIS", "makensis"), opt+"V2", opt+"WX",
        opt+f"DInputDir={folder}", opt+f"DOutput={setup}", opt+f"DVersion={version}",
        opt+f"DRevision={revision}", ROOT / "packaging/windows.nsi")
    verify(folder, setup, work, identity)
    if not preview:
        run("node", "tools/version.mjs", "--check")
        if json.loads((ROOT / "web/dist/build.json").read_text()) != identity:
            raise ValueError("Dashboard changed during packaging")
    output.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(setup, output / setup.name)
    digest = hashlib.sha256(setup.read_bytes()).hexdigest()
    (output / "SHA256SUMS.txt").write_text(f"{digest}  {setup.name}\n")
    (output / "build.json").write_text(json.dumps(dict(identity, preview=preview, sha256={setup.name: digest}), indent=2)+"\n")
    print(output / setup.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preview", action="store_true", help="Reuse web/dist and produce a local test package only")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temporary:
        build_installer(Path(temporary), args.preview)
