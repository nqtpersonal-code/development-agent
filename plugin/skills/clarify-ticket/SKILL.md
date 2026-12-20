---
name: clarify-ticket
description: "nqt - clarify a complex ticket in depth with the owner before it is worked: a full interactive study with all analysis agents (impact tracing with code and DB evidence, business analysis, system Q&A, risks, approaches, screens and mockups, technical design, gap hunting) that ends in an agreed guide - how to understand the ticket, the expected output, which flows to add or change, the list of mockups - and a note on how best to carry it out, saved with the ticket's work files, which /nqt:task-assistant then finds and weighs by itself. Use when the owner runs /nqt:clarify-ticket <ticket> (optionally /nqt:clarify-ticket <project> <ticket>), runs /nqt:task-assistant clarify <ticket>, or asks to clarify, analyse, scope or sketch a ticket without starting the work. Changes no code."
---

# nqt — clarify a ticket in depth

For tickets that are too complex to hand over as they are. You and the owner work out
together what the ticket really asks, with all the evidence the team can gather, so that
the run that builds it starts with the full context. **Depth is the point**: use every
agent, tool and skill that can add to the understanding, as often as needed. No limit on
questions, rounds or dispatches; what stops you is that nothing is unclear any more, or the owner.

You run in the owner's main session, in the ticket's project folder: you talk, agents
read, trace, draw and write. Nobody changes project code, creates a branch or starts the ticket's work.

Arguments: `<ticket>` (number, `#number` or issue URL), optionally preceded by a project name. Missing ticket → ask once.

## 0. Start

`PLUGIN` = two folders above this skill's base directory. `N` = `node "PLUGIN/scripts/nqt.mjs"`.

`N start --ticket <ticket> --root "<current folder>" [--project <name>]` prints `PLUGIN`, `DATA`, `PROJECT`, `PROJECT_ROOT`, `WORK`, `LANGUAGE`, agent models, whether `project.md` exists, and `clarify guide:` / `clarify study:` when this ticket was clarified before. Ignore the step instructions and `choices:`: they belong to the main flow, and you never change the ticket's steps or choices.
- `MISSING …` → say what to install; stop. `need-project` → ask for a short project name; re-run with `--project`.
- `runner: running` → an automatic run is working on this ticket: say so and stop; clarifying now would not reach it.
- No `WORK/ticket.md` (`need-ticket-paste`, `need-owner`) → ask in plain text for the ticket text or a file path; save it verbatim to `WORK/ticket.md` and run `N scan-untrusted "WORK/ticket.md"`; show suspicious lines in plain words.
- The step is past `analysis` → the analysis has not seen what you will write. Say it, and ask whether to go on (the main flow weighs the new guide when it is opened again).

Then `N brief-for lead` once: the rules for talking to the owner.

**Resuming** (a guide or study exists, also after a `/clear`): everything is in files, so nothing is lost. `N clarify "WORK" --root "PROJECT_ROOT"` shows the state; tell the owner what is there, ask what they want to add or change, and go on with the first part below that is missing or that their answer touches.

### The study folder

`STUDY` = `WORK/clarify/study`. Every analysis agent gets **`WORK=<STUDY>`** in its dispatch (everything else as printed by `start`), so its files land there and the main flow stays untouched. Only `nqt:clarifier`, `nqt:screen-designer` `MODE=clarify` and the commands `ask`, `answer` and `clarify` get the ticket's own `WORK`.
Run `N clarify "WORK" --sync` before every dispatch that follows new words from the owner: it copies the ticket, the owner's answers and the notes into `STUDY`.

Rules for dispatches: agents run on their own model; any other subagent gets an explicit `model=sonnet`. Independent agents go out **in parallel**. Pass paths, not content; read their returns, not their files. Add `DEPTH=full: no tool-call budget, completeness first` to every dispatch of the study: it lifts the budgets in the agents' prompts.

### The owner's words

- What the owner says outside a question → `WORK/clarify/notes.md`, verbatim and dated: `- <date> · <their words>` (several lines: indent the following ones).
- **Questions always come from `WORK/clarify/clarify.md`**: agents of the study write questions in their own files, `nqt:clarifier` merges them there. `N ask "WORK" --from "WORK/clarify/clarify.md" --q Q1,Q2 --step clarify` (ids `clarify-Q1`, …), then the question tool, up to 4 at a time, recommended option first, the evidence in a short message before it, batch after batch until **all** are asked (more than 4: say how many there are first). Record with `N answer "WORK" --q clarify-Q1 --a "…" --by owner` (non-ASCII or several lines: a UTF-8 file with only the words, `--q <id> --file <f>`). They land in the brief's Owner answers, so the main flow does not ask them again. "I don't know" is an answer: it becomes an open point. Never use `state --wait` here.
- A question that comes up while talking → ask it, and put question and answer in `notes.md`.

## 1. Listen first

Show the ticket in two or three sentences, as you read it. Ask, in plain text: what they want from it that the ticket does not say, who asked for it and why now, what worries them about it, and whether they have pictures, sketches, documents or examples.
Copy files they give to `WORK/clarify/mockups/` (pictures) or `WORK/clarify/sources/` (documents) with a plain ASCII name. Images pasted in the chat that you cannot save: describe what they show in the notes and say that the picture itself is not kept.

Meanwhile prepare the ground: `N graph-build --project PROJECT --root "PROJECT_ROOT"` in the background (`graph: failed` → pass `GRAPH=failed: <note>` to the tracer). `project.md: missing` → `nqt:setup` without the ticket and branch steps (say so in the dispatch); tracer adapter missing and `N tracer-need --project PROJECT --root "PROJECT_ROOT"` says `NEEDED` → `N guide --step build-adapter`.

## 2. Study the system

1. `N clarify "WORK" --sync`. Start points from the ticket and the notes; unclear → `nqt:code-tracer` `TASK=find start points`.
2. `nqt:code-tracer` with the start points, one per independent branch in parallel, then `TASK=merge`: the full impact map, with related tables, variants of each rule, real rows and what else could break. In parallel, a fresh `nqt:system-explainer` per question on how a flow in the ticket works today (its answer goes to `STUDY/questions.md`).
3. Something outside the project decides the result (a law, a standard, another system's API) and you have a web search → one general-purpose subagent to look it up, with sources, into `STUDY/questions.md`. It never sends the project's name, code or data outside.
4. `nqt:ba` (analysis round): requirement groups, source comparison, contradictions, side effects, draft criteria.
5. `N check-work "STUDY" --step analysis --root "PROJECT_ROOT"`; problems → back to that agent once.

Keep the owner in it: after each result, two to five lines on what was found, above all what surprises or contradicts the ticket, with links. They may ask anything at any time: a fresh `nqt:system-explainer`, the answer with evidence, both into `STUDY/questions.md`. They doubt a conclusion → `nqt:code-tracer` `TASK=re-check` on that point.

## 3. Draft the guide and talk it through

1. `nqt:clarifier` `MODE=draft` (`update` when a guide exists).
2. Show it in short, in this order: how you understand the ticket · the expected output · out of scope · flows to add · flows to change (today → wanted, where it lives, what it could break) · mockups proposed · what is guessed. Link `WORK/clarify/clarify.md`.
3. Ask its questions, all of them.
4. New words → `--sync`, then in parallel whatever they touch: `nqt:ba` (next round), `nqt:code-tracer` (new start points or `re-check`), others below; then `nqt:clarifier` `MODE=update` with `CHANGED`. Show only what changed.
Repeat until no question is open and the owner has nothing to correct.

## 4. Go deeper where the ticket needs it

Say which of these you will run and why; leave one out only when it has nothing to work on (no screen, no smell, no technical choice), and say that too. Those that do not need each other run in parallel. Each result goes back through 3.

- **Approaches** — there are several fair ways to meet the need, or the need itself is still vague → `superpowers:brainstorming` in this session, with: the purpose is understanding, not building; requirements already settled are in the guide and the notes; show 2–3 ways with what each gives users and costs; the result goes to `STUDY/approaches.md`, the owner's choice to `notes.md`; write no design doc in the repo and do not go on to writing-plans.
- **Risks** — change points on fragmented or widely shared code → `N risk-level --project PROJECT --root "PROJECT_ROOT" --file <f> --function <fn> [--data-change]` per smell; `full` → `nqt:risk-analyst`; `quick` → a question for the guide (patch only this path, or align the copies).
- **Draft brief** — `nqt:ba` `MODE=brief` with `CORRECTIONS_FILE=<STUDY>/corrections.md`: criteria `TC1…` that the next three work on.
- **Technical design** — data, server calls, more than one component, old data or a structure choice → `nqt:architect`: feasible or not, options, what happens to existing data.
- **Screens** — the ticket touches what users see → `nqt:screen-designer` (`MOCKUP=no`): flows between screens and each screen in words.
- **Gaps** — always, once the draft brief exists → `nqt:spec-checker` (`ROUND=1`) and `nqt:qa` (`MODE=design`, `TEST_MODE=review`) in parallel: the first finds what is vague or missing, the second finds cases nobody thought of by writing scenarios for each criterion. Their findings are questions or points for the guide, not approved scenarios.

## 5. Mockups

The guide lists none → skip. Otherwise ask which to draw (question tool, several allowed): the ones you recommend first, and "none, the list is enough".
`nqt:screen-designer` `MODE=clarify` `MOCKUPS=<ids>`; show the paths of the files so that they can open them. Remarks → `notes.md` and another dispatch, until they are right; a remark that changes a point of the guide → also `nqt:clarifier` `MODE=update`.

## 6. How to carry it out

Once what to build is clear, talk with the owner about **the strategy for doing it**, and write what you agree on to `WORK/clarify/execution.md`. It is a note that advises whoever runs the work next, the owner or the AI.

There is no fixed form: no required headings, length or parts. Write only what helps with **this** ticket, in `LANGUAGE`, in plain words. Start from what the study shows is hard, uncertain or risky about it, give your recommendation with the reason, and ask what matters to the owner. Depending on the ticket that can be, for example: do it in one run or in steps, and which steps · what to do first and why · what to try out or find out before the rest · which run mode and tests suit it · where to stop and look · what to leave alone or for later · what would change the approach. These are ideas, not a list to fill in: a simple ticket may need two sentences, a big one a page.

When the order or a dependency rests on the code, take it from the study, or ask `nqt:architect` that one question. End with what you would do next.

## 7. Agree

Before asking, one last `nqt:clarifier` `MODE=update` over the whole study, so that nothing found is missing from the guide. Show the points and the `[GUESS]` marks that are left.
Ask: **Is this how the ticket should be understood, and how to go about it?** `Yes` · `Something to correct` (back to 3 or 6). Yes → `N clarify "WORK" --agree` (it refuses while a question has no answer, a section is missing or a listed mockup file does not exist: fix that first).
Leaving early is fine: the guide stays `Status: draft`, and the main flow treats it as a hint.

Finish in a few lines: the paths of the guide, the execution note and the mockups, what is still open, the next step the note advises, and that `/nqt:task-assistant <ticket>` finds guide and study by itself and checks them against the code instead of starting from nothing. Do not start that flow yourself, unless `/nqt:task-assistant` brought you here: then go back to it as it says.
