// The proposal as a comment for the team: plain words the owner pastes into the tracker themselves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { proposalComment } from '../../plugin/scripts/lib/proposalcomment.mjs';

const script = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
const P = `# Proposal
Status: draft

## Understanding
Excused absences are not charged ([fees](src/fees/total.ts#L40)).

## Work items
### G1 · [Change] Monthly fee
- Today: every absence is charged → G1
- Afterwards: an excused absence is not charged
- Example: 4 lessons, 1 excused → 3 charged
- Mockup: M1

## Mockups
| M1 | Fee table | charged lessons | [mockup](proposal/mockups/M1.html) |

## Technical direction
- reuse \`calcFee()\` in [total.ts:40](src/fees/total.ts#L40)

## Not doing
- Refunds for past months

## Assumptions
none

## Questions
- Q1 · **Late note** · An absence excused after the bill is sent: change the bill?
  - options: No, next month (Recommended) — the bill stays · Yes — the bill is sent again
  - evidence: 12 such notes last term (\`attendance.excused_at\`)
`;

test('keeps items and question options, drops code links and technical direction', () => {
  const c = proposalComment(P, { language: 'en' });
  assert.match(c, /G1 · \[Change\] Monthly fee/);
  assert.match(c, /an excused absence is not charged/);
  assert.match(c, /4 lessons, 1 excused → 3 charged/);
  assert.match(c, /No, next month \(Recommended\)/);
  assert.match(c, /Refunds for past months/);
  assert.doesNotMatch(c, /\]\(/);
  assert.doesNotMatch(c, /total\.ts|calcFee|excused_at|M1/);
  assert.match(c, /Needs the team's opinion/);
});

test('Vietnamese labels', () => {
  const c = proposalComment(P, { language: 'Vietnamese' });
  assert.match(c, /Cần ý kiến của nhóm/);
  assert.doesNotMatch(c, /Needs the team's opinion/);
});

test('proposal-comment writes WORK/proposal/comment.md and prints its path', () => {
  const w = tmp();
  writeFileSync(join(w, 'proposal.md'), P);
  const r = spawnSync(process.execPath, [script, 'proposal-comment', w, '--language', 'vi'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const f = join(w, 'proposal', 'comment.md');
  assert.ok(existsSync(f));
  assert.match(r.stdout, /comment\.md/);
  assert.match(readFileSync(f, 'utf8'), /Cần ý kiến của nhóm/);
});
