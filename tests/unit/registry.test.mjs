import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { loadReaders, pickReader, validateReader } from '../../plugin/scripts/lib/registry.mjs';
import { readSchema } from '../../plugin/scripts/lib/schema.mjs';
import { getDataDir } from '../../plugin/scripts/lib/config.mjs';

test('loadReaders finds the three catalog readers', async () => {
  const ids = (await loadReaders()).map((r) => r.id);
  assert.deepEqual(ids, ['catalog-mysql', 'catalog-postgres', 'catalog-sqlserver']);
});

test('pickReader chooses by engine', async () => {
  for (const [engine, id] of [['postgres', 'catalog-postgres'], ['mysql', 'catalog-mysql'], ['sqlserver', 'catalog-sqlserver']]) {
    assert.equal((await pickReader('catalog', { engine })).reader.id, id);
  }
  const none = await pickReader('catalog', { engine: 'sqlite' });
  assert.equal(none.reader, null);
  assert.equal(none.tried.length, 3);
});

test('validateReader names the file and the problem', () => {
  assert.throws(() => validateReader({ id: 'x', kind: 'catalog', detect() {} }, 'x.mjs'), /reader x\.mjs: .*read/);
  assert.throws(() => validateReader({ id: 'x', kind: 'nosuch', detect() {}, read() {} }, 'x.mjs'), /reader x\.mjs: .*kind/);
  assert.throws(() => validateReader({ kind: 'catalog', detect() {}, read() {} }, 'x.mjs'), /reader x\.mjs: .*id/);
});

test('a reader dropped into a folder is picked up without touching the core', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'catalog-fake.mjs'), "export default { id: 'catalog-fake', kind: 'catalog', detect: (c) => ({ applies: c.engine === 'fake', why: 'fake' }), read: async () => ({ engine: 'fake', columns: [], fks: [], views: [], triggers: [] }) };");
  writeFileSync(join(dir, 'catalog-broken.mjs'), "export default { id: 'catalog-broken', kind: 'catalog', detect: () => { throw new Error('boom'); }, read: async () => null };");
  const readers = await loadReaders(dir);
  const r = await pickReader('catalog', { engine: 'fake' }, readers);
  assert.equal(r.reader.id, 'catalog-fake');
  assert.deepEqual(r.tried[0], { id: 'catalog-broken', why: 'boom' });
});

test('loadReaders refuses two readers with one id', async () => {
  const dir = tmp();
  const body = "export default { id: 'same', kind: 'catalog', detect: () => ({ applies: false, why: '' }), read: async () => null };";
  writeFileSync(join(dir, 'a.mjs'), body);
  writeFileSync(join(dir, 'b.mjs'), body);
  await assert.rejects(loadReaders(dir), /duplicate reader id same/);
});

test('readSchema keeps its error for an engine with no reader', async () => {
  await assert.rejects(readSchema('sqlite://localhost/x.db', getDataDir()), /unsupported DB engine for schema reading: sqlite \(text search still works\)/);
});
