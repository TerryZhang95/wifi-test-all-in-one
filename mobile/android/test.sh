#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
javac -encoding UTF-8 -d "$out" app/src/main/java/com/github/terryzhang95/wifitest/DashboardPolicy.java tests/DashboardPolicyTest.java
java -cp "$out" com.github.terryzhang95.wifitest.DashboardPolicyTest
