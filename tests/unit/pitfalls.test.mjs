import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmp } from '../helpers/tmp.mjs';
import { auditPitfalls, parsePitfalls } from '../../plugin/scripts/lib/pitfalls.mjs';

function setup(lines) {
  const data = tmp();
  const root = tmp();
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'a.ts'), 'one\ntwo\nthree\n');
  mkdirSync(join(data, 'projects', 'p'), { recursive: true });
  writeFileSync(join(data, 'projects', 'p', 'pitfalls.md'), `# Pitfalls\n\n${lines.join('\n')}\n`);
  return { data, root };
}

test('parsePitfalls reads date, ticket, text and links', () => {
  const [e] = parsePitfalls('- 2026-01-02 · ticket 7 · every list query must filter deleted rows ([a.ts:2](src/a.ts#L2))');
  assert.equal(e.date, '2026-01-02');
  assert.equal(e.ticket, '7');
  assert.equal(e.text, 'every list query must filter deleted rows');
  assert.deepEqual(e.links, [{ path: 'src/a.ts', line: 2 }]);
});

test('auditPitfalls lists dead links, missing links, old lines and near-duplicates', () => {
  const { data, root } = setup([
    '- 2026-11-01 · ticket 1 · every list query must filter deleted rows ([a.ts:2](src/a.ts#L2))',
    '- 2026-11-02 · ticket 2 · the fee rule also lives in the export ([b.ts:4](src/b.ts#L4))',
    '- 2026-11-03 · ticket 3 · list query must filter deleted rows too ([a.ts:9](src/a.ts#L9))',
    '- 2024-01-01 · ticket 4 · dates are stored in local time ([a.ts:1](src/a.ts#L1))',
    '- the menu is built twice',
  ]);
  const r = auditPitfalls({ dataDir: data, project: 'p', root, now: new Date('2026-12-21') });
  assert.equal(r.entries, 5);
  assert.deepEqual(r.findings.map((f) => f.n), [4, 5, 6, 7]);
  assert.match(r.findings[0].why.join(), /src\/b\.ts, which no longer exists/);
  assert.match(r.findings[1].why.join(), /line 9 of src\/a\.ts.*says nearly the same as line 3/);
  assert.match(r.findings[2].why.join(), /older than 365 days/);
  assert.match(r.findings[3].why.join(), /no date.*no link/);
  assert.deepEqual(r.tooBig, []);
});

test('pitfalls-audit CLI prints the findings and the size', () => {
  const { data, root } = setup(['- 2026-11-01 · ticket 1 · a trap ([a.ts:2](src/a.ts#L2))']);
  const run = spawnSync(process.execPath, ['plugin/scripts/nqt.mjs', 'pitfalls-audit', '--project', 'p', '--root', root], { encoding: 'utf8', env: { ...process.env, NQT_DATA_DIR: data } });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /pitfalls: 1 entries/);
  assert.match(run.stdout, /every line has a date and a link that still resolves/);
});

test('pitfallsChecked: missing entries, applies, and a "does not apply" without a reason', async () => {
  const { pitfallsChecked } = await import('../../plugin/scripts/lib/pitfalls.mjs');
  const pf = '- 2026-01-02 · ticket 3 · every student query filters deleted rows\n- 2026-01-03 · ticket 4 · fees are cents\n- 2026-01-04 · ticket 5 · the admin sees all schools\n';
  const doc = '## Pitfalls checked\n- P1 · applies — handled by the filter in the new query\n- P3 · does not apply — no list of schools changes\n';
  assert.deepEqual(pitfallsChecked(pf, doc), { missing: [2], applies: [1] });
  assert.deepEqual(pitfallsChecked(pf, doc.replace('does not apply — no list of schools changes', 'does not apply')), { missing: [2, 3], applies: [1] });
  assert.deepEqual(pitfallsChecked('', doc), { missing: [], applies: [] });
  assert.deepEqual(pitfallsChecked(pf, 'no section'), { missing: [1, 2, 3], applies: [] });
});

test('check-work test-design: pitfalls checked in the brief or architecture, and each that applies has a scenario', async () => {
  const { checkWork } = await import('../../plugin/scripts/lib/workcheck.mjs');
  const { newState } = await import('../../plugin/scripts/lib/state.mjs');
  const data = tmp();
  mkdirSync(join(data, 'projects', 'p'), { recursive: true });
  writeFileSync(join(data, 'projects', 'p', 'pitfalls.md'), '- 2026-01-02 · ticket 3 · every student query filters deleted rows\n');
  const w = tmp();
  writeFileSync(join(w, 'state.json'), JSON.stringify(newState('p', '1')));
  writeFileSync(join(w, 'ticket-brief.md'), '## Acceptance criteria\n- TC1: lists students\n');
  writeFileSync(join(w, 'test-scenarios.md'), '### TC1 list\nPriority: P1\nData check: ok\n');
  const msgs = () => checkWork(w, 'test-design', { dataDir: data }).problems.join('\n');
  assert.match(msgs(), /no "Pitfalls checked" line for P1/);
  writeFileSync(join(w, 'ticket-brief.md'), '## Acceptance criteria\n- TC1: lists students\n## Pitfalls checked\n- P1 · applies — the new list filters deleted rows\n');
  assert.match(msgs(), /P1 applies to this ticket but no scenario names it/);
  writeFileSync(join(w, 'test-scenarios.md'), '### TC1 list\nPriority: P1\nData check: ok\nPitfall: P1\n');
  assert.doesNotMatch(msgs(), /Pitfall/);
  assert.doesNotMatch(checkWork(w, 'test-design').problems.join('\n'), /Pitfall/, 'no data dir: no pitfalls check');
});

test('pitfalls command numbers the traps and marks those that apply', async () => {
  const { fileURLToPath } = await import('node:url');
  const { newState } = await import('../../plugin/scripts/lib/state.mjs');
  const data = tmp();
  mkdirSync(join(data, 'projects', 'p'), { recursive: true });
  writeFileSync(join(data, 'projects', 'p', 'pitfalls.md'), '- 2026-01-02 · ticket 3 · students: filter deleted rows ([q.ts:4](src/q.ts#L4))\n- 2026-01-03 · ticket 4 · fees are cents\n');
  const w = tmp();
  writeFileSync(join(w, 'state.json'), JSON.stringify(newState('p', '1')));
  writeFileSync(join(w, 'ticket-brief.md'), '## Pitfalls checked\n- P1 · does not apply — no list\n- P2 · applies — the total is in cents\n');
  const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [script, 'pitfalls', '--work', w], { encoding: 'utf8', env: { ...process.env, NQT_DATA_DIR: data } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^P1 · students: filter deleted rows \(src\/q\.ts:4\)$/m);
  assert.match(r.stdout, /^P2 \[applies\] · fees are cents$/m);
});
