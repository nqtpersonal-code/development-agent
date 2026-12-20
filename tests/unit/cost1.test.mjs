// Cost of an automatic run: what its sessions load, and the approvals of the short path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { newState, readState, writeState } from '../../plugin/scripts/lib/state.mjs';
import { claudeCommand } from '../../plugin/scripts/lib/autopilot.mjs';
import { fastPathRule } from '../../plugin/scripts/lib/fastpath.mjs';
import { logQuestion, readLog } from '../../plugin/scripts/lib/qalog.mjs';

const plugin = fileURLToPath(new URL('../../plugin/', import.meta.url));
const script = join(plugin, 'scripts', 'nqt.mjs');
const put = (p, t) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); };
const nqt = (env, ...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', env: { ...process.env, ...env } });

// The arguments as the claude process receives them, through the same shell the runner uses.
function received() {
  const fake = join(tmp(), 'fake.mjs');
  writeFileSync(fake, 'console.log(JSON.stringify(process.argv.slice(2)))');
  const r = spawnSync(claudeCommand({ claude: `"${process.execPath}" "${fake}"`, model: 'sonnet', addDirs: ['C:/a b'] }), { shell: true, encoding: 'utf8' });
  return JSON.parse(r.stdout);
}

test('a runner session loads only the tools its agents use, without the skills and agents it never calls', () => {
  const argv = received();
  const tools = argv[argv.indexOf('--tools') + 1].split(',');
  for (const f of readdirSync(join(plugin, 'agents'))) {
    const declared = /^tools:\s*(.+)$/m.exec(readFileSync(join(plugin, 'agents', f), 'utf8'))[1].trim().split(/\s*,\s*/);
    for (const t of declared) assert.ok(tools.includes(t), `${f} needs ${t}`);
  }
  for (const t of ['Agent', 'Skill']) assert.ok(tools.includes(t), t);
  const settings = JSON.parse(argv[argv.indexOf('--settings') + 1]);
  assert.equal(settings.disableBundledSkills, true);
  const denied = settings.permissions.deny;
  assert.ok(denied.includes('Agent(Plan)'));
  // Every agent the flow names, and the general-purpose ones superpowers dispatches, stay available.
  const flow = ['SKILL.md', 'references/flow.md', 'references/superpowers-bridge.md'].map((f) => readFileSync(join(plugin, 'skills/task-assistant', f), 'utf8')).join('\n');
  for (const [, a] of flow.matchAll(/`(nqt:[\w-]+)`/g)) if (a !== 'nqt:clarify-ticket') assert.ok(!denied.includes(`Agent(${a})`), a);
  assert.ok(!denied.includes('Agent(general-purpose)'));
  // A server that connects late would add its tools in front of the whole conversation and lose its cache.
  assert.ok(argv.includes('--strict-mcp-config') && !argv.includes('--mcp-config'), 'no MCP server');
  assert.ok(argv.includes('Bash(git push:*)'), 'the refusal to push is still there');
});

const ba = (verdict, questions = 'Không có câu hỏi.') => `# BA\n\n## 5. Questions\n\n${questions}\n\n## 8. Ticket kind\n\nchange\n\n## 10. Fast path\n\n${verdict}\n\n## 11. Other\n\nx\n`;
const impact = (n) => `## Change points\n\n| Chỗ | Category |\n|---|---|\n${Array.from({ length: n }, (_, i) => `| a${i} \`src/a${i}.ts:1\` | must patch |`).join('\n')}\n`;
const ticket = (baText, { points = 1, auto = true } = {}) => {
  const w = tmp();
  const s = newState('sample', '1');
  s.flags.auto = auto;
  writeState(w, s);
  put(join(w, 'ba.md'), baText);
  put(join(w, 'trace/impact.md'), impact(points));
  return w;
};

test('short path by rule: only a clearly eligible ticket with nothing left to decide', () => {
  for (const v of ['`eligible` — kind là change, 1 điểm', '**eligible** — kind là `change`', 'Eligible: all hold']) assert.equal(fastPathRule(ticket(ba(v))).ok, true, v);
  assert.equal(fastPathRule(ticket('Ticket kind: bug\nFast path: eligible\n')).ok, true);
  for (const v of ['`not eligible` — a server call changes', '**Not eligible**: 5 points', 'Có thể eligible', '']) assert.equal(fastPathRule(ticket(ba(v))).ok, false, v);
  assert.match(fastPathRule(ticket(ba('not eligible — data'))).why, /not eligible/);
  for (const q of ['- Q1 · **Số nào** · …', '### Q1 · Số nào', '**Q2** · x', '| Q1 | x |', 'Q1 · x']) assert.match(fastPathRule(ticket(ba('eligible', q))).why, /question/, q);
  assert.equal(fastPathRule(ticket(ba('eligible'), { points: 3 })).ok, true);
  assert.match(fastPathRule(ticket(ba('eligible'), { points: 4 })).why, /must-patch/);
  const open = ticket(ba('eligible'));
  logQuestion(open, { id: 'clarify-Q1', text: 'x?' });
  assert.match(fastPathRule(open).why, /clarify-Q1/);
  assert.equal(fastPathRule(tmp()).ok, false);
});

test('fast-path: takes the short path by rule in autopilot, logged; leaves the choice to the owner otherwise', () => {
  const env = { NQT_DATA_DIR: tmp() };
  const w = ticket(ba('eligible'));
  const r = nqt(env, 'fast-path', w);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /taken by rule/);
  assert.equal(readState(w).flags.fast, true);
  const [e] = readLog(w);
  assert.deepEqual([e.id, e.by, e.redLine], ['approval-1', 'lead', false]);
  assert.ok(e.answer && e.reason);
  nqt(env, 'fast-path', w);
  assert.equal(readLog(w).length, 1, 'asked once');

  const no = ticket(ba('not eligible — data'));
  assert.equal(nqt(env, 'fast-path', no).status, 1);
  assert.equal(readState(no).flags.fast, null);
  assert.equal(readLog(no).length, 0);

  const owner = ticket(ba('eligible'), { auto: false });
  const o = nqt(env, 'fast-path', owner);
  assert.equal(o.status, 1);
  assert.match(o.stdout, /owner/);
  assert.equal(readState(owner).flags.fast, null);
});
