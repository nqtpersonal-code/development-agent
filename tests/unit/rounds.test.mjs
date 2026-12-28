import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { qcParts } from '../../plugin/scripts/lib/qcparts.mjs';
import { archiveResults } from '../../plugin/scripts/lib/history.mjs';

const IDS = ['TC1', 'TC2', 'TC3', 'R1'];
const REPORT = `## Spec to code
| TC | Code | Results |
|---|---|---|
| TC1 | [list.ts:1](web/list.ts#L1) | TC1 pass |
| TC2 | [form.ts:1](web/form.ts#L1) | TC2 fail |
| TC3 | [form.ts:2](web/form.ts#L2) | TC3 pass |
`;
const put = (root, f, t) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), t); };
function setup() {
  const root = tmp(); const w = tmp();
  const sh = (c) => execSync(c, { cwd: root, stdio: 'pipe' });
  put(root, 'web/list.ts', 'export function ListPage() {\n  return 1;\n}\n');
  put(root, 'web/form.ts', 'export function FormPage() {\n  return 1;\n}\n');
  put(root, 'web/money.ts', 'export function money(n) {\n  return n;\n}\n');
  put(root, 'web/a.ts', "import { money } from './money';\nmoney(1);\n");
  put(root, 'web/b.ts', "import { money } from './money';\nmoney(2);\n");
  sh('git init -q && git add -A && git -c user.email=nobody -c user.name=t commit -qm one');
  writeFileSync(join(w, 'test-scenarios.md'), IDS.map((id) => `## ${id} — x\nVerify by: code\n`).join('\n'));
  writeFileSync(join(w, 'qa-report.md'), REPORT);
  qcParts(w, { round: 1, root });
  put(w, 'progress/qc.md', '- R1 TC1 · pass · ok\n- R1 TC2 · fail · broken\n- R1 TC3 · pass · ok\n- R1 R1 · pass · ok\n');
  const commit = (file, text) => { put(root, file, text); sh('git add -A && git -c user.email=nobody -c user.name=t commit -qm fix'); };
  return { root, w, commit };
}

test('a later round runs the failed, the regression and the fixed area, and keeps the rest', () => {
  const { root, w, commit } = setup();
  commit('web/form.ts', 'export function FormPage() {\n  return 2;\n}\n');
  const r = qcParts(w, { round: 2, root });
  assert.deepEqual(r.parts.flat().sort(), ['R1', 'TC2', 'TC3']);
  assert.deepEqual(r.kept, ['TC1']);
  assert.match(readFileSync(join(w, 'progress/qc.md'), 'utf8'), /^- R2 TC1 · pass · kept from round 1/m);
});

test('a fix in shared code or in a file no criterion names runs everything', () => {
  for (const [file, text, why] of [
    ['web/money.ts', 'export function money(n) {\n  return n * 2;\n}\n', /used in 2 other files/],
    ['web/new.ts', 'export const x = 1;\n', /named by no criterion/],
    ['db/x.sql', 'ALTER TABLE a ADD b int;\n', /database/],
  ]) {
    const { root, w, commit } = setup();
    commit(file, text);
    const r = qcParts(w, { round: 2, root });
    assert.deepEqual(r.parts.flat().sort(), [...IDS].sort(), file);
    assert.match(r.why, why);
  }
});

test('without the earlier commit, or when asked, everything runs', () => {
  const { root, w } = setup();
  assert.equal(qcParts(w, { round: 2, root, all: true }).parts.flat().length, 4);
  assert.equal(qcParts(w, { round: 2 }).parts.flat().length, 4);
});

test('reopening the test rounds moves the old per-scenario results away', () => {
  const { w } = setup();
  archiveResults(w, 'converge', ['review', 'converge', 'report', 'final-checks']);
  assert.ok(!existsSync(join(w, 'progress/qc.md')));
  assert.equal(qcParts(w, { round: 1 }).parts.flat().length, 4);
});
