import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BA_SECTIONS } from '../helpers/ba.mjs';
import { tmp } from '../helpers/tmp.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';
import { findSilenced } from '../../plugin/scripts/lib/silenced.mjs';
import { newState } from '../../plugin/scripts/lib/state.mjs';
import { lockTests } from '../../plugin/scripts/lib/testlock.mjs';
import { logQuestion, logAnswer } from '../../plugin/scripts/lib/qalog.mjs';
import { planCheck } from '../../plugin/scripts/lib/plancheck.mjs';

const SPEC_TO_CODE = "qa-report.md has no \"Spec to code\" table (each TC → where it is implemented → its scenarios' results)";
function work(files) {
  const d = tmp();
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(d, f, '..'), { recursive: true });
    writeFileSync(join(d, f), text);
  }
  return d;
}

const brief = [
  '# Ticket brief', '## Acceptance criteria', '- TC1: saves', '- TC2: shows the code',
  '## Điểm cần thay đổi (Change points)', '| place | category |', '|---|---|',
  '| Students `api/src/students/students.service.ts:30` | must-patch |', '| Attendance page | must patch |', '| Invoice | Không đổi |',
  '## Open questions', '- none',
].join('\n');

test('check-work brief: categories, files of must-patch rows, open questions', () => {
  const r = checkWork(work({ 'ticket-brief.md': brief }), 'brief');
  assert.equal(r.problems.length, 2);
  assert.match(r.problems[0], /without its file.*Attendance/);
  assert.match(r.problems[1], /without a category.*Invoice/);
  const open = checkWork(work({ 'ticket-brief.md': brief.replace('- none', '- Q4: should invoices change?') }), 'brief');
  assert.ok(open.problems.some((p) => /open questions/.test(p)));
});

test('check-work analysis: required impact sections in any language, ticket kind', () => {
  const impact = '## Điểm cần thay đổi (Change points)\n| a `x.ts:1` | must patch |\n## What else this could break\nnone\n## Already in the system\nnone\n## Invariants\nnone\n## State changes\nnone\n';
  const r = checkWork(work({ 'trace/impact.md': impact, 'ba.md': 'Screen design needed: no' + BA_SECTIONS }), 'analysis');
  assert.deepEqual(r.problems, [
    'trace/impact.md has no "Checked and rejected" section (write "none" when empty)',
    'trace/impact.md has no "Not scanned" section (write "none" when empty)',
    'ba.md does not give the ticket kind (bug / change / feature)',
    'ba.md does not say whether the short path is eligible (Fast path: eligible / not eligible, with why)',
  ]);
});

test('check-work test-design and converge: every criterion covered (TC1a counts for TC1), bug reproduction, results, test data', () => {
  const d = work({
    'ticket-brief.md': brief,
    'ba.md': 'Ticket kind: bug',
    'state.json': JSON.stringify(newState('p', '1')),
    'test-scenarios.md': 'TC1a … Verify by api\nPriority: P1\nData check: ok\nTC2 … Verify by browser\nPriority: P1\nData check: ok',
    'scenario-check.md': '- TC1a · asked\n- TC2 · asked',
    'qa-report.md': 'Verdict: NOT ENOUGH CONFIDENCE\n| TC1a | pass |\n| TC2 | shown |\n',
  });
  assert.deepEqual(checkWork(d, 'test-design').problems, ['bug ticket without a reproduction scenario P1 (prove the bug before the fix)']);
  lockTests(d);
  assert.deepEqual(checkWork(d, 'converge').problems, ['TC2 has no result (pass / fail / not tested) in qa-report.md', SPEC_TO_CODE, 'qa-report.md has no "Test data" section (created / removed, or "none")']);
  assert.throws(() => checkWork(d, 'nope'), /no check for step/);
});

test('findSilenced lists added lines that switch checks off, with their new line numbers', () => {
  const diff = [
    '+++ b/web/src/App.tsx', '@@ -10,0 +11,3 @@',
    '+  // eslint-disable-next-line no-console', '+  const x = data as any;', '+  return x;',
    '+++ b/api/Svc.cs', '@@ -5 +5,2 @@', '-old', '+    try { Run(); } catch { }', '+    #pragma warning disable CS0168',
    '+++ b/api/test/a.test.ts', '@@ -1 +1 @@', '+it.skip("saves", () => {});',
  ].join('\n');
  const r = findSilenced(diff);
  assert.deepEqual(r.map((h) => `${h.file}:${h.line} ${h.kind}`), [
    'web/src/App.tsx:11 lint rule turned off', 'web/src/App.tsx:12 type escape to any',
    'api/Svc.cs:5 error swallowed (empty catch)', 'api/Svc.cs:6 .NET warning or test disabled',
    'api/test/a.test.ts:1 test skipped or focused',
  ]);
});

test('planCheck follows hyphenated labels and plain or bare file names', () => {
  const r = planCheck({ brief, plan: '### Task 1 (TC1, TC2)\nModify api/src/students/students.service.ts\n' });
  assert.equal(r.verdict, 'pass');
  const miss = planCheck({ brief: brief.replace('`api/src/students/students.service.ts:30`', '(ClassDetailPage.tsx:24)'), plan: '### Task 1 (TC1, TC2)\n' });
  assert.deepEqual(miss.missingMustPatch, ['ClassDetailPage.tsx']);
});

test('check-work analysis: every place the impact script reports is confirmed or rejected in impact.md', () => {
  const impact = [
    '## Change points', '| a `api/src/students/students.service.ts:30` | must patch |',
    '## What else this could break', 'none', '## Already in the system', 'none',
    '## Checked and rejected', '- classes.controller.ts: only lists classes',
    '## Not scanned', 'none', '## Invariants', 'none', '## State changes', 'none',
  ].join('\n');
  const json = JSON.stringify({ places: [
    { file: 'api/src/students/students.service.ts', certainty: 'confirmed-uses-column' },
    { file: 'api/src/classes/classes.controller.ts', certainty: 'confirmed-uses-column' },
    { file: 'api/src/fees/fees.controller.ts', certainty: 'related-through-table' },
    { file: 'api/prisma/seed.mjs', certainty: 'confirmed-uses-column' },
    { file: 'api/src/students/students.service.spec.ts', certainty: 'confirmed-uses-column' },
  ] });
  const d = work({ 'trace/impact.md': impact, 'trace/impact.json': json, 'ba.md': 'Screen design needed: no\nTicket kind: change\nFast path: not eligible' + BA_SECTIONS });
  const r = checkWork(d, 'analysis');
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /^api\/src\/fees\/fees\.controller\.ts \(related-through-table\) .*neither confirms nor rules it out/);
});

test('check-work implement: a bug ticket needs ranked hypotheses in the implementation notes', () => {
  const bug = work({ 'ba.md': 'Ticket kind: bug', 'implementation-notes.md': '## Tasks\n- fixed the total' });
  assert.deepEqual(checkWork(bug, 'implement').problems, ['bug ticket without a "Hypotheses" section in implementation-notes.md (3–5 ranked, testable causes and what each test showed)']);
  const ok = work({ 'ba.md': 'Ticket kind: bug', 'implementation-notes.md': '## Hypotheses\n1. the discount runs twice — rejected\n2. the date is read in UTC — confirmed\n## Tasks\n- fixed' });
  assert.deepEqual(checkWork(ok, 'implement').problems, []);
  const change = work({ 'ba.md': 'Ticket kind: change', 'implementation-notes.md': '## Tasks\n- done' });
  assert.deepEqual(checkWork(change, 'implement').problems, []);
});

test('check-work questionnaire: every question has its own reply line in a Replies block', () => {
  const good = work({ 'questionnaire.md': ['# Questions for the product owner', 'Summary…', '## Q3 · Excused absences', 'Options…', '## Q5 · Refunds', 'Options…', '## Replies', 'Q3:', 'Q5:'].join('\n') });
  assert.deepEqual(checkWork(good, 'questionnaire').problems, []);
  const bad = work({ 'questionnaire.md': ['## Q3 · Excused absences', '## Q5 · Refunds', '## Replies', 'Q3:'].join('\n') });
  assert.deepEqual(checkWork(bad, 'questionnaire').problems, ['Q5 has no reply line ("Q5:") in the Replies block']);
  const noBlock = work({ 'questionnaire.md': '## Q1 · Something\nOptions…' });
  assert.ok(checkWork(noBlock, 'questionnaire').problems.some((x) => /no "Replies" block/.test(x)));
  assert.deepEqual(checkWork(work({ 'questionnaire.md': 'Just prose.' }), 'questionnaire').problems, ['questionnaire.md has no questions (Q1, Q2…)']);
});

test('findSilenced also lists temporary debugging left in the change', () => {
  const diff = ['+++ b/api/svc.ts', '@@ -3,0 +4,3 @@', '+  console.log("[NQT-DEBUG-abc] total", total);', '+  debugger;', '+  return total;', '+++ b/api/Svc.cs', '@@ -1 +1 @@', '+    Debugger.Break();'].join('\n');
  assert.deepEqual(findSilenced(diff).map((h) => `${h.file}:${h.line} ${h.kind}`), [
    'api/svc.ts:4 temporary debug log left behind',
    'api/svc.ts:5 debugger statement left behind',
    'api/Svc.cs:1 debugger statement left behind',
  ]);
});

const BA_OK = 'Screen design needed: no\nTicket kind: change\nFast path: not eligible' + BA_SECTIONS;
const fullImpact = (extra = '') => [
  '## Change points', '| a `x.ts:1` | must patch |', '## What else this could break', 'none',
  '## Already in the system', 'none', '## Checked and rejected', extra || 'none', '## Not scanned', 'none', '## Invariants', 'none', '## State changes', 'none'].join('\n');
const relJson = (required, names = {}) => JSON.stringify({ required,
  related: Object.fromEntries(required.map((t) => [t, { names: names[t] ?? [t] }])) });

test('check-work analysis: a required related table missing from impact.md is reported', () => {
  const r = checkWork(work({ 'trace/impact.md': fullImpact(), 'trace/related.json': relJson(['order_items']), 'ba.md': BA_OK }), 'analysis');
  assert.ok(r.problems.some((p) => /^order_items is a required related table \(trace\/related\.json\)/.test(p)), r.problems.join('\n'));
});

test('check-work analysis: a table under Checked and rejected, or named by a code name, is accounted for', () => {
  const a = checkWork(work({ 'trace/impact.md': fullImpact('- order_items: only reads name'), 'trace/related.json': relJson(['order_items']), 'ba.md': BA_OK }), 'analysis');
  const b = checkWork(work({ 'trace/impact.md': fullImpact('- OrderItem: only reads name'), 'trace/related-orders.json': relJson(['order_items'], { order_items: ['order_items', 'OrderItem'] }), 'ba.md': BA_OK }), 'analysis');
  assert.deepEqual([a.problems, b.problems], [[], []]);
});

test('check-work analysis: whole words only, and an empty related.json means no check', () => {
  const c = checkWork(work({ 'trace/impact.md': fullImpact('- users: x'), 'trace/related.json': relJson(['user']), 'ba.md': BA_OK }), 'analysis');
  assert.ok(c.problems.some((p) => /^user is a required related table/.test(p)));
  const d = checkWork(work({ 'trace/impact.md': fullImpact(), 'trace/related.json': JSON.stringify({ required: [], related: {}, notes: ['schema unavailable (x)'] }), 'ba.md': BA_OK }), 'analysis');
  const e = checkWork(work({ 'trace/impact.md': fullImpact(), 'trace/related.json': '{not json', 'ba.md': BA_OK }), 'analysis');
  assert.deepEqual([d.problems, e.problems], [[], []]);
});

test('check-work analysis: more than six missing tables are summarised', () => {
  const many = ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8'];
  const r = checkWork(work({ 'trace/impact.md': fullImpact(), 'trace/related.json': relJson(many), 'ba.md': BA_OK }), 'analysis');
  assert.equal(r.problems.filter((p) => /is a required related table/.test(p)).length, 6);
  assert.ok(r.problems.includes('…and 2 more required related tables that impact.md does not mention'));
});


const GOOD_REPORT = 'Verdict: READY\n| TC1 | pass |\n| TC2 | pass |\n## Spec to code\n| TC1 | a.ts |\n## Test data\nnone\n';
const STATE = JSON.stringify(newState('p', '1'));
function lockedWork(extra = {}) {
  const d = work({ 'ticket-brief.md': brief, 'state.json': STATE, 'test-scenarios.md': 'TC1 a\nTC2 b\n', 'qa-report.md': GOOD_REPORT, ...extra });
  lockTests(d);
  return d;
}

test('check-work converge: lock gates', () => {
  const d = work({ 'ticket-brief.md': brief, 'state.json': STATE, 'test-scenarios.md': 'TC1 a\nTC2 b\n', 'qa-report.md': GOOD_REPORT });
  assert.deepEqual(checkWork(d, 'converge').problems, ['test-scenarios.md is not locked yet (run lock-tests after the owner approves it)']);
  lockTests(d);
  assert.deepEqual(checkWork(d, 'converge').problems, []);
  writeFileSync(join(d, 'test-scenarios.md'), 'TC1 a\nTC2 edited\n');
  assert.deepEqual(checkWork(d, 'converge').problems, ['test-scenarios.md changed after it was locked: changes go through qa and a new approval, then lock-tests']);
});

test('check-work converge: Spec to code table required', () => {
  const d = lockedWork({ 'qa-report.md': 'Verdict: READY\n| TC1 | pass |\n| TC2 | pass |\n## Test data\nnone\n' });
  assert.deepEqual(checkWork(d, 'converge').problems, [SPEC_TO_CODE]);
});

test('check-work report: unanswered question and missing TC in test-results', () => {
  const d = lockedWork({ 'summary/test-results.md': 'TC1 pass\n' });
  logQuestion(d, { id: 'ba-Q1', text: 'why', step: 'analysis' });
  assert.deepEqual(checkWork(d, 'report').problems, ['ba-Q1 was asked but has no answer in summary/qa-log.md', 'summary/test-results.md does not mention TC2']);
});

test('check-work checklist: verdict or question ids', () => {
  assert.deepEqual(checkWork(work({ 'spec-check.md': 'looks fine' }), 'checklist').problems, ['spec-check.md has no verdict (write "Verdict: complete" or the questions)']);
  assert.deepEqual(checkWork(work({ 'spec-check.md': 'Verdict: complete' }), 'checklist').problems, []);
  assert.deepEqual(checkWork(work({ 'spec-check.md': '- Q1 what about x?' }), 'checklist').problems, []);
});

test('check-work test-design: review mode accepts P1 as text without baseline files', () => {
  const state = JSON.stringify({ ...newState('p', '1'), flags: { testMode: 'review' } });
  const d = work({ 'ticket-brief.md': brief, 'ba.md': 'Ticket kind: bug', 'scenario-check.md': '- P1 · asked\n- TC1 · asked\n- TC2 · asked', 'state.json': state, 'test-scenarios.md': 'P1 reproduce by reading code\nPriority: P1\nData check: ok\nTC1 a\nPriority: P1\nData check: ok\nTC2 b\nPriority: P1\nData check: ok' });
  assert.deepEqual(checkWork(d, 'test-design').problems, []);
});

test('check-work test-design and report: every answered decision is named in a scenario or listed without one', () => {
  const d = work({ 'scenario-check.md': '- TC1 · asked', 'ticket-brief.md': '## Acceptance criteria\n- TC1: saves\n', 'test-scenarios.md': '### TC1 saves (Checks: proposal-Q1)\nPriority: P1\nData check: ok\n' });
  for (const id of ['proposal-Q1', 'proposal-Q10', 'architecture-Q1', 'start-1', 'approval-1']) {
    logQuestion(d, { id, text: 'x?' });
    logAnswer(d, { id, answer: 'yes', by: 'owner' });
  }
  logQuestion(d, { id: 'ba-Q3', text: 'still open?' });
  assert.deepEqual(checkWork(d, 'test-design').problems, [
    'decision proposal-Q10 is named in no scenario: cite proposal-Q10 in the scenario that checks it, or list it under "Decisions without a scenario" with why',
    'decision architecture-Q1 is named in no scenario: cite architecture-Q1 in the scenario that checks it, or list it under "Decisions without a scenario" with why',
  ]);
  writeFileSync(join(d, 'test-scenarios.md'), '### TC1 saves (Checks: proposal-Q1, architecture-Q1)\nPriority: P1\nData check: ok\n## Decisions without a scenario\n- proposal-Q10: only says what is not done\n');
  assert.deepEqual(checkWork(d, 'test-design').problems, []);
  logQuestion(d, { id: 'feedback-1-Q1', text: 'round?' });
  logAnswer(d, { id: 'feedback-1-Q1', answer: 'down', by: 'owner' });
  assert.ok(checkWork(d, 'report').warnings.some((w) => /decision feedback-1-Q1 is named in no scenario/.test(w)));
});
