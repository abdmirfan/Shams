#!/usr/bin/env bash
# Builds gendaymtx alone from the Radiance sources, for cloud tests and
# cross-checks on Linux (the Windows app uses the official release binaries).
# Usage: tools/radiance/build-gendaymtx-linux.sh <Radiance source checkout> <out dir>
# Then: NOOR_RADIANCE_DIR=<out dir> runs the desktop app against it.
set -euo pipefail
src="$1"; out="$2"
mkdir -p "$out/bin" "$out/lib"
cd "$src/src/gen"
gcc -O2 -I../common -o "$out/bin/gendaymtx" gendaymtx.c sun.c loadEPW.c \
  ../common/fixargv0.c ../common/header.c ../common/tcos.c ../common/portio.c \
  ../common/words.c ../common/fputword.c -lm
echo "Radiance $(cat "$src/src/util/VERSION" 2>/dev/null || echo source) gendaymtx (local Linux build)" > "$out/VERSION"
echo "built $out/bin/gendaymtx"
