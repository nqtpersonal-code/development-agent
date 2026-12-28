// What a change changes, removes or renames that other code may use (functions, exports, constants,
// translation keys, columns, routes, enum values), and every use of it outside the changed lines,
// searched in every spelling. The reviewer judges each use: compatible, broken, or not sure.
import { spawnSync } from 'node:child_process';
import { nameVariants } from './names.mjs';
import { searchCode, searchRef } from './search.mjs';

// Per file: removed lines and added lines (with their new line numbers).
function parseDiff(diffText) {
  const files = [];
  let cur = null;
  let newLine = 0;
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    // A file starts at its "diff --git" line, so a deleted file (+++ /dev/null) is a file too.
    const start = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (start) { cur = { file: start[2], removed: [], added: [] }; files.push(cur); continue; }
    const head = /^\+\+\+ b\/(.+)$/.exec(line);
    if (head) { if (!cur) { cur = { file: head[1], removed: [], added: [] }; files.push(cur); } else cur.file = head[1]; continue; }
    if (/^(?:--- |\+\+\+ \/dev\/null)/.test(line)) continue;
    if (!cur) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) { newLine = Number(hunk[1]); continue; }
    if (line.startsWith('-')) cur.removed.push(line.slice(1));
    else if (line.startsWith('+')) { cur.added.push({ n: newLine, text: line.slice(1) }); newLine += 1; }
    else if (line.startsWith(' ')) newLine += 1;
  }
  return files;
}

const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'new', 'await', 'typeof']);
// A declaration on one line: { name, kind } or null.
function declaration(text) {
  let m = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*(?:<[^()]*>)?\s*\(/.exec(text)
    ?? /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:<[^()]*>\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/.exec(text)
    ?? /^\s*(?:public|private|protected|internal)\s+(?:static\s+|virtual\s+|override\s+|async\s+)*[\w<>[\],?.]+\s+([A-Z]\w*)\s*(?:<[^()]*>)?\s*\(/.exec(text);
  if (m) return { name: m[1], kind: 'function' };
  m = /^\s*(?:public\s+|private\s+|protected\s+|static\s+|async\s+)*([A-Za-z_]\w*)\s*(?:<[^()]*>)?\s*\([^)]*\)\s*(?::\s*[^{=]+)?\{\s*$/.exec(text);
  if (m && !KEYWORDS.has(m[1])) return { name: m[1], kind: 'function' };
  m = /^\s*export\s+(?:const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/.exec(text);
  if (m) return { name: m[1], kind: /^[A-Z][A-Z0-9_]+$/.test(m[1]) ? 'constant' : 'export' };
  return null;
}

const routesIn = (text) => [...text.matchAll(/@(?:Get|Post|Put|Patch|Delete|All)\(\s*['"]([^'"]+)['"]|\b(?:router|app)\.(?:get|post|put|patch|delete|all)\(\s*['"]([^'"]+)['"]|\bpath\s*:\s*['"]([^'"]+)['"]|\[(?:Http(?:Get|Post|Put|Patch|Delete)|Route)\(\s*"([^"]+)"/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);
const keyIn = (text) => /^\s*"([\w-]+(?:\.[\w-]+)*)"\s*:\s*"/.exec(text)?.[1] ?? null;
const enumIn = (text) => /^\s*([A-Z][A-Z0-9_]+)\s*=\s*['"\d]/.exec(text)?.[1] ?? null;
const norm = (s) => s.replace(/\s+/g, ' ').trim();

export function changedNames(diffText) {
  const out = [];
  const add = (name, kind, change, file) => { if (name && !out.some((o) => o.name === name && o.kind === kind)) out.push({ name, kind, change, file }); };
  for (const f of parseDiff(diffText)) {
    const added = f.added.map((a) => a.text);
    // Declarations
    const gone = f.removed.map((t) => ({ t, d: declaration(t) })).filter((x) => x.d);
    const came = added.map((t) => ({ t, d: declaration(t) })).filter((x) => x.d);
    const newNames = came.filter((c) => !gone.some((g) => g.d.name === c.d.name));
    for (const g of gone) {
      const same = came.find((c) => c.d.name === g.d.name);
      if (same) { if (norm(same.t) !== norm(g.t)) add(g.d.name, g.d.kind, 'changed', f.file); continue; }
      const twin = newNames.find((c) => c.d.kind === g.d.kind);
      if (twin) { newNames.splice(newNames.indexOf(twin), 1); add(g.d.name, g.d.kind, 'renamed', f.file); } else add(g.d.name, g.d.kind, 'removed', f.file);
    }
    // Translation keys
    if (/\.json$/i.test(f.file)) {
      const keep = new Set(added.map(keyIn).filter(Boolean));
      for (const k of f.removed.map(keyIn).filter(Boolean)) if (!keep.has(k)) add(k, 'key', 'removed', f.file);
    }
    // Columns, from migrations
    for (const t of added) {
      for (const m of t.matchAll(/RENAME\s+COLUMN\s+["`[]?(\w+)["`\]]?\s+TO/gi)) add(m[1], 'column', 'renamed', f.file);
      for (const m of t.matchAll(/RenameColumn\(\s*name:\s*"(\w+)"/g)) add(m[1], 'column', 'renamed', f.file);
      for (const m of t.matchAll(/DROP\s+COLUMN\s+(?:IF\s+EXISTS\s+)?["`[]?(\w+)/gi)) add(m[1], 'column', 'removed', f.file);
      for (const m of t.matchAll(/DropColumn\(\s*name:\s*"(\w+)"/g)) add(m[1], 'column', 'removed', f.file);
      for (const m of t.matchAll(/ALTER\s+COLUMN\s+["`[]?(\w+)/gi)) add(m[1], 'column', 'changed', f.file);
    }
    // Routes and enum values that are gone
    const routesNow = new Set(added.flatMap(routesIn));
    for (const r of f.removed.flatMap(routesIn)) if (!routesNow.has(r)) add(r, 'route', 'removed', f.file);
    const enumsNow = new Set(added.map(enumIn).filter(Boolean));
    for (const e of f.removed.map(enumIn).filter(Boolean)) if (!enumsNow.has(e)) add(e, 'enum', 'removed', f.file);
  }
  return out;
}

const termsFor = (c) => (c.kind === 'route' ? [`'${c.name}'`, `"${c.name}"`, `/${c.name.replace(/^\//, '')}`]
  : c.kind === 'key' || c.kind === 'enum' ? [c.name] : [...new Set([c.name, ...nameVariants(c.name)])]);

// `head`: the branch to read (default HEAD). Uses are searched in the files on disk when head is the
// checked-out commit (uncommitted work counts), otherwise in the head's own files.
export function diffReach({ root, base, head = 'HEAD', max = 20 }) {
  const r = spawnSync('git', ['diff', '--unified=0', `${base}...${head}`], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git diff ${base}...${head} failed: ${(r.stderr || '').trim()}`);
  const files = parseDiff(r.stdout);
  const changedLines = new Set(files.flatMap((f) => f.added.map((a) => `${f.file}:${a.n}`)));
  const commit = (ref) => spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: root, encoding: 'utf8' }).stdout.trim();
  const onDisk = commit(head) === commit('HEAD');
  return changedNames(r.stdout).map((c) => {
    const terms = termsFor(c);
    const { hits } = onDisk ? searchCode({ roots: [root], terms }) : searchRef({ root, ref: head, terms });
    const uses = hits.filter((h) => !changedLines.has(`${h.file}:${h.line}`)).slice(0, max).map((h) => ({ file: h.file, line: h.line, text: h.text }));
    return { ...c, uses };
  });
}
