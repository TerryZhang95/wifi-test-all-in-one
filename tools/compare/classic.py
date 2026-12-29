"""Run or export the Classic crossover. Keep browser files and server logs local."""

import csv
import datetime as dt
import hashlib
import json
import os
import re
import statistics as stats
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import run

W, P, G = "wifi", "classicPHP", "classicGo"
ORDER = [(W, P, G), (G, P, W), (P, W, G), (G, W, P), (W, G, P), (P, G, W)]
KEYS = [f"{i}-{mode}" for i, modes in enumerate(ORDER, 1) for mode in modes]
REPEAT = ["7-classicGo", "7-classicPHP", "8-classicPHP", "8-classicGo"]
TCP = [f"{i}-docker3" for i in range(1, 4)]
ASSETS = {
    "index-classic.html": "6c6b7f02ba05315bd53090a63b362cbf70176fb61fca1e377399e56547c3578e",
    "speedtest.js": "804aa3fc3217659bac2b4e2a01be48b3d580557600899dada21e43fd03e7d0d2",
    "speedtest_worker.js": "1e8b51d48d508c7d5a39bc23b70f1b5fc8e6f901cd6d74ddf78d3e0f3b0081f5",
}


def check_assets():
    for mode in [P, G]:
        for name, digest in ASSETS.items():
            with urllib.request.urlopen(f"http://127.0.0.1:{run.PORTS[mode]}/{name}", timeout=5) as r:
                if hashlib.sha256(r.read()).hexdigest() != digest:
                    raise ValueError(f"Unexpected {mode} asset {name}")


def collect(keys, tcp):
    containers = {W: os.environ["GO_CONTAINER"], P: os.environ["LS_CONTAINER"],
                  G: os.environ["CLASSIC_CONTAINER"]}
    check_assets()
    run.RAW.mkdir(parents=True, exist_ok=True)
    if any((run.RAW / key).exists() for key in keys + tcp):
        raise ValueError("Use a fresh RAW directory")
    for key in keys:
        start = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
        run.trial(key)
        time.sleep(0.35)
        with (run.RAW / key / "server.log").open("wb") as log:
            subprocess.run(["docker", "logs", "--since", start, containers[key.split("-")[1]]],
                           stdout=log, stderr=subprocess.STDOUT, check=True)
    for key in tcp:
        run.trial(key)


def overlap(group, limit):
    # With millisecond timestamps, count equal-time ends before new starts.
    start = min(r["startedMs"] for r in group)
    events = [(r["startedMs"], 1) for r in group] + [(r["endedMs"], -1) for r in group]
    width, last, first_full = 0, start, None
    durations = [0] * (limit + 1)
    for at, delta in sorted(events):
        durations[width] += at - last
        last = at
        width += delta
        if width > limit:
            raise ValueError(f"Unexpected concurrency {width}")
        if width == limit and first_full is None:
            first_full = at
    if not durations[limit]:
        raise ValueError(f"Expected {limit} simultaneous requests")
    return first_full - start, durations


def transfers(log):
    rows = [json.loads(line) for line in log.splitlines()]
    if any(r["event"] not in ("upload", "download") for r in rows):
        raise ValueError("Unexpected server event")
    record = {}
    for kind, size, limit in [("download", 100, 5), ("upload", 20, 3)]:
        group = [r for r in rows if r["event"] == kind]
        end = max(r["endedMs"] for r in group)
        cancelled = 0
        for r in group:
            if (r["startedMs"] > r["endedMs"] or r["contentLength"] != size << 20
                    or not 0 <= r["bytes"] <= r["contentLength"]):
                raise ValueError(r)
            if r["outcome"] == "cancelled" and end - r["endedMs"] <= 250:
                cancelled += 1
            elif (r["outcome"] != "complete" or r["status"] != 200
                  or r["bytes"] != r["contentLength"]):
                raise ValueError(r)
        if cancelled > limit or cancelled == len(group):
            raise ValueError(f"Unexpected cancellations in {kind}")
        record[kind + "_ramp_ms"], times = overlap(group, limit)
        if kind == "upload":
            elapsed = [r["endedMs"] - r["startedMs"] for r in group if r["outcome"] == "complete"]
            record.update(median_post_ms=stats.median(elapsed), max_post_ms=max(elapsed),
                          slow_posts=sum(ms >= 500 for ms in elapsed))
            record.update(go_posts=len(group), cancelled=cancelled, read_bytes=sum(r["bytes"] for r in group),
                          span_ms=sum(times), idle_ms=times[0], full_ms=times[limit])
    return record


def sample(key):
    directory = run.RAW / key
    row = json.loads((directory / "result.json").read_text())
    i, mode = key.split("-")
    result = dict(round=i, mode=mode)
    if mode == "docker3":
        return dict(result, upload=row["mbps"], read_bytes=row["bytes"], span_ms=1000 * row["seconds"])
    result.update(upload=row["upload"], download=row["download"], wall_ms=round(row["wallMs"], 1))
    if mode == W:
        return result
    if (row["aborted"] or row["settings"] != {"telemetry_level": "off", "getIp_ispInfo": False,
                                              "overheadCompensationFactor": 1}
            or not row["phases"]["1"] < row["phases"]["3"] < row["phases"]["4"]):
        raise ValueError(row)
    result.update(upload=float(row["ulStatus"]), download=float(row["dlStatus"]),
                  upload_start_ms=round(row["phases"]["3"], 1))
    log = (directory / "server.log").read_text()
    if mode == G:
        return dict(result, **transfers(log))
    requests = re.findall(r'"(POST|GET) /backend/[^ ]+ HTTP/1\.1" (\d+)', log)
    posts = requests.count(("POST", "200"))
    if (not posts or len(requests) != log.count(" /backend/")
            or any(status != "200" for _, status in requests)):
        raise ValueError(f"Inspect Apache logs for {key}")
    return dict(result, apache_200=posts)


def report(rows):
    index = {str(r["round"]) + "-" + r["mode"]: r for r in rows}
    if set(index) != set(KEYS + TCP + REPEAT) or len(index) != len(rows):
        raise ValueError("Expected one row per scheduled trial")
    rows = [index[k] for k in KEYS + TCP]
    for metric in ["upload", "download"]:
        rates = {m: [float(r[metric]) for r in rows if r["mode"] == m] for m in (W, G, P)}
        print(metric, {m: stats.median(values) for m, values in rates.items()})
        for a, b in [(W, P), (G, P), (G, W)]:
            delta = [100 * (x / y - 1) for x, y in zip(rates[a], rates[b], strict=True)]
            print(a, "/", b, "median %.2f%%, median absolute %.2f%%" %
                  (stats.median(delta), stats.median(map(abs, delta))), [round(d, 2) for d in delta])
        extra = [100 * (float(index[f"{i}-{G}"][metric]) / float(index[f"{i}-{P}"][metric]) - 1)
                 for i in (7, 8)]
        print("Follow-up Go / PHP", [round(d, 2) for d in extra])
    print("TCP median", stats.median(float(r["upload"]) for r in rows if r["mode"] == "docker3"))


if __name__ == "__main__":
    if sys.argv[1:] == ["run"]:
        collect(KEYS, TCP)
    elif sys.argv[1:] == ["repeat"]:
        collect(REPEAT, [])
    elif sys.argv[1:] == ["export"]:
        data = [sample(key) for key in KEYS + TCP + REPEAT]
        writer = csv.DictWriter(sys.stdout, list(dict.fromkeys(k for r in data for k in r)),
                                lineterminator="\n")
        writer.writeheader()
        writer.writerows(data)
    elif sys.argv[1:2] == ["report"] and len(sys.argv) <= 3:
        source = Path(sys.argv[2]) if len(sys.argv) == 3 else run.HERE / "classic.csv"
        with source.open() as file:
            report(list(csv.DictReader(file)))
    else:
        raise SystemExit("Usage: classic.py run|repeat|export|report [CSV]")
