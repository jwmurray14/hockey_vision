import { Diagnostics } from './types';

/** Shown when the background has nothing to report. */
export const NO_DIAGNOSTICS_TEXT = 'No background errors recorded';

/** Shown when the background has not answered the request for the record yet. */
export const WAITING_DIAGNOSTICS_TEXT = 'Waiting for the background to answer';

/** How many background problems are kept, the newest first. */
export const DIAGNOSTICS_HISTORY_LIMIT = 5;

/** "26 Dec, 19:42" in the browser's own language and time zone. */
export function diagnosticsTimeText(at: number): string {
  const when = new Date(at);
  if (isNaN(when.getTime())) return '';
  return when.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/**
 * The one line both Settings surfaces show: the last thing the background had a problem
 * with and the moment it happened, or that there is nothing to report.
 */
export function diagnosticsLineText(record: Diagnostics | null, waiting = false): string {
  if (waiting) return WAITING_DIAGNOSTICS_TEXT;
  if (!record || !record.message) return NO_DIAGNOSTICS_TEXT;
  return `Last background error — ${diagnosticsTimeText(record.at)}: ${record.message}`;
}

/**
 * The problems before the newest one, each with the moment it happened, for the small lines
 * listed under it. The newest record is left out: it is already the line above.
 */
export function diagnosticsHistoryLines(
  history: Diagnostics[] | null | undefined,
  newest: Diagnostics | null
): string[] {
  const list = Array.isArray(history) ? history : [];
  const older = list.filter(
    (item) => !(newest && item.at === newest.at && item.message === newest.message)
  );
  return older
    .slice(0, DIAGNOSTICS_HISTORY_LIMIT - 1)
    .map((item) => `${diagnosticsTimeText(item.at)}: ${item.message}`);
}
