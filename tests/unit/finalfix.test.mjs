// Regression tests for the final branch review: each one failed before its fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { STEPS, newState, readState, writeState, setStep, migrateState } from '../../plugin/scripts/lib/state.mjs';
import { logQuestion, logAnswer, readLog } from '../../plugin/scripts/lib/qalog.mjs';
import { parseAnswers, addOwnerAnswers, briefSkeleton, PO_TAG } from '../../plugin/scripts/lib/brief.mjs';
import { planCheck } from '../../plugin/scripts/lib/plancheck.mjs';
import { pastDecisions } from '../../plugin/scripts/lib/decisions.mjs';
import { buildSummary } from '../../plugin/scripts/lib/summary.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';
import { lockTests } from '../../plugin/scripts/lib/testlock.mjs';
import { agentBrief } from '../../plugin/scripts/lib/docs.mjs';
import { claudeCommand, runAutopilot } from '../../plugin/scripts/lib/autopilot.mjs';

const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
const plugin = fileURLToPath(new URL('../../plugin/', import.meta.url));
const nqt = (...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8' });
const put = (p, t) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); };
const text = (...p) => readFileSync(join(...p), 'utf8');
const answerOf = (w, id) => readLog(w).find((e) => e.id === id)?.answer;
const asked = (...ids) => { const w = tmp(); for (const id of ids) logQuestion(w, { id, text: `câu hỏi ${id}?` }); return w; };

const LONG = 'Ẩn hẳn,\nnhưng báo cáo năm thì vẫn phải đếm.\n\nCảm ơn';

test('finding 1: answer --file keeps every line of an answer, in the log and in the brief', () => {
  const w = asked('ba-Q1', 'ba-Q2');
  writeFileSync(join(w, 'a.txt'), `\uFEFFba-Q1: ${LONG}\nba-Q2:\nGiữ nguyên\n`.replaceAll('\n', '\r\n'));
  const r = nqt('answer', w, '--file', join(w, 'a.txt'), '--by', 'owner');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(answerOf(w, 'ba-Q1'), LONG);
  assert.equal(answerOf(w, 'ba-Q2'), 'Giữ nguyên');
  assert.match(text(w, 'ticket-brief.md'), /- ba-Q1 → Ẩn hẳn,\n  nhưng báo cáo năm thì vẫn phải đếm\.\n\n  Cảm ơn \(\d{4}-\d\d-\d\d\)\n- ba-Q2 → Giữ nguyên \(/);
  assert.match(text(w, 'summary', 'qa-log.md'), /- Answer: Ẩn hẳn,\n  nhưng báo cáo năm thì vẫn phải đếm\.\n\n  Cảm ơn\n- Answered by: owner/);
});

test('finding 1: only ids of this ticket\'s log start a new answer', () => {
  const body = 'Theo tôi:\nF1: giữ như cũ\nsee Q2: không đổi\nLưu ý: xong';
  assert.deepEqual(parseAnswers(`ba-Q1: ${body}\nba-Q2 → no\n`, ['ba-Q1', 'ba-Q2']), [{ q: 'ba-Q1', a: body }, { q: 'ba-Q2', a: 'no' }]);
  const w = asked('ba-Q1');
  writeFileSync(join(w, 'a.txt'), `ba-Q1: ${body}\nba-Q9: lạc\n`);
  const r = nqt('answer', w, '--file', join(w, 'a.txt'));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(answerOf(w, 'ba-Q1'), `${body}\nba-Q9: lạc`);
  assert.match(r.stdout, /note: .*ba-Q9.*not in the log.*ba-Q1/);
});

test('finding 1: nothing in an answer file is dropped or overwritten silently', () => {
  const w = asked('start-1', 'ba-Q1');
  logAnswer(w, { id: 'start-1', answer: 'GitLab', by: 'owner' });
  writeFileSync(join(w, 'a.txt'), 'ba-Q1: như\nstart-1: đã nói\n');
  const r = nqt('answer', w, '--file', join(w, 'a.txt'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /start-1 already has an answer/);
  assert.deepEqual([answerOf(w, 'start-1'), answerOf(w, 'ba-Q1')], ['GitLab', null]);
  writeFileSync(join(w, 'b.txt'), 'Chào bạn\nba-Q1: có\n');
  const b = nqt('answer', w, '--file', join(w, 'b.txt'));
  assert.equal(b.status, 1);
  assert.match(b.stderr, /text before the first/);
});

test('finding 1: readers of Owner answers keep a multi-line answer whole', () => {
  const tricky = 'Có\n- ý một\n## Open questions\n| must patch | src/x.js |\nhết';
  let brief = addOwnerAnswers(briefSkeleton(), [{ q: 'ba-Q1', a: tricky }], '2026-01-01');
  brief = addOwnerAnswers(brief, [{ q: 'ba-Q2', a: 'a\n- b' }], '2026-01-01', { byPo: true });
  assert.ok(brief.includes(PO_TAG));
  const dataDir = tmp();
  put(join(dataDir, 'work', 'p', '7', 'ticket-brief.md'), brief);
  assert.deepEqual(pastDecisions({ dataDir, project: 'p' }).answers.map((a) => a.answer), [
    'ba-Q1 → Có\n  - ý một\n  ## Open questions\n  | must patch | src/x.js |\n  hết (2026-01-01)']);
  assert.equal(planCheck({ brief, plan: '' }).verdict, 'pass');
  const w = tmp();
  put(join(w, 'ticket-brief.md'), brief.replace('## 3. Acceptance criteria\n', '## 3. Acceptance criteria\n- TC1\n'));
  assert.deepEqual(checkWork(w, 'brief').problems, []);
});

test('finding 2: answer --q F1 --file: the whole file is the answer, verbatim', () => {
  const w = asked('F1', 'ba-Q1');
  const body = 'Danh sách vẫn sai.\n\nF1: thiếu dòng cuối\nba-Q1: xem lại';
  writeFileSync(join(w, 'fb.txt'), `${body}\n`);
  const r = nqt('answer', w, '--q', 'F1', '--file', join(w, 'fb.txt'), '--by', 'owner');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(answerOf(w, 'F1'), body);
  assert.equal(answerOf(w, 'ba-Q1'), null);
  assert.equal(nqt('answer', w, '--q', 'F1', '--q', 'ba-Q1', '--file', join(w, 'fb.txt')).status, 1);
});

test('finding 3: an approval answer goes only to the ids before the first colon', () => {
  const w = asked('ba-Q1', 'spec-check-Q1', 'approval-3');
  writeState(w, newState('p', '1'));
  logAnswer(w, { id: 'ba-Q1', answer: 'Ẩn', by: 'owner' });
  nqt('state', w, '--wait', 'approval', 'approval-3: spec ready, given ba-Q1 and spec-check-Q1');
  assert.equal(nqt('state', w, '--clear-wait', '--answer', 'Duyệt').status, 0);
  assert.deepEqual(['ba-Q1', 'spec-check-Q1', 'approval-3'].map((i) => answerOf(w, i)), ['Ẩn', null, 'Duyệt']);
  assert.equal(existsSync(join(w, 'ticket-brief.md')), false);
});

test('finding 4: summary reads the merged UI report, a bare array and a single screen', () => {
  const screen = (n) => ({ url: `http://localhost/${n}`, issues: [{ viewport: 'mobile', type: 'text-clipped', selector: '.t', detail: `cut ${n}` }], screenshots: [] });
  for (const rep of [{ screens: [screen('a'), screen('b')] }, [screen('a'), screen('b')]]) {
    const w = tmp();
    put(join(w, 'summary/test-results.md'), '# R\n');
    put(join(w, 'ui/report.json'), JSON.stringify(rep));
    buildSummary(w);
    const t = text(w, 'summary/test-results.md');
    assert.match(t, /localhost\/a: 1 issue\(s\)/);
    assert.match(t, /localhost\/b: 1 issue\(s\)/);
    assert.match(t, /cut a[\s\S]*cut b/);
  }
});

test('finding 4: an unreadable or unknown UI report says so, never "0 issue(s)"', () => {
  for (const raw of ['{broken', '', '{"pages":[]}', '[]', '{"screens":[]}', '{"screens":[{"url":"x"}]}', 'null', '3']) {
    const w = tmp();
    put(join(w, 'summary/test-results.md'), '# R\n');
    put(join(w, 'ui/report.json'), raw);
    buildSummary(w);
    const t = text(w, 'summary/test-results.md');
    assert.doesNotMatch(t, /0 issue/, raw);
    assert.match(t, /ui\/report\.json.*(could not be read|not checked)/, raw);
  }
});

const BRIEF = '# B\n## Acceptance criteria\n- TC1: a\n- TC2: b\n';
const SCEN = '### P1 — lỗi ở phòng P205\n### TC1\n- **TC2** rồi X7\n| X1 | màn hình khác |\n| 1 | R1 | giữ |\n';
const REPORT = (rows, code = '| TC1 | a.js:1 |\n| TC2 | a.js:2 |', verdict = 'READY') => `Verdict: ${verdict}\n## Results\n${rows}\n## Spec to code\n${code}\n## Test data\nnone\n`;
function converge(report) {
  const w = tmp();
  writeState(w, newState('p', '1'));
  put(join(w, 'ticket-brief.md'), BRIEF);
  put(join(w, 'test-scenarios.md'), SCEN);
  put(join(w, 'qa-report.md'), report);
  lockTests(w);
  return w;
}

test('finding 5: converge: every locked scenario needs a result', () => {
  const all = '| P1 | pass |\n| TC1 | pass |\n| TC2 | đạt |\n| X1 | pass |\n| R1 | not tested |';
  assert.deepEqual(checkWork(converge(REPORT(all)), 'converge').problems, []);
  const p = checkWork(converge(REPORT('| TC1 | pass |\n| TC2 | pass |\n| R1 | later |', '| TC1 | a.js:1 | P1 pass, X1 pass |\n| TC2 | a.js:2 |')), 'converge').problems;
  assert.deepEqual(p.map((x) => x.split(' ').slice(0, 3).join(' ')), ['P1 is not', 'X1 is not', 'R1 has no']);
});

test('finding 9: converge prints failing and not-found TCs as a warning and still passes', () => {
  const w = converge(REPORT('| P1 | pass |\n| TC1 | shows "failed" to the user | pass |\n| TC2 | không đạt |\n| X1 | fail |\n| R1 | pass |\n- B1 · TC2 · step 1 · Medium · Suspected: system · a\n- B2 · X1 · step 1 · Low · Suspected: test · b', '| TC1 | not found |\n| TC2 | a.js:2 |', 'NOT ENOUGH CONFIDENCE'));
  const r = nqt('check-work', w, '--step', 'converge');
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /check-work converge: complete/);
  const line = r.stdout.split('\n').find((l) => l.startsWith('warning:'));
  assert.match(line, /failing: TC2, X1;.*not found in the code: TC1/);
});

// A stand-in for claude that records overlap and finishes the ticket.
const SLOW = `
const fs = require('node:fs'); const { join } = require('node:path');
const w = process.env.FAKE_WORK; const f = join(w, 'state.json');
fs.appendFileSync(join(w, 'sessions.txt'), 'start ' + fs.existsSync(join(w, 'autopilot.lock')) + '\\n');
const until = Date.now() + 1500; while (Date.now() < until);
const s = JSON.parse(fs.readFileSync(f, 'utf8'));
for (const k of Object.keys(s.steps)) s.steps[k] = 'done'; s.current = 'done';
fs.writeFileSync(f, JSON.stringify(s));
console.log(JSON.stringify({ is_error: false, result: 'ok', total_cost_usd: 0.5 }));
`;
function runnerSetup() {
  const dataDir = tmp();
  const root = tmp();
  const work = join(dataDir, 'work', 'alpha', '7');
  writeState(work, newState('alpha', '7'));
  writeFileSync(join(root, 'fake.cjs'), SLOW);
  const env = { ...process.env, NQT_DATA_DIR: dataDir, NQT_CLAUDE_CMD: `node "${join(root, 'fake.cjs')}"`, FAKE_WORK: work };
  assert.equal(spawnSync(process.execPath, [script, 'init'], { env }).status, 0);
  const start = () => new Promise((ok) => {
    const c = spawn(process.execPath, [script, 'autopilot', '--ticket', '7', '--project', 'alpha', '--root', root, '--skip-proposal'], { env });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => ok({ code, out }));
  });
  return { work, root, env, start };
}

test('finding 6: two autopilot starts at once: one works, the other refuses; the lock goes away', async () => {
  const { work, start } = runnerSetup();
  const rs = await Promise.all([start(), start()]);
  assert.deepEqual(rs.map((r) => r.code).sort(), [0, 1], rs.map((r) => r.out).join('---'));
  assert.match(rs.find((r) => r.code === 1).out, /already running on this ticket \(pid \d+, since .+\)/);
  assert.equal(text(work, 'sessions.txt'), 'start true\n');
  assert.equal(existsSync(join(work, 'autopilot.lock')), false);
});

test('finding 6: two starts over a dead lock: still only one runs', async () => {
  const { work, start } = runnerSetup();
  const dead = spawnSync(process.execPath, ['-e', '0']).pid;
  writeFileSync(join(work, 'autopilot.lock'), JSON.stringify({ pid: dead, startedAt: new Date().toISOString() }));
  const rs = await Promise.all([start(), start(), start()]);
  assert.deepEqual(rs.map((r) => r.code).sort(), [0, 1, 1], rs.map((r) => r.out).join('---'));
  assert.equal(text(work, 'sessions.txt'), 'start true\n');
});

test('finding 6: the lock is removed when a session fails, and a live one is respected', async () => {
  const w = tmp();
  writeState(w, newState('p', '7'));
  const lock = join(w, 'autopilot.lock');
  assert.equal((await runAutopilot({ root: w, work: w, ticket: '7', claude: 'node -e "process.exit(1)"' })).reason, 'error');
  assert.equal(existsSync(lock), false);
  const live = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() });
  writeFileSync(lock, live);
  assert.equal((await runAutopilot({ root: w, work: w, ticket: '7', claude: 'node -e "process.exit(1)"' })).reason, 'already-running');
  assert.equal(readFileSync(lock, 'utf8'), live);
});

test('finding 7: a 0.16 ticket with tests designed skips the checklist; a finished one stays done', () => {
  const steps = Object.fromEntries(STEPS.filter((s) => !['checklist', 'converge', 'done'].includes(s)).map((s) => [s, 'done']));
  const finished = migrateState({ project: 'p', ticket: '1', current: 'done', steps: { ...steps, qa: 'done', done: 'pending' } });
  assert.deepEqual([finished.steps.checklist, finished.steps.converge, finished.current], ['skipped', 'skipped', 'done']);
  const mid = migrateState({ project: 'p', ticket: '1', steps: { ...steps, implement: 'running', review: 'pending', report: 'pending', qa: 'pending' } });
  assert.deepEqual([mid.steps.checklist, mid.steps.converge, mid.current], ['skipped', 'pending', 'implement']);
  const early = migrateState({ project: 'p', ticket: '1', steps: { setup: 'done', 'test-design': 'pending' } });
  assert.equal(early.steps.checklist, 'pending');
});

test('finding 7: clear-wait --answer refuses and keeps the wait when no id matches the log', () => {
  const w = asked('ba-Q1');
  writeState(w, newState('p', '1'));
  for (const wait of ['Q1, Q2', 'ba-Q1, ba-Q7: hai câu']) {
    nqt('state', w, '--wait', 'question', wait);
    const r = nqt('state', w, '--clear-wait', '--answer', 'Ẩn hẳn');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /not in the log.*ask/);
    assert.equal(readState(w).waitingFor.text, wait);
    assert.equal(answerOf(w, 'ba-Q1'), null);
  }
  assert.equal(nqt('state', w, '--clear-wait').status, 0);
  const none = nqt('state', w, '--clear-wait', '--answer', 'x');
  assert.equal(none.status, 1);
  assert.match(none.stderr, /nothing is waiting/);
});

test('finding 8: product-owner has a rule and the files for every approval', () => {
  const po = text(plugin, 'agents/product-owner.md');
  for (const a of ['approve brief', 'approve screens', 'approve spec-check', 'approve test scenarios', 'approve plan']) assert.match(po, new RegExp(`^- \`${a}\``, 'm'), a);
  assert.match(po, /weaker than its TC/);
  assert.match(po, /<file-stem>-Q<n>/);
  const brief = agentBrief(plugin, 'product-owner');
  for (const f of ['test-scenarios.md', 'spec-check.md', 'plan.md', 'plan-check.md', 'qa-report.md']) assert.ok(brief.includes(`| \`${f}\``), f);
});

test('finding 8: each lock keeps a copy, so a re-approval can be compared with it', () => {
  const w = tmp();
  writeState(w, newState('p', '1'));
  put(join(w, 'test-scenarios.md'), 'TC1 một\n');
  lockTests(w);
  put(join(w, 'test-scenarios.md'), 'TC1 hai\n');
  lockTests(w);
  assert.equal(text(w, 'history/test-scenarios.lock-1.md'), 'TC1 một\n');
  assert.equal(text(w, 'history/test-scenarios.lock-2.md'), 'TC1 hai\n');
});

test('finding 11: reopen moves the old results away, so no gate passes on them', () => {
  const w = converge(REPORT('| P1 | pass |\n| TC1 | pass |\n| TC2 | pass |\n| X1 | pass |\n| R1 | pass |'));
  for (const s of STEPS) setStep(w, s, 'done');
  for (const f of ['review.md', 'superpowers-review.md', 'final-report.md', 'summary/test-results.md', 'summary/img/a.png', 'ui/report.json']) put(join(w, f), 'minor TC1 TC2\n## Technical notes\nnone\n<!-- nqt:appendix:start -->');
  assert.deepEqual(checkWork(w, 'report').problems, []);
  const r = nqt('state', w, '--reopen', 'converge');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /old results moved to .*\/history\/1\/: qa-report\.md, summary\/test-results\.md, summary\/img, ui, final-report\.md/);
  assert.deepEqual(['review.md', 'superpowers-review.md'].map((f) => existsSync(join(w, f))), [true, true]);
  assert.equal(existsSync(join(w, 'history/1/summary/test-results.md')), true);
  assert.ok(existsSync(join(w, 'summary/qa-log.json')));
  assert.ok(checkWork(w, 'converge').problems.includes('qa-report.md is missing'));
  assert.ok(checkWork(w, 'report').problems.length > 0);
  put(join(w, 'qa-report.md'), 'again');
  assert.match(nqt('state', w, '--reopen', 'review').stdout, /history\/2\/: review\.md, superpowers-review\.md, qa-report\.md/);
  assert.equal(readState(w).current, 'review');
  assert.deepEqual(readdirSync(join(w, 'history')).filter((x) => /^\d+$/.test(x)), ['1', '2']);
  assert.equal(nqt('state', w, '--reopen', 'nope').status, 1);
});

test('finding 14: sessions cannot merge, or push through git -C', () => {
  const cmd = claudeCommand();
  for (const tool of ['Bash', 'PowerShell']) {
    for (const d of ['git push:*', 'git -C * push*', 'gh pr create:*', 'gh pr merge:*', 'glab mr create:*', 'glab mr merge:*']) assert.ok(cmd.includes(`"${tool}(${d})"`), `${tool}(${d})`);
  }
});

test('finding 16: README names every starter pack', () => {
  const readme = text(plugin, '..', 'README.md');
  const packs = readdirSync(join(plugin, 'starter-patterns'));
  assert.equal(packs.length, 8);
  assert.doesNotMatch(readme, /two starter packs/i);
  assert.match(readme, /eight starter packs/i);
  for (const p of packs) assert.ok(readme.includes(`\`${p}\``), p);
});

test('start prints whether a runner works on the ticket', () => {
  const { env, root, work } = runnerSetup();
  put(join(work, 'ticket.md'), '# T\n');
  const run = () => spawnSync(process.execPath, [script, 'start', '--ticket', '7', '--project', 'alpha', '--root', root], { env, encoding: 'utf8' }).stdout;
  const first = run();
  if (/MISSING/.test(first)) return; // superpowers or Graphify not installed on this machine
  assert.match(first, /^runner: not running$/m);
  writeFileSync(join(work, 'autopilot.lock'), JSON.stringify({ pid: process.pid, startedAt: '2099-01-01T00:00:00.000Z' }));
  assert.match(run(), new RegExp(`^runner: running \\(pid ${process.pid}, since 2099-01-01T00:00:00\\.000Z\\)$`, 'm'));
});
