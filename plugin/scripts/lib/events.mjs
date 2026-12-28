// WORK/events.md: every mistake found after the step that made it, so a retro can see which step lets what through.
// One line per event: "- <date> · E<n> · <kind> · found at <step> · started at <step> · could catch: <step> (<why>) · <text>".
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { STEPS } from './state.mjs';

export const EVENT_KINDS = ['requirement', 'design', 'test', 'code', 'test-method', 'environment', 'process'];
export const WHY = ['missing-instruction', 'skipped', 'missing-data', 'tool-limit'];
const FILE = 'events.md';
const LINE = /^- (\S+) · (E\d+) · (\S+) · found at (\S+) · started at (\S+) · could catch: (\S+) \((\S+)\) · (.*)$/;

const oneOf = (name, v, list) => { if (!list.includes(v)) throw new Error(`${name} must be one of: ${list.join(', ')} (got "${v}")`); };

export function readEvents(work) {
  const f = join(work, FILE);
  if (!existsSync(f)) return [];
  return readFileSync(f, 'utf8').split(/\r?\n/).map((l) => LINE.exec(l)).filter(Boolean)
    .map(([, at, id, kind, found, started, couldCatch, why, text]) => ({ at, id, kind, found, started, couldCatch, why, text }));
}

export function logEvent(work, { kind, found, started, couldCatch, why, text, at = new Date().toISOString().slice(0, 10) }) {
  const steps = STEPS.filter((s) => s !== 'done');
  oneOf('kind', kind, EVENT_KINDS);
  oneOf('found', found, steps);
  oneOf('started', started, steps);
  oneOf('could catch', couldCatch, steps);
  oneOf('why', why, WHY);
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!t) throw new Error('an event needs its text: what went wrong, in a sentence');
  const f = join(work, FILE);
  if (!existsSync(f)) writeFileSync(f, '# Events\n\n', 'utf8');
  const n = Math.max(0, ...readEvents(work).map((e) => Number(e.id.slice(1)))) + 1;
  appendFileSync(f, `- ${at} · E${n} · ${kind} · found at ${found} · started at ${started} · could catch: ${couldCatch} (${why}) · ${t}\n`, 'utf8');
  return `E${n}`;
}

// How many events each step let through (by the step they started at).
export function stageAccuracy(events) {
  const out = {};
  for (const e of events) out[e.started] = (out[e.started] ?? 0) + 1;
  return out;
}
