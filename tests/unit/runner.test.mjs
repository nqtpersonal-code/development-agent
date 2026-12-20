// The automatic runner and the Claude session it starts: never two sessions on one ticket,
// also when a session hangs or the runner is killed while its session keeps working.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { runAutopilot } from '../../plugin/scripts/lib/autopilot.mjs';
import { runnerStatus } from '../../plugin/scripts/lib/runnerlock.mjs';
import { killTree, pidsWith } from '../../plugin/scripts/lib/proc.mjs';
import { newState, readState, setWaiting, writeState } from '../../plugin/scripts/lib/state.mjs';

const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(check, what, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
const SLOW = "const fs=require('fs');fs.appendFileSync(process.env.PIDS,process.pid+'\\n');setTimeout(()=>{},60000);";
function setup(code = SLOW) {
  const data = tmp(), work = join(data, 'work', 'sample', '7'), pids = join(data, 'pids.txt');
  writeState(work, newState('sample', '7'));
  const fake = join(data, 'fake.cjs');
  writeFileSync(fake, code);
  process.env.PIDS = pids;
  const sessions = () => (existsSync(pids) ? readFileSync(pids, 'utf8').trim().split('\n').map(Number) : []);
  const env = { ...process.env, NQT_DATA_DIR: data, NQT_CLAUDE_CMD: `"${process.execPath}" "${fake}"`, PIDS: pids };
  const args = ['autopilot', '--ticket', '7', '--project', 'sample', '--root', data, '--skip-proposal'];
  return { data, work, sessions, env, args, claude: env.NQT_CLAUDE_CMD, cli: (...a) => spawnSync(process.execPath, [script, ...args, ...a], { env, encoding: 'utf8', cwd: data }) };
}

test('a session that runs too long is ended with everything it started, and the lock is gone', async () => {
  const s = setup();
  const r = await runAutopilot({ root: s.data, work: s.work, ticket: '7', claude: s.claude, sessionTimeoutMs: 1500 });
  assert.equal(r.reason, 'error');
  assert.match(r.detail, /longer than/);
  const [pid] = s.sessions();
  await until(() => !alive(pid), 'the session to end');
  assert.equal(existsSync(join(s.work, 'autopilot.lock')), false);
});

test('a killed runner leaves its session: a new runner refuses, --stop ends it, then a run can start', async () => {
  const s = setup();
  const runner = spawn(process.execPath, [script, ...s.args], { env: s.env, cwd: s.data, stdio: 'ignore' });
  const pid = await until(() => s.sessions()[0], 'the first session');
  await until(() => runnerStatus(s.work).sessionId, 'the session id in the lock');
  const gone = new Promise((r) => runner.once('exit', r));
  process.kill(runner.pid, 'SIGKILL');
  await gone;
  try {
    assert.ok(alive(pid), 'the session outlives its runner');
    const st = runnerStatus(s.work);
    assert.equal(st.running, false);
    assert.ok(st.orphan?.pids.length);
    const again = s.cli();
    assert.equal(again.status, 1);
    assert.match(again.stdout, /still works/);
    assert.equal(s.sessions().length, 1, 'no second session');
    const stop = s.cli('--stop');
    assert.equal(stop.status, 0, stop.stdout + stop.stderr);
    await until(() => !alive(pid), 'the orphan to end');
    assert.deepEqual(runnerStatus(s.work), { running: false });
  } finally {
    if (alive(pid)) process.kill(pid, 'SIGKILL');
  }
});

test('--stop ends a running runner and its session; with nothing running it says so', async () => {
  const s = setup();
  assert.match(s.cli('--stop').stdout, /nothing to stop/);
  const runner = spawn(process.execPath, [script, ...s.args], { env: s.env, cwd: s.data, stdio: 'ignore' });
  const gone = new Promise((r) => runner.once('exit', r));
  const pid = await until(() => s.sessions()[0], 'the session');
  await until(() => runnerStatus(s.work).sessionId, 'the session id in the lock');
  assert.equal(s.cli('--stop').status, 0);
  await gone;
  await until(() => !alive(pid), 'the session to end');
  assert.match(readFileSync(join(s.work, 'autopilot.log'), 'utf8'), /stop: stopped/);
});

test('a process is found by the marker on its command line, and only while it works', async () => {
  const id = randomUUID();
  assert.deepEqual(pidsWith(id), []);
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},30000)', id], { stdio: 'ignore', detached: process.platform !== 'win32' });
  const gone = new Promise((r) => child.once('exit', r));
  assert.deepEqual(pidsWith(id), [child.pid]);
  const w = tmp();
  const dead = spawnSync(process.execPath, ['-e', '0']).pid;
  writeFileSync(join(w, 'autopilot.lock'), JSON.stringify({ pid: dead, startedAt: new Date().toISOString(), session: { id, startedAt: new Date().toISOString() } }));
  assert.deepEqual(runnerStatus(w).orphan.pids, [child.pid]);
  killTree(child.pid);
  await gone;
  assert.deepEqual(runnerStatus(w), { running: false });
  assert.deepEqual(pidsWith("x' OR 1=1 --"), []);
});

test('a question left waiting before the run does not stop it after every session', async () => {
  const s = setup("console.log(JSON.stringify({is_error:false,result:'ok',total_cost_usd:0}))");
  setWaiting(s.work, { kind: 'question', text: 'ba-Q1: cũ' });
  const r = await runAutopilot({ root: s.data, work: s.work, ticket: '7', claude: s.claude });
  assert.equal(r.reason, 'stuck');
  assert.equal(readState(s.work).waitingFor, null);
});

test('--feedback must name a file that exists', () => {
  const s = setup();
  for (const a of [['--feedback'], ['--feedback', join(s.data, 'none.md')]]) {
    const r = s.cli(...a);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /feedback/);
  }
  assert.equal(s.sessions().length, 0);
});
