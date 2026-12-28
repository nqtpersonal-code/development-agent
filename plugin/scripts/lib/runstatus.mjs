// How far an automatic run has got, in plain facts read from the state file, the runner's log and its lock. Read-only.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readState, STEPS } from './state.mjs';
import { runnerStatus } from './runnerlock.mjs';
import { parsePoDecisions } from './reviewguide.mjs';

const TS = /^(\d{4}-\d\d-\d\dT[\d:.]+Z) (.*)$/;

export function runStatus(work, now = Date.now()) {
  const state = readState(work);
  if (!state) return null;
  const runner = runnerStatus(work);
  const logFile = join(work, 'autopilot.log');
  const lines = existsSync(logFile) ? readFileSync(logFile, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean) : [];
  // only the last run: from the last `start:` line
  const startAt = lines.map((l) => /^\S+ start:/.test(l)).lastIndexOf(true);
  const run = startAt === -1 ? lines : lines.slice(startAt);
  const at = (l) => { const m = l.match(TS); return m ? { t: Date.parse(m[1]), text: m[2] } : { t: 0, text: l }; };
  const open = new Map(), failed = [], retries = [];
  let cap = null, stop = null, cost = null, sessions = 0;
  for (const l of run) {
    const { t, text } = at(l);
    let m;
    if ((m = text.match(/^start: .*cost cap \$([\d.]+)/))) cap = Number(m[1]);
    if ((m = text.match(/^session (\d+): step .*cost so far \$([\d.]+)/))) { sessions = Number(m[1]); cost = Number(m[2]); }
    if ((m = text.match(/^\s+agent (\S+): started — (.*)$/))) open.set(m[1] + (open.has(m[1]) ? `#${t}` : ''), { name: m[1], since: t, what: m[2], last: null });
    else if ((m = text.match(/^\s+agent (\S+): working \(([^)]*)\) — (.*)$/))) { const a = [...open.values()].reverse().find((x) => x.name === m[1]); if (a) a.last = `${m[3]} (${m[2]})`; }
    else if ((m = text.match(/^\s+agent (\S+): (done|failed|stopped|killed|error)\b(.*)$/))) {
      const key = [...open.keys()].reverse().find((k) => open.get(k).name === m[1]);
      if (key) open.delete(key);
      if (m[2] !== 'done') failed.push(`${m[1]} ${m[2]}${m[3]}`.trim());
    }
    if (/^retry:|^waiting:|^progress:/.test(text)) retries.push(text);
    if ((m = text.match(/^stop: (.*)$/))) stop = m[1];
  }
  const lastLine = run.length ? at(run.at(-1)).t : 0;
  const steps = STEPS.slice(0, -1).map((s) => ({ step: s, status: ['done', 'skipped'].includes(state.steps[s]) ? 'done' : s === state.current ? 'now' : 'later' }));
  const dec = existsSync(join(work, 'po-decisions.md')) ? parsePoDecisions(readFileSync(join(work, 'po-decisions.md'), 'utf8')) : {};
  const review = Object.entries(dec).filter(([, d]) => d.tags.some((t) => /RED LINE|DIFFERS/.test(t))).map(([id, d]) => `${id}${d.tags.length ? ` [${d.tags.join(', ')}]` : ''}`);
  return {
    running: Boolean(runner.running), pid: runner.pid, since: runner.startedAt, orphan: runner.orphan ?? null,
    current: state.current, done: steps.filter((s) => s.status === 'done').length, of: steps.length, steps,
    waiting: state.waitingFor ?? null, inProgress: [...open.values()].map((a) => ({ ...a, seconds: Math.round((now - a.since) / 1000) })),
    failed, retries: retries.slice(-4), stop, cost, cap, sessions,
    quietSeconds: lastLine ? Math.round((now - lastLine) / 1000) : null,
    reviewEarly: review,
  };
}

const mins = (s) => (s >= 7200 ? `${Math.round(s / 3600)} h` : s >= 90 ? `${Math.round(s / 60)} min` : `${s} s`);
const T = {
  en: { head: 'Automatic run', run: 'running', since: 'since', notRun: 'not running', killed: 'its last session still works', stop: { finished: 'finished: read final-report.md', 'needs-owner': 'a question waits for you', 'needs-environment': 'the environment needs you (see below)', 'cost-cap': 'the cost cap was reached', stuck: 'no step finished in two sessions', error: 'an error ended it', 'too-many-sessions': 'too many sessions', until: 'stopped where you asked (--until)' }, cont: 'To continue: /nqt:task-assistant <ticket>', step: 'Step', now: 'now', agents: 'Working now', none: 'none', failed: 'Agents that did not finish', retries: 'Retries and waits', cost: 'Cost', quiet: 'Last log line', warn: 'a long silence: it may be stuck', wait: 'Waits for you', review: 'Decisions to look at early', next: 'Left' },
  vi: { head: 'Lần chạy tự động', run: 'đang chạy', since: 'từ', notRun: 'không chạy', killed: 'phiên cuối của nó vẫn còn làm việc', stop: { finished: 'đã xong: đọc final-report.md', 'needs-owner': 'có câu hỏi chờ bạn', 'needs-environment': 'môi trường cần bạn làm một việc (xem bên dưới)', 'cost-cap': 'đã chạm mức giới hạn chi phí', stuck: 'hai phiên liền không xong bước nào', error: 'dừng vì lỗi', 'too-many-sessions': 'quá nhiều phiên', until: 'đã dừng ở bước bạn chọn (--until)' }, cont: 'Để chạy tiếp: /nqt:task-assistant <ticket>', step: 'Bước', now: 'đang làm', agents: 'Đang làm lúc này', none: 'không có', failed: 'Agent không xong', retries: 'Thử lại và chờ', cost: 'Chi phí', quiet: 'Dòng log cuối', warn: 'im lặng lâu: có thể đang kẹt', wait: 'Chờ bạn', review: 'Quyết định nên xem sớm', next: 'Còn lại' },
};

export function renderStatus(r, lang = 'en') {
  const L = T[lang] ?? T.en;
  const o = [`# ${L.head}`, ''];
  const why = r.stop ? (L.stop[r.stop.split(/[ —:]/)[0]] ?? r.stop) : null;
  o.push(r.running ? `${L.run} (pid ${r.pid}, ${L.since} ${r.since})` : `${L.notRun}${r.orphan ? ` — ${L.killed}` : ''}${why ? ` — ${why}` : ''}`);
  if (!r.running && r.stop && r.stop !== 'finished') o.push(L.cont);
  o.push('', `${L.step}: ${r.current} (${r.done}/${r.of})`, r.steps.map((s) => `${s.status === 'done' ? '✔' : s.status === 'now' ? '▶' : '·'} ${s.step}`).join('  '));
  o.push('', `${L.agents}: ${r.inProgress.length ? '' : L.none}`, ...r.inProgress.map((a) => `- ${a.name} — ${a.what} (${mins(a.seconds)})${a.last ? `; ${a.last}` : ''}`));
  if (r.failed.length) o.push('', `${L.failed}:`, ...r.failed.map((x) => `- ${x}`));
  if (r.retries.length) o.push('', `${L.retries}:`, ...r.retries.map((x) => `- ${x}`));
  o.push('', `${L.cost}: ${r.cost == null ? '—' : `$${r.cost.toFixed(2)}`}${r.cap ? ` / $${r.cap}` : ''} · sessions ${r.sessions}`);
  if (r.quietSeconds != null) o.push(`${L.quiet}: ${mins(r.quietSeconds)} ago${r.running && r.quietSeconds > 600 ? ` — ${L.warn}` : ''}`);
  if (r.waiting) o.push('', `${L.wait}: ${r.waiting.text}`);
  if (r.reviewEarly.length) o.push('', `${L.review}: ${r.reviewEarly.join(', ')}`);
  return o.join('\n');
}
