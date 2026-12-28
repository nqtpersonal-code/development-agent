// Opens a file the team made (a mockup, a report) with the owner's default app, and nothing outside the data folder.
import { existsSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { spawn } from 'node:child_process';

export function openCommand(platform, path) {
  if (platform === 'win32') return { cmd: 'cmd', args: ['/c', 'start', '""', `"${path}"`], verbatim: true };
  if (platform === 'darwin') return { cmd: 'open', args: [path] };
  return { cmd: 'xdg-open', args: [path] };
}

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
const inside = (dir, p) => { const r = relative(real(dir), real(p)); return r !== '' && !r.startsWith('..') && !isAbsolute(r); };

const detached = (cmd, args, verbatim) => spawn(cmd, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: !!verbatim, windowsHide: true }).unref();

// Files to look at only: the default app of a script would run it.
const VIEWABLE = /\.(?:html?|md|txt|png|jpe?g|gif|svg|webp|pdf)$/i;

export function openFile(path, { dataDir, platform = process.platform, run = detached } = {}) {
  const p = resolve(String(path));
  if (!dataDir || !inside(dataDir, p)) return { ok: false, reason: `refused: ${p} is outside the data folder` };
  if (!VIEWABLE.test(p)) return { ok: false, reason: `refused: ${p} is not a page, picture or document to look at` };
  if (!existsSync(p)) return { ok: false, reason: `${p} does not exist` };
  const c = openCommand(platform, p);
  run(c.cmd, c.args, c.verbatim);
  return { ok: true, path: p };
}
