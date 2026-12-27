import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionProgress } from '../../plugin/scripts/lib/progress.mjs';

const json = (e) => `${JSON.stringify(e)}\n`;
const started = { type: 'system', subtype: 'task_started', tool_use_id: 't1', subagent_type: 'nqt:ba', description: 'Analyse the ticket' };
const uses = (name, input) => ({ type: 'assistant', parent_tool_use_id: 't1', message: { content: [{ type: 'tool_use', name, input }] } });

function run(events, chunk = (s) => [s]) {
  const lines = [];
  let t = 0;
  const p = sessionProgress((l) => lines.push(l.trim()), { now: () => t, everyMs: 100_000 });
  for (const [at, e] of events) {
    t = at;
    for (const c of chunk(typeof e === 'string' ? e : json(e))) p.push(c);
  }
  return { lines, result: p.end(), tokens: p.tokens() };
}

test('an agent is logged when it starts, every few minutes while it works, and when it ends', () => {
  const { lines, result } = run([
    [0, started],
    [10_000, uses('Read', { file_path: 'C:/x/WORK/ticket.md' })],
    [130_000, uses('Bash', { command: 'secret', description: 'Run the checks' })],
    [190_000, { type: 'system', subtype: 'task_notification', tool_use_id: 't1', status: 'completed' }],
    [190_000, { type: 'result', is_error: false, result: 'ok', total_cost_usd: 1.2 }],
  ]);
  assert.deepEqual(lines, [
    'agent ba: started — Analyse the ticket',
    'agent ba: working (2m 10s, 2 tool calls) — Bash Run the checks',
    'agent ba: done (3m 10s, 2 tool calls)',
  ]);
  assert.equal(result.total_cost_usd, 1.2);
});

test('lines cut anywhere, a plain json answer, noise and background commands are all handled', () => {
  const halves = (s) => [s.slice(0, 7), s.slice(7)];
  assert.equal(run([[0, { type: 'result', result: 'a' }]], halves).result.result, 'a');
  assert.equal(run([[0, JSON.stringify({ is_error: false, result: 'b' })]]).result.result, 'b');
  const { lines, result } = run([
    [0, 'not json\n'],
    [0, { type: 'system', subtype: 'task_started', tool_use_id: 'b1', task_type: 'local_bash', description: 'server' }],
    [0, { type: 'system', subtype: 'task_notification', tool_use_id: 'b1', status: 'completed' }],
  ]);
  assert.deepEqual(lines, []);
  assert.equal(result, null);
});

test('the tokens an agent used are logged when it ends and added up by kind of agent', () => {
  const done = (id, total) => ({ type: 'system', subtype: 'task_notification', tool_use_id: id, status: 'completed', usage: { total_tokens: total } });
  const { lines, tokens } = run([
    [0, started],
    [1000, done('t1', 90_400)],
    [2000, { ...started, tool_use_id: 't2', subagent_type: 'nqt:architect' }],
    [3000, done('t2', 186_000)],
    [4000, { ...started, tool_use_id: 't3' }],
    [5000, done('t3', 12_000)],
  ]);
  assert.equal(lines[1], 'agent ba: done (1s, 0 tool calls, 90k tokens)');
  assert.equal(tokens, 'architect 186k, ba 102k');
  assert.equal(run([[0, started]]).tokens, '');
});
