// Defects found by the first self-test on a real run (2026-12-20).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { newState, writeState, STEPS } from '../../plugin/scripts/lib/state.mjs';
import { planCheck } from '../../plugin/scripts/lib/plancheck.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';
import { runAutopilot } from '../../plugin/scripts/lib/autopilot.mjs';
import { report } from '../../tools/token-report.mjs';

const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
const put = (p, t) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); };
const nqt = (env, ...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', env: { ...process.env, ...env } });
const at = (step, fast) => {
  const s = newState('sample', '1');
  for (const x of STEPS.slice(0, STEPS.indexOf(step))) s.steps[x] = 'done';
  s.current = step;
  s.flags.fast = fast;
  return s;
};
const sections = (out) => [...out.matchAll(/^## (\S+)/gm)].map((m) => m[1]);

test('short path: every step it merges or skips hands over the fast-path instructions', () => {
  const w = tmp();
  // design is the last step before plan and has no /clear boundary of its own.
  writeState(w, at('design', true));
  assert.deepEqual(sections(nqt({}, 'state', w, '--set', 'design=skipped').stdout), ['fast-path']);
  writeState(w, at('risk', true));
  assert.deepEqual(sections(nqt({}, 'state', w, '--set', 'risk=skipped').stdout), ['brief']);
  writeState(w, at('design', null));
  assert.ok(sections(nqt({}, 'state', w, '--set', 'design=done').stdout).includes('plan'));
});

test('short path: a fresh session started in the middle gets the fast-path instructions', () => {
  const dataDir = tmp(), root = tmp();
  const start = (step, fast, env = {}) => {
    writeState(join(dataDir, 'work', 'sample', '1'), at(step, fast));
    put(join(dataDir, 'work', 'sample', '1', 'ticket.md'), '# t');
    const r = nqt({ NQT_DATA_DIR: dataDir, ...env }, 'start', '--ticket', '1', '--project', 'sample', '--root', root, '--auto');
    return r;
  };
  const probe = start('plan', true);
  if (/start: MISSING/.test(probe.stdout)) return; // superpowers or Graphify not installed here
  for (const step of ['plan', 'plan-check', 'implement']) assert.deepEqual(sections(start(step, true).stdout), ['fast-path'], step);
  assert.deepEqual(sections(start('test-design', true).stdout), ['test-design', 'fast-path']);
  assert.deepEqual(sections(start('review', true).stdout), ['review']);
  assert.ok(!sections(start('plan', null).stdout).includes('fast-path'));
  assert.match(start('plan', true, { NQT_MAX_COST_USD: '8' }).stdout, /cost cap \$8\b/);
  assert.match(start('plan', true, { NQT_MAX_COST_USD: '' }).stdout, /cost cap \$10\b/);
});

test('the runner tells its sessions the cost cap of this run', async () => {
  const w = tmp(), fake = join(tmp(), 'fake.mjs'), seen = join(w, 'seen.txt');
  writeState(w, at('report', null));
  writeFileSync(fake, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(seen)}, process.env.NQT_MAX_COST_USD ?? 'none'); console.log(JSON.stringify({ is_error: true, result: 'x', total_cost_usd: 0 }));`);
  await runAutopilot({ root: w, work: w, ticket: '1', maxCostUsd: 8, claude: `"${process.execPath}" "${fake}"` });
  const { readFileSync } = await import('node:fs');
  assert.equal(readFileSync(seen, 'utf8'), '8');
});

test('plan-check: naming a do-not-touch file as left alone is not touching it', () => {
  const brief = ['## Acceptance criteria', '- TC1: shows phone', '## Change points', '| place | category |', '|---|---|',
    '| table `web/src/pages/StudentsPage.tsx` | must patch |', '| list `api/src/students/students.service.ts` | do not touch |'].join('\n');
  const verdict = (extra) => planCheck({ brief, plan: `### Task 1 (TC1)\n- Modify: \`web/src/pages/StudentsPage.tsx:21\`\n${extra}\n` }).verdict;
  const file = '`api/src/students/students.service.ts`';
  for (const ok of [
    `- Không đụng do-not-touch: ${file}.`,
    `- Chỉ sửa StudentsPage.tsx. Không sửa ${file}.`,
    `Đường cũ giữ nguyên: ${file}, ClassDetailPage.`,
    `Do not touch ${file}.`, `${file} stays unchanged.`,
    `- Consumes: \`phone\` from ${file}`,
    `**Do not touch:**\n- ${file}\n- other`, `## Do not touch\n\n- ${file}`,
  ]) assert.equal(verdict(ok), 'pass', ok);
  for (const bad of [
    `- Modify: ${file}`, `Sửa ${file} để trả thêm số.`, `- [ ] Step 2: add phone in ${file}`,
    `- Modify: ${file} (giữ nguyên thứ tự)`,
    `Không sửa StudentNewPage.tsx. Sửa ${file}.`,
    `Do not touch fees.\nThen change ${file}`,
    `**Do not touch:**\n- other\n\nModify ${file}`,
    `**Do not touch:**\n- other\n- Modify: ${file}`,
    `## Do not touch\n- other\n## Task 2\n- ${file}`,
  ]) assert.equal(verdict(bad), 'revise', bad);
});

test('check-work converge: code links in the owner-facing test results must hold too', () => {
  const root = tmp(), w = tmp();
  put(join(root, 'web/src/A.tsx'), 'a\nb\n');
  const links = (href) => {
    put(join(w, 'summary/test-results.md'), `TC1 [A.tsx:2](${href}#L2) ![shot](../ui/tc1.png)\n`);
    return checkWork(w, 'converge', { root }).problems.filter((p) => p.startsWith('summary/test-results.md:'));
  };
  assert.deepEqual(links('../web/src/A.tsx'), ['summary/test-results.md:1 [A.tsx:2] — no such file in the project']);
  assert.deepEqual(links('web/src/A.tsx'), []);
  assert.equal(nqt({}, 'check-links', w, '--root', root).status, 0);
  links('../web/src/A.tsx');
  assert.equal(nqt({}, 'check-links', w, '--root', root).status, 1);
});

test('token report: a reply logged on several lines counts its final output, once', () => {
  const d = tmp(), f = join(d, 's.jsonl');
  const line = (id, output, content = []) => JSON.stringify({ message: { id, model: 'm', usage: { input_tokens: 100, output_tokens: output }, content } });
  put(f, [line('a', 5), line('a', 500, [{ type: 'tool_use', id: 't1', input: { command: 'node nqt.mjs state W --set review=done' } }])].join('\n'));
  put(join(d, 's/subagents/x.jsonl'), [line('b', 1), line('b', 40), line('b', 900)].join('\n'));
  put(join(d, 's/subagents/x.meta.json'), JSON.stringify({ agentType: 'nqt:qc', toolUseId: 't1' }));
  const r = report([f]);
  assert.deepEqual([r.lead.output, r.lead.input, r.lead.calls], [500, 100, 1]);
  assert.deepEqual([r.byAgent['nqt:qc'].output, r.byAgent['nqt:qc'].input, r.byModel.m.output], [900, 100, 1400]);
  assert.equal(r.byStep.review.lead.output, 500);
});
