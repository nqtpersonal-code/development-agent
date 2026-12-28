import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { developerWords, ownerParts, ownerWordProblems } from '../../plugin/scripts/lib/ownerwords.mjs';

const words = (t, o) => developerWords(t, o).map((h) => `${h.word}:${h.why}`);

test('camelCase and snake_case words are found with their line', () => {
  const hits = developerWords('Line one\nThe studentId field is copied to fee_items');
  assert.deepEqual(hits.map((h) => [h.line, h.word, h.why]), [[2, 'studentId', 'camelCase'], [2, 'fee_items', 'snake_case']]);
});

test('paths, file names and function calls are found', () => {
  assert.deepEqual(words('See src/fees/total.ts and Invoice.cs, then calcFee() runs'), ['src/fees/total.ts:path', 'Invoice.cs:path', 'calcFee():function']);
});

test('links, code spans, ids, URLs, acronyms and evidence lines are left alone', () => {
  const t = [
    'The [Students page](src/pages/studentList.tsx#L3) shows `fee_items` for TC3 and ba-Q2, G1, B2.',
    'See https://example.com/a_b/c.ts for API and CSV.',
    'Evidence: fee_items.amount is summed in feeTotal()',
    'Bằng chứng: studentId',
    'The same rule in the export ([export.ts:9](api/export.ts#L9)) and [fee_items.amount](db.sql#L2)',
  ].join('\n');
  assert.deepEqual(developerWords(t), []);
});

test('table and column names count only when written as names', () => {
  const o = { tables: ['attendance'], columns: ['status'] };
  assert.deepEqual(words('Attendance is taken every morning; the status is shown', o), []);
  assert.deepEqual(words('Read attendance.status and the attendance table; cột status', o), ['attendance.status:table', 'attendance:table', 'status:column']);
});

test('owner parts: ba.md without the tracer and evidence sections, final report before the technical notes', () => {
  const ba = '## Requirement groups\n- a\n## Need from tracer\n- N1 · is fee_items.amount rounded?\n## Questions\n- Q1 · b\n';
  const part = ownerParts('ba.md', ba);
  assert.ok(!part.includes('fee_items'));
  assert.equal(part.split('\n').length, ba.split('\n').length, 'line numbers kept');
  const rep = '# Report\nok\n## Technical notes\n- feeTotal() changed\n';
  assert.ok(!ownerParts('final-report.md', rep).includes('feeTotal'));
  assert.equal(ownerParts('proposal.md', 'x studentId'), 'x studentId');
});

test('ownerWordProblems reads schema names from trace/schema.json when present', () => {
  const w = tmp();
  mkdirSync(join(w, 'trace'), { recursive: true });
  writeFileSync(join(w, 'trace', 'schema.json'), JSON.stringify({ tables: [{ name: 'enrollments', columns: [{ name: 'fee' }] }] }));
  writeFileSync(join(w, 'ba.md'), '## Requirement groups\n- the enrollments table keeps one row per class\n');
  assert.deepEqual(ownerWordProblems(w, 'ba.md'), ['ba.md line 2: "enrollments" (table) is a developer word: say what the owner sees instead']);
  assert.deepEqual(ownerWordProblems(w, 'missing.md'), []);
});

test('owner-words command exits 1 with the hits, 0 when clean', async () => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
  const w = tmp();
  writeFileSync(join(w, 'proposal.md'), 'The fee_items rows are summed');
  const bad = spawnSync(process.execPath, [script, 'owner-words', w, 'proposal.md'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /fee_items/);
  writeFileSync(join(w, 'proposal.md'), 'The fees are summed');
  assert.equal(spawnSync(process.execPath, [script, 'owner-words', w, 'proposal.md'], { encoding: 'utf8' }).status, 0);
});

test('evidence labels with line ranges, and product names, are not developer words', () => {
  assert.deepEqual(developerWords('Học phí tính ở [students.service.ts:26-27](src/students.service.ts#L26-L27) và [calc.ts:L12-L20].'), []);
  assert.deepEqual(developerWords('Chạy trên Node.js, macOS và iPhone, iPad, iOS.'), []);
  assert.equal(developerWords('Sửa src/fees/total.ts').length, 1);
});
