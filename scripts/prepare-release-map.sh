#!/usr/bin/env bash
set -euo pipefail
# Render builds on Linux. Keep a versioned local copy whenever available.
dest=public/map-data/moscow-release.pmtiles
mkdir -p public/map-data
if [[ -f "$dest" ]]; then exit 0; fi
if [[ -f public/map-data/moscow-20261217.pmtiles ]]; then
  cp public/map-data/moscow-20261217.pmtiles "$dest"
  exit 0
fi
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
version=1.31.2
curl -fsSL --retry 2 "https://github.com/protomaps/go-pmtiles/releases/download/v${version}/go-pmtiles_${version}_Linux_x86_64.tar.gz" | tar -xz -C "$tmp"
source_date=${MAP_SNAPSHOT_DATE:-$(date -u -d yesterday +%Y%m%d)}
[[ "$source_date" =~ ^[0-9]{8}$ ]]
"$tmp/pmtiles" extract "https://build.protomaps.com/${source_date}.pmtiles" "$tmp/moscow.pmtiles" --bbox=36.65,55.08,38.55,56.20 --maxzoom=15 --download-threads=4 --overfetch=0.05
"$tmp/pmtiles" verify "$tmp/moscow.pmtiles"
mv "$tmp/moscow.pmtiles" "$dest"
