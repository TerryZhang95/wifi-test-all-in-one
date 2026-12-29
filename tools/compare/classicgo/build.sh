#!/usr/bin/env bash
set -euo pipefail
if [[ $# != 1 || ( $1 != /* && $1 != --test ) ]]; then
  echo 'Usage: bash tools/compare/classicgo/build.sh /absolute/output | --test' >&2
  exit 2
fi
cd "$(dirname "$0")/../../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 - "$tmp" <<'PY'
import json, pathlib, re, sys
src = pathlib.Path("internal/server/server.go").resolve()
tmp = pathlib.Path(sys.argv[1]).resolve()
code, edits = re.subn(r"(?m)^(\s*maxUploadBytes\s*=\s*)8 << 20$", r"\g<1>20 << 20", src.read_text())
if edits != 1:
    sys.exit("Expected exactly one 8 MiB upload limit")
overlay = tmp / "server.go"
overlay.write_text(code)
(tmp / "overlay.json").write_text(json.dumps({"Replace": {str(src): str(overlay)}}))
PY
if [[ $1 == --test ]]; then
  CLASSICGO_OVERLAY=1 go test -race -count=1 -overlay "$tmp/overlay.json" ./tools/compare/classicgo
  exit
fi
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -overlay "$tmp/overlay.json" -o "$1" ./tools/compare/classicgo
