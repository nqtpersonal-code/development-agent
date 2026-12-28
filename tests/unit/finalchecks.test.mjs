// Model tiers per agent, and the checks (unit tests, lint, type check) that run only
// after the owner says the result is good enough.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { STEPS, migrateState, newState, reopenFrom, setStep, writeState } from '../../plugin/scripts/lib/state.mjs';
import { runFinalChecks, acceptFailure } from '../../plugin/scripts/lib/finalchecks.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';
import { agentModelTiers } from '../../plugin/scripts/lib/docs.mjs';
import { loadConfig } from '../../plugin/scripts/lib/config.mjs';
import { setupDetect } from '../../plugin/scripts/lib/setup.mjs';

const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
const plugin = fileURLToPath(new URL('../../plugin/', import.meta.url));
const read = (p) => readFileSync(join(plugin, p), 'utf8');
const put = (p, t) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); };
const node = (code) => `"${process.execPath}" -e "${code}"`;
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd, encoding: 'utf8' });
function project() {
  const root = tmp();
  put(join(root, 'a.js'), 'let a = 1;\n');
  git(root, 'init', '-q'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'init');
  return root;
}

// --- model tiers ---
test('every agent has a tier: haiku for easy work, opus for the technical design, sonnet for the rest', () => {
  const t = agentModelTiers(plugin);
  assert.deepEqual(t.haiku, ['setup', 'ui-checker']);
  assert.deepEqual(t.opus, ['architect']);
  assert.deepEqual(t.sonnet, ['ba', 'code-tracer', 'dev', 'feedback-sorter', 'plan-checker', 'product-owner', 'proposer', 'qa', 'qc', 'reviewer', 'risk-analyst', 'screen-designer', 'spec-checker', 'system-explainer']);
});

test('the automatic run uses sonnet for its lead unless config.md names another model', () => {
  const d = tmp();
  assert.equal(loadConfig(d).autopilot.model, 'sonnet');
  put(join(d, 'config.md'), '---\nautopilot:\n  model: opus\n---\n');
  assert.equal(loadConfig(d).autopilot.model, 'opus');
  put(join(d, 'config.md'), '---\nautopilot:\n  model: gpt\n---\n');
  assert.equal(loadConfig(d).autopilot.model, 'sonnet');
});

// --- the step ---
test('final-checks comes after report; a ticket finished before it existed stays finished', () => {
  assert.deepEqual(STEPS.slice(-3), ['report', 'final-checks', 'done']);
  const s = newState('p', '1');
  for (const x of STEPS) s.steps[x] = 'done';
  delete s.steps['final-checks'];
  assert.equal(migrateState(structuredClone(s)).steps['final-checks'], 'skipped');
  assert.equal(migrateState(structuredClone(s)).current, 'done');
  s.steps.report = 'pending'; s.steps.done = 'pending';
  assert.equal(migrateState(s).steps['final-checks'], 'pending');
});

test('reopening a step drops the old final checks', () => {
  const w = tmp(); writeState(w, newState('p', '1'));
  for (const s of STEPS.slice(0, -1)) setStep(w, s, 'done');
  put(join(w, 'final-checks.json'), '{}'); put(join(w, 'checks', 'unit-tests.log'), 'x');
  const s = reopenFrom(w, 'review');
  assert.equal(s.steps['final-checks'], 'pending');
  assert.ok(!existsSync(join(w, 'final-checks.json')));
  assert.ok(existsSync(join(s.archived.dir, 'final-checks.json')));
});

// --- running them ---
test('runs both commands even when the first fails, keeps full logs, and the gate names the failure', async () => {
  const w = tmp(), root = project();
  const r = await runFinalChecks({ work: w, root, runTests: node('console.log(`test-out`);process.exit(3)'), runChecks: node('console.log(`lint-out`)') });
  assert.deepEqual(r.checks.map((c) => [c.name, c.status]), [['unit-tests', 'fail'], ['lint-types', 'pass']]);
  assert.match(readFileSync(join(w, 'checks', 'unit-tests.log'), 'utf8'), /test-out/);
  assert.match(readFileSync(join(w, 'checks', 'lint-types.log'), 'utf8'), /lint-out/);
  assert.match(checkWork(w, 'final-checks', { root }).problems.join('\n'), /unit-tests failed/);
});

test('the gate passes on a full pass, and not once the code changed afterwards', async () => {
  const w = tmp(), root = project();
  await runFinalChecks({ work: w, root, runTests: node('0'), runChecks: node('0') });
  assert.deepEqual(checkWork(w, 'final-checks', { root }).problems, []);
  put(join(root, 'a.js'), 'let a = 2;\n');
  assert.match(checkWork(w, 'final-checks', { root }).problems.join('\n'), /code changed since the final checks/);
});

test('the gate fails when the checks never ran; a project with no commands passes as none', async () => {
  const w = tmp(), root = project();
  assert.match(checkWork(w, 'final-checks', { root }).problems.join('\n'), /have not run/);
  const r = await runFinalChecks({ work: w, root, runTests: 'none', runChecks: undefined });
  assert.deepEqual(r.checks.map((c) => c.status), ['none', 'none']);
  assert.deepEqual(checkWork(w, 'final-checks', { root }).problems, []);
});

test('a failure the owner accepts passes the gate with its reason, until the checks run again', async () => {
  const w = tmp(), root = project();
  const opts = { work: w, root, runTests: node('process.exit(1)'), runChecks: 'none' };
  await runFinalChecks(opts);
  assert.throws(() => acceptFailure(w, 'unit-tests', ''), /reason/);
  assert.throws(() => acceptFailure(w, 'lint-types', 'x'), /did not fail/);
  acceptFailure(w, 'unit-tests', 'lỗi có sẵn từ trước ticket');
  assert.deepEqual(checkWork(w, 'final-checks', { root }).problems, []);
  await runFinalChecks(opts);
  assert.match(checkWork(w, 'final-checks', { root }).problems.join('\n'), /unit-tests failed/);
});

test('a command that hangs is stopped and reported as a failure', async () => {
  const w = tmp(), root = project();
  const r = await runFinalChecks({ work: w, root, runTests: node('setTimeout(()=>{},20000)'), runChecks: 'none', timeoutMs: 1500 });
  assert.equal(r.checks[0].status, 'fail');
  assert.match(r.checks[0].note, /timed out/);
});

test('CLI: final-checks reads the commands from project.md, refuses a non-local DB, exits 1 on a failure', () => {
  const data = tmp(), root = project(), w = join(data, 'work', 'sample', '1');
  const run = (extra, ...a) => {
    put(join(data, 'projects', 'sample', 'project.md'), `---\nname: sample\n${extra}---\n`);
    return spawnSync(process.execPath, [script, 'final-checks', w, '--project', 'sample', '--root', root, ...a], { encoding: 'utf8', env: { ...process.env, NQT_DATA_DIR: data } });
  };
  const ok = run('runTests: node -e 0\nrunChecks: node -e 0\n');
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /unit-tests: pass/);
  assert.equal(run('runTests: node nofile.js\n').status, 1);
  const far = run('runTests: node -e 0\ndbUrl: postgresql://db.staging.example:5432/x\n');
  assert.equal(far.status, 1);
  assert.match(far.stdout + far.stderr, /not local/);
});

test('setup-detect suggests the lint and type-check scripts', () => {
  const root = tmp();
  put(join(root, 'package.json'), JSON.stringify({ name: 'x', dependencies: { react: '18' }, scripts: { dev: 'vite', lint: 'eslint .', typecheck: 'tsc --noEmit', test: 'jest' } }));
  const s = Object.values(setupDetect(root).scripts)[0];
  assert.deepEqual([s.lint, s.typecheck, s.test], ['eslint .', 'tsc --noEmit', 'jest']);
});

// --- the prompts say the same thing everywhere ---
test('no prompt runs tests or lint before the owner confirms', () => {
  const flow = read('skills/task-assistant/references/flow.md');
  const bridge = read('skills/task-assistant/references/superpowers-bridge.md');
  const dev = read('agents/dev.md');
  assert.match(flow, /^## final-checks/m);
  assert.doesNotMatch(read('agents/reviewer.md'), /lint-changed/);
  assert.doesNotMatch(dev, /use the `superpowers:test-driven-development` skill/);
  for (const t of [dev, bridge]) assert.match(t, /never run (them|unit tests)/i);
});
