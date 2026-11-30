// Tables linked to a start table, by depth, from the schema readSchema returns
// (declared FKs plus relations inferred from column names). The result marks the
// tables the code-tracer must account for, so a missed related table is caught
// by check-work instead of by luck.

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
