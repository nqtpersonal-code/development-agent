import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { qcVerdict, bugIdProblems, scenarioResults } from '../../plugin/scripts/lib/qcverdict.mjs';
import { IMPACT_GROUPS } from '../../plugin/scripts/lib/bachecks.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';
import { lockTests } from '../../plugin/scripts/lib/testlock.mjs';
import { newState } from '../../plugin/scripts/lib/state.mjs';

const sc = (id, pr, method, extra = []) => `### ${id} · t\nPriority: ${pr}\nVerify by: ${method}\nData check: ok\n${extra.join('\n')}\n`;
const BA = (over = {}) => `UI touched: ${over.ui ?? 'no'}\n## Impact groups\n${IMPACT_GROUPS.map((g) => `- ${g}: ${over[g] ?? 'none — not touched'}`).join('\n')}\n`;
const SCEN = sc('TC1', 'P1', 'api', ['Changes: fees#1 amount 10']) + sc('TC2', 'P2', 'api') + sc('R1', 'P3', 'code');

test('scenarioResults reads one result per scenario id', () => {
  assert.deepEqual(scenarioResults(SCEN, '| TC1 | pass |\n| TC2 | fail |\n- R1 · not tested — no data\n'), { TC1: 'pass', TC2: 'fail', R1: 'not tested' });
});

test('a failed P1 scenario or a Critical bug is FAIL', () => {
  assert.equal(qcVerdict({ scenarios: SCEN, report: '| TC1 | fail |\n| TC2 | pass |\n| R1 | pass |\n', baText: BA() }).verdict, 'FAIL');
  const crit = '| TC1 | pass |\n| TC2 | fail |\n| R1 | pass |\n- B1 · TC2 · step 2 · Critical · Suspected: system · total is wrong\n';
  assert.equal(qcVerdict({ scenarios: SCEN, report: crit, baText: BA() }).verdict, 'FAIL');
});

test('everything run and passed is READY', () => {
  const r = qcVerdict({ scenarios: SCEN, report: '| TC1 | pass |\n| TC2 | pass |\n| R1 | pass |\n', baText: BA() });
  assert.deepEqual(r, { verdict: 'READY', reasons: [] });
});

test('a thin run is NOT ENOUGH CONFIDENCE, with the reasons', () => {
  const thin = sc('TC1', 'P1', 'code') + sc('TC2', 'P2', 'code') + sc('TC3', 'P1', 'api');
  const r = qcVerdict({ scenarios: thin, report: '| TC1 | pass |\n| TC2 | pass |\n| TC3 | not tested |\n', baText: BA({ ui: 'yes — the fee page', money: 'the late fee changes' }) });
  assert.equal(r.verdict, 'NOT ENOUGH CONFIDENCE');
  assert.deepEqual(r.reasons, [
    'P1 scenario TC3 was not tested',
    'more than half the scenarios are proven by reading code only (2 of 3)',
    'money or stored data is touched, but no scenario that ran checks the rows after a change (Changes:)',
    'the ticket changes a screen, but no browser scenario was run',
  ]);
});

test('a bug keeps its id while the same scenario and step fail', () => {
  const prev = '- B1 · TC3 · step 2 · High · Suspected: system · x\n';
  assert.deepEqual(bugIdProblems('- B4 · TC3 · step 2 · High · Suspected: system · x\n', prev), ['TC3 step 2 was B1 in the last round: keep its id']);
  assert.deepEqual(bugIdProblems('- B1 · TC3 · step 2 · High · Suspected: system · x\n', prev), []);
  assert.deepEqual(bugIdProblems('- B2 · TC4 · step 1 · Low · Suspected: test · y\n', prev), []);
});

test('check-work converge: verdict line, bug per failure, pictures that exist', () => {
  const w = tmp();
  const put = (f, t) => { mkdirSync(join(w, f, '..'), { recursive: true }); writeFileSync(join(w, f), t); };
  put('state.json', JSON.stringify(newState('p', '1')));
  put('ba.md', BA());
  put('ticket-brief.md', '## Acceptance criteria\n- TC1: a\n- TC2: b\n');
  put('test-scenarios.md', SCEN);
  lockTests(w);
  const body = '## Spec to code\n| TC1 | a.ts:1 | pass |\n## Test data\nnone\n';
  put('qa-report.md', `Verdict: READY\n| TC1 | pass |\n| TC2 | fail |\n| R1 | pass |\n${body}`);
  put('summary/test-results.md', 'TC1 TC2 ![x](../qa/tc1.png)\n');
  const msgs = () => checkWork(w, 'converge').problems.join('\n');
  assert.match(msgs(), /verdict.*NOT ENOUGH CONFIDENCE|verdict.*FAIL/i);
  assert.match(msgs(), /TC2 failed but has no bug line/);
  assert.match(msgs(), /tc1\.png.*does not exist/);
  put('qa/tc1.png', 'x');
  put('qa-report.md', `Verdict: NOT ENOUGH CONFIDENCE\n| TC1 | pass |\n| TC2 | fail |\n| R1 | pass |\n- B1 · TC2 · step 1 · Medium · Suspected: system · wrong total\n${body}`);
  assert.doesNotMatch(msgs(), /verdict|bug line|does not exist/i);
});

test('a result cell wins over a result word in the description', () => {
  assert.deepEqual(scenarioResults(SCEN, '| TC1 | shows "failed" to the user | pass |\n'), { TC1: 'pass' });
});

test('check-work converge: an adjusted step must be handed to qa', () => {
  const w = tmp();
  const put = (f, t) => { mkdirSync(join(w, f, '..'), { recursive: true }); writeFileSync(join(w, f), t); };
  put('state.json', JSON.stringify(newState('p', '1')));
  put('ticket-brief.md', '## Acceptance criteria\n- TC1: a\n');
  put('test-scenarios.md', sc('TC1', 'P2', 'api'));
  lockTests(w);
  const base = 'Verdict: READY\n| TC1 | pass |\nAdjusted: TC1 step 3 "Save" → "Save changes"\n## Spec to code\n| TC1 | a.ts:1 | pass |\n## Test data\nnone\n';
  put('qa-report.md', base);
  assert.match(checkWork(w, 'converge').problems.join('\n'), /TC1 step 3 was adjusted.*For qa/);
  put('qa-report.md', `${base}## For qa\n- TC1 step 3: the button is now "Save changes"\n`);
  assert.doesNotMatch(checkWork(w, 'converge').problems.join('\n'), /adjusted/);
});

test('a picture link with a bare % does not crash the converge check', async () => {
  const { mkdirSync: mk, writeFileSync: wr } = await import('node:fs');
  const { join: j } = await import('node:path');
  const { tmp: t } = await import('../helpers/tmp.mjs');
  const { checkWork: cw } = await import('../../plugin/scripts/lib/workcheck.mjs');
  const w = t();
  mk(j(w, 'summary'), { recursive: true });
  wr(j(w, 'qa-report.md'), 'Verdict: READY\n![x](qa/50%.png)\n');
  assert.doesNotThrow(() => cw(w, 'converge'));
});
