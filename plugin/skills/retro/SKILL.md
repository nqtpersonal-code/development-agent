---
name: retro
description: "nqt - retrospective of one finished ticket run - what went smoothly, what stumbled, and for each mistake whether to fix the workflow, fix an agent, add a project pitfall, improve the project's tracer adapter or adjust patterns. Proposes changes; applies only what the owner approves; never leaks project data into the plugin. Use when the owner runs /nqt:retro <ticket> (optionally /nqt:retro <project> <ticket>), preferably in a fresh session."
---

# nqt — retro

Arguments: `<ticket>`, optionally preceded by a project name. You run in the main session.

Project: run `node "PLUGIN/scripts/nqt.mjs" project --root "PROJECT_ROOT"`. It derives the project from the folder's git remote (every ticket folder cloned from the same repo maps to the same project). If the owner gave a project name as an extra argument, use it and remember it with `project --root "PROJECT_ROOT" --set <name>`. Unknown (no remote) → ask the owner once for a short name, then `--set` it.

## Setup

- `PLUGIN` = two folders above this skill's base directory; `node "PLUGIN/scripts/nqt.mjs" init` → `DATA`; config → `LANGUAGE`, `pluginSourceDir`. If `pluginSourceDir` is empty and a workflow/agent change is approved, ask the owner where the plugin's source repo is and save it in `DATA/config.md`; never edit the installed copy.
- `WORK` = `DATA/work/<project>/<ticket>`. Read `state.json`, `ticket.md`, `ticket-brief.md`, `trace/impact.md` + `impact.json`, `questions.md`, `spec-check.md`, `plan-check.md`, `review.md`, `qa-report.md`, `summary/qa-log.md`, `summary/test-results.md`, any `feedback-<n>.md`, `final-report.md`, and the current session's conversation if available.
- Read `PLUGIN/shared/rules.md`, especially "rules.md → Confidentiality".

## Find what went wrong

Start from `WORK/events.md` when it exists (one line per mistake found after the step that made it: kind, found at, started at, could catch, why). For each step, count the events it let through; say which step could have caught each, and why it did not. "Reached the tester" is counted only from what the owner tells you (never read the tracker for it); a ticket no person has tested yet is `not measured yet`, not zero.

Then look for: owner corrections and doubts, questions that should not have been
needed (already answerable from code), `[GUESS]`s that slipped, plan-check
rounds, review/QA failures, places found late that the impact map missed,
UI defects found after build, steps that were slow or repeated, token-heavy
moments, patterns that helped or got in the way.

Compare the impact map with places discovered later (review, QA, implementation,
owner remarks): every miss is a **tracer** finding. Every late change point (a
fragment of the same behaviour found after the brief) is both a **tracer** finding and
a **project-pitfall** ("the fee rule also lives in the monthly report"); diverging
copies found during the run become pitfalls too, so the next ticket knows from the start.

## Classify each finding

| Category | Where the fix goes |
|---|---|
| `workflow` | order of steps, checkpoints → `pluginSourceDir/plugin/skills/task-assistant/...` |
| `agent` | an agent's instructions → `pluginSourceDir/plugin/agents/<agent>.md` |
| `project-pitfall` | a trap specific to this project → `DATA/projects/<project>/pitfalls.md` |
| `tracer` | the project's adapter → `DATA/projects/<project>/tracer/` |
| `pattern` | a pattern pack that helped/hurt → the pack in `DATA/patterns` or the project's patterns |

## Propose, then apply only what the owner approves

**Thresholds** — read `DATA/retro/changes.md` first (earlier changes) and the `events.md` of the project's other tickets in `DATA/work/<project>/`:
- propose a **workflow** or **agent** change only when the same problem shows in **2 or more tickets**, or in **one** when it was serious (it reached the tester, data was lost or wrong, a wrong push); one ticket otherwise → note it as "watch" and propose nothing;
- propose **removing a step** only after **3 tickets in a row** with no event that step could have caught or did catch;
- a plain error (an outdated sentence, a broken path or command) is fixed at once, without a threshold;
- every change applied is added to `DATA/retro/changes.md`: `- <date> · <file> · <before → after, in a few words> · watch: <the measure> (e.g. events started at analysis per ticket)`. At each retro, read the measure of every change of the last tickets: worse since → propose undoing it, with the numbers.


Present findings in natural language, most important first, one decision at a
time, each with the concrete proposed change.

- **tracer**: first add the missed place as a new test in `tracer/tests.json`; run `node PLUGIN/scripts/nqt.mjs tracer-test --project <project> --root <project folder>` and show it fails; propose the adapter change; after approval apply it and re-run until all tests (old and new) pass, then refresh the baseline with `tracer-health --project <project> --root <project folder> --save`.
- **project-pitfall**: every agent of every ticket reads the whole file, so a line earns its place only when it is a trap the code does not show at a glance and that has cost, or nearly cost, a run. Not admitted: business rules, facts any reader of the code finds in a minute, a repeat of a line already there (sharpen that line instead). One line per trap in the format of `PLUGIN/shared/formats.md` (date, ticket, trap, link).
  Then tidy the file: run `node PLUGIN/scripts/nqt.mjs pitfalls-audit --project <project> --root <project folder>` and, for each line it lists, open the link and propose: keep (the code still has the trap; refresh its date and link), merge (with the line it repeats) or remove (the trap is gone). When it says the file is too big, also propose the weakest lines for removal. Apply only what the owner approves.
- **workflow / agent**: write the change **generalised** — no project, customer or table names, no ticket ids, no code from the project, fictional examples only. Before showing it, save the proposed text to a temp file and run `node PLUGIN/scripts/nqt.mjs scan-leaks --dir <temp folder>`; fix any finding. After approval, edit the files in `pluginSourceDir` (never the installed copy), run its tests (`npm test` there) and tell the owner to commit and update the plugin. If a lesson is half generic, half specific: generic half to the plugin, specific half to the project's pitfalls.
- **pattern**: suggest editing, removing or adding a pack; never copy project code into a pack.

End with a short summary of what changed where.
