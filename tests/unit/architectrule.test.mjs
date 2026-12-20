import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { architectRule } from '../../plugin/scripts/lib/architectrule.mjs';
import { logAnswer, logQuestion } from '../../plugin/scripts/lib/qalog.mjs';

const put = (p, t) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); };
const rows = (files) => files.map((f, i) => `| p${i} [${f}:1](${f}#L1) | must patch |`).join('\n');
function work({ data = 'no', variants = 'no', files = ['api/a.ts', 'web/b.tsx'] } = {}) {
  const w = tmp();
  put(join(w, 'ba.md'), `# BA\n## Technical design\n- Data change: ${data} — x\n- **Variants**: ${variants}\n`);
  put(join(w, 'trace', 'impact.md'), `## Change points\n| place | category |\n|---|---|\n${rows(files)}\n`);
  return w;
}

test('a new page with a read-only call skips the technical design', () => {
  const r = architectRule(work());
  assert.equal(r.run, false);
  assert.match(r.why[0], /2 must-patch place\(s\), 2 part\(s\)/);
});

test('links that show only the file name count by their folder, not as one part each', () => {
  const w = work();
  const files = ['api/src/a/a.service.ts', 'api/src/b/b.controller.ts', 'api/src/app.module.ts', 'web/src/P.tsx'];
  put(join(w, 'trace', 'impact.md'), `## Change points\n| place | category |\n|---|---|\n${files.map((f) => `| [${f.split('/').at(-1)}](${f}#L1) | must patch |`).join('\n')}\n`);
  const r = architectRule(w);
  assert.equal(r.run, false, r.why.join());
  assert.match(r.why[0], /2 part\(s\)/);
});

test('it runs for data, variants, size, spread, a full smell or a difference from the proposal', () => {
  assert.match(architectRule(work({ data: 'yes' })).why.join(), /data/);
  assert.match(architectRule(work({ variants: 'yes' })).why.join(), /variants/);
  assert.match(architectRule(work({ files: Array.from({ length: 6 }, (_, i) => `api/f${i}.ts`) })).why.join(), /6 must-patch/);
  assert.match(architectRule(work({ files: ['api/a.ts', 'web/b.tsx', 'jobs/c.ts'] })).why.join(), /3 parts/);
  const smell = work();
  put(join(smell, 'risk.md'), '## Smell 1\nLevel: full\n');
  assert.equal(architectRule(smell).run, true);
  const d = work();
  logQuestion(d, { id: 'ba-Q1', text: '?' });
  logAnswer(d, { id: 'ba-Q1', answer: 'x', by: 'product-owner', differs: true });
  assert.match(architectRule(d).why.join(), /ba-Q1/);
});

test('without the analysis or its two answers, it does not decide', () => {
  assert.equal(architectRule(tmp()).ready, false);
  const w = work();
  put(join(w, 'ba.md'), '# BA\n');
  assert.match(architectRule(w).why[0], /Data change/);
});

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { newState, readState, writeState } from '../../plugin/scripts/lib/state.mjs';
import { readLog } from '../../plugin/scripts/lib/qalog.mjs';

const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
const nqt = (env, ...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', env: { ...process.env, ...env } });

test('architect-rule: in autopilot it applies and logs the verdict; interactive, it only recommends', () => {
  const auto = work();
  const s = newState('p', '1'); s.flags.auto = true; writeState(auto, s);
  const r = nqt({ NQT_DATA_DIR: tmp() }, 'architect-rule', auto);
  assert.match(r.stdout, /skip by rule/, r.stderr);
  assert.equal(readState(auto).steps.architect, 'skipped');
  assert.equal(readLog(auto).at(-1).by, 'lead');
  const owner = work({ data: 'yes' });
  writeState(owner, newState('p', '1'));
  assert.match(nqt({ NQT_DATA_DIR: tmp() }, 'architect-rule', owner).stdout, /recommend run/);
  assert.equal(readState(owner).steps.architect, 'pending');
});

test('data-dir: asked once on a new computer, kept outside the folder, moved only when asked', () => {
  const home = tmp();
  const env = { NQT_DATA_DIR: '', USERPROFILE: home, HOME: home };
  const s = nqt(env, 'start', '--ticket', '1', '--root', tmp());
  assert.equal(s.status, 5);
  assert.match(s.stdout, /need-data-dir/);
  assert.ok(!existsSync(join(home, '.nqt')), 'nothing is created before the owner chose');
  assert.match(nqt(env, 'data-dir', '--set', 'relative').stderr, /full folder path/);
  const a = join(tmp(), 'a');
  assert.equal(nqt(env, 'data-dir', '--set', a).status, 0);
  assert.ok(existsSync(join(a, 'config.md')));
  assert.match(nqt(env, 'data-dir').stdout, /chosen/);
  const b = join(tmp(), 'b');
  assert.match(nqt(env, 'data-dir', '--set', b).stderr, /--move/);
  assert.equal(nqt(env, 'data-dir', '--set', b, '--move').status, 0);
  assert.ok(existsSync(join(b, 'config.md')) && existsSync(join(a, 'config.md')), 'copied, the old one kept');
  assert.equal(readFileSync(join(home, '.nqt-location'), 'utf8').trim(), b);
  assert.match(nqt({ ...env, NQT_DATA_DIR: a }, 'data-dir', '--set', b).stderr, /NQT_DATA_DIR/);
});
