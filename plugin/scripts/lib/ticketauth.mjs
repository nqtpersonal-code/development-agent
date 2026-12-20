import { spawnSync } from 'node:child_process';

const TOOLS = { gitlab: 'glab', github: 'gh' };

// cmd is an argv array, e.g. ['glab', 'auth', 'status']
const defaultRun = (cmd, opts) => spawnSync(cmd[0], cmd.slice(1), { encoding: 'utf8', shell: false, ...opts });

export function ticketAuth(system, { run = defaultRun } = {}) {
  const tool = TOOLS[system];
  if (!tool) throw new Error(`ticket system must be gitlab or github, got: ${system}`);
  const login = `${tool} auth login`;
  const r = run([tool, 'auth', 'status'], { timeout: 30000 }) ?? {};
  if (r.error?.code === 'ENOENT' || r.status === 127) {
    return { status: 'missing-tool', tool, login, detail: `${tool} is not installed` };
  }
  if (r.status === 0) return { status: 'ok', tool, login, detail: '' };
  const detail = String(r.stderr || r.stdout || r.error?.message || `${tool} auth status failed`).trim();
  // No exit code: it hung or was cut off (network, a prompt), which says nothing about the login.
  if (typeof r.status !== 'number') return { status: 'no-answer', tool, login, detail };
  return { status: 'not-logged-in', tool, login, detail };
}
