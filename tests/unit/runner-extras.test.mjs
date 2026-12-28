import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { appPolicyOf, judgeForPolicy } from '../../plugin/scripts/lib/appcheck.mjs';
import { newState, readState, setWaiting, writeState, STEPS } from '../../plugin/scripts/lib/state.mjs';
import { runAutopilot, lastLog, sessionPrompt } from '../../plugin/scripts/lib/autopilot.mjs';
import { runStatus, renderStatus } from '../../plugin/scripts/lib/runstatus.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';

test('appPolicy: unknown values mean auto; owner-runs accepts what answers and never starts; ask adds the question to the advice', () => {
  assert.equal(appPolicyOf(undefined), 'auto');
  assert.equal(appPolicyOf('nonsense'), 'auto');
  assert.equal(appPolicyOf('owner-runs'), 'owner-runs');
  const unknown = { port: 5173, status: 'unknown', pid: 9, advice: 'cannot tell' };
  const free = { port: 5173, status: 'free', advice: 'start it' };
  assert.equal(judgeForPolicy(unknown, 'owner-runs').status, 'current');
  assert.equal(judgeForPolicy(free, 'owner-runs').status, 'owner-start');
  assert.match(judgeForPolicy(free, 'owner-runs').advice, /never start it yourself/);
  assert.match(judgeForPolicy(free, 'ask').advice, /ask --id approval-next/);
  assert.deepEqual(judgeForPolicy({ port: 1, status: 'current', advice: 'ok' }, 'ask'), { port: 1, status: 'current', advice: 'ok' });
  assert.deepEqual(judgeForPolicy(free, 'auto'), free);
});

// A stand-in for `claude -p`: mode env finishes the ticket, or asks for the environment.
const FAKE = `
const fs = require('node:fs');
const { join } = require('node:path');
const file = join(process.env.FAKE_WORK, 'state.json');
const s = JSON.parse(fs.readFileSync(file, 'utf8'));
if (process.env.FAKE_MODE === 'one') { const x = JSON.parse(process.env.FAKE_ORDER).find((k) => s.steps[k] === 'pending'); s.steps[x] = 'done'; s.current = x; }
else if (process.env.FAKE_MODE === 'env') s.waitingFor = { kind: 'environment', text: 'start the web app on port 5173', since: new Date().toISOString() };
else { for (const x of JSON.parse(process.env.FAKE_ORDER)) if (s.steps[x] === 'pending' && x !== 'final-checks' && x !== 'done') s.steps[x] = 'done'; s.current = 'final-checks'; }
fs.writeFileSync(file, JSON.stringify(s));
console.log(JSON.stringify({ is_error: false, result: 'ok', total_cost_usd: 1.5 }));
`;
function setup(mode, costUsd) {
  const dir = tmp();
  writeFileSync(join(dir, 'fake.cjs'), FAKE);
  const work = join(dir, 'work');
  const s = newState('p', '7');
  s.steps.proposal = 'skipped';
  if (costUsd) s.costUsd = costUsd;
  writeState(work, s);
  Object.assign(process.env, { FAKE_WORK: work, FAKE_MODE: mode, FAKE_ORDER: JSON.stringify(STEPS), NQT_AUTOPILOT: '1' });
  return { work, root: dir, claude: `node "${join(dir, 'fake.cjs')}"` };
}

test('the cost of earlier runs counts: it is kept in state.json and the cap holds across restarts', async () => {
  const first = setup('done');
  const a = await runAutopilot({ ...first, ticket: '7', maxCostUsd: 10 });
  assert.equal(a.cost, 1.5);
  assert.equal(readState(first.work).costUsd, 1.5);
  const again = setup('done', 9);
  const b = await runAutopilot({ ...again, ticket: '7', maxCostUsd: 10 });
  assert.equal(b.cost, 10.5);
  assert.match(readFileSync(join(again.work, 'autopilot.log'), 'utf8'), /cost so far \$10\.50 \(of which \$9\.00 before this run\)/);
});

test('a wait for the environment stops the run as needs-environment, with what the owner must do', async () => {
  const s = setup('env');
  const r = await runAutopilot({ ...s, ticket: '7' });
  assert.equal(r.reason, 'needs-environment');
  assert.equal(r.detail, 'start the web app on port 5173');
  setWaiting(s.work, null);
  assert.throws(() => setWaiting(s.work, { kind: 'nonsense', text: 'x' }), /environment/);
  const st = runStatus(s.work);
  assert.match(renderStatus({ ...st, stop: 'needs-environment — start the web app' }, 'vi'), /môi trường cần bạn/);
});

test('the log starts with a byte-order mark and every reader copes with it', async () => {
  const s = setup('done');
  await runAutopilot({ ...s, ticket: '7' });
  const raw = readFileSync(join(s.work, 'autopilot.log'));
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.match(lastLog(s.work, 50)[0], /^\d{4}-/);
  const r = runStatus(s.work);
  assert.equal(r.cap, 10);
  assert.ok(r.sessions >= 1);
});

test('check-work converge refuses a ledger line that was not marked restored', () => {
  const w = tmp();
  mkdirSync(join(w, 'qa'));
  writeFileSync(join(w, 'qa', 'ledger.md'), '- fees 12 was 10.00 now 15.00 [restored]\n- fees 13 was 20.00 now 25.00\n');
  const problems = checkWork(w, 'converge').problems.join('\n');
  assert.match(problems, /fees 13 was 20\.00 now 25\.00/);
  assert.doesNotMatch(problems, /fees 12/);
});

test('--until: the runner stops after that step, and the session is told so', async () => {
  const t = setup('one');
  const r = await runAutopilot({ ...t, ticket: '7', maxCostUsd: 10, until: 'setup' });
  assert.equal(r.reason, 'until');
  assert.equal(r.sessions, 1);
  assert.match(readFileSync(join(t.work, 'autopilot.log'), 'utf8'), /stop: until setup\n$/);
  assert.match(sessionPrompt({ ticket: '7', until: 'brief' }), /stop after the step brief/);
  assert.match(renderStatus({ ...runStatus(t.work), stop: 'until setup' }, 'en'), /stopped where you asked/);
  assert.doesNotMatch(sessionPrompt({ ticket: '7' }), /stop after/);
});

test('autopilot --until with an unknown step exits 1 naming the steps', async () => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [script, 'autopilot', '--ticket', '7', '--root', tmp(), '--until', 'nope'], { encoding: 'utf8', env: { ...process.env, NQT_DATA_DIR: tmp() } });
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /--until.*analysis/s);
});
