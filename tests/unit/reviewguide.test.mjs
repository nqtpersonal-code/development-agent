import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmp } from '../helpers/tmp.mjs';
import { logQuestion, logAnswer } from '../../plugin/scripts/lib/qalog.mjs';
import { embedInReport, parsePoDecisions, reviewLevel, reviewGuide, unnamedInReport, technicalFacts, dbFacts } from '../../plugin/scripts/lib/reviewguide.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';

const put = (f, t) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, t); };
const PO = `# po\n\n### ba-Q1 · Late · [DIFFERS]\n**Decision**: late counts as present\n**Source**: common practice\n**Confidence**: medium\n**If you choose differently**: one session fewer\n\n### ba-Q2 · Case · \n**Decision**: same\n**Source**: seed\n**Confidence**: low\n**If you choose differently**: x\n\n### ba-Q3 · Sure · \n**Decision**: keep\n**Source**: ticket\n**Confidence**: high\n**If you choose differently**: y\n`;

function ticket() {
  const w = tmp();
  put(join(w, 'po-decisions.md'), PO);
  logQuestion(w, { id: 'start-1', text: 'Which system?\n  - GitLab\n  - GitHub', step: 'start' });
  logAnswer(w, { id: 'start-1', answer: 'GitLab', by: 'owner' });
  logQuestion(w, { id: 'ba-Q1', text: 'Late?\n  - counts as present\n  - ignored', step: 'analysis' });
  logAnswer(w, { id: 'ba-Q1', answer: 'present', by: 'product-owner', reason: 'common practice', differs: true });
  logQuestion(w, { id: 'ba-Q2', text: 'Case?', step: 'analysis' });
  logAnswer(w, { id: 'ba-Q2', answer: 'same', by: 'product-owner' });
  logQuestion(w, { id: 'ba-Q3', text: 'Keep?', step: 'analysis' });
  logAnswer(w, { id: 'ba-Q3', answer: 'keep', by: 'product-owner' });
  logQuestion(w, { id: 'approval-1', text: 'Red?', step: 'brief' });
  logAnswer(w, { id: 'approval-1', answer: 'approved', by: 'product-owner', redLine: true });
  return w;
}

test('po-decisions.md is read by id', () => {
  const p = parsePoDecisions(PO);
  assert.deepEqual(p['ba-Q1'].tags, ['DIFFERS']);
  assert.equal(p['ba-Q2'].confidence, 'low');
  assert.equal(p['ba-Q3'].source, 'ticket');
});

test('levels follow hard rules: red line / differs / changed = must; machine with low or medium = should; the rest = reference', () => {
  const g = reviewGuide(ticket());
  const lv = Object.fromEntries(g.entries.map((e) => [e.id, e.level]));
  assert.deepEqual(lv, { 'start-1': 'ref', 'ba-Q1': 'must', 'ba-Q2': 'should', 'ba-Q3': 'ref', 'approval-1': 'must' });
  assert.equal(reviewLevel({ by: 'product-owner', revisions: [{ answer: 'a' }] }, { confidence: 'high', tags: [] }), 'must', 'a machine answer that changed');
  assert.equal(reviewLevel({ by: 'owner', revisions: [{ answer: 'a' }] }, null), 'ref', 'the owner correcting themselves');
  assert.equal(reviewLevel({ by: 'product-owner', revisions: [] }, null), 'should', 'unknown confidence is not trusted');
});

test('the guide gives options, answer, who and why, must before should before reference', () => {
  const md = reviewGuide(ticket()).md;
  assert.ok(md.indexOf('## Must review') < md.indexOf('## Should review') && md.indexOf('## Should review') < md.indexOf('## For reference'));
  assert.match(md, /### ba-Q1[\s\S]*Options:[\s\S]*counts as present[\s\S]*Answered by: product-owner \(automatic\)[\s\S]*DIFFERS[\s\S]*Why: common practice[\s\S]*If chosen differently: one session fewer/);
  assert.match(md, /- start-1 .*GitLab \(the owner\)/);
});

test('the guide speaks the owner\'s language, labels included; question titles are cut at the first sentence', () => {
  const w = ticket();
  const vi = reviewGuide(w, 'vi').md;
  assert.match(vi, /## Phải xem[\s\S]*Các phương án:[\s\S]*Đã chọn:[\s\S]*Người trả lời: product-owner \(tự động\)[\s\S]*## Nên xem[\s\S]*## Để tham khảo/);
  assert.doesNotMatch(vi, /Must review|Answered by|Options:/);
  logQuestion(w, { id: 'x-Q1', text: '**Late** · Differs from the proposal and goes on a while. Second sentence with more.\n  - **options**:\n  - A\n  - B' });
  logAnswer(w, { id: 'x-Q1', answer: 'A', by: 'owner' });
  const e = reviewGuide(w).entries.find((x) => x.id === 'x-Q1');
  const md = reviewGuide(w).md;
  assert.doesNotMatch(md, /Second sentence/);
  assert.doesNotMatch(md, /- \*\*options\*\*/);
  assert.ok(e);
});

test('the final report must name every must id; should ids give a warning', () => {
  const w = ticket();
  assert.deepEqual(unnamedInReport(w, 'ba-Q1 approval-1'), { must: [], should: ['ba-Q2'] });
  assert.deepEqual(unnamedInReport(w, 'ba-Q1').must, ['approval-1']);
  assert.deepEqual(unnamedInReport(w, 'xba-Q1 approval-1').must, ['ba-Q1'], 'part of another word is not a mention');
});

test('check-work report: needs the must ids and a Technical notes section', () => {
  const w = ticket();
  put(join(w, 'final-report.md'), '# Report\nba-Q1 approval-1 ba-Q2\n<!-- nqt:appendix:start -->\n');
  const r = checkWork(w, 'report');
  assert.match(r.problems.join('\n'), /no "Technical notes" section/);
  assert.doesNotMatch(r.problems.join('\n'), /does not name/);
  put(join(w, 'final-report.md'), '# Report\n## Technical notes\nnone\n<!-- nqt:appendix:start -->\n');
  assert.match(checkWork(w, 'report').problems.join('\n'), /does not name ba-Q1[\s\S]*does not name approval-1/);
});

test('database facts are read from the added lines', () => {
  assert.deepEqual(dbFacts(['CREATE TABLE "notes" (', 'ALTER TABLE students ADD COLUMN nickname text;', 'model Fee {', 'DROP TABLE old_things;']),
    ['new table notes', 'table students: add nickname', 'new model Fee', 'dropped table old_things']);
});

test('the appendix puts questions, test results and technical facts in the one report, in one language; running again replaces it', () => {
  const w = ticket();
  put(join(w, 'final-report.md'), '# Báo cáo\nNội dung của lead.\n');
  put(join(w, 'summary', 'test-results.md'), '# Kết quả\n\n1 passed\n\n| TC1 | pass |\n\n![a](img/a.png)\n');
  assert.match(checkWork(w, 'report').problems.join('\n'), /no appendix/);
  embedInReport(w, undefined, undefined, 'vi');
  embedInReport(w, undefined, undefined, 'vi');
  const t = readFileSync(join(w, 'final-report.md'), 'utf8');
  assert.equal(t.split('nqt:appendix:start').length, 2, 'once, not twice');
  assert.match(t, /Nội dung của lead\.[\s\S]*# Phụ lục[\s\S]*## A\. Câu hỏi và câu trả lời[\s\S]*### Phải xem[\s\S]*## B\. Kết quả từng test case[\s\S]*\| TC1 \| pass \|[\s\S]*\]\(summary\/img\/a\.png\)[\s\S]*## C\./);
  assert.doesNotMatch(t, /Must review|Answered by|\[COMMON PRACTICE\]/);
  assert.doesNotMatch(checkWork(w, 'report').problems.join('\n'), /no appendix/);
});

const git = (dir, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.t', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' });
test('technical facts: files with functions, database files, routes and configuration, from git', () => {
  const root = tmp();
  git(root, 'init', '-q', '-b', 'main');
  put(join(root, 'api/svc.ts'), 'export function one() {\n  return 1;\n}\n\nexport function two() {\n  return 2;\n}\n');
  git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'base');
  git(root, 'checkout', '-q', '-b', 'feature');
  put(join(root, 'api/svc.ts'), 'export function one() {\n  return 1;\n}\n\nexport function two() {\n  return 22;\n}\n');
  put(join(root, 'api/ctl.ts'), "@Controller('attendance')\nexport class C {\n  @Get('monthly')\n  list() {}\n  @Post()\n  add() {}\n}\n");
  put(join(root, 'api/prisma/migrations/1/migration.sql'), 'CREATE TABLE notes (id int);\n');
  put(join(root, 'api/package.json'), '{}\n');
  git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'feat');
  const t = technicalFacts(root, 'main');
  assert.deepEqual(t.files.map((f) => f.path).sort(), ['api/ctl.ts', 'api/package.json', 'api/prisma/migrations/1/migration.sql', 'api/svc.ts']);
  assert.ok(t.files.find((f) => f.path === 'api/svc.ts').functions.some((f) => /two/.test(f)));
  assert.deepEqual(t.db.map((d) => [d.file, d.facts]), [['api/prisma/migrations/1/migration.sql', ['new table notes']]]);
  assert.deepEqual(t.routes, ['GET /attendance/monthly — api/ctl.ts', 'POST /attendance — api/ctl.ts']);
  assert.deepEqual(t.config, ['api/package.json']);
});

test('invariants the review is not sure of, or found broken, are put under what needs the owner', () => {
  const w = tmp();
  mkdirSync(join(w, 'trace'), { recursive: true });
  writeFileSync(join(w, 'trace', 'impact.md'), '## Invariants\n- I1 · totals add up — a.ts:3\n- I2 · one fee line per month — b.ts:9\n- I3 · deleted rows stay hidden — c.ts:1\n');
  writeFileSync(join(w, 'review.md'), '## Invariants\n- I1 · holds — a.ts:3\n- I2 · not sure — no unique constraint\n- I3 · broken (F1) — c.ts:1\n');
  writeFileSync(join(w, 'final-report.md'), '# Báo cáo\n\n## Cần bạn xem\n- ba-Q2\n\n## Đã thay đổi\nx\n');
  embedInReport(w, undefined, undefined, 'vi');
  embedInReport(w, undefined, undefined, 'vi');
  const t = readFileSync(join(w, 'final-report.md'), 'utf8');
  const mine = t.slice(t.indexOf('## Cần bạn xem'), t.indexOf('## Đã thay đổi'));
  assert.match(mine, /I2 · không chắc — one fee line per month/);
  assert.match(mine, /I3 · bị phá \(F1\) — deleted rows stay hidden/);
  assert.doesNotMatch(mine, /I1 ·/);
  assert.equal(t.split('I2 · không chắc').length, 2, 'written once');

  // No such heading: still before the first section, not buried in the appendix.
  writeFileSync(join(w, 'final-report.md'), '# Report\n\nVerdict READY\n\n## What changed\nx\n');
  embedInReport(w, undefined, undefined, 'en');
  const e = readFileSync(join(w, 'final-report.md'), 'utf8');
  assert.ok(e.indexOf('I2 · not sure') > 0 && e.indexOf('I2 · not sure') < e.indexOf('## What changed'));

  // All hold now: the block goes away.
  writeFileSync(join(w, 'review.md'), '## Invariants\n- I1 · holds\n- I2 · holds\n- I3 · holds\n');
  embedInReport(w, undefined, undefined, 'en');
  assert.doesNotMatch(readFileSync(join(w, 'final-report.md'), 'utf8'), /nqt:invariants/);
});

test('the labels inside a question are in the owner\'s language', () => {
  const w = tmp();
  mkdirSync(join(w, 'summary'), { recursive: true });
  writeFileSync(join(w, 'summary', 'qa-log.json'), JSON.stringify([{ id: 'ba-Q1', text: 'Nhắc ai?\n  - Options: (a) Không nhắc (Recommended); (b) Vẫn nhắc.\n  - Evidence: 5 dòng.\n  - Depends on: none.\n  - Example: học sinh mới.', answer: 'a', by: 'owner', redLine: true }]));
  const g = reviewGuide(w, 'vi').md;
  assert.doesNotMatch(g, /Options:|Evidence:|Depends on:|Example:|Recommended/);
  assert.match(g, /Phương án: \(a\) Không nhắc \(đề xuất\)/);
  assert.match(g, /Phụ thuộc: không\./);
});
