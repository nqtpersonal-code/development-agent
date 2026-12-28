// What an automatic session is doing, read from its event stream (`--output-format stream-json`):
// one line when an agent starts and ends, and every few minutes while it works, so that the owner can
// follow a run in autopilot.log. The session's result is the stream's `result` event.
const EVERY_MS = 2 * 60 * 1000;

const took = (ms) => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);
const thousands = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const calls = (n) => `${n} tool call${n === 1 ? '' : 's'}`;
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);

function doing({ name, input = {} }) {
  const file = input.file_path ?? input.path;
  const what = file ? String(file).split(/[\\/]/).pop() : input.description ?? input.pattern ?? input.skill;
  return what ? `${name} ${oneLine(what)}` : name;
}

export function sessionProgress(log, { now = Date.now, everyMs = EVERY_MS } = {}) {
  const agents = new Map(); // by the id of the tool call that started the agent
  const spent = new Map(); // agent name → tokens this session
  let result = null;
  let buffer = '';
  const event = (e) => {
    // A line without a type is the whole answer of `--output-format json`.
    if (e.type === 'result' || (e.type === undefined && ('result' in e || 'is_error' in e))) { result = e; return; }
    if (e.type === 'system' && e.subtype === 'task_started' && e.subagent_type) {
      const a = { name: e.subagent_type.replace(/^nqt:/, ''), since: now(), said: now(), calls: 0 };
      agents.set(e.tool_use_id, a);
      log(`  agent ${a.name}: started — ${oneLine(e.description)}`);
    } else if (e.type === 'system' && e.subtype === 'task_notification') {
      const a = agents.get(e.tool_use_id);
      if (!a) return;
      agents.delete(e.tool_use_id);
      const used = Number(e.usage?.total_tokens) || 0;
      if (used) spent.set(a.name, (spent.get(a.name) ?? 0) + used);
      // an agent that did not complete says why when the stream does (a cut connection, a time limit)
      const why = e.status === 'completed' ? '' : oneLine(e.summary ?? e.error ?? e.result ?? '').slice(0, 160);
      log(`  agent ${a.name}: ${e.status === 'completed' ? 'done' : e.status} (${took(now() - a.since)}, ${calls(a.calls)}${used ? `, ${thousands(used)} tokens` : ''})${why ? ` — ${why}` : ''}`);
    } else if (e.type === 'assistant' && e.parent_tool_use_id) {
      const a = agents.get(e.parent_tool_use_id);
      if (!a) return;
      for (const c of e.message?.content ?? []) {
        if (c.type !== 'tool_use') continue;
        a.calls++;
        if (now() - a.said < everyMs) continue;
        a.said = now();
        log(`  agent ${a.name}: working (${took(now() - a.since)}, ${calls(a.calls)}) — ${doing(c)}`);
      }
    }
  };
  const line = (text) => {
    if (!text.trim().startsWith('{')) return;
    let e;
    try { e = JSON.parse(text); } catch { return; }
    // A line in the log that cannot be written must not end the run.
    try { event(e); } catch { /* progress only */ }
  };
  return {
    push(chunk) {
      const parts = (buffer + chunk).split('\n');
      buffer = parts.pop();
      parts.forEach(line);
    },
    // "architect 186k, dev 90k": the tokens each kind of agent used this session, most first; '' when none reported any.
    tokens() {
      return [...spent].sort((x, y) => y[1] - x[1]).map(([n, t]) => `${n} ${thousands(t)}`).join(', ');
    },
    // The session's result, or null when it ended without one.
    end() {
      line(buffer);
      buffer = '';
      return result;
    },
  };
}
