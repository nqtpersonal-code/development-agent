// What a full automatic run showed: a skipped setup, a dropped criterion still demanded, scenario
// labels on one line not read, a shared file flagged as untouchable, an agent without its rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { criteriaIds, planCheck } from '../../plugin/scripts/lib/plancheck.mjs';
import { parseScenarios, scenarioProblems } from '../../plugin/scripts/lib/scenariocheck.mjs';
import { readState, setStep } from '../../plugin/scripts/lib/state.mjs';

const plugin = fileURLToPath(new URL('../../plugin/', import.meta.url));
const script = join(plugin, 'scripts', 'nqt.mjs');
const read = (p) => readFileSync(join(plugin, p), 'utf8');
const run = (data, ...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', env: { ...process.env, NQT_DATA_DIR: data } });

test('a dropped criterion keeps its id and is demanded by no check', () => {
  const brief = '## Acceptance criteria\n- TC1 · phone column [TICKET]\n- TC2 · (dropped: ba-Q1) [OWNER]\n- TC3 · (bỏ: hoãn, ba-Q1) [OWNER]\n- TC4 · the unpaid mark is dropped from the list\n## Change points\nTC2 is out.\n';
  assert.deepEqual(criteriaIds(brief), ['TC1', 'TC4']);
});

test('a file that is both must-patch and do-not-touch (different places) does not fail the plan', () => {
  const brief = '## Acceptance criteria\n- TC1 · x\n## Change points\n| List ([s.service.ts:1-2](api/s.service.ts#L1-L2)) | must patch |\n| Form ([s.service.ts:9](api/s.service.ts#L9)) | do not touch |\n| CSV ([r.service.ts:1](api/r.service.ts#L1)) | do not touch |\n';
  const ok = planCheck({ brief, plan: '### Task 1 (TC1)\n- Modify: api/s.service.ts\n' });
  assert.equal(ok.verdict, 'pass');
  assert.deepEqual(ok.sharedFiles, ['api/s.service.ts']);
  const bad = planCheck({ brief, plan: '### Task 1 (TC1)\n- Modify: api/s.service.ts\n- Modify: api/r.service.ts\n' });
  assert.deepEqual(bad.touchesForbidden, ['api/r.service.ts']);
});

test('scenario labels written on one line are read', () => {
  const [s] = parseScenarios('## TC1 – column\n- Kind: negative · Priority: P1 · Verify by: browser (the screen)\n- Data check: ids 1-5\n');
  assert.equal(s.priority, 'P1');
  assert.equal(s.method, 'browser');
  assert.deepEqual(s.kinds, ['negative']);
});

function project({ projectMd = true } = {}) {
  const root = tmp();
  const g = (...a) => execFileSync('git', a, { cwd: root, stdio: 'ignore' });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@example.com'); g('config', 'user.name', 't');
  writeFileSync(join(root, 'a.txt'), 'one\n'); g('add', '.'); g('commit', '-qm', 'base');
  const data = tmp();
  if (projectMd) {
    mkdirSync(join(data, 'projects', 'p'), { recursive: true });
    writeFileSync(join(data, 'projects', 'p', 'project.md'), '---\nbaseBranch: main\n---\n');
  }
  const r = run(data, 'start', '--ticket', '7', '--root', root, '--project', 'p', '--here');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return { root, data, g, work: join(data, 'work', 'p', '7') };
}

test('start remembers the project folder and writes the brief of the agent without a shell', () => {
  const { root, work } = project();
  assert.equal(readState(work).root.replace(/\\/g, '/'), root.replace(/\\/g, '/'));
  assert.match(readFileSync(join(work, 'briefs', 'spec-checker.md'), 'utf8'), /spec-checker/);
});

test('setup cannot be marked done on the base branch: there is no ticket branch yet', () => {
  const { data, work, g } = project();
  const no = run(data, 'state', work, '--set', 'setup=done');
  assert.notEqual(no.status, 0);
  assert.match(no.stderr + no.stdout, /base branch|ticket branch/);
  assert.equal(readState(work).steps.setup, 'pending');
  g('switch', '-q', '-c', 'feature/7-phone');
  const yes = run(data, 'state', work, '--set', 'setup=done');
  assert.equal(yes.status, 0, yes.stderr + yes.stdout);
});

test('the owner may keep the current branch; without project.md setup did not run', () => {
  const kept = project();
  assert.equal(run(kept.data, 'state', kept.work, '--flag', 'branch=kept', '--set', 'setup=done').status, 0);
  const none = project({ projectMd: false });
  none.g('switch', '-q', '-c', 'feature/7-phone');
  const r = run(none.data, 'state', none.work, '--set', 'setup=done');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /project\.md/);
});

test('check-work without --step checks the step the ticket is at', () => {
  const { data, work } = project();
  // The proposal step is the owner's own session; the state is moved on directly.
  setStep(work, 'setup', 'done');
  setStep(work, 'proposal', 'skipped');
  const r = run(data, 'check-work', work);
  assert.match(r.stdout, /check-work analysis/, r.stdout + r.stderr);
});

test('the prompts carry the rules the run showed to be missing', () => {
  assert.match(read('agents/dev.md'), /Never create or switch a branch/);
  assert.match(read('agents/spec-checker.md'), /WORK\/briefs\/spec-checker\.md/);
  assert.match(read('agents/ba.md'), /\(dropped: /);
  assert.match(read('agents/qc.md'), /one scenario per line/);
  assert.match(read('agents/ui-checker.md'), /DATA\/projects\/PROJECT\/project\.md/);
  assert.match(read('skills/task-assistant/references/flow.md'), /branch=kept/);
});

test('a dropped criterion gets no warning about missing boundary scenarios', () => {
  const { warnings } = scenarioProblems('## TC1\n- Priority: P1\n- Data check: none needed\n', { briefText: '## Acceptance criteria\n- TC1 · column\n- TC2 · (dropped: ba-Q1) mark for month 9\n' });
  assert.deepEqual(warnings.filter((w) => w.startsWith('TC2')), []);
});
