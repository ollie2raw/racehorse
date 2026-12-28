#!/usr/bin/env bash
# One-command iOS Simulator store-screenshot reshoot for the six route shots (docs/ops/simulator-reshoot-runbook.md).
#
#   bash scripts/simulatorReshoot.sh [options] <clone-dir>
#
# <clone-dir> is a THROWAWAY path that must not exist yet (or be empty) and must be outside every git checkout. The script clones
# origin/main there, builds the simulator app there, and deletes the clone and its derived data on exit. It never builds in, or writes
# to, the main checkout. Run it only AFTER the short-landscape fix (PR #882) is on main; pass --expect-commit <sha> to refuse otherwise.
#
# Options:
#   --dry-run             print the plan and every command, run nothing, touch nothing
#   --date YYYY-MM-DD     output folder date (default: today)
#   --env-ios FILE        owner's production iOS env file, copied into the clone for the build and deleted with it
#                         (default: <main checkout>/client/.env.ios; its contents are never printed)
#   --expect-commit SHA   refuse unless the clone's HEAD contains SHA (use the merge commit of #882)
#   --wait SECONDS        longest wait per shot for the first paint (default 25; readiness polling usually finishes sooner)
#   --min-wait SECONDS    shortest wait per shot before polling (default 8)
#   --keep                keep the clone and derived data (default: delete)
#   --only NAME           only the named device set: 6.9in, 6.3in or layout-16e
#   --route NAME          only the named route shot (home, solo, fritz-setup, how-to-play, learn, settings)
#   -h, --help            this text
#
# Devices (verified with `xcrun simctl list devices available`, 2026-12-25; nothing is ever created): iPhone 18 Pro Max (6.9in, 2868x1320),
# iPhone 18 Pro (6.3in, 2622x1206), RH iPhone 16e (layout check only, 2532x1170 expected, not a store set).
# Images: ~/Documents/Racehorse-Store-Shots/<date>/<size>/<size>-<name>.png, alpha flattened, outside the repo. NEVER commit them.
# Tap-driven shots (guided match, in-play, signed-in) are owner-assisted: see --owner-steps.
set -euo pipefail

DRY=0; DATE="$(date +%F)"; ENV_IOS=""; EXPECT=""; WAIT=25; MINWAIT=8; KEEP=0; ONLY=""; ROUTE_ONLY=""; CLONE=""; OWNER=0
MIN_FREE_KIB=$((11 * 512 * 1024))   # 5.5 GiB
BUNDLE="com.playracehorse.dominoes"
REMOTE="https://github.com/ollie2raw/racehorse.git"
MAIN_CHECKOUT="/Users/olivermorid/racehorse-dominoes"

usage() { sed -n '2,25p' "$0"; }
die() { echo "error: $*" >&2; exit 2; }

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1; shift;;
    --date) DATE="${2:?}"; shift 2;;
    --env-ios) ENV_IOS="${2:?}"; shift 2;;
    --expect-commit) EXPECT="${2:?}"; shift 2;;
    --wait) WAIT="${2:?}"; shift 2;;
    --min-wait) MINWAIT="${2:?}"; shift 2;;
    --keep) KEEP=1; shift;;
    --only) ONLY="${2:?}"; shift 2;;
    --route) ROUTE_ONLY="${2:?}"; shift 2;;
    --owner-steps) OWNER=1; shift;;
    -h|--help) usage; exit 0;;
    -*) die "unknown option: $1";;
    *) [ -z "$CLONE" ] || die "one clone-dir only"; CLONE="$1"; shift;;
  esac
done

# size | simulator name | expected landscape pixels | store set?
DEVICES=(
  "6.9in|iPhone 18 Pro Max|2868x1320|store"
  "6.3in|iPhone 18 Pro|2622x1206|store"
  "layout-16e|RH iPhone 16e|2532x1170|layout"
)
# name | route (appStartPath)
ROUTES=(
  "home|/"
  "solo|/solo"
  "fritz-setup|/solo/fritz"
  "how-to-play|/learn/how-to-play"
  "learn|/learn"
  "settings|/settings"
)

print_owner_steps() {
  cat <<'EOF'
Owner-assisted shots (need taps or a signed-in session; simctl cannot tap). Use ONE booted simulator at a time, the production build,
test accounts only: A = review_demo_a, B = review_demo_b (handles per docs/ops/moderation-live-check-script.md section 0a; sign in by hand,
never paste a password anywhere). Server must answer /healthz in under 2 s first.
  1. Status bar: run the printed `simctl status_bar ... override` line once per device. Landscape iPhones HIDE the status bar, so 9:41 will
     not show; that is expected, not a failure.
  2. guided-match (06): Home, tap "Play a guided game", stop on the first coached move with the explanation card visible.
  3. fritz-in-play (02): Single Player, Play vs Fritz, pick a tier, make 4 to 6 moves, stop with 12 or more tiles on the board.
  4. daily-fritz (03) and puzzle-rush (04): signed in as A, Home, open the card, scroll to Best of 3 / the stage list.
  5. quick-match (05): A creates a private room, B joins by code on a second device or the website; capture with opponent name and rating.
  6. social (07): signed in as A, Social tab, leaderboard.
  For each: `xcrun simctl io <UDID> screenshot <size>-<NN>-<name>.png` (never a window screenshot), then flatten and verify as in the runbook
  (`sips -g pixelWidth -g pixelHeight -g hasAlpha <file>`); save into ~/Documents/Racehorse-Store-Shots/<date>/<size>/, never into the repo.
EOF
}

if [ "$OWNER" = 1 ]; then print_owner_steps; exit 0; fi

[ -n "$CLONE" ] || { usage; die "<clone-dir> is required"; }
[ -n "$ENV_IOS" ] || ENV_IOS="$MAIN_CHECKOUT/client/.env.ios"
OUTROOT="$HOME/Documents/Racehorse-Store-Shots/$DATE"

run() { if [ "$DRY" = 1 ]; then echo "+ $*"; else "$@"; fi; }
free_kib() { df -k /System/Volumes/Data 2>/dev/null | awk 'NR==2{print $4}'; }
check_disk() {
  local f; f="$(free_kib)"
  if [ -z "$f" ] || [ "$f" -lt "$MIN_FREE_KIB" ]; then die "free disk ${f:-unknown} KiB is below 5.5 GiB; refusing"; fi
}

# ---- clone-dir safety: absolute, nonexistent or empty, outside every git checkout, not the main checkout --------------------------------
case "$CLONE" in /*) ;; *) die "clone-dir must be an absolute path";; esac
case "$CLONE" in *..*) die "clone-dir must not contain '..'";; esac
case "$CLONE" in "$MAIN_CHECKOUT"|"$MAIN_CHECKOUT"/*) die "clone-dir must not be inside the main checkout";; esac
if [ -e "$CLONE" ] && [ -n "$(ls -A "$CLONE" 2>/dev/null)" ]; then die "clone-dir exists and is not empty"; fi
P="$CLONE"; while [ ! -d "$P" ]; do P="$(dirname "$P")"; done
P="$(cd -P "$P" && pwd -P)"
while :; do
  [ -e "$P/.git" ] && die "clone-dir is inside a git checkout ($P)"
  [ "$P" = "/" ] && break; P="$(dirname "$P")"
done

# ---- plan -------------------------------------------------------------------------------------------------------------------------------
echo "plan: clone $REMOTE (depth 1) -> $CLONE; build once; shoot ${#ROUTES[@]} routes on each selected device; images -> $OUTROOT/<size>/"
[ "$DRY" = 1 ] && echo "(dry run: nothing below is executed)"

if [ "$DRY" = 0 ]; then
  [ "$(uname)" = Darwin ] || die "macOS only"
  command -v xcrun >/dev/null || die "xcrun not found"
  [ -f "$ENV_IOS" ] || die "env file not found: $ENV_IOS (pass --env-ios)"
  check_disk
else
  echo "+ check free disk >= 5.5 GiB (now: $(( $(free_kib) / 1048576 )) GiB free)"
fi

UDIDS=()
udid_for() { xcrun simctl list devices available | grep -F "    $1 (" | head -1 | sed -E 's/.*\(([0-9A-F-]{36})\).*/\1/'; }

cleanup() {
  local rc=$?
  set +e
  if [ "$DRY" = 0 ]; then
    for u in ${UDIDS[@]+"${UDIDS[@]}"}; do
      xcrun simctl status_bar "$u" clear >/dev/null 2>&1
      xcrun simctl shutdown "$u" >/dev/null 2>&1
    done
    if [ -n "${CLONE_CREATED:-}" ]; then
      if [ "$KEEP" = 0 ]; then rm -rf "$CLONE"; else rm -f "$CLONE/client/.env.ios"; fi
    fi
  fi
  exit "$rc"
}
trap cleanup EXIT

if [ "$DRY" = 1 ]; then
  echo "+ git clone --depth 1 $REMOTE $CLONE"
  if [ -n "$EXPECT" ]; then echo "+ require git -C $CLONE merge-base --is-ancestor $EXPECT HEAD   (clone is depth 1: the script deepens it first)"; fi
  echo "+ cp <env-ios file, contents never printed> $CLONE/client/.env.ios"
  echo "+ npm ci --prefix $CLONE          (the only install; clone only)"
  echo "+ npm run build:ios --prefix $CLONE/client"
  echo "+ xcodebuild -project $CLONE/client/ios/App/App.xcodeproj -scheme App -configuration Debug -sdk iphonesimulator -destination id=<UDID> -derivedDataPath $CLONE/DerivedData CODE_SIGNING_ALLOWED=NO build -quiet"
else
  git clone --depth 1 "$REMOTE" "$CLONE" >/dev/null 2>&1
  CLONE_CREATED=1
  echo "clone HEAD: $(git -C "$CLONE" rev-parse --short HEAD)"
  if [ -n "$EXPECT" ]; then
    git -C "$CLONE" fetch --quiet --deepen=200 origin main
    git -C "$CLONE" merge-base --is-ancestor "$EXPECT" HEAD || die "clone does not contain $EXPECT; wait for the fix to merge"
  fi
  cp "$ENV_IOS" "$CLONE/client/.env.ios"
  chmod 600 "$CLONE/client/.env.ios"
  check_disk
  npm ci --prefix "$CLONE" --no-audit --no-fund >/dev/null
  check_disk
  npm run build:ios --prefix "$CLONE/client" >/dev/null
fi

selected() { [ -z "$ONLY" ] || [ "$ONLY" = "$1" ]; }
set_status_bar() {
  run xcrun simctl status_bar "$1" override --time 9:41 --batteryState charged --batteryLevel 100 \
    --dataNetwork wifi --wifiMode active --wifiBars 3 --cellularMode notSupported --operatorName ""
}

# Wait for the first paint: after MINWAIT, capture every 2 s until two consecutive frames are byte-identical AND larger than a blank
# navy frame, or until WAIT seconds have passed. Heuristic (frame size/stability), not a proof the page is fully rendered: the
# acceptance checklist still applies to every image.
wait_ready() {
  local udid="$1" tmp="$2" waited="$MINWAIT" prev="" cur="" size=0
  sleep "$MINWAIT"
  while [ "$waited" -lt "$WAIT" ]; do
    xcrun simctl io "$udid" screenshot "$tmp" >/dev/null 2>&1 || true
    cur="$(cksum < "$tmp" 2>/dev/null || true)"
    size="$(stat -f %z "$tmp" 2>/dev/null || echo 0)"
    if [ -n "$prev" ] && [ "$cur" = "$prev" ] && [ "$size" -gt 120000 ]; then return 0; fi
    prev="$cur"; sleep 2; waited=$((waited + 2))
  done
  echo "  note: readiness not confirmed within ${WAIT}s; capturing anyway" >&2
}

flatten_and_verify() { # file expected-WxH
  local f="$1" want="$2" w h a tmp
  tmp="${f%.png}.flat.jpg"
  sips -s format jpeg -s formatOptions 100 "$f" --out "$tmp" >/dev/null
  sips -s format png "$tmp" --out "$f" >/dev/null
  rm -f "$tmp"
  w="$(sips -g pixelWidth "$f" | awk '/pixelWidth/{print $2}')"
  h="$(sips -g pixelHeight "$f" | awk '/pixelHeight/{print $2}')"
  a="$(sips -g hasAlpha "$f" | awk '/hasAlpha/{print $2}')"
  if [ "${w}x${h}" != "$want" ]; then echo "  FAIL size ${w}x${h}, expected $want (rotate to landscape?): $f" >&2; return 1; fi
  if [ "$a" != "no" ]; then echo "  FAIL alpha still present: $f" >&2; return 1; fi
  echo "  ok ${w}x${h} alpha=$a $(basename "$f")"
}

FAILS=0
FIRST=1
for row in "${DEVICES[@]}"; do
  IFS='|' read -r SIZE NAME PIX KIND <<<"$row"
  selected "$SIZE" || continue
  OUT="$OUTROOT/$SIZE"
  echo "== $SIZE: $NAME ($KIND, expect $PIX) -> $OUT"
  if [ "$DRY" = 1 ]; then
    UDID="<UDID of $NAME>"; echo "+ check free disk >= 5.5 GiB"
  else
    check_disk
    UDID="$(udid_for "$NAME")"
    [ -n "$UDID" ] || die "no available simulator named '$NAME'"
    UDIDS+=("$UDID")
  fi
  run mkdir -p "$OUT"
  if [ "$FIRST" = 1 ]; then
    run xcodebuild -project "$CLONE/client/ios/App/App.xcodeproj" -scheme App -configuration Debug -sdk iphonesimulator \
      -destination "id=$UDID" -derivedDataPath "$CLONE/DerivedData" CODE_SIGNING_ALLOWED=NO build -quiet
    FIRST=0
  fi
  APP="$CLONE/DerivedData/Build/Products/Debug-iphonesimulator/App.app"
  run xcrun simctl boot "$UDID"
  run xcrun simctl bootstatus "$UDID" -b
  set_status_bar "$UDID"
  run xcrun simctl install "$UDID" "$APP"
  # Warm-up: the very first launch after an install stays on the Loading screen far longer than 25 s (observed 2026-12-26: the first
  # route captured the Loading frame on every device). Launch once, give it time, terminate; the shots then start from a warm app.
  if [ "$DRY" = 1 ]; then
    echo "+ warm-up: simctl launch $BUNDLE, wait 30s, terminate"
  else
    xcrun simctl launch "$UDID" "$BUNDLE" >/dev/null; sleep 30
    xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
  fi
  for r in "${ROUTES[@]}"; do
    IFS='|' read -r RN RP <<<"$r"
    [ -z "$ROUTE_ONLY" ] || [ "$ROUTE_ONLY" = "$RN" ] || continue
    F="$OUT/$SIZE-$RN.png"
    echo "-- $RN ($RP)"
    if [ "$DRY" = 1 ]; then
      echo "+ simctl terminate; set server.appStartPath=$RP in installed capacitor.config.json (python3 -I); mkdir -p <bundle>/public$RP;"
      echo "+ codesign --force --sign - --preserve-metadata=entitlements <installed App.app>; simctl launch $BUNDLE"
      echo "+ wait: ${MINWAIT}s then poll every 2s up to ${WAIT}s for a stable, non-blank frame; simctl io screenshot $F"
      echo "+ sips flatten alpha (jpeg q100 round trip) and verify exactly $PIX, hasAlpha no"
      continue
    fi
    xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
    CONT="$(xcrun simctl get_app_container "$UDID" "$BUNDLE" app)"
    python3 -I - "$CONT/capacitor.config.json" "$RP" <<'PY'
import json, sys
p, route = sys.argv[1], sys.argv[2]
c = json.load(open(p))
c.setdefault("server", {})["appStartPath"] = route
json.dump(c, open(p, "w"), indent=2)
PY
    [ "$RP" = "/" ] || mkdir -p "$CONT/public$RP"
    codesign --force --sign - --preserve-metadata=entitlements "$CONT" >/dev/null 2>&1
    xcrun simctl launch "$UDID" "$BUNDLE" >/dev/null
    wait_ready "$UDID" "$F"
    xcrun simctl io "$UDID" screenshot "$F" >/dev/null 2>&1
    flatten_and_verify "$F" "$PIX" || FAILS=$((FAILS + 1))
  done
  run xcrun simctl status_bar "$UDID" clear
  run xcrun simctl shutdown "$UDID"
done

if [ "$DRY" = 1 ]; then
  echo "+ at exit: shutdown the three simulators, clear status bars, rm -rf $CLONE (clone, DerivedData and the copied env file)"
  echo; print_owner_steps; exit 0
fi
echo
echo "done: $OUTROOT ($FAILS failed checks). Judge every image with the acceptance checklist in docs/ops/simulator-reshoot-runbook.md."
echo "Landscape hides the status bar; the tap-driven shots are owner-assisted: bash scripts/simulatorReshoot.sh --owner-steps"
[ "$FAILS" = 0 ]
