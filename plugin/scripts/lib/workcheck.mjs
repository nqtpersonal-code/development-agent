import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { checkIds } from './branchchecks.mjs';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { criteriaIds, changePointFiles, MUST, FORBID, tcPattern } from './plancheck.mjs';
import { checkLinks } from './links.mjs';
import { lockStatus } from './testlock.mjs';
import { missingAnswers, readLog } from './qalog.mjs';
import { finalCheckProblems } from './finalchecks.mjs';
import { briefAgainstProposal, foundBeyondItems, foundBeyondMissing, sectionOf, factsUnchecked, unreportedSeen, unweighedItems } from './proposal.mjs';
import { factStatus } from './facts.mjs';
import { commitProblems } from './commits.mjs';
import { outsideTheChange, deliverablesFor, missingDeliverables } from './reviewscope.mjs';
import { projectConfig } from './config.mjs';
import { APPENDIX, parsePoDecisions, technicalFacts, unnamedInReport } from './reviewguide.mjs';
import { impactGroupProblems, separationProblems, questionsWithoutExample } from './bachecks.mjs';
import { ownerWordProblems } from './ownerwords.mjs';
import { scenarioProblems, parseScenarios } from './scenariocheck.mjs';
import { pitfallsChecked } from './pitfalls.mjs';
import { VERDICT_LINE, bugIdProblems, bugLines, qcVerdict, scenarioResults } from './qcverdict.mjs';
import { readState } from './state.mjs';
const capped = (list, what) => list.slice(0, 6).concat(list.length > 6 ? [`…and ${list.length - 6} more ${what}`] : []);

// Definition of done for each step's work files, checked by script so an agent
// that skipped part of its job is sent back before anyone builds on its output.
// Section headings and category labels stay in English in every language (see
// formats.md), so these checks do not depend on the owner's language.
const read = (work, f) => (existsSync(join(work, f)) ? readFileSync(join(work, f), 'utf8') : null);
const heading = (text, re) => new RegExp(`^#{1,6}[^\\n]*${re.source}`, 'im').test(text) || new RegExp(`\\*\\*${re.source}`, 'i').test(text);
const CATEGORY = new RegExp(`${MUST.source}|${FORBID.source}|re[\\s_-]?check|kiểm lại`, 'i');
const FILE_REF = /\.[A-Za-z]{1,6}(?::|#L)\d+/;
const RESULT = /\b(pass(ed)?|fail(ed)?|not tested|cannot verify)\b|đạt|không đạt|chưa kiểm/i;

function section(text, re) {
  const m = new RegExp(`^(#{1,6})[^\\n]*${re.source}[^\\n]*\\n`, 'im').exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const end = rest.search(new RegExp(`^#{1,${m[1].length}} `, 'm'));
  return end === -1 ? rest : rest.slice(0, end);
}

const tableRows = (text) => (text ?? '').split(/\r?\n/).filter((l) => /^\s*\|/.test(l) && !/^\s*\|[\s:|-]+\|\s*$/.test(l));

function needFile(work, f, problems) {
  const t = read(work, f);
  if (t === null) problems.push(`${f} is missing`);
  else if (!t.trim()) problems.push(`${f} is empty`);
  return t;
}

// Places the impact script found that the map neither confirms nor rules out.
// Seeds, fixtures and tests are left to the agent's judgement.
const MINOR = /(^|\/)(seeds?|fixtures?|__tests__|tests?|specs?)(\/|\.)|\.(test|spec)\.[a-z]+$/i;
function unaccounted(work, impact) {
  const dir = join(work, 'trace');
  if (!existsSync(dir)) return [];
  const doc = impact.toLowerCase().replaceAll('\\', '/');
  const missing = new Map();
  for (const f of readdirSync(dir).filter((n) => /^impact(-.+)?\.json$/.test(n))) {
    let places;
    try {
      places = JSON.parse(readFileSync(join(dir, f), 'utf8')).places ?? [];
    } catch {
      continue;
    }
    for (const pl of places) {
      const file = String(pl.file ?? '').replaceAll('\\', '/');
      if (!file || MINOR.test(file) || missing.has(file)) continue;
      if (!doc.includes(file.toLowerCase()) && !doc.includes(file.split('/').pop().toLowerCase())) missing.set(file, pl);
    }
  }
  const list = [...missing.entries()];
  return list.slice(0, 6).map(([file, pl]) => `${file} (${pl.certainty ?? 'candidate'}) is in the impact script's results but impact.md neither confirms nor rules it out: add it as a place, or under "Checked and rejected" with the reason`)
    .concat(list.length > 6 ? [`…and ${list.length - 6} more places from impact.json that impact.md does not mention`] : []);
}

// Tables `nqt.mjs related` marked required that the map neither confirms nor rules out.
// A table counts as mentioned by its name or any code name, as a whole word.
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentions = (text, name) => new RegExp(`(^|[^A-Za-z0-9_])${escapeRe(name)}([^A-Za-z0-9_]|$)`, 'i').test(text);
function missingRequired(work, impact) {
  const dir = join(work, 'trace');
  if (!existsSync(dir)) return [];
  const missing = [];
  for (const f of readdirSync(dir).filter((n) => /^related(-.+)?\.json$/.test(n)).sort()) {
    let r;
    try {
      r = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    } catch {
      continue;
    }
    for (const t of Array.isArray(r?.required) ? r.required : []) {
      const names = [t, ...[].concat(r.related?.[t]?.names ?? [])].map(String).filter(Boolean);
      if (!names.some((n) => mentions(impact, n))) missing.push(`${t} is a required related table (trace/${f}) but impact.md neither confirms nor rules it out: add it as a place, or under "Checked and rejected" with the reason`);
    }
  }
  return missing.slice(0, 6).concat(missing.length > 6 ? [`…and ${missing.length - 6} more required related tables that impact.md does not mention`] : []);
}

// Tables the related script did not walk through (hubs) or stopped at (its depth limit): the map says
// for each that it was opened by hand with a larger depth, or skipped and why.
const ANSWERED = /opened|skipped|đã mở|bỏ qua/i;
function unansweredCuts(work, impact) {
  const dir = join(work, 'trace');
  if (!existsSync(dir)) return [];
  const out = [];
  for (const f of readdirSync(dir).filter((n) => /^related(-.+)?\.json$/.test(n)).sort()) {
    let r;
    try { r = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { continue; }
    for (const [t, e] of Object.entries(r?.related ?? {})) {
      if (!e?.hub && !e?.more) continue;
      const names = [t, ...[].concat(e.names ?? [])].map(String).filter(Boolean);
      const answered = impact.split(/\r?\n/).some((l) => names.some((n) => mentions(l, n)) && ANSWERED.test(l));
      if (answered) continue;
      out.push(e.hub
        ? `${t} is a hub the related script did not walk through (trace/${f}): say in impact.md whether it was opened by hand ("${t} · opened with depth <n> — …") or skipped ("${t} · skipped — <why>")`
        : `${t} is where the related script stopped at its depth limit (trace/${f}): say in impact.md whether the branch was opened with a larger depth or skipped, and why`);
    }
  }
  return out.slice(0, 6).concat(out.length > 6 ? [`…and ${out.length - 6} more hubs or cut branches impact.md does not answer`] : []);
}

// Callers impact and radius left unopened at their depth limit: the map says for each that it was
// opened by hand, or skipped and why.
function unopenedCallers(work, impact) {
  const dir = join(work, 'trace');
  if (!existsSync(dir)) return [];
  const out = new Map();
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    let r;
    try { r = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { continue; }
    for (const c of Array.isArray(r?.cut) ? r.cut : []) {
      if (impact.split(/\r?\n/).some((l) => mentions(l, String(c.fn)) && ANSWERED.test(l))) continue;
      out.set(`${c.file}|${c.fn}`, `${c.fn}() in ${c.file} was not opened by the caller walk (depth limit, trace/${f}): say in impact.md whether it was opened by hand ("${c.fn} · opened — …") or skipped ("${c.fn} · skipped — <why>")`);
    }
  }
  const all = [...out.values()];
  return all.slice(0, 6).concat(all.length > 6 ? [`…and ${all.length - 6} more unopened callers impact.md does not answer`] : []);
}

// The scenarios against the brief, before they run: spec-checker says for each whether the ticket
// asks for it. A scenario that contradicts the brief, or tests what was never asked, is a wrong test.
function scenarioCheck(work, scenarios, p) {
  const check = read(work, 'scenario-check.md');
  if (check === null) return void p.push('scenario-check.md is missing: dispatch nqt:spec-checker with TASK=scenarios');
  if (statSync(join(work, 'test-scenarios.md')).mtimeMs > statSync(join(work, 'scenario-check.md')).mtimeMs + 1000) p.push('test-scenarios.md changed after scenario-check.md: dispatch nqt:spec-checker with TASK=scenarios again');
  for (const id of new Set(scenarioIds(scenarios))) {
    const m = new RegExp(`^\\s*[-*]\\s*${id}(?![\\w])[^\\n]*?·\\s*(asked|not asked|contradicts)\\b`, 'im').exec(check);
    if (!m) p.push(`scenario-check.md has no line for ${id} (\`- ${id} · asked | not asked | contradicts — <why>\`)`);
    else if (/^contradicts/i.test(m[1])) p.push(`${id} contradicts the brief (scenario-check.md): the test is wrong, nqt:qa corrects it`);
    else if (/^not/i.test(m[1]) && !/^R\d/.test(id)) p.push(`${id} is not asked for by the brief (scenario-check.md): nqt:qa removes it or names the criterion it serves`);
  }
}

// After a fix, every finding the review gave dev and every scenario a round failed has its answer
// in implementation-notes.md, so none is closed by saying nothing.
function unanswered(work, p) {
  const notes = (read(work, 'implementation-notes.md') ?? '').split(/\r?\n/);
  const answer = (id) => notes.find((l) => new RegExp(`^\\s*[-*]\\s*${id}(?![\\w])`).test(l) && /fixed|not changed|đã sửa|không sửa/i.test(l));
  let findings = [];
  try { findings = JSON.parse(read(work, 'review/findings.json') ?? '[]'); } catch { /* unreadable: nothing recorded */ }
  for (const id of findings) if (!answer(id)) p.push(`review finding ${id} has no answer in implementation-notes.md (\`- ${id} · fixed <commit> | not changed: <why, with file:line>\`)`);
  const dir = join(work, 'progress');
  const failed = new Set();
  for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => /qc.*\.md$/i.test(x)) : []) {
    for (const m of readFileSync(join(dir, f), 'utf8').matchAll(/^- R\d+ (\S+) · fail\b/gm)) failed.add(m[1]);
  }
  for (const id of failed) {
    if (!/reaches:|chạm tới:/i.test(answer(id) ?? '')) p.push(`${id} failed in a test round: implementation-notes.md needs \`- ${id} · reaches: <other screens, reports, jobs the fix can touch, or nothing> · fixed <commit> | not changed: <why>\``);
  }
}

// The counts that open the test results are those of the report.
function countsMismatch(work, scenarios, report) {
  const first = (read(work, 'summary/test-results.md') ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).find((l) => l.trim() && !/^\s*#/.test(l));
  if (first === undefined) return [];
  const ids = [...new Set(scenarioIds(scenarios))];
  const results = scenarioResults(scenarios, report);
  if (ids.some((id) => !results[id])) return [];
  const real = ['pass', 'fail', 'not tested'].map((r) => ids.filter((id) => results[id] === r).length);
  const said = [/(\d+)\s*(?:passed|đạt)/i, /(\d+)\s*(?:failed|lỗi|không đạt)/i, /(\d+)\s*(?:not tested|chưa (?:kiểm|test))/i].map((re) => Number(re.exec(first)?.[1] ?? NaN));
  return real.every((v, i) => v === said[i]) ? [] : [`summary/test-results.md opens with ${said.map((v, i) => `${Number.isNaN(v) ? '?' : v} ${['passed', 'failed', 'not tested'][i]}`).join(' · ')}, qa-report.md has ${real.join(' · ')} (one line: the counts of the scenarios)`];
}

// A scenario passed in the browser shows its picture in the test results; the same picture behind
// two scenarios often means both show one page, such as a login form.
function pictureProblems(work, scenarios, report, p, warnings) {
  const text = read(work, 'summary/test-results.md');
  if (text === null) return;
  const results = scenarioResults(scenarios, report);
  const pictures = [...text.matchAll(/!\[([^\]]*)\]\((?:<([^>\n]+)>|([^)\s]+))\)/g)].map((m) => ({ alt: m[1], link: m[2] ?? m[3] }));
  const shownBy = new Map(); // picture content -> { link, ids }
  for (const s of parseScenarios(scenarios)) {
    if (s.method !== 'browser' || results[s.id] !== 'pass') continue;
    const names = new RegExp(`(?<![A-Za-z0-9])${s.id}(?![A-Za-z0-9])`, 'i');
    const mine = pictures.filter((x) => names.test(x.alt) || names.test(basename(x.link)));
    if (!mine.length) p.push(`${s.id} passed in the browser but summary/test-results.md shows no picture of it (\`![${s.id} <what it shows>](../qa/<name>.png)\`)`);
    for (const x of mine) {
      const file = join(work, 'summary', safeDecode(x.link));
      if (!existsSync(file)) continue;
      const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
      const seen = shownBy.get(hash);
      if (!seen) shownBy.set(hash, { link: x.link, ids: new Set([s.id]) });
      else if (seen.link !== x.link && !seen.ids.has(s.id)) warnings.push(`${[...seen.ids][0]} and ${s.id} show pictures that are identical (${seen.link}, ${x.link}): open one; a login page proves nothing`);
      else seen.ids.add(s.id);
    }
  }
}

// ui/report.json is a copy of what ui-check wrote for each screen (ui/<screen>/report.json): an
// entry the script did not write would pass for a check that never ran.
function rewrittenScreens(work, screens) {
  const dir = join(work, 'ui');
  const parse = (f) => { try { return JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
  const key = (s) => JSON.stringify([s?.url, s?.issues ?? null, s?.notChecked ?? null]);
  const written = new Set((existsSync(dir) ? readdirSync(dir) : []).map((d) => join(dir, d, 'report.json')).filter((f) => existsSync(f)).map((f) => key(parse(f))));
  return screens.filter((s) => !written.has(key(s))).map((s) => `ui/report.json → ${s?.url} is not what ui-check wrote: copy ui/<screen>/report.json unchanged, or run ui-check again (never write its result yourself)`);
}

// What must always hold where the change lands, and the changes of state the code allows: rarely
// written in a ticket, and easy to break from another place. "none — why" is a fine answer.
const invariantLines = (impact) => (section(impact ?? '', /invariants/) ?? '').split(/\r?\n/).filter((l) => /^\s*[-*]\s*I\d+\b/.test(l));
function invariantProblems(impact, p) {
  for (const [name, re] of [['Invariants', /invariants/], ['State changes', /state changes/]]) {
    if (section(impact, re) === null) p.push(`impact.md has no "${name}" section (write "none — <why>" when there is nothing)`);
  }
  for (const l of invariantLines(impact)) if (!FILE_REF.test(l)) p.push(`impact.md → "Invariants": ${l.trim().slice(0, 100)} — name the line of code it rests on (file:line)`);
}

function invariantVerdicts(work, review, p) {
  const given = (section(review, /invariants/) ?? '').split(/\r?\n/);
  for (const l of invariantLines(read(work, 'trace/impact.md'))) {
    const id = /\bI\d+\b/.exec(l)[0];
    const line = given.find((x) => new RegExp(`^\\s*[-*]\\s*${id}(?![\\w])`).test(x));
    const verdict = /·\s*(holds|broken|not sure)\b/i.exec(line ?? '')?.[1];
    if (!verdict) p.push(`${id} has no verdict under "Invariants" in review.md (\`- ${id} · holds | broken (F<n>) | not sure — <file:line>\`)`);
    else if (/broken/i.test(verdict) && !/\bF\d+\b/.test(line)) p.push(`${id} is broken: name the finding that reports it (\`- ${id} · broken (F<n>)\`)`);
  }
}

// A state table with a change marked "no" needs a scenario that tries one.
function stateProblems(work, scenarios, p) {
  const forbidden = tableRows(section(read(work, 'trace/impact.md') ?? '', /state changes/) ?? '').some((l) => /\|\s*(no|không)\b[^|]*\|\s*$/i.test(l));
  if (forbidden && !/^\s*(?:[-*]\s*)?Transition:[^\n]*(not allowed|không được)/im.test(scenarios)) p.push('impact.md → "State changes" has a change that is not allowed, and no scenario tries a state change that is not allowed (`Transition: <from> → <to> (not allowed)`)');
}

// A decision made for the owner says what its choice keeps and breaks of what must always hold,
// and never passes a default of the proposal off as the owner's word.
function unweighedDecisions(work) {
  const po = parsePoDecisions(read(work, 'po-decisions.md') ?? '');
  const known = new Set(invariantLines(read(work, 'trace/impact.md')).map((l) => /\bI\d+\b/.exec(l)[0]));
  return readLog(work).filter((e) => e.by === 'product-owner' && e.answer !== null && /-Q\d+$/.test(e.id)).flatMap((e) => {
    const holds = po[e.id]?.holds ?? '';
    const out = [];
    if (!/\b(kept|broken)\b|^none\b/i.test(holds)) out.push('has no "**Must hold**" line (`I1 · kept | broken — where`, or `none — why`)');
    if (/\bbroken\s*\(\s*(if|nếu|option|phương án)/i.test(holds)) out.push('"Must hold" is about the chosen option only: what another option would break goes under "If you choose differently"');
    const unknown = [...new Set(holds.match(/\bI\d+\b/g) ?? [])].filter((id) => !known.has(id));
    if (unknown.length) out.push(`"Must hold" names ${unknown.join(', ')}, not in impact.md → Invariants: your own conditions are P1, P2, written out`);
    return out.map((why) => `po-decisions.md → ${e.id} ${why}: send it back to nqt:product-owner`);
  });
}

// Every entry of po-decisions.md, approvals included (their headings share a first word, so not by id).
function assumedAsOwner(work) {
  return String(read(work, 'po-decisions.md') ?? '').split(/^### /m).slice(1).flatMap((block) => {
    const source = /\*\*(?:Source|Nguồn)\*\*:\s*([\s\S]*?)(?=\n\*\*|$)/i.exec(block)?.[1] ?? '';
    if (!source.split(';').some((x) => /\[OWNER\]/.test(x) && /assumption|giả định|\bA-?\d+\b/i.test(x))) return [];
    return [`po-decisions.md → ${block.split(/\r?\n/)[0].split(' · ')[0].trim()} cites an assumption of the proposal as [OWNER]: nobody was asked about it, give another source: send it back to nqt:product-owner`];
  });
}

// "The owner chose" in the report's own words names the answer of the owner (or the approved item G<n>).
const CLAIM = /(chủ( ticket| dự án)?|bạn|the owner|owner) (đã |has )?(chọn|quyết|xác nhận|chose|chosen|decided|confirmed)/i;
function claimedChoices(work, report) {
  const asked = readLog(work).filter((e) => e.by === 'owner' && e.answer !== null).map((e) => e.id);
  return report.split(APPENDIX.START)[0].split(/\r?\n/)
    .filter((l) => CLAIM.test(l) && !/\bG\d+\b/.test(l) && !asked.some((id) => new RegExp(`(^|[^\\w-])${id}(?![\\w-])`).test(l)))
    .map((l) => `final-report.md says the owner chose something they were not asked: "${l.trim().slice(0, 100)}" — name their answer's id, or say who decided`);
}

// [OWNER <id>] reads "you confirmed": never for a question the owner was not asked.
function ownerLabelled(work, brief) {
  const machine = new Set(readLog(work).filter((e) => e.by === 'product-owner').map((e) => e.id));
  return brief.split(/\r?\n/).flatMap((l) => [...l.matchAll(/\[OWNER ([^\]]+)\]/g)].flatMap((m) => m[1].split(/[\s,]+/)).filter((id) => machine.has(id))
    .map((id) => `ticket-brief.md: ${l.trim().slice(0, 80)} — ${id} was decided by the product-owner agent, not the owner: label it [AUTO ${id}]`));
}

// An assumption the owner saw in a proposal is not their decision (rules.md → Proposal).
const assumedAsOwnerInBrief = (brief) => brief.split(/\r?\n/).filter((l) => /\[OWNER[^\]]*\bA-?\d+\b[^\]]*\]/.test(l))
  .map((l) => `ticket-brief.md: ${l.trim().slice(0, 80)} — an assumption is not the owner's decision: label it [ASSUMED ${/\[OWNER[^\]]*\b(A-?\d+)\b/.exec(l)[1]}]`);

// Each place of the technical place list says how it uses the changed data.
function untaggedPlaces(impact) {
  const sec = section(impact, /places/);
  if (sec === null) return [];
  return sec.split(/\r?\n/).filter((l) => /^\s*(?:[-*+]|\||\d+[.)])/.test(l) && FILE_REF.test(l) && !/\b(read|reads|write|writes|derive|derives)\b|đọc|ghi|suy ra/i.test(l))
    .slice(0, 6).map((l) => `impact.md → "Places": say read, write or derive for ${l.replace(/\s+/g, ' ').trim().slice(0, 100)}`);
}

function lockProblems(work, p) {
  const { locked, intact } = lockStatus(work);
  if (!locked) p.push('test-scenarios.md is not locked yet (run lock-tests after the owner approves it)');
  else if (!intact) p.push('test-scenarios.md changed after it was locked: changes go through qa and a new approval, then lock-tests');
}

// The scenarios test-scenarios.md defines: an id that opens a line, a list item or a table row,
// or the first id in a heading. Ids only mentioned in the text (or a room "P205") do not count.
const SCENARIO = '(?:TC\\d+|[PXR]\\d{1,2})[a-z]?\\b';
// The ticket's commits must be on its own branch, never on the base branch.
function onBaseBranch(work, root, dataDir) {
  if (!dataDir) return [];
  try {
    const fm = projectConfig(dataDir, readState(work).project).project ?? {};
    const bases = [].concat(typeof fm.baseBranch === 'object' && fm.baseBranch ? Object.values(fm.baseBranch) : fm.baseBranch ?? []).map(String);
    const r = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, encoding: 'utf8' });
    const current = (r.stdout ?? '').trim();
    return current && bases.includes(current) ? [`the work is on the base branch ${current}, not on a ticket branch: run branch-check --create and move the ticket's commits there (ask the owner before rewriting ${current})`] : [];
  } catch { return []; }
}

// A link with a bare % is not percent-encoding: keep it as written.
const safeDecode = (u) => { try { return decodeURI(u); } catch { return u; } };

export function scenarioIds(text) {
  const opening = new RegExp(`^[\\s*_\`\\[(]*(${SCENARIO}(?:\\s*[,/&+]\\s*${SCENARIO})*)`);
  const ids = [];
  for (const line of text.split(/\r?\n/)) {
    const head = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (head) {
      const m = new RegExp(`\\b${SCENARIO}`).exec(head[1]);
      if (m) ids.push(m[0]);
      continue;
    }
    let body = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '');
    if (/^\s*\|/.test(line)) {
      const cells = line.split('|').slice(1).map((c) => c.trim());
      body = /^\d*$/.test(cells[0]) ? cells[1] ?? '' : cells[0];
    }
    const m = opening.exec(body);
    if (m) ids.push(...m[1].match(new RegExp(SCENARIO, 'g')));
  }
  return [...new Set(ids)];
}

// pass / fail / … as a line of qa-report.md gives it for `id`: the table cell that opens with a
// result, else the first result word after the id.
const RESULT_WORD = /không đạt|chưa đạt|chưa kiểm|\b(?:pass(?:ed)?|fail(?:ed)?|not tested|cannot verify)\b|đạt/i;
const FAILED = /^(?:không đạt|chưa đạt|fail)/i;
function resultIn(line, id) {
  const cell = /^\s*\|/.test(line) && line.split('|').map((c) => c.replace(/^[^\p{L}]+/u, '')).find((c) => RESULT_WORD.exec(c)?.index === 0);
  const text = cell || line.slice(line.search(tcPattern(id)) + id.length);
  return RESULT_WORD.exec(text)?.[0] ?? null;
}

// The owner's decisions on this ticket: every answered question of an agent's file
// (proposal-Q1, ba-Q2, architecture-Q1, feedback-1-Q1, …), whoever answered it. Start,
// approval and free Q&A questions are not decisions about what the code does.
export function decisionIds(work) {
  return readLog(work).filter((e) => e.answer !== null && /^[a-z][\w-]*-Q\d+$/i.test(e.id)).map((e) => e.id);
}
const cites = (text, id) => new RegExp(`(?<![\\w-])${id.replace(/[-]/g, '\\-')}(?!\\d)`, 'i').test(text);
// The decisions a file names nowhere: each must be checked by a scenario, or listed under
// "Decisions without a scenario" with why.
// A decision checked in an earlier part of the ticket (history/part-<n>/) needs no new scenario.
export function uncoveredDecisions(work, text) {
  const hist = join(work, 'history');
  const earlier = existsSync(hist) ? readdirSync(hist).filter((d) => /^part-\d+$/.test(d)).map((d) => read(work, `history/${d}/test-scenarios.md`) ?? '').join('\n') : '';
  return decisionIds(work).filter((id) => !cites(text, id) && !cites(earlier, id));
}

// The project's traps (pitfalls.md): each judged in "## Pitfalls checked" of architecture.md (when
// the technical design ran) or of the brief, and each that applies named by a scenario (`Pitfall: P<n>`)
// or listed under "Pitfalls without a scenario" with a file:line reason.
function pitfallProblems(work, scenarios, dataDir) {
  if (!dataDir) return [];
  let project;
  try { project = readState(work)?.project; } catch { return []; }
  const pf = project ? read(join(dataDir, 'projects', project), 'pitfalls.md') : null;
  if (!pf?.trim()) return [];
  const where = read(work, 'architecture.md') !== null ? 'architecture.md' : 'ticket-brief.md';
  const { missing, applies } = pitfallsChecked(pf, read(work, where) ?? '');
  const out = missing.map((i) => `${where} has no "Pitfalls checked" line for P${i} of pitfalls.md (\`- P${i} · applies — handled by … | does not apply — <why>\`)`);
  const without = (/^#{1,6}[^\n]*pitfalls without a scenario[^\n]*\n([\s\S]*?)(?=^#{1,6}\s|$(?![\s\S]))/im.exec(scenarios) ?? [])[1] ?? '';
  for (const i of applies) {
    const named = new RegExp(`\\bPitfall:\\s*[^\\n]*\\bP${i}\\b`, 'i').test(scenarios) || (new RegExp(`\\bP${i}\\b`).test(without) && FILE_REF.test(without));
    if (!named) out.push(`pitfall P${i} applies to this ticket but no scenario names it (\`Pitfall: P${i}\`), and it is not under "Pitfalls without a scenario" with a file:line reason`);
  }
  return out;
}

const CHECKS = {
  // A review without a ticket: every item the script found has a verdict.
  'review-branch'(work, p) {
    const checks = needFile(work, 'checks.md', p);
    const review = needFile(work, 'review.md', p);
    if (!checks || !review) return;
    const verdicts = (section(review, /script checks/) ?? '').split(/\r?\n/);
    for (const id of checkIds(checks)) {
      if (!verdicts.some((l) => new RegExp(`^\\s*(?:[-*+]|\\|)\\s*\\**${id}\\b\\**\\s*[·:|—-]\\s*\\S`).test(l))) p.push(`${id} has no verdict under "## Script checks" in review.md (\`- ${id} · finding <n> | not a problem: <why>\`)`);
    }
    if (tableRows(read(work, 'reach.md') ?? '').length > 1 && !heading(review, /used outside the diff/)) p.push('review.md has no "Used outside the diff" table: judge each row of reach.md');
    const findings = section(review, /findings/) ?? '';
    for (const l of findings.split(/\r?\n/).filter((x) => /^\s*(?:[-*+]|\d+[.)]|\|)/.test(x) && /\b(critical|important|minor)\b/i.test(x))) {
      if (!/\bwho\s*:\s*(dev|qa|owner)\b/i.test(l)) p.push(`review.md: finding without "who: dev | qa | owner": ${l.trim().slice(0, 100)}`);
    }
  },
  analysis(work, p, warnings, root, _base, dataDir) {
    const impact = needFile(work, 'trace/impact.md', p);
    if (impact) {
      for (const [name, re] of [['Change points', /change points/], ['What else this could break', /what else this could break/], ['Already in the system', /already in the system/], ['Checked and rejected', /checked and rejected/], ['Not scanned', /not scanned/]]) {
        if (!heading(impact, re)) p.push(`trace/impact.md has no "${name}" section (write "none" when empty)`);
      }
      for (const row of tableRows(impact).filter((r) => MUST.test(r))) {
        if (!FILE_REF.test(row)) p.push(`must-patch row without a file:line link: ${row.trim().slice(0, 100)}`);
      }
      unaccounted(work, impact).forEach((x) => p.push(x));
      missingRequired(work, impact).forEach((x) => p.push(x));
      invariantProblems(impact, p);
      p.push(...unansweredCuts(work, impact), ...unopenedCallers(work, impact), ...untaggedPlaces(impact));
      // The project's own system description is read before any search (project.md → systemDocsDir).
      if (root && dataDir) {
        try {
          const docs = projectConfig(dataDir, readState(work).project).project?.systemDocsDir;
          if (docs && existsSync(join(root, String(docs))) && !heading(impact, /system description read/)) p.push(`trace/impact.md has no "System description read" section: read the file of ${docs} that matches this ticket before any search (\`- <file> — <what it says about this flow>\`, or \`- none matches — <why>\`)`);
        } catch { /* no state or project */ }
      }
    }
    const ba = needFile(work, 'ba.md', p);
    if (ba) {
      if (!/screen design needed/i.test(ba)) p.push('ba.md does not say whether screen design is needed');
      if (!/ticket kind/i.test(ba)) p.push('ba.md does not give the ticket kind (bug / change / feature)');
      if (!/fast path/i.test(ba)) p.push('ba.md does not say whether the short path is eligible (Fast path: eligible / not eligible, with why)');
      if (foundBeyondMissing(work, ba)) p.push('ba.md has no "Found beyond the list" section (what the same need implies that the approved proposal did not list; write "none" when empty)');
      for (const l of foundBeyondItems(ba).noId) p.push(`ba.md → "Found beyond the list": start the line with B<n> · (B1, B2 …) so the final report can name it: ${l}`);
      const unchecked = factsUnchecked(work, ba);
      if (unchecked.length) p.push(`ba.md has no "Proposal facts checked" line for ${unchecked.join(', ')} (an assumption of the approved proposal is a fact to check against the code and data, not a decision: \`A<n> · confirmed | wrong | cannot tell · evidence\`)`);
      const open = unweighedItems(work, ba);
      if (open.length) p.push(`ba.md → "Proposal" has no verdict (kept / changed / question) for ${open.join(', ')} of the proposal the owner approved`);
      p.push(...impactGroupProblems(ba), ...separationProblems(ba), ...capped(ownerWordProblems(work, 'ba.md'), 'developer words in ba.md (run nqt.mjs owner-words)'));
      for (const id of questionsWithoutExample(ba)) warnings.push(`ba.md → ${id} has no example (a short real story: a date, a person by role, what happens in what order, what the system shows)`);
      for (const f of factStatus(work).open) p.push(`${f.id} of ba.md → "Need from tracer" has no answer in trace/facts.md: ${f.text.slice(0, 160)} — send it to nqt:code-tracer (TASK=facts), not back to the BA`);
    }
  },
  brief(work, p) {
    const brief = needFile(work, 'ticket-brief.md', p);
    if (!brief) return;
    if (!criteriaIds(brief).length) p.push('ticket-brief.md has no acceptance criteria TC1…TCn');
    const cp = section(brief, /change points/);
    if (cp === null) p.push('ticket-brief.md has no Change points section');
    else for (const row of tableRows(cp).slice(1)) {
      if (!CATEGORY.test(row)) p.push(`change point without a category (must patch / do not touch / re-check): ${row.trim().slice(0, 100)}`);
      else if (MUST.test(row) && !changePointFiles(row, MUST).length) p.push(`must-patch change point without its file (the plan check cannot follow it): ${row.trim().slice(0, 100)}`);
    }
    const open = section(brief, /open questions/);
    if (open && open.split(/\r?\n/).some((l) => /^\s*[-*\d]/.test(l) && !/\b(none|n\/a)\b|không có/i.test(l))) p.push('ticket-brief.md still has open questions');
    p.push(...briefAgainstProposal(work, brief).problems, ...ownerLabelled(work, brief), ...assumedAsOwnerInBrief(brief), ...capped(unweighedDecisions(work), 'unweighed decisions'), ...assumedAsOwner(work));
  },
  'test-design'(work, p, warnings, _root, _base, dataDir) {
    const scenarios = needFile(work, 'test-scenarios.md', p);
    const brief = read(work, 'ticket-brief.md') ?? '';
    if (!scenarios) return;
    for (const id of criteriaIds(brief)) if (!tcPattern(id).test(scenarios)) p.push(`${id} has no test scenario`);
    if (/ticket kind[^\n]*\bbug\b/i.test(read(work, 'ba.md') ?? '') && !scenarioIds(scenarios).some((id) => /^P\d/.test(id))) p.push('bug ticket without a reproduction scenario P1 (prove the bug before the fix)');
    for (const id of uncoveredDecisions(work, scenarios)) p.push(`decision ${id} is named in no scenario: cite ${id} in the scenario that checks it, or list it under "Decisions without a scenario" with why`);
    p.push(...pitfallProblems(work, scenarios, dataDir));
    scenarioCheck(work, scenarios, p);
    stateProblems(work, scenarios, p);
    const sc = scenarioProblems(scenarios, { baText: read(work, 'ba.md') ?? '', briefText: brief });
    p.push(...capped(sc.problems, 'scenario problems'));
    warnings.push(...sc.warnings);
  },
  implement(work, p, warnings, root, base, dataDir) {
    const notes = needFile(work, 'implementation-notes.md', p);
    // With the project folder known: the change is committed and nothing is left in the working tree.
    if (root) {
      const c = commitProblems({ root, base });
      p.push(...c.problems);
      warnings.push(...c.warnings);
      p.push(...onBaseBranch(work, root, dataDir));
    }
    // A bug handled because the request needs it must name the requirement it protects, so "fixed on the way" cannot pass as this.
    for (const l of (sectionOf(notes ?? '', 'Handled because the request needs it') ?? '').split(/\r?\n/).filter((x) => /^\s*[-*]\s+\S/.test(x) && !/^\s*[-*]\s*(none|không có)\.?\s*$/i.test(x))) {
      if (!/\b(TC|G|R|X|M)\d+\b/.test(l)) p.push(`implementation-notes.md → "Handled because the request needs it": name the requirement (TC<n> or G<n>) that would be wrong otherwise: ${l.trim().slice(0, 100)}`);
    }
    // A bug is fixed after its cause is known: ranked hypotheses, each tested, come first.
    if (notes && /ticket kind[^\n]*\bbug\b/i.test(read(work, 'ba.md') ?? '') && !/hypothes[ei]s/i.test(notes)) {
      p.push('bug ticket without a "Hypotheses" section in implementation-notes.md (3–5 ranked, testable causes and what each test showed)');
    }
  },
  // The questions for someone else: every question the owner could not decide has its
  // own reply line, so the answers can be pasted back and recorded.
  questionnaire(work, p) {
    const q = needFile(work, 'questionnaire.md', p);
    if (!q) return;
    const ids = [...new Set([...q.matchAll(/\bQ(\d+)\b/g)].map((m) => m[1]))];
    if (!ids.length) return void p.push('questionnaire.md has no questions (Q1, Q2…)');
    const replies = q.slice(Math.max(0, q.search(/^#{1,6}[^\n]*repl(y|ies)/im)));
    if (!/^#{1,6}[^\n]*repl(y|ies)/im.test(q)) p.push('questionnaire.md has no "Replies" block to paste the answers back into');
    for (const id of ids) if (!new RegExp(`^\\s*Q${id}\\s*:`, 'm').test(replies)) p.push(`Q${id} has no reply line ("Q${id}:") in the Replies block`);
  },
  review(work, p, warnings, root, base, dataDir) {
    const review = needFile(work, 'review.md', p);
    if (review && !/critical|important|minor|no findings/i.test(review)) p.push('review.md has no severity for its findings (or "no findings")');
    if (review) {
      // Each finding names who fixes it, so the next step follows from it.
      const findings = section(review, /findings/) ?? '';
      for (const l of findings.split(/\r?\n/).filter((x) => /^\s*(?:[-*+]|\d+[.)]|\|)/.test(x) && /\b(critical|important|minor)\b/i.test(x))) {
        if (/\b(critical|important)\b/i.test(l) && /\bwho\s*:\s*dev\b/i.test(l) && !/\bF\d+\b/.test(l)) p.push(`review.md: finding for dev without an id F<n> (\`- F1 · important · who: dev · …\`): ${l.trim().slice(0, 100)}`);
        if (!/\bwho\s*:\s*(dev|qa|owner)\b/i.test(l)) p.push(`review.md: finding without "who: dev | qa | owner": ${l.trim().slice(0, 100)}`);
      }
      invariantVerdicts(work, review, p);
      // Kept apart from review.md, which a second review rewrites without the fixed ones.
      const mine = findings.split(/\r?\n/).filter((l) => /\b(critical|important)\b/i.test(l) && /\bwho\s*:\s*dev\b/i.test(l)).flatMap((l) => /\bF\d+\b/.exec(l) ?? []);
      if (mine.length) {
        let before = [];
        try { before = JSON.parse(read(work, 'review/findings.json') ?? '[]'); } catch { /* start again */ }
        mkdirSync(join(work, 'review'), { recursive: true });
        writeFileSync(join(work, 'review', 'findings.json'), JSON.stringify([...new Set([...before, ...mine])]));
      }
      // What the diff changes and is used elsewhere (nqt.mjs diff-reach) is judged use by use.
      if (tableRows(read(work, 'review/reach.md') ?? '').length > 1 && !heading(review, /used outside the diff/)) p.push('review.md has no "Used outside the diff" table: judge each row of review/reach.md (compatible | broken | not sure, and the regression scenario that covers it or "missing")');
      // Every criterion points to the lines that meet it, or says it is not seen met.
      const sat = section(review, /ticket satisfied/);
      for (const id of criteriaIds(read(work, 'ticket-brief.md') ?? '')) {
        const line = (sat ?? '').split(/\r?\n/).find((l) => tcPattern(id).test(l));
        if (!line) p.push(`${id} has no line under "Ticket satisfied" in review.md (\`- ${id} · <file:line> | not seen met\`)`);
        else if (!FILE_REF.test(line) && !/not seen met|chưa thấy/i.test(line)) p.push(`review.md → "Ticket satisfied": ${id} names neither the lines that meet it nor "not seen met"`);
      }
    }
    // With the project folder known: a critical or important finding must be about what this change touched.
    if (review && root) warnings.push(...outsideTheChange({ reviewText: review, root, base }));
    // Files the project wants with every ticket (project.md → deliverables) that dev writes.
    if (root && dataDir) {
      try {
        const s = readState(work);
        const fm = projectConfig(dataDir, s.project).project ?? {};
        // The reviewer cannot write it: once review.md names it (a finding with who: dev), it goes to dev and only warns here.
        for (const f of missingDeliverables(root, deliverablesFor(fm, s.ticket).filter((d) => d.who === 'dev'))) {
          if (review && review.includes(f)) warnings.push(`deliverable ${f} is still missing: dev writes it (the review's finding)`);
          else p.push(`deliverable ${f} is missing (project.md → deliverables) and review.md does not report it: add a finding with who: dev`);
        }
      } catch { /* no state or project: nothing to check */ }
    }
  },
  // The spec-check of the brief: a verdict, or the questions it raised.
  checklist(work, p) {
    const t = needFile(work, 'spec-check.md', p);
    if (!t) return;
    const verdict = /^[^\w\n]*verdict[^\w\n]*:[^\w\n]*([^\n]*)/im.exec(t);
    const asked = new Set([...t.matchAll(/^\s*(?:[-*+|]|\d+[.)]|#{1,6})\s*[*`]*(Q\d+)\b/gm)].map((m) => m[1])).size;
    if (/^complete\b/i.test(verdict?.[1] ?? '')) return;
    if (!asked) return void p.push('spec-check.md has no verdict (write "Verdict: complete" or the questions)');
    const said = Number(/\((\d+)\)/.exec(verdict?.[1] ?? '')?.[1] ?? asked);
    if (said > asked) p.push(`spec-check.md announces ${said} questions but writes ${asked}`);
  },
  converge(work, p, warnings) {
    lockProblems(work, p);
    unanswered(work, p);
    // A test row a scenario changed must be put back: the ledger of qc says which are not.
    for (const l of (read(work, 'qa/ledger.md') ?? '').split(/\r?\n/)) if (/^\s*[-*]\s+\S/.test(l) && !/\[restored\]/i.test(l)) p.push(`qa/ledger.md: a test row was changed and not put back: ${l.trim().slice(0, 120)}`);
    const report = needFile(work, 'qa-report.md', p);
    if (!report) return;
    // A scenario named in the Spec to code table is not a result of that scenario.
    const toCode = section(report, /spec[\s_-]*to[\s_-]*code/) ?? '';
    const lines = report.replace(toCode, () => '').split(/\r?\n/);
    const criteria = criteriaIds(read(work, 'ticket-brief.md') ?? '');
    const failing = [];
    for (const id of new Set([...criteria, ...scenarioIds(read(work, 'test-scenarios.md') ?? '')])) {
      const hit = lines.filter((l) => tcPattern(id).test(l));
      const result = hit.find((l) => RESULT.test(l));
      if (!hit.length) p.push(`${id} is not in qa-report.md`);
      else if (!result) p.push(`${id} has no result (pass / fail / not tested) in qa-report.md`);
      else if (FAILED.test(resultIn(result, id) ?? '')) failing.push(id);
    }
    const notFound = criteria.filter((id) => toCode.split(/\r?\n/).some((l) => tcPattern(id).test(l) && /not found|không tìm thấy/i.test(l)));
    // Allowed (the rounds may end at their limit), but never unseen.
    if (failing.length || notFound.length) warnings.push(`failing: ${failing.join(', ') || 'none'}; not found in the code: ${notFound.join(', ') || 'none'} — go on only when the round limit was reached and it was decided to stop; they go first in the final report`);
    if (!heading(report, /spec[\s_-]*to[\s_-]*code/)) p.push("qa-report.md has no \"Spec to code\" table (each TC → where it is implemented → its scenarios' results)");
    if (!heading(report, /test data/)) p.push('qa-report.md has no "Test data" section (created / removed, or "none")');
    const scenText = read(work, 'test-scenarios.md') ?? '';
    p.push(...countsMismatch(work, scenText, report));
    pictureProblems(work, scenText, report, p, warnings);
    let ui = null;
    try { ui = JSON.parse((read(work, 'ui/report.json') ?? '').replace(/^\uFEFF/, '')); } catch { /* none, or unreadable: the summary says so */ }
    p.push(...rewrittenScreens(work, [].concat(ui?.screens ?? [])));
    for (const s of [].concat(ui?.screens ?? [])) if (s?.notChecked) warnings.push(`the UI check did not check ${s.url}: ${s.notChecked} — log in and run it again, or the final report says this screen was not checked`);
    const v = qcVerdict({ scenarios: scenText, report, baText: read(work, 'ba.md') ?? '' });
    const said = VERDICT_LINE.exec(report.split(/\r?\n/).slice(0, 8).join('\n'))?.[1]?.toUpperCase();
    if (said !== v.verdict) p.push(`qa-report.md must open with "Verdict: ${v.verdict}" (from nqt.mjs qc-verdict${v.reasons.length ? `: ${v.reasons.join('; ')}` : ''})${said ? `, not ${said}` : ''}`);
    // A step qc did another way (renamed label, moved menu) goes back to qa for the scenario text.
    const forQa = section(report, /for qa/) ?? '';
    for (const m of report.matchAll(/^\s*[-*+]?\s*[*_]*adjusted[*_]*\s*:\s*([A-Z]+\d+[a-z]?)\s+step\s+(\d+)/gim)) {
      if (!new RegExp(`\\b${m[1]}\\b[^\\n]*\\bstep\\s+${m[2]}\\b`, 'i').test(forQa)) p.push(`${m[1]} step ${m[2]} was adjusted while running: list it under "## For qa" so the scenario text is corrected (through approval and lock-tests)`);
    }
    const bugs = bugLines(report);
    for (const [id, r] of Object.entries(scenarioResults(scenText, report))) if (r === 'fail' && !bugs.some((b) => b.scenario === id)) p.push(`${id} failed but has no bug line (\`- B<n> · ${id} · step <k> · Critical|High|Medium|Low · Suspected: system|requirement|test · what\`)`);
    const hist = join(work, 'history');
    const prev = existsSync(hist) ? readdirSync(hist).filter((d) => /^\d+$/.test(d)).sort((a, b) => b - a).map((d) => read(work, `history/${d}/qa-report.md`)).find(Boolean) : null;
    if (prev) p.push(...bugIdProblems(report, prev));
    for (const f of ['qa-report.md', 'summary/test-results.md']) {
      const text = read(work, f) ?? '';
      const dir = join(work, f, '..');
      for (const m of text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) {
        if (/^[a-z]+:/i.test(m[1])) continue;
        if (!existsSync(join(dir, safeDecode(m[1])))) p.push(`${f} shows the picture ${m[1]}, which does not exist`);
      }
    }
  },
  report(work, p, warnings, root, base) {
    p.push(...capped(unweighedDecisions(work), 'unweighed decisions'), ...assumedAsOwner(work));
    p.push(...capped(claimedChoices(work, read(work, 'final-report.md') ?? ''), 'claims about the owner'));
    const finalText = read(work, 'final-report.md') ?? '';
    for (const id of foundBeyondItems(read(work, 'ba.md') ?? '').ids) if (finalText && !new RegExp(`(^|[^\\w-])${id}(?![\\w-])`).test(finalText)) p.push(`${id} of ba.md → "Found beyond the list" is named nowhere in final-report.md: name it once — under what changed when this ticket dealt with it, else in its bullet under "Already in the system" (tag [same need] when it follows from the same need)`);
    warnings.push(...capped(ownerWordProblems(work, 'final-report.md'), 'developer words in final-report.md'));
    if (finalText && !finalText.includes(APPENDIX.START)) p.push('final-report.md has no appendix: run `nqt.mjs report-embed "WORK" --root "PROJECT_ROOT"` (every question and answer, the result of every test case and the technical facts, in this one file)');
    if (finalText) {
      const un = unnamedInReport(work, finalText);
      for (const id of un.must) p.push(`final-report.md does not name ${id}, a decision that needs the owner's review (red line, differs from the proposal, or changed): see summary/review-guide.md`);
      for (const id of un.should) warnings.push(`final-report.md does not name ${id}, decided automatically with low or medium confidence (summary/review-guide.md)`);
      if (!/^#{1,6}[^\n]*technical notes/im.test(finalText)) p.push('final-report.md has no "Technical notes" section (functions and logic changed, database and routes, configuration): start from summary/technical-facts.md');
      else if (root) {
        const t = technicalFacts(root, base);
        const named = (x) => finalText.includes(x.split('/').pop());
        for (const d of t.db) if (!named(d.file)) p.push(`final-report.md "Technical notes" does not mention the database file ${d.file}: say which table or column it adds or changes`);
        for (const r of t.routes) if (!finalText.includes(r.split(' — ')[0].split(' ')[1] || '\u0000')) warnings.push(`final-report.md does not mention the route ${r.split(' — ')[0]}`);
      }
    }
    for (const f of factStatus(work).unsettled) warnings.push(`${f.id} could not be settled in the analysis: ${f.text.slice(0, 160)} — final-report.md must name it under what was not checked`);
    for (const id of missingAnswers(work)) p.push(`${id} was asked but has no answer in summary/qa-log.md`);
    const reportText = read(work, 'final-report.md') ?? '';
    for (const id of unreportedSeen(work, reportText)) warnings.push(`${id} of the proposal's "Seen nearby" is named nowhere in final-report.md: put it under "Already in the system" as [same need], or say what became of it`);
    // Decided after the scenarios were written (a divergence, a feedback round): say how it was checked.
    const checked = `${read(work, 'test-scenarios.md') ?? ''}\n${read(work, 'qa-report.md') ?? ''}\n${read(work, 'final-report.md') ?? ''}`;
    for (const id of uncoveredDecisions(work, checked)) warnings.push(`decision ${id} is named in no scenario, in qa-report.md nor in final-report.md: the final report must say how it was checked (or that it was not)`);
    lockProblems(work, p);
    const results = read(work, 'summary/test-results.md') ?? '';
    for (const id of criteriaIds(read(work, 'ticket-brief.md') ?? '')) if (!tcPattern(id).test(results)) p.push(`summary/test-results.md does not mention ${id}`);
  },
  'final-checks'(work, p, _warnings, root) {
    p.push(...finalCheckProblems(work, root));
  },
};

export const CHECKED_STEPS = Object.keys(CHECKS);

// Work files whose evidence links are checked against the project, per step.
const LINK_FILES = {
  analysis: ['trace/impact.md', 'ba.md', 'trace/facts.md'],
  brief: ['ticket-brief.md'],
  review: ['review.md'],
  converge: ['qa-report.md', 'summary/test-results.md'],
};

// With `root` (the project folder) the evidence links in the step's files are checked too.
export function checkWork(work, step, { root, base, dataDir } = {}) {
  const check = CHECKS[step];
  if (!check) throw new Error(`no check for step "${step}" (have: ${CHECKED_STEPS.join(', ')})`);
  const problems = [];
  const warnings = [];
  check(work, problems, warnings, root, base, dataDir);
  if (root && LINK_FILES[step]) problems.push(...checkLinks({ work, root, files: LINK_FILES[step] }));
  return { step, problems, warnings };
}
