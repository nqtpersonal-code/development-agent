import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MUST } from './plancheck.mjs';
import { readLog } from './qalog.mjs';
import { factStatus } from './facts.mjs';

// May an automatic run take the short path without asking anyone? Only when the analysis says
// "eligible" in plain words and leaves nothing to decide; anything unclear goes to the product-owner.
const MAX_POINTS = 3;

const read = (work, f) => (existsSync(join(work, f)) ? readFileSync(join(work, f), 'utf8') : null);

function verdictText(ba) {
  const inline = /^[^\w\n]*(?:\d+\.\s*)?[*_`]*fast path[*_`]*\s*[:—-]\s*(.+)$/im.exec(ba);
  if (inline) return inline[1];
  const after = /^#{1,6}[^\n]*fast path[^\n]*\n([\s\S]*?)(?=^#{1,6}\s|(?![\s\S]))/im.exec(ba)?.[1] ?? '';
  return after.split(/\r?\n/).find((l) => l.trim()) ?? '';
}

export function fastPathRule(work) {
  const no = (why) => ({ ok: false, why });
  const ba = read(work, 'ba.md');
  const impact = read(work, 'trace/impact.md');
  if (!ba || !impact) return no('the analysis is not finished (ba.md or trace/impact.md is missing)');
  const verdict = verdictText(ba).replace(/^[^\p{L}]+/u, '');
  if (/^not eligible\b/i.test(verdict)) return no('not eligible');
  if (!/^eligible\b/i.test(verdict)) return no('ba.md does not say clearly whether it is eligible');
  if (/^[\s>|*_`#-]*Q\d+\b/m.test(ba)) return no('ba.md has a question to decide');
  const facts = factStatus(work).open.map((f) => f.id);
  if (facts.length) return no(`the code-tracer has not answered ${facts.join(', ')} (ba.md → Need from tracer)`);
  const points = impact.split(/\r?\n/).filter((l) => l.trim().startsWith('|') && MUST.test(l)).length;
  if (points > MAX_POINTS) return no(`${points} must-patch points (at most ${MAX_POINTS})`);
  const open = readLog(work).filter((e) => e.answer === null).map((e) => e.id);
  if (open.length) return no(`not answered yet: ${open.join(', ')}`);
  return { ok: true, why: `eligible, ${points} must-patch point(s), no question to decide` };
}
