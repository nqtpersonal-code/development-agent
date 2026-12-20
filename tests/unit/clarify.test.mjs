// The clarify flow: a guide agreed with the owner before the ticket is worked, which the
// main flow finds by itself, weighs point by point, and does without when there is none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { readGuide, guideProblems, agreeGuide, guideLine } from '../../plugin/scripts/lib/clarify.mjs';
import { checkWork } from '../../plugin/scripts/lib/workcheck.mjs';
import { logQuestion, logAnswer } from '../../plugin/scripts/lib/qalog.mjs';
import { agentBrief } from '../../plugin/scripts/lib/docs.mjs';

const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
const plugin = fileURLToPath(new URL('../../plugin/', import.meta.url));
const put = (p, t) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); };
const guide = ({ status = 'draft', mockups = '| M1 | Danh sách điểm danh | [mockups/M1.html](mockups/M1.html) |' } = {}) => `# Clarify guide
Status: ${status}

## Cách hiểu ticket (Understanding)
- G1 · Học sinh vắng có phép không bị tính phí buổi đó.

## Đầu ra (Expected output)
| id | output |
|---|---|
| G2 | Bảng phí tháng hiện số buổi được trừ |

## Out of scope
- G3 · Không sửa hóa đơn đã chốt.

## Flows to add
none

## Flows to change
| G10 | Điểm danh → tính phí | đang tính mọi buổi |

## Mockups
| id | screen | file |
|---|---|---|
${mockups}

## Open points
none
`;
const withGuide = (opts) => { const w = tmp(); put(join(w, 'clarify', 'clarify.md'), guide(opts)); put(join(w, 'clarify', 'mockups', 'M1.html'), '<p>x</p>'); return w; };

test('readGuide finds the points, the mockups and the status; no guide is null', () => {
  assert.equal(readGuide(tmp()), null);
  const g = readGuide(withGuide());
  assert.deepEqual(g.points, ['G1', 'G2', 'G3', 'G10']);
  assert.deepEqual(g.mockups, [{ id: 'M1', file: 'mockups/M1.html' }]);
  assert.equal(g.agreed, false);
});

test('guideProblems: a missing section, a listed mockup without its file, an unanswered question', () => {
  const w = withGuide({ mockups: '| M1 | a | [mockups/M1.html](mockups/M1.html) |\n| M2 | b | [mockups/M2.html](mockups/M2.html) |\n| M3 | c | not drawn |' });
  logQuestion(w, { id: 'clarify-Q1', text: 'Vắng không phép?' });
  logQuestion(w, { id: 'ba-Q1', text: 'khác' });
  const p = guideProblems(w).join('\n');
  assert.match(p, /mockups\/M2\.html/);
  assert.match(p, /clarify-Q1/);
  assert.doesNotMatch(p, /M1|M3|ba-Q1/);
  const f = join(w, 'clarify', 'clarify.md');
  writeFileSync(f, readFileSync(f, 'utf8').replace('## Out of scope', '## Khác'));
  assert.match(guideProblems(w).join('\n'), /"Out of scope"/);
});

test('agreeGuide dates the status, and refuses while something is open', () => {
  const w = withGuide();
  logQuestion(w, { id: 'clarify-Q1', text: '?' });
  assert.throws(() => agreeGuide(w, '2026-12-20'), /clarify-Q1/);
  logAnswer(w, { id: 'clarify-Q1', answer: 'có', by: 'owner' });
  agreeGuide(w, '2026-12-20');
  assert.match(readFileSync(join(w, 'clarify', 'clarify.md'), 'utf8'), /^Status: agreed \(2026-12-20\)$/m);
  assert.equal(readGuide(w).agreed, true);
});

// --- the main flow ---
const IMPACT = ['Change points', 'What else this could break', 'Already in the system', 'Checked and rejected', 'Not scanned'].map((h) => `## ${h}\nnone\n`).join('');
const BA = 'Screen design needed: no\nTicket kind: change\nFast path: not eligible\n';
const analysed = (w, extra = '') => { put(join(w, 'trace', 'impact.md'), IMPACT); put(join(w, 'ba.md'), BA + extra); return checkWork(w, 'analysis').problems; };

test('analysis without a guide is unchanged; with one, every point needs a verdict', () => {
  assert.deepEqual(analysed(tmp()), []);
  const w = withGuide();
  assert.match(analysed(w).join('\n'), /G1, G2, G3, G10/);
  const rows = '\n## Đối chiếu (Clarify guide)\n| G1 | kept | [CODE] fee.ts:10 |\n| G2 | adjusted | màn hình đã có cột |\n| G3 | rejected | hóa đơn chốt vẫn tính lại |\n';
  const p = analysed(w, rows).join('\n');
  assert.match(p, /G10/);
  assert.doesNotMatch(p, /G1\b|G2|G3/);
  assert.deepEqual(analysed(w, `${rows}| G10 | question | ba-Q2 |\n`), []);
  assert.match(analysed(w, `${rows}| G10 | xem sau | |\n`).join('\n'), /G10/);
});

test('guideLine says what it is, what is unanswered, and when the analysis is older', () => {
  const w = withGuide({ status: 'agreed (2026-12-20)' });
  assert.equal(guideLine(tmp()), null);
  assert.match(guideLine(w), /agreed.*4 points.*1 mockup/);
  logQuestion(w, { id: 'clarify-Q2', text: '?' });
  assert.match(guideLine(w), /unanswered: clarify-Q2/);
  assert.doesNotMatch(guideLine(w), /newer than/);
  put(join(w, 'ba.md'), BA);
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(w, 'ba.md'), old, old);
  assert.match(guideLine(w), /newer than the analysis/);
});

test('CLI: clarify prints the state, --agree marks it, and start shows the guide', () => {
  const data = tmp(), w = join(data, 'work', 'sample', '1');
  put(join(w, 'clarify', 'clarify.md'), guide({ mockups: 'none' }));
  put(join(w, 'ticket.md'), '# t');
  const env = { ...process.env, NQT_DATA_DIR: data, NQT_GRAPHIFY_CMD: `"${process.execPath}"` };
  const run = (...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', env, cwd: data });
  assert.equal(run('clarify', w, '--agree').status, 0);
  assert.match(run('clarify', w).stdout, /agreed/);
  const bad = tmp();
  assert.equal(run('clarify', bad).status, 1);
  const s = run('start', '--ticket', '1', '--project', 'sample', '--root', tmp());
  if (/MISSING/.test(s.stdout)) return; // superpowers or git not on this machine
  assert.match(s.stdout, /^clarify guide: agreed/m);
});

// --- prompts ---
test('the agents that interpret the ticket know the guide is a reference, not a requirement', () => {
  for (const a of ['ba', 'code-tracer', 'screen-designer', 'architect', 'qa', 'spec-checker', 'product-owner']) {
    const b = agentBrief(plugin, a);
    assert.match(b, /## Clarify guide/, a);
    assert.match(b, /`clarify\/clarify\.md`/, a);
  }
  assert.match(readFileSync(join(plugin, 'skills', 'task-assistant', 'SKILL.md'), 'utf8'), /nqt:clarify-ticket/);
});

// --- the full study behind the guide ---
import { syncStudy, studyFiles } from '../../plugin/scripts/lib/clarify.mjs';
import { existsSync } from 'node:fs';
import { spawnSync as sh } from 'node:child_process';

test('syncStudy gives the agents the ticket, the owner answers and the notes, and keeps the rest of their brief', () => {
  const w = tmp(), st = join(w, 'clarify', 'study');
  put(join(w, 'ticket.md'), '# Vé');
  put(join(w, 'clarify', 'notes.md'), '- 2026-12-20 · phải đếm buổi vắng\n');
  put(join(w, 'ticket-brief.md'), '# Ticket brief\n\n## 8. Owner answers\n\n- clarify-Q1 → Không.\n  Trừ khi có giấy. (2026-12-20)\n\n## 9. Open questions\n');
  syncStudy(w);
  assert.equal(readFileSync(join(st, 'ticket.md'), 'utf8'), '# Vé');
  assert.match(readFileSync(join(st, 'corrections.md'), 'utf8'), /phải đếm/);
  const b = join(st, 'ticket-brief.md');
  assert.match(readFileSync(b, 'utf8'), /clarify-Q1 → Không\.\n {2}Trừ khi có giấy/);
  writeFileSync(b, readFileSync(b, 'utf8').replace(/(## 3\. Acceptance criteria\n)/, '$1- TC1: trừ đúng\n'));
  put(join(w, 'ticket-brief.md'), '# Ticket brief\n\n## 8. Owner answers\n\n- clarify-Q1 → Có (2026-12-21)\n');
  syncStudy(w);
  const t = readFileSync(b, 'utf8');
  assert.match(t, /TC1: trừ đúng/);
  assert.match(t, /clarify-Q1 → Có/);
  assert.doesNotMatch(t, /Không\./);
  assert.equal(t.match(/clarify-Q1/g).length, 1);
});

test('the study never touches the main work files, and its questions must go through the guide', () => {
  const w = withGuide();
  put(join(w, 'clarify', 'study', 'ba.md'), '## Questions\n- `Q1` · a?\n');
  const r = spawnSync(process.execPath, [script, 'ask', w, '--from', join(w, 'clarify', 'study', 'ba.md'), '--q', 'Q1'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /clarify\.md/);
  assert.ok(!existsSync(join(w, 'summary', 'qa-log.json')));
  assert.deepEqual(studyFiles(w), ['ba.md']);
  assert.deepEqual(analysed(join(w, 'clarify', 'study')), []);
});

test('start says when the code changed after the study', () => {
  const data = tmp(), root = tmp(), w = join(data, 'work', 'sample', '1');
  const git = (...a) => sh('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: root, encoding: 'utf8' });
  put(join(root, 'fee.ts'), 'a\n'); git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'i');
  put(join(w, 'clarify', 'clarify.md'), guide({ mockups: 'none' })); put(join(w, 'ticket.md'), '# t');
  const st = join(w, 'clarify', 'study');
  put(join(st, 'trace', 'impact.md'), `${IMPACT}see [fee.ts:1](fee.ts#L1)\n`); put(join(st, 'ba.md'), BA);
  const env = { ...process.env, NQT_DATA_DIR: data, NQT_GRAPHIFY_CMD: `"${process.execPath}"` };
  const run = (...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', env, cwd: root });
  run('check-work', st, '--step', 'analysis', '--root', root);
  put(join(root, 'fee.ts'), 'b\n'); git('commit', '-qam', 'x');
  const s = run('start', '--ticket', '1', '--project', 'sample', '--root', root);
  if (/MISSING/.test(s.stdout)) return;
  assert.match(s.stdout, /clarify study: .*1 file\(s\) it cites changed/);
});

test('clarify does not cap the analysis: no tool-call or question limits, and the agents it uses exist', () => {
  const skill = readFileSync(join(plugin, 'skills', 'clarify-ticket', 'SKILL.md'), 'utf8');
  const clarifier = readFileSync(join(plugin, 'agents', 'clarifier.md'), 'utf8');
  assert.doesNotMatch(clarifier, /≤ \d+ tool calls|light look/i);
  for (const a of ['setup', 'code-tracer', 'ba', 'system-explainer', 'risk-analyst', 'architect', 'screen-designer', 'spec-checker', 'qa', 'clarifier']) {
    assert.match(skill, new RegExp(`nqt:${a}\\b`), a);
    assert.ok(existsSync(join(plugin, 'agents', `${a}.md`)), a);
  }
  assert.match(skill, /superpowers:brainstorming/);
  assert.match(skill, /graph-build/);
  assert.doesNotMatch(skill, /\bstate "WORK"|S --set|guide --step risk/);
  assert.match(readFileSync(join(plugin, 'agents', 'code-tracer.md'), 'utf8'), /DEPTH=full/);
});

// --- the offer before the main flow starts ---
import { offerClarify } from '../../plugin/scripts/lib/clarify.mjs';
import { newState, setStep, writeState, readState } from '../../plugin/scripts/lib/state.mjs';

test('clarify is offered once, only before the analysis, and only when nothing was clarified', () => {
  const fresh = () => { const w = tmp(); writeState(w, newState('p', '1')); return w; };
  const offer = (w, auto = false) => offerClarify(w, readState(w), { auto });
  const w = fresh();
  assert.equal(offer(w), true);
  assert.equal(offer(w, true), false, 'nobody to ask in an autopilot session');
  logQuestion(w, { id: 'start-0', text: 'Clarify?' });
  assert.equal(offer(w), true, 'asked but not answered (a /clear in between): ask again');
  logAnswer(w, { id: 'start-0', answer: 'không', by: 'owner' });
  assert.equal(offer(w), false);
  const g = fresh(); put(join(g, 'clarify', 'clarify.md'), guide());
  assert.equal(offer(g), false, 'a guide, even a draft');
  const st = fresh(); put(join(st, 'clarify', 'study', 'ba.md'), BA);
  assert.equal(offer(st), false, 'a study without a guide yet');
  const n = fresh(); put(join(n, 'clarify', 'notes.md'), '- x\n');
  assert.equal(offer(n), false, 'the owner already started talking');
  const ran = fresh(); put(join(ran, 'autopilot.log'), 'start\n');
  assert.equal(offer(ran), false, 'an automatic run works or worked on it');
  const late = fresh(); setStep(late, 'setup', 'done');
  assert.equal(offer(late), true);
  setStep(late, 'analysis', 'done');
  assert.equal(offer(late), false, 'too late: the ticket is analysed');
});

test('start prints the offer, and the skill tells the lead what to do with it', () => {
  const data = tmp(), root = tmp();
  put(join(data, 'work', 'sample', '1', 'ticket.md'), '# t');
  const env = { ...process.env, NQT_DATA_DIR: data, NQT_GRAPHIFY_CMD: `"${process.execPath}"` };
  const start = (...a) => spawnSync(process.execPath, [script, 'start', '--ticket', '1', '--project', 'sample', '--root', root, ...a], { encoding: 'utf8', env, cwd: root }).stdout;
  const s = start();
  if (/MISSING/.test(s)) return;
  assert.match(s, /^clarify: none yet — ask \(start-0\)/m);
  assert.doesNotMatch(start('--auto'), /clarify: none yet/);
  assert.match(readFileSync(join(plugin, 'skills', 'task-assistant', 'SKILL.md'), 'utf8'), /`clarify: none yet`/);
});

// --- the execution note ---
test('the execution note is free text: start points to it, and nothing checks its form', () => {
  const data = tmp(), w = join(data, 'work', 'sample', '1');
  put(join(w, 'ticket.md'), '# t');
  put(join(w, 'clarify', 'clarify.md'), guide({ mockups: 'none' }));
  const env = { ...process.env, NQT_DATA_DIR: data, NQT_GRAPHIFY_CMD: `"${process.execPath}"` };
  const run = (...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', env, cwd: data });
  assert.doesNotMatch(run('clarify', w).stdout, /execution note/);
  put(join(w, 'clarify', 'execution.md'), 'Làm phần nhập trước, xem dữ liệu thật rồi mới tính tiếp.\n');
  const c = run('clarify', w, '--agree');
  assert.equal(c.status, 0, c.stdout + c.stderr);
  assert.match(c.stdout, /^execution note: clarify\/execution\.md \(advice/m);
  assert.equal(readFileSync(join(w, 'clarify', 'execution.md'), 'utf8'), 'Làm phần nhập trước, xem dữ liệu thật rồi mới tính tiếp.\n');
  const s = run('start', '--ticket', '1', '--project', 'sample', '--root', data);
  if (!/MISSING/.test(s.stdout)) assert.match(s.stdout, /^execution note:/m);
  const t = (p) => readFileSync(join(plugin, p), 'utf8');
  assert.match(t('skills/clarify-ticket/SKILL.md'), /execution\.md/);
  assert.match(t('skills/task-assistant/SKILL.md'), /`execution note:`/);
  assert.match(t('skills/task-assistant/references/superpowers-bridge.md'), /execution\.md/);
});
