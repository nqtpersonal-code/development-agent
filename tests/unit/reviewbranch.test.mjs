// /nqt:review-branch: a branch reviewed without a ticket; its results live in DATA/reviews/<project>/<branch>/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';

const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));

function repo() {
  const dir = tmp();
  const g = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  writeFileSync(join(dir, 'a.txt'), 'one\n'); g('add', '.'); g('commit', '-qm', 'base');
  g('switch', '-q', '-c', 'topic/x-1');
  writeFileSync(join(dir, 'b.txt'), 'debugger;\n'); g('add', '.'); g('commit', '-qm', 'topic');
  g('switch', '-q', 'main');
  return dir;
}
const run = (data, ...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', env: { ...process.env, NQT_DATA_DIR: data } });

test('review-branch-prep makes the review folder and counts the changed files', () => {
  const dir = repo();
  const data = tmp();
  const r = run(data, 'review-branch-prep', '--root', dir, '--branch', 'topic/x-1', '--base', 'main', '--project', 'p');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /changed files: 1/);
  assert.match(r.stdout, /checked out: no/);
  const work = /WORK="([^"]+)"/.exec(r.stdout)[1];
  assert.ok(work.replace(/\\/g, '/').startsWith(data.replace(/\\/g, '/')), work);
  assert.match(work, /reviews\/p\/topic-x-1$/);
  assert.ok(existsSync(work));
});

test('an unknown branch is refused', () => {
  const r = run(tmp(), 'review-branch-prep', '--root', repo(), '--branch', 'nope', '--base', 'main', '--project', 'p');
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /nope/);
});

test('silenced and diff-reach read a branch that is not checked out with --head', () => {
  const dir = repo();
  const r = run(tmp(), 'silenced', '--root', dir, '--base', 'main', '--head', 'topic/x-1');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /b\.txt:1 \[debugger/);
});

test('changeOf reads a branch that is not checked out with head', async () => {
  const { changeOf } = await import('../../plugin/scripts/lib/reviewscope.mjs');
  const dir = repo();
  const c = changeOf(dir, 'main', 'topic/x-1');
  assert.deepEqual(c.changed.map((x) => x.path), ['b.txt']);
  assert.ok(c.all.has('b.txt'));
  assert.deepEqual(changeOf(dir, 'main').changed, []);
});

test('brief-for --out writes the brief to a file, so no shell redirect is needed', () => {
  const out = join(tmp(), 'feedback-src', '1', 'brief.md');
  const r = run(tmp(), 'brief-for', 'feedback-sorter', '--out', out);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(readFileSync(out, 'utf8'), /feedback-sorter/);
});
