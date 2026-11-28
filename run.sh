#!/bin/bash
set -euo pipefail

project_dir="$(cd "$(dirname "$0")" && pwd)"
cd "$project_dir"

if ! command -v node >/dev/null 2>&1; then
    printf '%s\n' "Install Node.js 22 LTS or newer before running FLOW."
    exit 1
fi
if [ ! -f node_modules/maplibre-gl/dist/maplibre-gl.js ]; then
    npm ci
fi
exec npm start -- --open "$@"
