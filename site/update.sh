#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "Usage: $0 <site-url> <extension-dir> [backend-dir]" >&2
  exit 1
fi

SITE_URL="${1%/}"
EXT_DIR="$2"
BACKEND_DIR="${3:-}"

if [[ ! "$SITE_URL" =~ ^https?:// ]]; then
  echo "site-url must start with https:// or http://" >&2
  exit 1
fi

update_from_zip() {
  local url="$1"
  local target_dir="$2"
  local required_file="$3"
  local tmp_zip tmp_dir
  tmp_zip="$(mktemp)"
  tmp_dir="$(mktemp -d)"
  trap 'rm -rf "$tmp_zip" "$tmp_dir"' RETURN
  echo "Downloading $url ..."
  curl -fsSL "$url" -o "$tmp_zip"
  unzip -oq "$tmp_zip" -d "$tmp_dir"
  if [ -n "$required_file" ] && [ ! -f "$tmp_dir/$required_file" ]; then
    echo "Downloaded ZIP did not contain expected file: $required_file" >&2
    exit 1
  fi
  mkdir -p "$target_dir"
  cp -rf "$tmp_dir/." "$target_dir/"
  echo "Updated $target_dir"
}

update_from_zip "$SITE_URL/downloads/helpex-chrome.zip" "$EXT_DIR" "manifest.json"
if [ -n "$BACKEND_DIR" ]; then
  update_from_zip "$SITE_URL/downloads/helpex-local-ai.zip" "$BACKEND_DIR" "server.js"
  echo "If backend dependencies changed, run 'npm ci' inside $BACKEND_DIR and restart 'npm start'."
fi
echo "Done! Open chrome://extensions and click the Reload icon on HELPEX."
