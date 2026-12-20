// Processes the plugin starts and must be able to end completely, later or from another run.
import { spawnSync } from 'node:child_process';

// Ends a process and everything it started. On other systems than Windows the process must
// have been spawned with `detached: true` (its own group); otherwise only itself is ended.
export function killTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') return void spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  for (const target of [-pid, pid]) {
    try { process.kill(target, 'SIGKILL'); return; } catch { /* no such group: the process alone */ }
  }
}

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// The pids whose command line contains `marker` (a UUID given to the process when it was started), or
// null when the system cannot be asked. Pids alone do not do: on Windows the shell between the
// runner and the session dies with the runner while the session lives on, and pids are reused.
export function pidsWith(marker) {
  if (!/^[\w-]{16,}$/.test(String(marker))) return [];
  const win = process.platform === 'win32';
  const r = win
    ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; Get-CimInstance Win32_Process -Filter "CommandLine LIKE '%${marker}%'" | Where-Object { $_.ProcessId -ne $PID } | ForEach-Object { $_.ProcessId }`], { encoding: 'utf8', timeout: 30000, windowsHide: true })
    : spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', timeout: 30000, maxBuffer: 1 << 26 });
  if (r.status !== 0) return null;
  const lines = String(r.stdout).split(/\r?\n/);
  return (win ? lines : lines.filter((l) => l.includes(marker))).map((l) => parseInt(l, 10)).filter((n) => n > 0);
}
