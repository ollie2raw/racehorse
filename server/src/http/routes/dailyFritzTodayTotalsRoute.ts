import type { Application } from 'express';
import { getPacificDateKey } from '../../shared/pacificDate';
import { getDailyFritzTodayTotals, isDailyFritzTodayTotalsEnabled } from '../../dailyFritzTodayTotals';
import { capture500 } from './dailyFritzRouteErrors';

/** Public, read-only, anonymous aggregate. Kill switch: DAILY_FRITZ_TODAY_TOTALS_ENABLED=false answers 404. */
export function registerDailyFritzTodayTotalsRoute(app: Application): void {
  app.get('/api/daily-fritz/today-totals', async (_req, res) => {
    if (!isDailyFritzTodayTotalsEnabled()) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    try {
      const totals = await getDailyFritzTodayTotals(getPacificDateKey());
      res.set('Cache-Control', 'public, max-age=60');
      res.json({ ok: true, ...totals });
    } catch (error) {
      capture500(error, { route: 'today-totals' });
      res.set('Cache-Control', 'no-store');
      res.status(500).json({ error: 'Today totals are unavailable.' });
    }
  });
}
