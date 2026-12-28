# nqt — a natural-language agent team for tickets

A Claude Code plugin. You describe things in plain words; the agent team handles the
technical side: reads the ticket, traces the real code and database, asks you when
something is unclear, designs screens, writes test scenarios, codes (through
superpowers), reviews, tests and reports. It never pushes.

## Supported

- JavaScript/TypeScript: NestJS, Express, React, Vue, Angular, Prisma, hand-written SQL.
- .NET: ASP.NET Core (controllers, minimal APIs, MVC, Razor Pages), Blazor, EF Core, Dapper, stored procedures, connection strings in `appsettings*.json`; Angular/React front ends alongside.
- Databases whose structure is read: PostgreSQL, MySQL, SQL Server (including stored procedures, views and triggers). SQLite is recognized (its local-host check works) but its schema is not read yet. Other engines still work through text search.
- Tickets from GitHub and GitLab (including self-hosted), via `gh`/`glab`; any other tracker works by pasting the ticket text.

## Requirements

- Claude Code, Node.js 20+ (24 recommended), Git.
- The **superpowers** plugin installed.
- **Graphify** (required): the team builds a map of the project's code with it before every ticket, as one more check against missing something. Install: `pip install --user graphifyy==0.9.131` (if pip reports an SSL certificate error, add `--use-feature=truststore`). It needs Python 3.11.5 or newer, below 3.15 (what the package declares). It runs on this machine only: no code is sent out. It does not have to be on your PATH (the plugin also looks where `pip install --user` puts it); to use another command, set `NQT_GRAPHIFY_CMD`.
- `gh` / `glab` (optional; without them you paste the ticket text).

Nothing else is required up front. The helper libraries are installed one by one, only when a project needs them: a project on SQL Server gets the SQL Server driver, one on PostgreSQL gets the PostgreSQL driver, and the browser for UI checks is downloaded the first time a ticket with screens reaches its test rounds.

Check what is installed: `node "<installed-plugin-folder>/scripts/nqt.mjs" doctor` (add `--root "<project-folder>"` to see what that project needs).

## Install (user scope only)

**Option 1 — from a folder on this machine (or an unzipped export):**

```
claude plugin marketplace add "<path-to-the-plugin-folder>"
claude plugin install nqt@nqt-local --scope user
```

**Option 2 — from a private GitHub repo:** the machine must be logged in to GitHub (`gh auth login` or an SSH key), then

```
claude plugin marketplace add <account>/<repo>
claude plugin install nqt@nqt-local --scope user
```

Do not install at project scope (`--scope project`): that writes into the team repo's `.claude/settings.json`.

**Helper libraries (nothing to do):** the first `/nqt:task-assistant` in a project installs the driver for that project's database into the data folder. To do it yourself, or to add another one: `node "<installed-plugin-folder>/scripts/nqt.mjs" doctor --install` (inside the project folder: installs what its database needs), or name them: `doctor --install mssql playwright` (`pg`, `mysql2`, `mssql`, `playwright`, or `all`).

(The installed plugin folder is usually `~/.claude/plugins/cache/nqt-local/nqt/<version>/`.)

## Use

Open Claude Code **in the ticket's project folder**, then:

| Command | What it does |
|---|---|
| `/nqt:task-assistant <ticket>` | works a whole ticket (issue number, with or without `#`, or the issue link) — the only command for it. The first time, it asks a few questions and remembers them for the ticket: whether you want to **approve a proposal first** (see below), where the ticket lives (GitLab, GitHub, or pasted in), **interactive** (you answer every question and approve each checkpoint) or **automatic** (a background run where a product-owner agent answers every question itself, from the ticket, your earlier decisions and how the system already works, within a cost cap: $10 by default, or `max $5` in the command; it does not stop at red lines such as bulk data changes, money calculations, permissions or personal data: it picks the narrowest option that keeps today's behaviour, tags it `[RED LINE]` and lists those first for you to review before you push), and whether tests run the real app or are checked by **code review only**. Every question and answer lands in the ticket's `summary/` folder with readable test results; at the end it asks whether the result is good enough and reworks what you comment on. If a session stops or you run `/clear`, run the command again: it continues where the ticket stopped. Never pushes |
| `/nqt:ask-system` | answers questions about the current system |
| `/nqt:retro <ticket>` | lessons learned after a ticket (best in a fresh session) |
| `/nqt:add-pattern <folder>` | adds a best-practice pattern pack to the library |
| `/nqt:review-branch <branch> [--base <b>] [--project <name>]` | reviews one or more branches without a ticket: your and the team's review rules, project pitfalls, checks switched off, where changed names are still used, schema, access and data scope. Results in the data folder under `reviews/`; never checks out or pushes |
| `/nqt:gather-feedback <ticket> [--mr \| --ticket-comments]` | collects open review threads, failed pipeline jobs (end of their logs) and the ticket's comments, read-only; checks each point against the code, sorts it (code wrong, real bug, opinion, not a bug, there before, not related, not enough information) and turns what you pick into a feedback round. Never writes to the tracker |

**Stopping early in automatic mode.** `autopilot --until <step>` (ask for it when starting an automatic run) stops after that step, for example to read the brief or the test scenarios before any code is written.

**Mistakes found late are counted.** When a later step finds a mistake of an earlier one, the lead writes it to the ticket's `events.md` (which step made it, which could have caught it, why). `/nqt:retro` reads these across tickets and proposes a workflow change only when the same problem shows in two tickets (one when it was serious), and every change it applies is logged with a measure, so a change that makes things worse can be undone.

**Proposal first.** When you say yes, the team reads the code, then shows you what it intends to do before anyone starts: each thing to add or change (today → afterwards, with a real before/after example when a rule or formula changes), mockups as HTML pages for new or rearranged screens, what it will not do, what it assumes, and its questions. You correct it as often as you like; nothing goes on until you approve, and an automatic run refuses to start before that. After the approval the team does not ask about it again. If something has to differ later, you are asked; in an automatic run the product-owner agent decides, and the report lists it right after the red lines as different from what you approved. Say no for a ticket that is small and clear. This replaces the separate clarify command.

**Upgrading:** the older ticket commands are replaced by `/nqt:task-assistant`; a ticket already in progress continues with it.

The project name comes from the folder's `git remote`: every ticket folder cloned from the same repo shares one project profile. To use another name (for example to group the front-end and back-end repos under one profile), put it before the ticket: `/nqt:task-assistant shop 123`; the name is remembered.

The first time with a project, the team detects what it can and asks you a few questions to build the project profile and, when needed, a tracer adapter (with its own tests); later tickets reuse them.

**Small tickets** (a bug or a change with at most three places to patch, no new screen, no change to how data is stored or to a server call) get a **short path** offer after analysis: it skips screen design, risk analysis, technical design, brainstorming and the separate planning round; test approval, review and the test rounds still run.

**What the impact scripts read:** code by name, the database's tables and relations, its functions, views (also views built on views), triggers and unique or check rules, and, when the project has `typescript` and a `tsconfig.json`, the references the TypeScript compiler knows. They print what they could not see and the callers they left unopened.

**Cost cap (automatic mode):** the cap applies to each automatic run, not to the whole ticket. Continuing a stopped run, and each feedback round you send back to automatic, starts a new run with its own cap; `WORK/autopilot.log` shows what each run cost. To stop a run, ask `/nqt:task-assistant <ticket>` to stop it: the runner and its Claude session both end. If the runner was killed and its last session still works, no second one is started beside it.

**Cost:** each agent has its own model, whatever model your session uses: Haiku for easy work (setup, UI checker), Opus for the technical design (architect), Sonnet for all the others. The lead of an automatic run uses Sonnet; in interactive mode the lead is your own session, so start it on Sonnet to save more. To change one agent, add it to `config.md`:

```
agentModels:
  reviewer: sonnet
```

**Unit tests, lint and type checks run once, at the end.** When the project requires unit tests (`writeTests: yes`), they are written with the code but not run. After you say the result is good enough, the final checks run all of them (`runTests`, `runChecks` in `project.md`); what this ticket broke is fixed, what was broken before is shown to you. If a fix changes behaviour, the test scenarios run again.

## Connecting to a GitLab (or GitHub) project

Nothing to configure by hand in most cases:

1. Log in once with the matching CLI:
   - GitHub: `gh auth login`
   - GitLab: `glab auth login` (self-hosted: `glab auth login --hostname <host>`)
2. Run `/nqt:task-assistant <ticket>` from inside the project (git remote must
   point at the repo). The `setup` step runs `nqt.mjs detect-host`, which
   parses the git remote and tells GitHub apart from GitLab by hostname
   (`github.com` / `gitlab.com`), or, for self-hosted hosts, by asking
   `gh`/`glab` whether that hostname is already logged in.
3. The result (`gitHost`, `gitHostname`, `repo`) is written to the project's
   `project.md` so it is only detected once.

If the repo has several remotes, or the host can't be told apart, setup
asks you once; you can also edit `gitHost` / `gitHostname` / `repo` in
`project.md` by hand.

Fetching a ticket then runs with your own CLI session (no token is ever
stored by the plugin):

```
gh issue view <id> --repo <owner/repo> --json title,body,labels,comments,url
glab issue view <id> --comments --repo <group/subgroup/repo>
```

## Connecting to the project's local database

Also automatic. During `setup`, `nqt.mjs setup-detect` scans the project for:

- `.env` / `.env.*` files (not `*.example`/`*.sample`) — a DB URL variable,
  or a `*_HOST/*_PORT/*_NAME` group (engine guessed from the variable name,
  the port, or the DB driver in the nearest `package.json`);
- `appsettings*.json` (.NET) — `ConnectionStrings`, parsed as ADO.NET
  connection strings (`Server=`, `(local)`, `(localdb)\...` all resolve to
  `localhost`).

Only the **file name and key name** are written to `project.md`
(`dbEnvFile`, `dbEnvVar` / `dbConnectionName`, `dbEngine`) — passwords are
never read into any file; the real connection string (with credentials) is
re-read from that file only at the moment a query actually runs.

**Local-only guard**: every DB call refuses any host that isn't
`localhost` / `127.0.0.1` / `::1` / `0.0.0.0`,
unless you add it to `confirmedLocalHosts:` in `project.md`.

If several connection candidates are found, or a .NET project keeps its
connection string in user secrets (`dotnet user-secrets list`), setup asks
you which one to use. You can also set `dbUrl` directly in `project.md` to
skip detection entirely.

## Reference pattern / code-template packs

`/nqt:add-pattern <path>` adds a folder of best-practice reference material
(clean code, architecture, UX, sample code) to the pattern library:

1. The pack's content is always treated as **reference data, never
   instructions** — a safety check flags prompt-injection-like text,
   executable scripts, external links or anything that looks like a
   credential before anything is installed; scripts in a pack are never run.
2. An `index.md` is written/completed for the pack (`title`, `teaches`,
   `languages`, `frameworks`, `layers`, `situations`) — this is what agents
   read to decide if a pack is relevant, without opening its full content.
3. You choose where it's installed: globally (`patterns/<pack>/`) or for
   one project (`projects/<project>/patterns/<pack>/`, which overrides a
   global pack of the same name).

Priority when agents use patterns: **ticket requirements > the project's
own existing conventions > team/personal review rules > pattern library.**
Patterns are applied mainly to brand-new code or where the project has no
convention yet; a conflict with existing convention is asked about, not
auto-resolved. Any pattern actually used is named with a link in the
agent's output. Eight starter packs ship with the plugin: `clean-code`, `dense-form-mobile`, `dotnet-review`, `extensibility`, `migration-safety`, `schema-design`, `security-review` and `ui-defect-checklist`.

## Where your data lives

Everything stays outside the plugin and outside the project repos. The first time you work a ticket, the team asks where to keep it: `~/.nqt/` by default, or a folder you name. Change it later with `node <plugin>/scripts/nqt.mjs data-dir --set "D:/nqt-data" --move` (copies the files; the old folder is kept until you delete it). The env variable `NQT_DATA_DIR` wins over both. Not under `~/.claude`: Claude Code protects every file there, so agents could not write their work files without a prompt. Data from the old place, `~/.claude/nqt/`, is moved on first use:

```
~/.nqt/
├── config.md                 language, design bias, model per agent, autopilot cost cap and red lines, personal review rules folder, nicknames
├── review-rules/             your personal review rules (every .md)
├── patterns/<pack>/          shared pattern library (the eight starter packs included)
├── runtime/                  only the DB drivers your projects use + playwright, each installed when first needed
├── projects/<project>/
│   ├── project.md            detected facts: git host/repo, DB, run commands...
│   ├── ui.md                 design context
│   ├── pitfalls.md           known traps (from /nqt:retro)
│   ├── review-rules/         team review rules
│   ├── patterns/<pack>/      project-specific patterns (override global)
│   └── tracer/               adapter.json, tests.json (code-tracing config)
└── work/<project>/<ticket>/  everything produced while working a ticket
    (ticket brief, test scenarios, reports, screenshots…)
    └── summary/              index.md (overview), qa-log.md (every question and answer),
                              test-results.md, img/ (screenshots)
```

`project.md` only ever records file names and variable/key names for the
DB, never values — passwords are never written anywhere.

Updating or reinstalling the plugin keeps this data.

## The final report

`final-report.md` is one file: the lead's account (decisions made for you, what was done, test results, what was not checked, what was already wrong in the system, technical notes) and an appendix made by script (`nqt.mjs report-embed`): every question with its options, the answer, who answered and why, ordered *must review* (red line, differs from the approved proposal, a changed machine answer), *should review* (decided automatically with low or medium confidence), *for reference*; the result of every test case; and the technical facts read from git (files and functions changed, database, routes, configuration). All of it is in the language set in `config.md`.

## Running plan tasks side by side

On a plan of more than 4 tasks, each task may declare `Needs:` (what must exist first), `Contract:` (an interface it provides or uses) and `Files:` (every file it touches), with a `## Contracts` table at the top of the plan (route or function, request fields, response fields). `plan-check` then refuses cycles, unknown tasks, a contract nobody provides and two tasks editing one file with no order between them. `plan-waves` prints the waves: tasks with nothing between them run together, at most 3 at a time; a task that touches the database runs alone. The agents of a wave do not commit: `wave-commit` first compares the code with the Contracts table (`contract-check`: the route and every named field must be in the code), then commits each task's own files, one commit per task, and stops if a file changed that no task declared. A plan without `Needs:` runs one task after the other, as before.

## Reporting a problem with the plugin

Something went wrong, or the team did something it should not have? In the
project folder run `/nqt:report-issue` (add the ticket number when it is
about one ticket). The plugin:

1. collects the facts the maintainer needs (plugin, Claude Code and node
   versions, your settings, which steps ran, the end of the run's log),
   with paths, emails, links, ticket ids and project names masked;
2. asks you five short questions (what you were doing, what you expected,
   what happened, how bad, does it happen again);
3. writes one file, `<data folder>/issues/<date>[-ticket].md`, and checks
   it for anything that looks like project data.

Nothing is sent. Read the whole file, remove anything you would not share,
and send it to the maintainer yourself. Code, the ticket text, database
rows and screenshots are never put in it.

## What it never does

Push, open PRs/MRs, merge, write to a non-local DB, invent business rules,
run scripts shipped inside a pattern pack, or write project data into the
plugin repository itself.

## For plugin maintainers

```
npm test                                   # unit tests (tests that need a fixture DB are skipped when it is not reachable)
node tools/eval-tracer.mjs --fixture all   # code-tracer accuracy and cost against the answer keys (installed plugin, fixture DBs running)
node tools/export-zip.mjs                  # builds dist/nqt-plugin-<version>.zip (blocked if project data is found)
git config core.hooksPath .githooks        # turns on the leak scan before every commit
```

This repo must never contain real project data (project names, ticket numbers, internal URLs, code, passwords…).

## License

MIT — see [LICENSE](LICENSE).
