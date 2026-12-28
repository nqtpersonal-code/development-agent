---
name: review-branch
description: "nqt - review one or more branches without a ticket folder: personal and team review rules, project pitfalls, pattern packs, checks switched off, files that usually change together, where changed names are used outside the diff, new schema, access and data scope, and clean code on the added lines. Read-only on the project; never checks out a branch, never pushes. Use when the owner runs /nqt:review-branch <branch> [<branch>...] [--base <branch>] or asks the nqt team to review a branch that has no ticket run."
---

# nqt — review a branch without a ticket

Arguments: one or more branch names, optionally `--base <branch>` and `--project <name>`. No branch given → ask once which branch(es) to review and against which base.

1. `PLUGIN` = two folders above this skill's base directory. `N` = `node "PLUGIN/scripts/nqt.mjs"`. `PROJECT` is the `--project` name when given; otherwise run `N project --root "<current folder>"` (it names the project from the git remote; `need-project` → ask the owner for a short name). Run `N data-dir` for `DATA`; the language is `config.md` → `language` (`LANGUAGE`).
2. For each branch: `N review-branch-prep --root "<current folder>" --branch <branch> [--base <base>] --project PROJECT`. It runs the scripted checks into `WORK/checks.md` and prints `WORK`, `BRANCH`, `BASE`, `changed files:` and `checked out:`. `refused:` → tell the owner why in one line (a branch not fetched yet: `git fetch` is theirs to run or allow) and leave that branch out. `changed files: 0` → nothing to review for it.
3. Dispatch one `nqt:reviewer` per branch with `MODE=branch`, `PLUGIN`, `DATA`, `PROJECT`, `PROJECT_ROOT` (the current folder), `WORK`, `BRANCH`, `BASE`, `CHECKED_OUT` (yes/no) and `LANGUAGE`, all in **one** message so they run in parallel.
4. For each reviewed branch run `N check-work "WORK" --step review-branch`. Problems → dispatch that reviewer once more, with the same inputs and the printed problems to fix in `WORK/review.md`, then check again; what still fails is named under the table.
5. End with a table, in `LANGUAGE`: branch · pass / fail (fail = any critical or important finding) · the main reason in a few words · the path of its `review.md`. Then the critical and important findings, one line each, in plain words.

Never check out, merge, rebase or push a branch, and never write to the tracker. The project stays as it was.
