import * as Sentry from '@sentry/node';
import { childLogger } from '../logger';
import { shouldSendAlert } from '../scheduledTournament/tournamentAlerts';

const log = childLogger('moderation');

/**
 * Tell the owner a new player report exists, so reports are read as they arrive instead of by polling the table. No new
 * infrastructure: one Sentry message through the server's existing Sentry setup, rate limited by the same helper the
 * tournament alerts use (the first report per category is sent, then at most one per category every 10 minutes; the daily
 * read-only query in docs/ops/owner-checklist-db-and-moderation.md catches anything the limit held back).
 *
 * What it carries: the report id and the category. Not the reporter, the reported player, usernames, the source or any request
 * data: it is captured in a cleared scope so nothing from the HTTP request (address, headers, user) is attached.
 * It never throws: a failed alert must not fail the report.
 */
export function alertNewReport(reportId: string, category: string): void {
  try {
    if (!shouldSendAlert(`user-report:${category}`)) return;
    Sentry.withIsolationScope((scope) => {
      scope.clear();
      Sentry.captureMessage('[moderation] new player report', {
        level: 'warning',
        // One issue per report: Sentry groups by fingerprint, and "a new issue is created" is what an email alert rule fires on,
        // so grouping by category would alert only for the first report of each category, ever.
        fingerprint: ['user-report', reportId],
        tags: { moderation_alert: 'new_report', category },
        extra: { reportId },
      });
    });
  } catch (err) {
    log.warn({ err }, 'report alert failed');
  }
}
