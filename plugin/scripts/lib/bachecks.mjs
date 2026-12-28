// Checks on ba.md that a script can make: every impact group judged, every rule that depends
// on a classification checked against the data, an example next to each question, and the
// project's extra requirement sources that apply to a ticket.

export const IMPACT_GROUPS = ['other flows', 'roles', 'reports', 'notifications', 'money', 'existing data', 'permissions'];

// The text under the first heading whose line contains `name` (case ignored), up to the next heading of the same or a higher level.
export function sectionText(text, name) {
  const lines = String(text ?? '').split(/\r?\n/);
  const i = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.toLowerCase().includes(name.toLowerCase()));
  if (i === -1) return null;
  const level = /^#+/.exec(lines[i])[0].length;
  const end = lines.findIndex((l, k) => k > i && new RegExp(`^#{1,${level}}\\s`).test(l));
  return lines.slice(i + 1, end === -1 ? undefined : end).join('\n');
}

const items = (sec) => sec.split(/\r?\n/).filter((l) => /^\s*(?:[-*+]|\d+[.)])\s+\S/.test(l));
// "none" (or "không", "không có") and nothing that says why.
const BARE_NONE = /^[\s:—–-]*(none|n\/a|không có|không)[\s.]*$/i;

export function impactGroupProblems(baText) {
  const sec = sectionText(baText, 'impact groups');
  if (sec === null) return [`ba.md has no "Impact groups" section (one line per group: ${IMPACT_GROUPS.join(', ')})`];
  const problems = [];
  const lines = items(sec);
  for (const g of IMPACT_GROUPS) {
    const line = lines.find((l) => l.toLowerCase().includes(g));
    if (!line) { problems.push(`ba.md → "Impact groups" has no line for ${g} (the impact, or "none — <why>")`); continue; }
    const after = line.slice(line.toLowerCase().indexOf(g) + g.length).replace(/^\s*\)/, '');
    if (BARE_NONE.test(after)) problems.push(`ba.md → "Impact groups": ${g}: "none" needs a reason ("none — <why>")`);
  }
  return problems;
}

const questionIds = (baText) => new Set([...String(baText).matchAll(/^\s*(?:#{1,6}\s*|[-*+]\s*|\d+[.)]\s*)?[*`]*(Q\d+)\b/gm)].map((m) => m[1]));

export function separationProblems(baText) {
  const sec = sectionText(baText, 'can the data tell them apart');
  if (sec === null) return ['ba.md has no "Can the data tell them apart" section (per rule that depends on a classification: `yes: <evidence>` or `no → Q<n>`; or one line "no rule depends on a classification — <why>")'];
  const asked = questionIds(baText);
  const problems = [];
  for (const l of items(sec)) {
    const no = /[·:]\s*no\b(.*)$/i.exec(l);
    if (!no) continue;
    const rule = l.replace(/^\s*[-*+]\s*/, '').split(/\s*[·:]\s*no\b/i)[0].trim();
    const q = /\bQ\d+\b/.exec(no[1])?.[0];
    if (!q) problems.push(`ba.md → "Can the data tell them apart": "${rule}" cannot be told apart but names no question (no → Q<n>)`);
    else if (!asked.has(q)) problems.push(`ba.md → "Can the data tell them apart": "${rule}" cannot be told apart but ${q} is not a question of ba.md`);
  }
  return problems;
}

const EXAMPLE = /^\s*(?:[-*+]\s*)?[*_]*(e\.g\.|example|ví dụ)/im;
// Questions of the Questions section whose block carries no example line.
export function questionsWithoutExample(baText) {
  const sec = sectionText(baText, 'questions');
  if (sec === null) return [];
  const blocks = [];
  for (const line of sec.split(/\r?\n/)) {
    const m = /^\s*(?:#{1,6}\s*|[-*+]\s*|\d+[.)]\s*)[*`]*(Q\d+)\b/.exec(line);
    if (m) blocks.push({ id: m[1], text: '' });
    else if (blocks.length) blocks[blocks.length - 1].text += `${line}\n`;
  }
  return blocks.filter((b) => !EXAMPLE.test(b.text)).map((b) => b.id);
}

// project.md → extraSources: { name, path | command, when }. A source applies when it has no
// `when`, or when the ticket text contains it (case ignored).
export function extraSourcesFor(cfgProject, ticketText) {
  const list = Array.isArray(cfgProject?.extraSources) ? cfgProject.extraSources : [];
  const t = String(ticketText ?? '').toLowerCase();
  return list.filter((s) => s && s.name && (s.path || s.command) && (!s.when || t.includes(String(s.when).toLowerCase())));
}
