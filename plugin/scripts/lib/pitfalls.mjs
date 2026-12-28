// Audit of a project's pitfalls.md: every agent of every ticket reads the whole file, so a
// line that no longer points at real code, repeats another one, or is not a trap costs on
// every run. The audit only lists candidates; /nqt:retro proposes, the owner decides.
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

// Past this, the file costs more than it saves: retro proposes merging or removing lines.
export const LIMITS = { entries: 30, chars: 6000, ageDays: 365 };

const ENTRY = /^-\s*(\d{4}-\d{2}-\d{2})?\s*(?:·\s*)?(?:ticket\s+([^·]+?)\s*·\s*)?(.*)$/i;
const LINK = /\[[^\]]*\]\(([^)#\s]+)(?:#L(\d+))?\)/g;

export function parsePitfalls(text) {
  const out = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!/^-\s*\S/.test(line)) return;
    const m = ENTRY.exec(line);
    const links = [...line.matchAll(LINK)].map((l) => ({ path: l[1], line: l[2] ? Number(l[2]) : null }));
    out.push({ n: i + 1, line, date: m?.[1] ?? null, ticket: m?.[2]?.trim() ?? null, text: (m?.[3] ?? line).replace(LINK, '').replace(/\(\s*\)/g, '').trim(), links });
  });
  return out;
}

const words = (s) => new Set(s.toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}_]+/u).filter((w) => w.length > 2));
function overlap(a, b) {
  const x = words(a); const y = words(b);
  if (!x.size || !y.size) return 0;
  let same = 0;
  for (const w of x) if (y.has(w)) same += 1;
  return same / Math.min(x.size, y.size);
}

function linkProblem(link, root) {
  if (/^[a-z]+:\/\//i.test(link.path)) return null;
  const file = isAbsolute(link.path) ? link.path : resolve(root, link.path);
  if (!existsSync(file)) return `links to ${link.path}, which no longer exists`;
  if (link.line) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/).length;
    if (link.line > lines) return `links to line ${link.line} of ${link.path}, which has ${lines} lines`;
  }
  return null;
}

// One finding per line worth a second look: { n, line, why[] }, plus the file's size.
export function auditPitfalls({ dataDir, project, root, now = new Date() }) {
  const file = join(dataDir, 'projects', project, 'pitfalls.md');
  if (!existsSync(file)) return { file, exists: false, entries: 0, chars: 0, findings: [], tooBig: [] };
  const text = readFileSync(file, 'utf8');
  const entries = parsePitfalls(text);
  const findings = [];
  for (const [i, e] of entries.entries()) {
    const why = [];
    if (!e.date) why.push('no date');
    if (!e.links.length) why.push('no link to the code, so nobody can check it still holds');
    for (const l of e.links) { const p = root ? linkProblem(l, root) : null; if (p) why.push(p); }
    if (e.date && (now - new Date(e.date)) / 86400000 > LIMITS.ageDays) why.push(`older than ${LIMITS.ageDays} days: check the code still has this trap`);
    for (const other of entries.slice(0, i)) if (overlap(e.text, other.text) >= 0.7) why.push(`says nearly the same as line ${other.n}: merge them`);
    if (why.length) findings.push({ n: e.n, line: e.line, why });
  }
  const tooBig = [];
  if (entries.length > LIMITS.entries) tooBig.push(`${entries.length} entries (more than ${LIMITS.entries})`);
  if (text.length > LIMITS.chars) tooBig.push(`${text.length} characters (more than ${LIMITS.chars})`);
  return { file, exists: true, entries: entries.length, chars: text.length, findings, tooBig };
}

// "## Pitfalls checked" of architecture.md or the brief: one line per pitfalls.md entry,
// `- P<n> · applies — handled by … | does not apply — <why>` (P<n> = the n-th entry).
export function pitfallsChecked(pitfallsText, docText) {
  const n = parsePitfalls(pitfallsText ?? '').length;
  const m = /^#{1,6}[^\n]*pitfalls checked[^\n]*\n([\s\S]*?)(?=^#{1,6}\s|$(?![\s\S]))/im.exec(docText ?? '');
  const lines = m ? m[1].split(/\r?\n/) : [];
  const missing = [];
  const applies = [];
  for (let i = 1; i <= n; i += 1) {
    const line = lines.find((l) => new RegExp(`^\\s*[-*+]\\s*[*\`]*P${i}\\b`).test(l));
    const verdict = line && /\b(does not apply|not apply|không áp dụng)\b\s*[—–:-]\s*\S/i.test(line) ? 'no'
      : line && /\b(applies|áp dụng)\b/i.test(line) && !/\b(does not apply|not apply|không áp dụng)\b/i.test(line) ? 'yes' : null;
    if (!verdict) missing.push(i);
    else if (verdict === 'yes') applies.push(i);
  }
  return { missing, applies };
}
