# task-assistant Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace `/nqt:work-ticket` and `/nqt:auto-ticket` with one entry point `/nqt:task-assistant` that asks 3 start questions, follows the owner's reference flow (checklist, plan approval, locked tests, converge with triage), keeps a complete Q&A log and a readable test report with embedded images, ends with an "is it good enough?" loop, and uses a fresh Graphify code graph as an extra source.

**Architecture:** Deterministic parts live in scripts (`plugin/scripts/lib/*.mjs`, commands in `nqt.mjs`): state and choices, the Q&A log, the test lock, ticket-tracker auth, the summary folder, check-work gates, the autopilot runner, the Graphify cache. Judgement lives in prompts: one merged skill (`skills/task-assistant`), the flow guide (`references/flow.md`), and agents (new `qc`, new `spec-checker`, trimmed `qa`, changed `product-owner`). Graphify work is last and gated on a real run.

**Tech Stack:** Node ESM (≥20), `node:test`, no new npm dependencies; Graphify as an external CLI.

**Spec:** `docs/superpowers/specs/2026-12-19-task-assistant-design.md`

## Global Constraints

- No new npm dependencies; drivers and Playwright keep installing into `~/.nqt/runtime` when needed.
- Section headings and labels in work files and `formats.md` stay in English; content is in the owner's `LANGUAGE`.
- Questions to the owner go through AskUserQuestion, recommended option first (existing rule).
- Never push, merge or open PRs/MRs; never write to a non-local DB (existing rules, runner disallow list unchanged).
- Step order: `setup, analysis, screens, risk, brief, architect, checklist, test-design, free-qa, design, plan, plan-check, implement, review, converge, report, done`.
- Flag values: `mode` ∈ `interactive|auto`, `testMode` ∈ `run|review`, `ticketSystem` ∈ `gitlab|github|manual`.
- Q&A log ids: `<file-stem>-Q<n>` (e.g. `ba-Q1`, `spec-check-Q2`), `start-1..3`, `approval-<n>`, `free-<n>`, `F<n>`; answered-by ∈ `owner|product-owner|lead`.
- `converge.maxRounds` default `3`; checklist rounds max `2`.
- Summary folder: `WORK/summary/{index.md, qa-log.md, test-results.md, img/}`.
- Lock: SHA-256 of `test-scenarios.md` in `state.json` → `testsLock: { hash, at, round }`.
- Version after this plan: `0.17.0` in `plugin/.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json`.

## Review Focus

- A ticket started on 0.16.x (state has step `qa`, no `checklist`/`converge`, no `mode`) is resumed with `/nqt:task-assistant` — it opens at the equivalent step, asks the 3 questions once, and loses nothing. Test in Task 1.
- Vietnamese text with diacritics and line breaks in a question or answer (`--text-file`, `--answer`) — stored and rendered byte-for-byte in `qa-log.md`. Test in Task 2.
- The same question asked twice (resume after `/clear` re-asks a waiting question) — one log entry, not two; a second answer replaces nothing silently but adds a dated revision line. Test in Task 2.
- `test-scenarios.md` with only line-ending changes (CRLF vs LF on Windows) — not reported as "changed after lock". Test in Task 4.
- A test report linking an image that does not exist, or two images with the same file name from different folders — `summary` reports the missing one and keeps both others without overwriting. Test in Task 5.

---

### Task 1: State — new step order, choices, migration

**Files:**
- Modify: `plugin/scripts/lib/state.mjs` (STEPS, flags, `migrateState`, `reopenFrom`)
- Modify: `plugin/scripts/nqt.mjs` (`state` command: string flags, `--reopen`; `start`: `choices:` and `converge rounds:` lines)
- Test: `tests/unit/state.test.mjs`

**Interfaces:**
- Produces:
  - `export const STEPS` — the order in Global Constraints.
  - `newState()` flags: `{ hasUI, architect, fast, auto, mode: null, testMode: null, ticketSystem: null }`, plus `testsLock: null`, `rounds: { checklist: 0, converge: 0, feedback: 0 }`.
  - `setFlag(workDir, flag, value)` — booleans as today for `hasUI|architect|fast|auto`; `mode|testMode|ticketSystem` accept only their listed strings (else throw `bad value for <flag>: <v>`).
  - `export function migrateState(s) -> s` — called inside `readState`: renames step `qa` → `converge` (keeping its status), adds missing steps as `pending`, drops unknown steps, adds missing flags/fields with defaults, recomputes `current`.
  - `export function reopenFrom(workDir, step) -> state` — sets `step` and every later step to `pending`, clears `waitingFor`.
  - CLI: `state <WORK> --flag mode=auto --flag testMode=review --flag ticketSystem=gitlab`, `state <WORK> --reopen review`.
  - `start` prints `choices: <mode> · <testMode> · <ticketSystem>` or `choices: missing`, and `converge rounds: <n>` (from `project.md` → `converge.maxRounds`, default 3).

- [ ] **Step 1: Write the failing tests**

```js
test('new step order has checklist and converge, no qa', () => {
  assert.deepEqual(STEPS, ['setup','analysis','screens','risk','brief','architect','checklist','test-design','free-qa','design','plan','plan-check','implement','review','converge','report','done']);
});
test('migrateState turns a 0.16 state into the new order', () => {
  const old = { project: 'p', ticket: '1', current: 'qa', steps: { setup:'done', analysis:'done', screens:'skipped', risk:'skipped', brief:'done', 'test-design':'done', 'free-qa':'done', architect:'skipped', design:'done', plan:'done', 'plan-check':'done', implement:'done', review:'done', qa:'running', report:'pending', done:'pending' }, flags: { hasUI: true, architect: false, fast: null, auto: null }, waitingFor: null };
  const s = migrateState(structuredClone(old));
  assert.equal(s.steps.converge, 'running');
  assert.equal(s.steps.qa, undefined);
  assert.equal(s.steps.checklist, 'pending');
  assert.equal(s.current, 'checklist');
  assert.deepEqual([s.flags.mode, s.flags.testMode, s.flags.ticketSystem, s.testsLock], [null, null, null, null]);
});
test('string flags are validated', () => {
  const w = tmp(); writeState(w, newState('p', '1'));
  setFlag(w, 'mode', 'auto'); setFlag(w, 'testMode', 'review'); setFlag(w, 'ticketSystem', 'manual');
  assert.deepEqual([readState(w).flags.mode, readState(w).flags.testMode, readState(w).flags.ticketSystem], ['auto', 'review', 'manual']);
  assert.throws(() => setFlag(w, 'mode', 'fast'), /bad value for mode: fast/);
});
test('reopenFrom sets the step and every later one back to pending', () => {
  const w = tmp(); writeState(w, newState('p', '1'));
  for (const s of STEPS.slice(0, -1)) setStep(w, s, 'done');
  const s = reopenFrom(w, 'review');
  assert.deepEqual(['implement','review','converge','report'].map((x) => s.steps[x]), ['done','pending','pending','pending']);
  assert.equal(s.current, 'review');
});
```

(The 0.16 migration case is Review Focus line 1: `current` lands on the first unfinished step, `checklist`, so the lead runs the new check once before continuing.)

- [ ] **Step 2: Run** `node --test tests/unit/state.test.mjs` — expected FAIL (`migrateState`/`reopenFrom` not exported, STEPS differ).

- [ ] **Step 3: Implement** in `state.mjs`, then the CLI parts in `nqt.mjs` (`--reopen`, string flags, `start` lines). `CLEAR_AFTER` stays `['free-qa', 'plan-check', 'implement']`.

- [ ] **Step 4: Run** `npm test` — expected: state tests pass. Other suites that hard-code the old step list (e.g. `batch2.test.mjs` guide test, `autopilot.test.mjs`) may now fail; they are fixed in Tasks 6 and 8 — record each failing test name in the ledger and continue.

- [ ] **Step 5: Commit** `git commit -am "state: new step order, run choices, migration from 0.16"`

---

### Task 2: Q&A log

**Files:**
- Create: `plugin/scripts/lib/qalog.mjs`
- Modify: `plugin/scripts/nqt.mjs` (new `ask`; `answer` gains `--by`, `--reason`, `--red-line`, accepts prefixed ids; `state --clear-wait --answer … --by …`)
- Test: `tests/unit/qalog.test.mjs`

**Interfaces:**
- Produces (all in `qalog.mjs`; storage `WORK/summary/qa-log.json`, rendered to `WORK/summary/qa-log.md` after every write):
  - `logQuestion(work, { id, text, step, at = now }) -> entry` — same `id` already present: keep the first text, return existing.
  - `logAnswer(work, { id, answer, by, reason = '', redLine = false, at = now }) -> entry` — throws `no question <id> in the log` if not asked; a second answer for the same id appends to `revisions` (dated) and becomes the current answer.
  - `questionText(file, q) -> string` — the text of question `Q<n>` in an "Owner questions" format file (the bullet that starts with `Q<n>`, up to the next `Q<m>` bullet or heading).
  - `missingAnswers(work) -> string[]` — ids asked but never answered.
  - `renderLog(entries) -> string` — red-line entries first, then by `at`; each entry as in the spec (`### <id> — <text>`, `- Bước`/`Step`, `- Trả lời`/`Answer`, `- Người trả lời`/`Answered by` (with `[RED LINE]`), `- Lý do / nguồn`/`Reason`). Labels in English (headings rule); content verbatim.
- CLI:
  - `ask <WORK> --id <id> (--text "…" | --text-file f) [--step s]`
  - `ask <WORK> --from <file> --q Q1,Q3 [--step s]` → ids `<stem>-Q1`, `<stem>-Q3` (stem = file name without extension, e.g. `ba`, `spec-check`).
  - `answer <WORK> --q ba-Q1 --a "…" [--by owner|product-owner|lead] [--reason "…"] [--red-line]` — also still writes to `ticket-brief.md` → Owner answers as today (`--by-po` kept as alias of `--by product-owner`).
  - `state <WORK> --clear-wait --answer "…" [--by …]` — logs the answer for the id(s) in `waitingFor.text` when they are log ids.

- [ ] **Step 1: Write the failing tests**

```js
test('ask then answer renders one entry with the exact text', () => {
  const w = tmp();
  logQuestion(w, { id: 'start-2', text: 'Chạy ticket dạng tự động hay tương tác?\nChọn một.', step: 'start' });
  logAnswer(w, { id: 'start-2', answer: 'Tự động', by: 'owner' });
  const md = readFileSync(join(w, 'summary', 'qa-log.md'), 'utf8');
  assert.match(md, /### start-2 — Chạy ticket dạng tự động hay tương tác\?\nChọn một\./);
  assert.match(md, /Answered by: owner/);
  assert.deepEqual(missingAnswers(w), []);
});
test('asking the same id twice keeps one entry; a second answer is a revision', () => {
  const w = tmp();
  logQuestion(w, { id: 'ba-Q1', text: 'A?' }); logQuestion(w, { id: 'ba-Q1', text: 'A?' });
  logAnswer(w, { id: 'ba-Q1', answer: 'x', by: 'owner' }); logAnswer(w, { id: 'ba-Q1', answer: 'y', by: 'owner' });
  const log = JSON.parse(readFileSync(join(w, 'summary', 'qa-log.json'), 'utf8'));
  assert.equal(log.length, 1);
  assert.equal(log[0].answer, 'y');
  assert.equal(log[0].revisions.length, 1);
});
test('red-line answers come first; unanswered ids are reported', () => {
  const w = tmp();
  logQuestion(w, { id: 'ba-Q1', text: 'normal' }); logQuestion(w, { id: 'architecture-Q1', text: 'money' }); logQuestion(w, { id: 'ba-Q2', text: 'open' });
  logAnswer(w, { id: 'ba-Q1', answer: 'a', by: 'product-owner' });
  logAnswer(w, { id: 'architecture-Q1', answer: 'b', by: 'product-owner', redLine: true });
  const md = readFileSync(join(w, 'summary', 'qa-log.md'), 'utf8');
  assert.ok(md.indexOf('architecture-Q1') < md.indexOf('ba-Q1'));
  assert.match(md, /\[RED LINE\]/);
  assert.deepEqual(missingAnswers(w), ['ba-Q2']);
});
test('answer without ask throws; questionText reads a work file', () => {
  const w = tmp();
  assert.throws(() => logAnswer(w, { id: 'ba-Q9', answer: 'x', by: 'owner' }), /no question ba-Q9 in the log/);
  const f = join(w, 'ba.md');
  writeFileSync(f, '## Questions\n- `Q1` · **Excused** · Học sinh vắng có phép có tính phí không?\n- `Q2` · **Late** · Đi muộn?\n');
  assert.match(questionText(f, 'Q1'), /Học sinh vắng có phép có tính phí không\?/);
  assert.doesNotMatch(questionText(f, 'Q1'), /Đi muộn/);
});
```

- [ ] **Step 2: Run** `node --test tests/unit/qalog.test.mjs` — expected FAIL (module not found).

- [ ] **Step 3: Implement** `qalog.mjs` and the CLI changes. Read text files as UTF-8; write JSON then render.

- [ ] **Step 4: Run** `node --test tests/unit/qalog.test.mjs tests/unit/brief.test.mjs` — expected PASS (brief tests prove `answer` still writes Owner answers).

- [ ] **Step 5: Commit** `git commit -am "qa-log: every question asked and answered, recorded by script"` (add new files).

---

### Task 3: Ticket tracker auth

**Files:**
- Create: `plugin/scripts/lib/ticketauth.mjs`
- Modify: `plugin/scripts/nqt.mjs` (`ticket-auth` command)
- Test: `tests/unit/ticketauth.test.mjs`

**Interfaces:**
- Produces: `ticketAuth(system, { run = defaultRun } = {}) -> { status: 'ok'|'not-logged-in'|'missing-tool', tool: 'glab'|'gh', login: string, detail: string }` — `run(cmd) -> { status, stdout, stderr, error }` (spawnSync-shaped). `missing-tool` when `error.code === 'ENOENT'` or exit 127; `not-logged-in` for any other non-zero; `login` = `glab auth login` / `gh auth login`.
- CLI: `ticket-auth --system gitlab|github` prints one line `ticket-auth: <status> (<tool>)` plus `login: <cmd>` when not ok; exit 0 only for `ok`. `--system manual` prints `ticket-auth: manual (no tool)` and exits 0.

- [ ] **Step 1: Write the failing tests** — three cases with a fake `run`: exit 0 → `ok`; exit 1 with stderr "not logged in" → `not-logged-in` and `login: 'glab auth login'`; `{ error: { code: 'ENOENT' } }` → `missing-tool`. Plus `github` maps to `gh auth status`.
- [ ] **Step 2: Run** `node --test tests/unit/ticketauth.test.mjs` — expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — expected PASS.
- [ ] **Step 5: Commit** `git commit -am "ticket-auth: check glab/gh login before a ticket starts"` (add new files).

---

### Task 4: Test lock and the new check-work gates

**Files:**
- Create: `plugin/scripts/lib/testlock.mjs`
- Modify: `plugin/scripts/lib/workcheck.mjs` (`CHECKS`: add `checklist`, `converge`, `report`; remove `qa`; `test-design` accepts reasoning P1 in review mode)
- Modify: `plugin/scripts/nqt.mjs` (`lock-tests` command)
- Test: `tests/unit/testlock.test.mjs`, `tests/unit/workcheck.test.mjs`

**Interfaces:**
- Consumes: `readState`, `writeState` (Task 1), `missingAnswers` (Task 2).
- Produces:
  - `lockTests(work) -> { hash, at, round }` — hash of `test-scenarios.md` with CRLF normalised to LF; increments `round`; saves into `state.testsLock`; logs a lead entry `lock-<round>` ("Test scenarios locked") answered `locked` by `lead`.
  - `lockStatus(work) -> { locked: boolean, intact: boolean }`.
  - CLI `lock-tests <WORK>` prints `tests locked (round <n>): <hash first 12>`.
  - check-work problem texts (exact):
    - `test-scenarios.md changed after it was locked: changes go through qa and a new approval, then lock-tests`
    - `test-scenarios.md is not locked yet (run lock-tests after the owner approves it)`
    - `spec-check.md has no verdict (write "Verdict: complete" or the questions)`
    - `qa-report.md has no "Spec to code" table (each TC → where it is implemented → its scenarios' results)`
    - `<id> was asked but has no answer in summary/qa-log.md`
    - `summary/test-results.md does not mention <TCn>`
  - `CHECKS.checklist`: `spec-check.md` exists and has `Verdict:` line or at least one `spec-check` question id pattern `Q\d+`.
  - `CHECKS.converge`: lock present and intact; every TC in the brief has a result in `qa-report.md` (rule moved from old `qa`); a heading matching `spec to code`; `Test data` section (moved from old `qa`).
  - `CHECKS.report`: `missingAnswers(work)` empty; lock intact; every TC in the brief appears in `summary/test-results.md`.
  - `test-design` in `testMode=review`: a bug ticket's `P1` counts when it is present as text (no baseline files needed) — today's rule already only checks `P\d+`; add a test proving review mode passes without `qa/baseline/`.

- [ ] **Step 1: Write the failing tests** — `testlock.test.mjs`: lock then unchanged → intact; edit a line → not intact; rewrite the same content with CRLF → intact (Review Focus 4); `round` increments. `workcheck.test.mjs`: converge without lock → the "not locked yet" text; after editing → the "changed after" text; missing "Spec to code" → its text; report with an asked-unanswered id → `<id> was asked …`; report missing TC2 in test-results → its text; checklist without verdict → its text; with `Verdict: complete` → none. Replace the old `qa` test with the converge equivalent.
- [ ] **Step 2: Run** `node --test tests/unit/testlock.test.mjs tests/unit/workcheck.test.mjs` — expected FAIL on the new cases.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — expected PASS.
- [ ] **Step 5: Commit** `git commit -am "test lock and check-work gates for checklist, converge and report"` (add new files).

---

### Task 5: Summary folder

**Files:**
- Create: `plugin/scripts/lib/summary.mjs`
- Modify: `plugin/scripts/nqt.mjs` (`summary` command)
- Test: `tests/unit/summary.test.mjs`

**Interfaces:**
- Consumes: `readState` (Task 1), the log files (Task 2).
- Produces: `buildSummary(work) -> { index: string, copied: string[], missing: string[] }`:
  - Writes `summary/index.md`: ticket title (first heading of `ticket.md`), the three choices, current step, counts from `qa-log.json` (asked, answered, red-line), links `qa-log.md`, `test-results.md`, `../final-report.md`.
  - For `summary/test-results.md` (written by `qc` with image links to their original paths such as `../ui/tc2/375.png` or `../qa/tc3.png`): copies each linked image into `summary/img/`, rewrites the link to `img/<name>`; name = `<parent-folder>-<file>` when two sources share a file name (Review Focus 5); a link whose file is missing stays as is and is listed in `missing`.
  - Refreshes the UI part from `WORK/ui/report.json` between markers `<!-- nqt:ui:start -->` / `<!-- nqt:ui:end -->` (replaced, never duplicated); no report → markers untouched.
  - Running twice gives the same files.
- CLI `summary <WORK>` prints `summary: <n> image(s) copied, <m> missing` and each missing path (≤ 5 lines).

- [ ] **Step 1: Write the failing tests** — a temp WORK with `ticket.md`, `state.json` (choices set), `summary/qa-log.json`, `summary/test-results.md` linking `../ui/a/375.png` and `../qa/b/375.png` (both exist) and `../qa/gone.png` (missing), and `ui/report.json`: assert both images copied under distinct names, links rewritten, `missing` = `['../qa/gone.png']`, index lists the choices and links; run again → identical file contents and one UI block.
- [ ] **Step 2: Run** `node --test tests/unit/summary.test.mjs` — expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — expected PASS.
- [ ] **Step 5: Commit** `git commit -am "summary: index, embedded images, UI section"` (add new files).

---

### Task 6: Autopilot runner for task-assistant

**Files:**
- Modify: `plugin/scripts/lib/autopilot.mjs` (`sessionPrompt`, `runAutopilot` feedback)
- Modify: `plugin/scripts/nqt.mjs` (`autopilot`: `--feedback <file>`, stop messages)
- Test: `tests/unit/autopilot.test.mjs`

**Interfaces:**
- Produces:
  - `sessionPrompt({ ticket, project, feedback })` — invokes skill `nqt:task-assistant` with args `"<project> <ticket> --auto"`; when `feedback` (a path) is given, adds the line `Feedback round: read "<feedback>" first and fix only what it asks (the lead's sorting is in it).`; the red-line sentence is replaced by `Red lines are decided by the product-owner agent and marked [RED LINE]; do not stop for them.`
  - `runAutopilot({ …, feedback })` passes it to every session prompt.
  - Stop messages say `/nqt:task-assistant <ticket>` instead of `/nqt:work-ticket`; `needs-owner` text: `waiting for you: <detail> — open /nqt:task-assistant <ticket> to answer`.

- [ ] **Step 1: Update the tests first**: the existing prompt assertion becomes `/nqt:task-assistant" and args "shop 7 --auto"/`; add a test that `feedback` adds the feedback line and the red-line line is present; add a test that the progress line counts against the new `STEPS.length` (17).
- [ ] **Step 2: Run** `node --test tests/unit/autopilot.test.mjs` — expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — expected PASS.
- [ ] **Step 5: Commit** `git commit -am "autopilot: sessions run task-assistant, red lines do not stop, feedback rounds"`

---

### Task 7: Agents — qc, spec-checker, qa, product-owner

**Files:**
- Create: `plugin/agents/qc.md`, `plugin/agents/spec-checker.md`, `plugin/shared/checklists/spec-quality.md`
- Modify: `plugin/agents/qa.md`, `plugin/agents/product-owner.md`, `plugin/agents/dev.md` (TDD from locked scenarios when `writeTests: yes`)
- Modify: `plugin/scripts/lib/docs.mjs` (`BRIEFS` and `AGENT_FILES` for `qc`, `spec-checker`; `qa` loses run-mode files)
- Modify: `plugin/shared/formats.md` (work-files rows: `spec-check.md`, `summary/…`, `feedback-<n>.md`; `qa-report.md` gains "Spec to code"; `state.json` flags, `testsLock`, `rounds`; `project.md` → `converge.maxRounds`, remove `graphify: on|off`)
- Test: `tests/unit/agents.test.mjs`

**Interfaces:**
- Consumes: file names and check-work texts from Tasks 2, 4, 5.
- Agent contracts (frontmatter `name`, `description`, `model: sonnet`, `tools`):
  - `qc` — tools `Read, Grep, Glob, Bash, PowerShell, Write`. Inputs `WORK`, `testMode`, `ROUND`. Runs every locked scenario by its "Verify by" (`testMode=review` → all `code`); never edits `test-scenarios.md` or code; writes `qa-report.md` (results, evidence, Test data, **Spec to code** table) and `summary/test-results.md` (summary table first; per TC: user words, how checked, result, evidence with image links to original paths; "Rounds" section). For each failure proposes a triage `dev | qa | unclear` with evidence (TC text · code `file:line` · expected by scenario). Return ≤15 lines: counts, failures with triage, files.
  - `spec-checker` — tools `Read, Grep, Glob, Write`. Reads `ticket-brief.md`, `screens.md`, `architecture.md` if present, the checklist; writes `spec-check.md` with `Verdict: complete` or questions in the Owner questions format (ids `Q<n>`, logged as `spec-check-Q<n>`). Never edits the brief.
  - `spec-quality.md` — the checklist items from spec §5.6 (vague words, contradictions, edge cases: empty/duplicate/too long/no permission/network error, states: empty/loading/error, data and permission rules, every requirement has a TC, every TC verifiable).
  - `qa` — modes `design` and `update` only. `design`: as today, plus `testMode=review` → every scenario `Verify by: code`, `P…`/`R…` written as reasoning on code, local DB reads allowed. `update`: add or adjust only the scenarios a changed spec/plan needs, mark them, never touch unchanged ones. Run-mode section removed.
  - `product-owner` — at a red line: decide with the narrowest option that keeps today's behaviour, add `[RED LINE]` to the decision header in `po-decisions.md`, and return it in the `Q<n>:` lines as `Q<n>: <decision> [RED LINE]`; never return `owner-decides`.
  - `dev` — when `writeTests: yes`, write tests from the locked scenarios' expectations before code; never edit `test-scenarios.md`.
- `agents.test.mjs`: `AGENTS` gains `qc`, `spec-checker`.

- [ ] **Step 1: Update `agents.test.mjs`** (AGENTS list) and add a test: `brief-for qc` and `brief-for spec-checker` print without error and include the `qa-report.md` / `spec-check.md` rows. Run `node --test tests/unit/agents.test.mjs` — expected FAIL.
- [ ] **Step 2: Write the agent files, checklist, formats and docs.mjs changes.**
- [ ] **Step 3: Run** `node --test tests/unit/agents.test.mjs tests/unit/brief.test.mjs` — expected PASS.
- [ ] **Step 4: Commit** `git commit -am "agents: qc runs and triages, spec-checker, qa designs only, red lines decided"` (add new files).

---

### Task 8: The task-assistant skill and flow

**Files:**
- Create: `plugin/skills/task-assistant/SKILL.md`
- Move: `plugin/skills/work-ticket/references/flow.md` → `plugin/skills/task-assistant/references/flow.md`, same for `superpowers-bridge.md` (`git mv`)
- Delete: `plugin/skills/work-ticket/`, `plugin/skills/auto-ticket/`
- Modify: `plugin/scripts/lib/docs.mjs` (`GUIDES` paths), `plugin/skills/retro/SKILL.md`, `plugin/agents/setup.md`, `plugin/agents/system-explainer.md`, `plugin/scripts/lib/config.mjs` (comment), `plugin/scripts/nqt.mjs` (comments), `README.md`, `tests/e2e/checklist.md`
- Test: `tests/unit/agents.test.mjs` (`SKILLS`), `tests/unit/batch2.test.mjs` (guide per step)

**Interfaces:**
- Consumes: every command from Tasks 1–6, agents from Task 7.
- `SKILL.md` content (frontmatter `name: task-assistant`, description saying it is the only entry point for working a ticket, interactive or automatic):
  1. Start: `start` as today; `choices: missing` → one AskUserQuestion with the 3 questions (recommended first per spec §5.1: tracker from `detect-host`; interactive when `project.md` is missing else auto; run when `runApp`/`appUrl` set else review); log them with `ask --id start-1..3` + `answer --by owner`; tracker → `ticket-auth`, not ok → show the login command, offer "logged in, retry" / "paste the ticket instead"; save with `state --flag`.
  2. `mode=auto` → start the runner in the background (old auto-ticket steps), report the log path; runner already running → show the last log lines; runner stopped unfinished → one question "continue automatically / switch to interactive" (cost-cap → also ask the new cap).
  3. `mode=interactive` → run the flow here (old work-ticket sections 1–7, with `/nqt:task-assistant` in the `/clear` text).
  4. Questions rule: **every** question to the owner or to product-owner is logged with `ask` first and answered with `answer --by …`; red-line answers with `--red-line`.
  5. After report: `summary`, then "Is the result good enough to finish?" → good → `state --set report=done` and remind to review and push; not good → `ask --id F<n>` + `answer` with the comment, write `feedback-<n>.md` with the sorting (code / test / small change / large change), then: code → dev fix, `state --reopen review`; test → qa fix, approve, `lock-tests`, `state --reopen converge`; small change → `answer` into brief, qa update, approve, lock, dev fix, `state --reopen review`; large → propose a new ticket. `mode=auto` → runner with `--feedback`.
- `flow.md` changes:
  - order and display names as Global Constraints; new sections `## checklist`, `## converge`; `## qa` removed.
  - `architect` before `checklist`; `test-design`: dispatch `qa` with `testMode`, check-work, **approval checkpoint**, then `lock-tests`.
  - `checklist`: dispatch `spec-checker`; questions → ask/answer → `ba MODE=brief` → re-check, max 2 rounds; then "Spec ready?" approval; `check-work --step checklist`.
  - `plan-check`: after pass, `qa MODE=update` only when the spec/plan changed since test design (then approve + lock), then **plan approval checkpoint** (task list: what, which TCs, which files); changes → writing-plans again.
  - `converge`: rounds up to `converge rounds` from `start`: app-check (run mode), `doctor --install playwright` (run + browser), dispatch `qc` with `ROUND` ∥ `ui-checker` (run + UI); all pass → `check-work --step converge`, done; failures → lead decides triage from qc's proposal (dev → `dev MODE=fix` → `reviewer` on the fix; qa → `qa` fix → approval → `lock-tests`; unclear → ask → brief → fix the wrong side); round limit → interactive: ask "2 more rounds / stop and report"; auto: stop, failures first in the report.
  - `report`: final-report, then `summary`, `check-work --step report`, then the "good enough?" loop from SKILL.md.
  - `fast-path`: skips screens, risk, architect, checklist, design, separate planning round and plan approval; keeps test approval + lock and converge.
  - autopilot section: red lines decided by product-owner (`[RED LINE]`, `answer --red-line`), never `--wait`.
- `batch2.test.mjs` already iterates `STEPS`: it passes once `checklist` and `converge` sections exist.

- [ ] **Step 1: Update tests first**: `SKILLS = ['task-assistant', 'ask-system', 'retro', 'add-pattern']`; add a test that `plugin/skills/work-ticket` and `plugin/skills/auto-ticket` do not exist and no file under `plugin/` or `README.md` mentions `/nqt:work-ticket` or `/nqt:auto-ticket`. Run `node --test tests/unit/agents.test.mjs tests/unit/batch2.test.mjs` — expected FAIL.
- [ ] **Step 2: Create the skill, move the references, delete the old skills, update flow.md and the other files listed.**
- [ ] **Step 3: Run** `npm test` — expected all pass.
- [ ] **Step 4: Commit** `git add -A plugin README.md tests && git commit -m "task-assistant: one entry point, reference flow, old commands removed"`

---

### Task 9: Graphify — real run (gate)

**Files:**
- Modify: `plugin/scripts/lib/graphify.mjs` (only after the run)
- Create: `tests/fixtures/graphify/graph.json` (a small real output, fictional code)
- Test: `tests/unit/graphify.test.mjs`

This task needs Graphify installed on the machine. **Stop and ask the owner** to install it (or to allow installing it) before Step 1 — it is a side effect outside the repo. If the owner declines, ledger the ruling, skip Tasks 9–11, and say so in the final message.

- [ ] **Step 1: Run Graphify on a fixture** (`tests/fixtures/clinic` and `tests/fixtures/school-a/api`), from a scratch copy so nothing is written into the repo. Record: command used, output files and the `graph.json` node/edge shape, build time, and whether any network call or API key is needed for a code-only run (check its docs and `--help`; run with network-related env vars unset).
- [ ] **Step 2: Decide** — no code-only, offline mode → **stop and report to the owner** (spec §5.7: do not make it required). Otherwise ledger the facts.
- [ ] **Step 3: Write the failing test** — `callersFromGraph(outDir, '<a function in the fixture>')` returns the real callers from the saved `graph.json` fixture.
- [ ] **Step 4: Run** `node --test tests/unit/graphify.test.mjs` — expected FAIL if the guessed format differs; fix `graphify.mjs` to the real format; add `importsFromGraph(outDir, file) -> string[]` if the format carries imports.
- [ ] **Step 5: Run** the same command — expected PASS. **Commit** `git commit -am "graphify: read the real output format"` (add the fixture).

---

### Task 10: Graphify — required, cached build

**Files:**
- Modify: `plugin/scripts/lib/runtime.mjs` (doctor check `graphify`, `required: true`)
- Modify: `plugin/scripts/lib/graphify.mjs` (`codeStamp`, `ensureGraph`)
- Modify: `plugin/scripts/nqt.mjs` (`graph-build` command; `start` MISSING text names how to install Graphify)
- Test: `tests/unit/graphify.test.mjs`, `tests/unit/runtime.test.mjs`

**Interfaces:**
- Consumes: Task 9's install command and format.
- Produces:
  - `codeStamp(projectRoot) -> string` — sha256 of `git rev-parse HEAD` per repo + `git status --porcelain` + content hashes of the files it lists.
  - `ensureGraph(projectRoot, outDir, { build = buildGraph } = {}) -> { status: 'built'|'reused'|'failed', note }` — compares with `outDir/stamp.txt`; same → `reused`; else build, write stamp on success; build failure → `failed` (never throws).
  - CLI `graph-build --project p [--root dir]` → output in `DATA/work/<p>/_graph/`, prints `graph: built|reused|failed: <note>`; exit 0 in all three cases.
  - `doctor`: `graphify` check `required: true`; `start` MISSING line includes the install command found in Task 9.

- [ ] **Step 1: Write the failing tests** — `ensureGraph` with a fake `build`: first call `built`, second call with no change `reused`, after writing an untracked file `built` again, fake build returning `{ ok: false }` → `failed`. `runtime.test.mjs`: doctor lists `graphify` as required (use a PATH without it → `ok: false`).
- [ ] **Step 2: Run** `node --test tests/unit/graphify.test.mjs tests/unit/runtime.test.mjs` — expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` — expected all pass. Tests that call `start` and expect success must set PATH/stub so `graphify` resolves; fix them in this step.
- [ ] **Step 5: Commit** `git commit -am "graphify: required, rebuilt only when the code changed"`

---

### Task 11: Graphify — scripts use the graph; setup and review build it

**Files:**
- Modify: `plugin/scripts/lib/trace.mjs` (`walkCallers` accepts `graphCallers`), `plugin/scripts/lib/radius.mjs` (`blastRadius` accepts `graphCallers`), `plugin/scripts/lib/impact.mjs` and the `radius`/`risk-signals` commands in `nqt.mjs` (pass the graph when `DATA/work/<p>/_graph/graph.json` exists)
- Modify: `plugin/agents/setup.md` (run `graph-build`; `failed` → one line to the lead), `plugin/skills/task-assistant/references/flow.md` (`review`: run `graph-build` first; `failed` → note under Not scanned)
- Test: `tests/unit/impact.test.mjs` or `tests/unit/radius.test.mjs`

**Interfaces:**
- Consumes: `callersFromGraph(outDir, symbol) -> [{ file, symbol }]` (Task 9).
- Produces: `walkCallers({ …, graphCallers })` and `blastRadius({ …, graphCallers })` where `graphCallers(fnName) -> [{ file, symbol }]` (absent → today's behaviour). Callers found only by the graph are added with `via: ['graph']`; `impact` places from them carry `certainty: 'suspected'` and reason `caller found by the code graph`.
- `siblings` is not changed (it compares similar code, not callers). *(Ruling: the spec listed it; the graph carries call edges, not similarity.)*

- [ ] **Step 1: Write the failing test** — a fixture where a caller uses the function through an alias/dynamic dispatch that name search misses, with a fake `graphCallers` returning it: the caller appears with `via: ['graph']`; without `graphCallers` the result equals today's.
- [ ] **Step 2: Run** the test file — expected FAIL.
- [ ] **Step 3: Implement**, then the prompt lines in `setup.md` and `flow.md`.
- [ ] **Step 4: Run** `npm test` — expected all pass.
- [ ] **Step 5: Commit** `git commit -am "impact, radius: add callers from the code graph; setup and review build it"`

---

### Task 12: Version and README

**Files:**
- Modify: `plugin/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` (`0.17.0`), `README.md` (Use table: only `/nqt:task-assistant`, `/nqt:ask-system`, `/nqt:retro`, `/nqt:add-pattern`; the 3 start questions; summary folder; requirements: Graphify)

- [ ] **Step 1: Edit**, then run `npm test` — expected all pass (manifest test checks the two versions match).
- [ ] **Step 2: Commit** `git commit -am "v0.17.0"`
