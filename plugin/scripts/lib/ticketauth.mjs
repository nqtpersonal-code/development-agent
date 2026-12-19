import { spawnSync } from 'node:child_process';

const TOOLS = { gitlab: 'glab', github: 'gh' };

// cmd is an argv array, e.g. ['glab', 'auth', 'status']
const defaultRun = (cmd) => spawnSync(cmd[0], cmd.slice(1), { encoding: 'utf8', shell: false });

export function ticketAuth(system, { run = defaultRun } = {}) {
  const tool = TOOLS[system];
  if (!tool) throw new Error(`ticket system must be gitlab or github, got: ${system}`);
  const login = `${tool} auth login`;
  const r = run([tool, 'auth', 'status']) ?? {};
  if (r.error?.code === 'ENOENT' || r.status === 127) {
    return { status: 'missing-tool', tool, login, detail: `${tool} is not installed` };
  }
  if (r.status === 0) return { status: 'ok', tool, login, detail: '' };
  const detail = String(r.stderr || r.stdout || r.error?.message || `${tool} auth status failed`).trim();
  return { status: 'not-logged-in', tool, login, detail };
}
