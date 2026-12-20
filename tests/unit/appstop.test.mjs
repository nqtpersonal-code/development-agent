// Ending processes: only an app of this folder, and never by an unattended session on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeApp, stopApps } from '../../plugin/scripts/lib/appcheck.mjs';
import { claudeCommand } from '../../plugin/scripts/lib/autopilot.mjs';

const root = 'C:/work/ticket-1';
const app = (commandLine, more = {}) => ({ pid: 7, commandLine, startedAt: '2026-05-01T10:00:00Z', ...more });
const run = (owner, since) => {
  const killed = [];
  const [r] = stopApps({ ports: [3101], root, since, check: ({ port }) => judgeApp({ port, owner, root, newestChange: null }), kill: (pid) => killed.push(pid) });
  return { ...r, killed };
};

test('app-stop ends only an app that runs from this folder', () => {
  assert.deepEqual(run(app('node "C:/work/ticket-1/api/dist/main.js"')).killed, [7]);
  assert.deepEqual(run(app('node dist/main.js', { cwd: 'C:\\work\\ticket-1\\api' })).killed, [7]);
  // Another folder, one whose name only starts the same, and one that cannot be told.
  for (const other of ['node C:/work/ticket-2/api/dist/main.js', 'node C:/work/ticket-1f/api/dist/main.js', 'node dist/main.js']) {
    assert.deepEqual(run(app(other)).killed, [], other);
  }
  assert.deepEqual(run(app('node dist/main.js', { cwd: 'C:/work/ticket-1f/api' })).killed, []);
  assert.deepEqual(run(null).killed, []);
});

test('at the end of a run, an app that was already running is kept', () => {
  const own = app('node C:/work/ticket-1/api/dist/main.js');
  assert.deepEqual(run(own, new Date('2026-05-01T09:00:00Z')).killed, [7]);
  assert.deepEqual(run(own, new Date('2026-05-01T11:00:00Z')).killed, []);
  assert.deepEqual(run(app(own.commandLine, { startedAt: null }), new Date('2026-05-01T09:00:00Z')).killed, []);
});

test('an unattended session may not end processes itself', () => {
  const command = claudeCommand();
  for (const rule of ['PowerShell(*Stop-Process*)', 'PowerShell(*taskkill*)', 'Bash(kill *)', 'Bash(*pkill *)']) assert.ok(command.includes(`"${rule}"`), rule);
});
