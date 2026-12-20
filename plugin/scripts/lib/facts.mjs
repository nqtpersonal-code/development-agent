import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Facts about the current system the BA still needs: listed in ba.md → Need from tracer (N1, N2…),
// answered by the code-tracer in trace/facts.md. A place nobody opened must not pass unseen, so each
// one ends as "Answer: …" or as "Cannot tell: …", and the latter is told to the owner in the report.
const read = (work, f) => (existsSync(join(work, f)) ? readFileSync(join(work, f), 'utf8') : '');
const NONE = /^[^\p{L}]*(?:none|nothing|n\/a|không(?:\s+có)?)(?![\p{L}])/iu;
const isNone = (t) => !t.trim() || (NONE.test(t) && !t.includes('?'));
const ID = /^[^\p{L}\d]*(N\d+)\b/u;

function needed(ba) {
  const m = /^(?:#{1,6}[^\n]*need from tracer[^\n]*|\*\*need from tracer:?\*\*:?([^\n]*))$/im.exec(ba);
  if (!m) return [];
  const rest = ba.slice(m.index + m[0].length);
  const end = rest.search(/^(?:#{1,6}\s|\*\*[^*\n]+\*\*:?\s*$)/m);
  const body = `${m[1] ?? ''}\n${end === -1 ? rest : rest.slice(0, end)}`;
  const items = [];
  for (const line of body.split(/\r?\n/).filter((l) => l.trim())) {
    const item = /^ {0,1}(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item || !items.length) items.push((item?.[1] ?? line).trim());
    else items[items.length - 1] += ` ${line.trim()}`;
  }
  return items.filter((t) => !isNone(t)).map((text, i) => ({ id: ID.exec(text)?.[1] ?? `N${i + 1}`, text }));
}

function answers(facts) {
  const blocks = new Map();
  let id = null;
  for (const line of facts.split(/\r?\n/)) {
    id = ID.exec(line)?.[1] ?? id;
    if (id) blocks.set(id, `${blocks.get(id) ?? ''}${line}\n`);
  }
  return blocks;
}

// open: no answer yet; unsettled: the tracer looked and could not tell.
export function factStatus(work) {
  const blocks = answers(read(work, 'trace/facts.md'));
  const said = (id, label) => new RegExp(`\\b${label}\\s*:[\\s*_\`]*[\\p{L}\\d\\[]`, 'iu').test(blocks.get(id) ?? '');
  const facts = needed(read(work, 'ba.md'));
  const unsettled = facts.filter((f) => said(f.id, 'cannot tell'));
  return { unsettled, open: facts.filter((f) => !unsettled.includes(f) && !said(f.id, 'answer')) };
}
