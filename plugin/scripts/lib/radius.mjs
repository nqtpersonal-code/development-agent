import { existsSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { extractRoutes, extractApiCalls, linkCalls } from './routes.mjs';
import { walkCallers, screenMap, loadFiles, cutLine, BLIND_SPOTS } from './trace.mjs';
import { tsReferences } from './tsrefs.mjs';
import { enclosingFunction } from './routes.mjs';
import { readText } from './files.mjs';

const posix = (p) => p.split(sep).join('/');

const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Where a property or an enum member (`Container.Name`, declared in `abs`) is used: by the
// compiler when it can, and by `.Name` in files that mention the container.
function memberSites(abs, container, name, beFiles, tsRefs) {
  const text = readText(abs) ?? '';
  if (!new RegExp(`\\b${esc(container)}\\b`).test(text) || !new RegExp(`\\b${esc(name)}\\b`).test(text)) throw new Error(`${container}.${name} not found in the file`);
  const use = new RegExp(`\\.${esc(name)}\\b`);
  const mention = new RegExp(`\\b${esc(container)}\\b`);
  const sites = new Map();
  for (const f of beFiles) {
    if (!mention.test(f.text)) continue;
    f.text.split(/\r?\n/).forEach((l, i) => { if (use.test(l)) sites.set(`${resolve(f.abs)}:${i + 1}`, { root: f.root, abs: f.abs, line: i + 1 }); });
  }
  for (const ref of tsRefs?.references(abs, name, container) ?? []) {
    const f = beFiles.find((x) => resolve(x.abs).toLowerCase() === ref.file.toLowerCase());
    const id = f && `${resolve(f.abs)}:${ref.line}`;
    if (f && !sites.has(id)) sites.set(id, { root: f.root, abs: f.abs, line: ref.line, source: 'typescript' });
  }
  return [...sites.values()].map((s) => ({ ...s, enclosing: enclosingFunction(beFiles.find((f) => f.abs === s.abs).text, s.line) }));
}

// Who depends on one function, or one property or enum member (`member: 'Container.Name'`,
// `file`: where it is declared): the use sites (walking up to route handlers), the API routes
// reached and the screens calling those routes. `graphCallers` (optional, see walkCallers)
// adds callers the name search misses, marked `via: ['graph']`; the TypeScript compiler,
// when the project has it, adds its own, marked `via: ['typescript']`.
export function blastRadius({ file, fn, member, projectRoot, components, adapter = {}, graphCallers, typescript = true }) {
  const present = components.map((c) => ({ ...c, abs: join(projectRoot, c.root) })).filter((c) => existsSync(c.abs));
  const be = present.filter((c) => c.kind !== 'fe').map((c) => c.abs);
  const fe = present.filter((c) => c.kind === 'fe').map((c) => c.abs);
  const abs = join(projectRoot, file);
  const beFiles = loadFiles(be);
  const tsRefs = typescript ? tsReferences([...be, projectRoot]) : null;
  const callers = [];
  const record = (c) => callers.push({ file: posix(relative(projectRoot, c.abs)), line: c.line, enclosing: c.enclosing, calls: c.fn, ...(c.graph ? { via: ['graph'] } : c.source ? { via: [c.source] } : {}) });
  let seeds;
  if (member) {
    const [container, name] = String(member).split('.');
    if (!container || !name) throw new Error('member must be Container.Name');
    const sites = memberSites(abs, container, name, beFiles, tsRefs);
    for (const s of sites) record({ ...s, fn: member });
    seeds = sites.map((s) => ({ abs: s.abs, line: s.line, label: posix(relative(projectRoot, s.abs)) }));
  } else {
    const lines = (readText(abs) ?? '').split(/\r?\n/);
    const defLine = lines.findIndex((l) => new RegExp(`\\b${fn}\\s*(?:=|\\()`).test(l)) + 1;
    if (!defLine) throw new Error(`function ${fn} not found in ${file}`);
    seeds = [{ abs, line: defLine + 1, label: file, fn }];
  }
  const routes = extractRoutes(be, adapter);
  const reached = walkCallers({ seeds, beFiles, routes, graphCallers, projectRoot, tsRefs, onCaller: record });
  const links = linkCalls([...reached.values()].map((x) => x.route), extractApiCalls(fe, adapter));
  const screensByFile = screenMap(fe);
  const feFiles = [...new Set(links.map((l) => join(l.call.root, l.call.file)))];
  const screensOf = (list) => [...new Set(list.map((l) => screensByFile.get(join(l.call.root, l.call.file))).filter(Boolean))];
  const graphRoutes = [...reached].filter(([, x]) => x.graph).map(([key]) => key);
  const sure = screensOf(links.filter((l) => !reached.get(`${l.route.method} ${l.route.path}`)?.graph));
  const graphScreens = screensOf(links).filter((x) => !sure.includes(x));
  return {
    fn: fn ?? member, file,
    ...(member ? { member } : {}),
    callers,
    cut: reached.cut.map((c) => ({ file: posix(relative(projectRoot, c.abs)), fn: c.fn, line: c.line })),
    sources: ['name search', ...(tsRefs ? ['TypeScript compiler'] : []), ...(callers.some((c) => c.via?.includes('graph')) ? ['code graph'] : [])],
    routes: [...reached.keys()],
    feFiles: feFiles.map((f) => posix(relative(projectRoot, f))),
    screens: screensOf(links),
    ...(graphRoutes.length ? { graphRoutes, graphScreens } : {}),
  };
}

// How many of the routes and screens rest on the code graph alone; '' when none do.
export const unconfirmed = (r) => (r.graphRoutes ? `unconfirmed, from the code graph only: ${r.graphRoutes.length} API routes, ${r.graphScreens.length} screens` : '');

export function summarizeRadius(r) {
  const graph = r.callers.filter((c) => c.via?.includes('graph'));
  const at = (c) => `${c.file}:${c.line}${c.enclosing ? ` (${c.enclosing})` : ''}`;
  return [
    `radius of ${r.fn}${r.member ? '' : '()'} in ${r.file}: ${r.callers.length} call sites, ${r.routes.length} API routes, ${r.screens.length} screens${r.graphRoutes ? ` (${unconfirmed(r)})` : ''}`,
    `routes: ${r.routes.join(', ') || 'none'}`,
    `screens: ${r.screens.join(', ') || 'none'}`,
    ...r.callers.filter((c) => !graph.includes(c)).slice(0, 6).map((c) => `  called from ${at(c)}`),
    ...(graph.length ? [`found only by the code graph (verify by reading code): ${graph.slice(0, 6).map(at).join(', ')}${graph.length > 6 ? `, … ${graph.length - 6} more` : ''}${r.graphRoutes ? `; routes ${r.graphRoutes.join(', ')}` : ''}`] : []),
    ...(r.cut?.length ? [cutLine(r.cut)] : []),
    ...(r.sources ? [`references from: ${r.sources.join(', ')}`, BLIND_SPOTS] : []),
  ];
}
