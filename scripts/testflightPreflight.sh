#!/usr/bin/env bash
# Read-only preflight for a TestFlight upload (docs/testflight-upload-runbook.md).
#
#   bash scripts/testflightPreflight.sh [--repo DIR] [--env-file FILE] [--skip-ratchet]
#
# Checks, in order (every line is PASS, WARN or FAIL; exit 1 if any FAIL):
#   1. git: on branch main, clean tree, HEAD equals origin/main (after `git fetch`, the only thing it writes is git's own remote refs).
#   2. build number: CURRENT_PROJECT_VERSION in the Xcode project is higher than the last upload tag `ios-<version>-<build>`
#      (for the same MARKETING_VERSION; a lower version than the last tag fails). No tag yet means first upload: WARN.
#   3. env: client/.env.ios has every required VITE_* NAME set and non-empty. Prints NAMES ONLY, never a value.
#   4. env: no localhost / loopback / LAN URL in any iOS env value (reports the NAME that offends, never the value).
#   5. env: VITE_ENABLE_TOURNAMENTS is exactly `false`.
#   6. bundle: `node client/scripts/checkIosBundleDelta.mjs` against client/dist (build first: `npm --prefix client run build:ios`). The web ratchet
#      baseline is the CI web build, so an iOS-mode build always fails it (BotMatchScreen and a PostHog `module` chunk are iOS-only growth).
#      This step compares against the web baseline PLUS the documented iOS allowance: the delta is printed as INFO, anything past it is a FAIL.
#      The web gate itself is CI (or the CI-equivalent web build + `node client/scripts/checkBundleRatchet.mjs`).
#
# It makes no network call except `git fetch`, never reads or prints a secret value, never touches Apple, Xcode or App Store Connect,
# and writes nothing in the working tree. Run it with Node 24 on PATH (eval "$(fnm env)"; fnm use 24).
# A green run is necessary, not sufficient: signing, Validate App and the Privacy Report are owner steps in Xcode.
set -u

REPO=""; ENV_FILE=""; SKIP_RATCHET=0
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) REPO="${2:-}"; shift 2;;
    --env-file) ENV_FILE="${2:-}"; shift 2;;
    --skip-ratchet) SKIP_RATCHET=1; shift;;
    -h|--help) sed -n '2,21p' "$0"; exit 0;;
    *) echo "unknown option: $1" >&2; exit 2;;
  esac
done
if [ -z "$REPO" ]; then REPO="$(cd "$(dirname "$0")/.." && pwd)"; fi
[ -d "$REPO/.git" ] || [ -f "$REPO/.git" ] || { echo "not a git checkout: $REPO" >&2; exit 2; }
[ -n "$ENV_FILE" ] || ENV_FILE="$REPO/client/.env.ios"
PBX="$REPO/client/ios/App/App.xcodeproj/project.pbxproj"

FAILS=0
pass() { echo "PASS  $1"; }
warn() { echo "WARN  $1"; }
fail() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }

# --- 1. git -----------------------------------------------------------------------------------------------------------
BRANCH="$(git -C "$REPO" rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')"
if [ "$BRANCH" = "main" ]; then pass "git: on branch main"; else fail "git: on branch '$BRANCH', not main"; fi
if [ -z "$(git -C "$REPO" status --porcelain 2>/dev/null)" ]; then pass "git: working tree clean"; else fail "git: working tree is not clean (commit the build bump, remove stray files)"; fi
if git -C "$REPO" fetch --quiet origin main 2>/dev/null; then
  if [ "$(git -C "$REPO" rev-parse HEAD)" = "$(git -C "$REPO" rev-parse origin/main)" ]; then pass "git: HEAD equals origin/main"; else fail "git: HEAD differs from origin/main (pull, or push the bump through a PR first)"; fi
else
  warn "git: could not fetch origin (offline?); HEAD not compared with origin/main"
fi

# --- 2. build number vs last upload tag -------------------------------------------------------------------------------
settings() { grep -E "^[[:space:]]*$1 = " "$PBX" 2>/dev/null | sed -E "s/^[^=]*= *\"?([^\";]*)\"?;.*/\1/" | sort -u; }
# Sortable key for a dotted version: 1.0 -> 000010000000000.
vkey() { local IFS=.; set -- $1; printf '%05d%05d%05d' "${1:-0}" "${2:-0}" "${3:-0}"; }
if [ ! -f "$PBX" ]; then
  fail "build: Xcode project not found"
else
  VERS="$(settings MARKETING_VERSION)"; BUILDS="$(settings CURRENT_PROJECT_VERSION)"
  if [ "$(printf '%s\n' "$VERS" | grep -c .)" -ne 1 ] || [ "$(printf '%s\n' "$BUILDS" | grep -c .)" -ne 1 ]; then
    fail "build: MARKETING_VERSION / CURRENT_PROJECT_VERSION must each be one value in every configuration"
  elif ! printf '%s' "$BUILDS" | grep -Eq '^[1-9][0-9]*$'; then
    fail "build: CURRENT_PROJECT_VERSION is not a positive whole number"
  else
    # Tags look like ios-1.0-1 (version, then build). The owner creates one after each successful upload (runbook step 9).
    LAST_TAG=""; LAST_V=""; LAST_B=0; BEST=""
    for t in $(git -C "$REPO" tag -l 'ios-*'); do
      tv="${t#ios-}"; tb="${tv##*-}"; tv="${tv%-*}"
      printf '%s' "$tb" | grep -Eq '^[0-9]+$' || continue
      printf '%s' "$tv" | grep -Eq '^[0-9]+(\.[0-9]+){1,2}$' || continue
      key="$(vkey "$tv")$(printf '%08d' "$tb")"
      if [ -z "$BEST" ] || [ "$key" \> "$BEST" ]; then BEST="$key"; LAST_TAG="$t"; LAST_V="$tv"; LAST_B="$tb"; fi
    done
    if [ -z "$LAST_TAG" ]; then
      warn "build: no ios-<version>-<build> tag yet, so this is the first upload: version $VERS build $BUILDS (App Store Connect is the only source of truth for earlier uploads)"
    elif [ "$VERS" = "$LAST_V" ]; then
      if [ "$BUILDS" -gt "$LAST_B" ]; then pass "build: $VERS ($BUILDS) is higher than last upload tag $LAST_TAG"; else fail "build: $VERS ($BUILDS) is not higher than last upload tag $LAST_TAG (bump CURRENT_PROJECT_VERSION)"; fi
    elif [ "$(vkey "$VERS")" \> "$(vkey "$LAST_V")" ]; then
      pass "build: version $VERS is higher than last upload tag $LAST_TAG"
    else
      fail "build: version $VERS is lower than last upload tag $LAST_TAG"
    fi
  fi
fi

# --- 3 to 5. env (names only) -----------------------------------------------------------------------------------------
REQUIRED="VITE_LEGAL_LEGAL_ENTITY_NAME VITE_LEGAL_SUPPORT_EMAIL VITE_LEGAL_MINIMUM_AGE VITE_LEGAL_POLICY_EFFECTIVE_DATE VITE_LEGAL_POSTHOG_LOCATION VITE_SERVER_URL VITE_SUPABASE_URL VITE_SUPABASE_ANON_KEY VITE_POSTHOG_KEY VITE_SENTRY_DSN VITE_ENABLE_TOURNAMENTS"
if [ ! -f "$ENV_FILE" ]; then
  fail "env: client/.env.ios not found (copy client/.env.ios.example and fill the production values)"
else
  # Value of NAME in the file: last assignment wins, quotes and trailing CR removed. Used only inside this script, never printed.
  envval() { tr -d '\r' < "$ENV_FILE" | grep -E "^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*=" | tail -1 | sed -E "s/^[^=]*=[[:space:]]*//; s/[[:space:]]+$//; s/^\"(.*)\"\$/\1/; s/^'(.*)'\$/\1/"; }
  MISSING=""
  for n in $REQUIRED; do
    v="$(envval "$n")"
    if [ -z "$v" ]; then MISSING="$MISSING $n"; fi
  done
  if [ -z "$MISSING" ]; then pass "env: all 11 required names are set: $(echo $REQUIRED | tr ' ' ',')"; else fail "env: missing or empty names:$MISSING"; fi
  # Placeholder left over from the example file.
  PLACEHOLDERS=""
  for n in $REQUIRED; do
    case "$(envval "$n")" in *'<'*'>'*|*'to be confirmed'*) PLACEHOLDERS="$PLACEHOLDERS $n";; esac
  done
  if [ -z "$PLACEHOLDERS" ]; then pass "env: no placeholder left in a required name"; else fail "env: placeholder still present in:$PLACEHOLDERS"; fi
  # Loopback or private-network address in any VITE_* value: report only the name.
  LOCAL=""
  for n in $(grep -E "^[[:space:]]*(export[[:space:]]+)?VITE_[A-Z0-9_]+[[:space:]]*=" "$ENV_FILE" | sed -E 's/^[[:space:]]*(export[[:space:]]+)?//; s/[[:space:]]*=.*//' | sort -u); do
    if envval "$n" | grep -Eiq '(localhost|127\.[0-9]+\.[0-9]+\.[0-9]+|0\.0\.0\.0|\[::1\]|10\.[0-9]+\.[0-9]+\.[0-9]+|192\.168\.[0-9]+\.[0-9]+|172\.(1[6-9]|2[0-9]|3[01])\.[0-9]+\.[0-9]+|\.local([:/]|$))'; then LOCAL="$LOCAL $n"; fi
  done
  if [ -z "$LOCAL" ]; then pass "env: no localhost, loopback or LAN address in any VITE_* name"; else fail "env: localhost or LAN address in:$LOCAL"; fi
  if [ "$(envval VITE_ENABLE_TOURNAMENTS)" = "false" ]; then pass "env: VITE_ENABLE_TOURNAMENTS is false"; else fail "env: VITE_ENABLE_TOURNAMENTS must be exactly false for the iOS build"; fi
  # The shell can also feed VITE_* into the build (Vite reads process.env): warn on names only.
  SHELLV="$(env | grep -E '^VITE_' | sed 's/=.*//' | tr '\n' ' ')"
  if [ -n "$SHELLV" ]; then warn "env: VITE_* names also set in this shell (Vite lets them override the file): $SHELLV"; fi
fi

# --- 6. bundle ratchet --------------------------------------------------------------------------------------------------
if [ "$SKIP_RATCHET" -eq 1 ]; then
  warn "bundle: ratchet skipped by --skip-ratchet (not allowed for a real upload)"
elif [ ! -d "$REPO/client/dist/assets" ]; then
  fail "bundle: client/dist/assets not found (run: npm --prefix $REPO/client run build:ios, then run this again)"
elif ! command -v node >/dev/null 2>&1; then
  fail "bundle: node not on PATH (eval \"\$(fnm env)\"; fnm use 24)"
else
  OUT="$(mktemp)"
  if node "$REPO/client/scripts/checkIosBundleDelta.mjs" "$REPO/client/dist" >"$OUT" 2>&1; then
    pass "bundle: iOS build is within the web baseline plus the documented iOS-only delta (INFO lines below)"
  else fail "bundle: iOS build is past the web baseline plus the iOS allowance (output below)"; fi
  sed 's/^/        /' "$OUT"
  echo "INFO  bundle: the web ratchet is not run on an iOS build (it would false-FAIL). For the web gate: CI Bundle job, or build the web app with the CI values and run node client/scripts/checkBundleRatchet.mjs."

  rm -f "$OUT"
fi

echo
if [ "$FAILS" -eq 0 ]; then echo "PREFLIGHT OK (no FAIL). Signing, Validate App and App Store Connect are owner steps."; exit 0; fi
echo "PREFLIGHT FAILED: $FAILS check(s). Do not archive."; exit 1
