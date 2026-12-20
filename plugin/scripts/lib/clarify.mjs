// The clarify guide: WORK/clarify/clarify.md, agreed with the owner before the ticket is
// worked (/nqt:clarify-ticket). The main flow treats it as a reference it must weigh.
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { missingAnswers, readLog } from './qalog.mjs';
import { briefSkeleton, ownerAnswers, setOwnerAnswers } from './brief.mjs';
import { changesSinceStamp } from './stamp.mjs';

export const GUIDE = 'clarify/clarify.md';
const SECTIONS = ['Understanding', 'Expected output', 'Out of scope', 'Flows to add', 'Flows to change', 'Mockups', 'Open points'];
const STATUS = /^Status:[^\n\r]*$/m;
// A point opens its bullet, table row or heading: "- G1 · …", "| G1 | …", "### G1".
const idAtStart = (letter) => new RegExp(`^\\s*(?:[-*]\\s+|\\|\\s*|#{1,6}\\s+)[*\`]*(${letter}\\d+)\\b`);
const uniq = (a) => [...new Set(a)];

const unanswered = (work) => missingAnswers(work).filter((id) => /^clarify-/.test(id));

export function readGuide(work) {
  const f = join(work, GUIDE);
  if (!existsSync(f)) return null;
  const text = readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  const ids = (letter) => lines.map((l) => [idAtStart(letter).exec(l)?.[1], l]).filter(([id]) => id);
  const status = (STATUS.exec(text)?.[0] ?? '').replace(/^Status:\s*/, '').trim();
  return {
    text,
    status,
    agreed: /^agreed\b/i.test(status),
    points: uniq(ids('G').map(([id]) => id)),
    mockups: ids('M').map(([id, l]) => ({ id, file: /\]\((mockups\/[^)]+)\)/.exec(l)?.[1] ?? null })),
  };
}

// WORK/clarify/study is a work folder of its own: the analysis agents get it as their WORK, so a
// full analysis for the guide never touches the files, ids or steps of the main flow.
export const studyDir = (work) => join(work, 'clarify', 'study');

// What the owner provides (ticket, answers, notes) is copied in; what the agents wrote there stays.
export function syncStudy(work) {
  const to = studyDir(work);
  mkdirSync(to, { recursive: true });
  if (existsSync(join(work, 'ticket.md'))) copyFileSync(join(work, 'ticket.md'), join(to, 'ticket.md'));
  if (existsSync(join(work, 'clarify', 'notes.md'))) copyFileSync(join(work, 'clarify', 'notes.md'), join(to, 'corrections.md'));
  const main = join(work, 'ticket-brief.md');
  const brief = join(to, 'ticket-brief.md');
  const body = existsSync(main) ? ownerAnswers(readFileSync(main, 'utf8')) : '';
  writeFileSync(brief, setOwnerAnswers(existsSync(brief) ? readFileSync(brief, 'utf8') : briefSkeleton(), body), 'utf8');
  return to;
}

const RESULTS = ['trace/impact.md', 'ba.md', 'questions.md', 'risk.md', 'screens.md', 'approaches.md', 'architecture.md', 'spec-check.md', 'test-scenarios.md'];
export const studyFiles = (work) => RESULTS.filter((f) => existsSync(join(studyDir(work), f)));

// Whether the owner is asked to clarify the ticket first: once, before the analysis is done,
// and only when no clarifying was started (guide, study or notes) and no automatic run began.
export function offerClarify(work, state, { auto = false } = {}) {
  if (auto || !['setup', 'analysis'].includes(state.current)) return false;
  if (readGuide(work) || studyFiles(work).length || existsSync(join(work, 'clarify', 'notes.md'))) return false;
  if (existsSync(join(work, 'autopilot.log'))) return false;
  return !readLog(work).some((e) => e.id === 'start-0' && e.answer !== null);
}

// The line about the study `start` prints: what there is to build on, and whether the code moved since.
export function studyLine(work, root) {
  const files = studyFiles(work);
  if (!files.length) return null;
  const changed = changesSinceStamp(studyDir(work), root).repos;
  const cited = changed.reduce((n, r) => n + r.cited.length, 0);
  const note = changed.some((r) => r.unknown) ? '; its commit is no longer in this repo: check every place again'
    : cited ? `; ${cited} file(s) it cites changed since` : '';
  return `clarify study: clarify/study/ has ${files.join(', ')}${note}`;
}

export function guideProblems(work) {
  const g = readGuide(work);
  if (!g) return [`${GUIDE} does not exist`];
  const out = [];
  for (const s of SECTIONS) if (!new RegExp(`^#{1,6}[^\\n]*${s}`, 'im').test(g.text)) out.push(`${GUIDE} has no "${s}" section (write "none" when empty)`);
  if (!STATUS.test(g.text)) out.push(`${GUIDE} has no "Status:" line (draft or agreed)`);
  if (!g.points.length) out.push(`${GUIDE} has no points (G1, G2, … each opening a bullet or a table row)`);
  for (const m of g.mockups) if (m.file && !existsSync(join(work, 'clarify', decodeURI(m.file)))) out.push(`${GUIDE} lists ${m.file}, which does not exist`);
  for (const id of unanswered(work)) out.push(`${id} was asked but has no answer`);
  return out;
}

export function agreeGuide(work, date) {
  const problems = guideProblems(work);
  if (problems.length) throw new Error(`the clarify guide cannot be marked agreed: ${problems.join('; ')}`);
  const f = join(work, GUIDE);
  writeFileSync(f, readFileSync(f, 'utf8').replace(STATUS, `Status: agreed (${date})`), 'utf8');
}

// ba.md must answer every point of the guide, so that none is followed or dropped in silence.
export function unweighedPoints(work, baText) {
  const g = readGuide(work);
  if (!g?.points.length) return [];
  const m = /^(#{1,6})[^\n]*Clarify guide[^\n]*\n/im.exec(baText);
  const rest = m ? baText.slice(m.index + m[0].length) : '';
  const end = m ? rest.search(new RegExp(`^#{1,${m[1].length}} `, 'm')) : -1;
  const lines = (end === -1 ? rest : rest.slice(0, end)).split(/\r?\n/);
  const weighed = new Set(lines.filter((l) => /\b(kept|adjusted|rejected|question)\b/i.test(l)).map((l) => idAtStart('G').exec(l)?.[1]).filter(Boolean));
  return g.points.filter((id) => !weighed.has(id));
}

// The note on how to carry the ticket out: free text, only ever pointed to, never checked.
export function executionNote(work) {
  return existsSync(join(work, 'clarify', 'execution.md')) ? 'execution note: clarify/execution.md (advice agreed with the owner on how to carry this out, not a requirement)' : null;
}

// The line `start` prints; null when there is no guide.
export function guideLine(work) {
  const g = readGuide(work);
  if (!g) return null;
  const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
  const open = unanswered(work);
  const ba = join(work, 'ba.md');
  const newer = existsSync(ba) && statSync(join(work, GUIDE)).mtimeMs > statSync(ba).mtimeMs;
  return `clarify guide: ${g.status || 'no status'}, ${count(g.points.length, 'point')}, ${count(g.mockups.filter((m) => m.file).length, 'mockup')} — ${GUIDE} (a reference to weigh, not a requirement)`
    + `${open.length ? `; unanswered: ${open.join(', ')}` : ''}${newer ? '; newer than the analysis (ba.md), which has not weighed this version' : ''}`;
}
