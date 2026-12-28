// open-file shows a mockup to the owner with their default app, and opens nothing outside the data folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { openCommand, openFile } from '../../plugin/scripts/lib/openfile.mjs';

const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));

test('the platform command', () => {
  assert.deepEqual(openCommand('win32', 'C:/d/m.html'), { cmd: 'cmd', args: ['/c', 'start', '""', '"C:/d/m.html"'], verbatim: true });
  assert.deepEqual(openCommand('darwin', '/d/m.html'), { cmd: 'open', args: ['/d/m.html'] });
  assert.deepEqual(openCommand('linux', '/d/m.html'), { cmd: 'xdg-open', args: ['/d/m.html'] });
});

test('a file inside the data folder is opened once; outside, or missing, is refused', () => {
  const data = tmp();
  const f = join(data, 'w', 'M1.html');
  mkdirSync(join(data, 'w'), { recursive: true });
  writeFileSync(f, '<html></html>');
  const calls = [];
  const run = (cmd, args) => calls.push([cmd, args]);
  assert.equal(openFile(f, { dataDir: data, platform: 'linux', run }).ok, true);
  assert.equal(calls.length, 1);
  const other = join(tmp(), 'x.html');
  writeFileSync(other, '');
  assert.match(openFile(other, { dataDir: data, platform: 'linux', run }).reason, /refused/);
  assert.match(openFile(join(data, 'w', '..', '..', 'x.html'), { dataDir: data, platform: 'linux', run }).reason, /refused/);
  assert.match(openFile(join(data, 'none.html'), { dataDir: data, platform: 'linux', run }).reason, /does not exist/);
  assert.equal(calls.length, 1);
});

test('open-file refuses a path outside the data folder', () => {
  const data = tmp();
  const other = join(tmp(), 'x.html');
  writeFileSync(other, '');
  const r = spawnSync(process.execPath, [script, 'open-file', other], { encoding: 'utf8', env: { ...process.env, NQT_DATA_DIR: data } });
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /refused/);
});

test('only files to look at are opened, never a script', () => {
  const data = tmp();
  for (const n of ['run.cmd', 'x.ps1', 'a.html']) writeFileSync(join(data, n), '');
  const run = () => {};
  assert.match(openFile(join(data, 'run.cmd'), { dataDir: data, platform: 'win32', run }).reason, /refused/);
  assert.match(openFile(join(data, 'x.ps1'), { dataDir: data, platform: 'win32', run }).reason, /refused/);
  assert.equal(openFile(join(data, 'a.html'), { dataDir: data, platform: 'win32', run }).ok, true);
});
