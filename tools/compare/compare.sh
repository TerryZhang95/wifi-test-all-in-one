#!/bin/sh
set -eu

compose() {
    docker compose -p wifi-compare -f "$(dirname "$0")/compose.yaml" "$@"
}

case "${1:-}" in
    up)
        if [ "$#" -ne 2 ] || [ ! -f "$2" ] || [ ! -x "$2" ]; then
            echo 'Usage: compare.sh up /path/to/static-linux-arm64-executable' >&2
            exit 2
        fi
        case "$2" in
            /*) WIFI_BINARY=$2 ;;
            *) WIFI_BINARY=$PWD/$2 ;;
        esac
        export WIFI_BINARY
        compose up -d --wait --wait-timeout 60
        ;;
    down)
        # Compose interpolates bind paths even when only removing the project.
        export WIFI_BINARY=/dev/null
        compose down --volumes
        ;;
    *)
        echo 'Usage: compare.sh up EXECUTABLE | down' >&2
        exit 2
        ;;
esac
