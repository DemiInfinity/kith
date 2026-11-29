#!/bin/bash
# Runs a debug build of the desktop app against a Kith server, driven by KITH_DEV_DRIVE
# (app/src/devdrive.rs), and takes a screenshot of the window at each `shot=<name>` step.
#
#   desktop/tools/drive.sh <out-dir> "server=http://127.0.0.1:8898;signin=dev;shot=chat;say=Hi;reply=1;shot=reply"
#
# Needs: a debug build (cargo build), and Screen Recording permission for the terminal.
# Saved settings go to a fresh temporary folder (KITH_CONFIG_DIR); the sign-in still goes to the
# login Keychain (service app.kith.desktop) like the real app.
set -u
OUT=${1:?out dir}
DRIVE=${2:?drive steps}
HERE=$(cd "$(dirname "$0")" && pwd)
APP=${APP:-$HERE/../target/debug/kith}
mkdir -p "$OUT"
CFG=$(mktemp -d)
LOG=$OUT/app.log
WINID=$OUT/.winid-pid
if [ ! -x "$WINID" ]; then
  cat > "$OUT/.winid.swift" <<'SWIFT'
import CoreGraphics
let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
for w in list where (w[kCGWindowOwnerPID as String] as? Int) == Int(CommandLine.arguments[1]) && (w[kCGWindowLayer as String] as? Int) == 0 {
    print(w[kCGWindowNumber as String] as? Int ?? 0); break
}
SWIFT
  swiftc -O -o "$WINID" "$OUT/.winid.swift"
fi
KITH_CONFIG_DIR="$CFG" KITH_DEBUG=1 KITH_DEV_DRIVE="$DRIVE;wait=1;quit=1" "$APP" > "$LOG" 2>&1 &
PID=$!
seen=0
while kill -0 $PID 2>/dev/null; do
  n=$(grep -c 'SHOT ' "$LOG")
  while [ "$seen" -lt "$n" ]; do
    seen=$((seen + 1))
    name=$(grep 'SHOT ' "$LOG" | sed -n "${seen}p" | sed 's/.*SHOT //')
    sleep 0.8
    W=$("$WINID" $PID)
    [ -n "$W" ] && screencapture -x -o -l "$W" "$OUT/$name.png" && echo "shot $OUT/$name.png"
  done
  grep -q 'dev drive: quit' "$LOG" && break
  sleep 0.3
done
kill $PID 2>/dev/null
wait $PID 2>/dev/null
rm -rf "$CFG"
