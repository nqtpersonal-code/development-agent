// Error events: each mistake found late is written down with the step that made it and the step that could have caught it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { logEvent, readEvents, stageAccuracy, EVENT_KINDS, WHY } from '../../plugin/scripts/lib/events.mjs';

const ev = (o = {}) => ({ kind: 'requirement', found: 'converge', started: 'analysis', couldCatch: 'test-design', why: 'missing-instruction', text: 'the excused rule was read as unexcused', at: '2026-12-28', ...o });

test('events get E1, E2 and are read back', () => {
  const w = tmp();
  assert.equal(logEvent(w, ev()), 'E1');
  assert.equal(logEvent(w, ev({ kind: 'code', started: 'implement', couldCatch: 'review', why: 'skipped', text: 'off by one' })), 'E2');
  assert.match(readFileSync(join(w, 'events.md'), 'utf8'), /- 2026-12-28 · E1 · requirement · found at converge · started at analysis · could catch: test-design \(missing-instruction\) · the excused rule/);
  const all = readEvents(w);
  assert.equal(all.length, 2);
  assert.deepEqual({ id: all[1].id, kind: all[1].kind, started: all[1].started, couldCatch: all[1].couldCatch, why: all[1].why }, { id: 'E2', kind: 'code', started: 'implement', couldCatch: 'review', why: 'skipped' });
  assert.deepEqual(stageAccuracy(all), { analysis: 1, implement: 1 });
});

test('a wrong kind, step or reason is refused with the valid values', () => {
  const w = tmp();
  assert.throws(() => logEvent(w, ev({ kind: 'oops' })), new RegExp(EVENT_KINDS.join('.*')));
  assert.throws(() => logEvent(w, ev({ found: 'nowhere' })), /analysis/);
  assert.throws(() => logEvent(w, ev({ why: 'bad luck' })), new RegExp(WHY.join('.*')));
  assert.throws(() => logEvent(w, ev({ text: ' ' })), /text/);
});

test('the event command', () => {
  const w = tmp();
  const f = join(w, 't.txt');
  writeFileSync(f, 'mất dòng thứ hai\ncủa báo cáo');
  const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [script, 'event', w, '--kind', 'test', '--found', 'report', '--started', 'test-design', '--could-catch', 'free-qa', '--why', 'missing-data', '--text-file', f], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /E1/);
  assert.match(readFileSync(join(w, 'events.md'), 'utf8'), /mất dòng thứ hai của báo cáo/);
});
