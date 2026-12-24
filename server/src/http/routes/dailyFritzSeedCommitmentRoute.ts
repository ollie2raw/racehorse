import type { Application } from 'express';
import { getDailySeedConfig, listSeedCommitments } from '../../dailyFritzSeedCommitment';
import { capture500 } from './dailyFritzRouteErrors';
import { setPublicShortCache } from './cacheControl';

/**
 * Public, read-only list of Daily Fritz seed commitments and, for days that have ended, the revealed seed (design:
 * docs/design/daily-seed-commitment.md). 404 while the secret-seed switch is off. If the switch is on but misconfigured the answer is 503, never
 * a legacy seed.
 */
export function registerDailyFritzSeedCommitmentRoute(app: Application, now: () => Date = () => new Date()): void {
  app.get('/api/daily-fritz/seed-commitments', (_req, res) => {
    try {
      const config = getDailySeedConfig();
      if (config.mode === 'legacy') {
        res.status(404).json({ error: 'Not available.' });
        return;
      }
      setPublicShortCache(res, 300, 60);
      res.json({
        ok: true,
        scheme: 'hmac-sha256-v1',
        commitment_format: 'sha256("rh-daily-fritz-commit-v1|" + date + "|" + seed)',
        first_date: config.fromDate,
        commitments: listSeedCommitments(config, now()),
      });
    } catch (error) {
      capture500(error, { route: 'seed-commitments' });
      res.status(503).json({ error: 'Seed commitments are unavailable.' });
    }
  });
}
