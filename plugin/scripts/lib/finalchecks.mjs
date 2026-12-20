// The project's own unit tests, lint and type check, run once at the end: only after
// the owner said the result is good enough (the steps before never run them).
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { codeStamp } from './graphify.mjs';

const FILE = 'final-checks.json';
const NAMES = { 'unit-tests': 'runTests', 'lint-types': 'runChecks' };
const isSet = (cmd) => typeof cmd === 'string' && cmd.trim() !== '' && cmd.trim().toLowerCase() !== 'none';

function killTree(child) {
  // The shell's children outlive it on Windows unless the whole tree is ended.
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
}

function runOne({ name, cmd, root, log, timeoutMs }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const fd = openSync(log, 'w');
    const child = spawn(cmd, { shell: true, cwd: root, stdio: ['ignore', fd, fd], detached: process.platform !== 'win32', env: { ...process.env, CI: '1' } });
    let note = '';
    const timer = setTimeout(() => { note = `timed out after ${Math.round(timeoutMs / 1000)} s`; killTree(child); }, timeoutMs);
    let settled = false;
    const end = (exit, why) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      closeSync(fd);
      const ok = exit === 0 && !note;
      resolve({ name, cmd, status: ok ? 'pass' : 'fail', exit, note: note || why || '', seconds: Math.round((Date.now() - started) / 1000) });
    };
    child.on('error', (e) => end(null, e.message));
    child.on('exit', (code, signal) => end(code, signal ? `ended by ${signal}` : ''));
  });
}

// One after the other on purpose: a test run and a compiler check can write the same
// build folders (bin/obj, dist), which makes both unreliable when they overlap.
export async function runFinalChecks({ work, root, runTests, runChecks, timeoutMs = 30 * 60 * 1000 }) {
  mkdirSync(join(work, 'checks'), { recursive: true });
  const checks = [];
  for (const [name, cmd] of [['unit-tests', runTests], ['lint-types', runChecks]]) {
    checks.push(isSet(cmd)
      ? await runOne({ name, cmd: cmd.trim(), root, log: join(work, 'checks', `${name}.log`), timeoutMs })
      : { name, status: 'none', note: `no ${NAMES[name]} in project.md` });
  }
  // Taken after the run: a tool that rewrites files (snapshots, --fix) is part of what was checked.
  const result = { at: new Date().toISOString(), stamp: codeStamp(root), checks };
  writeFileSync(join(work, FILE), JSON.stringify(result, null, 2), 'utf8');
  return result;
}

function readResult(work) {
  const f = join(work, FILE);
  if (!existsSync(f)) return null;
  try {
    const r = JSON.parse(readFileSync(f, 'utf8'));
    return Array.isArray(r?.checks) ? r : null;
  } catch {
    return null;
  }
}

// The owner keeps a failure that this ticket did not cause (or accepts it knowingly).
export function acceptFailure(work, name, reason) {
  if (!String(reason ?? '').trim()) throw new Error('--accept needs a --reason (why the owner accepts this failure)');
  const r = readResult(work);
  const c = r?.checks.find((x) => x.name === name);
  if (c?.status !== 'fail') throw new Error(`${name} did not fail in the last final checks`);
  c.accepted = String(reason).trim();
  writeFileSync(join(work, FILE), JSON.stringify(r, null, 2), 'utf8');
  return c;
}

export function finalCheckProblems(work, root) {
  const r = readResult(work);
  if (!r) return ['the final checks have not run (nqt.mjs final-checks)'];
  const out = r.checks.filter((c) => c.status === 'fail' && !c.accepted)
    .map((c) => `${c.name} failed${c.note ? ` (${c.note})` : ''}: see checks/${c.name}.log; fix it, or record the owner's acceptance with --accept ${c.name} --reason "…"`);
  if (root && r.stamp && codeStamp(root) !== r.stamp) out.push('the code changed since the final checks: run them again');
  return out;
}

export function logTail(work, name, n = 12) {
  const f = join(work, 'checks', `${name}.log`);
  if (!existsSync(f)) return [];
  return readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.trim()).slice(-n).map((l) => l.slice(0, 200));
}
