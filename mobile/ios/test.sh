#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
plutil -lint WiFiTest.xcodeproj/project.pbxproj App/Info.plist App/*.lproj/*.strings
swiftc -frontend -parse App/*.swift
swiftc App/DashboardPolicy.swift App/LocalLinks.swift tests/main.swift -o "$out/policy"
"$out/policy"
