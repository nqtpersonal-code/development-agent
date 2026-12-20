// WORK/autopilot.lock: at most one autopilot runner per ticket.
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';

const lockFile = (work) => join(work, 'autopilot.lock');
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function alive({ pid, startedAt }) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  // A lock older than the last boot: its pid may belong to another program now.
  if (Date.parse(startedAt) < Date.now() - uptime() * 1000 - 5 * 60 * 1000) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// null: no lock file. An unreadable one is being written right now (or was cut off by a crash).
function read(file) {
  for (let i = 0; i < 20; i++) {
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      pause(25);
    }
  }
  return {};
}

function create(file, text) {
  try {
    writeFileSync(file, text, { flag: 'wx' });
    return true;
  } catch (e) {
    // EPERM/EBUSY: on Windows, a file another process is deleting at this moment.
    if (['EEXIST', 'EPERM', 'EBUSY'].includes(e.code)) return false;
    throw e;
  }
}

export function runnerStatus(work) {
  const l = read(lockFile(work));
  return l && alive(l) ? { running: true, pid: l.pid, startedAt: l.startedAt } : { running: false };
}

// { ok: true, release } or { ok: false, pid, startedAt } of the runner already working.
export function acquireRunnerLock(work) {
  mkdirSync(work, { recursive: true });
  const file = lockFile(work);
  const guard = `${file}.takeover`;
  const mine = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() });
  const release = () => {
    if (read(file)?.pid === process.pid) rmSync(file, { force: true });
  };
  for (let i = 0; i < 200; i++) {
    if (create(file, mine)) return { ok: true, release };
    const held = read(file);
    if (held && alive(held)) return { ok: false, pid: held.pid, startedAt: held.startedAt };
    // A dead runner's lock is removed by one starter at a time, re-read under the guard,
    // so nobody can remove the lock another starter has just taken.
    if (held && create(guard, mine)) {
      try {
        const now = read(file);
        if (now && !alive(now)) rmSync(file, { force: true });
      } finally {
        rmSync(guard, { force: true });
      }
      continue;
    }
    try {
      if (Date.now() - statSync(guard).mtimeMs > 30000) rmSync(guard, { force: true });
    } catch {}
    pause(50);
  }
  throw new Error(`cannot take ${file}: delete it if no autopilot runs on this ticket`);
}
