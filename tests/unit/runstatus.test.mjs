import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { newState, writeState } from '../../plugin/scripts/lib/state.mjs';
import { renderStatus, runStatus } from '../../plugin/scripts/lib/runstatus.mjs';

const LOG = `2026-12-28T08:00:00.000Z start: ticket 7, cost cap $10, at most 12 sessions
2026-12-28T08:00:01.000Z session 1 begins: abc
2026-12-28T08:00:05.000Z   agent ba: started — BA analysis
2026-12-28T08:01:00.000Z   agent ba: done (55s, 8 tool calls, 23k tokens)
2026-12-28T08:01:10.000Z   agent architect: started — Technical design
2026-12-28T08:04:00.000Z   agent architect: working (2m 50s, 30 tool calls) — Write architecture.md
2026-12-28T08:05:00.000Z   agent architect: failed (3m 50s, 31 tool calls) — API Error: Connection closed mid-response
2026-12-28T08:05:10.000Z retry: connection error (1 of 3), a fresh session starts in 15 s
2026-12-28T08:05:30.000Z   agent qa: started — QA test design
`;

test('status: the step, the agent at work, the failed agent with its reason, cost and silence', () => {
  const w = tmp();
  const s = newState('p', '7');
  s.steps.setup = 'done'; s.steps.proposal = 'skipped'; s.current = 'analysis';
  writeState(w, s);
  writeFileSync(join(w, 'autopilot.log'), `old line\n2026-12-27T01:00:00.000Z start: ticket 7, cost cap $3, at most 1 sessions\n${LOG}2026-12-28T08:06:00.000Z session 1: step analysis (2/18 done), cost so far $1.25\n`);
  const r = runStatus(w, Date.parse('2026-12-28T08:30:00Z'));
  assert.equal(r.cap, 10, 'only the last run counts');
  assert.equal(r.cost, 1.25);
  assert.equal(r.running, false);
  assert.deepEqual(r.inProgress.map((a) => a.name), ['qa']);
  assert.match(r.failed.join(), /architect failed .*Connection closed mid-response/);
  assert.match(r.retries.join(), /retry: connection error \(1 of 3\)/);
  assert.equal(r.quietSeconds, 24 * 60);
  const text = renderStatus(r, 'vi');
  assert.match(text, /Lần chạy tự động[\s\S]*Bước: analysis[\s\S]*Agent không xong[\s\S]*Connection closed[\s\S]*Chi phí: \$1\.25 \/ \$10/);
  assert.doesNotMatch(renderStatus(r, 'vi'), /Step:|Cost:/);
});
