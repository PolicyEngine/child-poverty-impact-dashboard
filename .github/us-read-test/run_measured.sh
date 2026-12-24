#!/usr/bin/env bash
# Test-only (branches us-read-*, never merged).
# Run a command under /usr/bin/time -v, keep its log and timing file, and
# print the peak memory and wall time. If the command is killed for memory
# (signal 9 / exit 137) and SWAP_RETRY_GB is set, add a swapfile of that size
# on /mnt and retry once; both attempts are kept and reported.
#   run_measured.sh <label> <command...>
set -uo pipefail
label="$1"; shift
mkdir -p measure

attempt() {
  local n="$1"; shift
  echo "::group::${label} attempt ${n}: $*"
  # Memory trace in the step log every 20 s, so a run killed for memory
  # still shows how far it got.
  ( while sleep 20; do
      echo "MEM $(date -u +%H:%M:%SZ) used_mb=$(free -m | awk '/^Mem:/{print $3}') avail_mb=$(free -m | awk '/^Mem:/{print $7}') swap_used_mb=$(free -m | awk '/^Swap:/{print $3}') max_proc_rss_mb=$(ps -eo rss= --sort=-rss | head -1 | awk '{printf "%d", $1/1024}')"
    done ) &
  local sampler=$!
  /usr/bin/time -v -o "measure/${label}.time${n}.txt" "$@" 2>&1 | tee "measure/${label}.log${n}.txt"
  local rc=${PIPESTATUS[0]}
  kill "$sampler" 2>/dev/null
  echo "::endgroup::"
  local rss wall
  rss=$(awk -F': ' '/Maximum resident set size/ {print $2}' "measure/${label}.time${n}.txt")
  wall=$(awk -F': ' '/Elapsed \(wall clock\)/ {print $2}' "measure/${label}.time${n}.txt")
  echo "MEASURE ${label} attempt=${n} rc=${rc} max_rss_kb=${rss:-?} max_rss_gib=$(awk -v k="${rss:-0}" 'BEGIN{printf "%.3f", k/1048576}') wall=${wall:-?}" | tee -a measure/summary.txt
  return "$rc"
}

attempt 1 "$@"
rc=$?
if [ "$rc" -eq 0 ]; then exit 0; fi

oom=0
if grep -q "Command terminated by signal 9" "measure/${label}.time1.txt" || [ "$rc" -eq 137 ]; then oom=1; fi
sudo dmesg 2>/dev/null | grep -i -E "out of memory|oom-kill|killed process" | tail -5 | tee -a measure/summary.txt || true
if [ "$oom" -eq 1 ] && [ -n "${SWAP_RETRY_GB:-}" ]; then
  echo "MEASURE ${label}: attempt 1 killed for memory; adding ${SWAP_RETRY_GB} GB swap on /mnt and retrying once" | tee -a measure/summary.txt
  sudo fallocate -l "${SWAP_RETRY_GB}G" /mnt/swapfile-retry
  sudo chmod 600 /mnt/swapfile-retry
  sudo mkswap /mnt/swapfile-retry
  sudo swapon /mnt/swapfile-retry
  swapon --show | tee -a measure/summary.txt
  free -g | tee -a measure/summary.txt
  attempt 2 "$@"
  exit $?
fi
exit "$rc"
