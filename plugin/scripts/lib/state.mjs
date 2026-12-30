import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renameOver } from './files.mjs';
import { archiveResults } from './history.mjs';

export const STEPS = [
  'setup', 'proposal', 'analysis', 'screens', 'risk', 'brief', 'architect', 'checklist', 'test-design', 'free-qa',
  'design', 'plan', 'plan-check', 'implement', 'review', 'converge', 'report', 'final-checks', 'done',
];
// "done" only says that nothing is left: it is not counted as a step.
export function progress(s) {
  const steps = STEPS.slice(0, -1);
  return { done: steps.filter((x) => ['done', 'skipped'].includes(s.steps?.[x])).length, of: steps.length };
}

const STATUSES = ['pending', 'running', 'waiting', 'done', 'skipped'];

const file = (workDir) => join(workDir, 'state.json');

export function newState(project, ticket) {
  return {
    project,
    ticket: String(ticket),
    current: 'setup',
    steps: Object.fromEntries(STEPS.map((s) => [s, 'pending'])),
    waitingFor: null,
    flags: { hasUI: null, architect: null, fast: null, auto: null, mode: null, testMode: null, ticketSystem: null, proposal: null },
    proposal: null,
    testsLock: null,
    rounds: { checklist: 0, converge: 0, feedback: 0 },
    planCheckRounds: 0,
    files: {},
    updatedAt: new Date().toISOString(),
  };
}

// Brings a state written by an older version up to the current step order and fields.
export function migrateState(s) {
  const old = s.steps ?? {};
  const steps = {};
  for (const st of STEPS) steps[st] = old[st] ?? (st === 'converge' ? old.qa : undefined) ?? 'pending';
  // 0.16 had no checklist: a ticket whose tests are already designed does not go back to it,
  // and a finished ticket stays finished.
  const settled = (st) => ['done', 'skipped'].includes(old[st]);
  const finished = old.report === 'done' || old.done === 'done';
  if (old.checklist === undefined && (finished || settled('test-design'))) steps.checklist = 'skipped';
  if (old.converge === undefined && finished) steps.converge = 'skipped';
  // 0.17 ended at the report: a ticket finished then does not reopen for the final checks.
  if (old['final-checks'] === undefined && finished) steps['final-checks'] = 'skipped';
  // 0.21 had no proposal: a ticket already analysed does not go back to it.
  if (old.proposal === undefined && (finished || settled('analysis'))) steps.proposal = 'skipped';
  s.proposal ??= null;
  s.steps = steps;
  const d = newState(s.project, s.ticket);
  s.flags = { ...d.flags, ...(s.flags ?? {}) };
  if (s.testsLock === undefined) s.testsLock = null;
  s.rounds = { ...d.rounds, ...(s.rounds ?? {}) };
  s.current = STEPS.find((x) => !['done', 'skipped'].includes(steps[x])) ?? 'done';
  return s;
}

export function readState(workDir) {
  const f = file(workDir);
  if (!existsSync(f)) return null;
  try {
    return migrateState(JSON.parse(readFileSync(f, 'utf8')));
  } catch (e) {
    throw new Error(`cannot read ${f}: ${e.message}`);
  }
}

export function writeState(workDir, state) {
  mkdirSync(workDir, { recursive: true });
  const next = { ...state, updatedAt: new Date().toISOString() };
  const tmp = `${file(workDir)}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  renameOver(tmp, file(workDir));
  return next;
}

function load(workDir) {
  const s = readState(workDir);
  if (!s) throw new Error(`no state.json in ${workDir}`);
  return s;
}

export function setStep(workDir, step, status, patch = {}) {
  if (!STEPS.includes(step)) throw new Error(`unknown step: ${step}`);
  if (!STATUSES.includes(status)) throw new Error(`unknown status: ${status}`);
  const s = load(workDir);
  s.steps[step] = status;
  Object.assign(s, patch);
  s.current = STEPS.find((x) => !['done', 'skipped'].includes(s.steps[x])) ?? 'done';
  return writeState(workDir, s);
}

// Reopen a finished step: it and every later step go back to pending, and their result files
// move to WORK/history/<n>/ so that no gate passes on an old result.
export function reopenFrom(workDir, step) {
  if (!STEPS.includes(step)) throw new Error(`unknown step: ${step}`);
  const s = load(workDir);
  const archived = archiveResults(workDir, step, STEPS);
  for (const x of STEPS.slice(STEPS.indexOf(step))) s.steps[x] = 'pending';
  for (const x of ['checklist', 'converge']) if (STEPS.indexOf(x) >= STEPS.indexOf(step)) s.rounds[x] = 0;
  // A new proposal needs a new approval.
  if (STEPS.indexOf(step) <= STEPS.indexOf('proposal')) s.proposal = null;
  s.waitingFor = null;
  s.current = step;
  return { ...writeState(workDir, s), archived };
}

// Rounds are counted here, not in a session's memory: a run cut off in the middle goes on counting.
export function nextRound(workDir, what) {
  if (!['checklist', 'converge'].includes(what)) throw new Error(`rounds are counted for checklist or converge, got: ${what}`);
  const s = load(workDir);
  s.rounds[what] = (Number(s.rounds[what]) || 0) + 1;
  return writeState(workDir, s).rounds[what];
}

// Called when a run resumes: a clear-suggestion has done its job once the
// owner is back, so it is dropped; real questions/approvals stay pending.
export function resumeState(workDir) {
  const s = load(workDir);
  if (/^clear/.test(s.waitingFor?.kind ?? '')) {
    s.waitingFor = null;
    return writeState(workDir, s);
  }
  return s;
}

// fast: the owner chose the short path for a small ticket; auto: autopilot (product-owner answers).
// proposal: whether the owner wants to approve a proposal before the work (start-0).
const FLAGS = ['hasUI', 'architect', 'fast', 'auto'];
const CHOICES = { branch: ['kept'], proposal: ['make', 'skip'], mode: ['interactive', 'auto'], testMode: ['run', 'review'], ticketSystem: ['gitlab', 'github', 'manual'] };

export function setFlag(workDir, flag, value) {
  if (CHOICES[flag]) {
    if (!CHOICES[flag].includes(value)) throw new Error(`bad value for ${flag}: ${value}`);
    const c = load(workDir);
    c.flags[flag] = value;
    return writeState(workDir, c);
  }
  if (!FLAGS.includes(flag)) throw new Error(`unknown flag: ${flag}`);
  const s = load(workDir);
  s.flags[flag] = value === true || value === 'true' ? true : value === false || value === 'false' ? false : null;
  return writeState(workDir, s);
}

// waitingFor is only for the owner: a question, an approval, or the /clear reminder.
// Waiting for an agent is not recorded here.
const WAIT_KINDS = { question: 'question', approval: 'approval', environment: 'environment', 'clear-suggestion': 'clear-suggestion', clear: 'clear-suggestion' };

export function setWaiting(workDir, waiting) {
  if (waiting && !WAIT_KINDS[waiting.kind]) {
    throw new Error(`unknown waiting kind "${waiting.kind}": use question, approval, environment or clear-suggestion (never for waiting on agents)`);
  }
  const s = load(workDir);
  s.waitingFor = waiting ? { ...waiting, kind: WAIT_KINDS[waiting.kind], since: new Date().toISOString() } : null;
  return writeState(workDir, s);
}
