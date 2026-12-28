import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmp } from '../helpers/tmp.mjs';
import { changedNames, diffReach } from '../../plugin/scripts/lib/diffreach.mjs';

const diff = (file, minus, plus) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1,${minus.length} +1,${plus.length} @@\n${minus.map((l) => `-${l}`).join('\n')}\n${plus.map((l) => `+${l}`).join('\n')}\n`;
const pick = (list) => list.map(({ name, kind, change }) => ({ name, kind, change }));

test('a function whose signature changed', () => {
  assert.deepEqual(pick(changedNames(diff('src/fee.ts', ['export function feeTotal(a, b) {'], ['export function feeTotal(a) {']))), [{ name: 'feeTotal', kind: 'function', change: 'changed' }]);
});

test('an unchanged declaration is not listed; a renamed one is', () => {
  assert.deepEqual(changedNames(diff('src/fee.ts', ['export function feeTotal(a) {', '  return a;'], ['export function feeTotal(a) {', '  return a + 1;'])), []);
  assert.deepEqual(pick(changedNames(diff('src/fee.ts', ['export function feeTotal(a) {'], ['export function feeSum(a) {']))), [{ name: 'feeTotal', kind: 'function', change: 'renamed' }]);
});

test('a removed translation key, a renamed or dropped column, a removed route and enum value', () => {
  assert.deepEqual(pick(changedNames(diff('src/i18n/en.json', ['  "students.save": "Save",'], []))), [{ name: 'students.save', kind: 'key', change: 'removed' }]);
  assert.deepEqual(pick(changedNames(diff('db/m1.sql', [], ['ALTER TABLE students RENAME COLUMN dob TO birth_date;', 'ALTER TABLE fees DROP COLUMN old_amount;']))), [
    { name: 'dob', kind: 'column', change: 'renamed' }, { name: 'old_amount', kind: 'column', change: 'removed' }]);
  assert.deepEqual(pick(changedNames(diff('src/students.controller.ts', ["  @Get('export')"], []))), [{ name: 'export', kind: 'route', change: 'removed' }]);
  assert.deepEqual(pick(changedNames(diff('src/status.ts', ["  ARCHIVED = 'archived',"], []))), [{ name: 'ARCHIVED', kind: 'enum', change: 'removed' }]);
});

test('diffReach finds the uses outside the change, in every spelling', () => {
  const root = tmp();
  const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: root, encoding: 'utf8' });
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'fee.ts'), 'export function feeTotal(a, b) {\n  return a + b;\n}\n');
  writeFileSync(join(root, 'src', 'report.sql'), 'select fee_total(1, 2);\n');
  writeFileSync(join(root, 'src', 'other.ts'), 'const x = 1;\n');
  git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-qm', 'base');
  git('checkout', '-qb', 'topic');
  writeFileSync(join(root, 'src', 'fee.ts'), 'export function feeTotal(a) {\n  return a;\n}\n');
  git('commit', '-qam', 'change');
  const r = diffReach({ root, base: 'main' });
  assert.equal(r.length, 1);
  assert.equal(r[0].name, 'feeTotal');
  assert.deepEqual(r[0].uses.map((u) => `${u.file}:${u.line}`), ['src/report.sql:1']);
});

test('check-work review: a reach table with rows needs "Used outside the diff" in review.md', async () => {
  const { checkWork } = await import('../../plugin/scripts/lib/workcheck.mjs');
  const w = tmp();
  mkdirSync(join(w, 'review'), { recursive: true });
  writeFileSync(join(w, 'review', 'reach.md'), '| thing | kind | change | used at |\n|---|---|---|---|\n| feeTotal | function | changed | src/report.sql:1 |\n');
  writeFileSync(join(w, 'review.md'), '## Findings\nno findings\n');
  assert.match(checkWork(w, 'review').problems.join('\n'), /Used outside the diff/);
  writeFileSync(join(w, 'review.md'), '## Findings\nno findings\n## Used outside the diff\n| feeTotal | src/report.sql:1 | broken | missing |\n');
  assert.doesNotMatch(checkWork(w, 'review').problems.join('\n'), /Used outside the diff/);
});

test('a function removed with its deleted file is listed, wherever the file is in the diff', () => {
  const del = 'diff --git a/src/old.ts b/src/old.ts\ndeleted file mode 100644\n--- a/src/old.ts\n+++ /dev/null\n@@ -1,3 +0,0 @@\n-export function oldTotal(a) {\n-  return a;\n-}\n';
  const mod = 'diff --git a/src/b.ts b/src/b.ts\n--- a/src/b.ts\n+++ b/src/b.ts\n@@ -1 +1 @@\n-const x = 1;\n+const x = 2;\n';
  for (const d of [del + mod, mod + del]) {
    const names = changedNames(d).map((c) => `${c.name}:${c.change}`);
    assert.ok(names.includes('oldTotal:removed'), `${names}`);
  }
});

test('a generic function is seen: declared, arrow and method', () => {
  const names = (minus, plus) => pick(changedNames(diff('src/api.ts', minus, plus)));
  assert.deepEqual(names(['export async function getRows<T>(path: string): Promise<T> {'], ['export async function fetchRows<T>(path: string): Promise<T> {']), [{ name: 'getRows', kind: 'function', change: 'renamed' }]);
  assert.deepEqual(names(['const pickOne = <T,>(list: T[]) => list[0];'], []), [{ name: 'pickOne', kind: 'function', change: 'removed' }]);
  assert.deepEqual(names(['  findAll<T extends Record<string, unknown>>(where: T) {'], []), [{ name: 'findAll', kind: 'function', change: 'removed' }]);
  assert.deepEqual(names(['  public async Task<int> CountRows<T>(int id)'], []), [{ name: 'CountRows', kind: 'function', change: 'removed' }]);
});

test('diffReach searches the uses in the branch named by head, not in the checked-out files', () => {
  const root = tmp();
  const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: root, encoding: 'utf8' });
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'dist'), { recursive: true });
  writeFileSync(join(root, 'src', 'fee.ts'), 'export function feeTotal(a) {\n  return a;\n}\n');
  writeFileSync(join(root, 'src', 'caller.ts'), '// totals\nfeeTotal(1);\n');
  writeFileSync(join(root, 'dist', 'built.js'), 'feeTotal(1);\n');
  git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-qm', 'base');
  git('checkout', '-qb', 'topic');
  writeFileSync(join(root, 'src', 'fee.ts'), 'export function feeSum(a) {\n  return a;\n}\n');
  git('commit', '-qam', 'rename');
  git('checkout', '-q', 'main');
  git('rm', '-q', 'src/caller.ts'); git('commit', '-qm', 'main moved on');
  writeFileSync(join(root, 'src', 'later.ts'), 'feeTotal(2);\n');
  git('add', '.'); git('commit', '-qm', 'a caller only main has');
  const r = diffReach({ root, base: 'main', head: 'topic' });
  assert.deepEqual(r.map((c) => c.name), ['feeTotal']);
  assert.deepEqual(r[0].uses.map((u) => `${u.file}:${u.line} ${u.text}`), ['src/caller.ts:2 feeTotal(1);']);
});
