"""Exercise an extracted Linux desktop package using only loopback and temporary data."""
import hashlib
import json
import os
from pathlib import Path
import select
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import build_opener, ProxyHandler, Request

http = build_opener(ProxyHandler({}))


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def dashboard(binary, env, exercise):
    proc = subprocess.Popen([binary, "--native-control"], env=env, stdout=subprocess.PIPE, text=True)
    try:
        require(select.select([proc.stdout], [], [], 12)[0], "Dashboard launch timed out")
        url = proc.stdout.readline().strip()
        require(url.startswith("http://127.0.0.1:") and url.endswith("/native"), "Missing local URL")
        origin = url.removesuffix("/native")
        headers = {"Origin": origin, "Content-Type": "application/json"}

        def call(action, body=None):
            data = None if body is None else json.dumps(body).encode()
            req = Request(origin + "/api/native/" + action, data, headers)
            with http.open(req, timeout=8) as reply:
                return json.load(reply)

        info = call("info")
        require(info["platform"] == "linux" and info["available"], "Engine unavailable")
        headers["X-WiFi-Token"] = info["token"]
        require(call("status?role=server")["phase"] == "idle", "Server started automatically")
        exercise(call)
    finally:
        proc.terminate()
        try:
            require(proc.wait(8) == 0, "Unclean host exit")
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
            raise


def await_phase(call, role, phase):
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        task = call("status?role=" + role)
        if task["phase"] == phase:
            return task
        require(task["phase"] != "error", task["error"])
        time.sleep(0.15)
    raise TimeoutError(f"{role} did not reach {phase}")


def verify(folder, home):
    build = json.loads((folder / "build.json").read_text())
    for name, expected in build["sha256"].items():
        require(hashlib.sha256((folder / name).read_bytes()).hexdigest() == expected, name)
    binary = folder / "wifi-test"
    env = {**os.environ, "HOME": str(home), "XDG_DATA_HOME": str(home / "data")}
    for field in ("version", "revision"):
        value = subprocess.check_output([binary, "--" + field], text=True, env=env).strip()
        require(value == build[field], "Incorrect " + field)
    menu = [sys.executable, "-I", folder / "menu.py"]
    entry = Path(subprocess.check_output(menu, env=env, text=True).strip())
    require(entry.is_relative_to(home) and entry.is_file(), "Menu outside test directory")
    subprocess.run([*menu, "--remove"], check=True, env=env)
    require(not entry.exists(), "Menu entry left behind")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        address, port = sock.getsockname()
    server = dict(role="server", address=address, port=port)

    def measure(call):
        call("start", server)
        await_phase(call, "server", "listening")
        require({"address": address, "port": port} in call("local-servers")["servers"], "Missing listener")
        for protocol in ("tcp", "udp"):
            spec = dict(server, role="client", protocol=protocol, direction="both", duration=5,
                        streams=1, runs=1, latency=protocol == "udp")
            if protocol == "udp":
                spec["bitrate"] = 10
            call("start", dict(spec, note="Linux 回环"))
            task = await_phase(call, "client", "complete")
            require(task["selfTest"] and task["fileName"] and task["samples"], "Missing local result")
            results = task["results"]
            require([r["direction"] for r in results] == ["download", "upload"], "Direction mismatch")
            require(all(r["mbps"] > 0 for r in results), "Empty throughput")
            if protocol == "udp":
                require(all("jitterMs" in r and "lostPercent" in r for r in results), "Missing UDP data")
                print("RTT replies", task.get("idleReplies"), [r.get("loadedReplies") for r in results])
            await_phase(call, "server", "listening")
            print(protocol, "passed", task["fileName"], flush=True)
        call("save-profile", {"name": "Linux 回环", "spec": spec})

    def reopen(call):
        records = call("history")["records"]
        require(len(records) == 2 and all(r["note"] == "Linux 回环" for r in records), "History")
        require(len(call("profiles")["profiles"]) == 1, "Profile lost")
        call("delete", {"id": records[0]["id"]})
        require(len(call("history")["records"]) == 1, "Trash failed")

    dashboard(binary, env, measure)
    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((address, port))
    dashboard(binary, env, reopen)
    print(build["arch"], build["version"], build["revision"], "passed")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        verify(Path(sys.argv[1]).resolve(), Path(tmp))
