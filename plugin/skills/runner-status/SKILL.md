---
name: runner-status
description: "nqt - show how far an automatic (autopilot) run of a ticket has got, read-only: is the runner alive or why it stopped, the step and the steps left, the agents working now and how long, the agents that failed and why, retries and waits, cost against the cap, the time since the last log line, what waits for the owner and which decisions to look at early. Use when the owner runs /nqt:runner-status (optionally with a ticket number) or asks how far the runner is."
---

# nqt — how far is the automatic run

Read-only: this skill never starts, stops or changes anything.

1. `PLUGIN` = two folders above this skill's base directory. Find the ticket's work folder with `node "PLUGIN/scripts/nqt.mjs" start --ticket <ticket> --root "<current folder>"` only if you do not already know `WORK` (it prints `WORK`); otherwise skip it.
2. Run `node "PLUGIN/scripts/nqt.mjs" runner-status "WORK"` and show its output to the owner as it is, in the owner's language (it is already in it).
3. Add at most two lines of your own: what the owner should do next when it stopped (the output says which command continues), and a warning when it says the run has been silent for a long time.

`--watch` reprints every minute while the runner is alive; use it only when the owner asks to watch.
