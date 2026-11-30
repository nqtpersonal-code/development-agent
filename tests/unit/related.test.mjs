// nqt-leak-scan: ignore-file  (fictional fixture DB urls)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, findJunctions, relatedFrom, relatedForProject } from '../../plugin/scripts/lib/related.mjs';
import { readSchema } from '../../plugin/scripts/lib/schema.mjs';
import { getDataDir } from '../../plugin/scripts/lib/config.mjs';

const dataDir = getDataDir();
const A = 'postgresql://school:school@localhost:55432/school_a';
const B = 'mysql://school:school@127.0.0.1:53307/school_b';
async function load(url, t) {
  try { return await readSchema(url, dataDir); } catch (e) { t.skip(`fixture DB not reachable (${e.message})`); return null; }
}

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

// The owner's example: T1 → T2 → T3, T3 ⇄ J ⇄ T4, T4 → T5
const owner = schemaOf(
  { T1: ['id'], T2: ['id', 't1_id'], T3: ['id', 't2_id'], J: ['id', 't3_id', 't4_id'], T4: ['id'], T5: ['id', 't4_id'] },
  [fk('T2', 't1_id', 'T1'), fk('T3', 't2_id', 'T2'), fk('J', 't3_id', 'T3'), fk('J', 't4_id', 'T4'), fk('T5', 't4_id', 'T4')]);
const depths = (r) => Object.fromEntries(Object.entries(r.related).map(([t, e]) => [t, e.depth]));

test("owner's example: depths, junction listed at its neighbour's depth", () => {
  const r = relatedFrom(owner, 'T1');
  assert.deepEqual(depths(r), { T2: 1, T3: 2, J: 2, T4: 2, T5: 3 });
  assert.equal(r.related.J.junction, true);
  assert.deepEqual(r.junctions, ['J']);
  assert.deepEqual([...r.required].sort(), ['J', 'T2', 'T3', 'T4', 'T5']);
  assert.equal(r.related.T5.dir, 'down');
});

test('depth limit cuts and marks more', () => {
  const r = relatedFrom(owner, 'T1', { depth: 2 });
  assert.equal(r.related.T5, undefined);
  assert.equal(r.related.T4.more, true);
  assert.equal(r.related.T2.more, false);
});

test('siblings through a shared parent are reference only; the direct parent is required', () => {
  const s = schemaOf({ cust: ['id'], orders: ['id', 'cust_id'], items: ['id', 'orders_id'], wish: ['id', 'cust_id'] },
    [fk('orders', 'cust_id', 'cust'), fk('items', 'orders_id', 'orders'), fk('wish', 'cust_id', 'cust')]);
  const r = relatedFrom(s, 'orders');
  assert.equal(r.related.cust.required, true);
  assert.equal(r.related.cust.dir, 'up');
  assert.equal(r.related.wish.dir, 'mixed');
  assert.equal(r.related.wish.required, false);
  assert.equal(r.related.items.required, true);
});

test('hubs are listed, not expanded; notHubs and case-insensitive names', () => {
  const s = schemaOf({ Users: ['id'], posts: ['id', 'users_id'], likes: ['id', 'users_id'], orders: ['id', 'users_id'] },
    [fk('posts', 'users_id', 'Users'), fk('likes', 'users_id', 'Users'), fk('orders', 'users_id', 'Users')]);
  const r = relatedFrom(s, 'ORDERS', { hubs: ['users'] });
  assert.equal(r.start, 'orders');
  assert.equal(r.related.Users.hub, true);
  assert.equal(r.related.Users.required, false);
  assert.deepEqual(r.hubs, ['Users']);
  assert.equal(r.related.posts, undefined);
  assert.ok(relatedFrom(s, 'orders', { hubs: ['users'], notHubs: ['USERS'] }).related.posts);
});

test('a table with many links becomes a hub on its own', () => {
  const tables = { users: ['id'], start: ['id', 'users_id'] };
  const fks = [fk('start', 'users_id', 'users')];
  for (let i = 0; i < 10; i++) { tables[`c${i}`] = ['id', 'users_id']; fks.push(fk(`c${i}`, 'users_id', 'users')); }
  const r = relatedFrom(schemaOf(tables, fks), 'start');
  assert.equal(r.related.users.hub, true);
  assert.equal(r.related.c0, undefined);
});

test('fk path beats a naming path at the same depth; weakest edge sets confidence', () => {
  const s = schemaOf({ a: ['id'], b: ['id', 'a_id', 'a_ref'], c: ['id', 'b_ref'] },
    [fk('b', 'a_id', 'a')], [naming('b', 'a_ref', 'a'), naming('c', 'b_ref', 'b')]);
  const r = relatedFrom(s, 'a');
  assert.equal(r.related.b.confidence, 1);
  assert.deepEqual(r.related.b.sources, ['fk']);
  assert.equal(r.related.c.confidence, 0.5);
  assert.deepEqual(r.related.c.sources, ['fk', 'naming']);
  assert.equal(r.related.c.required, true);
});

test('start is a junction: its parents are depth 1 and required', () => {
  const r = relatedFrom(owner, 'J');
  assert.equal(r.related.T3.depth, 1);
  assert.equal(r.related.T4.depth, 1);
  assert.ok(r.required.includes('T3') && r.required.includes('T4'));
});

test('a self-referencing table does not list itself', () => {
  const r = relatedFrom(schemaOf({ emp: ['id', 'manager_id'] }, [fk('emp', 'manager_id', 'emp')]), 'emp');
  assert.deepEqual(r.related, {});
});

test('tooMany above requiredMax; unknown start table', () => {
  assert.equal(relatedFrom(owner, 'T1', { requiredMax: 3 }).tooMany, true);
  assert.equal(relatedFrom(owner, 'T1').tooMany, false);
  const r = relatedFrom(owner, 'nope');
  assert.deepEqual([Object.keys(r.related).length, r.required.length, r.notes[0]], [0, 0, 'table nope not found in the schema']);
});

test('names carry variants and adapter aliases', () => {
  const r = relatedFrom(owner, 'T1', { aliases: { t2: ['SecondThing'] } });
  assert.ok(r.related.T2.names.includes('SecondThing'));
  assert.ok(r.related.T2.names.includes('T2'));
});

test('school-b (mysql, no FKs): enrollments is a junction; attendance is required, teachers is reference only', async (t) => {
  const s = await load(B, t); if (!s) return;
  const r = relatedFrom(s, 'students');
  assert.equal(r.related.enrollments.junction, true);
  assert.equal(r.related.enrollments.depth, 1);
  assert.equal(r.related.classes.depth, 1);
  assert.equal(r.related.attendance.depth, 2);
  assert.equal(r.related.teachers.required, false);
  assert.deepEqual([...r.required].sort(), ['attendance', 'classes', 'enrollments', 'sms_queue']);
});

test('school-a (postgres): attendance reached through the inferred enrollment_ref', async (t) => {
  const s = await load(A, t); if (!s) return;
  const r = relatedFrom(s, 'students');
  assert.ok(r.related.attendance);
  assert.ok(r.related.attendance.sources.includes('naming'));
});

test('relatedForProject: no DB settings or an unreachable/non-local DB gives an empty result with a note', async () => {
  const none = await relatedForProject({ dataDir, fm: {}, adapter: null, confirmedLocalHosts: [] }, 'students');
  assert.deepEqual([none.related, none.required, none.engine], [{}, [], null]);
  assert.match(none.notes[0], /no DB settings/);
  const far = await relatedForProject({ dbUrl: 'postgresql://u:pw@db.staging.internal:5432/x', dataDir, fm: {}, adapter: null, confirmedLocalHosts: [] }, 'students');
  assert.match(far.notes[0], /^schema unavailable \(.*not local/);
});

test('relatedForProject: project.md graph options and --depth override', async (t) => {
  const ctx = { dbUrl: B, dataDir, fm: { graph: { depth: 1, hubs: ['classes'] } }, adapter: null, confirmedLocalHosts: [] };
  const r = await relatedForProject(ctx, 'students');
  if (r.notes.some((n) => n.startsWith('schema unavailable'))) return t.skip('fixture DB not reachable');
  assert.equal(r.related.attendance, undefined);
  assert.equal(r.related.classes.hub, true);
  assert.ok((await relatedForProject(ctx, 'students', { depth: 2 })).related.attendance);
});

test('only the first junction crossing on a path is free, so chains of link tables respect the depth limit', () => {
  const tables = { root: ['id'], a: ['id', 'root_id'] };
  const fks = [fk('a', 'root_id', 'root')];
  let prev = 'a';
  for (let i = 0; i < 5; i++) {
    tables[`j${i}`] = ['id', `${prev}_id`, `n${i}_id`]; tables[`n${i}`] = ['id'];
    fks.push(fk(`j${i}`, `${prev}_id`, prev), fk(`j${i}`, `n${i}_id`, `n${i}`));
    prev = `n${i}`;
  }
  const r = relatedFrom(schemaOf(tables, fks), 'root');
  assert.deepEqual([r.related.a.depth, r.related.n0.depth, r.related.n1.depth, r.related.n2.depth], [1, 1, 2, 3]);
  assert.equal(r.related.n3, undefined);
  assert.equal(r.related.n2.more, true);
});
