#!/usr/bin/env bash
# Reproduces R3 routing experiments. Usage: bash run_all.sh  (from research/r3-routing)
set -u
OUT=results
mkdir -p "$OUT"
{
  echo "date_utc: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "node: $(node --version)"
  echo "os: $(uname -a)"
  powershell -NoProfile -Command "(Get-CimInstance Win32_Processor).Name; 'logical_cpus: ' + (Get-CimInstance Win32_Processor).NumberOfLogicalProcessors; 'ram_gb: ' + [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1GB,1)" 2>/dev/null
} > "$OUT/hardware.txt"
for s in 1 2 3; do node proptest.mjs "$s" 40000 > "$OUT/proptest_seed$s.txt" 2>&1; done
MUTATE=natural node proptest.mjs 1 40000 > "$OUT/proptest_mutation_natural_seed1.txt" 2>&1
node floatdemo.mjs > "$OUT/floatdemo.txt" 2>&1
node bench.mjs > "$OUT/bench.txt" 2>&1
echo done > "$OUT/DONE"
