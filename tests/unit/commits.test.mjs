import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmp } from '../helpers/tmp.mjs';
import { commitProblems } from '../../plugin/scripts/lib/commits.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';

const git = (dir, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.t', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' });
function repo() {
  const root = tmp();
  git(root, 'init', '-q', '-b', 'main');
  writeFileSync(join(root, 'a.txt'), 'one\n');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'base');
  git(root, 'switch', '-q', '-c', 'feature/1');
  return root;
}

test('the change must be committed, with nothing forgotten in the working tree', () => {
  const root = repo();
  assert.match(commitProblems({ root, base: 'main' }).problems.join(), /never committed/);
  writeFileSync(join(root, 'a.txt'), 'two\n');
  git(root, 'commit', '-qam', 'change');
  assert.deepEqual(commitProblems({ root, base: 'main' }), { problems: [], warnings: [] });
  writeFileSync(join(root, 'a.txt'), 'three\n');
  writeFileSync(join(root, 'new.txt'), 'x\n');
  const r = commitProblems({ root, base: 'main' });
  assert.match(r.problems.join(), /a\.txt\) *: commit them|changes that are not committed \(a\.txt\)/);
  assert.match(r.warnings.join(), /new\.txt/);
});

test('a missing or odd base branch falls back to main or master; several repos count together', () => {
  const root = repo();
  writeFileSync(join(root, 'a.txt'), 'two\n');
  git(root, 'commit', '-qam', 'change');
  assert.deepEqual(commitProblems({ root, base: 'dev' }).problems, []);
  const outer = tmp();
  for (const n of ['be', 'fe']) { mkdirSync(join(outer, n)); git(join(outer, n), 'init', '-q', '-b', 'main'); writeFileSync(join(outer, n, 'f'), '1'); git(join(outer, n), 'add', '.'); git(join(outer, n), 'commit', '-qm', 'base'); git(join(outer, n), 'switch', '-q', '-c', 'feature/1'); }
  writeFileSync(join(outer, 'be', 'f'), '2');
  git(join(outer, 'be'), 'commit', '-qam', 'change');
  assert.deepEqual(commitProblems({ root: outer, base: 'main' }).problems, [], 'one repo with commits is enough: the other was not touched');
});

test('check-work implement checks the repos only when it is given the project folder', () => {
  const work = tmp();
  writeFileSync(join(work, 'implementation-notes.md'), '# notes\n');
  const root = repo();
  assert.deepEqual(checkWork(work, 'implement').problems, []);
  assert.match(checkWork(work, 'implement', { root, base: 'main' }).problems.join(), /never committed/);
});

test('a bug handled because the request needs it must name the requirement it protects', () => {
  const work = tmp();
  const notes = (body) => writeFileSync(join(work, 'implementation-notes.md'), `# notes\n## Handled because the request needs it\n${body}\n## Already in the system\n- x\n`);
  notes('none');
  assert.deepEqual(checkWork(work, 'implement').problems, []);
  notes('- orphan attendance rows are skipped in the new total (TC16)');
  assert.deepEqual(checkWork(work, 'implement').problems, []);
  notes('- fixed the old date helper on the way');
  assert.match(checkWork(work, 'implement').problems.join(), /name the requirement \(TC<n> or G<n>\)/);
});
