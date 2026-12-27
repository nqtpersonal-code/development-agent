import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { RETRY_MS, usageLimit, waitFor } from '../../plugin/scripts/lib/usagelimit.mjs';
import { newState, writeState, STEPS } from '../../plugin/scripts/lib/state.mjs';
import { runAutopilot } from '../../plugin/scripts/lib/autopilot.mjs';

const at = (h, m = 0) => { const d = new Date(2026, 11, 27, h, m, 0, 0); return d; };

test('a limit message is told from other errors, with the reset time when it gives one', () => {
  assert.deepEqual(usageLimit('boom'), { limit: false });
  assert.deepEqual(usageLimit(undefined), { limit: false });
  assert.equal(usageLimit('Claude AI usage limit reached|1767225600').until.getTime(), 1767225600_000);
  const pm = usageLimit("You've hit your limit · resets 3pm (Asia/Saigon)", at(10));
  assert.equal(pm.limit, true);
  assert.equal(pm.until.getHours(), 15);
  assert.equal(usageLimit('limit reached, resets at 09:30', at(10)).until.getDate(), 28, 'a time already past today is tomorrow');
  assert.deepEqual(usageLimit('5-hour limit reached'), { limit: true, until: null });
});

test('the wait runs to the reset plus a minute, retries every half hour without a time, and never passes what is left', () => {
  const now = at(10);
  assert.equal(waitFor(at(12), now, 1e12), 2 * 3600_000 + 60_000);
  assert.equal(waitFor(null, now, 1e12), RETRY_MS);
  assert.equal(waitFor(at(9), now, 1e12), RETRY_MS);
  assert.equal(waitFor(at(23), now, 3600_000), 3600_000);
});

// A stand-in for `claude -p` that hits the limit on its first FAKE_LIMITS calls, then finishes the ticket.
const FAKE = `
const fs = require('node:fs');
const { join } = require('node:path');
const count = join(process.env.FAKE_WORK, 'calls');
const n = (fs.existsSync(count) ? Number(fs.readFileSync(count, 'utf8')) : 0) + 1;
fs.writeFileSync(count, String(n));
if (n <= Number(process.env.FAKE_LIMITS)) { console.log(JSON.stringify({ is_error: true, result: 'Claude AI usage limit reached|1767225600', total_cost_usd: 0 })); process.exit(0); }
const file = join(process.env.FAKE_WORK, 'state.json');
const s = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const x of JSON.parse(process.env.FAKE_ORDER)) if (s.steps[x] === 'pending' && x !== 'final-checks' && x !== 'done') s.steps[x] = 'done';
s.current = 'final-checks';
fs.writeFileSync(file, JSON.stringify(s));
console.log(JSON.stringify({ is_error: false, result: 'ok', total_cost_usd: 0.5 }));
`;
function setup(limits) {
  const dir = tmp();
  writeFileSync(join(dir, 'fake.cjs'), FAKE);
  const work = join(dir, 'work');
  const s = newState('p', '7');
  s.steps.proposal = 'skipped';
  writeState(work, s);
  Object.assign(process.env, { FAKE_WORK: work, FAKE_LIMITS: String(limits), FAKE_ORDER: JSON.stringify(STEPS), NQT_AUTOPILOT: '1' });
  return { work, root: dir, claude: `node "${join(dir, 'fake.cjs')}"` };
}

test('the runner waits out the usage limit and runs the same session again, without counting it', async () => {
  const s = setup(2);
  const sleeps = [];
  const r = await runAutopilot({ ...s, ticket: '7', maxSessions: 2, now: () => new Date(1767225600_000 - 3600_000), sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(r.reason, 'finished');
  assert.deepEqual(sleeps, [3600_000 + 60_000, 3600_000 + 60_000]);
  assert.equal(r.cost, 0.5);
  const log = readFileSync(join(s.work, 'autopilot.log'), 'utf8');
  assert.equal(log.match(/waiting: usage limit reached/g).length, 2);
});

test('after the hours it may wait are used up, the run stops with the limit as the reason; 0 hours means no waiting', async () => {
  const sleeps = [];
  const r = await runAutopilot({ ...setup(99), ticket: '7', maxWaitHours: 1, now: () => new Date(2026, 0, 1), sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(r.reason, 'error');
  assert.match(r.detail, /still reached after waiting 1 hours/);
  assert.ok(sleeps.reduce((a, b) => a + b, 0) <= 3600_000);
  const none = await runAutopilot({ ...setup(1), ticket: '7', maxWaitHours: 0, sleep: async () => { throw new Error('must not wait'); } });
  assert.equal(none.reason, 'error');
});
