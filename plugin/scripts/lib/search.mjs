import { spawnSync } from 'node:child_process';
import { walkFiles, readText, rel, isSearched, DEFAULT_IGNORE } from './files.mjs';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A term matches only as a whole identifier: "id" in "row.id" but not in
// "providers" or "getElementById".
const termRe = (t) => new RegExp(`(?<![A-Za-z0-9_$:])${esc(t)}(?![A-Za-z0-9_])`);

// Finds every line mentioning one of `terms`. With `contextTerms`, keeps only
// hits that have a context term within `contextWindow` lines, so common
// column names (name, status) do not flood the result.
export function searchCode({
  roots,
  terms,
  contextTerms = [],
  contextWindow = 40,
  ignore = DEFAULT_IGNORE,
  maxHits = 5000,
  fileFilter,
}) {
  const res = terms.map((t) => [t, termRe(t)]);
  const hits = [];
  let filesScanned = 0;
  let droppedNoContext = 0;
  let truncated = false;
  outer: for (const root of roots) {
    for (const abs of walkFiles(root, ignore)) {
      const text = readText(abs);
      if (text === null) continue;
      filesScanned++;
      if (!terms.some((t) => text.includes(t))) continue;
      if (fileFilter && !fileFilter.test(text)) continue;
      const lines = text.split(/\r?\n/);
      const ctxLines = contextTerms.length
        ? lines.map((l, i) => (contextTerms.some((c) => l.includes(c)) ? i : -1)).filter((i) => i >= 0)
        : [];
      for (let i = 0; i < lines.length; i++) {
        const term = res.find(([, re]) => re.test(lines[i]))?.[0];
        if (!term) continue;
        const context = contextTerms.length ? ctxLines.some((c) => Math.abs(c - i) <= contextWindow) : true;
        if (!context) {
          droppedNoContext++;
          continue;
        }
        if (hits.length >= maxHits) {
          truncated = true;
          break outer;
        }
        hits.push({ file: rel(root, abs), root, line: i + 1, text: lines[i].trim().slice(0, 240), term, context });
      }
    }
  }
  return { hits, truncated, filesScanned, droppedNoContext };
}

// The same whole-identifier search in the files of a branch that is not checked out.
export function searchRef({ root, ref, terms, ignore = DEFAULT_IGNORE, maxHits = 5000 }) {
  const res = terms.map((t) => [t, termRe(t)]);
  const r = spawnSync('git', ['grep', '-n', '-z', '-I', '-F', ...terms.flatMap((t) => ['-e', t]), ref, '--'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  // Exit 1: nothing matched.
  if (r.status !== 0 && r.status !== 1) throw new Error(`git grep in ${ref} failed: ${(r.stderr || '').trim()}`);
  const hits = [];
  for (const row of r.stdout.split('\n')) {
    const [where, line, ...rest] = row.split('\0');
    if (!rest.length) continue;
    const file = where.slice(ref.length + 1);
    const text = rest.join('').replace(/\r$/, '');
    const term = res.find(([, re]) => re.test(text))?.[0];
    if (!term || !isSearched(file, ignore)) continue;
    hits.push({ file, root, line: Number(line), text: text.trim().slice(0, 240), term, context: true });
    if (hits.length >= maxHits) return { hits, truncated: true };
  }
  return { hits, truncated: false };
}
