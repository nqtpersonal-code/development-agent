// Facts the BA asks the tracer for: none may be left without an answer, and one nobody could settle reaches the report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BA_SECTIONS } from '../helpers/ba.mjs';
import { tmp } from '../helpers/tmp.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';
import { factStatus } from '../../plugin/scripts/lib/facts.mjs';
import { fastPathRule } from '../../plugin/scripts/lib/fastpath.mjs';

const impact = ['## Change points', '| a `x.ts:1` | must patch |', '## What else this could break', 'none', '## Already in the system', 'none',
  '## Checked and rejected', 'none', '## Not scanned', 'none', '## Invariants', 'none', '## State changes', 'none'].join('\n');
const work = (need, facts) => {
  const w = tmp();
  mkdirSync(join(w, 'trace'));
  writeFileSync(join(w, 'trace/impact.md'), impact);
  writeFileSync(join(w, 'ba.md'), `Screen design needed: no\nTicket kind: change\n\n## 5. Questions\nnone\n\n${need}\n\n## 10. Fast path\n\neligible\n${BA_SECTIONS}`);
  if (facts) writeFileSync(join(w, 'trace/facts.md'), facts);
  return w;
};
const asked = '## Need from tracer\n- `N1` · Does the job `jobs/remind.ts` read the phone?\n- N2 · Who may open the page?\n  (login, proxy)';
const ids = (w) => factStatus(w).open.map((f) => f.id);

test('questions for the tracer: found however the BA lists them, none when there are none', () => {
  assert.deepEqual(ids(work(asked)), ['N1', 'N2']);
  // As an analysis really wrote it: plain numbers, a remark in the heading, a level deeper.
  assert.deepEqual(ids(work('### Need from tracer (không chặn ticket)\n1. Job có đọc số không?\n2. Có kiểm soát quyền không?')), ['N1', 'N2']);
  assert.deepEqual(ids(work('**Need from tracer**\n- Job có đọc số không?')), ['N1']);
  assert.deepEqual(ids(work('## Need from tracer\nKhông có kiểm soát quyền ở lớp ngoài?')), ['N1']);
  // The heading written twice hides nothing.
  assert.deepEqual(ids(work('## Need from tracer\n## Need from tracer\n- N1 · Job có đọc số không?')), ['N1']);
  assert.deepEqual(ids(work('## Need from tracer\n## Need from tracer\nnone')), []);
  for (const none of ['## Need from tracer\n\nnone', '## Need from tracer\n- None.', '## Need from tracer\nKhông có.', '- Không có Need from tracer.', '']) assert.deepEqual(ids(work(none)), [], none);
});

test('check-work analysis and the short path wait for every answer', () => {
  const open = work(asked, '- N1 · Answer: no, it reads the parent number\n');
  const problems = checkWork(open, 'analysis').problems;
  assert.equal(problems.length, 1);
  assert.match(problems[0], /N2.*Who may open the page.*nqt:code-tracer.*TASK=facts/s);
  assert.match(fastPathRule(open).why, /N2/);
  // Repeating the question is not an answer.
  assert.deepEqual(ids(work(asked, '- N1 · Does the job read the phone?\n- N2 · Answer:\n')), ['N1', 'N2']);
  const done = work(asked, '- N1 · Does it?\n  **Answer:** no\n- `N2` · Cannot tell: the proxy is outside this project; ask the admin\n');
  assert.deepEqual(checkWork(done, 'analysis').problems, []);
  assert.equal(fastPathRule(done).ok, true);
  // N1 is not answered by N10.
  assert.deepEqual(ids(work('## Need from tracer\n- N1 · a?', '- N10 · Answer: x')), ['N1']);
});

test('a fact nobody could settle is named when the report is checked', () => {
  const w = work(asked, '- N1 · Answer: no\n- N2 · Cannot tell: the proxy is outside this project\n');
  const { warnings } = checkWork(w, 'report');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /N2.*Who may open the page.*final-report\.md/s);
  assert.deepEqual(checkWork(work(''), 'report').warnings, []);
});
