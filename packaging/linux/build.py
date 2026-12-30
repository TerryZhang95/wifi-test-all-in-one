"""Build a portable Linux desktop archive with the pinned iPerf3 engine."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / "packaging/linux"
PIN = json.loads((HERE.parent / "iperf3.json").read_text())
TARGETS = {"amd64": ("x86_64", 62), "arm64": ("aarch64", 183)}


def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_elf(path, arch):
    with path.open("rb") as file:
        header = file.read(20)
    if (header[:6] != b"\x7fELF\x02\x01" or
            int.from_bytes(header[18:20], "little") != TARGETS[arch][1] or
            not os.access(path, os.X_OK)):
        raise ValueError(f"Expected a Linux {arch} executable in {path}")


def build_engine(directory, arch):
    if platform.system() != "Linux":
        raise SystemExit("Build the engine on Linux or use --reuse-engine with a trusted build.")
    directory.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=directory) as temp:
        work = Path(temp)
        if "IPERF_ARCHIVE" in os.environ:
            archive = Path(os.environ["IPERF_ARCHIVE"])
        else:
            archive = work / "iperf.tar.gz"
            run("curl", "--proto", "=https", "-fsSL", "--retry", "2", "-o", archive, PIN["source"])
        if digest(archive) != PIN["sourceSha256"]:
            raise ValueError("iPerf3 source checksum mismatch")
        run("tar", "-xzf", archive, "-C", work)
        source = work / ("iperf-" + PIN["version"])
        license_file = source / "LICENSE"
        if digest(license_file) != PIN["licenseSha256"]:
            raise ValueError("iPerf3 license checksum mismatch")
        args = []
        machine = TARGETS[arch][0]
        if platform.machine() != machine:
            build = subprocess.check_output(["sh", "config/config.guess"], cwd=source, text=True).strip()
            args = [f"--build={build}", f"--host={machine}-linux-gnu"]
        # Link libiperf into the executable, leaving the system C library dynamic.
        run("./configure", "--disable-shared", "--enable-static", "--without-ldconfig",
            "--without-openssl", "--without-sctp", *args, cwd=source)
        run("make", "-j4", "-C", "src", "iperf3", cwd=source)
        engine = source / "src/iperf3"
        check_elf(engine, arch)
        shutil.copy2(engine, directory / "iperf3")
        shutil.copyfile(license_file, directory / "iperf3-LICENSE.txt")
        metadata = {"pin": PIN, "arch": arch, "sha256": digest(engine)}
        (directory / "engine.json").write_text(json.dumps(metadata, indent=2) + "\n")


def package(directory, arch):
    engine = directory / "iperf3"
    check_elf(engine, arch)
    if (json.loads((directory / "engine.json").read_text()) !=
            {"pin": PIN, "arch": arch, "sha256": digest(engine)} or
            digest(directory / "iperf3-LICENSE.txt") != PIN["licenseSha256"]):
        raise ValueError("Engine metadata mismatch. Rebuild on Linux.")
    run("npm", "ci", "--prefix", "web")
    run("npm", "run", "build", "--prefix", "web")
    run("node", "tools/version.mjs", "--check")
    build = json.loads((ROOT / "web/dist/build.json").read_text())
    name = f"WiFi-Test-{build['version']}-linux-{arch}"
    out = ROOT / "output" / name
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as temp:
        stage = Path(temp) / name
        stage.mkdir()
        run("go", "build", "-trimpath", "-tags", "desktop", "-o", stage / "wifi-test", ".",
            env={**os.environ, "CGO_ENABLED": "0", "GOOS": "linux", "GOARCH": arch})
        check_elf(stage / "wifi-test", arch)
        for src in (engine, directory / "iperf3-LICENSE.txt", HERE / "launcher.py", HERE / "menu.py"):
            shutil.copy2(src, stage / src.name)
        shutil.copyfile(ROOT / "assets/brand/SampleGate.png", stage / "wifi-test.png")
        shutil.copyfile(ROOT / "docs/linux.md", stage / "README.md")
        run("node", "packaging/licenses.mjs", stage)
        run("node", "tools/version.mjs", "--check")
        files = {p.name: digest(p) for p in sorted(stage.iterdir())}
        manifest = {**build, "arch": arch, "iperf3": PIN["version"], "sha256": files}
        (stage / "build.json").write_text(json.dumps(manifest, indent=2) + "\n")
        archive = Path(temp) / (name + ".tar.gz")
        with tarfile.open(archive, "w:gz") as bundle:
            bundle.add(stage, arcname=name)
        checksum = digest(archive)
        archive.replace(out / archive.name)
        (out / "SHA256SUMS").write_text(f"{checksum}  {archive.name}\n")
        print(out / archive.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("arch", choices=TARGETS)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--engine-only", action="store_true")
    action.add_argument("--reuse-engine", action="store_true")
    options = parser.parse_args()
    directory = ROOT / "bin/linux-engines" / options.arch
    os.chdir(ROOT)
    if not options.reuse_engine:
        build_engine(directory, options.arch)
    if not options.engine_only:
        package(directory, options.arch)
