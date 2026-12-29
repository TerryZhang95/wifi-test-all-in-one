"""Check each trial, then produce one publishable CSV without machine identifiers."""

import argparse
import csv
import json
import pathlib
import re
import statistics
import sys

MIB = 1024**2
MODES = (
    "native1",
    "native3",
    "nativeR",
    "mac",
    "docker1",
    "docker3",
    "dockerR",
    "wifi",
    "lsDefault",
    "wifi1",
    "ls1",
    "ls3",
)
MATCHED = {"wifi1", "wifiAuto", "ls1", "ls3", "xhr", "fetch"}


def read(path):
    return json.loads(path.read_text())


def verify(ok, path):
    if not ok:
        raise ValueError(f"Inconsistent measurement in {path}")


def container_stats(folder):
    path = folder / "container.jsonl"
    if not path.exists():
        return {}
    # The Docker CLI adds terminal control sequences even on a redirected stream.
    data = [json.loads(raw) for raw in re.findall(r"\{[^\n]*?\}", path.read_text())]

    def mib(value):
        amount, unit = re.fullmatch(r"([\d.]+)(\w+)", value.split()[0]).groups()
        return float(amount) * {"B": 1 / MIB, "KiB": 1 / 1024, "MiB": 1, "GiB": 1024}[unit]

    return {
        "container_peak_mib": max(mib(d["MemUsage"]) for d in data),
        "container_peak_cpu": max(float(d["CPUPerc"].rstrip("%")) for d in data),
    }


def check(folder):
    pair, mode = folder.name.split("-")
    r = read(folder / "result.json")
    verify(mode in MODES or mode in MATCHED, folder)
    row = {"pair": int(pair), "mode": mode}
    row.update(container_stats(folder))
    if (folder / "iperf.json").exists():
        raw = read(folder / "iperf.json")
        start = raw["start"]["test_start"]
        rx = raw["end"]["sum_received"]
        n = 3 if mode.endswith("3") else 1
        verify(
            start["protocol"] == "TCP"
            and start["num_streams"] == n
            and len(raw["end"]["streams"]) == n
            and bool(start["reverse"]) == mode.endswith("R")
            and start["omit"] == 1
            and start["duration"] == 10
            and start["blksize"] == 131072
            and all(x["remote_host"] == "127.0.0.1" for x in raw["start"]["connected"])
            and sum(s["receiver"]["bytes"] for s in raw["end"]["streams"]) == rx["bytes"],
            folder,
        )
        rate = 8 * rx["bytes"] / rx["seconds"] / 1e6
        verify(abs(rate - r["mbps"]) < 0.1 and abs(rx["seconds"] - 10) < 0.5, folder)
        key = "download" if mode.endswith("R") else "upload"
        row.update(
            {key: rate},
            seconds=rx["seconds"],
            streams=n,
            bytes=rx["bytes"],
            byte_source="TCP receiver",
            client_cpu=r["cpu"]["host_total"],
            server_cpu=r["cpu"]["remote_total"],
            client_peak_mib=max(v[0] or 0 for v in r["rssKiB"]) / 1024,
        )
        if mode.startswith("native"):
            row["server_peak_mib"] = max(v[1] or 0 for v in r["rssKiB"]) / 1024
        return row

    verify(r["upload"] > 0 and not r.get("error") and not r.get("aborted"), folder)
    samples = [json.loads(line) for line in (folder / "resources.jsonl").read_text().splitlines()]
    row["wall_seconds"] = r["wallMs"] / 1000
    active = samples[: int(row["wall_seconds"] + 0.8)]
    if mode in MATCHED:
        active = samples[2:11]
    row.update(
        upload=r["upload"],
        streams=3 if mode in ("lsDefault", "ls3") else 1,
        byte_source="XHR progress" if mode.startswith("ls") else "Go acknowledgement",
        client_cpu=statistics.mean(v["cpu"] for v in active),
        client_peak_mib=max(v["rssKiB"] for v in samples) / 1024,
        socket_median=statistics.median(len(v["local"]) for v in active),
        socket_peak=max(len(v["local"]) for v in active),
    )
    if mode == "mac":
        row.update(
            server_cpu=statistics.mean(v["server"][0] for v in active),
            server_peak_mib=max(v["server"][1] for v in samples) / 1024,
        )
    if mode not in MATCHED:
        verify(r["download"] > 0, folder)
        # The uninstrumented default page does not expose Auto's chosen width.
        if mode in ("wifi", "mac"):
            row["streams"] = ""
        row.update(download=r["download"], factor=1.06 if mode == "lsDefault" else 1)
        return row

    verify(r.get("protocols") == ["http/1.1"], folder)
    stats = r["stats"]
    if mode in ("ls1", "ls3"):
        cfg, s = r["settings"], stats["upload"]
        verify(
            cfg["overheadCompensationFactor"] == 1
            and cfg["telemetry_level"] == 0
            and r["status"]["testState"] == 4
            and cfg["time_ul_max"] == 10
            and cfg["time_ulGraceTime"] == 1
            and not cfg["time_auto"]
            and cfg["xhr_ulMultistream"] == s["peakXHR"] == row["streams"]
            and list(s["blocks"]) == ["8388608"]
            and s["progressBytes"] - s["warmupBytes"] == s["bytes"]
            and not s["errors"]
            and set(s["responses"]) <= {"200", "aborted"}
            and s["responses"].get("aborted", 0) <= row["streams"]
            and sum(s["responses"].values()) == s["started"],
            folder,
        )
        row.update(
            completed_200=s["responses"]["200"],
            end_aborts=s["responses"].get("aborted", 0),
            warmup_ms=s["warmupMs"],
            bytes=s["bytes"],
        )
    elif mode in ("wifi1", "wifiAuto"):
        if mode == "wifiAuto" or "peak" in stats:
            verify(
                stats["confirmed"] == stats["bytes"]
                and stats["peak"] in (1, 2, 3)
                and (mode == "wifiAuto" or stats["peak"] == 1),
                folder,
            )
            row["streams"] = stats["peak"]
        verify(
            r["all8MiBBlob"] and stats["bytes"] % (8 * MIB) == 0
            and r["blocks"] == {"Blob:8388608": stats["bytes"] // (8 * MIB)},
            folder,
        )
        row.update(bytes=stats["bytes"], warmup_ms=stats["warmupMs"])
    else:
        verify(
            mode in ("xhr", "fetch")
            and stats["requests"] * 8 * MIB == stats["bytes"]
            and stats["lastStartMs"] < stats["cutoffMs"] == 10000 <= stats["elapsedMs"]
            and stats["confirmedAtCutoff"] + stats["confirmedAfterCutoff"] == stats["bytes"]
            and 0 <= stats["confirmedAfterCutoff"] <= 8 * MIB,
            folder,
        )
        if mode == "xhr":
            verify(
                stats["progressAtCutoff"] + stats["progressAfterCutoff"]
                == stats["progressBytes"] == stats["bytes"],
                folder,
            )
        row.update(
            bytes=stats["bytes"],
            confirmed_at_cutoff=stats["confirmedAtCutoff"],
            progress_at_cutoff=stats.get("progressAtCutoff", ""),
            tail_ms=stats["extraWaitMs"],
        )
    row.update(seconds=r["elapsedMs"] / 1000, factor=1, protocol="/".join(r.get("protocols", [])))
    estimate = row["bytes"] * 8 / row["seconds"] / 1e6
    # LibreSpeed uses integer wall time. The observer records monotonic timer ticks.
    verify(9.98 <= row["seconds"] <= 10.6 and abs(estimate / r["upload"] - 1) < 0.002, folder)
    return row


def export(raw, dest, parallel=False):
    rows = [check(p.parent) for p in sorted(raw.glob("*/result.json"))]
    missing = [
        (i, m)
        for i in range(1, 4)
        for m in (("docker3", "wifiAuto", "ls3", "wifi", "lsDefault") if parallel else MODES)
        if not any(row["pair"] == i and row["mode"] == m for row in rows)
    ]
    if missing:
        print("Partial dataset. Missing round and mode:", missing, file=sys.stderr)
    fields = [
        "pair",
        "mode",
        "streams",
        "upload",
        "download",
        "factor",
        "byte_source",
        "bytes",
        "seconds",
        "wall_seconds",
        "warmup_ms",
        "protocol",
        "completed_200",
        "end_aborts",
        "socket_median",
        "socket_peak",
        "client_cpu",
        "client_peak_mib",
        "server_cpu",
        "server_peak_mib",
        "container_peak_cpu",
        "container_peak_mib",
    ]
    fields.extend(
        key for key in dict.fromkeys(key for row in rows for key in row) if key not in fields
    )
    with dest.open("w", newline="") as output:
        writer = csv.DictWriter(output, fields, lineterminator="\n")
        writer.writeheader()
        for row in rows:
            writer.writerow({k: round(v, 5) if isinstance(v, float) else v for k, v in row.items()})
    print(len(rows), "validated trials")
    return rows


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw", type=pathlib.Path)
    parser.add_argument("dest", type=pathlib.Path)
    parser.add_argument("--parallel", action="store_true", help="Check the parallel trial matrix")
    args = parser.parse_args()
    export(args.raw, args.dest, args.parallel)
