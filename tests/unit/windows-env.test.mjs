import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renameOver } from '../../plugin/scripts/lib/files.mjs';
import { runSql } from '../../plugin/scripts/lib/sql.mjs';

const refused = (code) => Object.assign(new Error('refused'), { code });

test('a rename Windows refuses for a moment is tried again; another error is not', () => {
  let n = 0;
  renameOver('a.tmp', 'a', () => { if (++n < 3) throw refused('EPERM'); });
  assert.equal(n, 3);
  n = 0;
  assert.throws(() => renameOver('a.tmp', 'a', () => { n += 1; throw refused('ENOENT'); }), /refused/);
  assert.equal(n, 1);
});

test('a connection string without a user says so, without printing the string', async () => {
  await assert.rejects(runSql({ url: 'postgres://localhost:5432/shop', query: 'select 1' }), (e) => /no user/.test(e.message) && !/5432\/shop/.test(e.message));
});
