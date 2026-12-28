import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { criteriaIds, changePointFiles, MUST, FORBID, tcPattern } from './plancheck.mjs';
import { checkLinks } from './links.mjs';
import { lockStatus } from './testlock.mjs';
import { missingAnswers, readLog } from './qalog.mjs';
import { finalCheckProblems } from './finalchecks.mjs';
import { briefAgainstProposal, foundBeyondItems, foundBeyondMissing, sectionOf, factsUnchecked, unreportedSeen, unweighedItems } from './proposal.mjs';
import { factStatus } from './facts.mjs';
import { commitProblems } from './commits.mjs';
import { outsideTheChange } from './reviewscope.mjs';
import { APPENDIX, technicalFacts, unnamedInReport } from './reviewguide.mjs';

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

function lockProblems(work, p) {
  const { locked, intact } = lockStatus(work);
  if (!locked) p.push('test-scenarios.md is not locked yet (run lock-tests after the owner approves it)');
  else if (!intact) p.push('test-scenarios.md changed after it was locked: changes go through qa and a new approval, then lock-tests');
}

// The scenarios test-scenarios.md defines: an id that opens a line, a list item or a table row,
// or the first id in a heading. Ids only mentioned in the text (or a room "P205") do not count.
const SCENARIO = '(?:TC\\d+|[PXR]\\d{1,2})[a-z]?\\b';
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

const CHECKS = {
  analysis(work, p) {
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
    p.push(...briefAgainstProposal(work, brief).problems);
  },
  'test-design'(work, p) {
    const scenarios = needFile(work, 'test-scenarios.md', p);
    const brief = read(work, 'ticket-brief.md') ?? '';
    if (!scenarios) return;
    for (const id of criteriaIds(brief)) if (!tcPattern(id).test(scenarios)) p.push(`${id} has no test scenario`);
    if (/ticket kind[^\n]*\bbug\b/i.test(read(work, 'ba.md') ?? '') && !/\bP\d+\b/.test(scenarios)) p.push('bug ticket without a reproduction scenario P1 (prove the bug before the fix)');
    for (const id of uncoveredDecisions(work, scenarios)) p.push(`decision ${id} is named in no scenario: cite ${id} in the scenario that checks it, or list it under "Decisions without a scenario" with why`);
  },
  implement(work, p, warnings, root, base) {
    const notes = needFile(work, 'implementation-notes.md', p);
    // With the project folder known: the change is committed and nothing is left in the working tree.
    if (root) {
      const c = commitProblems({ root, base });
      p.push(...c.problems);
      warnings.push(...c.warnings);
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
  review(work, p, warnings, root, base) {
    const review = needFile(work, 'review.md', p);
    if (review && !/critical|important|minor|no findings/i.test(review)) p.push('review.md has no severity for its findings (or "no findings")');
    // With the project folder known: a critical or important finding must be about what this change touched.
    if (review && root) warnings.push(...outsideTheChange({ reviewText: review, root, base }));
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
  },
  report(work, p, warnings, root, base) {
    const finalText = read(work, 'final-report.md') ?? '';
    for (const id of foundBeyondItems(read(work, 'ba.md') ?? '').ids) if (finalText && !new RegExp(`(^|[^\\w-])${id}(?![\\w-])`).test(finalText)) p.push(`${id} of ba.md → "Found beyond the list" is named nowhere in final-report.md: put it under "Already in the system" (tag [same need] when it follows from the same need), or say what became of it`);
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
export function checkWork(work, step, { root, base } = {}) {
  const check = CHECKS[step];
  if (!check) throw new Error(`no check for step "${step}" (have: ${CHECKED_STEPS.join(', ')})`);
  const problems = [];
  const warnings = [];
  check(work, problems, warnings, root, base);
  if (root && LINK_FILES[step]) problems.push(...checkLinks({ work, root, files: LINK_FILES[step] }));
  return { step, problems, warnings };
}
