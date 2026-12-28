// One answer to "can I trust this test run?", computed from the scenarios and qa-report.md so a
// thin run never reads like a full one: FAIL, READY, or NOT ENOUGH CONFIDENCE with what lowered it.
// It only proposes; the owner decides. Also: bug lines keep their id from round to round.
import { parseScenarios } from './scenariocheck.mjs';
import { IMPACT_GROUPS, sectionText } from './bachecks.mjs';

const RESULT = /không đạt|chưa đạt|chưa kiểm|not tested|cannot verify|\bfail(?:ed)?\b|\bpass(?:ed)?\b|đạt/i;
const norm = (w) => (/không đạt|chưa đạt|fail/i.test(w) ? 'fail' : /chưa kiểm|not tested|cannot verify/i.test(w) ? 'not tested' : 'pass');
const withoutSpecToCode = (report) => {
  const s = sectionText(report, 'spec to code');
  return s === null ? String(report ?? '') : String(report).replace(s, '');
};

// { <scenario id>: 'pass' | 'fail' | 'not tested' } from the first line naming the id with a result after it.
export function scenarioResults(scenariosText, report) {
  const lines = withoutSpecToCode(report).split(/\r?\n/).filter((l) => !/^\s*[-*+]?\s*B\d+\s*·/.test(l));
  const out = {};
  for (const { id } of parseScenarios(scenariosText)) {
    const re = new RegExp(`(?<![\\w-])${id}(?![\\w])`);
    for (const l of lines) {
      const m = re.exec(l);
      if (!m) continue;
      // A table cell that opens with a result wins over a result word inside a description.
      const cell = /^\s*\|/.test(l) && l.split('|').map((c) => c.replace(/^[^\p{L}]+/u, '')).find((c) => RESULT.exec(c)?.index === 0);
      const r = cell ? RESULT.exec(cell) : RESULT.exec(l.slice(m.index + id.length));
      if (r) { out[id] = norm(r[0]); break; }
    }
  }
  return out;
}

const BUG = /^\s*[-*+]?\s*(B\d+)\s*·\s*([A-Z]+\d+[a-z]?)\s*·\s*step\s*(\d+)\s*·\s*(critical|high|medium|low)\b/gim;
export const bugLines = (text) => [...String(text ?? '').matchAll(BUG)].map((m) => ({ id: m[1].toUpperCase(), scenario: m[2], step: m[3], severity: m[4].toLowerCase() }));

const touched = (baText, groups) => {
  const sec = sectionText(baText, 'impact groups') ?? '';
  return groups.some((g) => {
    const line = sec.split(/\r?\n/).find((l) => /^\s*[-*+]/.test(l) && l.toLowerCase().includes(g));
    return line && !/^[\s)]*[:—–-]?\s*(none|không)\b/i.test(line.slice(line.toLowerCase().indexOf(g) + g.length));
  });
};

export function qcVerdict({ scenarios, report, baText = '' }) {
  const list = parseScenarios(scenarios);
  const res = scenarioResults(scenarios, report);
  const bugs = bugLines(report);
  const failedP1 = list.filter((s) => s.priority === 'P1' && res[s.id] === 'fail').map((s) => s.id);
  if (failedP1.length || bugs.some((b) => b.severity === 'critical')) {
    return { verdict: 'FAIL', reasons: [...failedP1.map((id) => `P1 scenario ${id} failed`), ...bugs.filter((b) => b.severity === 'critical').map((b) => `${b.id} is Critical`)] };
  }
  const reasons = [];
  for (const s of list) {
    if (res[s.id] === 'fail') reasons.push(`${s.id} failed`);
    else if (s.priority === 'P1' && res[s.id] !== 'pass') reasons.push(`P1 scenario ${s.id} was not tested`);
  }
  const code = list.filter((s) => s.method === 'code').length;
  if (list.length && code * 2 > list.length) reasons.push(`more than half the scenarios are proven by reading code only (${code} of ${list.length})`);
  if (touched(baText, ['money', 'existing data']) && !list.some((s) => s.writes && s.method !== 'code' && res[s.id] === 'pass')) reasons.push('money or stored data is touched, but no scenario that ran checks the rows after a change (Changes:)');
  if (/ui touched[^\n]*\byes\b/i.test(baText) && !list.some((s) => s.method === 'browser' && res[s.id] && res[s.id] !== 'not tested')) reasons.push('the ticket changes a screen, but no browser scenario was run');
  return reasons.length ? { verdict: 'NOT ENOUGH CONFIDENCE', reasons } : { verdict: 'READY', reasons: [] };
}

// A failure seen last round (same scenario and step) keeps the bug id it had.
export function bugIdProblems(report, prevReport) {
  const prev = bugLines(prevReport);
  const out = [];
  for (const b of bugLines(report)) {
    const old = prev.find((p) => p.scenario === b.scenario && p.step === b.step);
    if (old && old.id !== b.id) out.push(`${b.scenario} step ${b.step} was ${old.id} in the last round: keep its id`);
  }
  return out;
}

export const VERDICT_LINE = /^\s*[*_#\s]*verdict[*_\s]*:\s*[*_]*\s*(FAIL|READY|NOT ENOUGH CONFIDENCE)\b/im;
