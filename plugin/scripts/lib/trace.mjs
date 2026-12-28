import { basename, join, relative, resolve } from 'node:path';
import { walkFiles, readText } from './files.mjs';
import { enclosingFunction } from './routes.mjs';
import { declares, signatureName } from './signatures.mjs';

export const MAX_CALLER_DEPTH = 4;
export const BLIND_SPOTS = 'cannot see: calls built from strings or reflection, injection by token, events and queues, SQL built at run time, other repositories';

export const cutLine = (cut, depth = MAX_CALLER_DEPTH) => `not opened (depth ${depth}): ${cut.length} branch${cut.length === 1 ? '' : 'es'} — ${cut.slice(0, 6).map((c) => `${c.fn}() ${c.file}:${c.line}`).join(', ')}${cut.length > 6 ? `, … ${cut.length - 6} more` : ''}`;

export function loadFiles(roots) {
  return roots.flatMap((root) => [...walkFiles(root)].map((abs) => ({ root, abs, text: readText(abs) ?? '' })));
}

// Names other files use to reach code in this file: the module name, its
// classes, and the interfaces they implement (C# DI calls through IFoo).
function referenceNames(abs, text) {
  const names = new Set([basename(abs).replace(/\.(ts|tsx|js|jsx|mjs|cjs|cs)$/, '')]);
  for (const m of text.matchAll(/\bclass\s+(\w+)(?:<[^>]*>)?\s*(?::\s*([^{\n]+)|extends\s+\w+\s+implements\s+([^{\n]+)|implements\s+([^{\n]+))?/g)) {
    names.add(m[1]);
    for (const part of (m[2] ?? m[3] ?? m[4] ?? '').split(',')) {
      const n = part.trim().split(/[<\s(]/)[0];
      if (n && /^[A-Z]/.test(n)) names.add(n);
    }
  }
  return [...names];
}

// Call sites of `fn` (defined in `abs`) found by name.
function callSites(abs, fn, beFiles) {
  const refs = referenceNames(abs, readText(abs) ?? '');
  const callRe = new RegExp(`\\b${fn}\\s*(?:<[^>()]*>)?\\(`);
  const out = [];
  for (const f of beFiles) {
    const same = f.abs === abs;
    if (!callRe.test(f.text) || (!same && !refs.some((n) => f.text.includes(n)))) continue;
    f.text.split(/\r?\n/).forEach((l, i) => {
      if (!callRe.test(l) || declares(l, fn)) return;
      out.push({ root: f.root, abs: f.abs, line: i + 1, fn, enclosing: enclosingFunction(f.text, i + 1) });
    });
  }
  return out;
}

// Walks from seed lines up through the functions that call them (by name, in
// files that reference the seed's module, class or interfaces, or in the same
// file) until a route handler is reached. Calls onCaller for every call site.
// `tsRefs` (tsrefs.mjs) adds the references the compiler knows, marked `source: 'typescript'`.
// The returned map also has `cut`: the callers left unopened at the depth limit.
// `graphCallers(symbol, { file }) -> [{ file, symbol }]` (`file`: where the symbol is defined;
// all files relative to projectRoot) is an extra source: once the name search is complete, callers only the graph knows, and what is
// reached through them, are reported with `graph: true`. Name-search results never change.
export function walkCallers({ seeds, beFiles, routes, maxDepth = MAX_CALLER_DEPTH, onCaller = () => {}, graphCallers, projectRoot, tsRefs }) {
  const reached = new Map();
  const files = tsRefs ? new Map(beFiles.map((f) => [pathKey(f.abs), f])) : null;
  const visited = new Set();
  const sites = []; // call sites found by name
  const expanded = []; // per depth, the functions the name search walked up from
  const routeAt = (absFile, line) => routes
    .filter((r) => join(r.root, r.file) === absFile && (r.wholeFile || (r.line <= line && line - r.line <= 60)))
    .sort((x, y) => y.line - x.line)[0];
  let frontier = seeds.map((s) => ({ abs: s.abs, line: s.line, fn: s.fn, chain: [s.label ?? s.abs] }));
  for (let depth = 0; depth < maxDepth && frontier.length; depth++) {
    const next = [];
    expanded[depth] = [];
    for (const node of frontier) {
      const r = routeAt(node.abs, node.line);
      if (r) {
        reached.set(`${r.method} ${r.path}`, { route: r, chain: node.chain });
        continue;
      }
      const fn = node.fn ?? enclosingFunction(readText(node.abs) ?? '', node.line);
      if (!fn || visited.has(`${node.abs}|${fn}`)) continue;
      visited.add(`${node.abs}|${fn}`);
      expanded[depth].push({ ...node, fn });
      const found = callSites(node.abs, fn, beFiles);
      for (const ref of tsRefs?.references(node.abs, fn) ?? []) {
        const f = files.get(pathKey(ref.file));
        if (!f || found.some((s) => s.abs === f.abs && s.line === ref.line) || declares(f.text.split(/\r?\n/)[ref.line - 1] ?? '', fn)) continue;
        found.push({ root: f.root, abs: f.abs, line: ref.line, fn, enclosing: enclosingFunction(f.text, ref.line), source: 'typescript' });
      }
      for (const site of found) {
        sites.push(site);
        onCaller({ ...site, from: node.chain.at(-1) });
        next.push({ abs: site.abs, line: site.line, chain: [...node.chain, site.abs] });
      }
    }
    frontier = next;
  }
  const cut = new Map();
  for (const node of frontier) {
    const r = routeAt(node.abs, node.line);
    if (r) {
      if (!reached.has(`${r.method} ${r.path}`)) reached.set(`${r.method} ${r.path}`, { route: r, chain: node.chain });
      continue;
    }
    const fn = node.fn ?? enclosingFunction(readText(node.abs) ?? '', node.line);
    if (fn && !visited.has(`${node.abs}|${fn}`)) cut.set(`${node.abs}|${fn}`, { abs: node.abs, fn, line: node.line });
  }
  reached.cut = [...cut.values()];
  if (graphCallers) walkGraph({ expanded, sites, reached, routeAt, beFiles, maxDepth, onCaller, graphCallers, projectRoot });
  return reached;
}

// Second pass of walkCallers, run after the name search so it can only add: at each depth
// it asks the graph about the functions the name search walked, and walks graph-only
// callers further up by name and by graph.
function walkGraph({ expanded, sites, reached, routeAt, beFiles, maxDepth, onCaller, graphCallers, projectRoot }) {
  const files = new Map(beFiles.map((f) => [pathKey(f.abs), f]));
  const known = [...sites];
  const visited = new Set();
  const isKnown = (abs, at) => known.some((s) => s.abs === abs && (at.method ? s.line >= at.start && s.line <= at.end : !s.enclosing));
  let frontier = [];
  for (let depth = 0; depth < maxDepth; depth++) {
    const next = [];
    const report = (site, node) => {
      known.push(site);
      onCaller({ ...site, from: node.chain.at(-1), graph: true });
    };
    const nodes = [...(expanded[depth] ?? []).map((n) => ({ ...n, byName: true })), ...frontier];
    for (const node of nodes) {
      const r = node.byName ? null : routeAt(node.abs, node.line);
      if (r) {
        const key = `${r.method} ${r.path}`;
        if (!reached.has(key)) reached.set(key, { route: r, chain: node.chain, graph: true });
        continue;
      }
      const text = files.get(pathKey(node.abs))?.text ?? readText(node.abs) ?? '';
      const fn = node.fn ?? enclosingFunction(text, node.line);
      if (!fn || visited.has(`${node.abs}|${fn}`)) continue;
      visited.add(`${node.abs}|${fn}`);
      if (!node.byName) {
        for (const site of callSites(node.abs, fn, beFiles)) {
          if (!known.some((s) => s.abs === site.abs && s.line === site.line)) report(site, node);
          next.push({ abs: site.abs, line: site.line, chain: [...node.chain, site.abs] });
        }
      }
      for (const { symbol, abs } of graphSymbols(node.abs, text, node.line, fn, beFiles)) {
        for (const c of graphCallers(symbol, { file: relative(projectRoot, abs).replace(/\\/g, '/') })) {
          const f = c?.file ? files.get(pathKey(resolve(projectRoot, String(c.file).replace(/\\/g, '/')))) : null;
          const at = f && locate(f, String(c.symbol ?? ''), fn);
          if (!at || (f.abs === node.abs && at.method === fn)) continue;
          if (!isKnown(f.abs, at)) report({ root: f.root, abs: f.abs, line: at.line, fn, enclosing: at.method }, node);
          next.push({ abs: f.abs, line: at.line, fn: at.method ?? undefined, chain: [...node.chain, f.abs] });
        }
      }
    }
    frontier = next;
  }
}

// One key per file whatever the separators, and the letter case on Windows.
const pathKey = (p) => {
  const abs = resolve(p).replace(/\\/g, '/');
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
};

const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const CLASS_LINE = /^\s*(?:(?:export|default|declare|abstract|public|private|protected|internal|static|sealed|partial)\s+)*class\s+(\w+)/;

// Last line (1-based) of the braces block that starts at or after `start`; `start` when
// the declaration has no block.
function blockEnd(lines, start) {
  let depth = 0;
  let opened = false;
  for (let i = start - 1; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === '{') { depth++; opened = true; } else if (ch === '}') depth--;
    }
    if (opened && depth <= 0) return i + 1;
    if (!opened && /;\s*$/.test(lines[i])) return i + 1;
  }
  return opened ? lines.length : start;
}

// What to ask the graph for `fn` at `line` of `abs`: its name as defined in this file, with
// its class when it has one, and the same method on the base class and interfaces (a call
// through an injected interface is recorded on the interface). A base type counts only when
// exactly one scanned file declares it; a generic one (IRepo<Patient>) is shared by every
// entity, so only when it is declared in this very file.
function graphSymbols(abs, text, line, fn, beFiles) {
  const lines = text.split(/\r?\n/);
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    const m = CLASS_LINE.exec(lines[i]);
    if (!m || blockEnd(lines, i + 1) < line) continue;
    let head = lines.slice(i, i + 10).join(' ').split('{')[0].slice(m[0].length);
    // '#' stands for removed type arguments.
    for (let prev = ''; prev !== head;) { prev = head; head = head.replace(/<[^<>]*>/g, '#').replace(/\([^()]*\)/g, ''); }
    const out = [{ symbol: `${m[1]}.${fn}`, abs }];
    for (const part of head.split(/\bwhere\b/)[0].split(/\bextends\b|\bimplements\b|[:,]/).slice(1)) {
      const base = /^(?:\w+\.)*(\w+)\s*(#?)$/.exec(part.trim());
      if (!base) continue;
      const decl = new RegExp(`^\\s*(?:\\w+\\s+)*(?:class|interface)\\s+${base[1]}\\b`, 'm');
      const at = beFiles.filter((f) => decl.test(f.text));
      if (at.length === 1 && (!base[2] || at[0].abs === abs)) out.push({ symbol: `${base[1]}.${fn}`, abs: at[0].abs });
    }
    return out;
  }
  return [{ symbol: fn, abs }];
}

// Where a graph symbol ('Class.method', a bare function, or the file itself for top-level
// code) is in the file as it is now: the line inside it that mentions `callee`, else its
// declaration. null when it is no longer there (the graph is older than the code).
function locate(file, symbol, callee) {
  const lines = file.text.split(/\r?\n/);
  const mention = new RegExp(`\\b${esc(callee)}\\b`);
  if (symbol.toLowerCase() === basename(file.abs).toLowerCase()) {
    const i = lines.findIndex((l) => mention.test(l) && !/^\s*(?:import|using)\b/.test(l));
    return { method: null, line: i + 1 || 1 };
  }
  const parts = symbol.split('.');
  const method = parts.pop();
  if (!/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(method)) return null;
  const cls = parts.pop();
  const from = cls ? lines.findIndex((l) => CLASS_LINE.exec(l)?.[1] === cls) : -1;
  const first = from + 1 || 1;
  const last = from >= 0 ? blockEnd(lines, first) : lines.length;
  const find = (test) => {
    for (let n = first; n <= last; n++) if (test(lines[n - 1])) return n;
    return 0;
  };
  const name = `(?<![\\w$])${esc(method)}(?![\\w$])`;
  // The last two: a signature over several lines, or a function kept in a field; then any mention.
  const multi = new RegExp(`^\\s*(?:\\w+\\s+)*${name}\\s*(?:\\([^)]*$|(?::[^=]+)?=)`);
  const start = find((l) => declares(l, method)) || find((l) => signatureName(l) === method) || find((l) => multi.test(l)) || find((l) => new RegExp(name).test(l));
  if (!start) return null;
  const end = Math.min(blockEnd(lines, start), last);
  let line = start;
  for (let n = start + 1; n <= end; n++) if (mention.test(lines[n - 1])) { line = n; break; }
  return { method, line, start, end };
}

// Maps page component files to router paths: react-router <Route path element>,
// { path, element/component } objects (Angular routes included).
export function screenMap(feRoots) {
  const compPath = new Map();
  const files = feRoots.flatMap((root) => [...walkFiles(root)].filter((p) => /\.(tsx|jsx|ts|js|vue)$/.test(p)));
  for (const abs of files) {
    const text = readText(abs) ?? '';
    for (const m of text.matchAll(/path\s*[=:]\s*["'`]([^"'`]*)["'`][^>\n]*?(?:element\s*[=:]\s*\{?\s*<\s*|component\s*[=:]\s*\{?\s*)([A-Z]\w*)/g)) {
      compPath.set(m[2], m[1].startsWith('/') ? m[1] : `/${m[1]}`);
    }
  }
  const out = new Map();
  for (const abs of files) {
    const text = readText(abs) ?? '';
    const names = [
      /export\s+default\s+function\s+([A-Z]\w*)/.exec(text)?.[1],
      ...[...text.matchAll(/export\s+class\s+([A-Z]\w*)/g)].map((m) => m[1]),
      basename(abs).replace(/\.\w+$/, ''),
    ].filter(Boolean);
    const hit = names.find((n) => compPath.has(n));
    if (hit) out.set(abs, compPath.get(hit));
  }
  return out;
}
