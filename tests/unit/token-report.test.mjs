import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { report, sessionFiles } from '../../tools/token-report.mjs';

const turn = (id, model, output, command) => JSON.stringify({ message: { id, model, usage: { input_tokens: 0, output_tokens: output }, content: command ? [{ type: 'tool_use', id: `t-${id}`, input: { command } }] : [] } });
const put = (p, t) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); };

test('token report knows the current steps and splits the cost by model', () => {
  const d = tmp(), f = join(d, 's.jsonl');
  put(f, [turn('a', 'claude-sonnet-x', 10, 'node nqt.mjs state W --set checklist=done'), turn('b', 'claude-sonnet-x', 20, 'node nqt.mjs state W --set converge=done'), turn('c', 'claude-sonnet-x', 5, 'node nqt.mjs state W --set final-checks=done')].join('\n'));
  put(join(d, 's', 'subagents', 'x.jsonl'), turn('d', 'claude-opus-x', 100));
  put(join(d, 's', 'subagents', 'x.meta.json'), JSON.stringify({ agentType: 'nqt:reviewer', toolUseId: 't-b' }));
  const r = report([f]);
  assert.deepEqual(Object.keys(r.byStep), ['final-checks', 'converge', 'checklist']);
  assert.equal(r.byStep.converge.agents.output, 100);
  assert.deepEqual([r.byModel['claude-sonnet-x'].output, r.byModel['claude-opus-x'].output], [35, 100]);
});

test('the sessions of an automatic run are found through the ids in its log', () => {
  const home = tmp(), a = '11111111-1111-4111-8111-111111111111', b = '22222222-2222-4222-8222-222222222222';
  for (const id of [a, b]) put(join(home, 'projects', 'C--x', `${id}.jsonl`), '');
  const log = join(home, 'autopilot.log');
  put(log, `T start: ticket 7\nT session 1 begins: ${b}\nT session 1: step brief\nT session 2 begins: ${a}\nT session 3 begins: 33333333-3333-4333-8333-333333333333\n`);
  const r = sessionFiles(log, home);
  assert.deepEqual(r.files.map((f) => f.slice(-42, -6)), [b, a]);
  assert.equal(r.missing.length, 1);
});
