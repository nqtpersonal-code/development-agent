import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { qcParts } from '../../plugin/scripts/lib/qcparts.mjs';

function work(ids, progress) {
  const w = tmp();
  writeFileSync(join(w, 'test-scenarios.md'), ids.map((id) => `### ${id} · a scenario\nVerify by: code\n`).join('\n'));
  if (progress) {
    mkdirSync(join(w, 'progress'));
    writeFileSync(join(w, 'progress', 'qc.md'), progress);
  }
  return w;
}
const ids = Array.from({ length: 14 }, (_, i) => `TC${i + 1}`);

test('a long round is cut into parts that leave out what this round already has', () => {
  assert.deepEqual(qcParts(work(ids), { round: 1 }).parts, [ids.slice(0, 6), ids.slice(6, 12), ids.slice(12)]);
  const done = '- R1 TC1 · pass · ok\n- R2 TC2 · pass · ok\n';
  assert.deepEqual(qcParts(work(ids, done), { round: 2 }).parts[0][0], 'TC1');
  assert.equal(qcParts(work(ids, done), { round: 2 }).parts.flat().length, 13);
});

test('a short round stays whole', () => {
  assert.deepEqual(qcParts(work(['TC1', 'P1', 'R1']), { round: 1 }).parts, [['TC1', 'P1', 'R1']]);
});
