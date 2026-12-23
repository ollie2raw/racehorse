import { useEffect, useState } from 'react';
import { apiGet } from '../api/client';

export type DailyFritzTodayTotalsData = {
  run_date: string;
  sets_finished: number;
  scored_sets: number;
  beat_fritz_percent: number | null;
  skunks: number | null;
};

const n = (c: number, word: string) => `${c} ${word}${c === 1 ? '' : 's'}`;

/** The visible line, or null for "show nothing". The percent appears only when the server sent one (it sends none below 10 scored sets). */
export function describeDailyFritzTodayTotals(d: DailyFritzTodayTotalsData | null | undefined): string | null {
  if (!d || !(d.sets_finished >= 0) || (d.skunks != null && !(d.skunks >= 0))) return null;
  if (!d.sets_finished) return 'No sets finished yet today';
  const p = d.beat_fritz_percent;
  return ['Today: ' + n(d.sets_finished, 'set') + ' finished', ...(p != null ? [`${p}% beat Fritz`] : []), ...(d.skunks != null ? [n(d.skunks, 'skunk')] : [])].join(' · ');
}

/** One quiet line of public totals. One fetch on mount, no polling; any failure leaves the reserved space empty. */
export function DailyFritzTodayTotals() {
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    apiGet<DailyFritzTodayTotalsData>('/api/daily-fritz/today-totals', { auth: false }).then((r) => live && setLine(describeDailyFritzTodayTotals(r.data)), () => undefined);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one fetch on mount
  }, []);
  return <p className="df-pvf-today-totals" role="group" aria-label="Today in Daily Fritz">{line}</p>;
}
