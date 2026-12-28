// /nqt:review-branch: a branch reviewed without a ticket; its results live in DATA/reviews/<project>/<branch>/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

// A branch that renames a function, leaves debugging behind, in a project with one pitfall.
function riskyRepo() {
  const dir = tmp();
  const g = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@example.com'); g('config', 'user.name', 't');
  writeFileSync(join(dir, 'fee.js'), 'export function feeTotal(a) {\n  return a;\n}\n');
  writeFileSync(join(dir, 'use.js'), 'feeTotal(1);\n');
  g('add', '.'); g('commit', '-qm', 'base');
  g('switch', '-q', '-c', 'topic/r-1');
  writeFileSync(join(dir, 'fee.js'), 'export function feeSum(a) {\n  debugger;\n  return a;\n}\n');
  g('commit', '-qam', 'rename'); g('switch', '-q', 'main');
  const data = tmp();
  mkdirSync(join(data, 'projects', 'p'), { recursive: true });
  writeFileSync(join(data, 'projects', 'p', 'pitfalls.md'), '# Pitfalls\n- 2026-09-30 · Deleted students must be filtered out\n');
  return { dir, data };
}
function prep() {
  const { dir, data } = riskyRepo();
  const r = run(data, 'review-branch-prep', '--root', dir, '--branch', 'topic/r-1', '--base', 'main', '--project', 'p');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return { dir, data, out: r.stdout, work: /WORK="([^"]+)"/.exec(r.stdout)[1] };
}

test('review-branch-prep runs the checks itself and writes them with the pitfalls', () => {
  const { out, work } = prep();
  assert.match(out, /checks: .*checks\.md/);
  const checks = readFileSync(join(work, 'checks.md'), 'utf8');
  assert.match(checks, /^- S1 · fee\.js:2 \[debugger/m);
  assert.match(checks, /^- R1 · feeTotal \(function, renamed\) · used at use\.js:1$/m);
  assert.match(checks, /## Files that usually change together\n+none/);
  assert.match(checks, /^- P1 · Deleted students must be filtered out/m);
  assert.match(readFileSync(join(work, 'reach.md'), 'utf8'), /feeTotal \| function \| renamed \| use\.js:1/);
});

test('check-work review-branch wants a verdict for every item the script found', () => {
  const { data, work } = prep();
  const check = () => run(data, 'check-work', work, '--step', 'review-branch');
  assert.match(check().stdout, /review\.md is missing/);
  const head = '# Review\n## Findings\n### important\n1. important · who: dev · feeTotal was renamed\n## Used outside the diff\n| feeTotal | use.js:1 | broken | missing |\n';
  writeFileSync(join(work, 'review.md'), `${head}## Script checks\n- S1 · finding 1\n- R1\n`);
  const r = check();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /R1 has no verdict/);
  assert.match(r.stdout, /P1 has no verdict/);
  assert.doesNotMatch(r.stdout, /S1 has no verdict/);
  writeFileSync(join(work, 'review.md'), `${head}## Script checks\n- S1 · finding 1\n- R1 · finding 1\n- P1 · does not apply: no student query\n`);
  assert.equal(check().status, 0, check().stdout);
});

test('a second prep keeps the old review aside, so it cannot pass for the new one', () => {
  const { dir, data, work } = prep();
  writeFileSync(join(work, 'review.md'), 'old\n');
  run(data, 'review-branch-prep', '--root', dir, '--branch', 'topic/r-1', '--base', 'main', '--project', 'p');
  assert.equal(existsSync(join(work, 'review.md')), false);
  assert.equal(readFileSync(join(work, 'review.previous.md'), 'utf8'), 'old\n');
});
