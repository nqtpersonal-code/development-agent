// Test lock: the owner-approved test-scenarios.md is hashed; any later edit is caught by check-work.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readState, writeState } from './state.mjs';
import { keepLockedScenarios } from './history.mjs';
import { logQuestion, logAnswer } from './qalog.mjs';

const FILE = 'test-scenarios.md';

function hashOf(work) {
  const f = join(work, FILE);
  if (!existsSync(f)) throw new Error(`${FILE} is missing in ${work}`);
  const text = readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
  return createHash('sha256').update(text).digest('hex');
}

export function lockTests(work) {
  const state = readState(work);
  if (!state) throw new Error(`no state.json in ${work}`);
  const hash = hashOf(work);
  const round = (state.testsLock?.round ?? 0) + 1;
  const lock = { hash, at: new Date().toISOString(), round };
  const id = `lock-${round}`;
  logQuestion(work, { id, text: 'Test scenarios locked', step: 'test-design' });
  logAnswer(work, { id, answer: 'locked', by: 'lead' });
  keepLockedScenarios(work, FILE, round);
  // Last: a lock that is not in the log, or has no copy, must not count.
  writeState(work, { ...state, testsLock: lock });
  return lock;
}

export function lockStatus(work) {
  const lock = readState(work)?.testsLock;
  if (!lock) return { locked: false, intact: false };
  let intact = false;
  try {
    intact = hashOf(work) === lock.hash;
  } catch {}
  return { locked: true, intact };
}
