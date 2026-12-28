import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { scenarioLabels, missingLabels } from '../../plugin/scripts/lib/scenariolabels.mjs';

const SCEN = '### TC2 · save\nPriority: P1\nData check: ok\nSteps:\n1. open /students/12\n2. click "Save changes"\nExpected: the message “Saved” appears\n';

test('labels, routes and messages are read from steps and expected results', () => {
  assert.deepEqual(scenarioLabels(SCEN), [
    { id: 'TC2', label: '/students/12', kind: 'route' },
    { id: 'TC2', label: 'Save changes', kind: 'label' },
    { id: 'TC2', label: 'Saved', kind: 'message' },
  ]);
});

test('missingLabels finds labels in code or translation files, routes by their fixed part', () => {
  const root = tmp();
  mkdirSync(join(root, 'src', 'i18n'), { recursive: true });
  writeFileSync(join(root, 'src', 'i18n', 'en.json'), '{ "students.save": "Save changes", "students.saved": "Saved" }');
  writeFileSync(join(root, 'src', 'routes.ts'), "export const routes = [{ path: '/teachers/:id' }];");
  assert.deepEqual(missingLabels({ labels: scenarioLabels(SCEN), roots: [root] }), [{ id: 'TC2', label: '/students/12', kind: 'route' }]);
  writeFileSync(join(root, 'src', 'routes.ts'), "export const routes = [{ path: '/students/:id' }];");
  assert.deepEqual(missingLabels({ labels: scenarioLabels(SCEN), roots: [root] }), []);
});

test('check-work review: each finding says who fixes it, each criterion points to its lines', async () => {
  const { checkWork } = await import('../../plugin/scripts/lib/workcheck.mjs');
  const w = tmp();
  writeFileSync(join(w, 'ticket-brief.md'), '## Acceptance criteria\n- TC1: a\n- TC2: b\n');
  writeFileSync(join(w, 'review.md'), '## Findings\n- important · the total skips refunds ([a.ts:3](a.ts#L3))\n## Ticket satisfied\n- TC1 · [a.ts:3](a.ts#L3)\n');
  const msgs = () => checkWork(w, 'review').problems.join('\n');
  assert.match(msgs(), /finding without "who:/);
  assert.match(msgs(), /TC2 has no line under "Ticket satisfied"/);
  writeFileSync(join(w, 'review.md'), '## Findings\n- F1 · important · who: dev · the total skips refunds ([a.ts:3](a.ts#L3))\n## Ticket satisfied\n- TC1 · [a.ts:3](a.ts#L3)\n- TC2 · not seen met\n');
  assert.equal(msgs(), '');
});

test('typed test data is not a label; quotes next to a screen word are', () => {
  const t = '### TC5 · x\n- Kind: positive\n1. Nhập "Nguyễn Văn A" vào ô "Họ tên", ngày "12/03/2010", rồi bấm nút "Lưu"\n2. Type "abc" in the field "Email" and click "Save"\n- Expected: the message "Đã lưu" appears\n';
  assert.deepEqual(scenarioLabels(t).map((l) => l.label), ['Họ tên', 'Lưu', 'Email', 'Save', 'Đã lưu']);
});
