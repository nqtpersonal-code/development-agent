import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScenarios, scenarioProblems } from '../../plugin/scripts/lib/scenariocheck.mjs';
import { IMPACT_GROUPS } from '../../plugin/scripts/lib/bachecks.mjs';

const sc = (id, lines) => `### ${id} · title\n${lines.join('\n')}\n`;
const OK = ['Kind: positive', 'Priority: P1', 'Verify by: code', 'Data check: class 3A is open and has 12 students'];
const BA_NONE = `## Impact groups\n${IMPACT_GROUPS.map((g) => `- ${g}: none — not touched`).join('\n')}\n`;

test('parseScenarios reads id, priority, method, kinds and changes', () => {
  const s = parseScenarios(sc('TC1', OK) + sc('P1', ['Kind: reproduction, boundary', 'Priority: P2', 'Verify by: **api**', 'Data check: ok', 'Changes: fees#7 amount 10 → ?']));
  assert.deepEqual(s.map(({ id, priority, method, kinds, writes }) => ({ id, priority, method, kinds, writes })), [
    { id: 'TC1', priority: 'P1', method: 'code', kinds: ['positive'], writes: false },
    { id: 'P1', priority: 'P2', method: 'api', kinds: ['reproduction', 'boundary'], writes: true },
  ]);
});

test('a scenario without a priority or a data check is sent back', () => {
  const r = scenarioProblems(sc('TC2', ['Kind: positive', 'Verify by: code']), { baText: BA_NONE, briefText: '' });
  assert.deepEqual(r.problems, ['TC2 has no Priority (P1 main flow, money, data · P2 exceptions, boundaries · P3 layout, rare)', 'TC2 has no "Data check:" (or "Data missing:" with the steps to create the data)']);
  assert.deepEqual(scenarioProblems(sc('TC2', [...OK.slice(0, 3), 'Data missing: no class with a late payment — create one: Fees → Add …']), { baText: BA_NONE }).problems, []);
});

test('a scenario that writes data must list what it changes', () => {
  const r = scenarioProblems(sc('TC4', ['Kind: positive', 'Priority: P1', 'Verify by: api', 'Data check: ok', 'Steps: POST /fees to save the new amount']), { baText: BA_NONE });
  assert.deepEqual(r.problems, ['TC4 writes data but has no "Changes:" line (rows it changes and their values before)']);
  assert.deepEqual(scenarioProblems(sc('TC4', ['Kind: positive', 'Priority: P1', 'Verify by: code', 'Data check: ok', 'Steps: read the save handler']), { baText: BA_NONE }).problems, []);
});

test('a vague expected result in a browser step is a warning', () => {
  const r = scenarioProblems(sc('TC5', ['Kind: positive', 'Priority: P1', 'Verify by: browser', 'Data check: ok', 'Expected: the list shows correctly']), { baText: BA_NONE });
  assert.deepEqual(r.problems, []);
  assert.match(r.warnings[0], /TC5.*concrete/);
});

test('an impact group with impact and no scenario is a warning', () => {
  const ba = BA_NONE.replace('- notifications: none — not touched', '- notifications: the parent e-mail shows the new amount');
  const r = scenarioProblems(sc('TC1', OK), { baText: ba });
  assert.deepEqual(r.warnings, ['impact group "notifications" has an impact in ba.md but no scenario names it (write "Impact: notifications" in the scenario that checks it)']);
  assert.deepEqual(scenarioProblems(sc('TC1', OK) + sc('R1', [...OK, 'Impact: notifications']), { baText: ba }).warnings, []);
});

test('a criterion with a number or a date needs a negative or boundary case', () => {
  const brief = '## Acceptance criteria\n- TC1: a late fee of 5% after 10 days\n- TC2: shows the name\n';
  const r = scenarioProblems(sc('TC1', OK) + sc('TC2', OK), { baText: BA_NONE, briefText: brief });
  assert.deepEqual(r.warnings, ['TC1 has a number or a date but no negative or boundary scenario (Kind: negative | boundary)']);
  assert.deepEqual(scenarioProblems(sc('TC1', OK) + sc('TC1b', [...OK.slice(1), 'Kind: boundary']) + sc('TC2', OK), { baText: BA_NONE, briefText: brief }).warnings, []);
});

test('labels written with a translation first are read', () => {
  const s = parseScenarios(sc('TC2', ['- Loại (Kind): negative', '- Ưu tiên (Priority): P2', '- Cách kiểm (Verify by): api', '- Kiểm tra dữ liệu (Data check): ok', '- Thay đổi (Changes): fees#7']));
  assert.deepEqual({ p: s[0].priority, m: s[0].method, k: s[0].kinds, w: s[0].writes }, { p: 'P2', m: 'api', k: ['negative'], w: true });
  assert.ok(!scenarioProblems(sc('TC2', ['- Ưu tiên (Priority): P2', '- Kiểm tra dữ liệu (Data check): ok', 'Kind: positive', 'Verify by: code'])).problems.length);
});
