import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { newState, writeState, readState, STEPS } from '../../plugin/scripts/lib/state.mjs';
import { runAutopilot, claudeCommand, sessionPrompt } from '../../plugin/scripts/lib/autopilot.mjs';

// A stand-in for `claude -p`: each call moves the ticket on according to FAKE_MODE and
// prints the JSON summary the real CLI prints.
const FAKE = `
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const work = process.env.FAKE_WORK;
const file = join(work, 'state.json');
const s = JSON.parse(readFileSync(file, 'utf8'));
const order = JSON.parse(process.env.FAKE_ORDER);
const mode = process.env.FAKE_MODE;
if (process.env.NQT_AUTOPILOT !== '1') { console.log(JSON.stringify({ is_error: true, result: 'not autopilot' })); process.exit(0); }
if (mode === 'progress' || mode === 'cost') {
  for (let k = 0; k < 4; k++) { const next = order.find((x) => s.steps[x] === 'pending'); if (next) s.steps[next] = 'done'; }
  s.current = order.find((x) => s.steps[x] === 'pending') || 'done';
}
if (mode === 'redline') s.waitingFor = { kind: 'question', text: 'Q2 (red line: how fees are calculated)', since: 'x' };
writeFileSync(file, JSON.stringify(s));
if (mode === 'crash') { console.error('boom'); process.exit(1); }
console.log(JSON.stringify({ is_error: false, result: 'ok', total_cost_usd: mode === 'cost' ? 6 : 0.5 }));
`;

function setup(mode) {
  const dir = tmp();
  const fake = join(dir, 'fake-claude.cjs');
  writeFileSync(fake, FAKE);
  const work = join(dir, 'work');
  // The proposal is settled in the owner's session, before any runner starts.
  const s = newState('p', '7');
  s.steps.proposal = 'skipped';
  writeState(work, s);
  process.env.FAKE_WORK = work;
  process.env.FAKE_MODE = mode;
  process.env.FAKE_ORDER = JSON.stringify(STEPS);
  return { work, claude: `node "${fake}"`, root: dir };
}

test('runs fresh sessions until the ticket is done, and logs each one', async () => {
  const { work, claude, root } = setup('progress');
  const lines = [];
  const r = await runAutopilot({ root, work, ticket: '7', claude, onSession: (l) => lines.push(l) });
  assert.equal(r.reason, 'finished');
  // The runner's work ends at the report; the final checks wait for the owner's "good enough".
  assert.equal(r.sessions, Math.ceil(STEPS.indexOf('report') / 4));
  assert.equal(r.cost, 0.5 * r.sessions);
  assert.equal(readState(work).current, 'final-checks');
  assert.equal(lines.length, r.sessions);
  assert.match(lines[0], new RegExp(`\\(5/${STEPS.length - 1} done\\)`));
  assert.equal(STEPS.length, 19);
});

test('stops when a session leaves a question for the owner', async () => {
  const { work, claude, root } = setup('redline');
  const r = await runAutopilot({ root, work, ticket: '7', claude });
  assert.equal(r.reason, 'needs-owner');
  assert.match(r.detail, /red line/);
  assert.equal(r.sessions, 1);
});

test('stops at the cost cap, when stuck, and on a failed session', async () => {
  let s = setup('cost');
  assert.deepEqual([(await runAutopilot({ ...s, ticket: '7', maxCostUsd: 10 })).reason, (await runAutopilot({ ...setup('cost'), ticket: '7', maxCostUsd: 10 })).sessions], ['cost-cap', 2]);
  s = setup('idle');
  const stuck = await runAutopilot({ ...s, ticket: '7' });
  assert.equal(stuck.reason, 'stuck');
  assert.equal(stuck.sessions, 2);
  s = setup('crash');
  assert.equal((await runAutopilot({ ...s, ticket: '7' })).reason, 'error');
});

test('sessions run the skill in autopilot and can never push or open a pull request', () => {
  const cmd = claudeCommand({ model: 'sonnet', addDirs: ['C:/data/nqt'] });
  assert.match(cmd, /-p --output-format stream-json --verbose --effort medium --model sonnet --permission-mode acceptEdits --add-dir "C:\/data\/nqt"/);
  for (const d of ['Bash(git push:*)', 'PowerShell(git push:*)', 'Bash(gh pr create:*)', 'Bash(glab mr create:*)']) assert.ok(cmd.includes(`"${d}"`), d);
  assert.match(sessionPrompt({ ticket: '7', project: 'shop' }), /nqt:task-assistant" and args "shop 7 --auto"/);
});

test('the prompt names the red-line rule, and a feedback round adds its line', () => {
  const plain = sessionPrompt({ ticket: '7', project: 'shop' });
  assert.ok(plain.includes('Red lines are decided by the product-owner agent and marked [RED LINE]; do not stop for them.'));
  assert.ok(!plain.includes('Feedback round'));
  const fb = sessionPrompt({ ticket: '7', project: 'shop', feedback: 'C:/w/feedback.md' });
  assert.ok(fb.includes("Feedback round: read \"C:/w/feedback.md\" first and fix only what it asks (the lead's sorting is in it); items ticked [x] are already done: skip them."));
});
