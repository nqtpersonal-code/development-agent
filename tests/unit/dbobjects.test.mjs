import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dbObjectsUsing } from '../../plugin/scripts/lib/dbobjects.mjs';

const schema = {
  views: [
    { name: 'v_paid', sql: 'SELECT id, amount AS paid FROM fees' },
    { name: 'v_month', sql: 'SELECT sum(paid) FROM v_paid', materialized: true },
    { name: 'v_year', sql: 'SELECT * FROM v_month' },
    { name: 'v_other', sql: 'SELECT amount FROM refunds' },
  ],
  triggers: [],
  procedures: [
    { name: 'stamp_fee', sql: 'NEW.amount := round(NEW.amount)', tables: ['fees'], trigger: true },
    { name: 'close_month', sql: 'UPDATE fees SET amount = 0' },
  ],
  constraints: [
    { name: 'uq_fee', table: 'fees', kind: 'unique', sql: 'CREATE UNIQUE INDEX uq_fee ON fees (student_id, month)' },
    { name: 'ck_amount', table: 'fees', kind: 'check', sql: 'CHECK ((amount >= 0))' },
  ],
};
const names = (r) => r.objects.map((o) => `${o.kind} ${o.name}`).sort();

test('functions, constraints and views on views that rest on the column', () => {
  const r = dbObjectsUsing(schema, 'fees', 'amount');
  assert.deepEqual(names(r), ['check ck_amount', 'materialized view v_month', 'procedure close_month', 'procedure stamp_fee', 'view v_paid', 'view v_year']);
  assert.equal(r.objects.find((o) => o.name === 'v_year').through, 'v_month');
  assert.equal(r.deeper, 0);
});

test('a table alone takes every constraint of it, and a depth limit is counted', () => {
  assert.ok(names(dbObjectsUsing(schema, 'fees')).includes('unique uq_fee'));
  const r = dbObjectsUsing(schema, 'fees', 'amount', { maxViewDepth: 2 });
  assert.ok(!names(r).includes('view v_year'));
  assert.equal(r.deeper, 1);
});

test('the related list carries the database objects of its start table', async () => {
  const { objectsLine } = await import('../../plugin/scripts/lib/dbobjects.mjs');
  assert.equal(objectsLine('fees', dbObjectsUsing(schema, 'fees', 'amount')).split(' — ')[0], 'database objects resting on fees (6)');
  assert.equal(objectsLine('fees', { objects: [], deeper: 0 }), '');
});
