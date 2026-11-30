// nqt-leak-scan: ignore-file  (fictional fixture DB urls)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, findJunctions } from '../../plugin/scripts/lib/related.mjs';

const rel = (source) => (from, column, to) => ({ from: { table: from, column }, to: { table: to, column: 'id' }, source });
const fk = rel('fk');
const naming = rel('naming');
function schemaOf(tables, fks = [], implicit = []) {
  return { tables: Object.entries(tables).map(([name, cols]) => ({ name, columns: cols.map((c) => ({ name: c })) })), fks, implicit };
}

test('buildGraph: fk wins over naming for the same column, self-reference dropped', () => {
  const g = buildGraph(schemaOf(
    { a: ['id'], b: ['id', 'a_id'], emp: ['id', 'manager_id'] },
    [fk('b', 'a_id', 'a'), fk('emp', 'manager_id', 'emp')],
    [naming('b', 'a_id', 'a')]));
  assert.equal(g.edges.length, 1);
  assert.deepEqual([g.edges[0].source, g.edges[0].confidence], ['fk', 1]);
});

test('buildGraph: edges to tables missing from the schema are dropped', () => {
  const g = buildGraph(schemaOf({ a: ['id'], b: ['id', 'a_id', 'x_id'] }, [fk('b', 'a_id', 'a'), fk('b', 'x_id', 'x')]));
  assert.deepEqual(g.edges.map((e) => e.parent), ['a']);
});

test('findJunctions: two parents and only audit columns is a junction; extra data columns is not', () => {
  const s = schemaOf(
    { s: ['id'], c: ['id'],
      j: ['id', 's_id', 'c_id', 'created_at', 'updatedBy'],
      e: ['id', 's_id', 'c_id', 'grade', 'note', 'enrolled_on'] },
    [fk('j', 's_id', 's'), fk('j', 'c_id', 'c'), fk('e', 's_id', 's'), fk('e', 'c_id', 'c')]);
  assert.deepEqual([...findJunctions(buildGraph(s))], ['j']);
});

test('findJunctions: two edges to the same parent is not a junction', () => {
  const s = schemaOf({ u: ['id'], f: ['id', 'from_id', 'to_id'] },
    [fk('f', 'from_id', 'u'), fk('f', 'to_id', 'u')]);
  assert.equal(findJunctions(buildGraph(s)).size, 0);
});
