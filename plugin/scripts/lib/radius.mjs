import { existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { extractRoutes, extractApiCalls, linkCalls } from './routes.mjs';
import { walkCallers, screenMap, loadFiles } from './trace.mjs';
import { readText } from './files.mjs';

const posix = (p) => p.split(sep).join('/');

// Who depends on one function: its call sites (walking up to route handlers),
// the API routes reached and the screens calling those routes. `graphCallers` (optional,
// see walkCallers) adds callers the name search misses, marked `via: ['graph']`.
export function blastRadius({ file, fn, projectRoot, components, adapter = {}, graphCallers }) {
  const present = components.map((c) => ({ ...c, abs: join(projectRoot, c.root) })).filter((c) => existsSync(c.abs));
  const be = present.filter((c) => c.kind !== 'fe').map((c) => c.abs);
  const fe = present.filter((c) => c.kind === 'fe').map((c) => c.abs);
  const abs = join(projectRoot, file);
  const lines = (readText(abs) ?? '').split(/\r?\n/);
  const defLine = lines.findIndex((l) => new RegExp(`\\b${fn}\\s*(?:=|\\()`).test(l)) + 1;
  if (!defLine) throw new Error(`function ${fn} not found in ${file}`);
  const callers = [];
  const routes = extractRoutes(be, adapter);
  const reached = walkCallers({
    seeds: [{ abs, line: defLine + 1, label: file, fn }].map((s) => ({ ...s })),
    beFiles: loadFiles(be),
    routes,
    graphCallers,
    projectRoot,
    onCaller: (c) => callers.push({ file: posix(relative(projectRoot, c.abs)), line: c.line, enclosing: c.enclosing, calls: c.fn, ...(c.graph ? { via: ['graph'] } : {}) }),
  });
  const links = linkCalls([...reached.values()].map((x) => x.route), extractApiCalls(fe, adapter));
  const screensByFile = screenMap(fe);
  const feFiles = [...new Set(links.map((l) => join(l.call.root, l.call.file)))];
  const screensOf = (list) => [...new Set(list.map((l) => screensByFile.get(join(l.call.root, l.call.file))).filter(Boolean))];
  const graphRoutes = [...reached].filter(([, x]) => x.graph).map(([key]) => key);
  const sure = screensOf(links.filter((l) => !reached.get(`${l.route.method} ${l.route.path}`)?.graph));
  const graphScreens = screensOf(links).filter((x) => !sure.includes(x));
  return {
    fn, file,
    callers,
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
    `radius of ${r.fn}() in ${r.file}: ${r.callers.length} call sites, ${r.routes.length} API routes, ${r.screens.length} screens${r.graphRoutes ? ` (${unconfirmed(r)})` : ''}`,
    `routes: ${r.routes.join(', ') || 'none'}`,
    `screens: ${r.screens.join(', ') || 'none'}`,
    ...r.callers.filter((c) => !graph.includes(c)).slice(0, 6).map((c) => `  called from ${at(c)}`),
    ...(graph.length ? [`found only by the code graph (verify by reading code): ${graph.slice(0, 6).map(at).join(', ')}${graph.length > 6 ? `, … ${graph.length - 6} more` : ''}${r.graphRoutes ? `; routes ${r.graphRoutes.join(', ')}` : ''}`] : []),
  ];
}
