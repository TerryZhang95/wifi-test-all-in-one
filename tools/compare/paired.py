"""Recompute endpoint-relative percentages from trial rows, preserving the pairing."""

import csv
import statistics
import sys


def percentages(rows):
    rates = {}
    for row in rows:
        if row["upload"]:
            label = row["pair"], row["mode"]
            if label in rates:
                raise ValueError(f"duplicate row {label}")
            rates[label] = float(row["upload"])
    for key in sorted({p for p, m in rates if m in ("ls1", "wifi1", "docker1")}, key=int):
        ref = rates[key, "docker1"]
        wifi = rates[key, "wifi1"]
        ls = rates[key, "ls1"]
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
    with open(sys.argv[1], newline="") as src:
        results = list(percentages(csv.DictReader(src)))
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
