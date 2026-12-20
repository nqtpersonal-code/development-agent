import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, readdirSync, cpSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { listRepos } from './workspace.mjs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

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
    for (const scheme of ["os.name+'_user'", '']) {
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
// nothing can be compared and the graph is always rebuilt.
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
    for (const entry of st.stdout.split('\0').filter(Boolean).sort()) {
      const file = entry.slice(3);
      h.update(`${entry.slice(0, 2)} ${file} `);
      try { h.update(createHash('sha256').update(readFileSync(join(cwd, file))).digest('hex')); } catch { h.update('-'); }
      h.update('\n');
    }
  }
  return h.digest('hex');
}

// Builds only when the code changed since the last successful build (outDir/stamp.txt).
// Never throws: a failed build is reported and callers fall back to name search.
export function ensureGraph(projectRoot, outDir, { build = buildGraph } = {}) {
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

// Builds a code-only graph and keeps the output outside the project repo.
// Graphify writes graphify-out/ in the project; it is moved to outDir and the
// folder name is added to .git/info/exclude (never .gitignore).
export function buildGraph(projectRoot, outDir) {
  const cmd = graphifyCommand();
  if (!cmd) return { ok: false, outDir, note: `graphify not installed - install it with: ${GRAPHIFY_HINT}` };
  // `update --no-cluster` is the code-only build: no LLM, no network. Keys are still stripped so nothing can be sent out.
  const env = { ...process.env };
  for (const k of LLM_ENV) delete env[k];
  const produced = join(projectRoot, 'graphify-out');
  const existedBefore = existsSync(produced);
  const r = spawnSync(`${cmd} update . --no-cluster`, { shell: true, cwd: projectRoot, encoding: 'utf8', stdio: 'pipe', env });
  if (r.status !== 0 || !existsSync(produced)) {
    if (!existedBefore) rmSync(produced, { recursive: true, force: true });
    return { ok: false, outDir, note: `graphify failed: ${(r.stderr || '').slice(0, 200)}${existedBefore ? ' (graphify-out/ existed before this run and was left alone)' : ''}` };
  }
  mkdirSync(outDir, { recursive: true });
  for (const f of readdirSync(produced)) cpSync(join(produced, f), join(outDir, f), { recursive: true });
  if (!existedBefore) rmSync(produced, { recursive: true, force: true });
  const exclude = join(projectRoot, '.git', 'info', 'exclude');
  if (existsSync(join(projectRoot, '.git'))) {
    const cur = existsSync(exclude) ? readFileSync(exclude, 'utf8') : '';
    if (!cur.split(/\r?\n/).includes('graphify-out/')) appendFileSync(exclude, `${cur.endsWith('\n') || !cur ? '' : '\n'}graphify-out/\n`);
  }
  return { ok: true, outDir, note: existedBefore ? 'graph built (graphify-out/ existed before this run and was left alone)' : 'graph built' };
}

function loadGraph(outDir) {
  const f = join(outDir, 'graph.json');
  if (!existsSync(f)) return null;
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; }
}

// Real format (graphify 0.9.131, `update . --no-cluster`): networkx node-link,
// { nodes: [{ id, label, source_file, source_location: "L9" }], links: [{ source, target, relation }] }.
// Method labels are bare ('.invoice()' in TypeScript, 'Class.Method()' in C#); the owning
// class is the source of a relation 'method' edge. source_file is relative to the scan root.
const bare = (n) => String(n?.label ?? n?.id ?? '').replace(/\(\)$/, '').replace(/^\./, '');

// Returns symbols that call `symbol` ('Class.method', or a bare name for every definition of it).
export function callersFromGraph(outDir, symbol) {
  const g = loadGraph(outDir);
  if (!g) return [];
  const links = g.links ?? g.edges ?? [];
  const nodes = new Map((g.nodes ?? []).map((n) => [n.id, n]));
  const classOf = new Map();
  for (const e of links) if (e.relation === 'method' && nodes.has(e.source)) classOf.set(e.target, nodes.get(e.source));
  // C# method labels already carry the class ('Class.Method()'); TypeScript ones do not.
  const qualified = (n) => (classOf.has(n.id) && !bare(n).includes('.') ? `${bare(classOf.get(n.id))}.${bare(n)}` : bare(n));
  const last = (n) => bare(n).split('.').pop();
  const targets = new Set([...nodes.values()].filter((n) => qualified(n) === symbol || last(n) === symbol).map((n) => n.id));
  const seen = new Set();
  const out = [];
  for (const e of links) {
    if (e.relation !== 'calls' || !targets.has(e.target) || !nodes.has(e.source)) continue;
    const n = nodes.get(e.source);
    const r = { file: n.source_file ?? '', symbol: qualified(n) };
    const k = `${r.file}|${r.symbol}`;
    if (!seen.has(k)) { seen.add(k); out.push(r); }
  }
  return out;
}

// Project files that `file` imports (path relative to the scan root); packages are left out.
export function importsFromGraph(outDir, file) {
  const g = loadGraph(outDir);
  if (!g) return [];
  const nodes = new Map((g.nodes ?? []).map((n) => [n.id, n]));
  const out = [];
  for (const e of g.links ?? g.edges ?? []) {
    if (e.relation !== 'imports_from' || e.source_file !== file || String(e.target).startsWith('ref_')) continue;
    const t = nodes.get(e.target)?.source_file;
    if (t && t !== file && !out.includes(t)) out.push(t);
  }
  return out;
}
