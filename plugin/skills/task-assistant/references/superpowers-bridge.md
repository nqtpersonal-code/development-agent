# Dev phase with superpowers (design → plan → plan-check → implement)

## dev-rules — owner preferences for every superpowers skill and dev subagent

State these explicitly whenever you invoke a superpowers skill or dispatch a dev subagent:

- **Checkpoints**: after each part of its work the subagent appends what it learned and what is left to `WORK/progress/<name>.md`, and reads that file first when it exists (a connection that drops ends the agent; its replacement must not read everything again). State this in every planning, coding and fix prompt.
- Design docs, plans and notes go to `WORK/` (not `docs/superpowers/...` in the repo) and are **not committed**.
- No git worktree (skip `superpowers:using-git-worktrees`): the ticket already has its own folder and DB.
- Never run `superpowers:finishing-a-development-branch`; never push, merge or open PRs. Local commits on the feature branch are fine; with several repos, each task names its repo and git runs inside that repo.
- Tests follow `writeTests` in project.md: `yes` → write the tests during implementation, in the project's own style, from the locked scenarios of `WORK/test-scenarios.md`; `no` → no test files, frameworks or scripts.
- **Unit tests, lint and type checks wait for the end.** Write unit tests but never run them, and never run lint, a type check or `lint-changed`, in any step before `final-checks` — not per task, not before a commit, not in a review. They all run once, after the owner says the result is good enough. This wins over every superpowers step that says to run tests (red-green, "run the test suite", verification before completion): report "tests written, not run (owner's rule)" instead, never "tests pass". Only exception: a git hook of the project that runs them on commit; never bypass it (`--no-verify`), fix what it reports.
- Each task is checked by a **quick self-check**: one smallest call or page load shows the change (build only when the app needs it to run) — not by re-running the locked scenarios (QC runs them in the test rounds).
- Test data: the smallest possible, created only after `nqt.mjs db-check` passes, recorded and removed afterwards in `WORK/implementation-notes.md` ("rules.md → Local DB guard"). Non-ASCII text goes through UTF-8 files ("rules.md → Commands").
- Use the library versions the project has installed ("rules.md → Surgical changes", point 5); add or upgrade no dependency the ticket does not need.
- Touch exactly the brief's **must patch** points, never **do not touch** ones, in the brief's Fix mode, at the narrowest point on the ticket's path.
- The plugin path is `PLUGIN`; never search the disk for it or read plugin sources.
- No questions to the owner from dev subagents: they return them to the lead.

The lead keeps the main session thin: planning, plan fixes, coding and fixes run in **subagents**, for every ticket size. Only brainstorming (it talks with the owner) and subagent-driven-development (it dispatches its own subagents) run in the main session.

## design

**Approved proposal** (`start` prints `proposal: approved`) and the brief has no open questions → **skip** without asking anyone: the approach was settled with the owner.
Otherwise ask the owner (an approval checkpoint, logged with `ask --id approval-next`; recommendation first) whether to run brainstorming again before coding:
- recommend **skip** when the brief has no open questions and either `architecture.md` exists or the change is small (few change points, risk `quick` or none);
- recommend **run** when the architect step was skipped and the change is not small, or something is still undecided.

**Skip** → write `WORK/spec.md` as a short pointer: the brief's criteria, change points and fix mode, plus `architecture.md` (or a link). `S --set design=skipped`.

**Run** → invoke `superpowers:brainstorming` in this session with:

> Owner preferences: see dev-rules (design doc `WORK/spec.md`, not committed). Requirements are settled in `WORK/ticket-brief.md` (approved), with `WORK/screens.md`, `WORK/trace/impact.md`, `WORK/test-scenarios.md`, `WORK/questions.md` and `WORK/architecture.md` if present; do not re-ask what they answer. Decide technical matters yourself (record them in the spec); ask the owner only about choices that change what users get, in plain language with real data. Present the design as a short natural-language summary. Every question you put to the owner is logged first (`node "PLUGIN/scripts/nqt.mjs" ask "WORK" --id approval-next --text-file <f> --step design`) and its answer recorded (`node "PLUGIN/scripts/nqt.mjs" answer "WORK" --q <id> --file <f> --by owner`, `<f>` holding the owner's words only). Do not continue into writing-plans: the lead dispatches planning separately.

`S --set design=done`.

## plan

Dispatch **one general-purpose subagent** with `model=sonnet` (not this session) with:

> Use the superpowers:writing-plans skill. Spec `WORK/spec.md`, brief `WORK/ticket-brief.md`, impact `WORK/trace/impact.md`, locked test scenarios `WORK/test-scenarios.md` (read only), and `WORK/proposal.md` if approved (its "How it will be done" guides the order and size of the tasks, its mockups show the screens, its "Technical direction" is advice on where the code goes and what it reuses; the brief and the code win, and say in the plan where you leave it; with `Parts`, plan only the items of the part on `Part now:`). Save the plan to `WORK/plan.md`. When the plan has more than 4 tasks, give every task three lines under its title: `**Needs:** Task 1, Task 2` (or `none`: code that must exist first), `**Contract:** provides C1; uses C2` (leave empty when none) and `**Files:** `a.ts`, `b.ts`` (every file it creates or edits); and add a `## Contracts` section at the top, a table with one row per interface two tasks share: `| C1 | GET /api/x | `classId`, `month` | `id`, `name`, `rate` | ` (contract · route or function name · request fields in backticks · response fields in backticks). Name every field the other side will read or send: `contract-check` looks for the route and each field in the code of the tasks. A task that only uses a contract does not wait for the task that provides it. Put every file a task edits in its `Files`: two tasks that edit one file must have a `Needs` between them. Write each task heading as `### Task <n>: <title>`; a contract has exactly one task that provides it (the others `uses` it); the plan has no step that runs unit tests, lint or a type check (write the test file, never run it: they wait for the final checks), and a step that takes minutes (a migration, a full build) is marked slow and asked for once; run `plan-waves` before handing the plan over. Follow the owner preferences printed by `node "PLUGIN/scripts/nqt.mjs" guide --step dev-rules`. Every task that creates a class, module or function table names its structure (pattern or "direct"), its axis of extension and any old path left alone (rules.md → Design for extension; never plan the move or rewrite of existing logic outside the brief's must-patch points). Every task names the TCs it serves and the must-patch places it changes (file paths as in the brief). The plan covers code changes (with their unit tests when `writeTests: yes`) plus each task's quick self-check only; no step runs unit tests, lint or a type check; regression and scenario checks belong to the test rounds (QC), do not plan them. When feedback on an earlier plan is given, apply it. Do not ask about the execution method: the lead decides. Return ≤10 lines: task count, TCs per task, anything you could not place.

`S --set plan=done`.

## plan-check

1. `node "PLUGIN/scripts/nqt.mjs" plan-check "WORK"` — every TC has a task, every must-patch place is in the plan, no do-not-touch place is, and (when the tasks declare `Needs`) the order is sound: no cycle, no unknown task, every used contract has a provider, no file edited by two tasks without an order. `plan-waves "WORK"` prints the waves.
2. **Small ticket** (≤ 4 plan tasks, ≤ 3 must-patch points, no smell rated `full`, no architect step), or an **approved proposal** with no smell rated `full` and no architect step: the script is the check.
   **Otherwise**: also dispatch `nqt:plan-checker` once (`ROUND=1`); it grades findings `blocker / should / note`.
3. Blockers (script failures or plan-checker blockers) → dispatch one general-purpose subagent (`model=sonnet`) to fix the plan:
   > Fix `WORK/plan.md` for exactly these findings: <findings>. Change only what they need. Never remove or weaken how any TC is checked; if a finding seems to need that, return it instead of applying it. Return ≤5 lines.
   Then re-run the script; re-dispatch `nqt:plan-checker` only with `ROUND=2` and `FINDINGS=<its blockers>` to confirm those points (no full re-check). `should`/`note` findings are passed to implementation, not fixed in the plan.
4. Blockers left after round 2, or any "needs owner" finding → show them in plain words and ask (logged).
5. **Scenarios after the plan**: only when the spec or the plan changed what is built since the scenarios were locked (a new or changed criterion, a must-patch place or server call the scenarios do not reach) → dispatch `nqt:qa` with `MODE=update`, `TEST_MODE`, the changed files and `CASES=<what changed>`; then the test scenarios approval checkpoint and `node "PLUGIN/scripts/nqt.mjs" lock-tests "WORK"` again. Nothing changed → skip.
6. **Plan approval checkpoint** (not on the fast path): show the plan in short — per task: what it does in user words, which TCs it serves, which files it touches — and ask for approval (logged with `ask --id approval-next`; autopilot: the product-owner). Changes requested → record them, re-dispatch the plan subagent of `## plan` with the remarks (writing-plans again), then this step from 1.
7. `S --set plan-check=done` (it prints the `/clear` boundary: follow it).

## implement

Pick by the plan, not the plan-check rule: **Small** when the plan has ≤ 4 tasks and no smell is rated `full` (whether the architect step ran does not matter here); otherwise **Large or risky**. Tell the owner in one sentence which and why.

- **Small** → dispatch `nqt:dev` with `MODE=plan` (it runs `superpowers:executing-plans` on `WORK/plan.md` under the dev rules and writes `WORK/implementation-notes.md`).
  Then invoke `superpowers:requesting-code-review` in this session for the whole branch (its reviewer is a subagent, `model=sonnet`; say that tests are written but not run, by the owner's rule); apply its fixes through `nqt:dev` with `MODE=fix` if needed. Save its verdict and findings (≤20 lines) to `WORK/superpowers-review.md`.
- **Large or risky** → invoke `superpowers:subagent-driven-development` in this session with plan, spec and dev-rules; the execution method is chosen. Dispatch every implementer (first dispatch and fresh fix-round implementers) as `nqt:dev` with `MODE=task` and the nqt inputs, keeping the skill's implementer prompt as the task; reviewers stay as the skill dispatches them, with `model=sonnet`. When it finishes (its own final review included), save that review's verdict and findings to `WORK/superpowers-review.md`.
  **Waves** — run `node "PLUGIN/scripts/nqt.mjs" plan-waves "WORK"`. `parallel: yes` (the tasks declare `Needs` and at least two are independent) → do not dispatch the tasks one by one: for each wave in order, dispatch every task of the wave **in one message** (at most 3), each as `nqt:dev` with `MODE=task` and `WAVE=yes`. Then `node "PLUGIN/scripts/nqt.mjs" wave-commit "WORK" --root "PROJECT_ROOT" --wave <n>`: it commits each task's own files, one commit per task; it stops, committing nothing, when a file changed that no task of the wave declared (find who touched it, undo it or fix the plan, then run it again). `wave-commit` also runs `contract-check` first and stops on a mismatch (the route or a named field missing in the provider's code, the route missing in a consumer's). After the commit, one quick check for the whole wave (a build or one call, as the dev rules allow) before the next wave. A task that returns `BLOCKED` or contradicts the brief stops the waves as it stops a sequential run. `parallel: no` → as above, one task after the other. Tasks that touch the database run alone (the script does it); the superpowers review runs once at the end, as above.

Stop and come back to the owner when a subagent reports something that contradicts the brief, another place with the same behaviour (a late change point), or a change to how data is stored or a server call the plan did not contain — offer the architect step for it.

**Fixes** (from review, the test rounds or a feedback round): dispatch `nqt:dev` with `MODE=fix` and `FINDINGS=<the findings>`.

Before it: `nqt.mjs check-work "WORK" --step implement --root "PROJECT_ROOT"` (with `--root` it also checks that the change is committed and the working tree holds nothing forgotten) — problems → re-dispatch the same agent once with the problem list; still problems → tell the owner what is missing.

`S --set implement=done` (it prints the `/clear` boundary: follow it).
