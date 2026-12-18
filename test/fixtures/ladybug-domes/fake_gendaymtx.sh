#!/bin/sh
# Stands in for gendaymtx: prints the stored gendaymtx 6.1a outputs (-d direct, -s diffuse).
D="$(dirname "$0")/../radiance"
for a in "$@"; do case "$a" in -d) cat "$D/gendaymtx_baghdad_2026.2_m1_direct.txt"; exit;; -s) cat "$D/gendaymtx_baghdad_2026.2_m1_diffuse.txt"; exit;; esac; done
