// WORK/history: what a later step must not mistake for a current result.
// <n>/                          result files moved away by the n-th `state --reopen`
// test-scenarios.lock-<r>.md    the scenarios as approved at lock round r
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Each result file with the step that makes it out of date when reopened (or any earlier step).
const RESULTS = [
  ['review', 'review.md'], ['review', 'superpowers-review.md'], ['review', 'review/findings.json'],
  ['converge', 'progress/qc.md'], ['converge', 'progress/qc-heads.json'],
  ['converge', 'qa-report.md'], ['converge', 'summary/test-results.md'], ['converge', 'summary/img'], ['converge', 'ui'],
  ['report', 'final-report.md'],
  ['final-checks', 'final-checks.json'], ['final-checks', 'checks'],
];

const rounds = (work) => {
  const dir = join(work, 'history');
  return existsSync(dir) ? readdirSync(dir).filter((x) => /^\d+$/.test(x)).map(Number).sort((a, b) => a - b) : [];
};

export function lastHistory(work) {
  const n = rounds(work).at(-1);
  return n === undefined ? null : join(work, 'history', String(n));
}

function move(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  try {
    renameSync(from, to);
  } catch {
    // A folder open in an editor cannot be renamed on Windows; copying it still works.
    cpSync(from, to, { recursive: true });
    rmSync(from, { recursive: true, force: true, maxRetries: 3 });
  }
}

export function archiveResults(work, step, steps) {
  const files = RESULTS.filter(([s, f]) => steps.indexOf(s) >= steps.indexOf(step) && existsSync(join(work, f))).map(([, f]) => f);
  if (!files.length) return { dir: null, files };
  const dir = join(work, 'history', String((rounds(work).at(-1) ?? 0) + 1));
  for (const f of files) move(join(work, f), join(dir, f));
  return { dir, files };
}

export function keepLockedScenarios(work, file, round) {
  mkdirSync(join(work, 'history'), { recursive: true });
  copyFileSync(join(work, file), join(work, 'history', `test-scenarios.lock-${round}.md`));
}
