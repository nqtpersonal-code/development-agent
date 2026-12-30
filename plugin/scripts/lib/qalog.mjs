// Q&A log: every question asked to the owner or the product-owner agent, and its answer.
// Stored in WORK/summary/qa-log.json, rendered to qa-log.md after every write.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renameOver } from './files.mjs';
import { underBullet } from './brief.mjs';

const jsonPath = (work) => join(work, 'summary', 'qa-log.json');
const mdPath = (work) => join(work, 'summary', 'qa-log.md');
const nowIso = () => new Date().toISOString();

export function readLog(work) {
  const f = jsonPath(work);
  if (!existsSync(f)) return [];
  let log;
  try {
    log = JSON.parse(readFileSync(f, 'utf8'));
  } catch (e) {
    throw new Error(`cannot read ${f}: ${e.message}`);
  }
  if (!Array.isArray(log)) throw new Error(`cannot read ${f}: it is not a list of questions`);
  return log;
}

// Through a rename: a run cut off while writing leaves the old log, never half a file.
function replaceFile(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, 'utf8');
  renameOver(tmp, file);
}

function save(work, entries) {
  mkdirSync(join(work, 'summary'), { recursive: true });
  replaceFile(jsonPath(work), JSON.stringify(entries, null, 2));
  replaceFile(mdPath(work), renderLog(entries));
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

export function logAnswer(work, { id, answer, by, reason = '', redLine = false, differs = false, at = nowIso() }) {
  const entries = readLog(work);
  const e = entries.find((x) => x.id === id);
  if (!e) throw new Error(`no question ${id} in the log`);
  if (e.answer !== null) e.revisions.push({ answer: e.answer, by: e.by, reason: e.reason, redLine: e.redLine, at: e.answeredAt });
  // differs: it departs from the proposal the owner approved, so they read it right after the red lines.
  Object.assign(e, { answer, by, reason, redLine: Boolean(redLine), differs: Boolean(differs), answeredAt: at });
  save(work, entries);
  return e;
}

export function hasQuestion(work, id) {
  return readLog(work).some((e) => e.id === id);
}

export function missingAnswers(work) {
  return readLog(work).filter((e) => e.answer === null).map((e) => e.id);
}

// How a question opens: "- Q1 · …", "- `Q1` · …", "- **Q1** …", "1. Q1: …" or "### Q1 · …".
const OPENS = /^\s*(?:[-*+]\s+|\d+[.)]\s+|(#{1,6})\s+)[*`]*(Q\d+)[*`]*(?!\d)\s*(?:·|[-:–—])?\s*/;

// Text of question Q<n> in an "Owner questions" file: up to the next question or heading; for a
// list item also up to the first unindented line after a blank one, which is no longer part of it.
export function questionText(file, q) {
  if (!/^Q\d+$/.test(q)) throw new Error(`a question id is Q<n>, got: ${q}`);
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => OPENS.exec(l)?.[2] === q);
  if (start < 0) throw new Error(`no ${q} in ${file}: a question opens a line as "- Q1 · text", "1. Q1 · text" or "### Q1 · text"`);
  const isHeading = Boolean(OPENS.exec(lines[start])[1]);
  const out = [lines[start].replace(OPENS, '')];
  for (let i = start + 1; i < lines.length; i++) {
    if (OPENS.test(lines[i]) || /^#{1,6}\s/.test(lines[i])) break;
    if (!isHeading && /^\S/.test(lines[i]) && !lines[i - 1].trim()) break;
    out.push(lines[i]);
  }
  return out.join('\n').trim();
}

export function renderLog(entries) {
  const rank = (e) => (e.redLine ? 2 : e.differs ? 1 : 0);
  const sorted = [...entries].sort((a, b) => rank(b) - rank(a) || String(a.askedAt).localeCompare(String(b.askedAt)));
  const body = sorted.map((e) => {
    const lines = [`### ${e.id} — ${e.text}`, `- Step: ${e.step || '-'}`];
    if (e.answer === null) lines.push('- Answer: (not answered yet)');
    else {
      lines.push(`- Answer: ${underBullet(e.answer)}`, `- Answered by: ${e.by}${e.redLine ? ' [RED LINE]' : ''}${e.differs ? ' [DIFFERS FROM THE PROPOSAL]' : ''}`);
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
