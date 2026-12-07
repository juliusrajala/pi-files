#!/bin/bash
# Wait for a fixed duration, then print a wake marker.
#
# Use this to give a stalled agent pane time to reset (for example, a model
# usage limit) before sending it the command to continue its task.
#
# Usage:
#   wait.sh <duration>
#
# <duration> is a string of one or more number+unit pairs, where the unit is:
#   s   seconds
#   m   minutes
#   h   hours
#   d   days
# Examples: 52m, 4h30m, 90s, 1d, 2h15m10s
#
# The script blocks for the full duration, then prints a "WAKE:" marker so
# the caller knows the wait is over. It always exits 0 on a successful wait
# and 2 on a bad argument.

set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 <duration>  (e.g. 52m, 4h30m, 90s, 1d)" >&2
  exit 2
fi

duration="$1"
seconds=0
rest="$duration"

while [[ -n "$rest" ]]; do
  if [[ "$rest" =~ ^([0-9]+)([smhd])(.*)$ ]]; then
    n="${BASH_REMATCH[1]}"
    unit="${BASH_REMATCH[2]}"
    rest="${BASH_REMATCH[3]}"
    case "$unit" in
      s) seconds=$((seconds + n)) ;;
      m) seconds=$((seconds + n * 60)) ;;
      h) seconds=$((seconds + n * 3600)) ;;
      d) seconds=$((seconds + n * 86400)) ;;
    esac
  else
    echo "Error: invalid duration '$duration'. Use number+unit pairs like 52m, 4h30m, 90s, 1d." >&2
    exit 2
  fi
done

if [[ $seconds -le 0 ]]; then
  echo "Error: duration must be greater than zero." >&2
  exit 2
fi

echo "WAITING $duration (${seconds}s)"
sleep "$seconds"
echo "WAKE: $duration elapsed"
