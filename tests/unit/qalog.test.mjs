import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { logQuestion, logAnswer, questionText, missingAnswers } from '../../plugin/scripts/lib/qalog.mjs';

test('ask then answer renders one entry with the exact text', () => {
  const w = tmp();
  logQuestion(w, { id: 'start-2', text: 'Chạy ticket dạng tự động hay tương tác?\nChọn một.', step: 'start' });
  logAnswer(w, { id: 'start-2', answer: 'Tự động', by: 'owner' });
  const md = readFileSync(join(w, 'summary', 'qa-log.md'), 'utf8');
  assert.match(md, /### start-2 — Chạy ticket dạng tự động hay tương tác\?\nChọn một\./);
  assert.match(md, /Answered by: owner/);
  assert.deepEqual(missingAnswers(w), []);
});
test('asking the same id twice keeps one entry; a second answer is a revision', () => {
  const w = tmp();
  logQuestion(w, { id: 'ba-Q1', text: 'A?' }); logQuestion(w, { id: 'ba-Q1', text: 'A?' });
  logAnswer(w, { id: 'ba-Q1', answer: 'x', by: 'owner' }); logAnswer(w, { id: 'ba-Q1', answer: 'y', by: 'owner' });
  const log = JSON.parse(readFileSync(join(w, 'summary', 'qa-log.json'), 'utf8'));
  assert.equal(log.length, 1);
  assert.equal(log[0].answer, 'y');
  assert.equal(log[0].revisions.length, 1);
});
test('red-line answers come first; unanswered ids are reported', () => {
  const w = tmp();
  logQuestion(w, { id: 'ba-Q1', text: 'normal' }); logQuestion(w, { id: 'architecture-Q1', text: 'money' }); logQuestion(w, { id: 'ba-Q2', text: 'open' });
  logAnswer(w, { id: 'ba-Q1', answer: 'a', by: 'product-owner' });
  logAnswer(w, { id: 'architecture-Q1', answer: 'b', by: 'product-owner', redLine: true });
  const md = readFileSync(join(w, 'summary', 'qa-log.md'), 'utf8');
  assert.ok(md.indexOf('architecture-Q1') < md.indexOf('ba-Q1'));
  assert.match(md, /\[RED LINE\]/);
  assert.deepEqual(missingAnswers(w), ['ba-Q2']);
});
test('answer without ask throws; questionText reads a work file', () => {
  const w = tmp();
  assert.throws(() => logAnswer(w, { id: 'ba-Q9', answer: 'x', by: 'owner' }), /no question ba-Q9 in the log/);
  const f = join(w, 'ba.md');
  writeFileSync(f, '## Questions\n- `Q1` · **Excused** · Học sinh vắng có phép có tính phí không?\n- `Q2` · **Late** · Đi muộn?\n');
  assert.match(questionText(f, 'Q1'), /Học sinh vắng có phép có tính phí không\?/);
  assert.doesNotMatch(questionText(f, 'Q1'), /Đi muộn/);
});

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
const nqt = (...a) => spawnSync(process.execPath, [new URL('../../plugin/scripts/nqt.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), ...a], { encoding: 'utf8' });

test('CLI: ask then answer logs the answer and writes the brief', () => {
  const w = tmp();
  writeFileSync(join(w, 'ba.md'), '## Owner questions\n- `Q1` · **Fee** · Tính phí không?\n');
  assert.equal(nqt('ask', w, '--from', join(w, 'ba.md'), '--q', 'Q1', '--step', 'ba').status, 0);
  const r = nqt('answer', w, '--q', 'ba-Q1', '--a', 'không', '--by', 'product-owner', '--reason', 'ticket');
  assert.equal(r.status, 0, r.stderr);
  const md = readFileSync(join(w, 'summary', 'qa-log.md'), 'utf8');
  assert.match(md, /### ba-Q1 — \*\*Fee\*\* · Tính phí không\?/);
  assert.match(md, /Answered by: product-owner/);
  assert.match(readFileSync(join(w, 'ticket-brief.md'), 'utf8'), /- ba-Q1 → không/);
});
test('CLI: answering an unasked id (bare or prefixed) fails and writes nothing', () => {
  const w = tmp();
  for (const id of ['Q1', 'ba-Q1']) {
    const r = nqt('answer', w, '--q', id, '--a', 'x');
    assert.equal(r.status, 1);
    assert.match(r.stderr, new RegExp(`no question ${id} in the log: run ask first`));
  }
  assert.equal(existsSync(join(w, 'ticket-brief.md')), false);
  assert.equal(existsSync(join(w, 'summary', 'qa-log.json')), false);
});
test('CLI: a bad --by fails in answer and in state --clear-wait', () => {
  const w = tmp();
  assert.equal(nqt('ask', w, '--id', 'start-1', '--text', 'Hỏi?').status, 0);
  const a = nqt('answer', w, '--q', 'start-1', '--a', 'x', '--by', 'robot');
  assert.equal(a.status, 1);
  assert.match(a.stderr, /bad value for --by: robot/);
  assert.equal(existsSync(join(w, 'ticket-brief.md')), false);
  nqt('state', w, '--init', 'p', 't');
  nqt('state', w, '--wait', 'question', 'start-1');
  const s = nqt('state', w, '--clear-wait', '--answer', 'x', '--by', 'robot');
  assert.equal(s.status, 1);
  assert.match(s.stderr, /bad value for --by: robot/);
});
test('CLI: ask --id approval-next and free-next take the next free number', () => {
  const w = tmp();
  assert.match(nqt('ask', w, '--id', 'approval-next', '--text', 'Duyệt brief?').stdout, /asked: approval-1 /);
  assert.match(nqt('ask', w, '--id', 'approval-next', '--text', 'Duyệt test?').stdout, /asked: approval-2 /);
  assert.match(nqt('ask', w, '--id', 'free-next', '--text', 'Hỏi tự do?').stdout, /asked: free-1 /);
  assert.equal(nqt('answer', w, '--q', 'approval-2', '--a', 'ok').status, 0);
  const log = JSON.parse(readFileSync(join(w, 'summary', 'qa-log.json'), 'utf8'));
  assert.deepEqual(log.map((e) => e.id), ['approval-1', 'approval-2', 'free-1']);
});
test('CLI: a waiting approval keeps its id across a resume; clear-wait --answer records that id', () => {
  const w = tmp();
  nqt('state', w, '--init', 'p', 't');
  assert.match(nqt('ask', w, '--id', 'approval-next', '--text', 'Duyệt brief?').stdout, /asked: approval-1 /);
  nqt('state', w, '--wait', 'approval', 'approval-1: approve the brief');
  // after /clear the lead re-asks with the id from waiting: ask is idempotent for an existing id
  assert.match(nqt('ask', w, '--id', 'approval-1', '--text', 'Duyệt brief?').stdout, /asked: approval-1 /);
  assert.equal(nqt('state', w, '--clear-wait', '--answer', 'ok', '--by', 'owner').status, 0);
  const log = JSON.parse(readFileSync(join(w, 'summary', 'qa-log.json'), 'utf8'));
  assert.deepEqual(log.map((e) => [e.id, e.answer]), [['approval-1', 'ok']]);
  assert.equal(existsSync(join(w, 'ticket-brief.md')), false);
  writeFileSync(join(w, 'ba.md'), '## Owner questions\n- `Q1` · **Fee** · Tính phí?\n- `Q2` · **Late** · Muộn?\n');
  nqt('ask', w, '--from', join(w, 'ba.md'), '--q', 'Q1,Q2');
  nqt('state', w, '--wait', 'question', 'ba-Q1, ba-Q2: waiting for the customer');
  assert.equal(nqt('state', w, '--clear-wait', '--answer', 'yes', '--by', 'owner').status, 0);
  assert.match(readFileSync(join(w, 'ticket-brief.md'), 'utf8'), /- ba-Q1 → yes .*\n- ba-Q2 → yes /);
});
