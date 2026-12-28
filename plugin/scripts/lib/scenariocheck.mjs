// Checks on test-scenarios.md beyond "every criterion has a scenario": each scenario has a
// priority and a data check, a scenario that writes lists what it changes, the impact groups
// of ba.md and the criteria with numbers or dates get the cases they need.
import { IMPACT_GROUPS, sectionText } from './bachecks.mjs';
import { criteriaIds } from './plancheck.mjs';

const ID = '(?:TC\\d+|[PXR]\\d{1,2})[a-z]?';
const OPEN_HEAD = new RegExp(`^\\s*#{1,6}\\s+.*?\\b(${ID})\\b`);
const OPEN_ITEM = new RegExp(`^\\s*(?:[-*+]|\\d+[.)])?\\s*[*_\`\\[(]*(${ID})\\b`);
const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
const isSep = (line) => /^\s*\|[\s:|-]+\|\s*$/.test(line);

// One block per scenario: from the line that opens its id to the next one. A table row is its own
// block, with "<header>: <cell>" lines added so the same labels are read.
function blocks(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const out = [];
  let header = null;
  lines.forEach((line, i) => {
    if (/^\s*\|/.test(line)) {
      if (isSep(line)) return;
      if (isSep(lines[i + 1] ?? '')) { header = cells(line); return; }
      const row = cells(line);
      const first = /^\d*$/.test(row[0]) ? row[1] ?? '' : row[0];
      const m = new RegExp(`^[*_\`]*(${ID})\\b`).exec(first);
      if (!m) { if (out.length) out.at(-1).text += `${line}\n`; return; }
      const extra = header ? header.map((h, k) => `${h}: ${row[k] ?? ''}`).join('\n') : '';
      out.push({ id: m[1], text: `${line}\n${extra}\n` });
      return;
    }
    header = null;
    const m = OPEN_HEAD.exec(line) ?? OPEN_ITEM.exec(line);
    if (m && !/^\s*[-*+]?\s*[*_]*(priority|kind|verify|data|changes|impact|expected|steps?|pitfall)\b/i.test(line)) out.push({ id: m[1], text: `${line}\n` });
    else if (out.length) out.at(-1).text += `${line}\n`;
  });
  return out;
}

// "Priority:", or with a translation first: "Ưu tiên (Priority):".
const label = (text, name) => new RegExp(`^\\s*(?:[-*+]\\s*)?[*_]*(?:[^:\\n]{0,30}\\(\\s*)?${name}\\s*\\)?[*_]*\\s*:\\s*[*_\`]*([^\\n]*)`, 'imu').exec(text)?.[1]?.trim() ?? null;

// "Kind: x · Priority: P1 · Verify by: code" on one line is three labels.
const INLINE = /[ \t]+[·|][ \t]+(?=[*_]*(?:priority|ưu tiên|verify by|kind|changes|data check|data missing|impact|pitfall|expected)[*_]*\s*:)/gi;
const splitLabels = (block) => block.split('\n').map((l) => (/^\s*\|/.test(l) ? l : l.replace(INLINE, '\n'))).join('\n');

export function parseScenarios(text) {
  return blocks(text).map(({ id, text: raw }) => {
    const block = splitLabels(raw);
    const pr = /^(P[123])\b/i.exec(label(block, 'priority') ?? label(block, 'ưu tiên') ?? '');
    const method = /^(code|api|browser)\b/i.exec(label(block, 'verify by') ?? '');
    const kinds = (label(block, 'kind') ?? '').toLowerCase().split(/[,/;]+/).map((k) => k.replace(/[*_`]/g, '').trim()).filter(Boolean);
    return { id, block, priority: pr ? pr[1].toUpperCase() : null, method: method ? method[1].toLowerCase() : null, kinds, writes: label(block, 'changes') !== null };
  });
}

const WRITE = /\b(insert|update|delete|save|saves|create|creates|submit|post|put|patch|import|lưu|thêm|xóa|xoá|sửa|cập nhật)\b/i;
const VAGUE = /\b(correctly|properly|as expected|works)\b|hiển thị đúng|đúng như mong đợi|bình thường/i;
const tcOf = (id) => /^TC\d+/.exec(id)?.[0] ?? null;

export function scenarioProblems(text, { baText = '', briefText = '' } = {}) {
  const problems = [];
  const warnings = [];
  const list = parseScenarios(text);
  for (const s of list) {
    if (!s.priority) problems.push(`${s.id} has no Priority (P1 main flow, money, data · P2 exceptions, boundaries · P3 layout, rare)`);
    if (label(s.block, 'data check') === null && label(s.block, 'data missing') === null) problems.push(`${s.id} has no "Data check:" (or "Data missing:" with the steps to create the data)`);
    const steps = s.block.split(/\r?\n/).filter((l) => !/^\s*(?:[-*+]\s*)?[*_]*(changes|expected|data check|data missing)\b/i.test(l)).join('\n');
    if (s.method && s.method !== 'code' && !s.writes && WRITE.test(steps)) problems.push(`${s.id} writes data but has no "Changes:" line (rows it changes and their values before)`);
    if (s.method === 'browser' && VAGUE.test(label(s.block, 'expected') ?? '')) warnings.push(`${s.id}: the expected result is not concrete ("the message **…** appears", the value shown), never "shows correctly"`);
  }
  const groups = sectionText(baText, 'impact groups');
  if (groups !== null) {
    const all = list.map((s) => s.block.toLowerCase()).join('\n');
    for (const g of IMPACT_GROUPS) {
      const line = groups.split(/\r?\n/).find((l) => /^\s*[-*+]/.test(l) && l.toLowerCase().includes(g));
      if (!line) continue;
      const after = line.slice(line.toLowerCase().indexOf(g) + g.length).replace(/^[\s)]*[:—–-]?\s*/, '');
      if (/^(none|không)\b/i.test(after)) continue;
      if (!all.includes(g)) warnings.push(`impact group "${g}" has an impact in ba.md but no scenario names it (write "Impact: ${g}" in the scenario that checks it)`);
    }
  }
  const criteria = sectionText(briefText, 'acceptance criteria') ?? '';
  const asked = criteriaIds(briefText);
  for (const m of criteria.matchAll(/^\s*(?:[-*+]|\d+[.)])?\s*[*_`]*(TC\d+)\b([^\n]*)/gm)) {
    const [, tc, rest] = m;
    if (!asked.includes(tc)) continue; // dropped
    if (!/\d|\b(day|date|week|month|year|before|after|limit|max|min|at least|at most)\b|ngày|tháng|năm|trước|sau|tối đa|tối thiểu/i.test(rest)) continue;
    const mine = list.filter((s) => tcOf(s.id) === tc || new RegExp(`\\b${tc}\\b`).test(s.block));
    if (!mine.some((s) => s.kinds.some((k) => /negative|boundary|âm|biên/.test(k)))) warnings.push(`${tc} has a number or a date but no negative or boundary scenario (Kind: negative | boundary)`);
  }
  return { problems, warnings };
}
