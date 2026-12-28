// Database objects that rest on a table or a column: functions and procedures, triggers,
// views (materialized too), views built on those views, and unique and check constraints.
// Business rules often live there, where a search of the code finds nothing.
export const MAX_VIEW_DEPTH = 5;

const esc = (v) => String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentions = (body, name) => new RegExp(`(?<![\\w])\\[?${esc(name)}\\]?(?![\\w])`, 'i').test(body);
const lc = (v) => String(v ?? '').toLowerCase();

// { objects: [{ kind, name, through?, trigger? }], deeper }: `deeper` counts the views left
// unread at the depth limit.
export function dbObjectsUsing(schema, table, column, { maxViewDepth = MAX_VIEW_DEPTH } = {}) {
  const objects = [];
  const readers = [
    ...(schema?.views ?? []).map((o) => ({ ...o, kind: o.materialized ? 'materialized view' : 'view' })),
    ...(schema?.triggers ?? []).map((o) => ({ ...o, kind: 'trigger', table: undefined })),
    ...(schema?.procedures ?? []).map((o) => ({ ...o, kind: 'procedure' })),
  ];
  const seen = new Set();
  const add = (o, extra = {}) => {
    seen.add(`${o.kind}|${o.name}`);
    objects.push({ kind: o.kind, name: o.name, ...(o.trigger ? { trigger: true } : {}), ...extra });
  };
  for (const o of readers) {
    const body = String(o.sql ?? '');
    // A trigger function reads the row (NEW.column) without naming its table.
    const onTable = mentions(body, table) || (o.tables ?? []).some((t) => lc(t) === lc(table));
    if (onTable && (!column || mentions(body, column))) add(o);
  }
  // A view over a found view may rename the column, so naming the view is enough.
  let frontier = objects.filter((o) => o.kind.endsWith('view')).map((o) => o.name);
  let deeper = 0;
  for (let depth = 2; frontier.length; depth++) {
    const next = [];
    for (const o of readers) {
      if (seen.has(`${o.kind}|${o.name}`)) continue;
      const through = frontier.find((v) => mentions(String(o.sql ?? ''), v));
      if (!through) continue;
      if (depth > maxViewDepth) { deeper++; continue; }
      add(o, { through });
      if (o.kind.endsWith('view')) next.push(o.name);
    }
    frontier = next;
  }
  for (const c of schema?.constraints ?? []) {
    if (lc(c.table) !== lc(table) || (column && !mentions(String(c.sql ?? ''), column))) continue;
    objects.push({ kind: c.kind, name: c.name });
  }
  return { objects, deeper };
}

// One line for the command output; '' when nothing rests on the table.
export function objectsLine(table, { objects, deeper }) {
  if (!objects.length) return '';
  const shown = objects.slice(0, 10).map((o) => `${o.kind} ${o.name}${o.through ? ` (through ${o.through})` : ''}`);
  return `database objects resting on ${table} (${objects.length}) — ${shown.join(', ')}${objects.length > 10 ? `, … ${objects.length - 10} more` : ''}${deeper ? `; ${deeper} views deeper than the limit were left unread` : ''}`;
}
