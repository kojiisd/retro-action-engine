#!/usr/bin/env bash
# Uploads the built game to one prefix of the site's bucket.
#
# Usage:
#   sync-game.sh <dist-dir> <bucket> pr-<n>         # PR preview   -> s3://<bucket>/pr-<n>/
#   sync-game.sh <dist-dir> <bucket> play/<slug>    # production   -> s3://<bucket>/play/<slug>/
#
# The deploy roles can write only their own prefix (ADR-0014, ADR-0032), so nothing outside it is
# listed, written or deleted.
# Cache policy (ADR-0014): Vite's hashed files in assets/ are immutable. Everything else
# (index.html, pack data) is no-cache.
# Order: new assets first, then the rest, then stale assets are removed, so a page never
# references an asset that was already deleted.
set -euo pipefail

dist="${1:-}"
bucket="${2:-}"
prefix="${3:-}"

usage() {
  echo "usage: $0 <dist-dir> <bucket> pr-<n>|play/<slug>" >&2
  exit 2
}

[[ $# -eq 3 && -n "$dist" && -n "$bucket" ]] || usage
[[ -d "$dist" ]] || { echo "dist directory not found: $dist" >&2; exit 1; }
[[ -f "$dist/index.html" ]] || { echo "no index.html in $dist" >&2; exit 1; }
[[ "$prefix" =~ ^pr-[0-9]+$ || "$prefix" =~ ^play/[a-z0-9]+(-[a-z0-9]+)*$ ]] ||
  { echo "prefix must be pr-<n> or play/<slug>, got '$prefix'" >&2; exit 2; }

dest="s3://${bucket}/${prefix}"
immutable='public, max-age=31536000, immutable'
revalidate='no-cache'

# AWS CLI filters match the path relative to the sync root. Later filters win.
hashed=(--exclude '*' --include 'assets/*')
not_hashed=(--exclude 'assets/*')

echo "Uploading hashed assets to ${dest}/"
aws s3 sync "$dist" "${dest}/" "${hashed[@]}" --cache-control "$immutable" --no-progress

echo "Uploading the rest to ${dest}/"
aws s3 sync "$dist" "${dest}/" --delete "${not_hashed[@]}" --cache-control "$revalidate" \
  --no-progress

echo "Removing stale hashed assets from ${dest}/"
aws s3 sync "$dist" "${dest}/" --delete "${hashed[@]}" --cache-control "$immutable" --no-progress
