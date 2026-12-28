# PR preview by artifact

Every pull request that changes `client/` gets a built web client and three screenshots, with no Vercel preview, no spend and no
production backend. The workflow is `.github/workflows/pr-preview.yml`. It is not part of CI Gate and never blocks a merge.

## What a run produces

- Artifact `pr-<number>-preview`: the built `client/dist`, kept 7 days.
- Artifact `pr-<number>-shots`: `home-1280x800.png`, `home-390x844.png`, `home-844x390-native-landscape.png` (landscape uses the
  `rh-native` class), kept 7 days.
- One sticky PR comment with the links, updated in place on each push.

## Disconnected by design

The build uses the same inert `VITE_*` values as CI plus `VITE_SERVER_URL=http://127.0.0.1:9` (a closed port). Online features show
their offline state. The screenshot script also aborts any request that leaves localhost. The job reads no secrets, uses the
`pull_request` event (not `pull_request_target`), and has `contents: read` plus `pull-requests: write` for the comment only. Fork
PRs build and upload but skip the comment.

## Run it locally

    scripts/previewLocal.sh <pr-number> [port]

It downloads the latest successful run's artifact with `gh run download` and serves it on `http://127.0.0.1:4173/`. By hand: download
the artifact, unzip it into an empty folder, and serve that folder with any static server that falls back to `index.html`
(for example `npx vite preview --outDir <folder>`).

To test against a local game server instead, build the PR yourself with `VITE_SERVER_URL=http://localhost:3001`.

## Limits

Screenshots cover Home only. Artifacts expire after 7 days; push again to rebuild.
