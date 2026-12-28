import { existsSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { nameVariants } from './names.mjs';
import { searchCode } from './search.mjs';
import { relatedTables } from './schema.mjs';
import { extractRoutes, extractApiCalls, linkCalls } from './routes.mjs';
import { readText } from './files.mjs';
import { checkAssumptions } from './assumptions.mjs';
import { walkCallers, screenMap, loadFiles, cutLine, BLIND_SPOTS } from './trace.mjs';
import { tsReferences } from './tsrefs.mjs';
import { dbObjectsUsing } from './dbobjects.mjs';
import { efMappings, efNamesForTable, efNamesForColumn } from './efcore.mjs';

const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const DYNAMIC_SQL = /\$queryRawUnsafe|\$executeRawUnsafe|\b(?:FROM|JOIN|UPDATE|INTO)\s*['"`]\s*\+|\b(?:FROM|JOIN|UPDATE|INTO)\s+['"`]?\s*\$\{|\+\s*table\s*\+|\.raw\(\s*[A-Za-z_$]/i;
const JOB_HINT = /@Cron\b|\bcron\b|schedule|\bworker\b|\bqueue\b|consumer|\.job\.|jobs[\\/]/i;
const RANK = { 'confirmed-uses-column': 3, 'related-via-table': 2, suspected: 1 };

const posix = (p) => p.split(sep).join('/');

export function analyzeImpact({ start, schema, projectRoot, components, adapter = {}, maxDepth = 3, graphCallers, typescript = true }) {
  const failed = checkAssumptions(adapter, projectRoot).filter((a) => !a.ok);
  if (failed.length) {
    return { start, places: [], routes: [], unscanned: [], notes: failed.map((a) => `adapter-assumption-failed: ${a.id}`) };
  }
  const table = schema?.tables.find((t) => t.name === start.table);
  if (schema && start.column && table && !table.columns.some((c) => c.name === start.column)) {
    return {
      start, places: [], routes: [], unscanned: [],
      notes: [`column ${start.table}.${start.column} not found in the schema (columns: ${table.columns.map((c) => c.name).join(', ')})`],
    };
  }
  const comps = components.map((c) => ({ ...c, abs: join(projectRoot, c.root) }));
  const present = comps.filter((c) => existsSync(c.abs));
  const unscanned = comps.filter((c) => !existsSync(c.abs)).map((c) => c.name);
  const be = present.filter((c) => c.kind !== 'fe').map((c) => c.abs);
  const fe = present.filter((c) => c.kind === 'fe').map((c) => c.abs);
  const notes = [];
  const places = new Map();
  const jobRe = adapter.jobPatterns?.length ? new RegExp([JOB_HINT.source, ...adapter.jobPatterns].join('|'), 'i') : JOB_HINT;
  const fileOf = (root, file) => posix(relative(projectRoot, join(root, file)));
  const layerOf = (absRoot, file, text) => {
    const comp = present.find((c) => c.abs === absRoot);
    if (/\.(prisma|sql)$/.test(file) || /seed/i.test(file)) return 'db';
    if (jobRe.test(file) || (text && /@Cron\b/.test(text))) return 'job';
    return comp?.kind === 'fe' ? 'fe' : 'be';
  };
  const add = (p) => {
    const cur = places.get(p.file);
    if (!cur) return void places.set(p.file, { ...p, id: `P${places.size + 1}` });
    if (RANK[p.certainty] > RANK[cur.certainty] && cur.certainty !== 'suspected') cur.certainty = p.certainty;
    for (const v of p.via ?? []) if (!cur.via.includes(v)) cur.via.push(v);
    cur.screen ??= p.screen;
  };

  const tableTerms = [...nameVariants(start.table), ...(adapter.aliases?.[start.table] ?? [])];
  const colTerms = start.column ? nameVariants(start.column) : tableTerms;
  // EF Core: entity/DbSet names for the table, property names for the column.
  const ef = efMappings(be);
  tableTerms.push(...efNamesForTable(ef, start.table));
  if (start.column) colTerms.push(...efNamesForColumn(ef, start.table, start.column));
  const roots = present.map((c) => c.abs);

  // 1. Direct users of the column (near a mention of its table/model).
  const direct = searchCode({ roots, terms: colTerms, contextTerms: start.column ? tableTerms : [] });
  const byFile = new Map();
  const hitLines = new Map();
  for (const h of direct.hits) {
    const key = `${h.root}|${h.file}`;
    if (!byFile.has(key)) byFile.set(key, h);
    if (!hitLines.has(key)) hitLines.set(key, []);
    hitLines.get(key).push(h.line);
  }
  // 2. Column mentioned in files that build SQL at runtime, even without the table name.
  const loose = searchCode({ roots, terms: colTerms, fileFilter: DYNAMIC_SQL });
  for (const h of loose.hits) {
    const key = `${h.root}|${h.file}`;
    if (!byFile.has(key)) byFile.set(key, h);
  }
  if (schema && !table) notes.push(`table ${start.table} not found in the schema: check the name or adapter aliases`);
  if (direct.truncated || loose.truncated) notes.push('search hit the result cap: some places may be missing; narrow the start point or add adapter aliases');

  const related = schema ? relatedTables(schema, start.table, maxDepth).map((r) => r.table) : [];
  for (const h of byFile.values()) {
    const abs = join(h.root, h.file);
    const text = readText(abs) ?? '';
    const layer = layerOf(h.root, h.file, text);
    const dynamic = layer !== 'db' && DYNAMIC_SQL.test(text);
    const joins = related.filter((t) => new RegExp(`\\b${t}\\b`).test(text));
    add({
      layer,
      lines: hitLines.get(`${h.root}|${h.file}`) ?? [h.line],
      file: fileOf(h.root, h.file),
      line: h.line,
      root: h.root,
      relFile: h.file,
      via: joins.length ? [`joins ${joins.join(', ')}`] : [],
      certainty: dynamic ? 'suspected' : 'confirmed-uses-column',
      reason: dynamic ? 'column used in SQL built at runtime' : `uses ${h.term}`,
    });
    if (dynamic) notes.push(`dynamic SQL in ${fileOf(h.root, h.file)}: verify by reading the code`);
  }

  // 2b. Database functions, views, triggers and constraints resting on the column, and the code calling them.
  const dbObjects = [];
  const inDb = dbObjectsUsing(schema, start.table, start.column);
  for (const o of inDb.objects) {
    const kind = o.kind.replace(' ', '-');
    add({ layer: 'db', file: `db:${kind}/${o.name}`, line: 0, via: o.through ? [`through ${o.through}`] : [], certainty: 'confirmed-uses-column', reason: `${o.kind} uses ${start.table}${start.column ? '.' + start.column : ''}` });
    // A constraint and a trigger function are run by the database, not called by the code.
    if (o.kind !== 'unique' && o.kind !== 'check' && !o.trigger) dbObjects.push({ kind: o.kind, name: o.name });
  }
  if (inDb.deeper) notes.push(`${inDb.deeper} views built on views were left unread at the depth limit`);
  if (dbObjects.length) {
    for (const h of searchCode({ roots, terms: dbObjects.map((o) => o.name) }).hits) {
      const obj = dbObjects.find((o) => o.name === h.term);
      add({ layer: layerOf(h.root, h.file, readText(join(h.root, h.file))), lines: [h.line], file: fileOf(h.root, h.file), line: h.line, root: h.root, relFile: h.file, via: [`uses ${obj.kind} ${obj.name}`], certainty: 'confirmed-uses-column', reason: `calls database ${obj.kind} ${obj.name}` });
    }
  }

  // 3. Walk callers upward in back-end code until a route is reached.
  const routes = extractRoutes(be, adapter);
  const beFiles = loadFiles(be);
  const seeds = [...places.values()].filter((p) => p.layer !== 'fe' && p.layer !== 'db')
    .flatMap((p) => (p.lines ?? [p.line]).map((line) => ({ abs: join(p.root, p.relFile), line, label: p.file })));
  const relOf = (c) => posix(relative(c.root, c.abs));
  const graphCalls = [];
  const graphPlaces = []; // added last, so they never change what name search found
  const viaGraph = (p) => graphPlaces.push({ ...p, via: ['graph', ...p.via], certainty: 'suspected', reason: 'caller found by the code graph' });
  const tsRefs = typescript ? tsReferences([...be, projectRoot]) : null;
  const reached = walkCallers({
    seeds, beFiles, routes, graphCallers, projectRoot, tsRefs,
    onCaller: (c) => {
      const file = fileOf(c.root, relOf(c));
      const text = beFiles.find((f) => f.abs === c.abs)?.text;
      const from = isAbsolute(c.from) ? posix(relative(projectRoot, c.from)) : c.from;
      if (c.graph) graphCalls.push({ file, name: c.enclosing ?? c.line });
      (c.graph ? viaGraph : add)({ layer: layerOf(c.root, file, text), file, line: c.line, root: c.root, relFile: relOf(c), via: [`calls ${c.fn}() in ${from}`], certainty: 'confirmed-uses-column', reason: `calls ${c.fn}()${c.source ? ` (found by the ${c.source} compiler)` : ''}` });
    },
  });
  if (!routes.length) notes.push('no API routes recognised in back-end code (adapter routePatterns may be needed)');
  const also2 = [...(tsRefs ? ['the TypeScript compiler'] : []), ...(graphCallers ? ['the code graph'] : [])];
  notes.push(also2.length ? `caller-tracing: name-search plus ${also2.join(' and ')}` : 'caller-tracing: name-search (less precise)');

  // 4. Front-end code calling the reached routes, and the screens showing it.
  const calls = [...extractApiCalls(fe, adapter), ...extractApiCalls(be, adapter, { only: /\.(cshtml|razor)$/ })];
  const links = linkCalls([...reached.values()].map((x) => x.route), calls);
  for (const { route, call } of links) {
    const { chain = [], graph } = reached.get(`${route.method} ${route.path}`) ?? {};
    (graph ? viaGraph : add)({ layer: 'fe', file: fileOf(call.root, call.file), line: call.line, root: call.root, relFile: call.file, via: [`${route.method} ${route.path}`, ...chain], certainty: 'confirmed-uses-column', reason: `calls ${route.method} ${route.path}` });
  }
  const namePlaces = new Set(places.keys());
  for (const p of graphPlaces) if (!namePlaces.has(p.file)) add(p);
  // Those places stay as they are, but the caller must not be lost.
  const also = new Set(graphCalls.filter((c) => namePlaces.has(c.file)).map((c) => `${c.file}:${c.name}`));
  if (also.size) notes.push(`code graph: also called from ${[...also].join(', ')}`);
  const graphRoutes = [...reached].filter(([, x]) => x.graph).map(([key]) => key);
  if (graphRoutes.length) notes.push(`code graph: routes reached only through it (verify by reading the code): ${graphRoutes.join(', ')}`);
  const screens = screenMap(fe);
  for (const p of places.values()) {
    if (p.layer !== 'fe') continue;
    const s = screens.get(join(p.root, p.relFile));
    if (s) p.screen = s;
  }

  // Razor Pages are screens themselves.
  for (const { route, graph } of reached.values()) {
    if (route.kind !== 'razor-page') continue;
    const file = fileOf(route.root, route.file);
    const place = places.get(file);
    if (place && !(graph && namePlaces.has(file))) place.screen ??= route.path;
  }

  const out = [...places.values()].map(({ root, relFile, lines, ...p }) => p);
  const cut = reached.cut.map((c) => ({ file: posix(relative(projectRoot, c.abs)), fn: c.fn, line: c.line }));
  const sources = ['name search', ...(tsRefs ? ['TypeScript compiler'] : []), ...(graphCalls.length ? ['code graph'] : [])];
  return { start, places: out, routes: [...reached.keys()], cut, sources, unscanned, notes: [...new Set(notes)] };
}

export function summarizeImpact(impact) {
  const by = (l) => impact.places.filter((p) => p.layer === l).length;
  const lines = [
    `impact of ${impact.start.table}${impact.start.column ? '.' + impact.start.column : ''}: ${impact.places.length} places (screens/fe ${by('fe')}, api/be ${by('be')}, jobs ${by('job')}, db ${by('db')})`,
    `routes reached: ${impact.routes.length ? impact.routes.join(', ') : 'none'}`,
    `suspected (verify by reading code): ${impact.places.filter((p) => p.certainty === 'suspected').map((p) => p.file).join(', ') || 'none'}`,
    `not scanned: ${impact.unscanned.join(', ') || 'nothing'}`,
  ];
  impact.notes.forEach((n, i) => { if (i < 4 || n.startsWith('code graph:')) lines.push(`note: ${n}`); });
  if (impact.cut?.length) lines.push(cutLine(impact.cut));
  if (impact.sources) lines.push(`references from: ${impact.sources.join(', ')}`, BLIND_SPOTS);
  return lines;
}
