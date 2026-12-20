---
name: report-issue
description: "nqt - write a problem report about the nqt plugin itself (something went wrong, a wrong result, too slow or too costly, a confusing step), in a fixed format its maintainer can act on: the owner's own account, where in the plugin it likely is, and facts collected by a script (versions, settings, the ticket run's steps and log), with the project's code, ticket text, names and data left out. Writes a file the owner reads and sends themselves; sends nothing. Use when the owner runs /nqt:report-issue (optionally with a ticket number) or says the plugin did something wrong and wants to report it."
---

# nqt — report a problem with the plugin

Arguments: optionally a ticket number. You run in the owner's session. `PLUGIN` = two folders above this skill's base directory, `N` = `node "PLUGIN/scripts/nqt.mjs"`.
Talk to the owner in their language (the `language` of the nqt config; Vietnamese when they write Vietnamese), in plain words.

This report goes to the person who maintains the plugin, who knows nothing of the owner's project and must not learn anything about it. Its job is to say **what the plugin did wrong and where**, not what the project is.

## 1. Collect the facts

`N issue-report --root "<current folder>" [--ticket <n>]`: the ticket when the owner named one, or when this conversation was about one. It writes a draft file and prints its path. Do not open plugin sources or the project's code.

## 2. Ask the owner, once, in plain text

In one message, five short questions they may answer in a word or two each:
1. What were you doing (which command, which step)?
2. What did you expect?
3. What happened instead? Paste any message you saw.
4. How bad is it: it blocks my work · a wrong result · too slow or too costly · annoying?
5. Does it happen every time, sometimes, or once?
If this conversation already shows the answer to one, propose it instead of asking.

## 3. Fill in the draft

- **What happened**: their words, kept as they are, except that the name of the project, the client, a person, a screen that gives the business away, or real data (an amount, a phone number) becomes a neutral placeholder (`<project>`, `<a customer>`, `<the fee screen>`, `<an amount>`). An error message stays word for word, with the same masking.
- **Where it likely is**: one `Area` from the list in the draft, a `Name`, and `Why`, quoting the fact lines that point there:
  - `script` — an `nqt.mjs` command failed or printed something wrong (name the command);
  - `flow` — the lead did a step in the wrong order, skipped or repeated one, asked what it should not (name the step);
  - `agent` — one agent's output was wrong or poor (name it: `ba`, `dev`, `qc`, …);
  - `rules` — the agents followed a rule, and the rule itself is wrong;
  - `project setup` — `project.md`, the tracer adapter or the database settings of this project;
  - `environment` — Node, git, Docker, the database or the app would not run;
  - `unclear` — say what would tell.
  When two fit, choose one and name the other in `Why`.
- Read the run log lines in the draft: a `said:` line that quotes the project's content is cut to what matters for the problem, masked as above.

## 4. Check, then hand it over

`N issue-report --check "<file>"`: fix every line it names, run it again until it says ready.
Then tell the owner: the path of the file, that they should read it all once before sending it, and to send the file to the plugin's maintainer the way they usually reach them. Nothing is sent by you.
