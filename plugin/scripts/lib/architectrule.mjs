import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MUST, changePointFiles } from './plancheck.mjs';
import { readLog } from './qalog.mjs';

// Whether the technical design step runs, by the size and the complexity of the change and by
// whether it can be undone, not by a judgement made again on every ticket. Adding a page or a
// read-only server call has a model in the project to follow; storing data differently does not
// come back with a code fix.
export const LIMITS = { mustPatch: 6, parts: 3 };

const read = (work, f) => (existsSync(join(work, f)) ? readFileSync(join(work, f), 'utf8') : '');

// "Data change: yes — …" or "Variants: no" in ba.md → Technical design; null when not written.
function said(ba, name) {
  const m = new RegExp(`^[^\\w\\n]*[*_\`]*${name}[*_\`]*\\s*[:—-]\\s*[*_\`]*(yes|no)\\b`, 'im').exec(ba);
  return m ? m[1].toLowerCase() === 'yes' : null;
}

export function architectRule(work) {
  const ba = read(work, 'ba.md');
  const impact = read(work, 'trace/impact.md');
  if (!ba || !impact) return { ready: false, why: ['the analysis is not finished (ba.md or trace/impact.md is missing)'] };
  const data = said(ba, 'Data change');
  const variants = said(ba, 'Variants');
  if (data === null || variants === null) return { ready: false, why: ['ba.md → Technical design does not say "Data change: yes|no" and "Variants: yes|no"'] };
  const points = impact.split(/\r?\n/).filter((l) => l.trim().startsWith('|') && MUST.test(l)).length;
  // A part is the top folder of a linked path (api, web, …); the bare file name a link shows
  // as its text (`classes.service.ts`) names no part and would count every file as one.
  const parts = new Set(changePointFiles(impact, MUST).filter((f) => /[\\/]/.test(f)).map((f) => f.split(/[\\/]/)[0]));
  const run = [];
  if (data) run.push('it changes how data is stored or existing data');
  if (variants) run.push('the new behaviour has two or more variants');
  if (points >= LIMITS.mustPatch) run.push(`${points} must-patch places (from ${LIMITS.mustPatch})`);
  if (parts.size >= LIMITS.parts) run.push(`${parts.size} parts of the system (${[...parts].join(', ')})`);
  if (/\bfull\b/i.test(read(work, 'risk.md'))) run.push('a code smell rated full by the risk step');
  const differs = readLog(work).filter((e) => e.differs).map((e) => e.id);
  if (differs.length) run.push(`answers that differ from the approved proposal (${differs.join(', ')})`);
  return run.length
    ? { ready: true, run: true, why: run }
    : { ready: true, run: false, why: [`${points} must-patch place(s), ${parts.size} part(s), no data change, no variants, no full-rated smell`] };
}
