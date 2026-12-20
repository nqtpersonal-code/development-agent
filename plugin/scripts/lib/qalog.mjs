// Q&A log: every question asked to the owner or the product-owner agent, and its answer.
// Stored in WORK/summary/qa-log.json, rendered to qa-log.md after every write.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { underBullet } from './brief.mjs';

const jsonPath = (work) => join(work, 'summary', 'qa-log.json');
const mdPath = (work) => join(work, 'summary', 'qa-log.md');
const nowIso = () => new Date().toISOString();

export function readLog(work) {
  const f = jsonPath(work);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : [];
}

function save(work, entries) {
  mkdirSync(join(work, 'summary'), { recursive: true });
  writeFileSync(jsonPath(work), JSON.stringify(entries, null, 2), 'utf8');
  writeFileSync(mdPath(work), renderLog(entries), 'utf8');
}

export function logQuestion(work, { id, text, step = '', at = nowIso() }) {
  const entries = readLog(work);
  const found = entries.find((e) => e.id === id);
  if (found) return found;
  const entry = { id, text, step, askedAt: at, answer: null, by: null, reason: '', redLine: false, answeredAt: null, revisions: [] };
  entries.push(entry);
  save(work, entries);
  return entry;
}

export function logAnswer(work, { id, answer, by, reason = '', redLine = false, at = nowIso() }) {
  const entries = readLog(work);
  const e = entries.find((x) => x.id === id);
  if (!e) throw new Error(`no question ${id} in the log`);
  if (e.answer !== null) e.revisions.push({ answer: e.answer, by: e.by, reason: e.reason, redLine: e.redLine, at: e.answeredAt });
  Object.assign(e, { answer, by, reason, redLine: Boolean(redLine), answeredAt: at });
  save(work, entries);
  return e;
}

export function hasQuestion(work, id) {
  return readLog(work).some((e) => e.id === id);
}

export function missingAnswers(work) {
  return readLog(work).filter((e) => e.answer === null).map((e) => e.id);
}

// Text of question Q<n> in an "Owner questions" file: the bullet starting with Q<n>, up to the next Q bullet or heading.
export function questionText(file, q) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const re = new RegExp(String.raw`^\s*[-*]\s*` + '`?' + q + '`?' + String.raw`(?!\d)`);
  const start = lines.findIndex((l) => re.test(l));
  if (start < 0) throw new Error(`no ${q} in ${file}`);
  const out = [lines[start].replace(/^\s*[-*]\s*`?Q\d+`?\s*(?:·|[-:–—])?\s*/, '')];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*[-*]\s*`?Q\d+`?(?!\d)/.test(lines[i]) || /^#{1,6}\s/.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out.join('\n').trim();
}

export function renderLog(entries) {
  const sorted = [...entries].sort((a, b) => (b.redLine ? 1 : 0) - (a.redLine ? 1 : 0) || String(a.askedAt).localeCompare(String(b.askedAt)));
  const body = sorted.map((e) => {
    const lines = [`### ${e.id} — ${e.text}`, `- Step: ${e.step || '-'}`];
    if (e.answer === null) lines.push('- Answer: (not answered yet)');
    else {
      lines.push(`- Answer: ${underBullet(e.answer)}`, `- Answered by: ${e.by}${e.redLine ? ' [RED LINE]' : ''}`);
      if (e.reason) lines.push(`- Reason / source: ${underBullet(e.reason)}`);
      for (const r of e.revisions) lines.push(`- Earlier answer (${String(r.at).slice(0, 10)}): ${underBullet(r.answer)} (${r.by})`);
    }
    return lines.join('\n');
  });
  return `# Q&A log\n\n${body.join('\n\n')}\n`;
}

// "approval-next" → the next free "approval-<n>" in this ticket's log, so a checkpoint
// asked in a later session never reuses (and overwrites) an earlier one.
export function nextId(work, id) {
  const m = /^([A-Za-z][\w-]*)-next$/.exec(id);
  if (!m) return id;
  const prefix = `${m[1]}-`;
  const used = readLog(work).map((e) => e.id).filter((x) => x.startsWith(prefix) && /^\d+$/.test(x.slice(prefix.length)))
    .map((x) => Number(x.slice(prefix.length)));
  return `${m[1]}-${used.length ? Math.max(...used) + 1 : 1}`;
}
