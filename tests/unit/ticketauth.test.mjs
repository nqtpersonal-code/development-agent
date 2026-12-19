import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ticketAuth } from '../../plugin/scripts/lib/ticketauth.mjs';

test('exit 0 is ok', () => {
  const r = ticketAuth('gitlab', { run: () => ({ status: 0, stdout: '', stderr: '' }) });
  assert.equal(r.status, 'ok');
  assert.equal(r.tool, 'glab');
});

test('non-zero exit is not-logged-in with the login command', () => {
  const r = ticketAuth('gitlab', { run: () => ({ status: 1, stdout: '', stderr: 'not logged in' }) });
  assert.equal(r.status, 'not-logged-in');
  assert.equal(r.login, 'glab auth login');
  assert.match(r.detail, /not logged in/);
});

test('ENOENT and exit 127 are missing-tool', () => {
  assert.equal(ticketAuth('gitlab', { run: () => ({ error: { code: 'ENOENT' } }) }).status, 'missing-tool');
  assert.equal(ticketAuth('github', { run: () => ({ status: 127 }) }).status, 'missing-tool');
});

test('github maps to gh auth status', () => {
  let seen;
  const r = ticketAuth('github', { run: (cmd) => { seen = cmd; return { status: 0 }; } });
  assert.deepEqual([].concat(seen).join(' '), 'gh auth status');
  assert.equal(r.tool, 'gh');
  assert.equal(r.login, 'gh auth login');
});
