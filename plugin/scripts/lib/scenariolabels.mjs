// The labels, routes and messages test scenarios expect to see, checked against the code that was
// built, before the test round: one wrong label would otherwise cost a whole round ("not tested").
import { walkFiles, readText, DEFAULT_IGNORE } from './files.mjs';
import { parseScenarios } from './scenariocheck.mjs';

const SKIP = /^\s*(?:[-*+]\s*)?[*_]*(priority|kind|verify by|data check|data missing|changes|impact|pitfall|checks)\b/i;
const QUOTED = /"([^"\n]{2,80})"|“([^”\n]{2,80})”/g;
const UI_WORD = /(?:click|press|tap|select|choose|open|button|tab|menu|field|column|link|title|heading|label|screen|page|dialog|bấm|nhấn|chọn|mở|nút|ô|cột|trường|nhãn|tiêu đề|màn hình|trang|hộp thoại|liên kết)\s*$/iu;
const ROUTE = /(?<=^|[\s(`'"])(\/[A-Za-z0-9_\-/:{}.]*[A-Za-z0-9_\-}])/g;

export function scenarioLabels(text) {
  const out = [];
  for (const s of parseScenarios(text)) {
    for (const line of s.block.split(/\r?\n/).slice(1)) {
      if (SKIP.test(line)) continue;
      const expected = /^\s*(?:[-*+]\s*)?[*_]*(expected|kết quả)/i.test(line);
      const found = [];
      for (const m of line.matchAll(ROUTE)) if (!/^\/\//.test(m[1]) && !/\.\w{1,5}$/.test(m[1])) found.push({ at: m.index, label: m[1], kind: 'route' });
      for (const m of line.matchAll(QUOTED)) {
        // In a step, a quoted text is a label only right after a screen word; after "type" or "enter" it is test data.
        if (!expected && !UI_WORD.test(line.slice(Math.max(0, m.index - 24), m.index))) continue;
        found.push({ at: m.index, label: (m[1] ?? m[2]).trim(), kind: expected ? 'message' : 'label' });
      }
      found.sort((a, b) => a.at - b.at).forEach(({ label, kind }) => out.push({ id: s.id, label, kind }));
    }
  }
  return out;
}

// The fixed part of a route: "/students/12" → ["students"]; ids, :params and {params} dropped.
const fixedParts = (route) => route.split('/').filter((p) => p && !/^\d+$/.test(p) && !/^[:{]/.test(p));

export function missingLabels({ labels, roots, ignore = DEFAULT_IGNORE }) {
  if (!labels.length) return [];
  const texts = [];
  for (const root of roots) for (const abs of walkFiles(root, ignore)) {
    const t = readText(abs);
    if (t !== null) texts.push(t);
  }
  const seen = (needle) => texts.some((t) => t.includes(needle));
  return labels.filter((l) => {
    if (l.kind !== 'route') return !seen(l.label);
    const parts = fixedParts(l.label);
    if (!parts.length) return false;
    return !seen(`/${parts.join('/')}`) && !(parts.length === 1 && (seen(`'${parts[0]}'`) || seen(`"${parts[0]}"`)));
  });
}
