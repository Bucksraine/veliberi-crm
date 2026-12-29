#!/usr/bin/env bash
set -euo pipefail

case "${1:-}:$#" in
  --estimate:2|--prepare:2|--install:3) ;;
  *) printf 'Usage: bash %s {--estimate|--prepare} OUTPUT_DIRECTORY\n       bash %s --install OUTPUT_DIRECTORY EXISTING_ARCHIVE\n' "$0" "$0" >&2; exit 2 ;;
esac

pmtiles=${PMTILES_BIN:-pmtiles}
source=https://build.protomaps.com/20261217.pmtiles
bbox=36.65,55.08,38.55,56.20
expected=5a6128e21f679e5baf2fda9a68f0078d3e880dc35ac924dd0f3d10b6fdaa4847
destination=$2/moscow-20261217.pmtiles
options=("--bbox=$bbox" --maxzoom=15 --download-threads=4 --overfetch=0.05)

if [[ "$1" == --estimate ]]; then
  "$pmtiles" extract "$source" "$destination" "${options[@]}" --dry-run
  exit
fi

mkdir -p -- "$2"
if [[ -f "$destination" ]]; then
  printf '%s  %s\n' "$expected" "$destination" | sha256sum --check
  exit
fi
available=$(df -Pk -- "$2" | awk 'NR == 2 { print $4 }')
if [[ ! "$available" =~ ^[0-9]+$ || "$available" -lt 524288 ]]; then
  printf 'At least 512 MiB of free space is required for this archive.\n' >&2
  exit 1
fi

temporary=$(mktemp "$2/.moscow-20261217.XXXXXXXX")
trap 'rm -f -- "$temporary"' EXIT
if [[ "$1" == --install ]]; then
  cp -- "$3" "$temporary"
else
  "$pmtiles" extract "$source" "$temporary" "${options[@]}"
fi
"$pmtiles" verify "$temporary"
printf '%s  %s\n' "$expected" "$temporary" | sha256sum --check
chmod 0644 -- "$temporary"
mv -- "$temporary" "$destination"
printf '%s\n' "$destination"
