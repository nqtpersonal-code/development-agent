// A session that ends because the account's usage limit was reached says so in its result. The runner
// then waits for the reset and goes on, instead of stopping a run nobody is watching.
const LIMIT = /(usage|rate|session|weekly|5-?hour|daily)\s+limit|hit your limit|limit (?:reached|will reset)|resets?\s+(?:at\s+)?\d/i;
export const RETRY_MS = 30 * 60 * 1000; // when the reset time cannot be read

// Whether `text` is a limit message, and when the limit is lifted (a Date) if the text says: an epoch in
// seconds after a bar ("…limit reached|1767225600"), or a clock time ("resets 3pm", "resets at 15:30"), taken as the next such time.
export function usageLimit(text, now = new Date()) {
  const t = String(text ?? '');
  if (!LIMIT.test(t)) return { limit: false };
  const epoch = /\|(\d{10})\b/.exec(t);
  if (epoch) return { limit: true, until: new Date(Number(epoch[1]) * 1000) };
  const clock = /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(t);
  if (clock) {
    let h = Number(clock[1]);
    if (clock[3]) h = (h % 12) + (/pm/i.test(clock[3]) ? 12 : 0);
    if (h < 24) {
      const d = new Date(now);
      d.setHours(h, Number(clock[2] ?? 0), 0, 0);
      if (d <= now) d.setDate(d.getDate() + 1);
      return { limit: true, until: d };
    }
  }
  return { limit: true, until: null };
}

// How long to sleep before trying again: until the reset plus a minute, never more than `leftMs`; a reset
// time that cannot be read, or one already past, is tried again every half hour.
export function waitFor(until, now, leftMs) {
  const ms = until && until > now ? until - now + 60_000 : RETRY_MS;
  return Math.min(ms, leftMs);
}
