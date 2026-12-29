"""Run one controlled, IPv4 loopback iPerf3 TCP sample and save its raw JSON."""

import json
import os
import subprocess as sp
import time
from contextlib import contextmanager


@contextmanager
def process(args, env=None):
    proc = sp.Popen(args, env=env, stdout=sp.DEVNULL, stderr=sp.DEVNULL)
    try:
        time.sleep(0.4)
        if proc.poll() is not None:
            raise RuntimeError("server failed to start")
        yield proc
    finally:
        proc.terminate()
        proc.wait(timeout=5)


def tcp(name, directory):
    env = dict(os.environ)
    if env.get("IPERF_LIBS"):
        env["DYLD_LIBRARY_PATH"] = env["IPERF_LIBS"]
    exe = env.get("IPERF", "iperf3")
    native = name.startswith("native")
    port = "18200" if native else "18201"
    parallel = 3 if name.endswith("3") else 1
    reverse = name.endswith("R")
    args = [
        exe,
        "-c",
        "127.0.0.1",
        "-p",
        port,
        "-P",
        str(parallel),
        "-O",
        "1",
        "-t",
        "10",
        "-J",
    ] + (["-R"] if reverse else [])

    def test(server=None):
        samples = []
        with sp.Popen(args, stdout=sp.PIPE, stderr=sp.PIPE, env=env, text=True) as client:
            start = time.monotonic()
            while True:
                try:
                    output, error = client.communicate(timeout=1)
                    break
                except sp.TimeoutExpired:
                    if time.monotonic() - start > 35:
                        client.kill()
                        raise
                    pids = [client.pid] + ([server.pid] if server else [])
                    rows = sp.run(
                        ["ps", "-o", "pid=,rss=", "-p", ",".join(map(str, pids))],
                        text=True,
                        capture_output=True,
                        check=False,
                    ).stdout.splitlines()
                    rss = dict(tuple(map(int, r.split())) for r in rows)
                    samples.append([rss.get(pid) for pid in pids])
        (directory / "iperf.json").write_text(output)
        if client.returncode:
            raise RuntimeError(error or output[-250:])
        data = json.loads(output)
        cfg = data["start"]["test_start"]
        rx = data["end"]["sum_received"]
        if (
            cfg["protocol"] != "TCP"
            or cfg["num_streams"] != parallel
            or cfg["omit"] != 1
            or bool(cfg["reverse"]) != reverse
            or abs(rx["seconds"] - 10) > 0.5
        ):
            raise ValueError("unexpected test settings or duration")
        return {
            "mbps": rx["bits_per_second"] / 1e6,
            "seconds": rx["seconds"],
            "bytes": rx["bytes"],
            "cpu": data["end"]["cpu_utilization_percent"],
            "rssKiB": samples,
        }

    if native:
        with process([exe, "-s", "-B", "127.0.0.1", "-p", port], env) as server:
            return test(server)
    return test()
