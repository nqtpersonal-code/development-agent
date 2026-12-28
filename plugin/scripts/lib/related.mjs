// Tables linked to a start table, by depth, from the schema readSchema returns
// (declared FKs plus relations inferred from column names). The result marks the
// tables the code-tracer must account for, so a missed related table is caught
// by check-work instead of by luck.
import { nameVariants } from './names.mjs';
import { readSchema } from './schema.mjs';
import { dbObjectsUsing } from './dbobjects.mjs';
import { parseDbUrl } from './localhost.mjs';

const CONFIDENCE = { fk: 1, naming: 0.5 };
// Columns that do not make a link table an entity of its own.
const AUDIT = new Set(['id', 'createdat', 'updatedat', 'deletedat', 'createdby', 'updatedby']);
const squash = (name) => String(name).toLowerCase().replace(/_/g, '');

// { tables: Map<lowercase name, { name, columns }>, edges: [{ child, childColumn, parent, parentColumn, source, confidence }] }
export function buildGraph(schema) {
  const tables = new Map((schema?.tables ?? []).map((t) => [t.name.toLowerCase(), { name: t.name, columns: (t.columns ?? []).map((c) => c.name) }]));
  const byKey = new Map();
  for (const r of [...(schema?.fks ?? []), ...(schema?.implicit ?? [])]) {
    const child = tables.get(String(r.from.table).toLowerCase());
    const parent = tables.get(String(r.to.table).toLowerCase());
    if (!child || !parent || child === parent) continue;
    const source = r.source === 'fk' ? 'fk' : 'naming';
    const edge = { child: child.name, childColumn: r.from.column, parent: parent.name, parentColumn: r.to.column, source, confidence: CONFIDENCE[source] };
    const key = `${child.name}.${r.from.column}>${parent.name}`.toLowerCase();
    if (!byKey.has(key) || byKey.get(key).confidence < edge.confidence) byKey.set(key, edge);
  }
  return { tables, edges: [...byKey.values()] };
}

// A link table: references two or more different tables and holds almost no data of its own.
export function findJunctions(graph, { maxExtraColumns = 2 } = {}) {
  const out = new Set();
  for (const t of graph.tables.values()) {
    const outgoing = graph.edges.filter((e) => e.child === t.name);
    if (new Set(outgoing.map((e) => e.parent)).size < 2) continue;
    const keys = new Set(outgoing.map((e) => squash(e.childColumn)));
    const data = t.columns.filter((c) => !keys.has(squash(c)) && !AUDIT.has(squash(c)));
    if (data.length <= maxExtraColumns) out.add(t.name);
  }
  return out;
}

const lc = (s) => String(s).toLowerCase();

// Cheapest paths from the start, as a Dijkstra over (table, entered a junction from
// one of its parents, already crossed a junction). Cost = (depth, -weakest
// confidence). A step down into a junction is free, except from the start and once
// the path has crossed a junction already; leaving that junction for another of its
// parents ("crossing") is free and neutral for direction. So tables joined through a
// link table sit at the same depth, but a chain of link tables still pays per hop.
function walk(graph, start, { depth: maxDepth, junctions, hubs, downOnly }) {
  const best = new Map(); // state key -> { table, depth, confidence, steps, entered }
  const queue = [{ table: start, depth: 0, confidence: 1, steps: [], entered: false, crossed: false }];
  const better = (a, b) => !b || a.depth < b.depth || (a.depth === b.depth && a.confidence > b.confidence);
  while (queue.length) {
    queue.sort((a, b) => a.depth - b.depth || b.confidence - a.confidence);
    const cur = queue.shift();
    const key = `${cur.table}|${cur.entered}|${cur.crossed}`;
    if (best.has(key) && !better(cur, best.get(key))) continue;
    best.set(key, cur);
    if (cur.table !== start && hubs.has(cur.table)) continue;
    const next = [];
    for (const e of graph.edges) {
      if (e.parent === cur.table) {
        const junction = junctions.has(e.child);
        next.push({ table: e.child, cost: junction && cur.table !== start && !cur.crossed ? 0 : 1, kind: 'down', entered: junction, crossed: cur.crossed, e });
      }
      if (e.child === cur.table) {
        const crossing = junctions.has(cur.table) && cur.entered;
        if (downOnly && !crossing) continue;
        next.push({ table: e.parent, cost: crossing ? 0 : 1, kind: crossing ? 'cross' : 'up', entered: false, crossed: cur.crossed || crossing, e });
      }
    }
    for (const n of next) {
      if (n.table === start) continue;
      const depth = cur.depth + n.cost;
      if (depth > maxDepth) continue;
      const cand = { table: n.table, depth, confidence: Math.min(cur.confidence, n.e.confidence), steps: [...cur.steps, { kind: n.kind, e: n.e }], entered: n.entered, crossed: n.crossed };
      if (better(cand, best.get(`${n.table}|${n.entered}|${n.crossed}`))) queue.push(cand);
    }
  }
  const out = new Map();
  for (const s of best.values()) if (s.table !== start && better(s, out.get(s.table))) out.set(s.table, s);
  return out;
}

const stepText = ({ kind, e }) => (kind === 'down' ? `${e.parent} → ${e.child}.${e.childColumn}`
  : kind === 'up' ? `${e.child}.${e.childColumn} → ${e.parent}` : `${e.child} ⇄ ${e.parent}`);

function dirOf(steps) {
  const kinds = new Set(steps.map((s) => s.kind).filter((k) => k !== 'cross'));
  return kinds.size === 1 ? [...kinds][0] : 'mixed';
}

export function relatedFrom(schema, start, opts = {}) {
  const { depth = 3, requiredMax = 12, junctionMaxExtraColumns = 2, hubs = [], notHubs = [], aliases = {} } = opts;
  const graph = buildGraph(schema);
  const root = graph.tables.get(lc(start));
  const empty = { start, depth, related: {}, required: [], junctions: [], hubs: [], tooMany: false, notes: [] };
  if (!root) return { ...empty, notes: [`table ${start} not found in the schema`] };
  const junctions = findJunctions(graph, { maxExtraColumns: junctionMaxExtraColumns });
  const degree = new Map();
  for (const e of graph.edges) for (const t of [e.child, e.parent]) degree.set(t, (degree.get(t) ?? 0) + 1);
  const threshold = Math.max(10, Math.ceil(0.15 * graph.tables.size));
  const named = (list) => new Set([].concat(list ?? []).map(lc));
  const forced = named(hubs);
  const freed = named(notHubs);
  const hubSet = new Set([...graph.tables.values()].map((t) => t.name)
    .filter((t) => t !== root.name && !freed.has(lc(t)) && (forced.has(lc(t)) || (degree.get(t) ?? 0) >= threshold)));

  const ctx = { depth, junctions, hubs: hubSet };
  const reached = walk(graph, root.name, { ...ctx, downOnly: false });
  const down = walk(graph, root.name, { ...ctx, downOnly: true });
  const parents = new Set(graph.edges.filter((e) => e.child === root.name).map((e) => e.parent));
  const isRequired = (t) => !hubSet.has(t) && (down.has(t) ? down.get(t).confidence >= 0.5 : parents.has(t) && reached.get(t).confidence >= 0.5);
  const aliasOf = (t) => Object.entries(aliases ?? {}).filter(([k]) => lc(k) === lc(t)).flatMap(([, v]) => [].concat(v));

  const related = {};
  for (const [t, s] of [...reached].sort((a, b) => a[1].depth - b[1].depth || a[0].localeCompare(b[0]))) {
    const neighbours = graph.edges.filter((e) => e.child === t || e.parent === t).map((e) => (e.child === t ? e.parent : e.child));
    related[t] = {
      depth: s.depth,
      dir: dirOf(s.steps),
      confidence: s.confidence,
      sources: [...new Set(s.steps.map((x) => x.e.source))].sort(),
      via: s.steps.map(stepText),
      junction: junctions.has(t),
      hub: hubSet.has(t),
      more: s.depth === depth && neighbours.some((n) => n !== root.name && !reached.has(n)),
      required: isRequired(t),
      names: [...new Set([...nameVariants(t), ...aliasOf(t)])],
    };
  }
  const required = Object.keys(related).filter((t) => related[t].required);
  return {
    ...empty,
    start: root.name,
    related,
    required,
    junctions: Object.keys(related).filter((t) => related[t].junction),
    hubs: Object.keys(related).filter((t) => related[t].hub),
    tooMany: required.length > requiredMax,
  };
}

const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined);

// The command's work, without printing: options from project.md (graph:), the
// schema from the project's local DB. A missing or unreachable DB gives an empty
// result with a note, so the run goes on and the tracer says what was not scanned.
export async function relatedForProject(ctx, table, { depth } = {}) {
  const g = ctx.fm?.graph && typeof ctx.fm.graph === 'object' ? ctx.fm.graph : {};
  const opts = {
    depth: num(depth) ?? num(g.depth),
    requiredMax: num(g.requiredMax),
    junctionMaxExtraColumns: Number.isFinite(Number(g.junctionMaxExtraColumns)) ? Number(g.junctionMaxExtraColumns) : undefined,
    hubs: g.hubs,
    notHubs: g.notHubs,
    aliases: ctx.adapter?.aliases ?? {},
  };
  for (const k of Object.keys(opts)) if (opts[k] === undefined) delete opts[k];
  const engine = ctx.dbUrl ? parseDbUrl(ctx.dbUrl).engine : null;
  const blank = (note) => ({ ...relatedFrom({ tables: [{ name: table }] }, table, opts), engine, notes: [note] });
  if (!ctx.dbUrl) return { ...blank('no DB settings in project.md (dbUrl or dbEnvFile)'), engine: null };
  let schema;
  try {
    schema = await readSchema(ctx.dbUrl, ctx.dataDir, ctx);
  } catch (e) {
    return blank(`schema unavailable (${e.message})`);
  }
  const found = relatedFrom(schema, table, opts);
  return { ...found, dbObjects: dbObjectsUsing(schema, found.start), engine };
}
