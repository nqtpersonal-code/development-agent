import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { newState, writeState, readState } from '../../plugin/scripts/lib/state.mjs';
import { lockTests, lockStatus } from '../../plugin/scripts/lib/testlock.mjs';
import { readLog } from '../../plugin/scripts/lib/qalog.mjs';

function setup(text) {
  const d = tmp();
  writeState(d, newState('p', '1'));
  writeFileSync(join(d, 'test-scenarios.md'), text);
  return d;
}

test('lock then unchanged is intact; an edit breaks it', () => {
  const d = setup('TC1 a\nTC2 b\n');
  assert.deepEqual(lockStatus(d), { locked: false, intact: false });
  const r = lockTests(d);
  assert.equal(r.round, 1);
  assert.deepEqual(lockStatus(d), { locked: true, intact: true });
  writeFileSync(join(d, 'test-scenarios.md'), 'TC1 a\nTC2 changed\n');
  assert.deepEqual(lockStatus(d), { locked: true, intact: false });
});

test('CRLF rewrite of the same content stays intact', () => {
  const d = setup('TC1 a\nTC2 b\n');
  lockTests(d);
  writeFileSync(join(d, 'test-scenarios.md'), 'TC1 a\r\nTC2 b\r\n');
  assert.equal(lockStatus(d).intact, true);
});

test('round increments, state keeps the lock, lead entry is logged', () => {
  const d = setup('TC1 a\n');
  lockTests(d);
  writeFileSync(join(d, 'test-scenarios.md'), 'TC1 b\n');
  const r = lockTests(d);
  assert.equal(r.round, 2);
  assert.equal(readState(d).testsLock.round, 2);
  assert.equal(lockStatus(d).intact, true);
  const e = readLog(d).find((x) => x.id === 'lock-2');
  assert.equal(e.answer, 'locked');
  assert.equal(e.by, 'lead');
});
