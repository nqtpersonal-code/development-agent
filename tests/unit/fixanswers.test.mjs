import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';

const put = (w, f, t) => { mkdirSync(join(w, f, '..'), { recursive: true }); writeFileSync(join(w, f), t); };
const msgs = (w, step) => checkWork(w, step).problems.join('\n');

test('a finding for dev has an id and, after the fix, an answer', () => {
  const w = tmp();
  put(w, 'review.md', '## Findings\n- important · who: dev · the total is wrong\n');
  assert.match(msgs(w, 'review'), /id F<n>/);
  put(w, 'review.md', '## Findings\n- F1 · important · who: dev · the total is wrong\n- F2 · minor · who: dev · a name\n');
  msgs(w, 'review');
  put(w, 'review.md', '## Findings\nno findings\n');
  msgs(w, 'review');
  assert.match(msgs(w, 'converge'), /F1 has no answer/);
  assert.doesNotMatch(msgs(w, 'converge'), /F2 has no answer/);
  put(w, 'implementation-notes.md', '## Fixes\n- F1 · not changed: the total matches TC2 (a.ts:3)\n');
  assert.doesNotMatch(msgs(w, 'converge'), /F1 has no answer/);
});

test('a scenario that failed in a round needs what the fix reaches and what was done', () => {
  const w = tmp();
  put(w, 'progress/qc.md', '- R1 TC3 · fail · wrong\n- R1 TC4 · pass · ok\n');
  put(w, 'implementation-notes.md', '## Fixes\n- TC3 · fixed abc123\n');
  assert.match(msgs(w, 'converge'), /TC3 failed in a test round/);
  put(w, 'implementation-notes.md', '## Fixes\n- TC3 · reaches: the invoice screen · fixed abc123\n');
  assert.doesNotMatch(msgs(w, 'converge'), /failed in a test round/);
});

test('the counts that open the test results match the report', () => {
  const w = tmp();
  put(w, 'test-scenarios.md', '## TC1 — a\n## TC2 — b\n');
  put(w, 'qa-report.md', 'Verdict: FAIL\n- TC1 · pass · x\n- TC2 · fail · y\n');
  put(w, 'summary/test-results.md', '2 đạt · 0 lỗi · 0 chưa kiểm tra\n\nTC1 TC2\n');
  assert.match(msgs(w, 'converge'), /opens with 2 passed · 0 failed · 0 not tested, qa-report\.md has 1 · 1 · 0/);
  put(w, 'summary/test-results.md', '1 passed · 1 failed · 0 not tested\n\nTC1 TC2\n');
  assert.doesNotMatch(msgs(w, 'converge'), /opens with/);
});

test('every scenario is checked against the brief before it runs', () => {
  const w = tmp();
  put(w, 'test-scenarios.md', '## TC1 — a\n## X1 — b\n## R1 — c\n');
  assert.match(msgs(w, 'test-design'), /scenario-check\.md is missing/);
  put(w, 'scenario-check.md', '- TC1 · asked — TC1\n- X1 · not asked — no criterion wants it\n');
  const p = msgs(w, 'test-design');
  assert.match(p, /scenario-check\.md has no line for R1/);
  assert.match(p, /X1 is not asked/);
  put(w, 'scenario-check.md', '- TC1 · contradicts — TC1 says 5\n- X1 · asked — TC1\n- R1 · not asked — regression\n');
  const q = msgs(w, 'test-design');
  assert.match(q, /TC1 contradicts/);
  assert.doesNotMatch(q, /R1 is not asked/);
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(w, 'scenario-check.md'), old, old);
  assert.match(msgs(w, 'test-design'), /changed after scenario-check\.md/);
});
