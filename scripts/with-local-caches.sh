#!/bin/sh
set -eu

PROJECT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
mkdir -p "$PROJECT_DIR/.cache/npm" \
  "$PROJECT_DIR/.cache/electron" \
  "$PROJECT_DIR/.cache/electron-builder"

export npm_config_cache="$PROJECT_DIR/.cache/npm"
export electron_config_cache="$PROJECT_DIR/.cache/electron"
export ELECTRON_BUILDER_CACHE="$PROJECT_DIR/.cache/electron-builder"

cd "$PROJECT_DIR"
exec "$@"
