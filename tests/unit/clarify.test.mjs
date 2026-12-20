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
