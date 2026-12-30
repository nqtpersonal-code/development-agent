import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';
import { logAnswer, logQuestion } from '../../plugin/scripts/lib/qalog.mjs';
import { parsePoDecisions, reviewGuide } from '../../plugin/scripts/lib/reviewguide.mjs';

const put = (w, f, t) => { mkdirSync(join(w, f, '..'), { recursive: true }); writeFileSync(join(w, f), t); };
const say = (w, id, by) => { logQuestion(w, { id, text: 'Q?', step: 'analysis' }); logAnswer(w, { id, answer: 'keep', by }); };
const entry = (extra) => `### ba-Q1 · Attendance\n**Decision**: keep\n**Source**: [CODE]\n**Confidence**: high\n${extra}**If you choose differently**: hide it\n`;
const msgs = (w, step) => checkWork(w, step).problems.join('\n');

test('a decision made for the owner is weighed against what must always hold', () => {
  const w = tmp();
  put(w, 'ticket-brief.md', '## Acceptance criteria\n- TC1: x\n');
  say(w, 'ba-Q1', 'product-owner');
  say(w, 'ba-Q2', 'owner');
  say(w, 'approval-1', 'product-owner');
  put(w, 'po-decisions.md', entry(''));
  assert.match(msgs(w, 'brief'), /ba-Q1.*Must hold.*nqt:product-owner/s);
  assert.doesNotMatch(msgs(w, 'brief'), /ba-Q2.*Must hold|approval-1.*Must hold/);
  put(w, 'po-decisions.md', entry('**Must hold**: I1 · kept — the list filters it\n'));
  assert.doesNotMatch(msgs(w, 'brief'), /Must hold/);
  put(w, 'po-decisions.md', entry('**Must hold**: none — only the wording of a button\n'));
  assert.doesNotMatch(msgs(w, 'brief'), /Must hold/);
});

test('a decision that leaves something broken must be reviewed', () => {
  const w = tmp();
  say(w, 'ba-Q1', 'product-owner');
  put(w, 'po-decisions.md', entry('**Must hold**: I1 · broken — the attendance page still shows deleted students\n'));
  const g = reviewGuide(w, 'vi');
  assert.deepEqual(g.must.map((e) => e.id), ['ba-Q1']);
  assert.match(g.md, /Điều phải luôn đúng: I1 · bị phá — the attendance page/);
});

test('field names written in the owner\'s language are still read', () => {
  const d = parsePoDecisions('### ba-Q1 · X\n**Quyết định**: giữ\n**Nguồn**: [CODE] a\n**Độ tin cậy**: high\n**Phải luôn đúng**: none — x\n**Nếu chọn khác**: ẩn\n')['ba-Q1'];
  assert.deepEqual([d.decision, d.source, d.confidence, d.holds, d.ifDifferent], ['giữ', '[CODE] a', 'high', 'none — x', 'ẩn']);
});

test('a criterion from a machine decision is not labelled as the owner\'s', () => {
  const w = tmp();
  say(w, 'ba-Q1', 'product-owner');
  say(w, 'ba-Q2', 'owner');
  put(w, 'po-decisions.md', entry('**Must hold**: none — x\n'));
  put(w, 'ticket-brief.md', '## Acceptance criteria\n- TC1: x [OWNER ba-Q2]\n- TC2: y [OWNER ba-Q1]\n');
  assert.match(msgs(w, 'brief'), /TC2.*ba-Q1.*\[AUTO ba-Q1\]/);
  assert.doesNotMatch(msgs(w, 'brief'), /TC1: x/);
  put(w, 'ticket-brief.md', '## Acceptance criteria\n- TC1: x [OWNER ba-Q2]\n- TC2: y [AUTO ba-Q1]\n## Owner answers\n- ba-Q1 → keep\n');
  assert.doesNotMatch(msgs(w, 'brief'), /AUTO/);
});

test('the product-owner is told to think before it chooses', () => {
  const po = readFileSync(new URL('../../plugin/agents/product-owner.md', import.meta.url), 'utf8');
  assert.match(po, /Before you choose/);
  assert.match(po, /\*\*Must hold\*\*/);
  assert.match(readFileSync(new URL('../../plugin/shared/rules.md', import.meta.url), 'utf8'), /\| `\[AUTO\]` \|/);
});

test('an assumption of the proposal is a fact to check, not a decision of the owner', () => {
  const read = (f) => readFileSync(new URL(`../../plugin/${f}`, import.meta.url), 'utf8');
  assert.doesNotMatch(read('agents/product-owner.md'), /"Not doing" and assumptions/);
  assert.doesNotMatch(read('agents/ba.md'), /"Not doing" and assumptions are the owner's decisions/);
  assert.match(read('agents/product-owner.md'), /Assumptions.{0,80}not a source/);
});
