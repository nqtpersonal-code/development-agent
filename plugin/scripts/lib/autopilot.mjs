import { sessionProgress } from './progress.mjs';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { killTree } from './proc.mjs';
import { STEPS, progress, readState, setWaiting } from './state.mjs';
import { acquireRunnerLock } from './runnerlock.mjs';
import { usageLimit, waitFor } from './usagelimit.mjs';
import { writeState } from './state.mjs';
import { MAX_SOFT_STALLS, RETRY_PAUSES_MS, isConnectionError, wroteWork, finishedScenarios } from './netretry.mjs';

// Autopilot runner: one fresh headless Claude Code session per leg of the ticket
// (a leg ends at a /clear boundary), so no session drags the whole ticket's context.
// After each session it reads the ticket's state and stops when the ticket is done,
// waits for the owner (an open question), passes the cost cap, makes no progress, or fails.

const ALLOWED = 'Agent Skill Bash PowerShell Read Write Edit Glob Grep TodoWrite';
// The runner never lets its sessions push, publish or merge, whatever a prompt says. "*" may stand
// in the middle of a rule and matches any text, so "git -C * push*" also refuses another
// `git -C <dir>` command with the word push in it (a commit message): the safe side.
// Nor end a process: nobody is there to say whose it is. An app of the ticket's own folder is ended
// with `nqt.mjs app-stop`, which checks that first.
const DISALLOWED = ['git push:*', 'git -C * push*', 'gh pr create:*', 'gh pr merge:*', 'glab mr create:*', 'glab mr merge:*',
  '*Stop-Process*', '*spps *', '*taskkill*', 'kill *', '* kill *', '*pkill *', '*killall *', '*.Kill*']
  .flatMap((c) => [`Bash(${c})`, `PowerShell(${c})`]);

// Unit tests, lint and type checks wait for the owner's "good enough", so no automatic session runs
// them: the commands project.md names for the final checks are refused, however they are wrapped.
// A part that also starts the app (`runApp`: a build that type-checks) has to stay allowed.
export function checkDenials({ runTests, runChecks, runApp } = {}) {
  const parts = [runTests, runChecks]
    .filter((c) => typeof c === 'string' && c.trim() && c.trim().toLowerCase() !== 'none')
    .flatMap((c) => c.split(/&&|\|\||;/))
    .map((c) => c.trim().replace(/["()]+/g, '*'))
    .filter((c) => c && !/^cd\s/.test(c) && !String(runApp ?? '').includes(c));
  return [...new Set([...parts, 'nqt.mjs* lint-changed', 'nqt.mjs* final-checks'])]
    .flatMap((c) => [`Bash(*${c}*)`, `PowerShell(*${c}*)`]);
}

// Every turn of a session carries the definitions of what it could use. These sessions load only the
// built-in tools the flow and its agents use, and not the skills and agents they never call: about half
// of what a session holds before it does anything. No MCP server either (the sessions were never allowed
// to call one): they connect a few seconds in, and without ToolSearch their tools then land in front of
// the conversation, which loses its cache and is written again at full price.
const TOOLS = 'Agent,SendMessage,Skill,Bash,PowerShell,Read,Write,Edit,Glob,Grep,TodoWrite';
const SETTINGS = {
  disableBundledSkills: true,
  permissions: { deny: ['claude', 'claude-code-guide', 'Plan', 'statusline-setup', 'nqt:proposer'].map((a) => `Agent(${a})`) },
};

const doneCount = (s) => progress(s).done;

export function sessionPrompt({ ticket, project, feedback, until }) {
  return [
    `Invoke the Skill tool with skill "nqt:task-assistant" and args "${project ? `${project} ` : ''}${ticket} --auto", then follow it.`,
    ...(until ? [`The owner asked the run to stop after the step ${until}: when it is done or skipped, end the session; do not start the next step.`] : []),
    ...(feedback ? [`Feedback round: read "${feedback}" first and fix only what it asks (the lead's sorting is in it); items ticked [x] are already done: skip them.`] : []),
    'This is an unattended autopilot session: nobody will answer here. The product-owner agent answers for the owner.',
    'Red lines are decided by the product-owner agent and marked [RED LINE]; do not stop for them.',
    'At a /clear boundary, end the session: the runner starts a fresh one. Never push, open a pull or merge request, or merge.',
  ].join('\n');
}

// A headless session may only edit files under its own folder unless told otherwise; the
// ticket's work files live in the nqt data folder, so that folder is added (`--add-dir`)
// and file edits there are accepted without a prompt nobody would answer.
// `id` (a UUID) marks the session's command line, so that it can be found when its runner is gone.
export function claudeCommand({ claude = 'claude', model, addDirs = [], id, denied = checkDenials() } = {}) {
  // Effort never above medium, for the lead and every agent (the owner's rule).
  return [claude, '-p', '--output-format', 'stream-json', '--verbose', '--effort', 'medium', ...(model ? ['--model', model] : []), ...(id ? ['--session-id', id] : []),
    '--permission-mode', 'acceptEdits', ...addDirs.flatMap((d) => ['--add-dir', `"${d}"`]),
    '--strict-mcp-config', '--tools', `"${TOOLS}"`, '--settings', `"${JSON.stringify(SETTINGS).replace(/"/g, '\\"')}"`,
    '--allowedTools', `"${ALLOWED}"`, '--disallowedTools', ...[...DISALLOWED, ...denied].map((d) => `"${d}"`)].join(' ');
}

// One runner per ticket: the lock is held from the first session to whatever stop comes.
export async function runAutopilot(opts) {
  const lock = acquireRunnerLock(opts.work);
  if (!lock.ok) return { reason: lock.orphan ? 'session-left' : 'already-running', detail: `pid ${lock.pid}, since ${lock.startedAt}`, sessions: 0, cost: 0, step: readState(opts.work)?.current ?? null };
  // Interrupted (Ctrl+C, a closed terminal): the session must not go on without its runner.
  const current = { pid: null };
  const onSignal = (sig) => {
    if (current.pid) killTree(current.pid);
    try { appendFileSync(join(opts.work, 'autopilot.log'), `${new Date().toISOString()} stop: error — interrupted (${sig})\n`, 'utf8'); } catch { /* the log is gone */ }
    lock.release();
    process.exit(1);
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const x of signals) process.on(x, onSignal);
  try {
    return await runSessions({ ...opts, onPid: (pid) => { current.pid = pid; }, onSessionId: lock.session });
  } finally {
    for (const x of signals) process.off(x, onSignal);
    lock.release();
  }
}

// One headless session: { status, stdout (its end only), stderr, timedOut }; `onData` gets all it prints. Ended with everything it started
// when it takes longer than `timeoutMs`.
function runSession({ command, cwd, input, env, timeoutMs, onPid, onData }) {
  return new Promise((done) => {
    const child = spawn(command, { shell: true, cwd, env, stdio: 'pipe', detached: process.platform !== 'win32' });
    let stdout = '', stderr = '', timedOut = false, ended = false;
    const end = (status) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      onPid(null);
      done({ status, stdout, stderr, timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
      // A grandchild that escaped can hold the pipes open: do not wait for them.
      setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); end(null); }, 5000).unref();
    }, timeoutMs);
    child.on('error', (e) => { stderr += e.message; end(null); });
    child.on('close', (code) => end(code));
    child.stdout.setEncoding('utf8').on('data', (d) => { onData(d); stdout = (stdout + d).slice(-4000); });
    child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
    child.stdin.on('error', () => {}); // the session ended before it read its prompt
    if (child.pid) onPid(child.pid);
    child.stdin.end(input);
  });
}

async function runSessions({ root, work, ticket, project, dataDir, maxCostUsd = 10, maxSessions = 12, maxWaitHours = 6, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => new Date(), model, feedback, until, denied, closeApps = () => [], claude = process.env.NQT_CLAUDE_CMD || 'claude', sessionTimeoutMs = 2 * 60 * 60 * 1000, onSession = () => {}, onPid, onSessionId }) {
  const logFile = join(work, 'autopilot.log');
  // a byte-order mark on a new log, so Windows PowerShell 5.1 shows accented text right; readers strip it
  const log = (line) => { if (!existsSync(logFile)) writeFileSync(logFile, '\uFEFF', 'utf8'); appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`, 'utf8'); };
  log(`start: ticket ${ticket}, cost cap $${maxCostUsd}, at most ${maxSessions} sessions${until ? `, until ${until}` : ''}`);
  if (until && ['done', 'skipped'].includes(readState(work)?.steps?.[until])) {
    log(`stop: until ${until} — that step was already finished`);
    return { reason: 'until', detail: 'already finished', sessions: 0, cost: Number(readState(work)?.costUsd) || 0, step: readState(work)?.current ?? null };
  }
  // What the ticket has cost in all earlier runs counts too: the cap holds across restarts of the runner.
  const earlier = Number(readState(work)?.costUsd) || 0;
  let cost = earlier;
  let stalled = 0;
  let waitedMs = 0;
  let cuts = 0; // connection errors in a row
  let soft = 0; // sessions in a row that finished no step but left notes or results
  // A wait from an earlier interactive session: nobody answers it here, and it would end this run
  // after every session. The question itself stays open in the Q&A log.
  if (readState(work)?.waitingFor) setWaiting(work, null);
  let before = readState(work);
  for (let i = 1; i <= maxSessions; i++) {
    const id = randomUUID();
    const startedAt = Date.now();
    log(`session ${i} begins: ${id}`); // names its transcript, for tools/token-report.mjs --log
    onSessionId(id); // before it starts: a runner killed at any moment leaves its trace
    const progress = sessionProgress(log);
    const scenariosBefore = finishedScenarios(work);
    const r = await runSession({
      command: claudeCommand({ claude, model, id, denied, addDirs: [dataDir ?? join(work, '..', '..', '..')] }),
      cwd: root, input: sessionPrompt({ ticket, project, feedback, until }), // A headless session ends agents still running ten minutes after the lead's last turn: here it
      // waits as long as the session itself may run. Background shells are still ended with the session.
      env: { ...process.env, NQT_AUTOPILOT: '1', NQT_MAX_COST_USD: String(maxCostUsd), CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: String(sessionTimeoutMs) }, timeoutMs: sessionTimeoutMs, onPid, onData: progress.push,
    });
    onSessionId(null);
    const meta = progress.end()
      ?? { is_error: true, result: r.timedOut ? `the session took longer than ${Math.round(sessionTimeoutMs / 60000)} minutes and was ended` : (r.stderr || r.stdout || `exit ${r.status}`).slice(0, 300) };
    cost += Number(meta.total_cost_usd) || 0;
    const s = readState(work);
    if (s) { s.costUsd = cost; writeState(work, s); }
    const line = `session ${i}: step ${s?.current ?? '?'} (${s ? doneCount(s) : 0}/${STEPS.length - 1} done), cost so far $${cost.toFixed(2)}${earlier ? ` (of which $${earlier.toFixed(2)} before this run)` : ''}`;
    log(line);
    // The session's own last words say why it ended; without them a stuck run cannot be read.
    if (meta.result) log(`  said: ${String(meta.result).replace(/\s+/g, ' ').slice(0, 600)}`);
    onSession(line);
    if (/Background tasks still running after/.test(r.stderr)) log('  the session ended before its agent finished: the agent was cut, its unsaved work is lost');
    const spent = progress.tokens();
    if (spent) log(`  tokens by agent: ${spent}`);
    const stop = (reason, detail, what) => {
      // Before the stop line, which stays the log's last one.
      for (const l of closeApps()) log(l);
      log(`stop: ${reason}${what ? ` ${what}` : ''}${detail ? ` — ${detail}` : ''}`);
      return { reason, detail, sessions: i, cost, step: s?.current ?? null };
    };
    // Once the report is written there is nothing left to start a session for, however this one ended.
    const finished = s?.current === 'done' || s?.steps?.report === 'done';
    // The account's usage limit: wait for the reset and run this session again (it does not count), up to maxWaitHours in all.
    const lim = meta.is_error && !finished ? usageLimit(meta.result, now()) : { limit: false };
    if (lim.limit) {
      const leftMs = maxWaitHours * 3_600_000 - waitedMs;
      if (leftMs <= 0) return stop('error', `the usage limit was still reached after waiting ${maxWaitHours} hours: ${String(meta.result ?? '').slice(0, 200)}`);
      const ms = waitFor(lim.until, now(), leftMs);
      log(`waiting: usage limit reached; trying again at ${new Date(now().getTime() + ms).toISOString()}${lim.until ? '' : ' (the message gave no time)'}`);
      await sleep(ms);
      waitedMs += ms;
      i -= 1;
      before = s ?? before;
      continue;
    }
    // The connection dropped (in the lead's own session): the state file says where to go on, so start a fresh session, up to three times in a row.
    if (meta.is_error && !finished && isConnectionError(meta.result)) {
      cuts += 1;
      if (cuts > RETRY_PAUSES_MS.length) return stop('error', `the connection was cut ${cuts} times in a row: ${String(meta.result ?? '').slice(0, 200)}`);
      log(`retry: connection error (${cuts} of ${RETRY_PAUSES_MS.length}), a fresh session starts in ${RETRY_PAUSES_MS[cuts - 1] / 1000} s`);
      await sleep(RETRY_PAUSES_MS[cuts - 1]);
      i -= 1;
      before = s ?? before;
      continue;
    }
    cuts = 0;
    if (meta.is_error && !finished) return stop('error', String(meta.result ?? '').slice(0, 300));
    if (!s) return stop('error', 'the session did not create the ticket state');
    if (finished) return stop('finished', ['done', 'skipped'].includes(s.steps?.['final-checks']) ? undefined : 'unit tests, lint and type checks have NOT run: they wait for your "good enough"');
    if (until && ['done', 'skipped'].includes(s.steps?.[until])) return stop('until', undefined, until);
    if (s.waitingFor?.kind === 'environment') return stop('needs-environment', s.waitingFor.text);
    if (s.waitingFor && ['question', 'approval'].includes(s.waitingFor.kind)) return stop('needs-owner', s.waitingFor.text);
    if (cost >= maxCostUsd) return stop('cost-cap', `$${cost.toFixed(2)} of $${maxCostUsd}`);
    const progressed = !before || s.current !== before.current || doneCount(s) !== doneCount(before);
    // No step finished, but the session wrote notes or results (a long step done in pieces): that is work, up to six sessions in a row.
    // A test round that finishes more scenarios is moving: the count starts again.
    if (finishedScenarios(work) > scenariosBefore) soft = 0;
    const worked = !progressed && wroteWork(work, startedAt);
    if (worked && soft < MAX_SOFT_STALLS) { soft += 1; log('progress: no step finished, but the session wrote notes or results; not counted as stuck'); }
    else stalled = progressed ? 0 : stalled + 1;
    if (progressed) soft = 0;
    if (stalled >= 2) return stop('stuck', `no step finished in the last two sessions (at ${s.current})`);
    before = s;
  }
  for (const l of closeApps()) log(l);
  log(`stop: too-many-sessions`);
  const s = readState(work);
  return { reason: 'too-many-sessions', sessions: maxSessions, cost, step: s?.current ?? null };
}

export function lastLog(work, n = 6) {
  const f = join(work, 'autopilot.log');
  return existsSync(f) ? readFileSync(f, 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\n').slice(-n) : [];
}
