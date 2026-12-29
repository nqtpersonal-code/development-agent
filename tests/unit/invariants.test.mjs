import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';

const put = (w, f, t) => { mkdirSync(join(w, f, '..'), { recursive: true }); writeFileSync(join(w, f), t); };
const msgs = (w, step) => checkWork(w, step).problems.join('\n');
const MAP = (inv, states) => `## Change points\nnone\n${inv}${states}`;

test('the impact map says what must always hold and which state changes exist', () => {
  const w = tmp();
  put(w, 'trace/impact.md', MAP('', ''));
  const p = msgs(w, 'analysis');
  assert.match(p, /has no "Invariants" section/);
  assert.match(p, /has no "State changes" section/);
  put(w, 'trace/impact.md', MAP('## Invariants\n- I1 · the total is the sum of the lines\n', '## State changes\nnone — no status is touched\n'));
  assert.match(msgs(w, 'analysis'), /I1 · .*name the line of code/);
  put(w, 'trace/impact.md', MAP('## Invariants\nnone — the change only shows a stored value\n', '## State changes\nnone — no status is touched\n'));
  assert.doesNotMatch(msgs(w, 'analysis'), /Invariants|State changes|name the line/);
});

test('the review gives a verdict on every invariant, and a broken one is a finding', () => {
  const w = tmp();
  put(w, 'trace/impact.md', MAP('## Invariants\n- I1 · totals add up — api/a.ts:3\n- I2 · deleted rows stay hidden — api/b.ts:9\n', ''));
  put(w, 'review.md', '## Findings\nno findings\n');
  assert.match(msgs(w, 'review'), /I1 has no verdict/);
  put(w, 'review.md', '## Findings\nno findings\n## Invariants\n- I1 · holds — api/a.ts:3\n- I2 · broken — api/b.ts:9\n');
  const p = msgs(w, 'review');
  assert.doesNotMatch(p, /I1 has no verdict/);
  assert.match(p, /I2 is broken: name the finding/);
  put(w, 'review.md', '## Findings\n- F1 · important · who: dev · deleted rows show\n## Invariants\n- I1 · holds — api/a.ts:3\n- I2 · broken (F1) — api/b.ts:9\n');
  assert.doesNotMatch(msgs(w, 'review'), /I[12] /);
});

test('a touched state machine gets a scenario for a change that is not allowed', () => {
  const w = tmp();
  put(w, 'trace/impact.md', MAP('', '## State changes\n| from | to | allowed |\n|---|---|---|\n| draft | paid | yes |\n| paid | draft | no |\n'));
  put(w, 'test-scenarios.md', '## TC1 — pay a draft\nVerify by: code\n');
  assert.match(msgs(w, 'test-design'), /no scenario tries a state change that is not allowed/);
  put(w, 'test-scenarios.md', '## TC1 — pay a draft\nVerify by: code\n## X1 — back to draft\nTransition: paid → draft (not allowed)\nVerify by: code\n');
  assert.doesNotMatch(msgs(w, 'test-design'), /state change/);
});
