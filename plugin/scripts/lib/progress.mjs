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
  const what = file ? String(file).split(/[\\/]/).pop() : input.description ?? input.pattern ?? input.skill ?? input.command;
  return what ? `${name} ${oneLine(hidden(what))}` : name;
}

// A password in a database or server address never reaches the log.
const hidden = (s) => String(s).replace(/:\/\/[^/\s:@]+:[^@\s]+@/g, '://***@');
// How the permission layer words a refusal; an ordinary failed command is not one.
const REFUSED = /requires (your )?approval|permission to use .{0,80}denied|denied by (the )?(user|permission|hook|policy)|was (refused|blocked) by|haven'?t granted|you (do not|don'?t) have permission/i;
const textOf = (c) => (Array.isArray(c) ? c.map((x) => x?.text ?? '').join(' ') : String(c ?? '')).slice(0, 400);
// The command itself for a shell, which is what the owner needs to allow or forbid.
const asked = (c) => (c.input?.command ? `${c.name} ${oneLine(hidden(c.input.command))}` : doing(c));

export function sessionProgress(log, { now = Date.now, everyMs = EVERY_MS } = {}) {
  const agents = new Map(); // by the id of the tool call that started the agent
  const spent = new Map(); // agent name → tokens this session
  const open = new Map(); // tool calls with no result yet, by id
  let lead = null; // the lead's last tool call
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
      const last = e.status !== 'completed' && a.last ? `; last: ${a.last}` : '';
      log(`  agent ${a.name}: ${e.status === 'completed' ? 'done' : e.status} (${took(now() - a.since)}, ${calls(a.calls)}${used ? `, ${thousands(used)} tokens` : ''})${why ? ` — ${why}` : ''}${last}`);
    } else if (e.type === 'assistant') {
      const a = e.parent_tool_use_id ? agents.get(e.parent_tool_use_id) : null;
      if (e.parent_tool_use_id && !a) return;
      for (const c of e.message?.content ?? []) {
        if (c.type !== 'tool_use') continue;
        if (c.id) open.set(c.id, c);
        if (!a) { lead = doing(c); continue; }
        a.calls++;
        a.last = doing(c);
        if (now() - a.said < everyMs) continue;
        a.said = now();
        log(`  agent ${a.name}: working (${took(now() - a.since)}, ${calls(a.calls)}) — ${a.last}`);
      }
    } else if (e.type === 'user' && Array.isArray(e.message?.content)) {
      for (const c of e.message.content) {
        if (c?.type !== 'tool_result') continue;
        const call = open.get(c.tool_use_id);
        open.delete(c.tool_use_id);
        if (!call || !c.is_error || !REFUSED.test(textOf(c.content))) continue;
        const who = e.parent_tool_use_id ? `agent ${agents.get(e.parent_tool_use_id)?.name ?? '?'}` : 'lead';
        log(`  ${who}: refused — ${asked(call)}`);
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
      if (!result) {
        for (const a of agents.values()) log(`  agent ${a.name}: unfinished when the session ended${a.last ? `; last: ${a.last}` : ''}`);
        if (lead) log(`  lead: the session ended without a result; last: ${lead}`);
        agents.clear();
        lead = null;
      }
      return result;
    },
  };
}
