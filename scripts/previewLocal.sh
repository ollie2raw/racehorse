#!/usr/bin/env bash
# Read-only helper: download a PR's preview artifact and serve it on localhost. Usage: scripts/previewLocal.sh <pr-number> [port]
# The build is DISCONNECTED (its API base is a closed local port), so no production call is possible. Needs the GitHub CLI signed in
# and python3. Writes only to a fresh temp folder.
set -euo pipefail

PR="${1:-}"
PORT="${2:-4173}"
REPO="ollie2raw/racehorse"
case "$PR" in ''|*[!0-9]*) echo "usage: $0 <pr-number> [port]" >&2; exit 2 ;; esac

BRANCH="$(gh pr view "$PR" --repo "$REPO" --json headRefName --jq .headRefName)"
RUN_ID="$(gh run list --repo "$REPO" --workflow pr-preview.yml --branch "$BRANCH" --status success --limit 1 --json databaseId --jq '.[0].databaseId // empty')"
if [ -z "$RUN_ID" ]; then echo "no successful PR Preview run for PR $PR (artifacts also expire after 7 days)" >&2; exit 1; fi

DIR="$(mktemp -d "${TMPDIR:-/tmp}/rh-preview-${PR}.XXXXXX")"
gh run download "$RUN_ID" --repo "$REPO" --name "pr-${PR}-preview" --dir "$DIR/dist"
echo "Preview of PR $PR (run $RUN_ID), disconnected from any server."
echo "Open: http://127.0.0.1:${PORT}/   (Ctrl-C to stop; files in $DIR)"
exec python3 -I - "$DIR/dist" "$PORT" <<'PY'
import http.server, os, sys
root, port = sys.argv[1], int(sys.argv[2])
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=root, **k)
    def do_GET(self):
        path = self.translate_path(self.path.split('?')[0])
        if not os.path.exists(path) and '.' not in os.path.basename(path):
            self.path = '/index.html'
        super().do_GET()
http.server.ThreadingHTTPServer(('127.0.0.1', port), H).serve_forever()
PY
