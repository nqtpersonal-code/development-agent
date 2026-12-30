import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { isConnectionError, wroteWork } from '../../plugin/scripts/lib/netretry.mjs';
import { newState, writeState, STEPS } from '../../plugin/scripts/lib/state.mjs';
import { runAutopilot } from '../../plugin/scripts/lib/autopilot.mjs';

test('a dropped connection is told from other errors', () => {
  for (const t of ['API Error: Connection closed mid-response', 'read ECONNRESET', 'fetch failed', 'socket hang up', 'API Error: 529 Overloaded']) assert.equal(isConnectionError(t), true, t);
  for (const t of ['Claude AI usage limit reached', 'the session did not create the state', '', undefined]) assert.equal(isConnectionError(t), false, String(t));
});

test('notes or results written during a session count as work, older ones do not', () => {
  const w = tmp();
  assert.equal(wroteWork(w, 0), false);
  mkdirSync(join(w, 'progress'));
  writeFileSync(join(w, 'progress', 'qc.md'), 'x');
  assert.equal(wroteWork(w, Date.now() - 60_000), true);
  const old = new Date(Date.now() - 3600_000);
  utimesSync(join(w, 'progress', 'qc.md'), old, old);
  assert.equal(wroteWork(w, Date.now() - 60_000), false);
});

// A stand-in for `claude -p`: FAKE_MODE cut = the connection drops on its first FAKE_CUTS calls, then the ticket is finished;
// notes = never finishes a step but leaves notes; silent = never finishes a step and leaves nothing.
const FAKE = `
const fs = require('node:fs');
const { join } = require('node:path');
const count = join(process.env.FAKE_WORK, 'calls');
const n = (fs.existsSync(count) ? Number(fs.readFileSync(count, 'utf8')) : 0) + 1;
fs.writeFileSync(count, String(n));
const mode = process.env.FAKE_MODE;
if (mode === 'cut' && n <= Number(process.env.FAKE_CUTS)) { console.log(JSON.stringify({ is_error: true, result: 'API Error: Connection closed mid-response', total_cost_usd: 0.1 })); process.exit(0); }
if (mode === 'notes') { fs.mkdirSync(join(process.env.FAKE_WORK, 'progress'), { recursive: true }); fs.writeFileSync(join(process.env.FAKE_WORK, 'progress', 'qc.md'), 'call ' + n); }
if (mode === 'results') { fs.mkdirSync(join(process.env.FAKE_WORK, 'progress'), { recursive: true }); fs.appendFileSync(join(process.env.FAKE_WORK, 'progress', 'qc.md'), '- R1 TC' + n + ' · pass · a.ts:1\\n'); }
if (mode === 'env') fs.writeFileSync(join(process.env.FAKE_WORK, 'ceiling'), String(process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS));
if (mode === 'cutoff') console.error('Background tasks still running after 600s; terminating. Set CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0 to wait indefinitely.');
if (mode === 'done-cut') {
  const file = join(process.env.FAKE_WORK, 'state.json');
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const x of JSON.parse(process.env.FAKE_ORDER)) if (x !== 'final-checks' && x !== 'done') s.steps[x] = 'done';
  s.current = 'final-checks';
  fs.writeFileSync(file, JSON.stringify(s));
  console.log(JSON.stringify({ is_error: true, result: 'API Error: Connection closed mid-response', total_cost_usd: 0.1 })); process.exit(0);
}
if (mode === 'cut') {
  const file = join(process.env.FAKE_WORK, 'state.json');
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const x of JSON.parse(process.env.FAKE_ORDER)) if (s.steps[x] === 'pending' && x !== 'final-checks' && x !== 'done') s.steps[x] = 'done';
  s.current = 'final-checks';
  fs.writeFileSync(file, JSON.stringify(s));
}
console.log(JSON.stringify({ is_error: false, result: 'ok', total_cost_usd: 0.1 }));
`;
function setup(mode, cuts = 0) {
  const dir = tmp();
  writeFileSync(join(dir, 'fake.cjs'), FAKE);
  const work = join(dir, 'work');
  const s = newState('p', '7');
  s.steps.proposal = 'skipped';
  writeState(work, s);
  Object.assign(process.env, { FAKE_WORK: work, FAKE_MODE: mode, FAKE_CUTS: String(cuts), FAKE_ORDER: JSON.stringify(STEPS), NQT_AUTOPILOT: '1' });
  return { work, root: dir, claude: `node "${join(dir, 'fake.cjs')}"` };
}

test('a cut connection starts a fresh session, with growing pauses, and does not count as a session', async () => {
  const s = setup('cut', 2);
  const sleeps = [];
  const r = await runAutopilot({ ...s, ticket: '7', maxSessions: 1, sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(r.reason, 'finished');
  assert.deepEqual(sleeps, [15_000, 30_000]);
  assert.match(readFileSync(join(s.work, 'autopilot.log'), 'utf8'), /retry: connection error \(2 of 3\)/);
});

test('three cuts in a row are retried, the fourth stops the run with the error', async () => {
  const r = await runAutopilot({ ...setup('cut', 9), ticket: '7', sleep: async () => {} });
  assert.equal(r.reason, 'error');
  assert.match(r.detail, /cut 4 times in a row/);
});

test('a session that finished no step but left notes is not stuck, until six in a row; silence is stuck after two', async () => {
  const soft = setup('notes');
  const a = await runAutopilot({ ...soft, ticket: '7', maxSessions: 5 });
  assert.equal(a.reason, 'too-many-sessions');
  assert.equal(readFileSync(join(soft.work, 'autopilot.log'), 'utf8').match(/not counted as stuck/g).length, 5);
  const quiet = setup('silent');
  const b = await runAutopilot({ ...quiet, ticket: '7', maxSessions: 5 });
  assert.equal(b.reason, 'stuck');
});

test('a session waits for its agents as long as it may run, not the ten minutes of the default', async () => {
  const s = setup('env');
  await runAutopilot({ ...s, ticket: '7', maxSessions: 1, sessionTimeoutMs: 90_000 });
  assert.equal(readFileSync(join(s.work, 'ceiling'), 'utf8'), '90000');
});

test('a session that ended with its agent still working says so in the log', async () => {
  const s = setup('cutoff');
  await runAutopilot({ ...s, ticket: '7', maxSessions: 1 });
  assert.match(readFileSync(join(s.work, 'autopilot.log'), 'utf8'), /the session ended before its agent finished/);
});

test('new scenario results start the count of soft stalls again', async () => {
  const s = setup('results');
  const r = await runAutopilot({ ...s, ticket: '7', maxSessions: 9 });
  assert.equal(r.reason, 'too-many-sessions');
});

test('a connection cut after the report is done ends the run instead of starting another session', async () => {
  const s = setup('done-cut');
  const sleeps = [];
  const r = await runAutopilot({ ...s, ticket: '7', sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(r.reason, 'finished');
  assert.deepEqual([sleeps, r.sessions], [[], 1]);
});
