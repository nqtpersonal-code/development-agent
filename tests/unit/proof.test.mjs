import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';
import { currentGuide } from '../../plugin/scripts/lib/docs.mjs';
import { fileURLToPath } from 'node:url';

const put = (w, f, t) => { mkdirSync(join(w, f, '..'), { recursive: true }); writeFileSync(join(w, f), t); };
const SCEN = '## TC1 — a\nVerify by: browser\n## TC10 — b\nVerify by: browser\n## TC2 — c\nVerify by: api\n';
function work(results) {
  const w = tmp();
  put(w, 'test-scenarios.md', SCEN);
  put(w, 'qa-report.md', '- TC1 · pass\n- TC10 · pass\n- TC2 · pass\n');
  put(w, 'qa/tc10.png', 'same');
  put(w, 'qa/one.png', 'same');
  put(w, 'summary/test-results.md', `3 passed · 0 failed · 0 not tested\n${results}`);
  const r = checkWork(w, 'converge');
  return { problems: r.problems.join('\n'), warnings: r.warnings.join('\n'), w };
}

test('a browser scenario that passed shows its picture', () => {
  const r = work('![TC10 list](../qa/tc10.png)\n');
  assert.match(r.problems, /TC1 passed in the browser but summary\/test-results\.md shows no picture of it/);
  assert.doesNotMatch(r.problems, /TC10 passed|TC2 passed/);
  assert.doesNotMatch(work('![TC10](../qa/tc10.png)\n![TC1 the list](../qa/one.png)\n').problems, /shows no picture/);
});

test('two scenarios whose pictures are the same file content are pointed out', () => {
  assert.match(work('![TC10](../qa/tc10.png)\n![TC1](../qa/one.png)\n').warnings, /TC1 and TC10 show pictures that are identical/);
  assert.doesNotMatch(work('![TC1 TC10](../qa/one.png)\n').warnings, /identical/);
});

test('a screen the UI check could not reach is pointed out', () => {
  const { w } = work('![TC1 TC10](../qa/one.png)\n');
  put(w, 'ui/report.json', JSON.stringify({ screens: [{ url: 'http://localhost:1/x', notChecked: 'not logged in', screenshots: [] }] }));
  assert.match(checkWork(w, 'converge').warnings.join('\n'), /UI check did not check http:\/\/localhost:1\/x/);
});

test('an automatic session is told to end instead of running the final checks', () => {
  const root = fileURLToPath(new URL('../../plugin/', import.meta.url));
  const state = { current: 'final-checks', flags: {} };
  assert.match(currentGuide(root, state), /final-checks/);
  process.env.NQT_AUTOPILOT = '1';
  try {
    const text = currentGuide(root, state);
    assert.match(text, /end the session now/);
    assert.doesNotMatch(text, /nqt\.mjs|N final-checks/);
  } finally {
    delete process.env.NQT_AUTOPILOT;
  }
});

test('ui/report.json holds only what the script wrote for each screen', () => {
  const { w } = work('![TC1 TC10](../qa/one.png)\n');
  const real = { url: 'http://localhost:1/x', notChecked: 'not logged in', screenshots: [] };
  put(w, 'ui/x/report.json', JSON.stringify(real));
  put(w, 'ui/report.json', JSON.stringify({ screens: [real] }));
  assert.doesNotMatch(checkWork(w, 'converge').problems.join('\n'), /ui\/report\.json/);
  put(w, 'ui/report.json', JSON.stringify({ screens: [{ url: real.url, issues: [{ type: 'not-checked' }], screenshots: ['qa/one.png'] }] }));
  assert.match(checkWork(w, 'converge').problems.join('\n'), /ui\/report\.json → http:\/\/localhost:1\/x is not what ui-check wrote/);
});
