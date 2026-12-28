#!/bin/sh
# Capture the App Store 6.9-inch landscape screenshots (2868 x 1320) from an iOS Simulator.
#
#   sh capture-store-screenshots.sh --out <dir> [--device "iPhone 18 Pro Max"] [--app <path/to/App.app>] [--probe]
#
# The simulator tool cannot send taps, so you drive the app by hand: for each shot the script prints what to put on screen, waits for
# Enter, captures, and checks the pixel size. --probe only boots, sets the clean status bar, captures once and reports the size
# (use it to confirm the device). Nothing is signed in for you and no credentials are read or written.
set -eu
OUT=""; DEVICE="iPhone 18 Pro Max"; APP=""; PROBE=0; BUNDLE="com.playracehorse.dominoes"
while [ $# -gt 0 ]; do case "$1" in
  --out) OUT="$2"; shift 2;; --device) DEVICE="$2"; shift 2;; --app) APP="$2"; shift 2;; --probe) PROBE=1; shift;;
  *) echo "unknown argument: $1" >&2; exit 2;; esac; done
[ -n "$OUT" ] || { echo "--out <dir> is required" >&2; exit 2; }
mkdir -p "$OUT"

UDID=$(xcrun simctl list devices available | grep -F "    $DEVICE (" | head -1 | sed -E 's/.*\(([0-9A-F-]{36})\).*/\1/')
[ -n "$UDID" ] || { echo "no available simulator named '$DEVICE'" >&2; xcrun simctl list devices available | grep -i "pro max" >&2; exit 1; }
echo "device: $DEVICE ($UDID)"
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b >/dev/null
open -a Simulator --args -CurrentDeviceUDID "$UDID" >/dev/null 2>&1 || true
xcrun simctl status_bar "$UDID" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularMode active --cellularBars 4 --wifiBars 3
trap 'xcrun simctl status_bar "$UDID" clear >/dev/null 2>&1 || true' EXIT

size_of() { w=$(sips -g pixelWidth "$1" | awk '/pixelWidth/{print $2}'); h=$(sips -g pixelHeight "$1" | awk '/pixelHeight/{print $2}'); echo "${w}x${h}"; }

if [ "$PROBE" = "1" ]; then
  f="$OUT/probe.png"; xcrun simctl io "$UDID" screenshot "$f" >/dev/null 2>&1
  echo "probe capture: $(size_of "$f") (a portrait home screen reads 1320x2868; the landscape app reads 2868x1320)"; exit 0
fi

if [ -n "$APP" ]; then xcrun simctl install "$UDID" "$APP"; fi
xcrun simctl launch "$UDID" "$BUNDLE" >/dev/null || { echo "app $BUNDLE is not installed on this simulator; pass --app <App.app>" >&2; exit 1; }
echo "App launched. It is landscape-only, so rotate the Simulator window if it is not already (Device > Rotate)."

# name | what to put on screen (signed in as demo account A unless said otherwise)
cat <<'LIST' | while IFS='|' read -r NAME STEP; do
01-home|Home with the Daily Fritz and Daily Puzzles cards, some streak or rating history showing
02-fritz-in-play|Single Player > Play vs Fritz > start a game, stop mid-hand with the board and your tiles visible
03-daily-fritz|Daily Fritz hub showing the set, Best of 3, and the leaderboard entry
04-puzzle-rush|Puzzle Rush hub (Warm-Up / Building / Master stages) or a puzzle in progress
05-quick-match|Multiplayer: a live match in progress against account B (needs two devices), or the Quick Match lobby
06-learn|Learn > Guided Match, a coached move with the explanation card visible
07-social|Social: leaderboard or a player profile with rating history
LIST
  printf '\n[%s] %s\nPress Enter when it is on screen... ' "$NAME" "$STEP"; read -r _ </dev/tty
  f="$OUT/$NAME.png"; xcrun simctl io "$UDID" screenshot "$f" >/dev/null 2>&1
  sz=$(size_of "$f")
  if [ "$sz" = "2868x1320" ]; then echo "  saved $f ($sz)"; else echo "  WARNING: $f is $sz, not 2868x1320. Rotate to landscape and retake." >&2; fi
done
echo; echo "Done. Review every image: no test data, no real emails or names, no debug UI, no tournament or Journey screens."
