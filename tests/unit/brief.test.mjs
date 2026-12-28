import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { briefSkeleton, parseAnswers, addOwnerAnswers } from '../../plugin/scripts/lib/brief.mjs';
import { planCheck } from '../../plugin/scripts/lib/plancheck.mjs';

test('addOwnerAnswers appends under Owner answers and keeps the sections after it', () => {
  const brief = '## 3. Acceptance criteria\n- TC1\n\n## 8. Owner answers\n\n- Q1 → keep (2026-01-01)\n\n## 9. Open questions\n- none\n';
  const out = addOwnerAnswers(brief, [{ q: 'Q2', a: 'Hiện mã học sinh' }], '2026-01-02');
  assert.match(out, /- Q1 → keep \(2026-01-01\)\n- Q2 → Hiện mã học sinh \(2026-01-02\)\n\n## 9\. Open questions\n- none\n$/);
  const fresh = addOwnerAnswers(briefSkeleton(), [{ q: 'Q1', a: 'yes' }], '2026-01-02');
  assert.match(fresh, /## 8\. Owner answers\n\n- Q1 → yes \(2026-01-02\)\n\n## 9\. Open questions/);
  assert.equal(planCheck({ brief: fresh, plan: '' }).verdict, 'pass');
  assert.match(addOwnerAnswers('# Brief\n', [{ q: 'Q1', a: 'x' }], 'd'), /## Owner answers\n\n- Q1 → x \(d\)\n$/);
});

test('parseAnswers reads "Q1: answer" and "Q1 → answer"; later lines belong to the answer above', () => {
  assert.deepEqual(parseAnswers('Q1: Cho phép trùng tên\n- Q2 → no\nnote\n', ['Q1', 'Q2']), [{ q: 'Q1', a: 'Cho phép trùng tên' }, { q: 'Q2', a: 'no\nnote' }]);
});

test('parseAnswers reads any logged id: <prefix>-Q<n>, <prefix>-<n>, F<n>, bare Q<n>', () => {
  const text = 'ba-Q1: có\nspec-check-Q2 → không\nsmell-1: A\nstart-1: GitLab\napproval-3: duyệt\nfree-2: ok\nF1: sửa lại\nQ4: x\nNote: not an answer\nsee: 3\n';
  const ids = ['ba-Q1', 'spec-check-Q2', 'smell-1', 'start-1', 'approval-3', 'free-2', 'F1', 'Q4'];
  assert.deepEqual(parseAnswers(text, ids).map((x) => x.q), ids);
});

test('answer writes only file questions into the brief, with their prefix; other ids are log-only', async () => {
  const { main } = await import('../../plugin/scripts/nqt.mjs');
  const d = tmp();
  const log = console.log;
  console.log = () => {};
  try {
    for (const id of ['start-1', 'approval-1', 'free-1', 'F1', 'smell-1']) assert.equal(await main(['ask', d, '--id', id, '--text', `q ${id}`]), 0);
    writeFileSync(join(d, 'a.md'), 'start-1: GitLab\napproval-1: ok\nfree-1: done\nF1: sửa\nsmell-1: A\n', 'utf8');
    assert.equal(await main(['answer', d, '--file', join(d, 'a.md')]), 0);
    assert.equal(existsSync(join(d, 'ticket-brief.md')), false);
    for (const id of ['ba-Q1', 'spec-check-Q1']) assert.equal(await main(['ask', d, '--id', id, '--text', `q ${id}`]), 0);
    assert.equal(await main(['answer', d, '--q', 'ba-Q1', '--a', 'yes', '--q', 'spec-check-Q1', '--a', 'no']), 0);
  } finally {
    console.log = log;
  }
  const brief = readFileSync(join(d, 'ticket-brief.md'), 'utf8');
  assert.match(brief, /- ba-Q1 → yes .*\n- spec-check-Q1 → no /);
  assert.doesNotMatch(brief, /start-1|approval-1|free-1|F1|smell-1/);
});

test('past decisions read prefixed Owner answers and skip product-owner ones', async () => {
  const { pastDecisions } = await import('../../plugin/scripts/lib/decisions.mjs');
  const { PO_TAG } = await import('../../plugin/scripts/lib/brief.mjs');
  const { mkdirSync } = await import('node:fs');
  const dataDir = tmp();
  const w = join(dataDir, 'work', 'proj', '7');
  mkdirSync(w, { recursive: true });
  writeFileSync(join(w, 'ticket-brief.md'), `# Brief\n\n## 8. Owner answers\n\n- ba-Q1 → keep (2026-01-01)\n- spec-check-Q1 → show both (2026-01-01)\n- architecture-Q2 → new table (2026-01-01) ${PO_TAG}\n\n## 9. Open questions\n- none\n`, 'utf8');
  const r = pastDecisions({ dataDir, project: 'proj', exceptTicket: '8' });
  assert.deepEqual(r.answers.map((a) => a.answer), ['ba-Q1 → keep (2026-01-01)', 'spec-check-Q1 → show both (2026-01-01)']);
});

test('answer command records owner answers without the lead reading the brief', async () => {
  const { main } = await import('../../plugin/scripts/nqt.mjs');
  const d = tmp();
  const log = console.log;
  console.log = () => {};
  try {
    for (const id of ['Q1', 'Q2', 'Q3', 'Q4']) assert.equal(await main(['ask', d, '--id', id, '--text', `question ${id}`]), 0);
    assert.equal(await main(['answer', d, '--q', 'Q1', '--a', 'yes', '--q', 'Q2', '--a', 'no']), 0);
    writeFileSync(join(d, 'a.md'), 'Q3: Hiện ở cả hai màn hình\n', 'utf8');
    assert.equal(await main(['answer', d, '--file', join(d, 'a.md')]), 0);
    assert.equal(await main(['answer', d, '--q', 'Q4']), 1);
  } finally {
    console.log = log;
  }
  assert.ok(existsSync(join(d, 'ticket-brief.md')));
  assert.match(readFileSync(join(d, 'ticket-brief.md'), 'utf8'), /- Q1 → yes .*\n- Q2 → no .*\n- Q3 → Hiện ở cả hai màn hình /);
});

test('plan-check sends back a step that runs unit tests, lint or a type check, but not a line that forbids it', async () => {
  const { stepsThatRunChecks } = await import('../../plugin/scripts/lib/plancheck.mjs');
  const plan = '> Do not run test/lint/type-check in the steps of this plan.\n\n### Task 3: x\n- [ ] **Step 3:** run `npx vitest run src/a.spec.ts`\n- [ ] **Step 4:** write the spec file, never run vitest\n\n## Task 5: y\n2. Run `npx tsc --noEmit | grep file`\n- [ ] edit the file\n';
  assert.deepEqual(stepsThatRunChecks(plan).map((x) => x.split(':')[0]), ['Task 3', 'Task 5']);
});
