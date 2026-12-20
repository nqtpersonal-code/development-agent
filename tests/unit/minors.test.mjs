// Small defects collected during the 0.17-0.19 reviews; each test failed before its fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { logQuestion, missingAnswers, questionText, readLog } from '../../plugin/scripts/lib/qalog.mjs';
import { newState, readState, reopenFrom, setWaiting, writeState } from '../../plugin/scripts/lib/state.mjs';
import { ticketAuth } from '../../plugin/scripts/lib/ticketauth.mjs';
import { lockTests } from '../../plugin/scripts/lib/testlock.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';
import { buildSummary } from '../../plugin/scripts/lib/summary.mjs';
import { codeStamp, ensureGraph } from '../../plugin/scripts/lib/graphify.mjs';
import { agentBrief } from '../../plugin/scripts/lib/docs.mjs';

const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
const plugin = fileURLToPath(new URL('../../plugin/', import.meta.url));
const put = (p, t) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); };
const nqt = (...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8' });
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd, encoding: 'utf8' });
const ticket = () => { const w = tmp(); writeState(w, newState('p', '1')); return w; };

// --- questions and answers ---
test('questionText reads every usual way to write a question, and stops where it ends', () => {
  const f = join(tmp(), 'q.md');
  const ask = (text, q = 'Q1') => { writeFileSync(f, text); return questionText(f, q); };
  assert.equal(ask('- `Q1` · Một?\n  - A\n  - B\n\nGhi chú cuối file.\n'), 'Một?\n  - A\n  - B');
  assert.equal(ask('- **Q1** · Một?\n- **Q2** · Hai?\n'), 'Một?');
  assert.equal(ask('- **`Q1`** Một?\n'), 'Một?');
  assert.equal(ask('1. Q1: Một?\n2. Q2: Hai?\n'), 'Một?');
  assert.equal(ask('### Q1 · Một?\nchi tiết\n\nđoạn hai\n### Q2 · Hai?\n'), 'Một?\nchi tiết\n\nđoạn hai');
  assert.equal(ask('- Q1 · Một?\n\n  dòng thụt vào vẫn thuộc câu hỏi\n- Q10 · Mười?\n'), 'Một?\n\n  dòng thụt vào vẫn thuộc câu hỏi');
  assert.equal(ask('- Q10 · Mười?\n- Q1 · Một?\n'), 'Một?');
  assert.throws(() => ask('- Q10 · Mười?\n'), /no Q1/);
  assert.throws(() => ask('- Q1 · a\n', 'Q.'), /Q<n>/);
});

test('ask refuses --from together with --id or --text', () => {
  const w = ticket(); put(join(w, 'ba.md'), '- Q1 · a?\n');
  const r = nqt('ask', w, '--from', join(w, 'ba.md'), '--q', 'Q1', '--id', 'x-1');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /either/);
  assert.equal(readLog(w).length, 0);
});

test('clear-wait --answer keeps the reason and the red-line mark; --by is always checked', () => {
  const w = ticket(); logQuestion(w, { id: 'ba-Q1', text: '?' });
  setWaiting(w, { kind: 'question', text: 'ba-Q1: x' });
  assert.match(nqt('state', w, '--clear-wait', '--by', 'ai').stderr, /bad value for --by: ai/);
  assert.match(nqt('state', w, '--clear-wait', '--answer', 'a', '--by').stderr, /--by needs/);
  assert.ok(readState(w).waitingFor);
  assert.equal(nqt('state', w, '--clear-wait', '--answer', 'a', '--by', 'lead', '--reason', 'vì', '--red-line').status, 0);
  const [e] = readLog(w);
  assert.deepEqual([e.answer, e.by, e.reason, e.redLine], ['a', 'lead', 'vì', true]);
});

test('a broken qa-log.json stops with its path instead of being overwritten', () => {
  for (const bad of ['{"a":1}', '[{']) {
    const w = ticket(); put(join(w, 'summary', 'qa-log.json'), bad);
    assert.throws(() => logQuestion(w, { id: 'ba-Q1', text: '?' }), /qa-log\.json/);
    assert.equal(readFileSync(join(w, 'summary', 'qa-log.json'), 'utf8'), bad);
  }
});

// --- state and gates ---
test('rounds are counted in the state, so a new session goes on from the last one; a reopen starts again', () => {
  const w = ticket();
  assert.match(nqt('state', w, '--next-round', 'converge').stdout, /converge round: 1\b/);
  assert.match(nqt('state', w, '--next-round', 'converge').stdout, /converge round: 2\b/);
  assert.match(nqt('state', w, '--next-round', 'x').stderr, /checklist|converge/);
  assert.equal(readState(w).rounds.converge, 2);
  reopenFrom(w, 'review');
  assert.equal(readState(w).rounds.converge, 0);
});

test('the step count leaves out "done", which is not a step', () => {
  assert.match(nqt('state', ticket(), '--set', 'setup=done').stdout, /\(1\/18 done\)/);
});

test('start prints a whole number of converge rounds whatever project.md says', () => {
  const data = tmp();
  const env = { ...process.env, NQT_DATA_DIR: data, NQT_GRAPHIFY_CMD: `"${process.execPath}"` };
  for (const [value, want] of [['2', 2], ['0', 3], ['many', 3], ['2.7', 2]]) {
    put(join(data, 'projects', 'sample', 'project.md'), `---\nname: sample\nconverge:\n  maxRounds: ${value}\n---\n`);
    put(join(data, 'work', 'sample', '1', 'ticket.md'), '# t');
    const s = spawnSync(process.execPath, [script, 'start', '--ticket', '1', '--project', 'sample', '--root', data], { env, encoding: 'utf8' }).stdout;
    if (/MISSING/.test(s)) return;
    assert.match(s, new RegExp(`^converge rounds: ${want}( |$)`, 'm'), value);
  }
});

test('checklist gate: an empty verdict, or questions announced but not written, do not pass', () => {
  const gate = (t) => { const w = tmp(); put(join(w, 'spec-check.md'), t); return checkWork(w, 'checklist').problems.length; };
  assert.equal(gate('Verdict: complete\n'), 0);
  assert.equal(gate('Verdict: questions (1)\n- Q1 · a?\n'), 0);
  assert.equal(gate('- Q1 · a?\n'), 0);
  assert.equal(gate('Verdict:\n'), 1);
  assert.equal(gate('Verdict: questions (2)\n- Q1 · a?\n'), 1);
  assert.equal(gate('Verdict: questions (1)\n'), 1);
});

test('a lock whose log entry cannot be written is not saved', () => {
  const w = ticket(); put(join(w, 'test-scenarios.md'), 'TC1\n'); put(join(w, 'summary', 'qa-log.json'), 'broken');
  assert.throws(() => lockTests(w));
  assert.equal(readState(w).testsLock, null);
});

test('the report gate passes a complete ticket and sees scenarios edited after the lock', () => {
  const w = ticket();
  put(join(w, 'ticket-brief.md'), '## Acceptance criteria\n- TC1: x\n'); put(join(w, 'test-scenarios.md'), 'TC1\n');
  put(join(w, 'summary', 'test-results.md'), 'TC1 pass\n');
  assert.match(nqt('lock-tests', w).stdout, /tests locked \(round 1\): [0-9a-f]{12}/);
  assert.deepEqual(missingAnswers(w), []);
  assert.deepEqual(checkWork(w, 'report').problems, []);
  put(join(w, 'test-scenarios.md'), 'TC1 nới lỏng\n');
  assert.match(checkWork(w, 'report').problems.join(), /changed after it was locked/);
});

// --- tools ---
test('ticket-auth: a check that hangs or is cut off is not "not logged in"', () => {
  let opts;
  const r = ticketAuth('github', { run: (cmd, o) => { opts = o; assert.deepEqual(cmd, ['gh', 'auth', 'status']); return { status: null, signal: 'SIGTERM', error: { code: 'ETIMEDOUT', message: 'timeout' } }; } });
  assert.equal(r.status, 'no-answer');
  assert.ok(opts.timeout > 0);
});

test('summary: image links with spaces, broken escapes, name clashes and a lost copy', () => {
  const w = ticket();
  for (const p of ['ui/a-b/c.png', 'ui/a/b-c.png', 'qa/có dấu.png']) put(join(w, p), p);
  const f = join(w, 'summary', 'test-results.md');
  put(f, '![1](../ui/a-b/c.png) ![2](../ui/a/b-c.png)\n![3](<../qa/có dấu.png>)\n![4](../qa/có%20dấu.png)\n![5](../qa/bad%zz.png)\n');
  const r = buildSummary(w);
  const links = [...readFileSync(f, 'utf8').matchAll(/!\[(\d)\]\(([^)]+)\)/g)].map((m) => m[2]);
  assert.equal(new Set(links.slice(0, 2)).size, 2);
  assert.equal(readFileSync(join(w, 'summary', links[0]), 'utf8'), 'ui/a-b/c.png');
  assert.equal(readFileSync(join(w, 'summary', links[1]), 'utf8'), 'ui/a/b-c.png');
  assert.equal(links[2], links[3]);
  assert.ok(existsSync(join(w, 'summary', decodeURI(links[2]))));
  assert.deepEqual(r.missing, ['../qa/bad%zz.png']);
  const before = readFileSync(f, 'utf8');
  buildSummary(w);
  assert.equal(readFileSync(f, 'utf8'), before);
  writeFileSync(f, `${before}![6](img/gone.png)\n`);
  assert.deepEqual(buildSummary(w).missing.sort(), ['../qa/bad%zz.png', 'img/gone.png']);
});

test('code stamp: a renamed file that is edited again changes the stamp', () => {
  const root = tmp();
  put(join(root, 'old name.js'), 'a\n'); git(root, 'init', '-q'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'i');
  git(root, 'mv', 'old name.js', 'new name.js');
  const a = codeStamp(root);
  put(join(root, 'new name.js'), 'b\n'); git(root, 'add', '-A');
  const b = codeStamp(root);
  put(join(root, 'new name.js'), 'c\n'); git(root, 'add', '-A');
  assert.equal(new Set([a, b, codeStamp(root)]).size, 3);
});

test('ensureGraph only ever clears a folder named _graph', () => {
  const root = tmp(); put(join(root, 'keep.txt'), 'x');
  assert.throws(() => ensureGraph(root, root, { build: () => ({ ok: true }) }), /_graph/);
  assert.ok(existsSync(join(root, 'keep.txt')));
});

test('several first runs at once all work', async () => {
  const data = join(tmp(), 'new');
  const run = () => new Promise((ok) => { const c = spawn(process.execPath, [script, 'init'], { env: { ...process.env, NQT_DATA_DIR: data } }); let e = ''; c.stderr.on('data', (d) => { e += d; }); c.on('close', (code) => ok([code, e])); });
  assert.deepEqual(await Promise.all([run(), run(), run(), run()]), Array(4).fill([0, '']));
  assert.ok(existsSync(join(data, 'patterns', 'clean-code', 'index.md')));
});

// --- prompts ---
test('prompt details: the product-owner finds a moved report, qa has a default mode, qc reads no question format', () => {
  const text = (p) => readFileSync(join(plugin, p), 'utf8');
  assert.match(text('agents/product-owner.md'), /history\/<n>\/qa-report\.md/);
  assert.match(text('agents/qa.md'), /no `TEST_MODE`/i);
  assert.match(text('agents/qc.md'), /passed .* failed .* not tested/i);
  assert.doesNotMatch(agentBrief(plugin, 'qc'), /^## Owner questions/m);
  assert.match(text('skills/task-assistant/SKILL.md'), /--stop/);
  assert.match(text('skills/task-assistant/references/flow.md'), /--next-round converge/);
});
