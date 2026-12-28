**Tier** (CLAUDE.md merge tiers; the highest tier among the files wins): A / B / C

## Definition of done (write the evidence, or `not verified`)
- [ ] 1. Failing test first, shown failing on the old code; no flaky test (new or changed Playwright spec: x10, retries 0): ___
- [ ] 2. CI Gate green, nothing skipped or overridden: ___
- [ ] 3. Bundle: measured by `scripts/prePushBundleCheck.sh`: ___ (BASELINE commit only if it said so, at most 1.5 kB)
- [ ] 4. Rated games, money-like paths or persistence: kill switch flag + rollback (else N/A): ___
- [ ] 5. Rules change: golden digests updated deliberately and what changed in play (else N/A): ___
- [ ] 6. Independent review (server multiplayer, rating, persistence): ___
- [ ] 7. After merge, code PRs: healthz, ready, health, daily endpoints, Vercel, smoke checked: ___
- [ ] 8. Docs moved with the code (multiplayer-status, LAUNCH_V1, owner checklist): ___
- [ ] 9. Nothing generated committed (dist, test-results, screenshots outside docs/): ___

Docs claims verified (command + result): ___

Geometry spec margin measured on CI, not only local: ___ px (N/A allowed)

Visual evidence: <before/after screenshots or crops, viewports named, paths> | none, no rendered change (logic only) | screenshots waived by owner

Owner OK on before/after screenshot: yes/no (Tier B visible-design PRs wait for yes before leaving draft)

What I did NOT verify: ___
