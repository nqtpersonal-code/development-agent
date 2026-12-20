import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { STEPS, newState, readState, writeState, setStep, setWaiting, setFlag, resumeState, migrateState, reopenFrom } from '../../plugin/scripts/lib/state.mjs';

test('a new state starts at setup with every step pending', () => {
  const s = newState('sample', '12');
  assert.equal(s.current, 'setup');
  assert.deepEqual(Object.keys(s.steps), STEPS);
  assert.ok(Object.values(s.steps).every((v) => v === 'pending'));
});

test('the risk step sits between screens and brief', () => {
  assert.deepEqual(STEPS.slice(3, 6), ['screens', 'risk', 'brief']);
});

test('readState returns null when no state exists', () => {
  assert.equal(readState(tmp()), null);
});

test('finishing a step moves current to the next open step, skipping skipped ones', () => {
  const d = tmp();
  writeState(d, newState('sample', '12'));
  setStep(d, 'setup', 'done');
  setStep(d, 'screens', 'skipped');
  setStep(d, 'risk', 'skipped');
  setStep(d, 'proposal', 'skipped');
  const s = setStep(d, 'analysis', 'done');
  assert.equal(s.current, 'brief');
  assert.equal(readState(d).current, 'brief');
});

test('a pending owner question survives a reload (resume after /clear)', () => {
  const d = tmp();
  writeState(d, newState('sample', '12'));
  setWaiting(d, { kind: 'question', text: 'Học sinh nghỉ có phép có tính học phí không?' });
  const s = readState(d);
  assert.equal(s.waitingFor.kind, 'question');
  assert.match(s.waitingFor.text, /nghỉ có phép/);
  assert.ok(s.waitingFor.since);
  setWaiting(d, null);
  assert.equal(readState(d).waitingFor, null);
});

test('resuming drops a pending clear-suggestion but keeps a pending question', () => {
  const d = tmp();
  writeState(d, newState('sample', '12'));
  setWaiting(d, { kind: 'clear-suggestion', text: 'you may /clear' });
  assert.equal(resumeState(d).waitingFor, null);
  setWaiting(d, { kind: 'question', text: 'Có tính buổi nghỉ có phép?' });
  assert.equal(resumeState(d).waitingFor.kind, 'question');
});

test('a corrupted state file raises an error naming the file', () => {
  const d = tmp();
  writeFileSync(join(d, 'state.json'), '{not json');
  assert.throws(() => readState(d), /state\.json/);
});

test('setFlag stores booleans and counters and rejects unknown flags', () => {
  const d = tmp();
  writeState(d, newState('sample', '12'));
  setFlag(d, 'hasUI', 'true');
  setFlag(d, 'architect', 'false');
  const s = readState(d);
  assert.equal(s.flags.hasUI, true);
  assert.equal(s.flags.architect, false);
  assert.throws(() => setFlag(d, 'colour', 'red'), /unknown flag/);
});

test('setStep rejects unknown steps and statuses', () => {
  const d = tmp();
  writeState(d, newState('sample', '12'));
  assert.throws(() => setStep(d, 'deploy', 'done'), /unknown step/);
  assert.throws(() => setStep(d, 'setup', 'finished'), /unknown status/);
});

test('new step order has checklist and converge, no qa', () => {
  assert.deepEqual(STEPS, ['setup','proposal','analysis','screens','risk','brief','architect','checklist','test-design','free-qa','design','plan','plan-check','implement','review','converge','report','final-checks','done']);
});
test('migrateState turns a 0.16 state into the new order', () => {
  const old = { project: 'p', ticket: '1', current: 'qa', steps: { setup:'done', analysis:'done', screens:'skipped', risk:'skipped', brief:'done', 'test-design':'done', 'free-qa':'done', architect:'skipped', design:'done', plan:'done', 'plan-check':'done', implement:'done', review:'done', qa:'running', report:'pending', done:'pending' }, flags: { hasUI: true, architect: false, fast: null, auto: null }, waitingFor: null };
  const s = migrateState(structuredClone(old));
  assert.equal(s.steps.converge, 'running');
  assert.equal(s.steps.qa, undefined);
  assert.equal(s.steps.checklist, 'skipped');
  assert.equal(s.current, 'converge');
  assert.deepEqual([s.flags.mode, s.flags.testMode, s.flags.ticketSystem, s.testsLock], [null, null, null, null]);
});
test('string flags are validated', () => {
  const w = tmp(); writeState(w, newState('p', '1'));
  setFlag(w, 'mode', 'auto'); setFlag(w, 'testMode', 'review'); setFlag(w, 'ticketSystem', 'manual');
  assert.deepEqual([readState(w).flags.mode, readState(w).flags.testMode, readState(w).flags.ticketSystem], ['auto', 'review', 'manual']);
  assert.throws(() => setFlag(w, 'mode', 'fast'), /bad value for mode: fast/);
});
test('reopenFrom sets the step and every later one back to pending', () => {
  const w = tmp(); writeState(w, newState('p', '1'));
  for (const s of STEPS.slice(0, -1)) setStep(w, s, 'done');
  const s = reopenFrom(w, 'review');
  assert.deepEqual(['implement','review','converge','report'].map((x) => s.steps[x]), ['done','pending','pending','pending']);
  assert.equal(s.current, 'review');
});
