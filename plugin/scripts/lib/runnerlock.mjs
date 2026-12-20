// WORK/autopilot.lock: at most one autopilot runner per ticket, and at most one session.
// It names the runner and the Claude session it started: a killed runner can leave that session
// working, and a second one must not join it.
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';
import { killTree, pidAlive, pidsWith } from './proc.mjs';

const lockFile = (work) => join(work, 'autopilot.lock');
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function alive({ pid, startedAt }) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  // A lock older than the last boot: its pid may belong to another program now.
  if (Date.parse(startedAt) < Date.now() - uptime() * 1000 - 5 * 60 * 1000) return false;
  return pidAlive(pid);
}

// The session a dead runner left working, or null. `sure: false`: the system could not be asked;
// it then counts as working, because two sessions on one ticket are worse than a refusal.
function orphanOf(l) {
  if (!l?.session?.id || alive(l)) return null;
  const pids = pidsWith(l.session.id);
  if (pids?.length === 0) return null;
  return { pids: pids ?? [], startedAt: l.session.startedAt, sure: pids !== null };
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
  if (l && alive(l)) return { running: true, pid: l.pid, startedAt: l.startedAt, ...(l.session ? { sessionId: l.session.id } : {}) };
  const orphan = orphanOf(l);
  return orphan ? { running: false, orphan } : { running: false };
}

// Ends the runner and its session, whichever still works. { stopped: [what] }.
export function stopRunner(work) {
  const l = read(lockFile(work));
  const stopped = [];
  if (l && alive(l)) {
    killTree(l.pid); // first, or it would start the next session
    stopped.push(`runner (pid ${l.pid})`);
  }
  if (l?.session?.id) {
    const pids = pidsWith(l.session.id);
    if (pids === null) throw new Error(`${stopped.length ? `stopped ${stopped[0]}, but ` : ''}the system could not say whether its Claude session still works: look for "${l.session.id}" in the running processes and end it yourself`);
    for (const pid of pids) killTree(pid);
    if (pids.length) stopped.push(`its Claude session (pid ${pids.join(', ')})`);
  }
  if (l) rmSync(lockFile(work), { force: true });
  return { stopped };
}

// { ok: true, release, session(id) } or { ok: false, pid, startedAt } of the runner already
// working, with `orphan: true` when it is a session whose runner is gone.
export function acquireRunnerLock(work) {
  mkdirSync(work, { recursive: true });
  const file = lockFile(work);
  const guard = `${file}.takeover`;
  const me = { pid: process.pid, startedAt: new Date().toISOString() };
  const mine = JSON.stringify(me);
  // Written through a rename, so a reader never sees half a file.
  const session = (id) => {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...me, session: id ? { id, startedAt: new Date().toISOString() } : undefined }));
    for (let i = 0; ; i++) {
      try { renameSync(tmp, file); return; } catch (e) { if (i > 40) throw e; pause(25); }
    }
  };
  const release = () => {
    if (read(file)?.pid === process.pid) rmSync(file, { force: true });
  };
  for (let i = 0; i < 200; i++) {
    if (create(file, mine)) return { ok: true, release, session };
    const held = read(file);
    if (held && alive(held)) return { ok: false, pid: held.pid, startedAt: held.startedAt };
    const orphan = held && orphanOf(held);
    if (orphan) return { ok: false, orphan: true, pid: orphan.pids.join(', ') || 'unknown', startedAt: orphan.startedAt };
    // A dead runner's lock is removed by one starter at a time, re-read under the guard,
    // so nobody can remove the lock another starter has just taken.
    if (held && create(guard, mine)) {
      try {
        const now = read(file);
        if (now && !alive(now) && !orphanOf(now)) rmSync(file, { force: true });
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
  throw new Error(`cannot take ${file}: if no autopilot runs on this ticket, delete it and ${guard}`);
}
