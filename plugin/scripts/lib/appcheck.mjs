import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { walkFiles } from './files.mjs';
import { killTree } from './proc.mjs';

const norm = (p) => String(p ?? '').replace(/\\/g, '/').toLowerCase();
const ABSOLUTE = /(^|[\s"'=])([A-Za-z]:[\\/]|\/(?!\/))/;
// The command line without its first token (the executable, often an absolute path itself).
const argsOf = (cmd) => String(cmd ?? '').trim().replace(/^("[^"]*"|\S+)/, '');
const WATCH =/--watch|\bwatch\b|vite|webpack(-dev)?-server|next dev|nodemon|ts-node-dev|tsx watch|ng serve|dotnet watch/i;

// Is `root` itself, or a path under it, named in `text`? "…/ticket-1" is not part of "…/ticket-1f".
function inside(text, root) {
  const t = norm(text);
  const r = norm(root).replace(/\/+$/, '');
  for (let i = t.indexOf(r); r && i !== -1; i = t.indexOf(r, i + 1)) if (/^(?:$|[\/\s"';])/.test(t.slice(i + r.length))) return true;
  return false;
}

// project.md: appPolicy auto (default: the team starts and stops the app) | ask (ask the owner first) | owner-runs (only the owner does).
export const APP_POLICIES = ['auto', 'ask', 'owner-runs'];
export const appPolicyOf = (v) => (APP_POLICIES.includes(String(v)) ? String(v) : 'auto');

// Under owner-runs any server that answers on the port is accepted, whoever started it.
export function judgeForPolicy(result, policy) {
  if (policy === 'owner-runs') {
    if (result.status === 'free') return { ...result, status: 'owner-start', advice: 'the owner runs the app and nothing answers on this port: ask the owner to start it (never start it yourself), then check again' };
    return { ...result, status: 'current', advice: `the owner runs the app: what answers on this port is accepted${result.pid ? ` (pid ${result.pid})` : ''}` };
  }
  if (policy === 'ask' && result.status !== 'current') return { ...result, advice: `${result.advice}; the owner asked to be asked first: log the question (ask --id approval-next) and wait for the yes before starting or stopping anything` };
  return result;
}

// Pure decision: is the process on the port this ticket folder's app, and is it
// running the current code? A watching dev server reloads by itself.
export function judgeApp({ port, owner, root, newestChange }) {
  if (!owner) return { port, status: 'free', advice: 'nothing listens on this port: start the app from this ticket folder' };
  const inRoot = inside(owner.commandLine, root) || (owner.cwd ? inside(owner.cwd, root) : false);
  // Without a cwd, a command line whose arguments hold no absolute path
  // ("node dist/main.js") cannot say which folder it runs from.
  const knowable = inRoot || owner.cwd || ABSOLUTE.test(argsOf(owner.commandLine));
  const watching = WATCH.test(owner.commandLine ?? '');
  const startedAt = owner.startedAt ? new Date(owner.startedAt) : null;
  const stale = !watching && startedAt && newestChange && newestChange > startedAt;
  const status = !knowable ? 'unknown' : !inRoot ? 'other-folder' : stale ? 'stale' : 'current';
  const advice = {
    unknown: 'cannot tell which folder this app runs from (started with relative paths): restart it from this ticket folder with absolute paths',
    'other-folder': 'the port belongs to an app started from another folder: stop it (after telling the owner) and start this ticket\'s app',
    stale: 'the app started before the latest code change and does not reload by itself: restart it',
    current: 'the app on this port runs this folder\'s current code',
  }[status];
  return { port, status, pid: owner.pid, watching, startedAt: owner.startedAt ?? null, commandLine: String(owner.commandLine ?? '').slice(0, 160), advice };
}

function ownerWindows(port) {
  const ps = `$c = Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"; [pscustomobject]@{ pid = $c.OwningProcess; commandLine = $p.CommandLine; startedAt = $p.CreationDate.ToString('o') } | ConvertTo-Json -Compress }`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' });
  const out = (r.stdout ?? '').trim();
  return out ? JSON.parse(out) : null;
}

function ownerPosix(port) {
  const r = spawnSync('lsof', ['-nP', `-iTCP:${Number(port)}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' });
  const pid = (r.stdout ?? '').trim().split('\n')[0];
  if (!pid) return null;
  const ps = spawnSync('ps', ['-o', 'lstart=,args=', '-p', pid], { encoding: 'utf8' }).stdout.trim();
  const cwd = spawnSync('lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn'], { encoding: 'utf8' }).stdout.split('\n').find((l) => l.startsWith('n'))?.slice(1);
  const m = /^(\w{3} \w{3}\s+\d+ [\d:]+ \d{4})\s+(.*)$/.exec(ps);
  return { pid: Number(pid), commandLine: m?.[2] ?? ps, startedAt: m ? new Date(m[1]).toISOString() : null, cwd };
}

export function newestChange(root) {
  let newest = 0;
  for (const p of walkFiles(root)) {
    try {
      newest = Math.max(newest, statSync(p).mtimeMs);
    } catch { /* file vanished */ }
  }
  return newest ? new Date(newest) : null;
}

// The only way an agent or the runner ends an app: a port's process is ended when it runs from
// `root`, never one from another folder or one whose folder cannot be told. `since` keeps apps that
// were already running before that moment.
export function stopApps({ ports, root, since = null, check = appCheck, kill = killTree }) {
  return ports.map((port) => {
    const a = check({ port, root });
    if (a.status === 'free') return { port, stopped: false, why: 'nothing listens on it' };
    if (a.status !== 'current' && a.status !== 'stale') return { port, pid: a.pid, stopped: false, why: a.status === 'unknown' ? 'cannot tell which folder its process runs from' : 'its process was started from another folder' };
    if (since && !(Date.parse(a.startedAt) >= since.getTime())) return { port, pid: a.pid, stopped: false, why: 'it was already running before' };
    kill(a.pid);
    return { port, pid: a.pid, stopped: true };
  });
}

export function appCheck({ port, root }) {
  const owner = process.platform === 'win32' ? ownerWindows(port) : ownerPosix(port);
  return judgeApp({ port, owner, root, newestChange: owner ? newestChange(root) : null });
}
