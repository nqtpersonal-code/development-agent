// The proposal: WORK/proposal.md, what the team intends to do, shown to the owner and approved before
// the analysis. Once approved it is the owner's decision, so nothing here accepts it on a prompt's word:
// the approval is an answer of the owner in the log, and it holds for exactly the text and mockups shown.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, mkdirSync, statSync, writeFileSync, cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { missingAnswers, readLog } from './qalog.mjs';
import { isNone } from './facts.mjs';
import { ownerWordProblems } from './ownerwords.mjs';
import { readState, writeState, reopenFrom } from './state.mjs';

export const PROPOSAL = 'proposal.md';
const SECTIONS = ['Understanding', 'Work items', 'Mockups', 'Not doing', 'Assumptions', 'Questions'];
const STATUS = /^Status:[^\n\r]*$/m;
// Which part of a ticket split in parts this run works; moving on is the owner's act, not a change of what they approved.
const PART_NOW = /^Part now:[^\n\r]*$/m;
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
    ...parts(text),
    seen: seenNearby(text),
  };
}

// "## Seen nearby": what the team saw next to the ticket and did not put in the work items.
// `moved`: the owner asked for it to be added and it became a work item ("S2 · … → G4").
function seenNearby(text) {
  const body = sectionOf(text, 'Seen nearby') ?? '';
  return body.split(/\r?\n/).map((l) => [idAtStart('S').exec(l)?.[1], l]).filter(([id]) => id).map(([id, l]) => ({ id, moved: /→\s*G\d+/.test(l) }));
}

// The seen-nearby items still open (not turned into work items) that the text names nowhere: they must reach the owner in the final report.
export function unreportedSeen(work, reportText) {
  if (!approved(work)) return [];
  return readProposal(work).seen.filter((s) => !s.moved && !new RegExp(`\\b${s.id}\\b`).test(reportText)).map((s) => s.id);
}

// "## Parts": one line per part, "- Part 1 · G1, G2 — what it delivers"; none → the ticket is one part.
function parts(text) {
  const body = sectionOf(text, 'Parts') ?? '';
  const list = body.split(/\r?\n/).map((l) => /^\s*[-*]\s+[*`]*Part\s+(\d+)\b(.*)$/i.exec(l)).filter(Boolean)
    .map((m) => ({ n: Number(m[1]), items: uniq(m[2].match(/\bG\d+\b/g) ?? []) }));
  const now = Number(/\d+/.exec(PART_NOW.exec(text)?.[0] ?? '')?.[0] ?? (list.length ? list[0].n : 0));
  return { parts: list, partNow: list.length ? now : null };
}

// The items this run works: those of the current part, or all of them.
export function currentItems(p) {
  if (!p.parts.length) return p.items;
  return p.parts.find((x) => x.n === p.partNow)?.items ?? [];
}

const mockupFiles = (work, p) => uniq(p.mockups.filter((m) => m.file).map((m) => join(work, decodeURI(m.file))));

// What the owner approves: the text without its status line, and the mockups it links.
function fingerprint(work, p) {
  const h = createHash('sha256').update(p.text.replace(STATUS, '').replace(/^Part now:[^\n\r]*(?:\r?\n)?/m, '').replace(/\r\n/g, '\n').trim());
  for (const f of mockupFiles(work, p)) h.update('\0').update(existsSync(f) ? readFileSync(f) : 'missing');
  return h.digest('hex');
}

const TODAY = /^\s*(?:[-*]\s+)?[*_]*(?:[^:\n]{0,30}\()?Today\)?[*_]*\s*:/i;
const TODAY_LINK = /(?:→|->)\s*[*`]*(G\d+|unchanged)\b[*`]*\s*[.)]?\s*$/i;

// The file paths of the must-patch rows of an impact map: link targets and `path.ext:line` spans.
function mustPatchFiles(impactText) {
  const files = [];
  for (const l of impactText.split(/\r?\n/)) {
    if (!/\bmust[ -]patch\b/i.test(l)) continue;
    for (const m of l.matchAll(/\]\(([^)#\s]+\.\w+)[^)]*\)|`([\w./-]+\.\w+)(?::\d+)?`/g)) files.push((m[1] ?? m[2]).replace(/^\.\//, ''));
  }
  return uniq(files);
}

// The text of each work item, from its id line to the next item or the next section.
export function itemBlocks(text) {
  const blocks = {};
  let cur = null;
  for (const l of text.split(/\r?\n/)) {
    const id = idAtStart('G').exec(l)?.[1];
    if (id) { cur = id; blocks[id] = (blocks[id] ?? '') + l + '\n'; continue; }
    if (/^#{1,3}\s/.test(l)) cur = null;
    if (cur) blocks[cur] += l + '\n';
  }
  return blocks;
}

// Each "Today:" line ends in "→ G<n>" (the item that changes it) or "→ unchanged"; every must-patch file of the
// impact map is named on a linked Today line or in the block of the item it points to.
export function todayLinks(proposalText, impactText = '') {
  const lines = proposalText.split(/\r?\n/).filter((l) => TODAY.test(l));
  const unlinked = lines.filter((l) => !TODAY_LINK.test(l.trim())).map((l) => l.trim());
  const blocks = itemBlocks(proposalText);
  const reach = lines.map((l) => {
    const to = TODAY_LINK.exec(l.trim())?.[1];
    return to && /^G/i.test(to) ? `${l}\n${blocks[to.toUpperCase()] ?? ''}` : '';
  }).join('\n');
  const named = (f) => reach.includes(f) || reach.includes(f.split('/').pop());
  return { unlinked, uncoveredMust: mustPatchFiles(impactText).filter((f) => !named(f)) };
}

export function proposalProblems(work) {
  const p = readProposal(work);
  if (!p) return [`${PROPOSAL} does not exist`];
  const out = [];
  for (const s of SECTIONS) if (sectionOf(p.text, s) === null) out.push(`${PROPOSAL} has no "${s}" section (write "none" when empty)`);
  if (!STATUS.test(p.text)) out.push(`${PROPOSAL} has no "Status:" line`);
  if (!p.items.length) out.push(`${PROPOSAL} has no work items (G1, G2, … each opening a heading, a bullet or a table row)`);
  for (const f of p.mockups) if (f.file && !existsSync(join(work, decodeURI(f.file)))) out.push(`${PROPOSAL} links ${f.file}, which does not exist`);
  if (p.parts.length) {
    for (const id of p.items) {
      const in_ = p.parts.filter((x) => x.items.includes(id)).length;
      if (in_ !== 1) out.push(`${id} is in ${in_} parts of "Parts": every item belongs to exactly one`);
    }
    if (!p.parts.some((x) => x.n === p.partNow)) out.push(`${PROPOSAL} → "Part now: ${p.partNow}" names no part of "Parts"`);
  }
  if (/^\s*[-*+#]*\s*[*`]*Q\d+\b/m.test(sectionOf(p.text, 'Questions') ?? '')) out.push(`${PROPOSAL} still has open questions: ask them, then update the proposal with the answers`);
  for (const id of missingAnswers(work).filter((x) => /^proposal-/.test(x))) out.push(`${id} was asked but has no answer`);
  const impact = join(work, 'trace', 'impact.md');
  const links = todayLinks(p.text, existsSync(impact) ? readFileSync(impact, 'utf8') : '');
  for (const l of links.unlinked) out.push(`${PROPOSAL} → "${l}" does not end in "→ G<n>" (the item that changes it) or "→ unchanged"`);
  for (const f of links.uncoveredMust) out.push(`${f} is a must patch place of trace/impact.md, but no "Today:" line linked to an item reaches it: say what changes there`);
  out.push(...ownerWordProblems(work, PROPOSAL).slice(0, 6));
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
  return currentItems(readProposal(work)).filter((id) => !weighed.has(id));
}

// With an approved proposal ba.md must say what it found beyond the owner's list, even if that is "none".
export function foundBeyondMissing(work, baText) {
  return approved(work) && sectionOf(baText, 'Found beyond the list') === null;
}

// The items of ba.md → "Found beyond the list": bullets that open with B<n>; a bullet without an id is returned in `noId`.
export function foundBeyondItems(baText) {
  const sec = sectionOf(baText, 'Found beyond the list');
  const ids = [], noId = [];
  for (const l of (sec ?? '').split(/\r?\n/)) {
    if (!/^\s*[-*]\s+\S/.test(l) || /^\s*[-*]\s*(none|không có|không)\.?\s*$/i.test(l)) continue;
    const m = l.match(/^\s*[-*]\s+[*`]*(B\d+)\b/);
    if (m) ids.push(m[1]); else noId.push(l.trim().slice(0, 80));
  }
  return { ids, noId };
}

// The proposal's assumptions are facts to check, not decisions: A1, A2 … by the order of the bullets in its Assumptions section.
export function assumptions(work) {
  if (!approved(work)) return [];
  const sec = sectionOf(readProposal(work).text, 'Assumptions');
  if (sec === null) return [];
  return sec.split(/\r?\n/).filter((l) => /^\s*[-*]\s+\S/.test(l) && !/^\s*[-*]\s*(none|không có|không|-)\.?\s*$/i.test(l))
    .map((l, i) => ({ id: `A${i + 1}`, text: l.replace(/^\s*[-*]\s+/, '').replace(/^[*`]*A\d+[*`]*\s*[·:.-]\s*/, '').trim() }));
}
export const assumptionIds = (work) => assumptions(work).map((a) => a.id);

// ba.md → "Proposal facts checked": one line per assumption, `A<n> · confirmed | wrong | cannot tell · evidence`.
export function factsUnchecked(work, baText) {
  const ids = assumptionIds(work);
  if (!ids.length) return [];
  const sec = sectionOf(baText, 'Proposal facts checked') ?? '';
  return ids.filter((id) => !new RegExp(`\\b${id}\\b[^\\n]*\\b(confirmed|wrong|cannot tell)\\b`, 'i').test(sec));
}

// The brief against the approved proposal.
export function briefAgainstProposal(work, brief) {
  if (!approved(work)) return { problems: [], same: false };
  const diff = sectionOf(brief, 'Differences from the proposal');
  const problems = currentItems(readProposal(work)).filter((id) => !new RegExp(`\\b${id}\\b`).test(brief)).map((id) => `${id} of the approved proposal is nowhere in ticket-brief.md: name it at the requirement that carries it, or under "Differences from the proposal"`);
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
    if (p.parts.length) {
      const later = p.parts.filter((x) => x.n > p.partNow);
      out.push(`part: ${p.partNow} of ${p.parts.length} now (${currentItems(p).join(', ')}); ${later.length ? `later: ${later.map((x) => `part ${x.n} (${x.items.join(', ')})`).join(', ')} — not worked in this run` : 'the last part'}`);
      if (later.length && ['report', 'final-checks'].every((s) => state.steps[s] === 'done')) out.push(`next part: ${later[0].n} (${later[0].items.join(', ')}) — ask the owner whether to start it now (proposal --next-part)`);
    }
  } else if (state.flags.proposal === 'skip') out.push('proposal: none, the owner did not want one for this ticket');
  else if (!auto && undecided(work, state)) out.push('proposal: ask (start-0) — whether the owner wants to approve a proposal first');
  if (state.steps.proposal === 'pending' && existsSync(join(work, 'clarify', 'clarify.md'))) out.push('older clarify guide: clarify/clarify.md, with its mockups and study — material for the proposal, to be checked');
  return out;
}

// Work files of one part's run: moved to history/part-<n>/ when the next part starts, so that every
// step writes its own again. The ticket, the proposal, the impact map and the Q&A log stay.
const PART_FILES = ['ba.md', 'screens.md', 'mockup', 'risk.md', 'ticket-brief.md', 'architecture.md', 'spec-check.md',
  'test-scenarios.md', 'questions.md', 'questionnaire.md', 'spec.md', 'plan.md', 'plan-check.md', 'implementation-notes.md',
  'po-decisions.md', 'qa', 'superpowers-review.md', 'review.md', 'qa-report.md', 'summary/test-results.md', 'summary/img',
  'ui', 'final-report.md', 'final-checks.json', 'checks'];

// Starts the next part: the current one is finished and the owner said so (`approval`, answered by them).
export function nextPart(work, approval) {
  const p = readProposal(work);
  const s = readState(work);
  if (!p || !s) throw new Error(`no proposal or state in ${work}`);
  if (!p.parts.length) throw new Error('the proposal is not split in parts');
  const next = p.parts.find((x) => x.n > p.partNow);
  if (!next) throw new Error(`part ${p.partNow} is the last part`);
  if (!['report', 'final-checks'].every((x) => s.steps[x] === 'done')) throw new Error(`part ${p.partNow} is not finished: the report and the final checks come first`);
  const e = readLog(work).find((x) => x.id === approval);
  if (!e || e.answer === null || e.by !== 'owner') throw new Error(`${approval || 'the approval'} has no answer of the owner in the Q&A log: ask them first (ask --id approval-next)`);
  const dir = join(work, 'history', `part-${p.partNow}`);
  const moved = [];
  for (const f of PART_FILES) {
    const from = join(work, f);
    if (!existsSync(from)) continue;
    const to = join(dir, f);
    mkdirSync(join(to, '..'), { recursive: true });
    try { renameSync(from, to); } catch { cpSync(from, to, { recursive: true }); rmSync(from, { recursive: true, force: true, maxRetries: 3 }); }
    moved.push(f);
  }
  writeFileSync(join(work, PROPOSAL), PART_NOW.test(p.text) ? p.text.replace(PART_NOW, `Part now: ${next.n}`) : p.text.replace(STATUS, (m) => `${m}\nPart now: ${next.n}`), 'utf8');
  reopenFrom(work, 'analysis');
  const after = readState(work);
  Object.assign(after.flags, { architect: null, fast: null, hasUI: null });
  after.planCheckRounds = 0;
  writeState(work, after);
  return { part: next.n, items: next.items, dir, moved };
}
