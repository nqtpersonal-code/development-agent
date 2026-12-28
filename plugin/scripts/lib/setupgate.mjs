// "setup=done" needs proof that setup ran: the project's settings exist and the work is on the
// ticket's own branch. A lead that skips the step would otherwise only be caught at implement.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFrontmatter } from './frontmatter.mjs';
import { listRepos } from './workspace.mjs';
import { sameTicketBranches } from './branchcheck.mjs';

export function setupProblem(state, dataDir) {
  const root = state?.root;
  if (!root || !existsSync(root)) return null; // a ticket started before the root was kept
  const file = join(dataDir, 'projects', state.project, 'project.md');
  if (!existsSync(file)) return 'setup did not run: there is no project.md for this project. Dispatch nqt:setup first.';
  if (state.flags?.branch === 'kept') return null;
  const fm = parseFrontmatter(readFileSync(file, 'utf8')).data ?? {};
  if (typeof fm.branchPattern === 'string' && !fm.branchPattern.includes('{ticket}')) return null;
  const repos = listRepos(root);
  const branches = (repos.length ? repos.map((r) => r.dir) : ['.'])
    .map((dir) => spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: join(root, dir), encoding: 'utf8' }))
    .filter((r) => r.status === 0).map((r) => r.stdout.trim());
  if (!branches.length) return null; // not a git project
  const ticket = String(state.ticket).replace(/^#/, '');
  if (branches.some((b) => sameTicketBranches([b], ticket).length || new RegExp(`^${ticket}(?:$|[_.-])`).test(b))) return null;
  return `no ticket branch yet (on ${branches.join(', ')}, the base branch or another one): setup did not run. Dispatch nqt:setup, or make the branch with branch-check --create; the owner chose to stay on the current branch → state --flag branch=kept.`;
}
