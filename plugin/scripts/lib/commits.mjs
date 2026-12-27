// What the implement step leaves in the repos: a change that is committed, and a working tree
// with nothing forgotten in it. The work files live outside the repos, so they never show here.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { listRepos } from './workspace.mjs';

const git = (dir, ...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });

// The first of the project's base branch (local or origin/), main, master that exists in the repo; null when none.
export function baseOf(dir, base) {
  for (const b of [base, base && `origin/${base}`, 'main', 'master'].filter(Boolean)) if (git(dir, 'rev-parse', '--verify', '--quiet', b).status === 0) return b;
  return null;
}

// { problems, warnings }: per repo the commits since the base, and the files changed but not committed.
export function commitProblems({ root, base }) {
  const problems = [];
  const warnings = [];
  let commits = 0;
  const repos = listRepos(root);
  if (!repos.length) return { problems, warnings: ['no git repository to check for commits'] };
  for (const r of repos) {
    const dir = r.dir === '.' ? root : join(root, r.dir);
    const b = baseOf(dir, base);
    if (b) commits += Number(git(dir, 'rev-list', '--count', `${b}..HEAD`).stdout.trim()) || 0;
    const tracked = [];
    const untracked = [];
    for (const l of git(dir, 'status', '--porcelain').stdout.split(/\r?\n/).filter(Boolean)) (l.startsWith('??') ? untracked : tracked).push(l.slice(3));
    const name = r.dir === '.' ? 'the repo' : r.dir;
    if (tracked.length) problems.push(`${name} has changes that are not committed (${tracked.slice(0, 4).join(', ')}${tracked.length > 4 ? ', …' : ''}): commit them, or undo what the plan did not ask for`);
    if (untracked.length) warnings.push(`${name} has new files that are not committed or ignored (${untracked.slice(0, 4).join(', ')}${untracked.length > 4 ? ', …' : ''}): commit those the change needs`);
  }
  if (!commits) problems.push('no commit on the feature branch since its base: the change was never committed');
  return { problems, warnings };
}
