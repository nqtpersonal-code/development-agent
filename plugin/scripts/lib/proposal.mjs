// The proposal: WORK/proposal.md, what the team intends to do, shown to the owner and approved before
// the analysis. Once approved it is the owner's decision, so nothing here accepts it on a prompt's word:
// the approval is an answer of the owner in the log, and it holds for exactly the text and mockups shown.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { missingAnswers, readLog } from './qalog.mjs';
import { isNone } from './facts.mjs';
import { readState, writeState } from './state.mjs';

export const PROPOSAL = 'proposal.md';
const SECTIONS = ['Understanding', 'Work items', 'Mockups', 'Not doing', 'Assumptions', 'Questions'];
const STATUS = /^Status:[^\n\r]*$/m;
// An item opens its bullet, table row or heading: "### G1 · …", "- G1 · …", "| G1 | …".
const idAtStart = (letter) => new RegExp(`^\\s*(?:[-*]\\s+|\\|\\s*|#{1,6}\\s+)[*\`]*(${letter}\\d+)\\b`);
const uniq = (a) => [...new Set(a)];

// The text under the first heading that holds `name`, up to the next heading of the same level; null without it.
export function sectionOf(text, name) {
  const m = new RegExp(`^(#{1,6})[^\\n]*${name}[^\\n]*(?:\\n|$)`, 'im').exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const end = rest.search(new RegExp(`^#{1,${m[1].length}} `, 'm'));
  return end === -1 ? rest : rest.slice(0, end);
}

export function readProposal(work) {
  const f = join(work, PROPOSAL);
  if (!existsSync(f)) return null;
  const text = readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  const ids = (letter) => lines.map((l) => [idAtStart(letter).exec(l)?.[1], l]).filter(([id]) => id);
  return {
    text,
    status: (STATUS.exec(text)?.[0] ?? '').replace(/^Status:\s*/, '').trim(),
    items: uniq(ids('G').map(([id]) => id)),
    mockups: ids('M').map(([id, l]) => ({ id, file: /\]\((proposal\/mockups\/[^)]+)\)/.exec(l)?.[1] ?? null })),
  };
}

const mockupFiles = (work, p) => uniq(p.mockups.filter((m) => m.file).map((m) => join(work, decodeURI(m.file))));

// What the owner approves: the text without its status line, and the mockups it links.
function fingerprint(work, p) {
  const h = createHash('sha256').update(p.text.replace(STATUS, '').replace(/\r\n/g, '\n').trim());
  for (const f of mockupFiles(work, p)) h.update('\0').update(existsSync(f) ? readFileSync(f) : 'missing');
  return h.digest('hex');
}

export function proposalProblems(work) {
  const p = readProposal(work);
  if (!p) return [`${PROPOSAL} does not exist`];
  const out = [];
  for (const s of SECTIONS) if (sectionOf(p.text, s) === null) out.push(`${PROPOSAL} has no "${s}" section (write "none" when empty)`);
  if (!STATUS.test(p.text)) out.push(`${PROPOSAL} has no "Status:" line`);
  if (!p.items.length) out.push(`${PROPOSAL} has no work items (G1, G2, … each opening a heading, a bullet or a table row)`);
  for (const f of p.mockups) if (f.file && !existsSync(join(work, decodeURI(f.file)))) out.push(`${PROPOSAL} links ${f.file}, which does not exist`);
  if (/^\s*[-*+#]*\s*[*`]*Q\d+\b/m.test(sectionOf(p.text, 'Questions') ?? '')) out.push(`${PROPOSAL} still has open questions: ask them, then update the proposal with the answers`);
  for (const id of missingAnswers(work).filter((x) => /^proposal-/.test(x))) out.push(`${id} was asked but has no answer`);
  return out;
}

// `approval`: the id of the owner's answer in the Q&A log, given after they saw this very version.
export function approveProposal(work, approval, { date, unattended = false } = {}) {
  if (unattended) throw new Error('only the owner approves a proposal, in their own session; nobody is there in an automatic run');
  const problems = proposalProblems(work);
  if (problems.length) throw new Error(`the proposal cannot be approved yet: ${problems.join('; ')}`);
  const e = readLog(work).find((x) => x.id === approval);
  if (!e || e.answer === null) throw new Error(`${approval || 'the approval'} has no answer in the Q&A log: ask the owner first (ask --id approval-next), record the answer, then approve with that id`);
  if (e.by !== 'owner') throw new Error(`${approval} was answered by ${e.by}: only the owner approves a proposal`);
  const p = readProposal(work);
  const changed = Math.max(...[join(work, PROPOSAL), ...mockupFiles(work, p)].map((f) => Math.floor(statSync(f).mtimeMs)));
  if (changed > Date.parse(e.answeredAt)) throw new Error(`the proposal or a mockup changed after ${approval} was answered: show the owner what changed and ask again`);
  const s = readState(work);
  if (!s) throw new Error(`no state.json in ${work}`);
  writeFileSync(join(work, PROPOSAL), p.text.replace(STATUS, `Status: approved (${date})`), 'utf8');
  s.proposal = { hash: fingerprint(work, p), approval, at: date };
  writeState(work, s);
}

// none | draft | changed (after the approval) | approved
export function proposalStatus(work, state = readState(work)) {
  const p = readProposal(work);
  if (!p) return 'none';
  if (!state?.proposal) return 'draft';
  return state.proposal.hash === fingerprint(work, p) ? 'approved' : 'changed';
}

// Why this step may not be given this status; null when it may.
export function proposalGate(work, state, status) {
  if (status === 'done') {
    const now = proposalStatus(work, state);
    if (now === 'approved') return null;
    return `the proposal step is done only with a proposal the owner approved (now: ${now}): show it, ask, then proposal <WORK> --approve --q <approval id>`;
  }
  if (status === 'skipped') {
    const said = readLog(work).find((e) => e.id === 'start-0');
    if (state.flags.proposal === 'skip' && said?.answer != null && said.by === 'owner') return null;
    return 'the proposal step is skipped only when the owner said no to start-0: record their answer, then state --flag proposal=skip --set proposal=skipped';
  }
  return null;
}

// Why an automatic run may not start; null when it may.
export function runnerGate(work, state) {
  const step = state?.steps?.proposal;
  if (step === 'skipped') return null;
  if (step !== 'done') return 'the owner has not approved a proposal for this ticket yet';
  return state.proposal && proposalStatus(work, state) === 'changed' ? 'the proposal changed after the owner approved it' : null;
}

const approved = (work) => ['approved', 'changed'].includes(proposalStatus(work)) && readState(work).steps.proposal === 'done';

// ba.md must answer every approved item, so that none is dropped or changed in silence.
export function unweighedItems(work, baText) {
  if (!approved(work)) return [];
  const lines = (sectionOf(baText, 'Proposal\\b') ?? '').split(/\r?\n/);
  const weighed = new Set(lines.filter((l) => /\b(kept|changed|question)\b/i.test(l)).map((l) => idAtStart('G').exec(l)?.[1]).filter(Boolean));
  return readProposal(work).items.filter((id) => !weighed.has(id));
}

// The brief against the approved proposal.
export function briefAgainstProposal(work, brief) {
  if (!approved(work)) return { problems: [], same: false };
  const diff = sectionOf(brief, 'Differences from the proposal');
  const problems = readProposal(work).items.filter((id) => !new RegExp(`\\b${id}\\b`).test(brief)).map((id) => `${id} of the approved proposal is nowhere in ticket-brief.md: name it at the requirement that carries it, or under "Differences from the proposal"`);
  if (diff === null || !diff.trim()) problems.push('ticket-brief.md has no "Differences from the proposal" section (what departs from the approved proposal and why, or "none")');
  return { problems, same: diff !== null && Boolean(diff.trim()) && isNone(diff) };
}

// Whether the owner is asked if this ticket needs a proposal: until they answered, never in an automatic run.
const undecided = (work, state) => state.steps.proposal === 'pending' && !state.flags.proposal && !existsSync(join(work, PROPOSAL));

// The lines `start` prints.
export function proposalLines(work, state, { auto = false } = {}) {
  const out = [];
  const p = readProposal(work);
  if (p) {
    const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
    const is = { draft: 'draft, not approved yet', changed: 'CHANGED after the owner approved it: ask again', approved: `approved by the owner (${state.proposal?.at})` }[proposalStatus(work, state)];
    out.push(`proposal: ${is}; ${count(p.items.length, 'work item')}, ${count(p.mockups.filter((m) => m.file).length, 'mockup')} — ${PROPOSAL}`);
  } else if (state.flags.proposal === 'skip') out.push('proposal: none, the owner did not want one for this ticket');
  else if (!auto && undecided(work, state)) out.push('proposal: ask (start-0) — whether the owner wants to approve a proposal first');
  if (state.steps.proposal === 'pending' && existsSync(join(work, 'clarify', 'clarify.md'))) out.push('older clarify guide: clarify/clarify.md, with its mockups and study — material for the proposal, to be checked');
  return out;
}
