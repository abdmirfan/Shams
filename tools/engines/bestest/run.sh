#!/bin/sh
# Writes the BESTEST EnergyPlus inputs through Noor's pipeline and runs them, then compares.
# Usage: tools/engines/bestest/run.sh <energyplus executable> <Denver TMY3 epw> <work dir>
set -e
EP="$1"; EPW="$2"; OUT="$3"
[ -x "$EP" ] && [ -f "$EPW" ] && [ -n "$OUT" ] || { echo "usage: run.sh <energyplus> <USA_CO_Denver.Intl.AP.725650_TMY3.epw> <work dir>"; exit 2; }
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
NOOR_BESTEST_OUT="$OUT" npx vitest run test/energy-bestest.test.ts
for d in "$OUT"/*/; do
  (cd "$d" && "$EP" -w "$EPW" -d out in.idf > out.log 2>&1 || echo "EnergyPlus failed in $d") &
done
wait
python3 -I "$HERE/compare.py" "$OUT" "$OUT/results.md"
