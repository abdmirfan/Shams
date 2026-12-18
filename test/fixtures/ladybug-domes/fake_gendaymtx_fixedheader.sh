#!/bin/sh
# As fake_gendaymtx.sh, but without the LATLONG= header line that Radiance 6.x writes: Ladybug 0.2.11
# skips a fixed number of header lines, so with that line it reads the ground row as sky patch 0 and
# drops the zenith (see README). Used for ladybug_domes_baghdad_m1_fixedheader.json.
D="$(dirname "$0")/../radiance"
for a in "$@"; do case "$a" in -d) grep -v '^LATLONG=' "$D/gendaymtx_baghdad_2026.2_m1_direct.txt"; exit;; -s) grep -v '^LATLONG=' "$D/gendaymtx_baghdad_2026.2_m1_diffuse.txt"; exit;; esac; done
