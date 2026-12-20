import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDenials, claudeCommand } from '../../plugin/scripts/lib/autopilot.mjs';

test('an automatic session is refused the test and lint commands of the project, however wrapped', () => {
  const d = checkDenials({ runTests: 'cd api && npm test', runChecks: 'npm run lint && npm run "type check"', runApp: 'npm run build && npm start' });
  for (const rule of ['Bash(*npm test*)', 'PowerShell(*npm test*)', 'Bash(*npm run lint*)', 'Bash(*npm run *type check**)']) assert.ok(d.includes(rule), rule);
  assert.ok(!d.some((r) => r.includes('cd api')));
  assert.ok(claudeCommand({ denied: d }).includes('"Bash(*npm test*)"'));
});

test('what starts the app stays allowed, and lint-changed is refused even without project commands', () => {
  const d = checkDenials({ runTests: 'none', runChecks: 'npm run build', runApp: 'cd api && npm run build && npm start' });
  assert.ok(!d.some((r) => r.includes('npm run build')));
  assert.ok(d.includes('Bash(*nqt.mjs* lint-changed*)'));
  assert.ok(claudeCommand().includes('lint-changed'));
});
