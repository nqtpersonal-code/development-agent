# nqt file formats

`<dataDir>` defaults to `~/.nqt` (moved once from `~/.claude/nqt`) (override with env `NQT_DATA_DIR`).
`<plugin>` is the installed plugin folder; scripts run as
`node <plugin>/scripts/nqt.mjs <command>`. `<work>` below means
`<dataDir>/work/<project>/<ticket>/`.

## Data directory

```
<dataDir>/
├── config.md                    language, reviewRules.personal, pluginSourceDir, nicknames
├── review-rules/                personal review rules (*.md), default location; a rule file may start with front matter `appliesTo: ["*.sql", "api/**"]` (globs): it is then read only when a changed file matches
├── patterns/<pack>/index.md     global pattern library
├── runtime/                     only the DB drivers your projects use (pg, mysql2 or mssql) and playwright, each installed when first needed
├── retro/changes.md             every workflow or agent change a retro applied, with the measure to watch (read by the next retro)
├── reviews/<project>/<branch>/  /nqt:review-branch results: checks.md (written by script; ids S, R, F, P), reach.md, review.md (a verdict per id under "## Script checks", checked by `check-work --step review-branch`)
├── projects/_map.json            remembered project names (git remote → project, or folder → project)
├── projects/<project>/
│   ├── project.md
│   ├── ui.md                    project design context (owner-confirmed)
│   ├── pitfalls.md              known traps (added only by /nqt:retro)
│   ├── structure-choices.md     the owner's structure decisions (written by `nqt.mjs structure-choice`; the architect does not ask again about an area already decided)
│   ├── review-rules/            team review rules (*.md)
│   ├── patterns/<pack>/         project patterns (override global ones)
│   └── tracer/{adapter.json,tests.json}
└── work/<project>/
    ├── _questions/<YYYY-MM-DD>.md   /nqt:ask-system logs
    ├── _graph/                      code graph (`graph-build`): an extra source of callers
    └── <ticket>/                    one ticket's work files (below)
```

## project.md

Frontmatter (all optional except `name`); body holds free notes for agents.

```
---
name: <display name>
aliases: [<other names used for this project>]
language: vi                     # override config language for this project
designBias: ask                  # ask | extensible | minimal; overrides config.md for this project (rules.md → Design for extension)
gitHost: github | gitlab           # from `nqt.mjs detect-host`
gitHostname: <github.com, gitlab.com or the self-hosted name>
repo: <owner/repo or group/subgroup/repo>   # where the issues live (with several repos: the one holding issues)
baseBranch: dev                  # or main
branchPattern: feature/{ticket}-{slug}
commitConvention: <e.g. conventional commits, or "follow git log">
runApp: <command(s) to start each component, with absolute paths so app-check can tell which folder runs>
appPolicy: auto                 # auto = the team starts and stops the app; ask = ask the owner first (app-stop needs --approved); owner-runs = only the owner starts and stops it, and app-check accepts whatever answers on the ports
runTests: <command that runs all unit tests once from the project folder, or none>
runChecks: <lint and type check, e.g. npm run lint && npm run typecheck, or none>   # both run only in the final checks, after the owner says the result is good enough; automatic sessions are refused these commands
writeTests: no                  # yes = the project requires automated tests for changes (written during implementation, run in the final checks); no = never add tests or test frameworks
appUrl: http://localhost:5173      # the web app; its port is checked with nqt.mjs app-check
apiUrl: http://localhost:3101      # the server, when separate
dbEngine: postgres | mysql | sqlserver
dbUrl: <only if not taken from an env file>
dbEnvFile: <path relative to project folder, e.g. api/.env, or src/App/appsettings.Development.json>
dbConnectionName: DefaultConnection   # for appsettings JSON (ADO.NET connection string; SQL Server, Npgsql, MySQL)
dbEnvVar: DATABASE_URL           # or omit and use DB_HOST/DB_PORT/... parts
confirmedLocalHosts: []
loginAccount: <test account for the local app>
converge:
  maxRounds: 3                   # converge rounds before asking (or stopping, in autopilot)
graph:                           # nqt.mjs related; all optional
  depth: 3
  requiredMax: 12                # more required tables → the tracer suggests splitting
  junctionMaxExtraColumns: 2     # data columns a link table may have and still count as a junction
  hubs: []                       # tables never walked through (e.g. users, tenants)
  notHubs: []                    # tables never treated as hubs
extraSources:                    # requirement sources besides the ticket, read by ba like the ticket's comments (read-only)
  - { name: <label>, path: <file in the project> | command: <read-only command>, when: <words in the ticket that make it apply; omit = always> }
reviewRulesDir: <folder in the project holding the team's review rules; read from the checkout, a file there wins over the data-folder copy of the same name>
severityMap: { blocking: important, security: critical, suggestion: minor, nit: minor }   # the team's severity words → critical | important | minor (these are the defaults)
deliverables:                    # files every ticket must carry; the reviewer checks them
  - { path: <path with {ticket}>, who: dev | lead, what: <what it says> }
systemDocsDir: <folder of the project's own system description; the code-tracer reads the matching file before any search>
ignoreDirty: []                  # globs of generated files setup may restore without asking when they are the only change
branchPrefixes: { bug: bugfix, hotfix: hotfix }   # ticket kind or label → branch prefix (default feature)
---
```

Components (front end, back end, workers) live in `tracer/adapter.json`.

## tracer/adapter.json

```
{ "version": 1,
  "components": [{ "name": "api", "root": "api", "kind": "be" }, { "name": "web", "root": "web", "kind": "fe" }],
  // or, when each ticket folder holds one clone per repo: { "name": "web", "remote": "group/frontend", "path": "src", "kind": "fe" }
  "aliases": { "<table>": ["<model or helper spelling>"] },
  "dbAccessPatterns": ["<regex>"], "routePatterns": ["<regex: (method)(path) or (path)>"],
  "apiClientPatterns": ["<regex: (method)?(path)>"], "apiBase": "/api/v1",
  "jobPatterns": ["<regex>"],
  "assumptions": [{ "id": "...", "description": "...", "check": { "fileExists": "path" } | { "pattern": "regex", "inRoot": "dir" } }] }
```

`kind` is `be`, `fe`, `worker` or `shared`. `tracer/health.json` is the snapshot taken when the adapter was built or last updated (`nqt.mjs tracer-health --save`); each run compares against it to detect an outdated adapter. `tests.json` is a list of
`{ "name", "start": { "table", "column" }, "expect": [{ "file", "viaIncludes"? }] }`.

## state.json (in `<work>`)

```
{ "project", "ticket", "current": <step>, "steps": { <step>: "pending|running|waiting|done|skipped" },
  "waitingFor": null | { "kind": "question|approval|clear-suggestion", "text", "since" },
  "flags": { "hasUI": true|false|null, "architect": true|false|null, "fast": true|false|null, "auto": true|false|null, "proposal": "make|skip", "mode": "interactive|auto", "testMode": "run|review", "ticketSystem": "gitlab|github|manual" },
  "testsLock": null | { "hash", "at", "round" },   // sha-256 of test-scenarios.md after approval (nqt.mjs lock-tests)
  "rounds": { "checklist": 0, "converge": 0, "feedback": 0 },
  "planCheckRounds": 0, "files": { <name>: <path> }, "updatedAt" }
```

Steps in order: `setup, proposal, analysis, screens, risk, brief, architect, checklist,
test-design, free-qa, design, plan, plan-check, implement, review, converge,
report, final-checks, done`.
Manage it with `nqt.mjs state <work> --init <project> <ticket> | --resume | --set step=status | --flag hasUI=true | --wait kind text | --clear-wait [--answer "…"] | --reopen <step> | --next-round checklist|converge`. `--clear-wait --answer` records the answer on the log ids before the first `:` of the wait text, and refuses (wait kept) when they are not in the log. `--reopen` sets the step and every later one back to pending and moves their result files to `history/<n>/`.

## Ticket work files (in `<work>`)

Scripts read these files (`nqt.mjs check-work`, `plan-check`), so whatever the
owner's language: **section headings keep their English name** (a translation may
come first: "Điểm cần thay đổi (Change points)"), **categories are written in
English** (`must patch`, `do not touch`, `re-check`), criteria are `TC1…TCn`, and
every must-patch row names its file (`path/to/file.ext:line` or a link). The text
under the headings is in the owner's language. An empty section says "none".

| File | Written by | Content |
|---|---|---|
| `ticket.md` | setup | ticket title, body, comments, labels, link (verbatim) |
| `trace/impact.json` | code-tracer (script) | raw impact result |
| `trace/related.json` | code-tracer (`nqt.mjs related`) | tables linked to a start table, per table: depth, dir (down / up / mixed), confidence, sources, via, junction, hub, more (cut at the depth limit), required, names; `required` lists the tables impact.md must account for (`check-work` checks it); `tooMany` → suggest splitting; `notes` (e.g. schema unavailable) |
| `trace/impact-<branch>.md` | code-tracer (`BRANCH`) | one branch of a split trace, same format as impact.md; merged by `TASK=merge` |
| `trace/adapter-draft.json` | code-tracer (survey) | draft tracer adapter before the owner's answers |
| `trace/facts.md` | code-tracer (`TASK=facts`) | one line per question of ba.md → Need from tracer: `- N<n> · Answer: …` or `- N<n> · Cannot tell: <why, who or what can>`; `check-work` and the short path wait for all of them |
| `trace/impact.md` | code-tracer | `## Invariants` (`- I1 · <what must always hold> — file:line`, or `none — why`) and `## State changes` (`| from | to | allowed |`, or `none — why`). Technical part: `## Places` (confirmed places with file:line, certainty, chains, each `read` / `write` / `derive`), `## Cuts and hubs` (each hub or depth-limit table of related*.json: `opened with depth <n>` or `skipped — <why>`; also each caller `impact` and `radius` left unopened at their depth limit: `- <function> · opened — …` or `skipped — <why>`). Owner part: affected screens/functions in natural language with links; **Variants** (same rule implemented differently, with what differs); **Change points** (each fragment the ticket's behaviour lives in: must patch / do not touch / re-check, with link and radius); smells involved; **What else this could break**; **Already in the system** (odd data or behaviour not caused by the ticket); **Checked and rejected** (candidates opened and ruled out, with why, so a later step or a re-check does not chase them again); "Not scanned" list; real example rows from the DB |
| `trace/recheck-<n>.md` | code-tracer (re-check) | one doubted conclusion: right / wrong / why, with links |
| `risk.md` | risk-analyst | per smell: owner part (what is fragmented, options A patch-and-preserve / B fix-the-smell / hybrid with immediate and later risk, recommendation) and technical part (measured signals per option, files touched, regression scenarios) |
| `ba.md` | ba | requirement groups (each rule with `Example:`), source comparison table, contradictions, `## Impact groups` (one line per group: other flows, roles, reports, notifications, money, existing data, permissions — the impact or `none — <why>`), `## Can the data tell them apart` (`- <groups> · yes: <evidence>` or `· no → Q<n>`, or `- no rule depends on a classification — <why>`), questions (owner question format, each with `Example:`), draft criteria, Ticket kind (bug / change / feature), UI touched, screen design needed (yes/no + reason), Need from tracer |
| `screens.md` | screen-designer | screen flow (mermaid), per-screen content (tabs, filters, fields, buttons, messages, navigation), desktop + mobile layout, real data examples |
| `mockup/index.html` | screen-designer | optional static clickable mockup |
| `ticket-brief.md` | ba (`MODE=brief`, from ba/screens/trace/risk + owner answers); Owner answers added by `nqt.mjs answer` | see below |
| `test-scenarios.md` | qa (`design`, and `update` for changed spec or plan); locked by hash after approval | per scenario: id (TCn / Xn / Rn / Pn = reproduction of a bug, run before the fix), steps in user language with real data, expected result, **Verify by** (`code` / `api` / `browser`) with one-line reason, `Kind:`, `Priority: P1|P2|P3`, `Data check:` (or `Data missing:` with how to create it), `Changes:` when it writes (rows and values before), `Impact: <group>` / `Pitfall: P<n>` when it checks one; TCs that cannot be verified; the decision ids each scenario checks (`Checks: proposal-Q2`) and `## Decisions without a scenario` (`- <id>: <why>`), so every answered `…-Q<n>` of the Q&A log is named; count per method. With `testMode=review` every scenario is `code`, and `P…`/`R…` are reasoning on the code |
| `spec-check.md` | spec-checker | `Verdict: complete`, or questions in the Owner questions format (ids `Q<n>`, logged as `spec-check-Q<n>`) with evidence |
| `corrections.md` | orchestrator | the owner's corrections given at an approval (brief, spec, screens), appended, never rewritten: one entry per approval — `- <date> · <approval log id> · <the owner's words, verbatim>`; every `ba MODE=brief` reads it (`CORRECTIONS_FILE`) and keeps each correction in the brief |
| `questions.md` | orchestrator | free Q&A log: question, answer (natural language + links), certainty (`high` / `medium` / `low` / `not found`, with how to confirm below high), proposed brief changes marked `pending decision` until the end of free Q&A, then `fixed in <section>` or `dropped` |
| `events.md` | orchestrator, through `nqt.mjs event` | mistakes found after the step that made them, one line each: `- <date> · E<n> · <kind> · found at <step> · started at <step> · could catch: <step> (<why>) · <one sentence>`; kinds requirement, design, test, code, test-method, environment, process; why missing-instruction, skipped, missing-data, tool-limit. Read by the retro |
| `architecture.md` | architect | Technical part: DB/migration changes, legacy data handling, API, flow, reuse, risks. Owner part: business-impacting decisions as questions |
| `spec.md` | superpowers:brainstorming | design spec |
| `plan.md` | superpowers:writing-plans | implementation plan |
| `plan-check.md` | plan-checker | verdict pass/revise, round, findings graded blocker / should / note, "needs owner" items |
| `questionnaire.md` | ba (`MODE=questionnaire`) | questions the owner cannot decide alone, written for someone else in plain words: summary, per question the situation with real data, options with consequences, recommendation, and a Replies block (`Q<n>:` lines) to paste back |
| `po-decisions.md` | product-owner (autopilot) | per question: decision, source (`[TICKET]`, `[PAST <ticket>]`, `[CODE]`, `[SAFEST]`) with quote or link, confidence, **Must hold** (`I<n> · kept | broken — …` or `none — why`; field names in English), what would change if the owner chose differently; a red line is decided too (narrowest option keeping today's behaviour) and its header carries `[RED LINE]`; nothing is left undecided |
| `po/past-decisions.md` | `nqt.mjs decisions` | the owner's own decisions in earlier tickets of the project and the structure choices (answers given by the product-owner agent are left out) |
| `autopilot.log` | `nqt.mjs autopilot` | one line per session the runner started: step reached, cost, why it stopped; agents starting and ending; a command the permission layer refused; for an agent or session that was cut, the last tool it called |
| `implementation-notes.md` | dev | for a bug ticket a `## Hypotheses` section (3–5 ranked, testable causes and what each test showed); tasks done, commits per repo, self-check results, test data created and removed, contradictions with the brief, late change points |
| `superpowers-review.md` | orchestrator | superpowers' code review of the branch: verdict and findings (≤20 lines) |
| `review.md` | reviewer | findings (severity, business consequence, link), rules used or "no rules", Technical appendix |
| `scenario-check.md` | spec-checker (`TASK=scenarios`) | one line per scenario: `- <id> · asked | not asked | contradicts — <why>` |
| `qa-report.md` | qc | `Verdict: FAIL | READY | NOT ENOUGH CONFIDENCE` first (as `nqt.mjs qc-verdict` computes it, with its reasons), one `- B<n> · <scenario> · step <k> · Critical|High|Medium|Low · Suspected: system|requirement|test · …` line per failure (ids kept across rounds), app-check result (run mode), one line per scenario id (every TC / P / X / R of `test-scenarios.md`) with pass / fail / not tested on that line and its evidence (data before/after, responses, screenshots, or `file:line` in review mode), **Spec to code** table (each TC → where it is implemented, `file:line` → its scenarios' results; no place found = not matched), Test data (created / removed, or "none"), not tested, Already in the system, per failure a proposed triage `dev` / `qa` / `unclear` |
| `summary/test-results.md` | qc | summary table first; per TC: the user's words, how it was checked, result, evidence with image links to the original paths relative to `summary/` (e.g. `../ui/tc2/375.png`); **Rounds** section; the UI part sits between `<!-- nqt:ui:start -->` and `<!-- nqt:ui:end -->` markers written once, empty, and filled by `nqt.mjs summary` |
| `summary/index.md`, `summary/qa-log.md`, `summary/img/` | `nqt.mjs summary` | overview, every question and answer, images copied from `ui/` and `qa/` with links rewritten (agents never copy images) |
| `feedback-<n>.md` | orchestrator | the owner's remarks for feedback round `n` verbatim; one checkbox item per decided point (`- [ ] <code / test / small change / large change>: …`, ticked `- [x]` once its fix is committed; ticked items are never redone); a `## Requirement changes` section of `Q<k>` bullets (logged as `feedback-<n>-Q<k>`); a last line `Reopen: <step>` |
| `ui/report.json` | ui-checker | the only shape: `{ "screens": [ { "url", "issues": [ { "viewport", "type", "selector", "detail" } ], "screenshots": [ "<path>" ] } ] }`, one entry per screen, each the unchanged result `ui-check` wrote to `ui/<screen-slug>/report.json` (a screen it could not reach has `notChecked: <why>` in place of `issues`); `nqt.mjs summary` reads it and reports any other content as "not checked" |
| `ui/ui-report.md` | ui-checker | the findings in user language, with the screenshots per viewport under `ui/<screen-slug>/` (qc's qa-report.md points to it) |
| `history/` | `nqt.mjs state --reopen`, `lock-tests`, `proposal --next-part` | `history/part-<n>/`: the work files of part n of a ticket in parts (brief, scenarios, plan, notes, results), moved when the next part starts; `history/<n>/`: the results moved away by the n-th reopen (`review.md`, `superpowers-review.md`, `qa-report.md`, `summary/test-results.md` with `summary/img/`, `ui/`, `final-report.md`, those the reopened steps make again), for reference only, never a current result; `history/test-scenarios.lock-<r>.md`: the scenarios as approved at lock round r |
| `autopilot.lock` | `nqt.mjs autopilot` | pid and start time of the runner working on this ticket; a second one refuses to start while that pid is alive; removed when the runner stops |
| `proposal.md` | proposer; `Status:` by `nqt.mjs proposal --approve` | what will be done, approved by the owner before the analysis: Understanding, Work items (`G<n>`: today (each `Today:` line ends `→ G<n>` or `→ unchanged`; every must-patch file of the impact map is reached by one), afterwards, example, also affected, mockup), How it will be done, Mockups (`M<n>` with their file), Seen nearby (`S<n>`, optional, never work items), Parts (optional: `- Part <n> · G…` per part, and `Part now: <n>` under `Status:`), Technical direction (optional, advice only), Not doing, Assumptions, Questions. `Status: draft` or `approved (<date>)`; `state.json` → `proposal` holds the fingerprint of the approved text and mockups ("rules.md → Proposal") |
| `proposal/notes.md` | orchestrator | what the owner said while the proposal was made, verbatim and dated |
| `proposal/mockups/` | screen-designer (`MODE=proposal`), or files the owner gave | one static HTML page or picture per mockup (`M1.html`, …) |
| `proposal/questions.md` | system-explainer, through the orchestrator | answers on how the system works today, with links |
| `proposal/risk.md` | risk-analyst (`STAGE=proposal`) | as `risk.md`, before the analysis |
| `proposal/architecture.md` | architect (`STAGE=proposal`) | as `architecture.md`, before the brief: can it be done, options, existing data |
| `proposal/approaches.md` | orchestrator | the ways to meet the need that were weighed, and the owner's choice |
| `final-checks.json`, `checks/` | `nqt.mjs final-checks` | result of the project's unit tests (`unit-tests`) and lint / type check (`lint-types`): pass / fail / none, accepted failures with the reason, the state of the code they ran on; full output in `checks/<name>.log` |
| `summary/review-guide.md`, `summary/technical-facts.md` | `nqt.mjs summary`, `tech-facts` | the guide lists every answered question (options, chosen answer, who answered, why), ordered must review → should review → reference by fixed rules; the facts are read from git (files and functions changed, database, routes, configuration) |
| `final-report.md` | orchestrator | starts with **Needs your review** (the must and should questions of `review-guide`; `report-embed` adds under it the assumptions of the approved proposal with the criteria that rest on them, and the invariants the review marked `not sure` or `broken`) and ends with **Technical notes** (what each changed function does now, every database file with its table or column, routes, configuration); in autopilot then a **Decisions made for you** section (from `po-decisions.md`: red lines, then those that differ from the approved proposal, then the rest lowest confidence first, each with what would change); what changed (natural language), TC → where implemented → which test proves it, review and QA results, not tested, **Already in the system before this ticket** (seen, not changed; one line each with a link and a suggested title for its own ticket; first those tagged `[same need]` — implied by the need but not on the owner's list, from `ba.md` → Found beyond the list, `proposal.md` → Seen nearby, review and implementation notes), Technical part: commits and diff summary |

### ticket-brief.md sections

1. Summary (natural language, 3–5 lines)
2. Requirements (grouped)
3. Acceptance criteria — `TC1…TCn` (a dropped or deferred one stays as `TC<n> · (dropped: <question id>)`), each with a source label; screens named by what the user sees
4. Screens (from `screens.md`, or "no UI change")
5. Impact summary (from `trace/impact.md`, owner part), including variants
6. Change points — table: place (user-facing name + file link) · category (`must patch` / `do not touch` / `re-check`, in English) · sibling group · owner decision
7. Fix mode — `Refactor allowed: yes/no` (from the ticket or the owner; default no) and, per smell, the chosen option from `risk.md`
8. Assumptions — what was taken as given without asking, one line each with why ("only the Students page: the ticket names it"), or `none`; shown to the owner with the brief
9. Differences from the proposal — with an approved `proposal.md` only: items added, left out or changed, why, and which answer decided it, or `none`
10. Owner answers (`- <file>-Q<n> → answer`, dated, the owner's words verbatim; the further lines of a long answer are indented under its bullet and belong to it; only answers to questions from a work file — start, approval, free Q&A and feedback answers live in `summary/qa-log.md` only)
11. Open questions — must be empty before design
12. Pitfalls checked — when the project has a `pitfalls.md`: one line per trap, `- P<n> · applies — handled by … | does not apply — <why>` (P<n> as `nqt.mjs pitfalls` numbers them); `architecture.md` carries its own when the technical design ran, and `check-work --step test-design` reads that one first

## Owner questions

Agents that need the owner's decision write each question as:

- `Q<n>` · **header** (≤12 characters, e.g. "Excused") · the question in one sentence, with screens, fields and real data the owner recognises;
- **options**: 2–4 short labels with one-line consequences; the **recommended option first**, marked "(Recommended)" in the configured language; a question with no sensible options is marked `open`;
- **evidence**: one or two lines with real data and links (the lead shows them before asking);
- **depends on**: `Q<k>` when it only makes sense after another answer, else `none`.

The lead asks independent questions together (up to 4 per batch).

## pitfalls.md entry

```
- <YYYY-MM-DD> · ticket <id> · <trap in one sentence> ([file:line](path#Lx))
```

Only traps ("every students query must filter deleted_at"), never business rules.

## Pattern pack index.md

```
---
title: <name>
teaches: <one line>
languages: [typescript, java, any]
frameworks: [react, nestjs, any]
layers: [ui, server, db, architecture]
situations: [<when to use>]
---
<files in the pack and what each covers>
```
