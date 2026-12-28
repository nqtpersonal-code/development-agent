import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { BA_SECTIONS } from '../helpers/ba.mjs';
import { blastRadius, summarizeRadius } from '../../plugin/scripts/lib/radius.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';

function chain(n) {
  const root = tmp();
  mkdirSync(join(root, 'api'), { recursive: true });
  const fns = Array.from({ length: n }, (_, i) => (i ? `export function step${i}() {\n  return step${i - 1}();\n}` : 'export function step0() {\n  return 1;\n}'));
  writeFileSync(join(root, 'api', 'chain.ts'), `${fns.join('\n\n')}\n`);
  return blastRadius({ file: 'api/chain.ts', fn: 'step0', projectRoot: root, components: [{ name: 'api', root: 'api', kind: 'be' }] });
}

test('callers left unopened at the depth limit are listed, not dropped', () => {
  const r = chain(8);
  assert.deepEqual(r.cut.map((c) => c.fn), ['step4']);
  assert.match(summarizeRadius(r).join('\n'), /not opened \(depth 4\): 1 branch.*step4/);
  assert.deepEqual(chain(3).cut, []);
});

test('the analysis check wants an answer for every unopened branch', () => {
  const w = tmp();
  mkdirSync(join(w, 'trace'), { recursive: true });
  writeFileSync(join(w, 'ba.md'), `Screen design needed: no\nTicket kind: change\nFast path: not eligible${BA_SECTIONS}`);
  writeFileSync(join(w, 'trace', 'radius-step0.json'), JSON.stringify({ fn: 'step0', cut: [{ file: 'api/chain.ts', fn: 'step4', line: 20 }] }));
  const map = '## Change points\nnone\n## What else this could break\nnone\n## Already in the system\nnone\n## Checked and rejected\nnone\n## Not scanned\nnone\n';
  writeFileSync(join(w, 'trace', 'impact.md'), map);
  assert.match(checkWork(w, 'analysis').problems.join('\n'), /step4\(\) in api\/chain\.ts was not opened/);
  writeFileSync(join(w, 'trace', 'impact.md'), `${map}## Cuts and hubs\n- step4 · skipped — only the nightly export\n`);
  assert.doesNotMatch(checkWork(w, 'analysis').problems.join('\n'), /step4/);
});
