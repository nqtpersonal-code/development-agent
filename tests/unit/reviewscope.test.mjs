import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmp } from '../helpers/tmp.mjs';
import { addedByPath, changeOf, globMatches, outsideTheChange, pairedFiles, selectRules } from '../../plugin/scripts/lib/reviewscope.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';

const git = (dir, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.t', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' });
const put = (p, t) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); };

function repo(files) {
  const root = tmp();
  git(root, 'init', '-q', '-b', 'main');
  for (const [f, t] of Object.entries(files)) put(join(root, f), t);
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'base');
  git(root, 'switch', '-q', '-c', 'feature/1');
  return root;
}
const commit = (root, files) => { for (const [f, t] of Object.entries(files)) put(join(root, f), t); git(root, 'add', '.'); git(root, 'commit', '-qm', 'change'); };

test('globs: a name matches anywhere, a path from the project folder or from inside a repo', () => {
  assert.ok(globMatches('*.sql', 'api/db/2026_add.sql'));
  assert.ok(globMatches('api/**/*.ts', 'api/src/a/b.ts'));
  assert.ok(globMatches('src/**', 'api/src/a/b.ts'), 'from inside the repo folder api');
  assert.ok(globMatches('**/migrations/**', 'api/prisma/migrations/1/migration.sql'));
  assert.ok(globMatches('web/**/*.{tsx,css}', 'web/src/App.tsx'));
  assert.ok(!globMatches('*.sql', 'api/src/a.ts'));
  assert.ok(!globMatches('web/**', 'api/src/a.ts'));
});

test('a review rule with appliesTo is read only when a changed file matches it', () => {
  const personal = tmp();
  const team = tmp();
  put(join(personal, 'always.md'), '# Always\nrule');
  put(join(personal, 'sql.md'), '---\nappliesTo: ["*.sql", "**/migrations/**"]\n---\n# SQL\nrule');
  put(join(team, 'web.md'), '---\nappliesTo: web/**\n---\n# Web\nrule');
  const r = selectRules({ dirs: [personal, team], paths: ['api/db/add.sql', 'api/src/a.ts'] });
  assert.deepEqual(r.apply.map((a) => a.file.split(/[\\/]/).at(-1)).sort(), ['always.md', 'sql.md']);
  assert.deepEqual(r.skipped.map((a) => a.file.split(/[\\/]/).at(-1)), ['web.md']);
});

test('a critical or important finding must cite code the change touched; minor ones and bare names are left alone', () => {
  const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
  const root = repo({ 'api/a.ts': `${lines.join('\n')}\n`, 'api/other.ts': 'x\n' });
  commit(root, { 'api/a.ts': `${lines.slice(0, 10).join('\n')}\nNEW LINE\n${lines.slice(10).join('\n')}\n` });
  assert.ok(addedByPath(root, 'main').get('api/a.ts').has(11));
  const review = [
    '# Review', '## Critical', '- near the change [a.ts:12](api/a.ts#L12)', '- far from it [a.ts:39](api/a.ts#L39)',
    '## Important', '- a file nobody touched [other.ts:1](api/other.ts#L1)', '## Minor', '- [a.ts:39](api/a.ts#L39)',
  ].join('\n');
  const w = outsideTheChange({ reviewText: review, root, base: 'main' });
  assert.equal(w.length, 2);
  assert.match(w[0], /api\/a\.ts:39.*away from every line/);
  assert.match(w[1], /api\/other\.ts:1.*does not touch/);
  const dir = tmp();
  put(join(dir, 'review.md'), review);
  assert.equal(checkWork(dir, 'review', { root, base: 'main' }).warnings.length, 2);
  assert.deepEqual(checkWork(dir, 'review').warnings, [], 'without the project folder nothing is checked');
});

test('files that change together: translations, an EF Core snapshot, a Prisma schema and its migration', () => {
  const base = { 'web/locales/messages_en.json': '{}', 'web/locales/messages_vi.json': '{}', 'web/locales/other.json': '{}' };
  const root = repo({ ...base, 'api/Data/Migrations/20260101_Init.cs': 'a', 'api/Data/Migrations/AppModelSnapshot.cs': 'a', 'api/prisma/schema.prisma': 'a', 'api/prisma/migrations/1/migration.sql': 'a' });
  commit(root, { 'web/locales/messages_en.json': '{"a":1}', 'api/Data/Migrations/20260202_Add.cs': 'b', 'api/prisma/schema.prisma': 'b' });
  const { changed, all } = changeOf(root, 'main');
  const found = pairedFiles({ changed, all });
  assert.equal(found.length, 3);
  assert.match(found[0], /messages_en\.json changed, but .*messages_vi\.json did not/);
  assert.match(found.join('\n'), /20260202_Add\.cs is a new migration, but .*AppModelSnapshot\.cs did not change/);
  assert.match(found.join('\n'), /schema\.prisma changed, but there is no new migration/);
  commit(root, { 'web/locales/messages_vi.json': '{"a":2}', 'api/Data/Migrations/AppModelSnapshot.cs': 'c', 'api/prisma/migrations/2/migration.sql': 'x' });
  const again = changeOf(root, 'main');
  assert.deepEqual(pairedFiles(again), []);
});

test('review-rules and paired-files commands print what to read and what to look at', () => {
  const root = repo({ 'web/locales/a_en.json': '{}', 'web/locales/a_vi.json': '{}', 'api/x.sql': 'a' });
  commit(root, { 'web/locales/a_en.json': '{"k":1}' });
  const data = tmp();
  put(join(data, 'review-rules', 'sql.md'), '---\nappliesTo: "*.sql"\n---\nrule');
  put(join(data, 'review-rules', 'all.md'), 'rule');
  put(join(data, 'projects', 'p', 'project.md'), '---\nbaseBranch: main\n---\n');
  const run = (...a) => spawnSync(process.execPath, ['plugin/scripts/nqt.mjs', ...a], { encoding: 'utf8', env: { ...process.env, NQT_DATA_DIR: data } });
  const rules = run('review-rules', '--project', 'p', '--root', root);
  assert.equal(rules.status, 0, rules.stderr);
  assert.match(rules.stdout, /1 to read, 1 left out/);
  assert.match(rules.stdout, /left out: .*sql\.md/);
  assert.match(run('paired-files', '--root', root, '--base', 'main').stdout, /a_en\.json changed, but .*a_vi\.json did not/);
});

test('plannedFiles: the brief must-patch places and the plan files count before anything is changed', async () => {
  const { plannedFiles } = await import('../../plugin/scripts/lib/reviewscope.mjs');
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmp } = await import('../helpers/tmp.mjs');
  const w = tmp();
  writeFileSync(join(w, 'ticket-brief.md'), '| P1 | be | [x](api/src/a.service.ts#L1) | must patch |\n');
  writeFileSync(join(w, 'plan.md'), '### Task 1: a\n**Files:** `web/src/p.tsx`, `api/prisma/migrations/1/migration.sql`\n');
  assert.deepEqual(plannedFiles(w).sort(), ['api/prisma/migrations/1/migration.sql', 'api/src/a.service.ts', 'web/src/p.tsx']);
  void mkdirSync;
});

test('rule dirs: the checkout folder is read too, and its file wins over a data-folder copy of the same name', async () => {
  const { ruleDirs, selectRules: pick } = await import('../../plugin/scripts/lib/reviewscope.mjs');
  const { mkdirSync: mk, writeFileSync: wr } = await import('node:fs');
  const data = tmp(); const root = tmp();
  mk(join(data, 'team'), { recursive: true }); mk(join(root, 'docs', 'review-rules'), { recursive: true });
  wr(join(data, 'team', 'naming.md'), 'old'); wr(join(data, 'team', 'sql.md'), 'x');
  wr(join(root, 'docs', 'review-rules', 'naming.md'), 'new');
  const cfg = { reviewRules: { personal: null }, teamReviewRules: join(data, 'team'), project: { reviewRulesDir: 'docs/review-rules' } };
  const r = ruleDirs({ cfg, root });
  assert.deepEqual(r.shadowed.map((f) => f.split(/[\\/]/).slice(-2).join('/')), ['team/naming.md']);
  const files = pick({ dirs: r.dirs, paths: [], skip: r.shadowed }).apply.map((a) => a.file.split(/[\\/]/).slice(-2).join('/')).sort();
  assert.deepEqual(files, ['review-rules/naming.md', 'team/sql.md']);
  assert.deepEqual(ruleDirs({ cfg: { ...cfg, project: {} }, root }).dirs, [join(data, 'team')]);
});

test('severity map and deliverables', async () => {
  const { severityMap, deliverablesFor, missingDeliverables } = await import('../../plugin/scripts/lib/reviewscope.mjs');
  const { mkdirSync: mk, writeFileSync: wr } = await import('node:fs');
  assert.deepEqual(severityMap({ severityMap: { 'must fix': 'important', nit: 'minor' } }), { blocking: 'important', security: 'critical', suggestion: 'minor', nit: 'minor', 'must fix': 'important' });
  const list = deliverablesFor({ deliverables: [{ path: 'docs/changes/{ticket}.md', who: 'dev', what: 'doc note' }] }, '42');
  assert.deepEqual(list, [{ path: 'docs/changes/42.md', who: 'dev', what: 'doc note' }]);
  const root = tmp();
  assert.deepEqual(missingDeliverables(root, list), ['docs/changes/42.md']);
  mk(join(root, 'docs', 'changes'), { recursive: true }); wr(join(root, 'docs', 'changes', '42.md'), 'x');
  assert.deepEqual(missingDeliverables(root, list), []);
  assert.deepEqual(deliverablesFor({}, '1'), []);
});

test('check-work review: a deliverable for dev that is missing is sent back', async () => {
  const { mkdirSync: mk, writeFileSync: wr } = await import('node:fs');
  const { newState } = await import('../../plugin/scripts/lib/state.mjs');
  const data = tmp(); const root = tmp(); const w = tmp();
  mk(join(data, 'projects', 'p'), { recursive: true });
  wr(join(data, 'projects', 'p', 'project.md'), '---\nname: p\ndeliverables:\n  - { path: "docs/changes/{ticket}.md", who: dev, what: what changed }\n---\n');
  wr(join(w, 'state.json'), JSON.stringify(newState('p', '42')));
  wr(join(w, 'review.md'), '## Findings\nno findings\n');
  assert.match(checkWork(w, 'review', { root, dataDir: data }).problems.join('\n'), /docs\/changes\/42\.md/);
  // Once the review names it as a finding for dev, it goes to dev: a warning, not a problem the reviewer cannot fix.
  wr(join(w, 'review.md'), '## Findings\n- F1 · important · docs/changes/42.md is missing · who: dev\n');
  const named = checkWork(w, 'review', { root, dataDir: data });
  assert.doesNotMatch(named.problems.join('\n'), /deliverable/);
  assert.match(named.warnings.join('\n'), /docs\/changes\/42\.md/);
  mk(join(root, 'docs', 'changes'), { recursive: true }); wr(join(root, 'docs', 'changes', '42.md'), 'x');
  assert.doesNotMatch(checkWork(w, 'review', { root, dataDir: data }).problems.join('\n'), /deliverable/);
});
