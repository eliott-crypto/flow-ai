#!/bin/bash
set -euo pipefail

project_dir="$(cd "$(dirname "$0")/.." && pwd)"
cd "$project_dir"

mkdir -p .build/module-cache
export CLANG_MODULE_CACHE_PATH="$project_dir/.build/module-cache"
export SWIFTPM_MODULECACHE_OVERRIDE="$CLANG_MODULE_CACHE_PATH"

swift build --build-system native --manifest-cache local --disable-sandbox -c release
binary_dir="$(swift build --build-system native --manifest-cache local --disable-sandbox -c release --show-bin-path)"
app="$project_dir/.build/FLOW.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
install -m 755 "$binary_dir/FLOW" "$app/Contents/MacOS/FLOW"
install -m 644 "$project_dir/scripts/Info.plist" "$app/Contents/Info.plist"
cp -R "$binary_dir/FLOW_FlowCore.bundle" "$app/Contents/Resources/"
if [[ $# -gt 0 ]]; then
    open -n "$app" --args "$@"
else
    open "$app"
fi
