import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { BA_SECTIONS } from '../helpers/ba.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';

const IMPACT = (extra = '') => `## Change points\nnone\n## What else this could break\nnone\n## Already in the system\nnone\n## Checked and rejected\nnone\n## Not scanned\nnone\n${extra}`;
function analysed(impact, related) {
  const w = tmp();
  mkdirSync(join(w, 'trace'), { recursive: true });
  writeFileSync(join(w, 'trace', 'impact.md'), impact);
  if (related) writeFileSync(join(w, 'trace', 'related.json'), JSON.stringify(related));
  writeFileSync(join(w, 'ba.md'), `Screen design needed: no\nTicket kind: change\nFast path: not eligible${BA_SECTIONS}`);
  return checkWork(w, 'analysis').problems.join('\n');
}

test('a hub or a branch cut at the depth limit must be answered in the map', () => {
  const related = { start: 'fees', required: [], related: { users: { hub: true, more: false, names: ['users'] }, payments: { hub: false, more: true, names: ['payments'] } } };
  const p = analysed(IMPACT(), related);
  assert.match(p, /users is a hub the related script did not walk through/);
  assert.match(p, /payments is where the related script stopped at its depth limit/);
  const ok = analysed(IMPACT('## Cuts and hubs\n- users · skipped — every table links to it; only created_by is read\n- payments · opened with depth 4 — nothing beyond reads the fee\n'), related);
  assert.doesNotMatch(ok, /hub|depth limit/);
});

test('each place of the technical place list says read, write or derive', () => {
  const p = analysed(IMPACT('## Places\n| layer | place | use |\n|---|---|---|\n| api | [fees.ts:3](api/fees.ts#L3) | sums the amount |\n| web | [Fee.tsx:9](web/Fee.tsx#L9) | read: shows the amount |\n'));
  assert.match(p, /Places.*read, write or derive.*fees\.ts:3/);
  assert.doesNotMatch(p, /Fee\.tsx/);
});

test('with systemDocsDir set, the map says which system description was read', async () => {
  const { newState } = await import('../../plugin/scripts/lib/state.mjs');
  const data = tmp(); const root = tmp(); const w = tmp();
  mkdirSync(join(data, 'projects', 'p'), { recursive: true });
  writeFileSync(join(data, 'projects', 'p', 'project.md'), '---\nname: p\nsystemDocsDir: docs/system\n---\n');
  mkdirSync(join(root, 'docs', 'system'), { recursive: true });
  writeFileSync(join(w, 'state.json'), JSON.stringify(newState('p', '1')));
  mkdirSync(join(w, 'trace'), { recursive: true });
  writeFileSync(join(w, 'ba.md'), `Screen design needed: no\nTicket kind: change\nFast path: not eligible${BA_SECTIONS}`);
  writeFileSync(join(w, 'trace', 'impact.md'), IMPACT());
  const msgs = () => checkWork(w, 'analysis', { root, dataDir: data }).problems.join('\n');
  assert.match(msgs(), /System description read/);
  writeFileSync(join(w, 'trace', 'impact.md'), IMPACT('## System description read\n- none matches — the docs cover only the timetable\n'));
  assert.doesNotMatch(msgs(), /System description/);
  assert.doesNotMatch(checkWork(w, 'analysis').problems.join('\n'), /System description/, 'without the data folder nothing is checked');
});
