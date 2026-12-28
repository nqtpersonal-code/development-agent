// Before a branch is made: other branches of the same ticket, the prefix by kind, and files left changed in the tree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameTicketBranches, prefixFor, dirtyVerdict } from '../../plugin/scripts/lib/branchcheck.mjs';

test('branches of the same ticket, by whole number, any prefix, local or remote', () => {
  assert.deepEqual(sameTicketBranches(['feature/42-x', 'bugfix/42', 'feature/142-y', 'origin/hotfix/42-z', 'main', 'feature/x-42'], '42'),
    ['feature/42-x', 'bugfix/42', 'origin/hotfix/42-z', 'feature/x-42']);
  assert.deepEqual(sameTicketBranches(['feature/70', 'feature/7-a'], '#7'), ['feature/7-a']);
});

test('prefix from the labels, then the kind', () => {
  assert.equal(prefixFor({}, { kind: 'bug' }), 'bugfix');
  assert.equal(prefixFor({}, { kind: 'hotfix' }), 'hotfix');
  assert.equal(prefixFor({}, { kind: 'feature' }), 'feature');
  assert.equal(prefixFor({ branchPrefixes: { urgent: 'hotfix' } }, { kind: 'feature', labels: ['urgent'] }), 'hotfix');
  assert.equal(prefixFor({ branchPrefixes: { bug: 'fix' } }, { kind: 'bug' }), 'fix');
});

test('dirty files: listed ones are restored, the others asked about, a timestamp-only change said so', () => {
  const status = [' M src/generated/schema.json', ' M src/app.ts', ' M public/build-info.txt', '?? notes.txt'];
  const diffs = {
    'src/generated/schema.json': '-a\n+b\n',
    'src/app.ts': '-const a = 1;\n+const a = 2;\n',
    'public/build-info.txt': '-built: 2026-12-01 10:00:00\n+built: 2026-12-28 09:15:02\n',
  };
  const v = dirtyVerdict(status, diffs, ['src/generated/**']);
  assert.deepEqual(v.restore, ['src/generated/schema.json']);
  assert.deepEqual(v.ask, [
    { file: 'src/app.ts', onlyTimestamp: false },
    { file: 'public/build-info.txt', onlyTimestamp: true },
  ]);
});

test('branch-check lists same-ticket branches and dirty files, restoring only the listed ones', async () => {
  const { spawnSync, execFileSync } = await import('node:child_process');
  const { writeFileSync, readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { tmp } = await import('../helpers/tmp.mjs');
  const repo = tmp();
  const g = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  writeFileSync(join(repo, 'a.txt'), 'one\n');
  writeFileSync(join(repo, 'stamp.txt'), 'built: 2026-12-01 10:00\n');
  g('add', '.'); g('commit', '-qm', 'x');
  g('branch', 'feature/42-old'); g('branch', 'feature/142-other');
  writeFileSync(join(repo, 'a.txt'), 'two\n');
  writeFileSync(join(repo, 'stamp.txt'), 'built: 2026-12-28 09:00\n');
  const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [script, 'branch-check', '--root', repo, '--ticket', '42', '--base', 'main', '--kind', 'bug'], { encoding: 'utf8', env: { ...process.env, NQT_DATA_DIR: tmp() } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /same-ticket branch: feature\/42-old · merged into main: yes/);
  assert.doesNotMatch(r.stdout, /142/);
  assert.match(r.stdout, /prefix: bugfix/);
  assert.match(r.stdout, /dirty: a\.txt\n/);
  assert.match(r.stdout, /dirty: stamp\.txt \(only a date or time/);
  assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8'), 'two\n');
});

test('a date in a branch name is not the ticket number', () => {
  assert.deepEqual(sameTicketBranches(['release/2024-12-01', 'hotfix/12-03-x', 'feature/12-fix', 'feature/a-12'], '12'), ['feature/12-fix', 'feature/a-12']);
});

async function scratchRepo() {
  const { execFileSync, spawnSync } = await import('node:child_process');
  const { writeFileSync, mkdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { tmp } = await import('../helpers/tmp.mjs');
  const repo = tmp();
  const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  writeFileSync(join(repo, 'a.txt'), 'one\n'); g('add', '.'); g('commit', '-qm', 'x');
  const data = tmp();
  mkdirSync(join(data, 'projects', 'p'), { recursive: true });
  writeFileSync(join(data, 'projects', 'p', 'project.md'), '---\nname: p\nbaseBranch: main\nbranchPattern: feature/{ticket}-{slug}\n---\n');
  const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
  const run = (...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', env: { ...process.env, NQT_DATA_DIR: data } });
  return { repo, g, data, run, join, writeFileSync, tmp };
}

test('branch-check --create makes the ticket branch from the base and prints it', async () => {
  const { repo, g, run } = await scratchRepo();
  const r = run('branch-check', '--root', repo, '--ticket', '7', '--project', 'p', '--base', 'origin/main', '--create', 'Trang Học sinh: SĐT phụ huynh');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /branch: feature\/7-trang-hoc-sinh-sdt-phu-huynh/);
  assert.equal(g('rev-parse', '--abbrev-ref', 'HEAD'), 'feature/7-trang-hoc-sinh-sdt-phu-huynh');
  assert.match(run('branch-check', '--root', repo, '--ticket', '7', '--project', 'p', '--create', 'again').stdout, /branch: feature\/7-trang-hoc-sinh-sdt-phu-huynh \(already on it\)/);
});

test('branch-check --create makes nothing when the tree is dirty or another branch holds the ticket', async () => {
  const { repo, g, run, join, writeFileSync } = await scratchRepo();
  writeFileSync(join(repo, 'a.txt'), 'two\n');
  assert.match(run('branch-check', '--root', repo, '--ticket', '7', '--project', 'p', '--create', 'x').stdout, /branch: not created — /);
  assert.equal(g('rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  g('checkout', '-q', '--', 'a.txt'); g('branch', 'bugfix/7-old');
  assert.match(run('branch-check', '--root', repo, '--ticket', '7', '--project', 'p', '--create', 'x').stdout, /branch: not created — /);
  assert.equal(g('rev-parse', '--abbrev-ref', 'HEAD'), 'main');
});

test('check-work implement refuses commits on the base branch', async () => {
  const { repo, g, data, join, writeFileSync, tmp } = await scratchRepo();
  const { checkWork } = await import('../../plugin/scripts/lib/workcheck.mjs');
  const { newState } = await import('../../plugin/scripts/lib/state.mjs');
  const w = tmp();
  writeFileSync(join(w, 'state.json'), JSON.stringify(newState('p', '7')));
  assert.match(checkWork(w, 'implement', { root: repo, dataDir: data }).problems.join('\n'), /on the base branch main/);
  g('switch', '-q', '-c', 'feature/7-x');
  assert.doesNotMatch(checkWork(w, 'implement', { root: repo, dataDir: data }).problems.join('\n'), /base branch/);
});
