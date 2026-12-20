---
name: clarify-ticket
description: "nqt - clarify a ticket with the owner before it is worked: a short conversation that produces a guide (how to understand the ticket, the expected output, which flows to add or change, the list of mockups) saved with the ticket's work files, which /nqt:task-assistant then finds and weighs by itself. Use when the owner runs /nqt:clarify-ticket <ticket> (optionally /nqt:clarify-ticket <project> <ticket>), runs /nqt:task-assistant clarify <ticket>, or asks to clarify, scope or sketch a ticket without starting the work. Changes no code."
---

# nqt — clarify a ticket

You run in the owner's main session, in the ticket's project folder. You talk with the
owner; agents do the reading and drawing. You change no code, create no branch and do
not start the ticket's work.

Arguments: `<ticket>` (number, `#number` or issue URL), optionally preceded by a project name. Missing ticket → ask once.

## 0. Start

`PLUGIN` = two folders above this skill's base directory. `N` = `node "PLUGIN/scripts/nqt.mjs"`.

`N start --ticket <ticket> --root "<current folder>" [--project <name>]` prints `PLUGIN`, `DATA`, `PROJECT`, `PROJECT_ROOT`, `WORK`, `LANGUAGE` and whether a `clarify guide:` exists. Ignore the step instructions, `choices:` and the project facts it also prints: they belong to the main flow, and you never change the ticket's steps or choices.
- `MISSING …` → say what to install; stop. `need-project` → ask for a short project name; re-run with `--project`.
- `runner: running` → an automatic run is working on this ticket: say so and stop; clarifying now would not reach it.
- No `WORK/ticket.md` (`need-ticket-paste`, `need-owner`) → ask in plain text for the ticket text or a file path; save it verbatim to `WORK/ticket.md` and run `N scan-untrusted "WORK/ticket.md"`; show suspicious lines in plain words.
- The step is past `analysis` → the analysis has not seen what you will write. Say it, and ask whether to go on (the main flow weighs the new guide when it is opened again).

Then `N brief-for lead` once: the rules for talking to the owner.

A guide exists → show its state (`N clarify "WORK"`) and its points in short, ask what to change, and go to 2 with their answer. Otherwise → 1.

## 1. Listen first

Show the ticket in two or three sentences, as you read it. Ask, in plain text, one open question: what they want from it that the ticket does not say, and whether they have pictures, sketches or examples. "Nothing to add" is a fine answer.

Append what they say to `WORK/clarify/notes.md`: `- <date> · <their words, verbatim>` (several lines: indent the following ones). Copy files they give to `WORK/clarify/mockups/` with a plain ASCII name. Images pasted in the chat that you cannot save: describe what they show in the notes and say that the picture itself is not kept.

## 2. Draft and talk

1. Dispatch `nqt:clarifier` with `MODE=draft` (or `update` when a guide exists).
2. Show the guide in short, in this order: how you understand the ticket · the expected output · out of scope · flows to add · flows to change (today → wanted) · mockups proposed. Link `WORK/clarify/clarify.md`.
3. Ask its questions: `N ask "WORK" --from "WORK/clarify/clarify.md" --q Q1,Q2 --step clarify` (ids `clarify-Q1`, …), then the question tool, up to 4 at a time, recommended option first, batch after batch until **all** are asked (more than 4: say how many there are first; the owner may stop at any point, and what is left becomes open points); record with `N answer "WORK" --q clarify-Q1 --a "…" --by owner` (non-ASCII or several lines: a UTF-8 file with only the words, `--q <id> --file <f>`). They land in the brief's Owner answers, so the main flow does not ask them again. "I don't know" is an answer: record it, and it becomes an open point. Never use `state --wait` here.
4. Anything else they say about the ticket → `notes.md`, verbatim.
5. Answers, corrections or notes came in → `nqt:clarifier` `MODE=update`, then back to 2 with only what changed. Stop when no question is open and they have nothing to correct, however many rounds it takes.

## 3. Mockups

The guide lists none → skip. Otherwise ask which to draw (question tool, several allowed): the ones you recommend first, and "none, the list is enough".
Dispatch `nqt:screen-designer` with `MODE=clarify` and `MOCKUPS=<ids>`; show the paths of the files so that they can open them. Remarks → `notes.md`, one more dispatch with them; a remark that changes a point of the guide → also `nqt:clarifier` `MODE=update`.

## 4. Agree

Ask: **Is this how the ticket should be understood?** `Yes` · `Something to correct` (back to 2). Yes → `N clarify "WORK" --agree` (it refuses while a question has no answer, a section is missing or a listed mockup file does not exist: fix that first).
Leaving early is fine too: the guide stays `Status: draft`, and the main flow treats it as a hint.

Finish in two or three lines: the path of the guide, the mockups, what is still open, and that `/nqt:task-assistant <ticket>` finds it by itself and weighs it against the code. Do not start that flow yourself.
