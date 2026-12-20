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
