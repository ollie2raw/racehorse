#!/bin/bash
# diskJanitor.sh - keep the dev Mac's disk from blocking lanes. See docs/ops/disk-janitor.md.
#
#   scripts/diskJanitor.sh            DRY RUN (default): reports, deletes nothing
#   scripts/diskJanitor.sh --apply    performs the allow-listed cleanups below
#
# Exit codes: 0 ok, 3 free space below RH_DISK_ALERT_GIB (default 20), 2 usage error.
# Prints one final status line. macOS bash 3.2 compatible; no `timeout` binary (perl alarm).
#
# Deletion allow-list (anything else is refused by is_allowed):
#   - merged + clean + pushed worktrees under $WT_ROOT (never main, _shared, guided-to-second-game,
#     legal-844, open-PR, dirty or unpushed ones: those print NEEDS BACKUP)
#   - generated dirs (dist, dist-ios, test-results, playwright-report) in clean idle worktrees
#   - old ms-playwright browser revisions, ~/.npm/_cacache over cap, DerivedData entries > 7 days,
#     old files in scratchpad/tasks/task-output/shots dirs under /private/tmp/claude-501
# Never touched: ~/Documents/racehorse-backups, ~/Documents/Racehorse-Security-Evidence,
#   ~/racehorse-dominoes-native-main, branch backup/*, /tmp/rh-heavy.lock, *.sh, images/, lock dirs.
# Every deletion is appended to the log (default ~/Library/Logs/rh-disk-janitor.log).

set -u

MODE=dry
case "${1:-}" in
  "") ;;
  --apply) MODE=apply ;;
  --dry-run) MODE=dry ;;
  *) echo "usage: $0 [--apply]" >&2; exit 2 ;;
esac

# Roots. The RH_JANITOR_* overrides exist only so tests can point at a fixture tree.
HOME_DIR=${RH_JANITOR_HOME:-$HOME}
MAIN=${RH_JANITOR_MAIN:-/Users/olivermorid/racehorse-dominoes}
WT_ROOT=${RH_JANITOR_WT_ROOT:-$MAIN/.claude/worktrees}
TMP_ROOT=${RH_JANITOR_TMP_ROOT:-/private/tmp/claude-501}
PW_DIR=$HOME_DIR/Library/Caches/ms-playwright
DD_DIR=$HOME_DIR/Library/Developer/Xcode/DerivedData
NPM_CACHE=$HOME_DIR/.npm/_cacache
LOG=${RH_JANITOR_LOG:-$HOME_DIR/Library/Logs/rh-disk-janitor.log}
GH=${RH_JANITOR_GH:-gh}
REPO=${RH_JANITOR_REPO:-ollie2raw/racehorse}
DF_PATH=${RH_JANITOR_DF_PATH:-/System/Volumes/Data}
ALERT_GIB=${RH_DISK_ALERT_GIB:-20}
PW_CAP_KB=${RH_JANITOR_PW_CAP_KB:-$((1536 * 1024))}   # 1.5 GiB
NPM_CAP_KB=$((1024 * 1024))      # 1 GiB
BIG_KB=$((512 * 1024))           # 0.5 GiB per-worktree flag
DU_SECS=${RH_JANITOR_DU_SECS:-25}
SELF_ROOT=$(cd "$(dirname "$0")/.." 2>/dev/null && pwd -P)

NEEDS_BACKUP=0
REMOVABLE=0
DELETED=0

say() { printf '%s\n' "$*"; }

gib() { awk -v k="$1" 'BEGIN{printf "%.2f", k/1048576}'; }

free_gib() {
  df -k "$DF_PATH" 2>/dev/null | awk 'NR==2{printf "%.2f", $4/1048576}'
}

# du in KiB with a hard time cap. Prints a number, or "T" on timeout/failure, "" if path missing.
du_kb() {
  [ -e "$1" ] || { printf ''; return; }
  local out
  out=$(perl -e 'alarm shift; exec @ARGV' "$DU_SECS" du -sk "$1" 2>/dev/null | awk '{print $1}')
  case "$out" in
    ''|*[!0-9]*) printf 'T' ;;
    *) printf '%s' "$out" ;;
  esac
}

show_kb() { if [ "$1" = "T" ]; then printf 'timeout'; elif [ -z "$1" ]; then printf 'absent'; else printf '%s GiB' "$(gib "$1")"; fi; }

log_line() {
  [ "$MODE" = apply ] || return 0
  mkdir -p "$(dirname "$LOG")" 2>/dev/null
  printf '%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S')" "$*" >> "$LOG"
}

# The only gate for deletions. Returns 0 if $1 may be deleted.
is_allowed() {
  case "$1" in *..*|"") return 1 ;; esac
  case "$1" in
    "$WT_ROOT"/?*|"$PW_DIR"/?*|"$DD_DIR"/?*|"$TMP_ROOT"/?*) ;;
    *) return 1 ;;
  esac
  case "$1" in
    "$WT_ROOT/node_modules") return 1 ;;
    */racehorse-backups*|*Racehorse-Security-Evidence*|*racehorse-dominoes-native-main*) return 1 ;;
    *rh-heavy.lock*|*/backup/*|*.sh|*/images|*/images/*|*lock*|*/_shared|*/_shared/*) return 1 ;;
    */guided-to-second-game|*/guided-to-second-game/*|*/legal-844|*/legal-844/*) return 1 ;;
  esac
  return 0
}

# rm_logged <path> <reason>: allow-listed delete (dry run only prints).
rm_logged() {
  local p=$1 why=$2 sz=""
  if ! is_allowed "$p"; then
    say "  REFUSED (not on allow-list): $p"
    return 1
  fi
  if [ "$MODE" != apply ]; then
    say "  WOULD DELETE $p ($why)"
    return 0
  fi
  if [ -d "$p" ] && [ ! -L "$p" ]; then sz=" size_kb=$(du_kb "$p")"; fi
  if [ -L "$p" ]; then rm -f "$p"; else rm -rf "$p"; fi
  if [ ! -e "$p" ] && [ ! -L "$p" ]; then
    DELETED=$((DELETED + 1))
    log_line "DELETE $p reason=\"$why\"$sz"
    say "  DELETED $p ($why)"
  else
    log_line "FAILED $p reason=\"$why\""
    say "  FAILED to delete $p"
  fi
}

# Is any process running whose command line mentions this worktree path?
wt_busy() { pgrep -f "$1/" >/dev/null 2>&1; }

# Porcelain status ignoring untracked node_modules symlinks (the lane recipe symlinks them).
wt_dirty_lines() {
  local wt=$1 line path
  git -C "$wt" status --porcelain --untracked-files=all 2>/dev/null | while IFS= read -r line; do
    path=${line#???}
    case "$line" in
      '?? '*)
        case "$path" in
          node_modules|*/node_modules|node_modules/|*/node_modules/)
            if [ -L "$wt/${path%/}" ]; then continue; fi ;;
        esac ;;
    esac
    printf '%s\n' "$line"
  done
}

gh_list() { # <state> <branch> <jq-field> ; prints values, returns gh's status
  "$GH" pr list -R "$REPO" --head "$2" --state "$1" --json "$3" --jq ".[].$3" 2>/dev/null
}

# ---------------------------------------------------------------- 1. report
FREE_START=$(free_gib)
say "== Disk report $(date '+%Y-%m-%d %H:%M') mode=$MODE =="
say "Free on $DF_PATH: ${FREE_START} GiB (alert below ${ALERT_GIB})"
say "Top consumers (each du capped at ${DU_SECS}s):"
WT_TOTAL=$(du_kb "$WT_ROOT")
say "  worktrees dir           $(show_kb "$WT_TOTAL")"
say "  ms-playwright           $(show_kb "$(du_kb "$PW_DIR")")"
say "  DerivedData             $(show_kb "$(du_kb "$DD_DIR")")"
say "  ~/.npm                  $(show_kb "$(du_kb "$HOME_DIR/.npm")")"
say "  $TMP_ROOT  $(show_kb "$(du_kb "$TMP_ROOT")")"
say "  iOS DeviceSupport       $(show_kb "$(du_kb "$HOME_DIR/Library/Developer/Xcode/iOS DeviceSupport")")"
say "  CoreSimulator           $(show_kb "$(du_kb "$HOME_DIR/Library/Developer/CoreSimulator")")"

# ---------------------------------------------------------------- 2. worktrees
say ""
say "== Worktrees under $WT_ROOT =="
REMOVE_LIST=""      # newline separated paths
CLEAN_LIST=""       # clean worktrees eligible for generated-dir cleanup
for wt in "$WT_ROOT"/*; do
  [ -d "$wt" ] || continue
  [ -L "$wt" ] && continue
  name=$(basename "$wt")
  case "$name" in
    node_modules|_shared|guided-to-second-game|legal-844)
      say "PROTECTED   $name"; continue ;;
  esac
  if [ -d "$wt/.git" ] || [ ! -f "$wt/.git" ]; then
    say "PROTECTED   $name (not a linked worktree)"; continue
  fi
  real=$(cd "$wt" 2>/dev/null && pwd -P)
  if [ "$real" = "$MAIN" ]; then say "PROTECTED   $name (main checkout)"; continue; fi
  if [ "$real" = "$SELF_ROOT" ]; then say "KEEP        $name (this script's own worktree)"; continue; fi
  br=$(git -C "$wt" rev-parse --abbrev-ref HEAD 2>/dev/null)
  size=$(du_kb "$wt")
  flag=""
  case "$size" in ''|T) ;; *) [ "$size" -gt "$BIG_KB" ] && flag=" [OVER 0.5 GiB]" ;; esac
  sz="$(show_kb "$size")$flag"
  case "$br" in
    ""|HEAD|main|master|backup/*) say "KEEP        $name ($br) $sz"; continue ;;
  esac
  if wt_busy "$wt"; then say "KEEP        $name ($br) process running; $sz"; continue; fi
  open=$(gh_list open "$br" number); orc=$?
  if [ $orc -ne 0 ]; then say "KEEP        $name ($br) gh unavailable, cannot verify PR state; $sz"; continue; fi
  if [ -n "$open" ]; then say "KEEP        $name ($br) OPEN PR #$(printf '%s' "$open" | head -1); $sz"; continue; fi
  dirty=$(wt_dirty_lines "$wt" | head -1)
  head_oid=$(git -C "$wt" rev-parse HEAD 2>/dev/null)
  merged_oids=$(gh_list merged "$br" headRefOid); mrc=$?
  pushed=no
  if git -C "$wt" rev-parse --verify -q '@{u}' >/dev/null 2>&1; then
    [ "$(git -C "$wt" rev-list --count '@{u}..HEAD' 2>/dev/null)" = "0" ] && pushed=yes
  fi
  if [ "$pushed" = no ] && git -C "$wt" rev-parse --verify -q "refs/remotes/origin/$br" >/dev/null 2>&1; then
    git -C "$wt" merge-base --is-ancestor HEAD "refs/remotes/origin/$br" 2>/dev/null && pushed=yes
  fi
  if [ "$pushed" = no ] && [ $mrc -eq 0 ] && printf '%s\n' "$merged_oids" | grep -qx "$head_oid"; then pushed=yes; fi
  if [ "$pushed" = no ] && git -C "$wt" merge-base --is-ancestor HEAD refs/remotes/origin/main 2>/dev/null; then pushed=yes; fi
  if [ -n "$dirty" ]; then
    say "NEEDS BACKUP $name ($br) DIRTY working tree; $sz"; NEEDS_BACKUP=$((NEEDS_BACKUP + 1)); continue
  fi
  if [ "$pushed" = no ]; then
    say "NEEDS BACKUP $name ($br) UNPUSHED commits; $sz"; NEEDS_BACKUP=$((NEEDS_BACKUP + 1)); continue
  fi
  CLEAN_LIST="$CLEAN_LIST
$wt"
  if [ $mrc -eq 0 ] && [ -n "$merged_oids" ]; then
    say "REMOVABLE   $name ($br) merged, clean, pushed; $sz"
    REMOVE_LIST="$REMOVE_LIST
$wt"; REMOVABLE=$((REMOVABLE + 1))
  else
    say "KEEP        $name ($br) clean and pushed but no merged PR; $sz"
  fi
done

if [ -n "$REMOVE_LIST" ]; then
  printf '%s\n' "$REMOVE_LIST" | while IFS= read -r wt; do
    [ -n "$wt" ] || continue
    if ! is_allowed "$wt"; then say "  REFUSED $wt"; continue; fi
    if [ "$MODE" != apply ]; then say "  WOULD REMOVE worktree $wt"; continue; fi
    # unlink node_modules symlinks first (never follows them), then plain `git worktree remove`
    find "$wt" -maxdepth 3 -name node_modules -type l 2>/dev/null | while IFS= read -r l; do
      rm_logged "$l" "node_modules symlink of removed worktree" >/dev/null
    done
    if git -C "$MAIN" worktree remove "$wt" >/dev/null 2>&1; then
      log_line "WORKTREE-REMOVED $wt"; say "  REMOVED worktree $wt"
    else
      log_line "WORKTREE-REMOVE-FAILED $wt"; say "  FAILED to remove $wt (left in place)"
    fi
  done
fi

# ---------------------------------------------------------------- 3. caches
say ""
say "== Cache caps =="
pw_newest() { # newest numeric revision of browser prefix $1
  local o r
  for o in "$PW_DIR/$1"-*; do
    r=${o##*-}
    case "$r" in
      ""|*[!0-9]*) ;;
      *) echo "$r" ;;
    esac
  done | sort -n | tail -1
}
# ms-playwright: newest revision per browser is always kept; older ones go only if over the cap.
if [ -d "$PW_DIR" ]; then
  pw_kb=$(du_kb "$PW_DIR")
  say "ms-playwright: $(show_kb "$pw_kb") (cap $(gib $PW_CAP_KB) GiB)"
  case "$pw_kb" in ''|T) ;; *)
    if [ "$pw_kb" -gt "$PW_CAP_KB" ]; then
      for d in "$PW_DIR"/*; do
        [ -d "$d" ] || continue
        n=$(basename "$d"); rev=${n##*-}; pre=${n%-*}
        case "$rev" in ''|*[!0-9]*) continue ;; esac
        [ "$pre" = "$n" ] && continue
        newest=$(pw_newest "$pre")
        [ "$rev" = "$newest" ] && continue
        rm_logged "$d" "older browser revision, ms-playwright over cap"
      done
    fi ;;
  esac
fi
# npm cache
if [ -d "$NPM_CACHE" ]; then
  npm_kb=$(du_kb "$NPM_CACHE")
  say "~/.npm/_cacache: $(show_kb "$npm_kb") (cap $(gib $NPM_CAP_KB) GiB)"
  case "$npm_kb" in ''|T) ;; *)
    if [ "$npm_kb" -gt "$NPM_CAP_KB" ]; then
      if [ "$MODE" = apply ]; then
        perl -e 'alarm shift; exec @ARGV' 120 npm cache clean --force >/dev/null 2>&1
        log_line "NPM-CACHE-CLEAN size_kb=$npm_kb"; say "  RAN npm cache clean --force"
      else
        say "  WOULD RUN npm cache clean --force"
      fi
    fi ;;
  esac
fi
# DerivedData: entries untouched for 7 days
if [ -d "$DD_DIR" ]; then
  say "DerivedData entries older than 7 days:"
  find "$DD_DIR" -mindepth 1 -maxdepth 1 -mtime +7 2>/dev/null | while IFS= read -r e; do
    rm_logged "$e" "DerivedData older than 7 days"
  done
fi
# /private/tmp/claude-501: only inside scratchpad/tasks/task-output/shots dirs, files older than 3 days
if [ -d "$TMP_ROOT" ]; then
  say "$TMP_ROOT files older than 3 days (scratchpad, tasks, task-output, shots only):"
  TMP_N=0
  while IFS= read -r d; do
    while IFS= read -r f; do
      TMP_N=$((TMP_N + 1))
      if [ "$MODE" = apply ]; then rm_logged "$f" "tmp file older than 3 days" >/dev/null
      elif [ "$TMP_N" -le 5 ]; then rm_logged "$f" "tmp file older than 3 days"; fi
    done < <(find "$d" -type f -mtime +3 ! -name '*.sh' ! -path '*/images/*' ! -path '*lock*' 2>/dev/null)
  done < <(find "$TMP_ROOT" -type d \( -name scratchpad -o -name tasks -o -name task-output -o -name shots \) -prune -print 2>/dev/null)
  say "  $TMP_N old tmp file(s) matched (dry run lists the first 5; apply logs each to $LOG)"
fi

# ---------------------------------------------------------------- 4. per-lane budget
say ""
say "== Generated dirs in clean idle worktrees =="
if [ -n "$CLEAN_LIST" ]; then
  printf '%s\n' "$CLEAN_LIST" | while IFS= read -r wt; do
    [ -n "$wt" ] || continue
    [ -d "$wt" ] || continue   # may have just been removed above
    wt_busy "$wt" && continue
    for sub in "" client/ server/; do
      for g in dist dist-ios test-results playwright-report; do
        p="$wt/$sub$g"
        [ -d "$p" ] && [ ! -L "$p" ] || continue
        if [ -n "$(git -C "$wt" ls-files -- "$sub$g" 2>/dev/null | head -1)" ]; then
          say "  SKIP tracked content: $p"; continue
        fi
        rm_logged "$p" "generated dir in clean idle worktree"
      done
    done
  done
fi

# ---------------------------------------------------------------- 5. status
FREE_END=$(free_gib)
STATUS=OK; RC=0
if awk -v f="$FREE_END" -v a="$ALERT_GIB" 'BEGIN{exit !(f<a)}'; then STATUS=ALERT; RC=3; fi
say ""
say "rh-disk-janitor: free=${FREE_END}GiB alert=${ALERT_GIB}GiB mode=$MODE removable_worktrees=$REMOVABLE needs_backup=$NEEDS_BACKUP status=$STATUS"
exit $RC
