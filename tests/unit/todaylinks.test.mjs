// Every "Today:" line of the proposal names the item that changes it (→ G<n>) or says it stays (→ unchanged),
// and every must-patch place of the impact map is reached by one of those lines, so no planned change is hidden from the owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { todayLinks, proposalProblems } from '../../plugin/scripts/lib/proposal.mjs';

const IMPACT = `## Change points
| place | category | group |
|---|---|---|
| Fee total ([total.ts:40](src/fees/total.ts#L40)) | must patch | fees |
| Invoice print (\`src/print/invoice.ts:12\`) | do not touch | fees |
`;

test('a Today line without an arrow is unlinked', () => {
  const r = todayLinks('### G1 · [Change] Fee\n- Today: fees are rounded per item\n', '');
  assert.deepEqual(r.unlinked, ['- Today: fees are rounded per item']);
});

test('a Today line ending in → G<n> or → unchanged is linked', () => {
  const r = todayLinks('### G1 · [Change] Fee\n- Today: fees are rounded per item → G2\n- Today: the print stays → unchanged\n', '');
  assert.deepEqual(r.unlinked, []);
});

test('a must-patch file no linked Today line reaches is uncovered', () => {
  const r = todayLinks('### G1 · [Change] Fee\n- Today: fees are rounded per item → G1\n', IMPACT);
  assert.deepEqual(r.uncoveredMust, ['src/fees/total.ts']);
});

test('a must-patch file named in the block of the G a Today line points to is covered', () => {
  const p = '### G1 · [Change] Fee ([total](src/fees/total.ts))\n- Today: fees are rounded per item → G1\n';
  assert.deepEqual(todayLinks(p, IMPACT).uncoveredMust, []);
});

test('a must-patch file named on the Today line itself is covered; → unchanged covers nothing', () => {
  assert.deepEqual(todayLinks('- Today: [total](src/fees/total.ts) rounds per item → G1\n', IMPACT).uncoveredMust, []);
  assert.deepEqual(todayLinks('### G1 · ([total](src/fees/total.ts))\n- Today: rounds → unchanged\n', IMPACT).uncoveredMust, ['src/fees/total.ts']);
});

test('proposalProblems reports both lists, and skips coverage without an impact map', () => {
  const w = tmp();
  const base = '# Proposal\nStatus: draft\n## Understanding\nx\n## Work items\n### G1 · [Change] Fee\n- Today: rounded per item\n## Mockups\nnone\n## Not doing\nnone\n## Assumptions\nnone\n## Questions\nnone\n';
  writeFileSync(join(w, 'proposal.md'), base);
  let out = proposalProblems(w);
  assert.ok(out.some((l) => /Today:.*does not end/.test(l)), out.join('\n'));
  assert.ok(!out.some((l) => /must patch/.test(l)));
  mkdirSync(join(w, 'trace'), { recursive: true });
  writeFileSync(join(w, 'trace', 'impact.md'), IMPACT);
  out = proposalProblems(w);
  assert.ok(out.some((l) => /src\/fees\/total\.ts.*must patch/.test(l)), out.join('\n'));
});
