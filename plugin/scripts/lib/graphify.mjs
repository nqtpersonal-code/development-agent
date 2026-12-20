import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { listRepos } from './workspace.mjs';

const LLM_ENV = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'DEEPSEEK_API_KEY', 'KIMI_API_KEY', 'MOONSHOT_API_KEY', 'OPENAI_BASE_URL', 'ANTHROPIC_BASE_URL'];

// Bridge to Graphify (third-party, installed separately by the owner). It is required:
// a missing install is reported by doctor/start with the command below.

// PyPI name has two y; the command is still 'graphify'.
export const GRAPHIFY_INSTALL = 'pip install --user graphifyy==0.9.131';
export const GRAPHIFY_HINT = `${GRAPHIFY_INSTALL} (if pip reports an SSL certificate error, add --use-feature=truststore)`;

const works = (cmd) => spawnSync(`${cmd} --version`, { shell: true, encoding: 'utf8', stdio: 'pipe' }).status === 0;

// Where Python itself says console scripts go (user install first, then the main one).
// No shell: python is called with an argv array.
export function pythonScriptDirs() {
  const dirs = [];
  for (const py of ['python', 'python3', 'py']) {
    for (const scheme of ["sysconfig.get_preferred_scheme('user')", "os.name+'_user'", '']) {
      const code = `import sysconfig,os;print(sysconfig.get_path('scripts'${scheme ? ', ' + scheme : ''}))`;
      const r = spawnSync(py, ['-c', code], { encoding: 'utf8', stdio: 'pipe' });
      const d = r.status === 0 ? String(r.stdout).trim().split(/\r?\n/).pop() : '';
      if (d && !dirs.includes(d)) dirs.push(d);
    }
    if (dirs.length) break;
  }
  return dirs;
}

// The command that runs Graphify, or null. Order: env NQT_GRAPHIFY_CMD (an explicit
// override: used as is, never falls through) -> `graphify` on PATH -> the Python
// scripts dirs, where `pip install --user` puts it and PATH often lacks it.
// `dirs` (a list or a function returning one) replaces the Python lookup, for tests.
export function graphifyCommand({ dirs = pythonScriptDirs } = {}) {
  const env = process.env.NQT_GRAPHIFY_CMD;
  if (env) return works(env) ? env : null;
  if (works('graphify')) return 'graphify';
  const exeName = process.platform === 'win32' ? 'graphify.exe' : 'graphify';
  for (const d of typeof dirs === 'function' ? dirs() : dirs) {
    const exe = join(d, exeName);
    if (existsSync(exe) && works(`"${exe}"`)) return `"${exe}"`;
  }
  return null;
}

export function graphifyAvailable() {
  return graphifyCommand() !== null;
}

// Fingerprint of the code a graph was built from: per repo the HEAD commit and the
// uncommitted/untracked file list with the content of each, so a rebuild happens only
// when the code really changed. null when any part has no usable git state: then
// nothing can be compared and the graph is always rebuilt. Not covered: files git ignores, and
// loose files beside the repos of a folder that holds several.
export function codeStamp(projectRoot) {
  const h = createHash('sha256');
  const git = (cwd, args) => spawnSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
  const repos = listRepos(projectRoot);
  for (const r of repos.length ? repos : [{ dir: '.' }]) {
    const cwd = join(projectRoot, r.dir);
    const head = git(cwd, ['rev-parse', 'HEAD']);
    if (head.status !== 0) return null;
    h.update(`repo ${r.dir} ${head.stdout.trim()}\n`);
    const st = git(cwd, ['status', '--porcelain', '-uall', '-z']);
    if (st.status !== 0) return null;
    // "XY path"; a rename or copy is followed by its old path as an entry of its own.
    const parts = st.stdout.split('\0').filter(Boolean);
    const entries = [];
    for (let i = 0; i < parts.length; i++) {
      const xy = parts[i].slice(0, 2);
      entries.push({ xy: /[RC]/.test(xy) ? `${xy} ${parts[++i]} ->` : xy, file: parts[i - (/[RC]/.test(xy) ? 1 : 0)].slice(3) });
    }
    for (const { xy, file } of entries.sort((a, b) => (a.file < b.file ? -1 : 1))) {
      h.update(`${xy} ${file} `);
      try { h.update(createHash('sha256').update(readFileSync(join(cwd, file))).digest('hex')); } catch { h.update('-'); }
      h.update('\n');
    }
  }
  return h.digest('hex');
}

// Builds only when the code changed since the last successful build (outDir/stamp.txt).
// Never throws: a failed build is reported and callers fall back to name search.
export function ensureGraph(projectRoot, outDir, { build = buildGraph } = {}) {
  // The folder is emptied before every build, so it must be the plugin's own.
  if (basename(resolve(outDir)) !== '_graph') throw new Error(`the graph folder must be named _graph, got: ${outDir}`);
  try {
    const stamp = codeStamp(projectRoot);
    const file = join(outDir, 'stamp.txt');
    if (stamp && existsSync(file) && readFileSync(file, 'utf8').trim() === stamp) {
      return { status: 'reused', note: 'code unchanged since the last build' };
    }
    // Drop the old graph and stamp first: a failed or partial build must never leave
    // files that a later run could take for the graph of some other code state.
    rmSync(outDir, { recursive: true, force: true });
    const r = build(projectRoot, outDir);
    if (!r?.ok) { rmSync(outDir, { recursive: true, force: true }); return { status: 'failed', note: r?.note ?? 'build failed' }; }
    mkdirSync(outDir, { recursive: true });
    if (stamp) writeFileSync(file, stamp, 'utf8');
    return { status: 'built', note: r.note ?? 'graph built' };
  } catch (e) {
    try { rmSync(outDir, { recursive: true, force: true }); } catch { /* best effort */ }
    return { status: 'failed', note: `graph build crashed: ${e.message}` };
  }
}

// Builds a code-only graph straight into outDir (outside the project): Graphify
// honours GRAPHIFY_OUT, so nothing is created in the project and a graphify-out/
// the project already has is never touched.
export function buildGraph(projectRoot, outDir) {
  const cmd = graphifyCommand();
  if (!cmd) return { ok: false, outDir, note: `graphify not installed - install it with: ${GRAPHIFY_HINT}` };
  // `update --no-cluster` is the code-only build: no LLM, no network. Keys are still stripped so nothing can be sent out.
  const env = { ...process.env, GRAPHIFY_OUT: resolve(outDir) };
  for (const k of LLM_ENV) delete env[k];
  mkdirSync(outDir, { recursive: true });
  const r = spawnSync(`${cmd} update . --no-cluster`, { shell: true, cwd: projectRoot, encoding: 'utf8', stdio: 'pipe', env });
  const graph = join(outDir, 'graph.json');
  let valid = false;
  try { JSON.parse(readFileSync(graph, 'utf8')); valid = true; } catch { /* missing or not JSON */ }
  if (r.status !== 0 || !valid) return { ok: false, outDir, note: `graphify failed: ${(r.stderr || '').slice(0, 200)}` };
  return { ok: true, outDir, note: 'graph built' };
}

// The graph with its nodes and links as clean lists, or null when there is no usable
// graph.json (missing, not JSON, or another shape): callers then use name search only.
function loadGraph(outDir) {
  try {
    const g = JSON.parse(readFileSync(join(outDir, 'graph.json'), 'utf8'));
    const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
    const nodes = list(g?.nodes);
    return nodes.length ? { nodes, links: list(g.links ?? g.edges) } : null;
  } catch {
    return null;
  }
}

// Real format (graphify 0.9.131, `update . --no-cluster`): networkx node-link,
// { nodes: [{ id, label, source_file, source_location: "L9" }], links: [{ source, target, relation }] }.
// Method labels are bare ('.invoice()' in TypeScript, 'Class.Method()' in C#); the owning
// class is the source of a relation 'method' edge. source_file is relative to the scan root.
const bare = (n) => String(n?.label ?? n?.id ?? '').replace(/\(\)$/, '').replace(/^\./, '');

const fileKey = (f) => {
  const p = String(f ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
  return process.platform === 'win32' ? p.toLowerCase() : p;
};

// Reads the graph once and returns a lookup (symbol, { file }) -> [{ file, symbol }] of its
// callers; null without a usable graph. `symbol` is 'Class.method' or a bare name. With
// `file` (relative to the scan root) only the definition in that file counts, and a file the
// graph does not know gives []; without it, every definition of the name does.
export function graphLookup(outDir) {
  const g = loadGraph(outDir);
  if (!g) return null;
  const nodes = new Map(g.nodes.map((n) => [n.id, n]));
  const classOf = new Map();
  const callsTo = new Map();
  for (const e of g.links) {
    if (!nodes.has(e.source)) continue;
    if (e.relation === 'method') classOf.set(e.target, nodes.get(e.source));
    if (e.relation !== 'calls') continue;
    if (!callsTo.has(e.target)) callsTo.set(e.target, []);
    callsTo.get(e.target).push(nodes.get(e.source));
  }
  // C# method labels already carry the class ('Class.Method()'); TypeScript ones do not.
  const qualified = (n) => (classOf.has(n.id) && !bare(n).includes('.') ? `${bare(classOf.get(n.id))}.${bare(n)}` : bare(n));
  const idsBySymbol = new Map();
  for (const n of nodes.values()) {
    for (const name of new Set([qualified(n), bare(n).split('.').pop()])) {
      if (!idsBySymbol.has(name)) idsBySymbol.set(name, new Set());
      idsBySymbol.get(name).add(n.id);
    }
  }
  return (symbol, { file } = {}) => {
    const out = new Map();
    let ids = [...(idsBySymbol.get(symbol) ?? [])];
    if (file !== undefined) {
      ids = ids.filter((id) => fileKey(nodes.get(id).source_file) === fileKey(file));
      const exact = ids.filter((id) => qualified(nodes.get(id)) === symbol);
      if (exact.length) ids = exact;
    }
    for (const id of ids) {
      for (const n of callsTo.get(id) ?? []) {
        const r = { file: String(n.source_file ?? ''), symbol: qualified(n) };
        out.set(`${r.file}|${r.symbol}`, r);
      }
    }
    return [...out.values()];
  };
}

// Returns symbols that call `symbol`; [] when there is no usable graph.
export function callersFromGraph(outDir, symbol, opts) {
  return graphLookup(outDir)?.(symbol, opts) ?? [];
}

// Project files that `file` imports (path relative to the scan root); packages are left out.
export function importsFromGraph(outDir, file) {
  const g = loadGraph(outDir);
  if (!g) return [];
  const nodes = new Map(g.nodes.map((n) => [n.id, n]));
  const out = [];
  for (const e of g.links) {
    if (e.relation !== 'imports_from' || e.source_file !== file || String(e.target).startsWith('ref_')) continue;
    const t = nodes.get(e.target)?.source_file;
    if (t && t !== file && !out.includes(t)) out.push(t);
  }
  return out;
}
