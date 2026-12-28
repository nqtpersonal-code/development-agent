// A long test round is run in parts, one qc dispatch each, so that a cut agent loses one part
// at most. The parts leave out what this round already has a result for.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scenarioIds } from './workcheck.mjs';

const PART = 6;
const WHOLE_UP_TO = 8;

export function qcParts(work, { round = 1 } = {}) {
  const file = join(work, 'test-scenarios.md');
  if (!existsSync(file)) throw new Error('no test-scenarios.md in the work folder');
  const dir = join(work, 'progress');
  const done = new Set();
  for (const name of existsSync(dir) ? readdirSync(dir).filter((f) => /qc.*\.md$/i.test(f)) : []) {
    for (const m of readFileSync(join(dir, name), 'utf8').matchAll(/^- R(\d+) (\S+) · (?:pass|fail|not tested)\b/gm)) {
      if (Number(m[1]) === Number(round)) done.add(m[2]);
    }
  }
  const left = [...new Set(scenarioIds(readFileSync(file, 'utf8')))].filter((id) => !done.has(id));
  if (left.length <= WHOLE_UP_TO) return left.length ? [left] : [];
  return Array.from({ length: Math.ceil(left.length / PART) }, (_, i) => left.slice(i * PART, (i + 1) * PART));
}
