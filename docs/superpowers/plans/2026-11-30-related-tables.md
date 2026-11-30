<!-- nqt-leak-scan: ignore-file  (fictional fixture DB urls) -->
# Related Tables (`related`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `nqt.mjs related` command that lists the tables linked to a start table by depth, marks the ones the code-tracer must account for, and a `check-work` rule that enforces it.

**Architecture:** A pure module `plugin/scripts/lib/related.mjs` turns the schema that `readSchema` already returns (tables, `fks`, `implicit`) into a graph, detects junctions, runs a 0-1 BFS for depth and a second down-only BFS for the required set. `nqt.mjs related` wires it to the project's DB and writes `related.json`; `workcheck.mjs` reads that file in the analysis check. Prompts and `formats.md` tell agents to use it.

**Tech Stack:** Node ESM, `node:test`, no new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-30-table-graph-design.md`

## Global Constraints

- No new dependencies; DB access only through the existing `readSchema` (local-DB guard, read-only).
- Console output of the command: at most 10 lines; details go to the `--out` file.
- Section headings and labels in work files and `formats.md` stay in English.
- `impact`, `schema` and `relatedTables` keep their current behaviour and API; all existing tests (`npm test`) must pass.
- Edge confidence: FK `1.0`, naming `0.5`. Table confidence = weakest edge on its path.
- Defaults: `depth: 3`, `requiredMax: 12`, `junctionMaxExtraColumns: 2`, hub threshold `max(10, ceil(15% of table count))`.
- Audit columns ignored by the junction rule: `created_at|updated_at|deleted_at|created_by|updated_by` and their camelCase/PascalCase forms, plus `id`.
- Config is read only from `project.md` frontmatter key `graph` (`depth`, `requiredMax`, `junctionMaxExtraColumns`, `hubs`, `notHubs`).
- Test fixtures use fictional data only (school-a postgres, school-b mysql).

## Review Focus

- Table names differing only in case (`Students` vs `students`, SQL Server) — the start table and hub/notHub names match case-insensitively; output keeps the schema's spelling. Test in Task 2.
- A table with an FK to itself (`employees.manager_id → employees`) — no self-loop entry, no crash, never a junction. Test in Task 1.
- The start table is itself a junction (`related --table enrollments`) — its parents come out at depth 1, required (direct parents). Test in Task 2.
- Two paths to one table at the same depth, one FK and one naming — the FK path wins (confidence 1.0). Test in Task 2.
- DB unreachable or no DB configured — the command writes the file with an empty `related` and a note, exits 0, and `check-work` does not complain. Tests in Tasks 3 and 4.

---

### Task 1: Graph and junction detection

**Files:**
- Create: `plugin/scripts/lib/related.mjs`
- Test: `tests/unit/related.test.mjs`

**Interfaces:**
- Consumes: `schema` as returned by `readSchema` in `plugin/scripts/lib/schema.mjs`: `{ tables: [{ name, columns: [{ name }] }], fks: [Rel], implicit: [Rel] }` where `Rel = { from: { table, column }, to: { table, column }, source }`.
- Produces:
  - `export function buildGraph(schema) -> { tables: Map<string, { name: string, columns: string[] }>, edges: Edge[] }` — map key is the lower-cased table name; `Edge = { child, childColumn, parent, parentColumn, source: 'fk' | 'naming', confidence: 1 | 0.5 }` with table names in the schema's spelling. Duplicate `child.childColumn → parent` keeps the higher confidence. Self-references (`child === parent`) are dropped. Edges whose tables are not in `schema.tables` are dropped.
  - `export function findJunctions(graph, { maxExtraColumns = 2 } = {}) -> Set<string>` — table names (schema spelling).

- [ ] **Step 1: Write the failing tests** in `tests/unit/related.test.mjs`. Build schemas with a local helper `schemaOf({ T1: ['id'], T2: ['id', 't1_id'], … }, fks, implicit)`.

```js
test('buildGraph: fk wins over naming for the same column, self-reference dropped', () => {
  const g = buildGraph(schemaOf(
    { a: ['id'], b: ['id', 'a_id'], emp: ['id', 'manager_id'] },
    [fk('b', 'a_id', 'a'), fk('emp', 'manager_id', 'emp')],
    [naming('b', 'a_id', 'a')]));
  assert.equal(g.edges.length, 1);
  assert.deepEqual([g.edges[0].source, g.edges[0].confidence], ['fk', 1]);
});

test('findJunctions: two parents and only audit columns is a junction; extra data columns is not', () => {
  const s = schemaOf(
    { s: ['id'], c: ['id'],
      j: ['id', 's_id', 'c_id', 'created_at', 'updatedBy'],
      e: ['id', 's_id', 'c_id', 'grade', 'note', 'enrolled_on'] },
    [fk('j', 's_id', 's'), fk('j', 'c_id', 'c'), fk('e', 's_id', 's'), fk('e', 'c_id', 'c')]);
  assert.deepEqual([...findJunctions(buildGraph(s))], ['j']);
});

test('findJunctions: two edges to the same parent is not a junction', () => {
  const s = schemaOf({ u: ['id'], f: ['id', 'from_id', 'to_id'] },
    [fk('f', 'from_id', 'u'), fk('f', 'to_id', 'u')]);
  assert.equal(findJunctions(buildGraph(s)).size, 0);
});
```

- [ ] **Step 2: Run** `node --test tests/unit/related.test.mjs` — expected FAIL (module not found).

- [ ] **Step 3: Implement `buildGraph` and `findJunctions` in `plugin/scripts/lib/related.mjs`.** Data columns = columns minus the table's outgoing edge columns, minus `id`, minus the audit names in Global Constraints (compare after lower-casing and removing `_`).

- [ ] **Step 4: Run** `node --test tests/unit/related.test.mjs` — expected PASS.

- [ ] **Step 5: Commit** `git add plugin/scripts/lib/related.mjs tests/unit/related.test.mjs && git commit -m "related: graph from schema and junction detection"`

---

### Task 2: Depth, hubs and the required set

**Files:**
- Modify: `plugin/scripts/lib/related.mjs`
- Test: `tests/unit/related.test.mjs`

**Interfaces:**
- Consumes: `buildGraph`, `findJunctions` (Task 1); `nameVariants(name) -> string[]` from `plugin/scripts/lib/names.mjs`.
- Produces: `export function relatedFrom(schema, start, opts = {}) -> Result`
  - `opts = { depth = 3, requiredMax = 12, junctionMaxExtraColumns = 2, hubs = [], notHubs = [], aliases = {} }` (`aliases` is the adapter's `{ table: [names] }`).
  - `Result = { start, depth, related: { [table]: Entry }, required: string[], junctions: string[], hubs: string[], tooMany: boolean, notes: string[] }`; `start` in the schema's spelling.
  - `Entry = { depth, dir: 'down' | 'up' | 'mixed', confidence, sources: string[], via: string[], junction, hub, more, required, names: string[] }`; `names` = `nameVariants(table)` plus `aliases[table]` (key matched case-insensitively), de-duplicated.
  - Start table not in the schema → `related: {}`, `required: []`, one note `table <t> not found in the schema`.

Algorithm the signature does not fix:

```
Step weights (0-1 BFS, deque):
  parent P → child C        : down, +1  — except C is a junction and P is not the start: +0 (entering a junction)
  junction J → its parent P : up,   +0 when J was entered from another parent of J (crossing); otherwise +1
  child C → parent P        : up,   +1
  A crossing (P1 → J → P2) counts as neutral for `dir` and for "all down".
Hubs are listed but never expanded. The start is never a hub.
Best path per table: lower depth wins; equal depth → higher weakest-edge confidence wins.
dir: all steps down (crossings neutral) → 'down'; all up → 'up'; else 'mixed'.
more: depth === opts.depth and the table has a neighbour not in `related` and not the start.

Required set = second traversal from the start, same weights and depth limit, using only
down steps and junction crossings, never expanding hubs:
  required = (tables reached by that traversal) ∪ (direct parents of the start)
             minus hubs, minus tables whose confidence on that traversal < 0.5.
tooMany = required.length > requiredMax.
```

- [ ] **Step 1: Write the failing tests** (same file):

```js
// The owner's example: T1 → T2 → T3, T3 ⇄ J ⇄ T4, T4 → T5
const owner = schemaOf(
  { T1: ['id'], T2: ['id', 't1_id'], T3: ['id', 't2_id'], J: ['id', 't3_id', 't4_id'], T4: ['id'], T5: ['id', 't4_id'] },
  [fk('T2', 't1_id', 'T1'), fk('T3', 't2_id', 'T2'), fk('J', 't3_id', 'T3'), fk('J', 't4_id', 'T4'), fk('T5', 't4_id', 'T4')]);

test("owner's example: depths, junction listed at its neighbour's depth", () => {
  const r = relatedFrom(owner, 'T1');
  assert.deepEqual(Object.fromEntries(Object.entries(r.related).map(([t, e]) => [t, e.depth])), { T2: 1, T3: 2, J: 2, T4: 2, T5: 3 });
  assert.equal(r.related.J.junction, true);
  assert.deepEqual(r.junctions, ['J']);
  assert.deepEqual(r.required.sort(), ['J', 'T2', 'T3', 'T4', 'T5']);
});

test('depth limit cuts and marks more', () => {
  const r = relatedFrom(owner, 'T1', { depth: 2 });
  assert.equal(r.related.T5, undefined);
  assert.equal(r.related.T4.more, true);
});

test('siblings through a shared parent are reference only; the direct parent is required', () => {
  const s = schemaOf({ cust: ['id'], orders: ['id', 'cust_id'], items: ['id', 'orders_id'], wish: ['id', 'cust_id'] },
    [fk('orders', 'cust_id', 'cust'), fk('items', 'orders_id', 'orders'), fk('wish', 'cust_id', 'cust')]);
  const r = relatedFrom(s, 'orders');
  assert.equal(r.related.cust.required, true);
  assert.equal(r.related.wish.dir, 'mixed');
  assert.equal(r.related.wish.required, false);
  assert.equal(r.related.items.required, true);
});

test('hubs are listed, not expanded; notHubs and case-insensitive names', () => {
  const s = schemaOf({ Users: ['id'], posts: ['id', 'users_id'], likes: ['id', 'users_id'], orders: ['id', 'users_id'] },
    [fk('posts', 'users_id', 'Users'), fk('likes', 'users_id', 'Users'), fk('orders', 'users_id', 'Users')]);
  const r = relatedFrom(s, 'ORDERS', { hubs: ['users'] });
  assert.equal(r.start, 'orders');
  assert.equal(r.related.Users.hub, true);
  assert.equal(r.related.Users.required, false);
  assert.equal(r.related.posts, undefined);
  assert.ok(relatedFrom(s, 'orders', { hubs: ['users'], notHubs: ['USERS'] }).related.posts);
});

test('fk path beats a naming path at the same depth; weakest edge sets confidence', () => {
  const s = schemaOf({ a: ['id'], b: ['id', 'a_id', 'a_ref'], c: ['id', 'b_ref'] },
    [fk('b', 'a_id', 'a')], [naming('b', 'a_ref', 'a'), naming('c', 'b_ref', 'b')]);
  const r = relatedFrom(s, 'a');
  assert.equal(r.related.b.confidence, 1);
  assert.deepEqual(r.related.b.sources, ['fk']);
  assert.equal(r.related.c.confidence, 0.5);
  assert.equal(r.related.c.required, true);
});

test('start is a junction: its parents are depth 1 and required', () => {
  const r = relatedFrom(owner, 'J');
  assert.equal(r.related.T3.depth, 1);
  assert.equal(r.related.T4.depth, 1);
  assert.ok(r.required.includes('T3') && r.required.includes('T4'));
});

test('tooMany above requiredMax; unknown start table', () => {
  assert.equal(relatedFrom(owner, 'T1', { requiredMax: 3 }).tooMany, true);
  const r = relatedFrom(owner, 'nope');
  assert.deepEqual([Object.keys(r.related).length, r.notes[0]], [0, 'table nope not found in the schema']);
});

test('names carry variants and adapter aliases', () => {
  const r = relatedFrom(owner, 'T1', { aliases: { t2: ['SecondThing'] } });
  assert.ok(r.related.T2.names.includes('SecondThing'));
  assert.ok(r.related.T2.names.includes('T2'));
});
```

- [ ] **Step 2: Run** `node --test tests/unit/related.test.mjs` — expected FAIL (`relatedFrom` is not exported).

- [ ] **Step 3: Implement `relatedFrom`** per the algorithm block. `via` = one string per step, e.g. `T1 → T2.t1_id` (down), `T2.t1_id → T1` (up), `T3 ⇄ J ⇄ T4` (crossing); exact text is the builder's call.

- [ ] **Step 4: Run** `node --test tests/unit/related.test.mjs` — expected PASS.

- [ ] **Step 5: Commit** `git commit -am "related: depth by 0-1 BFS, hubs, required set"` (add the test file if new hunks are untracked).

---

### Task 3: The `related` command

**Files:**
- Modify: `plugin/scripts/nqt.mjs` (add a `related` entry to `commands`, next to `impact` around line 199)
- Test: `tests/unit/related.test.mjs` (fixture DB tests)

**Interfaces:**
- Consumes: `relatedFrom` (Task 2); `projectContext(args)` and `writeJson(file, data)` in `nqt.mjs`; `readSchema(url, dataDir, ctx)`; `assertLocalDb`.
- Produces:
  - `export async function relatedForProject(ctx, table, { depth } = {}) -> Result & { engine: string | null }` in `related.mjs` — `ctx` is the object `projectContext` returns (`dbUrl`, `dataDir`, `confirmedLocalHosts`, `fm`, `adapter`). It reads the schema, applies the options below and never throws for DB problems.
  - `related.json` = that result. Later tasks read only `required` and `related[t].names`.
  - The `nqt.mjs related` command is a thin wrapper: parse args, call `relatedForProject(projectContext(args), …)`, write `--out`, print, set the exit code.

Behaviour:
- Usage error unless `--table`: `usage: related --project p [--root dir] --table t [--depth n] [--out file.json]`.
- Options: `ctx.fm.graph` (object, may be missing) supplies `depth`, `requiredMax`, `junctionMaxExtraColumns`, `hubs`, `notHubs`; `--depth` overrides. `aliases` = `ctx.adapter?.aliases ?? {}`.
- No `ctx.dbUrl`, or `readSchema` throws → `Result` with `related: {}`, `required: []`, note `schema unavailable (<message>)` (or `no DB settings in project.md`), file still written, exit 0.
- Start not found → exit 1.
- Console, at most 10 lines: header `related to <t> (depth <d>, <engine>): <n> tables, <r> required, <j> junction(s), <h> hub(s)`; `required: name (depth[, junction]) …` (truncate after ~8 names with `… N more in <out>`); `reference only: …` likewise; `cut at depth <d>: …` or `none`; `too many required tables (<r> > <max>): suggest splitting the trace` when `tooMany`; each note on its own line, at most 2.

- [ ] **Step 1: Write the fixture tests** (skip when the DB is not reachable, using the same `load` pattern as `tests/unit/schema.test.mjs`, which reads `readSchema` and calls `t.skip`):

```js
test('school-b (mysql, no FKs): enrollments is a junction; attendance is required, teachers is reference only', async (t) => {
  const s = await load('mysql://school:school@127.0.0.1:53307/school_b', t); if (!s) return;
  const r = relatedFrom(s, 'students');
  assert.equal(r.related.enrollments.junction, true);
  assert.equal(r.related.enrollments.depth, 1);
  assert.equal(r.related.classes.depth, 1);
  assert.equal(r.related.attendance.depth, 2);
  assert.equal(r.related.teachers.required, false);
  assert.deepEqual(r.required.sort(), ['attendance', 'classes', 'enrollments', 'sms_queue']);
});

test('school-a (postgres): attendance reached through the inferred enrollment_ref', async (t) => {
  const s = await load('postgresql://school:school@localhost:55432/school_a', t); if (!s) return;
  const r = relatedFrom(s, 'students');
  assert.ok(r.related.attendance);
  assert.ok(r.related.attendance.sources.includes('naming'));
});
```

Add the file's first line `// nqt-leak-scan: ignore-file  (fictional fixture DB urls)`, as `schema.test.mjs` has. Also add the no-DB tests, which fail until Step 3:

```js
test('relatedForProject: no DB settings or an unreachable/non-local DB gives an empty result with a note', async () => {
  const none = await relatedForProject({ dataDir, fm: {}, adapter: null, confirmedLocalHosts: [] }, 'students');
  assert.deepEqual([none.related, none.required, none.engine], [{}, [], null]);
  assert.match(none.notes[0], /no DB settings/);
  const far = await relatedForProject({ dbUrl: 'postgresql://u:pw@db.staging.internal:5432/x', dataDir, fm: {}, adapter: null, confirmedLocalHosts: [] }, 'students');
  assert.match(far.notes[0], /^schema unavailable \(.*not local/);
});

test('relatedForProject: project.md graph options and --depth override', async (t) => {
  const ctx = { dbUrl: 'mysql://school:school@127.0.0.1:53307/school_b', dataDir, fm: { graph: { depth: 1, hubs: ['classes'] } }, adapter: null, confirmedLocalHosts: [] };
  const r = await relatedForProject(ctx, 'students'); if (r.notes.some((n) => n.startsWith('schema unavailable'))) return t.skip('fixture DB not reachable');
  assert.equal(r.related.attendance, undefined);
  assert.equal(r.related.classes.hub, true);
  assert.ok((await relatedForProject(ctx, 'students', { depth: 2 })).related.attendance);
});
```

- [ ] **Step 2: Run** `node --test tests/unit/related.test.mjs` — expected: the two fixture-schema tests PASS or SKIP (they exercise Task 2 code; if the fixture DBs are up and one fails, fix `related.mjs`, not the test); the `relatedForProject` tests FAIL (not exported).

- [ ] **Step 3: Implement `relatedForProject`** in `related.mjs` and the `related` command in `nqt.mjs` per Behaviour above.

- [ ] **Step 4: Verify the wrapper:** `node plugin/scripts/nqt.mjs related` prints the usage line and exits 1.

- [ ] **Step 5: Run** `npm test` — expected all pass.

- [ ] **Step 6: Commit** `git add -A plugin/scripts tests/unit && git commit -m "related: nqt.mjs command writing related.json"`

---

### Task 4: `check-work` requires every required table

**Files:**
- Modify: `plugin/scripts/lib/workcheck.mjs` (analysis check, next to `unaccounted`)
- Test: `tests/unit/workcheck.test.mjs`

**Interfaces:**
- Consumes: `WORK/trace/related.json` and `WORK/trace/related-*.json` with `required: string[]` and `related[t].names: string[]` (Task 3).
- Produces: problem lines in the analysis step:
  `<table> is a required related table (trace/<file>) but impact.md neither confirms nor rules it out: add it as a place, or under "Checked and rejected" with the reason` — at most 6, then `…and N more required related tables that impact.md does not mention`.

Rules: a table counts as mentioned when its name or any of its `names` appears in `impact.md` as a whole word, case-insensitive (word boundary = not `[A-Za-z0-9_]`). Unparseable file, missing `required`, or empty `required` → no problems from that file.

- [ ] **Step 1: Write the failing tests** using the file's `work({...})` helper and a complete impact.md (all five sections present):

```js
const fullImpact = (extra = '') => [
  '## Change points', '| a `x.ts:1` | must patch |', '## What else this could break', 'none',
  '## Already in the system', 'none', '## Checked and rejected', extra || 'none', '## Not scanned', 'none'].join('\n');
const rel = (required, names = {}) => JSON.stringify({ required,
  related: Object.fromEntries(required.map((t) => [t, { names: names[t] ?? [t] }])) });

test('check-work analysis: a required related table missing from impact.md is reported', () => {
  const r = checkWork(work({ 'trace/impact.md': fullImpact(), 'trace/related.json': rel(['order_items']), 'ba.md': BA_OK }), 'analysis');
  assert.ok(r.problems.some((p) => /order_items is a required related table \(trace\/related\.json\)/.test(p)));
});

test('check-work analysis: a table under Checked and rejected, or named by a code name, is accounted for', () => {
  const a = checkWork(work({ 'trace/impact.md': fullImpact('- order_items: only reads name'), 'trace/related.json': rel(['order_items']), 'ba.md': BA_OK }), 'analysis');
  const b = checkWork(work({ 'trace/impact.md': fullImpact('- OrderItem: only reads name'), 'trace/related.json': rel(['order_items'], { order_items: ['order_items', 'OrderItem'] }), 'ba.md': BA_OK }), 'analysis');
  assert.deepEqual([a.problems, b.problems], [[], []]);
});

test('check-work analysis: whole words only, and no related.json means no check', () => {
  const c = checkWork(work({ 'trace/impact.md': fullImpact('- users: x'), 'trace/related.json': rel(['user']), 'ba.md': BA_OK }), 'analysis');
  assert.ok(c.problems.some((p) => /^user is a required related table/.test(p)));
  const d = checkWork(work({ 'trace/impact.md': fullImpact(), 'trace/related.json': JSON.stringify({ required: [], related: {}, notes: ['schema unavailable (x)'] }), 'ba.md': BA_OK }), 'analysis');
  assert.deepEqual(d.problems, []);
});
```

`BA_OK` = a `ba.md` text that passes the existing analysis checks (`Screen design needed: no`, `Ticket kind: change`, `Fast path: not eligible`); take it from the existing analysis test in the same file.

- [ ] **Step 2: Run** `node --test tests/unit/workcheck.test.mjs` — expected FAIL on the new tests.

- [ ] **Step 3: Implement `missingRequired(work, impact) -> string[]`** in `workcheck.mjs` and push its lines inside `CHECKS.analysis` after `unaccounted`.

- [ ] **Step 4: Run** `npm test` — expected all pass.

- [ ] **Step 5: Commit** `git commit -am "check-work: every required related table is accounted for"`

---

### Task 5: Agents, formats and briefs

**Files:**
- Modify: `plugin/agents/code-tracer.md` (Method step 1 list, step 4, step 8; "Every place the scripts report is accounted for" bullet)
- Modify: `plugin/agents/architect.md` (Inputs paragraph), `plugin/agents/qa.md` (design-mode inputs)
- Modify: `plugin/shared/formats.md` (`project.md` frontmatter block; work-files table)
- Modify: `plugin/scripts/lib/docs.mjs` (`AGENT_FILES` for `code-tracer`, `architect`, `qa`: add `'trace/related.json'`)
- Test: `tests/unit/agents.test.mjs`, `tests/unit/brief.test.mjs` (existing; extend only if a brief test lists rows per agent)

**Interfaces:**
- Consumes: command usage (Task 3), `related.json` fields (Task 3), the check-work message (Task 4).
- Produces: text only.

Content to add (English, matching each file's style):
- code-tracer step 1: `nqt.mjs related --project PROJECT --root "PROJECT_ROOT" --table <t> --out "WORK/trace/related.json"` for each start table (several → `related-<t>.json`); read only its `required` list and those entries, never the whole file.
- code-tracer step 4: each table in `required` is a place in the map or under **Checked and rejected** with a concrete reason (example: "`order_items` only reads `name`; the ticket changes `status`"); `tooMany` → return `split-suggestion` with start points per branch; empty result with `schema unavailable` → say so under **Not scanned**.
- code-tracer accounted-for bullet: add "and every required table from `related` (`check-work` checks it)".
- architect / qa: read `WORK/trace/related.json` when present — architect for cascades, constraints and legacy rows in child tables; qa for which tables need test data.
- formats.md `project.md` block, after `graphify`:
  ```
  graph:                           # related-tables command; all optional
    depth: 3
    requiredMax: 12                # more required tables → the tracer suggests splitting
    junctionMaxExtraColumns: 2
    hubs: []                       # tables never walked through (e.g. users, tenants)
    notHubs: []
  ```
- formats.md work-files table row after `trace/impact.json`:
  `| \`trace/related.json\` | code-tracer (script) | tables linked to a start table: depth, dir, confidence, junction, hub, more, required, names; \`required\` must all be accounted for in impact.md |`

- [ ] **Step 1: Edit the five files** as above.

- [ ] **Step 2: Check the briefs** — `node plugin/scripts/nqt.mjs brief-for code-tracer | grep -n "related"` shows the new row; same for `architect` and `qa`.

- [ ] **Step 3: Run** `npm test` — expected all pass (agents.test checks frontmatter, cited rules and placeholders).

- [ ] **Step 4: Commit** `git commit -am "code-tracer, architect, qa: use the related tables list"`

---

### Task 6: Reader registry (Strategy + Registry)

**Files:**
- Create: `plugin/scripts/lib/registry.mjs`
- Create: `plugin/scripts/lib/readers/catalog-postgres.mjs`, `catalog-mysql.mjs`, `catalog-sqlserver.mjs` (bodies moved from `schema-pg.mjs`, `schema-mysql.mjs`, `schema-mssql.mjs`)
- Delete: `plugin/scripts/lib/schema-pg.mjs`, `schema-mysql.mjs`, `schema-mssql.mjs` (only `schema.mjs` imports them)
- Modify: `plugin/scripts/lib/schema.mjs:1-20` (`readSchema` picks a reader through the registry)
- Test: `tests/unit/registry.test.mjs`

**Interfaces:**
- Produces:
  - Reader contract: `export default { id: string, kind: 'catalog', detect(ctx) -> { applies: boolean, why: string }, read(ctx) -> Promise<raw> }`, `ctx = { dbUrl, dataDir, engine }`; `raw` is exactly what the old `readPg/readMysql/readMssql` returned.
  - `export const READER_KINDS = ['catalog']`
  - `export function validateReader(r, file) -> void` — throws `reader <file>: <what is wrong>` when `id` is not a non-empty string, `kind` not in `READER_KINDS`, or `detect`/`read` not functions.
  - `export async function loadReaders(dir = <lib>/readers) -> Reader[]` — every `.mjs` file, sorted by name, imported with `pathToFileURL` (Windows paths), validated; duplicate `id` throws.
  - `export async function pickReader(kind, ctx, readers?) -> { reader: Reader | null, tried: { id, why }[] }` — first reader of that kind whose `detect(ctx).applies`; a `detect` that throws counts as not applying, with the message as `why`.
- `readSchema(url, dataDir, opts)` keeps its signature and output; no reader → same error text as today: `unsupported DB engine for schema reading: <engine> (text search still works)`.

- [ ] **Step 1: Write the failing tests** in `tests/unit/registry.test.mjs`:

```js
test('loadReaders finds the three catalog readers', async () => {
  const ids = (await loadReaders()).map((r) => r.id);
  assert.deepEqual(ids, ['catalog-mysql', 'catalog-postgres', 'catalog-sqlserver']);
});

test('pickReader chooses by engine', async () => {
  for (const [engine, id] of [['postgres', 'catalog-postgres'], ['mysql', 'catalog-mysql'], ['sqlserver', 'catalog-sqlserver']]) {
    assert.equal((await pickReader('catalog', { engine })).reader.id, id);
  }
  const none = await pickReader('catalog', { engine: 'sqlite' });
  assert.equal(none.reader, null);
  assert.equal(none.tried.length, 3);
});

test('validateReader names the file and the problem', () => {
  assert.throws(() => validateReader({ id: 'x', kind: 'catalog', detect() {} }, 'x.mjs'), /reader x\.mjs: .*read/);
  assert.throws(() => validateReader({ id: 'x', kind: 'nosuch', detect() {}, read() {} }, 'x.mjs'), /reader x\.mjs: .*kind/);
});

test('a reader dropped into a folder is picked up without touching the core', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'catalog-fake.mjs'), "export default { id: 'catalog-fake', kind: 'catalog', detect: (c) => ({ applies: c.engine === 'fake', why: 'fake' }), read: async () => ({ engine: 'fake', columns: [], fks: [], views: [], triggers: [] }) };");
  const readers = await loadReaders(dir);
  assert.equal((await pickReader('catalog', { engine: 'fake' }, readers)).reader.id, 'catalog-fake');
});

test('readSchema keeps its error for an engine with no reader', async () => {
  await assert.rejects(readSchema('sqlite:./x.db', getDataDir()), /unsupported DB engine for schema reading: sqlite/);
});
```

(`tmp` from `tests/helpers/tmp.mjs`; `writeFileSync`, `join` from node.)

- [ ] **Step 2: Run** `node --test tests/unit/registry.test.mjs` — expected FAIL (module not found).

- [ ] **Step 3: Implement** `registry.mjs`, the three reader files (move the query code unchanged; `detect` compares `ctx.engine`), switch `readSchema` to `pickReader('catalog', { dbUrl: url, dataDir, engine })`, delete the old `schema-*.mjs` files.

- [ ] **Step 4: Run** `npm test` — expected all pass, including `schema.test.mjs` and `impact.test.mjs` (fixture-DB tests may skip).

- [ ] **Step 5: Commit** `git add -A plugin/scripts/lib tests/unit/registry.test.mjs && git commit -m "schema: catalog readers behind a registry (Strategy + Registry)"`
