"""Recompute endpoint-relative percentages from trial rows, preserving the pairing."""

import argparse
import csv
import statistics


def percentages(rows, streams=1):
    if streams not in (1, 3):
        raise ValueError("Expected one or three streams")
    modes = ("docker1", "wifi1", "ls1") if streams == 1 else ("docker3", "wifiAuto", "ls3")
    rates = {}
    for row in rows:
        if row["mode"] in modes and row["upload"]:
            if streams == 3 and int(row["streams"]) != streams:
                raise ValueError(f"Expected three streams for {row['mode']} in round {row['pair']}")
            label = row["pair"], row["mode"]
            if label in rates:
                raise ValueError(f"duplicate row {label}")
            rates[label] = float(row["upload"])
    for key in sorted({p for p, _ in rates}, key=int):
        ref, wifi, ls = (rates[key, mode] for mode in modes)
        wd = 100 * (wifi / ref - 1)
        ld = 100 * (ls / ref - 1)
        yield {
            "pair": key,
            "tcp": ref,
            "wifi": wifi,
            "libre": ls,
            "wifi_signed": wd,
            "libre_signed": ld,
            "wifi_abs": abs(wd),
            "libre_abs": abs(ld),
            "gap_pp": abs(wd) - abs(ld),
            "relative": 100 * (wifi / ls - 1),
        }


def verdict(results):
    if len(results) < 3:
        return "Incomplete"
    wifi = [r["wifi_abs"] for r in results]
    libre = [r["libre_abs"] for r in results]
    if max(wifi) < min(libre):
        return "WiFi Test closer"
    if max(libre) < min(wifi):
        return "LibreSpeed closer"
    if len(results) < 5:
        return "Repeat to five pairs"
    return "No stable separation"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv_file")
    parser.add_argument("--streams", choices=[1, 3], default=1, type=int)
    args = parser.parse_args()
    with open(args.csv_file, newline="") as src:
        results = list(percentages(csv.DictReader(src), args.streams))
    if not results:
        raise SystemExit("No matched trials")
    print(" ".join(results[0]))
    for r in results:
        print(r["pair"], *(f"{v:.3f}" for k, v in r.items() if k != "pair"))
    print(
        "median",
        *(f"{statistics.median(r[k] for r in results):.3f}" for k in results[0] if k != "pair"),
    )
    print(verdict(results))
