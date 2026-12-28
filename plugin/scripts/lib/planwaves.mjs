// Tasks of a plan that may run side by side. Each task in plan.md may declare:
//   **Needs:** Task 1, Task 2      (code that must exist first; `none` when nothing)
//   **Contract:** provides C1; uses C2   (an interface agreed in the `## Contracts` section)
//   **Files:** `a.ts`, `b.ts`      (every file the task creates or edits)
// A task that only uses a contract does not wait for its provider: both run in the same wave.
// A plan with no `Needs:` line anywhere is an old-style plan: one task after the other, nothing to check.
import { spawnSync } from 'node:child_process';

export const MAX_PARALLEL = 3;
const DB_FILE = /(^|\/)(migrations?|prisma\/migrations)\/|schema\.prisma$|\.sql$|snapshot\.cs$/i;

const lineOf = (block, label) => {
  const m = block.match(new RegExp(`^\\s*(?:[-*]\\s*)?\\**${label}:?\\**:?\\s*(.*)$`, 'im'));
  return m ? m[1].replace(/\*+/g, '').trim() : null;
};

export function parseTasks(plan) {
  const parts = String(plan).split(/^#{2,3}\s+Task\s+(?=\d)/m).slice(1);
  return parts.map((p) => {
    const id = Number(p.match(/^(\d+)/)[1]);
    const title = (p.match(/^\d+[:.]?\s*(.*)$/m) || [, ''])[1].trim();
    const needsLine = lineOf(p, 'Needs');
    const contractLine = lineOf(p, 'Contract');
    const filesLine = lineOf(p, 'Files');
    const needs = needsLine && !/^none$/i.test(needsLine) ? [...needsLine.matchAll(/(\d+)/g)].map((m) => Number(m[1])) : [];
    const provides = [];
    const uses = [];
    if (contractLine) {
      for (const seg of contractLine.split(/[;]/)) {
        const ids = [...seg.matchAll(/\b([A-Z]{1,3}\d+)\b/g)].map((m) => m[1]);
        if (/provid|produc/i.test(seg)) provides.push(...ids);
        else if (/us(e|es)\b|consum/i.test(seg)) uses.push(...ids);
      }
    }
    const files = filesLine ? [...filesLine.matchAll(/`([^`]+)`/g)].map((m) => m[1].replace(/\\/g, '/')) : [];
    return { id, title, declared: needsLine !== null, needs, provides, uses, files, db: files.some((f) => DB_FILE.test(f)) };
  });
}

// The "## Contracts" section: a table `| C1 | GET /api/x | request fields | response fields | Task 2 | Task 4 |`
// (older bullet form `- C1 · text` still counts as a defined contract, without checks).
const SECTION = /^##\s+Contracts\s*$([\s\S]*?)(?=^##\s|\n---\s*$|^###\s+Task|(?![\s\S]))/im;
const ticks = (t) => [...String(t).matchAll(/`([^`]+)`/g)].map((m) => m[1]);

export function parseContracts(plan) {
  const sec = String(plan).match(SECTION);
  if (!sec) return [];
  const out = [];
  for (const l of sec[1].split(/\r?\n/)) {
    const row = l.match(/^\s*\|\s*\**([A-Z]{1,3}\d+)\**\s*\|(.*)$/);
    if (row) {
      const c = row[2].split('|').map((x) => x.trim());
      out.push({ id: row[1], key: (c[0] || '').replace(/`/g, ''), request: ticks(c[1]), response: ticks(c[2]) });
      continue;
    }
    const b = l.match(/^\s*[-*]\s*\**([A-Z]{1,3}\d+)\b/);
    if (b) out.push({ id: b[1], key: '', request: [], response: [] });
  }
  return out;
}

export const contractIds = (plan) => parseContracts(plan).map((c) => c.id);

// What to look for in code for a contract key: `GET /api/a/b/:id` -> `/a/b`; a function name stays as it is.
export function keyNeedle(key) {
  const k = String(key).replace(/^(GET|POST|PUT|PATCH|DELETE)\s+/i, '').trim();
  if (!k.startsWith('/')) return k;
  return k.replace(/^\/api(?=\/)/, '').split(/[:{?]/)[0].replace(/\/$/, '');
}

// After wave n: do the code of the tasks written so far agree with the contracts table?
// { problems, warnings }. A side whose task belongs to a later wave is skipped; a name built at run time cannot be seen.
export function contractCheck({ plan, wave, waves, read }) {
  const problems = [];
  const warnings = [];
  const tasks = parseTasks(plan);
  const waveOf = (id) => waves.findIndex((w) => w.includes(id)) + 1;
  const text = (t) => t.files.map((f) => read(f)).filter((x) => x !== null).join('\n');
  for (const c of parseContracts(plan)) {
    if (!c.key) continue;
    const needle = keyNeedle(c.key);
    const prov = tasks.filter((t) => t.provides.includes(c.id));
    const cons = tasks.filter((t) => t.uses.includes(c.id));
    const touched = [...prov, ...cons].some((t) => waveOf(t.id) === wave);
    if (!touched) continue;
    for (const t of prov.filter((x) => waveOf(x.id) && waveOf(x.id) <= wave)) {
      const code = text(t);
      if (!code.includes(needle)) problems.push(`${c.id}: Task ${t.id} provides "${c.key}" but its files do not contain "${needle}"`);
      const missing = c.response.filter((f) => !code.includes(f));
      if (missing.length) problems.push(`${c.id}: Task ${t.id} does not return ${missing.join(', ')} (named in the contract)`);
    }
    for (const t of cons.filter((x) => waveOf(x.id) && waveOf(x.id) <= wave)) {
      const code = text(t);
      if (!code.includes(needle)) problems.push(`${c.id}: Task ${t.id} uses "${c.key}" but its files do not contain "${needle}"`);
      else if (c.response.length && !c.response.some((f) => code.includes(f))) warnings.push(`${c.id}: Task ${t.id} calls "${c.key}" but reads none of ${c.response.join(', ')}`);
    }
    if (prov.length && !cons.length) warnings.push(`${c.id}: no task uses this contract`);
    if (cons.length && !prov.length) problems.push(`${c.id}: no task provides this contract`);
  }
  return { problems, warnings };
}

// { parallel, waves: [[taskIds]], errors, notes }
export function planWaves(plan, { max = MAX_PARALLEL } = {}) {
  const tasks = parseTasks(plan);
  const errors = [];
  const notes = [];
  if (!tasks.length && /^\s*(?:\*\*)?Needs:/im.test(String(plan))) errors.push('the plan has "Needs:" lines but no task heading was found: write each task as "### Task <n>: <title>"');
  if (errors.length) return { parallel: false, waves: [], errors, notes };
  if (!tasks.length || !tasks.some((t) => t.declared)) return { parallel: false, waves: tasks.map((t) => [t.id]), errors, notes: ['no "Needs:" lines: tasks run one after the other'] };
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const contracts = new Set(contractIds(plan));
  for (const t of tasks) {
    if (!t.declared) errors.push(`Task ${t.id} has no "Needs:" line (write "Needs: none" when it waits for nothing)`);
    if (!t.files.length) errors.push(`Task ${t.id} has no "Files:" line`);
    for (const n of t.needs) if (!byId.has(n)) errors.push(`Task ${t.id} needs Task ${n}, which is not in the plan`);
    if (t.needs.includes(t.id)) errors.push(`Task ${t.id} needs itself`);
  }
  const providers = new Map();
  for (const t of tasks) for (const c of t.provides) providers.set(c, [...(providers.get(c) || []), t.id]);
  for (const t of tasks) {
    for (const c of t.uses) {
      if (!contracts.has(c)) errors.push(`Task ${t.id} uses contract ${c}, which is not in the "## Contracts" section`);
      else if (!providers.has(c)) errors.push(`Task ${t.id} uses contract ${c}, but no task provides it`);
    }
    for (const c of t.provides) if (!contracts.has(c)) errors.push(`Task ${t.id} provides contract ${c}, which is not in the "## Contracts" section`);
  }
  for (const [c, ids] of providers) if (ids.length > 1) errors.push(`contract ${c} is provided by more than one task (${ids.join(', ')})`);

  // levels (topological); a cycle leaves tasks without a level
  const level = new Map();
  let progress = true;
  while (progress) {
    progress = false;
    for (const t of tasks) {
      if (level.has(t.id)) continue;
      const deps = t.needs.filter((n) => byId.has(n) && n !== t.id);
      if (deps.every((n) => level.has(n))) { level.set(t.id, 1 + Math.max(0, ...deps.map((n) => level.get(n)))); progress = true; }
    }
  }
  const stuck = tasks.filter((t) => !level.has(t.id)).map((t) => t.id);
  if (stuck.length) errors.push(`tasks wait for each other in a circle: ${stuck.map((i) => `Task ${i}`).join(', ')}`);

  // two tasks that edit one file need an order between them
  const reach = (from, to, seen = new Set()) => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (byId.get(from)?.needs || []).some((n) => reach(n, to, seen));
  };
  for (let i = 0; i < tasks.length; i++) for (let j = i + 1; j < tasks.length; j++) {
    const a = tasks[i], b = tasks[j];
    const shared = a.files.filter((f) => b.files.includes(f));
    if (shared.length && !reach(a.id, b.id) && !reach(b.id, a.id)) errors.push(`Task ${a.id} and Task ${b.id} both edit ${shared.slice(0, 3).join(', ')} with no order between them (add "Needs: Task ${a.id}" to Task ${b.id})`);
  }
  if (errors.length) return { parallel: false, waves: [], errors, notes };

  const waves = [];
  const maxLevel = Math.max(...level.values());
  for (let l = 1; l <= maxLevel; l++) {
    const here = tasks.filter((t) => level.get(t.id) === l);
    const free = here.filter((t) => !t.db).map((t) => t.id);
    for (let i = 0; i < free.length; i += max) waves.push(free.slice(i, i + max));
    for (const t of here.filter((x) => x.db)) { waves.push([t.id]); notes.push(`Task ${t.id} touches the database: it runs alone`); }
  }
  return { parallel: waves.some((w) => w.length > 1), waves, errors, notes };
}

// Files changed in the working tree (tracked or new), as paths relative to dir.
export function changedFiles(dir) {
  const r = spawnSync('git', ['status', '--porcelain', '-uall'], { cwd: dir, encoding: 'utf8' });
  return r.stdout.split(/\r?\n/).filter(Boolean).map((l) => l.slice(3).replace(/^"|"$/g, '').replace(/.* -> /, ''));
}

// After a wave: every changed file must belong to a task of the wave. { perTask: {id: [files]}, outside: [files] }
export function waveSplit(tasks, waveIds, changed) {
  const wave = tasks.filter((t) => waveIds.includes(t.id));
  const perTask = Object.fromEntries(wave.map((t) => [t.id, changed.filter((f) => t.files.includes(f))]));
  const claimed = new Set(Object.values(perTask).flat());
  return { perTask, outside: changed.filter((f) => !claimed.has(f)) };
}
