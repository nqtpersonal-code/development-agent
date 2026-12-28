import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmp } from '../helpers/tmp.mjs';
import { planWaves, parseTasks, waveSplit, contractCheck, keyNeedle, parseContracts } from '../../plugin/scripts/lib/planwaves.mjs';

const task = (n, o = {}) => `### Task ${n}: thing ${n}
**Needs:** ${o.needs ?? 'none'}
**Contract:** ${o.contract ?? ''}
**Files:** ${(o.files ?? [`src/f${n}.ts`]).map((f) => '`' + f + '`').join(', ')}
- [ ] **Step 1:** do it
`;
const plan = (tasks, contracts = '') => `# Plan\n\n${contracts ? '## Contracts\n' + contracts + '\n' : ''}\n---\n\n${tasks.join('\n')}`;

test('old-style plan without Needs: one after the other, no errors', () => {
  const r = planWaves('### Task 1: a\n- [ ] x\n### Task 2: b\n- [ ] y\n');
  assert.equal(r.parallel, false);
  assert.deepEqual(r.waves, [[1], [2]]);
  assert.deepEqual(r.errors, []);
});

test('independent tasks share a wave, capped at 3', () => {
  const r = planWaves(plan([1, 2, 3, 4].map((n) => task(n))));
  assert.deepEqual(r.waves, [[1, 2, 3], [4]]);
  assert.equal(r.parallel, true);
});

test('Needs puts a task in a later wave', () => {
  const r = planWaves(plan([task(1), task(2, { needs: 'Task 1' }), task(3)]));
  assert.deepEqual(r.waves, [[1, 3], [2]]);
});

test('a task that only uses a contract runs with its provider', () => {
  const p = plan([task(1, { contract: 'provides C1' }), task(2, { contract: 'uses C1' })], '- C1 · GET /api/x returns a list');
  const r = planWaves(p);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.waves, [[1, 2]]);
});

test('contract with no provider, or not defined, is an error', () => {
  const none = planWaves(plan([task(1, { contract: 'uses C1' })], '- C1 · x'));
  assert.match(none.errors.join(), /no task provides it/);
  const undef = planWaves(plan([task(1, { contract: 'provides C9' })]));
  assert.match(undef.errors.join(), /not in the "## Contracts"/);
});

test('cycle and unknown Needs are errors', () => {
  const cyc = planWaves(plan([task(1, { needs: 'Task 2' }), task(2, { needs: 'Task 1' })]));
  assert.match(cyc.errors.join(), /circle/);
  const unk = planWaves(plan([task(1, { needs: 'Task 7' })]));
  assert.match(unk.errors.join(), /not in the plan/);
});

test('two tasks editing one file need an order', () => {
  const bad = planWaves(plan([task(1, { files: ['a.ts'] }), task(2, { files: ['a.ts'] })]));
  assert.match(bad.errors.join(), /both edit a\.ts/);
  const ok = planWaves(plan([task(1, { files: ['a.ts'] }), task(2, { files: ['a.ts'], needs: 'Task 1' })]));
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.waves, [[1], [2]]);
});

test('a task touching the database runs alone', () => {
  const r = planWaves(plan([task(1, { files: ['api/prisma/migrations/x/migration.sql'] }), task(2), task(3)]));
  assert.deepEqual(r.waves, [[2, 3], [1]]);
});

test('missing Needs or Files line in a declared plan is an error', () => {
  const r = planWaves(plan([task(1), '### Task 2: no lines\n- [ ] x\n']));
  assert.match(r.errors.join(), /Task 2 has no "Needs:"/);
});

test('waveSplit finds files no task of the wave declared', () => {
  const tasks = parseTasks(plan([task(1), task(2)]));
  const s = waveSplit(tasks, [1, 2], ['src/f1.ts', 'src/f2.ts', 'other.ts']);
  assert.deepEqual(s.perTask, { 1: ['src/f1.ts'], 2: ['src/f2.ts'] });
  assert.deepEqual(s.outside, ['other.ts']);
});

const NQT = join(import.meta.dirname, '../../plugin/scripts/nqt.mjs');
const git = (dir, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.t', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' });

test('wave-commit: one commit per task, only its files; stops on a stray file', () => {
  const root = tmp();
  const work = tmp();
  git(root, 'init', '-q', '-b', 'main');
  writeFileSync(join(root, 'seed.txt'), 's');
  git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'seed');
  writeFileSync(join(work, 'plan.md'), plan([task(1), task(2)]));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/f1.ts'), 'a');
  writeFileSync(join(root, 'src/f2.ts'), 'b');
  writeFileSync(join(root, 'stray.txt'), 'c');
  const bad = spawnSync('node', [NQT, 'wave-commit', work, '--root', root, '--wave', '1'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /stray\.txt/);
  assert.equal(git(root, 'rev-list', '--count', 'HEAD').stdout.trim(), '1');
  spawnSync('node', ['-e', `require('fs').unlinkSync(${JSON.stringify(join(root, 'stray.txt'))})`]);
  const ok = spawnSync('node', [NQT, 'wave-commit', work, '--root', root, '--wave', '1'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.equal(git(root, 'rev-list', '--count', 'HEAD').stdout.trim(), '3');
  assert.match(git(root, 'show', '--stat', 'HEAD~1').stdout + git(root, 'show', '--stat', 'HEAD').stdout, /f1\.ts[\s\S]*f2\.ts|f2\.ts[\s\S]*f1\.ts/);
});

const TABLE = '| C1 | GET /api/attendance/monthly | `classId`, `month` | `studentId`, `rate` |';
const cplan = () => plan([task(1, { contract: 'provides C1', files: ['api/a.ts'] }), task(2, { contract: 'uses C1', files: ['web/p.tsx'] })], TABLE);

test('contracts table is parsed; route needle drops method, /api and params', () => {
  assert.deepEqual(parseContracts(cplan()), [{ id: 'C1', key: 'GET /api/attendance/monthly', request: ['classId', 'month'], response: ['studentId', 'rate'] }]);
  assert.equal(keyNeedle('GET /api/classes/:id'), '/classes');
  assert.equal(keyNeedle('ClassesService.list'), 'ClassesService.list');
  assert.deepEqual(planWaves(cplan()).waves, [[1, 2]]);
});

test('contract-check: matching code passes, a guessed field name is caught', () => {
  const p = cplan();
  const w = planWaves(p).waves;
  const files = { 'api/a.ts': "@Get('monthly') // /attendance/monthly\nreturn { studentId, rate }", 'web/p.tsx': "getJson('/api/attendance/monthly'); row.rate" };
  const ok = contractCheck({ plan: p, wave: 1, waves: w, read: (f) => files[f] ?? null });
  assert.deepEqual(ok.problems, []);
  const bad = contractCheck({ plan: p, wave: 1, waves: w, read: (f) => ({ ...files, 'api/a.ts': 'return { id, rate }' })[f] ?? null });
  assert.match(bad.problems.join(), /does not return studentId/);
  assert.match(bad.problems.join(), /do not contain "\/attendance\/monthly"/);
  const noCall = contractCheck({ plan: p, wave: 1, waves: w, read: (f) => ({ ...files, 'web/p.tsx': 'nothing' })[f] ?? null });
  assert.match(noCall.problems.join(), /Task 2 uses/);
});

test('contract-check: a side that belongs to a later wave is skipped', () => {
  const p = plan([task(1, { contract: 'provides C1', files: ['api/a.ts'] }), task(2, { contract: 'uses C1', needs: 'Task 1', files: ['web/p.tsx'] })], TABLE);
  const w = planWaves(p).waves;
  const r = contractCheck({ plan: p, wave: 1, waves: w, read: (f) => (f === 'api/a.ts' ? '/attendance/monthly studentId rate' : null) });
  assert.deepEqual(r.problems, []);
});

test('a plan whose tasks use two # (the writing-plans layout) is read too; Needs with no heading found is an error', () => {
  const p = '# Plan\n\n## Task 1: a\n**Needs:** none\n**Files:** `a.ts`\n\n## Task 2: b\n**Needs:** Task 1\n**Files:** `b.ts`\n\n## Task 3: c\n**Needs:** Task 1\n**Files:** `c.ts`\n';
  assert.deepEqual(planWaves(p).waves, [[1], [2, 3]]);
  const lost = planWaves('# Plan\n\n**Needs:** none\n\nTask one: a\n');
  assert.match(lost.errors.join(), /no task heading was found/);
});
