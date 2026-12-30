import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';
import { embedInReport } from '../../plugin/scripts/lib/reviewguide.mjs';
import { approveProposal } from '../../plugin/scripts/lib/proposal.mjs';
import { logAnswer, logQuestion } from '../../plugin/scripts/lib/qalog.mjs';
import { newState, writeState, setStep } from '../../plugin/scripts/lib/state.mjs';

const put = (w, f, t) => { mkdirSync(join(w, f, '..'), { recursive: true }); writeFileSync(join(w, f), t); };
const PROPOSAL = '# Proposal\nStatus: draft\n## Understanding\nx\n## Work items\n### G1 · [Change] discount from 18\n- Today: from 20. → G1\n## Mockups\nnone\n## Not doing\nnone\n## Assumptions\n- Invoices of earlier months use the new rule too.\n## Questions\nnone\n';

test('a criterion that rests on an assumption is not labelled as the owner\'s', () => {
  const w = tmp();
  put(w, 'ticket-brief.md', '## Acceptance criteria\n- TC1: x [OWNER A1]\n- TC2: y [OWNER G1]\n');
  const p = checkWork(w, 'brief').problems.join('\n');
  assert.match(p, /TC1.*\[ASSUMED A1\]/);
  assert.doesNotMatch(p, /TC2/);
});

test('the report puts what was assumed in the proposal under what needs the owner, whatever the lead wrote', () => {
  const w = tmp();
  writeState(w, newState('p', '1'));
  put(w, 'proposal.md', PROPOSAL);
  logQuestion(w, { id: 'approval-1', text: 'ok?', step: 'proposal' });
  logAnswer(w, { id: 'approval-1', answer: 'Approve', by: 'owner' });
  approveProposal(w, 'approval-1', { date: '2026-01-01' });
  setStep(w, 'proposal', 'done');
  put(w, 'ticket-brief.md', '## Acceptance criteria\n- TC1 · the September invoice is 2,565,000 [ASSUMED A1]\n');
  put(w, 'final-report.md', '# R\n\n## Needs your review\nnone\n\n## Changed\nx\n');
  embedInReport(w, undefined, undefined, 'en');
  embedInReport(w, undefined, undefined, 'en');
  const t = readFileSync(join(w, 'final-report.md'), 'utf8');
  const mine = t.slice(t.indexOf('## Needs your review'), t.indexOf('## Changed'));
  assert.match(mine, /A1 · Invoices of earlier months use the new rule too/);
  assert.match(mine, /TC1 · the September invoice is 2,565,000/);
  assert.equal(t.split('A1 · Invoices').length, 2, 'written once');
});

test('the report quotes a labelled line cleanly and does not claim nobody was asked', () => {
  const w = tmp();
  writeState(w, newState('p', '1'));
  put(w, 'proposal.md', PROPOSAL);
  logQuestion(w, { id: 'approval-1', text: 'ok?', step: 'proposal' });
  logAnswer(w, { id: 'approval-1', answer: 'Approve', by: 'owner' });
  approveProposal(w, 'approval-1', { date: '2026-01-01' });
  setStep(w, 'proposal', 'done');
  put(w, 'ticket-brief.md', '## Requirements\n4. Old invoices use the new rule `[AUTO ba-Q1]` (A1 `[ASSUMED A1]`).\n## Acceptance criteria\n- TC7 · September shows 2,565,000 `[AUTO ba-Q1]` `[ASSUMED A1]`\n');
  put(w, 'final-report.md', '# R\n\n## Changed\nx\n');
  embedInReport(w, undefined, undefined, 'en');
  const t = readFileSync(join(w, 'final-report.md'), 'utf8');
  assert.ok(t.includes('  - Old invoices use the new rule `[AUTO ba-Q1]` (A1).\n'), t);
  assert.ok(t.includes('  - TC7 · September shows 2,565,000 `[AUTO ba-Q1]`\n'), t);
  assert.doesNotMatch(t, /nobody was asked/);
});
