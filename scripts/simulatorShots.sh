#!/bin/sh
# Guided iOS Simulator capture of the App Store screenshots (docs/ops/simulator-screenshot-pass.md). Owner-assisted: the simulator cannot be
# tapped from the command line, so for each shot this script says what to put on screen, waits for Enter, then captures with
# `xcrun simctl io screenshot` (pixel-exact, no window frame).
#
#   sh scripts/simulatorShots.sh [--set 6.9in|6.3in|6.5in] [--date YYYY-MM-DD] [--out DIR] [--only NN] [--flatten] [--dry-run] [--list]
#
# Relation to docs/ops/app-store-candidate/scripts/capture-store-screenshots.sh (2026-12-20): that script is the older single-size capture
# (6.9in only, takes --app to install a build, writes wherever --out says). This one adds the three sets, the dated default folder outside the
# repo, the in-repo refusal and an alpha check; it does not install a build. Prefer this one.
# READ-ONLY toward the repo: it reads nothing from it and refuses an --out inside it. PNGs go to ~/Documents/Racehorse-Store-Shots/<date>/<set>/
# by default. Never commit them (the repo is public; the shots show account data). No credential is read, asked for or written: the owner
# signs in by hand in the Simulator with a test account.
set -eu

SET="6.9in"; DATE="$(date +%F)"; OUT=""; ONLY=""; FLATTEN=0; DRY=0; LIST=0
while [ $# -gt 0 ]; do case "$1" in
  --set) SET="$2"; shift 2;; --date) DATE="$2"; shift 2;; --out) OUT="$2"; shift 2;; --only) ONLY="$2"; shift 2;;
  --flatten) FLATTEN=1; shift;; --dry-run) DRY=1; shift;; --list) LIST=1; shift;;
  -h|--help) sed -n '2,11p' "$0"; exit 0;;
  *) echo "unknown argument: $1" >&2; exit 2;; esac; done

# set | simulator name | expected landscape pixels
case "$SET" in
  6.9in) DEVICE="iPhone 18 Pro Max"; W=2868; H=1320;;   # Dynamic Island, large class; the primary set
  6.3in) DEVICE="iPhone 18 Pro";     W=2622; H=1206;;   # Dynamic Island, medium class (the "at least one required" class in app-store-readiness.md section 6)
  6.5in) DEVICE="RH iPhone 16 Plus"; W=2796; H=1290;;   # Dynamic Island, large class (listed size). The Face ID 2778x1284 size has no simulator here.
  *) echo "unknown --set '$SET' (6.9in, 6.3in, 6.5in)" >&2; exit 2;; esac

# NN | name | what to put on screen. Signed in as test account A unless stated. See the doc for how to reach each state.
SHOTS='01|home|Home: Daily Fritz and Daily Puzzles cards, streak strip, tab bar; no legal footer
02|fritz-in-play|Play vs Fritz mid-hand: board, race track and your tiles all visible
03|daily-fritz|Daily Fritz hub: Best of 3 and the day set, leaderboard entry
04|puzzle-rush|Puzzle Rush hub: Warm-Up / Building / Master stages
05|quick-match|Live match against test account B (two devices), opponent name and rating visible
06|learn|Learn > Guided Match: a coached move with the explanation card
07|social|Social: leaderboard or a profile with rating history'

if [ "$LIST" = "1" ]; then
  echo "set $SET: $DEVICE, expected ${W}x${H}"; echo "$SHOTS" | while IFS='|' read -r NN NAME STEP; do echo "  $SET-$NN-$NAME: $STEP"; done; exit 0
fi

[ -n "$OUT" ] || OUT="$HOME/Documents/Racehorse-Store-Shots/$DATE/$SET"
# Refuse to write inside a git checkout: screenshots must stay out of the public repo. No git needed: resolve the nearest existing
# folder physically (so `..` and symlinks cannot hide a repo) and look for a .git entry in it or any parent. Any doubt refuses.
case "$OUT" in *..*) echo "refusing: --out must not contain '..'" >&2; exit 2;; esac
case "$OUT" in /*) ABS="$OUT";; *) ABS="$(pwd)/$OUT";; esac
PARENT="$ABS"; while [ ! -d "$PARENT" ]; do PARENT="$(dirname "$PARENT")"; done
PHYS="$(cd -P "$PARENT" 2>/dev/null && pwd -P)" || { echo "refusing: cannot resolve $PARENT" >&2; exit 2; }
D="$PHYS"; while :; do
  if [ -e "$D/.git" ]; then echo "refusing: $ABS is inside a git checkout ($D); pick a folder outside the repo" >&2; exit 2; fi
  [ "$D" = "/" ] && break; D="$(dirname "$D")"
done

run() { if [ "$DRY" = "1" ]; then echo "+ $*"; else "$@"; fi; }

if [ "$DRY" = "1" ]; then UDID="<UDID of $DEVICE>"; else
  UDID=$(xcrun simctl list devices available | grep -F "    $DEVICE (" | head -1 | sed -E 's/.*\(([0-9A-F-]{36})\).*/\1/')
  [ -n "$UDID" ] || { echo "no available simulator named '$DEVICE' (xcrun simctl list devices available)" >&2; exit 1; }
fi
echo "device: $DEVICE ($UDID)  set: $SET  expected: ${W}x${H}  out: $ABS"
run mkdir -p "$ABS"
run xcrun simctl boot "$UDID" 2>/dev/null || true
run xcrun simctl bootstatus "$UDID" -b
# Clean status bar: 9:41, charged and 100 percent, Wi-Fi only, no carrier.
run xcrun simctl status_bar "$UDID" override --time 9:41 --batteryState charged --batteryLevel 100 --dataNetwork wifi --wifiMode active --wifiBars 3 --cellularMode notSupported --operatorName ""
[ "$DRY" = "1" ] || trap 'xcrun simctl status_bar "$UDID" clear >/dev/null 2>&1 || true' EXIT

size_of() { w=$(sips -g pixelWidth "$1" | awk '/pixelWidth/{print $2}'); h=$(sips -g pixelHeight "$1" | awk '/pixelHeight/{print $2}'); echo "${w}x${h}"; }
alpha_of() { sips -g hasAlpha "$1" | awk '/hasAlpha/{print $2}'; }

echo "$SHOTS" | while IFS='|' read -r NN NAME STEP; do
  [ -z "$ONLY" ] || [ "$ONLY" = "$NN" ] || continue
  f="$ABS/$SET-$NN-$NAME.png"
  if [ "$DRY" = "1" ]; then echo "+ [$SET-$NN-$NAME] $STEP"; echo "+ xcrun simctl io $UDID screenshot $f"; continue; fi
  printf '\n[%s-%s-%s] %s\nPut it on screen, then press Enter (s = skip)... ' "$SET" "$NN" "$NAME" "$STEP"
  read -r ans </dev/tty || ans=""
  [ "$ans" = "s" ] && { echo "  skipped"; continue; }
  xcrun simctl io "$UDID" screenshot "$f" >/dev/null 2>&1
  sz=$(size_of "$f"); al=$(alpha_of "$f")
  [ "$sz" = "${W}x${H}" ] && echo "  saved $f ($sz)" || echo "  WARNING: $f is $sz, not ${W}x${H}. Rotate the Simulator to landscape (Device > Rotate) and retake." >&2
  if [ "$al" = "yes" ]; then
    if [ "$FLATTEN" = "1" ]; then sips -s format jpeg "$f" --out "${f%.png}.jpg" >/dev/null && echo "  has alpha: wrote ${f%.png}.jpg (upload the JPEG)"; else echo "  WARNING: has an alpha channel; App Store Connect rejects it. Re-run with --flatten to write a JPEG." >&2; fi
  fi
done
echo; echo "Done. Open the folder in Quick Look and run the checklist in docs/ops/simulator-screenshot-pass.md section 6 on every image."
