// Developer words in text the owner reads (rules.md → Owner-facing words): table and column
// names, code paths and file names, function calls, camelCase and snake_case. Links keep their
// label, code spans, URLs, ids and evidence lines are left alone.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APPENDIX } from './reviewguide.mjs';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const blank = (s) => ' '.repeat(s.length);
const EVIDENCE = /^\s*(?:[-*+]\s*)?[*_]*(evidence|bằng chứng)\b/i;
const CODE_EXT = 'ts|tsx|js|jsx|mjs|cjs|cs|cshtml|razor|java|kt|py|rb|go|php|sql|vue|svelte|json|ya?ml';

// Product names an owner knows, though they look like code.
const PRODUCTS = /\b(?:Node|Vue|Next|Nuxt|React|Express|Three|D3|Chart)\.js\b|\b(?:iPhone|iPad|iPod|iOS|iPadOS|macOS|watchOS|tvOS|eBay|iCloud|iTunes|jQuery|npm)\b/g;

// The line with links reduced to their label and code spans and URLs blanked, same length.
function clean(line) {
  return line
    .replace(/`[^`]*`/g, blank)
    // An evidence link's label names a file or a code place: not words for the owner.
    .replace(/\[([^\]]*)\]\(([^)]*)\)/g, (m, label) => (/\.\w{1,6}(:L?\d+(-L?\d+)?)?$|:L?\d+(-L?\d+)?$|^[\w.]+\.\w+$/.test(label.trim()) ? blank(m) : `[${label}]${blank(m.slice(label.length + 2))}`))
    // An evidence label written without a link: [calc.ts:L12-L20].
    .replace(/\[[\w./-]+\.\w{1,6}(?::L?\d+(?:-L?\d+)?)?\]/g, blank)
    .replace(/\b[a-z][a-z+.-]*:\/\/\S+/gi, blank)
    .replace(PRODUCTS, blank);
}

function candidates(line, { tables, columns }) {
  const found = [];
  const add = (re, why, prio, pick = (m) => [m.index, m[0]]) => {
    for (const m of line.matchAll(re)) {
      const [index, word] = pick(m);
      found.push({ index, word, why, prio });
    }
  };
  add(/(?:[\w.-]+\/)+[\w.-]+\.[A-Za-z]{1,5}\b/g, 'path', 0);
  add(new RegExp(`(?<![\\w/.-])[\\w-]+\\.(?:${CODE_EXT})\\b`, 'g'), 'path', 0);
  for (const t of tables) {
    const n = esc(t);
    add(new RegExp(`\\b${n}\\.\\w+`, 'gi'), 'table', 1);
    add(new RegExp(`\\b${n}(?=\\s+(?:table|bảng)\\b)`, 'gi'), 'table', 1);
    add(new RegExp(`(?<=\\b(?:table|bảng)\\s+)${n}\\b`, 'gi'), 'table', 1);
  }
  for (const c of columns) {
    const n = esc(c);
    add(new RegExp(`\\b${n}(?=\\s+(?:column|cột)\\b)`, 'gi'), 'column', 2);
    add(new RegExp(`(?<=(?:^|\\s)(?:column|cột)\\s+)${n}\\b`, 'giu'), 'column', 2);
  }
  add(/\b[A-Za-z_]\w*\(\)/g, 'function', 3);
  add(/\b[a-z]+(?:[A-Z][a-z0-9]*)+\b/g, 'camelCase', 4);
  add(/\b[a-z0-9]+(?:_[a-z0-9]+)+\b/gi, 'snake_case', 5);
  // Keep the longest match of each overlapping group; on the same span, the lower prio wins.
  found.sort((a, b) => a.index - b.index || b.word.length - a.word.length || a.prio - b.prio);
  const kept = [];
  for (const f of found) {
    const last = kept.at(-1);
    if (last && f.index < last.index + last.word.length) continue;
    kept.push(f);
  }
  return kept;
}

export function developerWords(text, { tables = [], columns = [] } = {}) {
  const out = [];
  String(text ?? '').split(/\r?\n/).forEach((raw, i) => {
    if (EVIDENCE.test(raw)) return;
    for (const c of candidates(clean(raw), { tables, columns })) out.push({ line: i + 1, word: c.word, why: c.why });
  });
  return out;
}

const NOT_FOR_OWNER = { 'ba.md': ['need from tracer', 'proposal facts checked', 'can the data tell them apart', 'technical design'] };

// The part of a work file the owner reads, other lines blanked so line numbers stay.
export function ownerParts(fileName, text) {
  const lines = String(text ?? '').split('\n');
  const off = new Array(lines.length).fill(false);
  for (const name of NOT_FOR_OWNER[fileName] ?? []) {
    const i = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.toLowerCase().includes(name));
    if (i === -1) continue;
    const level = /^#+/.exec(lines[i])[0].length;
    for (let k = i; k < lines.length && (k === i || !new RegExp(`^#{1,${level}}\\s`).test(lines[k])); k += 1) off[k] = true;
  }
  if (fileName === 'final-report.md') {
    const cut = lines.findIndex((l) => /^#{1,6}[^\n]*technical notes/i.test(l) || l.includes(APPENDIX.START));
    if (cut !== -1) for (let k = cut; k < lines.length; k += 1) off[k] = true;
  }
  return lines.map((l, k) => (off[k] ? '' : l)).join('\n');
}

// Table and column names from the tracer's schema dump, when there is one.
export function schemaNames(work) {
  try {
    const s = JSON.parse(readFileSync(join(work, 'trace', 'schema.json'), 'utf8'));
    const tables = (s.tables ?? []).map((t) => t.name).filter(Boolean);
    const columns = [...new Set((s.tables ?? []).flatMap((t) => (t.columns ?? []).map((c) => c.name)).filter((c) => c && c.length > 2))];
    return { tables, columns };
  } catch {
    return { tables: [], columns: [] };
  }
}

export function ownerWordProblems(work, fileName) {
  const f = join(work, fileName);
  if (!existsSync(f)) return [];
  const hits = developerWords(ownerParts(fileName, readFileSync(f, 'utf8')), schemaNames(work));
  return hits.map((h) => `${fileName} line ${h.line}: "${h.word}" (${h.why}) is a developer word: say what the owner sees instead`);
}
