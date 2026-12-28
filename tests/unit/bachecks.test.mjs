import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { IMPACT_GROUPS, impactGroupProblems, separationProblems, questionsWithoutExample, extraSourcesFor } from '../../plugin/scripts/lib/bachecks.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';

const groups = (lines) => `## Impact groups\n${lines.join('\n')}\n## Questions\n`;
const ALL = IMPACT_GROUPS.map((g) => `- ${g}: none — nothing of this kind is shown or stored`);

test('impact groups: the section is required', () => {
  assert.deepEqual(impactGroupProblems('## Requirement groups\n- a\n'), ['ba.md has no "Impact groups" section (one line per group: other flows, roles, reports, notifications, money, existing data, permissions)']);
});

test('impact groups: a missing group is named', () => {
  const p = impactGroupProblems(groups(ALL.filter((l) => !l.includes('permissions'))));
  assert.equal(p.length, 1);
  assert.match(p[0], /permissions/);
});

test('impact groups: "none" needs a reason', () => {
  const p = impactGroupProblems(groups(ALL.map((l) => (l.includes('money') ? '- money: none' : l))));
  assert.deepEqual(p, ['ba.md → "Impact groups": money: "none" needs a reason ("none — <why>")']);
  assert.deepEqual(impactGroupProblems(groups(ALL)), []);
});

test('impact groups: translated heading and group names pass', () => {
  const vi = ALL.map((l) => l.replace('- money', '- Tiền (money)'));
  assert.deepEqual(impactGroupProblems(`## Nhóm tác động (Impact groups)\n${vi.join('\n')}\n`), []);
  const viNone = ALL.map((l) => (l.includes('money') ? '- Tiền (money): không' : l));
  assert.equal(impactGroupProblems(`## Nhóm tác động (Impact groups)\n${viNone.join('\n')}\n`).length, 1);
});

test('can the data tell them apart: section required, a "no" names a real question', () => {
  assert.match(separationProblems('## Questions\n')[0], /Can the data tell them apart/);
  const ba = '## Can the data tell them apart\n- made by a person vs by the system · no → Q4\n## Questions\n- Q1 · something\n';
  assert.deepEqual(separationProblems(ba), ['ba.md → "Can the data tell them apart": "made by a person vs by the system" cannot be told apart but Q4 is not a question of ba.md']);
  assert.deepEqual(separationProblems(ba.replace('- Q1 · something', '- Q4 · How should the system know who made a row?')), []);
  assert.deepEqual(separationProblems('## Can the data tell them apart\n- no rule depends on a classification — the ticket only renames a label\n'), []);
  assert.match(separationProblems('## Can the data tell them apart\n- old vs new · no\n')[0], /names no question/);
});

test('questions without an example are listed', () => {
  const ba = '## Questions\n### Q1 · Rounding\nExample: on 3 May a parent pays 10.5\n### Q2 · Who sees it\nOptions…\n## Draft acceptance criteria\n';
  assert.deepEqual(questionsWithoutExample(ba), ['Q2']);
  assert.deepEqual(questionsWithoutExample('## Questions\n- Q1 · a\n  Ví dụ: …\n- Q2 · b\n  e.g. Mr A on Monday\n'), []);
});

test('extra sources apply when their words are in the ticket', () => {
  const cfg = { extraSources: [{ name: 'feedback sheet', path: 'docs/fb.xlsx', when: 'feedback round' }, { name: 'always', command: 'cat x' }] };
  assert.deepEqual(extraSourcesFor(cfg, 'Fix from Feedback Round 3').map((s) => s.name), ['feedback sheet', 'always']);
  assert.deepEqual(extraSourcesFor(cfg, 'Add a button').map((s) => s.name), ['always']);
  assert.deepEqual(extraSourcesFor({}, 'x'), []);
  assert.deepEqual(extraSourcesFor(undefined, 'x'), []);
});

test('check-work analysis sends back a ba.md without impact groups', () => {
  const d = tmp();
  mkdirSync(join(d, 'trace'), { recursive: true });
  writeFileSync(join(d, 'trace/impact.md'), '## Change points\nnone\n## What else this could break\nnone\n## Already in the system\nnone\n## Checked and rejected\nnone\n## Not scanned\nnone\n');
  writeFileSync(join(d, 'ba.md'), 'Ticket kind: change\nScreen design needed: no\nFast path: not eligible\n');
  const r = checkWork(d, 'analysis');
  assert.ok(r.problems.some((p) => /Impact groups/.test(p)));
  assert.ok(r.problems.some((p) => /Can the data tell them apart/.test(p)));
});

test('extra-sources prints the sources that apply to the ticket of WORK', async () => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const { newState, writeState } = await import('../../plugin/scripts/lib/state.mjs');
  const data = tmp();
  mkdirSync(join(data, 'projects', 'p'), { recursive: true });
  writeFileSync(join(data, 'projects', 'p', 'project.md'), '---\nname: p\nextraSources:\n  - { name: feedback sheet, path: docs/fb.md, when: feedback round }\n  - { name: glossary, path: docs/terms.md }\n---\n');
  const w = tmp();
  writeState(w, newState('p', '5'));
  writeFileSync(join(w, 'ticket.md'), '# Fix from feedback round 2');
  const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [script, 'extra-sources', w], { encoding: 'utf8', env: { ...process.env, NQT_DATA_DIR: data } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /extra source: feedback sheet — docs\/fb\.md/);
  assert.match(r.stdout, /extra source: glossary — docs\/terms\.md/);
});
