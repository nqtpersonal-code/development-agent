// The proposal step: what the team intends to do, approved by the owner before the analysis.
// The approval is enforced here, not in a prompt: no owner's yes to this very version, no analysis and no automatic run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BA_SECTIONS } from '../helpers/ba.mjs';
import { tmp } from '../helpers/tmp.mjs';
import { approveProposal, assumptionIds, factsUnchecked, briefAgainstProposal, currentItems, nextPart, proposalGate, proposalLines, proposalProblems, proposalStatus, readProposal, runnerGate, unreportedSeen, foundBeyondItems } from '../../plugin/scripts/lib/proposal.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';
import { logAnswer, logQuestion, readLog } from '../../plugin/scripts/lib/qalog.mjs';
import { agentBrief } from '../../plugin/scripts/lib/docs.mjs';
import { migrateState, newState, readState, reopenFrom, setFlag, setStep, writeState } from '../../plugin/scripts/lib/state.mjs';

const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
const plugin = fileURLToPath(new URL('../../plugin/', import.meta.url));
const read = (p) => readFileSync(join(plugin, p), 'utf8');
const put = (p, t) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); };
const cli = (env, ...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', env: { ...process.env, ...env } });
const day = { date: '2026-12-20' };
const MOCKUP = 'proposal/mockups/M1.html';

const proposal = ({ assumptions = 'none', questions = 'none', mockups = `| M1 | Bảng phí | số buổi trừ | [mockup](${MOCKUP}) |` } = {}) => `# Đề xuất (Proposal)
Status: draft

## Cách hiểu (Understanding)
Học sinh vắng có phép không bị tính phí buổi đó.

## Việc sẽ làm (Work items)
### G1 · [Change] Cách tính phí tháng
- Example: bé A học 10 buổi, vắng phép 2: 1.000.000 → 800.000
- Mockup: M1
### G2 · [Add] Cột số buổi được trừ

## How it will be done
none

## Mockups
| id | screen | shows | file |
|---|---|---|---|
${mockups}

## Not doing
- Không sửa hóa đơn đã chốt.

## Assumptions
${assumptions}

## Questions
${questions}
`;

// A ticket with a draft shown to the owner a minute ago.
function ticket(opts) {
  const w = tmp();
  writeState(w, newState('p', '1'));
  put(join(w, 'proposal.md'), proposal(opts));
  put(join(w, MOCKUP), '<p>phí</p>');
  age(w);
  return w;
}
const age = (w) => { const t = new Date(Date.now() - 60_000); for (const f of ['proposal.md', MOCKUP]) utimesSync(join(w, f), t, t); };
const say = (w, id, answer, by = 'owner') => { logQuestion(w, { id, text: '?' }); logAnswer(w, { id, answer, by }); };
function approvedTicket(opts) {
  const w = ticket(opts);
  say(w, 'approval-1', 'Duyệt');
  approveProposal(w, 'approval-1', day);
  setStep(w, 'setup', 'done');
  setStep(w, 'proposal', 'done');
  return w;
}

test('readProposal finds the items, the mockups and the status; no file is null', () => {
  assert.equal(readProposal(tmp()), null);
  const p = readProposal(ticket());
  assert.deepEqual(p.items, ['G1', 'G2']);
  assert.deepEqual(p.mockups, [{ id: 'M1', file: MOCKUP }]);
  assert.equal(p.status, 'draft');
});

test('a proposal is not ready with an open question, a missing section or a mockup without its file', () => {
  assert.deepEqual(proposalProblems(ticket()), []);
  assert.match(proposalProblems(tmp()).join(), /does not exist/);
  assert.match(proposalProblems(ticket({ questions: '- Q1 · Vắng không phép thì sao?' })).join('\n'), /open questions/);
  assert.match(proposalProblems(ticket({ mockups: '| M2 | x | y | [mockup](proposal/mockups/M2.html) |' })).join('\n'), /M2\.html/);
  const w = ticket();
  logQuestion(w, { id: 'proposal-Q1', text: '?' });
  logQuestion(w, { id: 'ba-Q1', text: '?' });
  assert.match(proposalProblems(w).join('\n'), /proposal-Q1/);
  assert.doesNotMatch(proposalProblems(w).join('\n'), /ba-Q1/);
  put(join(w, 'proposal.md'), proposal().replace('## Not doing', '## Khác'));
  assert.match(proposalProblems(w).join('\n'), /"Not doing"/);
});

test('only the owner approves, on an answer given after this very version was shown', () => {
  const w = ticket();
  assert.throws(() => approveProposal(w, 'approval-1', day), /no answer/);
  logQuestion(w, { id: 'approval-1', text: 'Đúng ý chưa?' });
  assert.throws(() => approveProposal(w, 'approval-1', day), /no answer/);
  for (const by of ['lead', 'product-owner']) {
    const x = ticket();
    say(x, 'approval-1', 'ok', by);
    assert.throws(() => approveProposal(x, 'approval-1', day), /only the owner/);
  }
  logAnswer(w, { id: 'approval-1', answer: 'Duyệt', by: 'owner' });
  assert.throws(() => approveProposal(w, 'approval-1', { ...day, unattended: true }), /only the owner/);
  const later = new Date(Date.now() + 60_000);
  for (const f of ['proposal.md', MOCKUP]) {
    utimesSync(join(w, f), later, later);
    assert.throws(() => approveProposal(w, 'approval-1', day), /changed after approval-1/, f);
    age(w);
  }
  approveProposal(w, 'approval-1', day);
  assert.equal(proposalStatus(w), 'approved');
  assert.match(readFileSync(join(w, 'proposal.md'), 'utf8'), /^Status: approved \(2026-12-20\)$/m);
});

test('an approval holds for exactly the text and the mockups shown', () => {
  for (const f of ['proposal.md', MOCKUP]) {
    const w = approvedTicket();
    put(join(w, f), `${readFileSync(join(w, f), 'utf8')}\nthêm\n`);
    assert.equal(proposalStatus(w), 'changed', f);
    assert.match(proposalLines(w, readState(w))[0], /CHANGED/);
    assert.match(runnerGate(w, readState(w)), /changed/);
  }
});

test('the step is done only with the approval, and skipped only on the owner\'s no', () => {
  const w = ticket();
  assert.match(proposalGate(w, readState(w), 'done'), /draft/);
  assert.match(cli({}, 'state', w, '--set', 'proposal=done').stderr, /approved/);
  assert.equal(readState(w).steps.proposal, 'pending');
  const n = tmp();
  writeState(n, newState('p', '1'));
  const skip = () => cli({}, 'state', n, '--flag', 'proposal=skip', '--set', 'proposal=skipped');
  assert.match(skip().stderr, /start-0/);
  say(n, 'start-0', 'Không', 'lead');
  assert.match(skip().stderr, /start-0/);
  logAnswer(n, { id: 'start-0', answer: 'Không', by: 'owner' });
  const r = skip();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readState(n).steps.proposal, 'skipped');
});

test('going back to the proposal asks for a new approval; going back to a later step keeps it', () => {
  const w = approvedTicket();
  reopenFrom(w, 'brief');
  assert.equal(proposalStatus(w), 'approved');
  reopenFrom(w, 'proposal');
  assert.equal(proposalStatus(w), 'draft');
});

test('a ticket analysed by an older version does not go back to the proposal', () => {
  const old = (analysis) => { const s = newState('p', '1'); delete s.proposal; delete s.steps.proposal; delete s.flags.proposal; s.steps.setup = 'done'; s.steps.analysis = analysis; s.current = 'analysis'; return s; };
  assert.equal(migrateState(old('done')).steps.proposal, 'skipped');
  assert.equal(migrateState(old('pending')).steps.proposal, 'pending');
});

test('the owner is asked once whether they want a proposal, never in an automatic run', () => {
  const w = tmp();
  writeState(w, newState('p', '1'));
  const lines = (auto) => proposalLines(w, readState(w), { auto }).join('\n');
  assert.match(lines(false), /^proposal: ask \(start-0\)/);
  assert.equal(lines(true), '');
  setFlag(w, 'proposal', 'make');
  assert.doesNotMatch(lines(false), /start-0/);
  setFlag(w, 'proposal', 'skip');
  assert.match(lines(false), /did not want one/);
  put(join(w, 'clarify', 'clarify.md'), '# cũ');
  assert.match(lines(false), /older clarify guide/);
});

// --- the automatic run ---
test('an automatic run refuses to start without the approval; --skip-proposal is the owner\'s no', () => {
  const data = tmp(), w = join(data, 'work', 'sample', '7');
  put(join(data, 'projects', 'sample', 'project.md'), '---\nname: sample\n---\n');
  put(join(w, 'ticket.md'), '# t');
  writeState(w, newState('sample', '7'));
  const env = { NQT_DATA_DIR: data, NQT_CLAUDE_CMD: 'node -e "process.exit(1)"' };
  const run = (...a) => cli(env, 'autopilot', '--ticket', '7', '--project', 'sample', '--root', data, ...a);
  const r = run();
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /need-proposal/);
  assert.ok(!existsSync(join(w, 'autopilot.lock')));
  assert.equal(runnerGate(w, readState(w)) !== null, true);
  assert.doesNotMatch(run('--skip-proposal').stdout, /need-proposal/);
  assert.equal(readState(w).steps.proposal, 'skipped');
  const e = readLog(w).find((x) => x.id === 'start-0');
  assert.equal(e.by, 'owner');
  assert.equal(runnerGate(approvedTicket(), { ...newState('p', '1'), steps: { proposal: 'skipped' } }), null);
  const ok = approvedTicket();
  assert.equal(runnerGate(ok, readState(ok)), null);
});

// --- what the next steps owe to it ---
const IMPACT = ['Change points', 'What else this could break', 'Already in the system', 'Checked and rejected', 'Not scanned', 'Invariants', 'State changes'].map((h) => `## ${h}\nnone\n`).join('');
const BA = 'Screen design needed: no\nTicket kind: change\nFast path: not eligible\n' + BA_SECTIONS;
const analysed = (w, extra = '') => { put(join(w, 'trace', 'impact.md'), IMPACT); put(join(w, 'ba.md'), BA + extra); return checkWork(w, 'analysis').problems.join('\n'); };

test('the analysis answers every approved item; without an approved proposal nothing changes', () => {
  assert.equal(analysed(tmp()), '');
  assert.equal(analysed(ticket()), '', 'a draft binds nobody');
  const w = approvedTicket();
  assert.match(analysed(w), /G1, G2/);
  assert.match(analysed(w), /no "Found beyond the list" section/);
  const row = '\n## Found beyond the list\nnone\n## Đối chiếu (Proposal)\n| G1 | kept | TC1 |\n';
  assert.match(analysed(w, row), /for G2 of/);
  assert.match(analysed(w, `${row}| G2 | xem sau | |\n`), /for G2 of/);
  assert.equal(analysed(w, `${row}| G2 | question | ba-Q1 |\n`), '');
});

test('an assumption of the proposal is a fact to check: each one needs confirmed, wrong or cannot tell', () => {
  const w = approvedTicket({ assumptions: '- Mọi lớp chỉ có một giáo viên\n- Dữ liệu điểm danh không có dòng trùng' });
  assert.deepEqual(assumptionIds(w), ['A1', 'A2']);
  const ok = '\n## Found beyond the list\nnone\n## Đối chiếu (Proposal)\n| G1 | kept | TC1 |\n| G2 | kept | TC2 |\n';
  assert.equal(factsUnchecked(w, ok).join(), 'A1,A2');
  assert.deepEqual(factsUnchecked(w, `${ok}## Proposal facts checked\nA1 · confirmed · classes.service.ts:12\nA2 · wrong · 2 dòng trùng, ids 40 và 41\n`), []);
  assert.equal(factsUnchecked(w, `${ok}## Proposal facts checked\nA1 · confirmed · x\nA2 · chắc đúng\n`).join(), 'A2');
  assert.match(analysed(w, ok), /no "Proposal facts checked" line for A1, A2/);
  assert.deepEqual(assumptionIds(approvedTicket()), []);
});

const brief = (diff) => `# Brief\n## Requirements\n- TC1: G1 trừ phí; G2 thêm cột\n## Change points\nnone\n${diff === null ? '' : `## 9. Khác so với đề xuất (Differences from the proposal)\n${diff}\n`}## 10. Owner answers\n`;

test('the brief names every item and says what differs; with no difference it needs no second yes', () => {
  const w = approvedTicket();
  assert.match(briefAgainstProposal(w, brief(null)).problems.join(), /Differences from the proposal/);
  assert.match(briefAgainstProposal(w, brief('none').replace('G2 ', '')).problems.join(), /^G2 /);
  assert.deepEqual(briefAgainstProposal(w, brief('none')), { problems: [], same: true });
  assert.deepEqual(briefAgainstProposal(w, brief('- G2: bỏ, màn hình đã có cột này (ba-Q1)')), { problems: [], same: false });
  assert.deepEqual(briefAgainstProposal(ticket(), brief(null)), { problems: [], same: false });
});

test('proposal --brief approves by rule only when the brief keeps to the proposal', () => {
  const approvals = (w) => readLog(w).filter((e) => e.by === 'lead');
  const w = approvedTicket();
  put(join(w, 'ticket-brief.md'), brief('- G2: bỏ'));
  assert.match(cli({}, 'proposal', w, '--brief').stdout, /needs its approval as usual/);
  assert.equal(approvals(w).length, 0);
  put(join(w, 'ticket-brief.md'), brief('none'));
  assert.match(cli({}, 'proposal', w, '--brief').stdout, /approved by rule/);
  assert.equal(approvals(w).length, 1);
  const n = ticket();
  put(join(n, 'ticket-brief.md'), brief('none'));
  assert.match(cli({}, 'proposal', n, '--brief').stdout, /needs its approval as usual/);
});

test('a decision that departs from the proposal is tagged, and listed after the red lines', () => {
  const w = approvedTicket();
  for (const id of ['ba-Q1', 'ba-Q2', 'ba-Q3']) logQuestion(w, { id, text: `câu ${id}` });
  const answer = (id, ...f) => cli({}, 'answer', w, '--q', id, '--a', 'x', '--by', 'product-owner', ...f);
  assert.equal(answer('ba-Q1').status, 0);
  assert.equal(answer('ba-Q2', '--differs').status, 0);
  assert.equal(answer('ba-Q3', '--red-line').status, 0);
  const log = readFileSync(join(w, 'summary', 'qa-log.md'), 'utf8');
  assert.match(log, /DIFFERS FROM THE PROPOSAL/);
  const at = (id) => log.indexOf(`câu ${id}`);
  assert.ok(at('ba-Q3') < at('ba-Q2') && at('ba-Q2') < at('ba-Q1'), log);
});

test('questions found by the closer looks reach the owner through proposal.md', () => {
  const w = ticket();
  put(join(w, 'proposal', 'architecture.md'), '## Questions\n- `Q1` · a?\n');
  const r = cli({}, 'ask', w, '--from', join(w, 'proposal', 'architecture.md'), '--q', 'Q1');
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /proposal\.md/);
  assert.equal(readLog(w).length, 0);
});

test('start shows the question, then the approved proposal', () => {
  const data = tmp(), w = join(data, 'work', 'sample', '1');
  put(join(w, 'ticket.md'), '# t');
  const start = (...a) => cli({ NQT_DATA_DIR: data, NQT_GRAPHIFY_CMD: `"${process.execPath}"` }, 'start', '--ticket', '1', '--project', 'sample', '--root', data, ...a).stdout;
  const s = start();
  if (/MISSING/.test(s)) return; // superpowers or git not on this machine
  assert.match(s, /^proposal: ask \(start-0\)/m);
  assert.doesNotMatch(start('--auto'), /start-0/);
  put(join(w, 'proposal.md'), proposal({ mockups: 'none' }));
  assert.match(start(), /^proposal: draft, not approved yet; 2 work items, 0 mockups/m);
});

// --- prompts ---
test('the agents that work after it know the approved proposal is the owner\'s decision', () => {
  for (const a of ['ba', 'code-tracer', 'screen-designer', 'architect', 'qa', 'spec-checker', 'product-owner', 'proposer', 'lead']) {
    const b = agentBrief(plugin, a);
    assert.match(b, /## Proposal/, a);
    if (a !== 'lead') assert.match(b, /`proposal(\.md|\/)/, a);
  }
  for (const a of ['architect', 'risk-analyst']) assert.match(read(`agents/${a}.md`), /STAGE=proposal/, a);
  assert.match(read('agents/product-owner.md'), /\[DIFFERS\]/);
  assert.match(read('agents/screen-designer.md'), /MODE=proposal/);
});

test('the step has its guide, and the skill asks for it at the start', () => {
  const w = tmp();
  writeState(w, newState('p', '1'));
  const g = cli({}, 'guide', '--step', 'proposal').stdout;
  for (const a of ['code-tracer', 'proposer', 'screen-designer', 'architect', 'risk-analyst', 'system-explainer']) assert.match(g, new RegExp(`nqt:${a}\\b`), a);
  assert.match(g, /superpowers:brainstorming/);
  assert.match(g, /--approve/);
  assert.match(cli({}, 'state', w, '--set', 'setup=done').stdout, /Is this what you want done/);
  assert.match(read('skills/task-assistant/SKILL.md'), /`proposal: ask \(start-0\)`/);
});

test('the separate clarify command is gone and nothing sends anyone to it', () => {
  assert.ok(!existsSync(join(plugin, 'skills', 'clarify-ticket')));
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  for (const f of walk(plugin).filter((x) => /\.(md|mjs|json)$/.test(x))) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /clarify-ticket|nqt:clarifier|Clarify guide|MODE=clarify|DEPTH=full/, f);
  }
});

test('with an approved proposal, the steps that repeat it are skipped without asking', () => {
  const g = (s) => cli({}, 'guide', '--step', s).stdout;
  assert.match(g('screens'), /Approved proposal[^\n]*screens=skipped/);
  assert.match(g('checklist'), /Approved proposal[^\n]*checklist=skipped/);
  assert.match(g('plan-check'), /approved proposal[^\n]*the script is the check/);
  assert.match(g('design'), /Approved proposal[^\n]*skip\*\* without asking/);
});

const PARTS = '## Parts\n- Part 1 · G1 — cách tính phí\n- Part 2 · G2 — cột số buổi được trừ\n\n## Not doing';
function partedTicket() {
  const w = ticket();
  put(join(w, 'proposal.md'), proposal().replace('## Not doing', PARTS));
  age(w);
  say(w, 'approval-1', 'Duyệt');
  approveProposal(w, 'approval-1', day);
  setStep(w, 'setup', 'done');
  setStep(w, 'proposal', 'done');
  return w;
}

test('a proposal in parts: the run works the current part only, and every item is in one part', () => {
  const w = partedTicket();
  const p = readProposal(w);
  assert.deepEqual(p.parts, [{ n: 1, items: ['G1'] }, { n: 2, items: ['G2'] }]);
  assert.equal(p.partNow, 1);
  assert.deepEqual(currentItems(p), ['G1']);
  assert.match(proposalLines(w, readState(w)).join('\n'), /part: 1 of 2 now \(G1\); later: part 2 \(G2\)/);
  assert.deepEqual(briefAgainstProposal(w, '## Requirements\n- R1 (G1)\n## Differences from the proposal\nnone\n').problems, []);
  const bad = ticket();
  put(join(bad, 'proposal.md'), proposal().replace('## Not doing', '## Parts\n- Part 1 · G1, G2\n- Part 2 · G2\n\n## Not doing'));
  assert.match(proposalProblems(bad).join(), /G2 is in 2 parts/);
});

test('the next part starts only after the report and final checks, on the owner\'s word, keeping the approval', () => {
  const w = partedTicket();
  put(join(w, 'ba.md'), '# BA part 1');
  put(join(w, 'test-scenarios.md'), '### TC1 (Checks: proposal-Q1)');
  put(join(w, 'final-report.md'), 'part 1 done');
  say(w, 'approval-2', 'Làm phần 2');
  assert.throws(() => nextPart(w, 'approval-2'), /not finished/);
  for (const s of ['analysis', 'brief', 'test-design', 'plan', 'implement', 'review', 'converge', 'report', 'final-checks']) setStep(w, s, 'done');
  assert.match(proposalLines(w, readState(w)).join('\n'), /next part: 2 \(G2\)/);
  say(w, 'approval-3', 'ok', 'product-owner');
  assert.throws(() => nextPart(w, 'approval-3'), /owner/);
  const r = nextPart(w, 'approval-2');
  assert.equal(r.part, 2);
  assert.ok(existsSync(join(w, 'history', 'part-1', 'ba.md')) && !existsSync(join(w, 'ba.md')));
  assert.ok(existsSync(join(w, 'history', 'part-1', 'final-report.md')));
  assert.equal(proposalStatus(w), 'approved', 'moving on is not a change of the approved text');
  assert.deepEqual(currentItems(readProposal(w)), ['G2']);
  const s = readState(w);
  assert.equal(s.current, 'analysis');
  assert.equal(s.steps.proposal, 'done');
  assert.throws(() => nextPart(w, 'approval-2'), /last part/);
});

test('the seen-nearby items of a proposal are not work items, and the open ones must reach the final report', () => {
  const w = ticket();
  const text = proposal().replace('## Not doing', '## Seen nearby\n- S1 · The same fee rule in the export ([export.ts:9](api/export.ts#L9))\n- S2 · The class list shows deleted students → G3\n\n## Not doing');
  put(join(w, 'proposal.md'), text);
  age(w);
  const p = readProposal(w);
  assert.deepEqual(p.items, ['G1', 'G2'], 'S lines are not work items');
  assert.deepEqual(p.seen, [{ id: 'S1', moved: false }, { id: 'S2', moved: true }]);
  say(w, 'approval-1', 'Duyệt');
  approveProposal(w, 'approval-1', day);
  setStep(w, 'proposal', 'done');
  assert.deepEqual(unreportedSeen(w, 'Already in the system: nothing'), ['S1']);
  assert.deepEqual(unreportedSeen(w, '[same need] S1: the export'), []);
  assert.deepEqual(unreportedSeen(ticket(), ''), [], 'a draft binds nobody');
});

test('every item found beyond the list has an id and must be named in the final report', () => {
  const ba = '## Found beyond the list\n- B1 · a deleted student is still listed ([x.ts:1](x.ts#L1)); same need\n- an unnumbered line\n- B2 · odd status values\n## Next\n';
  assert.deepEqual(foundBeyondItems(ba), { ids: ['B1', 'B2'], noId: ['- an unnumbered line'] });
  assert.deepEqual(foundBeyondItems('## Found beyond the list\nnone\n'), { ids: [], noId: [] });
  const w = approvedTicket();
  put(join(w, 'ba.md'), ba);
  put(join(w, 'final-report.md'), '# R\n[same need] B1: deleted student\n## Technical notes\n<!-- nqt:appendix:start -->\n');
  const r = checkWork(w, 'report').problems.join('\n');
  assert.match(r, /B2 of ba\.md/);
  assert.doesNotMatch(r, /B1 of ba\.md/);
});
