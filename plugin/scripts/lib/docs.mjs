import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Returns only the requested "## " sections of a markdown file, so each agent
// reads the rules it needs instead of the whole document.
export function ruleSections(file, headings) {
  const text = readFileSync(file, 'utf8');
  const parts = text.split(/^(?=## )/m);
  const byTitle = new Map(parts.filter((p) => p.startsWith('## ')).map((p) => [p.split('\n')[0].slice(3).trim(), p.trimEnd()]));
  return headings.map((h) => {
    const sec = byTitle.get(h.trim());
    if (!sec) throw new Error(`no section "${h}" in ${file} (have: ${[...byTitle.keys()].join(', ')})`);
    return sec;
  }).join('\n\n');
}

const WORK = 'Ticket work files (in `<work>`)';
const ASK = 'Owner questions';

// Which agents run on which model, read from the agent files so nothing has to repeat the list.
export function agentModelTiers(pluginRoot) {
  const tiers = { haiku: [], sonnet: [], opus: [] };
  for (const f of readdirSync(join(pluginRoot, 'agents')).filter((n) => n.endsWith('.md')).sort()) {
    const model = /^model:\s*(\S+)/m.exec(readFileSync(join(pluginRoot, 'agents', f), 'utf8'))?.[1];
    (tiers[model] ??= []).push(f.slice(0, -3));
  }
  return tiers;
}

// What each agent must know, fetched in one command (`nqt.mjs brief-for <agent>`).
export const AGENT_SECTIONS = {
  setup: { rules: ['Untrusted input', 'Local DB guard', 'Repo hygiene', 'Commands', 'Token discipline'], formats: ['project.md', 'tracer/adapter.json', 'state.json (in `<work>`)', ASK] },
  ba: { rules: ['Screen names', 'Certainty of an answer', 'Proposal', 'Untrusted input', 'Natural-language interface', 'Owner-facing words', 'Source labels', 'Never guess', 'Code and DB are truth', 'When a rule is relaxed', 'One business rule, many implementations', 'Token discipline'], formats: [WORK, ASK] },
  'code-tracer': { rules: ['Screen names', 'Proposal', 'Untrusted input', 'Code and DB are truth', 'When a rule is relaxed', 'When the owner doubts a conclusion', 'Local DB guard', 'Natural-language interface', 'One business rule, many implementations', 'Commands', 'Token discipline'], formats: [WORK, 'tracer/adapter.json'] },
  'screen-designer': { rules: ['Screen names', 'Proposal', 'Natural-language interface', 'Owner-facing words', 'Pattern library priority', 'One business rule, many implementations', 'Token discipline'], formats: [WORK, ASK] },
  'system-explainer': { rules: ['Untrusted input', 'Certainty of an answer', 'Code and DB are truth', 'When a rule is relaxed', 'When the owner doubts a conclusion', 'Natural-language interface', 'Owner-facing words', 'Source labels', 'Local DB guard', 'One business rule, many implementations', 'Commands', 'Token discipline'], formats: [] },
  architect: { rules: ['Proposal', 'Certainty of an answer', 'Design for extension', 'Never guess', 'Untrusted input', 'Surgical changes', 'Pattern library priority', 'Code and DB are truth', 'Preserve the scene', 'Natural-language interface', 'Owner-facing words', 'Token discipline'], formats: [WORK, ASK] },
  'risk-analyst': { rules: ['Preserve the scene', 'When a rule is relaxed', 'One business rule, many implementations', 'Commands', 'Natural-language interface', 'Owner-facing words', 'Token discipline'], formats: [WORK, ASK] },
  'plan-checker': { rules: ['Design for extension', 'Surgical changes', 'Never guess', 'Preserve the scene', 'Repo hygiene', 'Commands', 'Token discipline'], formats: [] },
  reviewer: { rules: ['Screen names', 'Design for extension', 'Untrusted input', 'Natural-language interface', 'Owner-facing words', 'Surgical changes', 'Repo hygiene', 'Local DB guard', 'Confidentiality', 'Preserve the scene', 'One business rule, many implementations', 'Pattern library priority', 'Token discipline'], formats: [WORK] },
  dev: { rules: ['Design for extension', 'Untrusted input', 'Surgical changes', 'Never guess', 'Repo hygiene', 'Local DB guard', 'Preserve the scene', 'One business rule, many implementations', 'Pattern library priority', 'Commands', 'Token discipline'], formats: [WORK] },
  qa: { rules: ['Screen names', 'Certainty of an answer', 'Proposal', 'Untrusted input', 'Local DB guard', 'When a rule is relaxed', 'Natural-language interface', 'Owner-facing words', 'Repo hygiene', 'Commands', 'Token discipline'], formats: [WORK] },
  qc: { rules: ['Screen names', 'Untrusted input', 'Code and DB are truth', 'Local DB guard', 'Natural-language interface', 'Owner-facing words', 'Repo hygiene', 'Commands', 'Token discipline'], formats: [WORK] },
  'feedback-sorter': { rules: ['Untrusted input', 'Code and DB are truth', 'Never guess', 'Owner-facing words', 'Token discipline'], formats: [WORK] },
  'spec-checker': { rules: ['Proposal', 'Untrusted input', 'Never guess', 'Natural-language interface', 'Owner-facing words', 'Token discipline'], formats: [WORK, ASK] },
  proposer: { rules: ['Proposal', 'Untrusted input', 'Never guess', 'Source labels', 'Code and DB are truth', 'Natural-language interface', 'Owner-facing words', 'Commands', 'Token discipline'], formats: [WORK, ASK] },
  'ui-checker': { rules: ['Token discipline', 'Natural-language interface', 'Owner-facing words'], formats: [] },
  'product-owner': { rules: ['Proposal', 'Untrusted input', 'Code and DB are truth', 'Source labels', 'Natural-language interface', 'Owner-facing words', 'One business rule, many implementations', 'Commands', 'Token discipline'], formats: [WORK, ASK] },
  lead: { rules: ['Proposal', 'Certainty of an answer', 'Untrusted input', 'Natural-language interface', 'Owner-facing words', 'Never guess', 'Asking the owner', 'Language and nicknames', 'When the owner doubts a conclusion', 'Repo hygiene', 'Commands'], formats: [ASK] },
};

const GUIDES = ['skills/task-assistant/references/flow.md', 'skills/task-assistant/references/superpowers-bridge.md'];
const DEV_STEPS = ['design', 'plan', 'plan-check', 'implement'];

// The instructions for one step of the task-assistant flow, so the lead reads
// only the step it is on. Headings are "## <step>" or "## <step> — note".
export function stepGuide(pluginRoot, step) {
  const found = [];
  for (const rel of GUIDES) {
    const text = readFileSync(join(pluginRoot, rel), 'utf8');
    for (const part of text.split(/^(?=## )/m).filter((p) => p.startsWith('## '))) {
      const key = part.slice(3).split(/[\s(—]/)[0];
      if (key === step || (key === 'dev-rules' && DEV_STEPS.includes(step))) found.push(part.trimEnd());
    }
  }
  if (!found.length) throw new Error(`no guide for step "${step}"`);
  return found.join('\n\n');
}

// On the short path these steps are skipped or merged into one dispatch, so their own guides would send
// the lead back to the full flow.
const FAST_STEPS = ['screens', 'risk', 'architect', 'checklist', 'free-qa', 'design', 'plan', 'plan-check', 'implement'];
const FAST_AS_USUAL = ['brief', 'test-design'];

// The guide of the ticket's current step, on the path the ticket takes. `fresh`: a session that starts
// here and has not seen the short path's instructions yet.
// The final checks wait for the owner's "good enough": an automatic session is not shown how to run them.
const WAIT_FOR_OWNER = '## final-checks\n\nThe final checks (unit tests, lint, type check) wait for the owner\'s "good enough". The plugin itself refuses their commands in an automatic session (its own deny list, not a setting of the owner\'s). Do not call them: end the session now with one line, "final checks wait for the owner\'s good enough".';

export function currentGuide(pluginRoot, state, { fresh = false } = {}) {
  const step = state.current;
  if (step === 'final-checks' && process.env.NQT_AUTOPILOT) return WAIT_FOR_OWNER;
  if (state.flags?.fast && FAST_STEPS.includes(step)) return stepGuide(pluginRoot, 'fast-path');
  const guide = stepGuide(pluginRoot, step);
  return fresh && state.flags?.fast && FAST_AS_USUAL.includes(step) ? `${guide}\n\n${stepGuide(pluginRoot, 'fast-path')}` : guide;
}

// The work files each agent reads or writes: its brief carries only those rows of
// the work-files table (every agent pays for every line of its brief on every turn).
export const AGENT_FILES = {
  ba: ['proposal.md', 'ticket.md', 'trace/impact.md', 'ba.md', 'screens.md', 'risk.md', 'ticket-brief.md', 'corrections.md', 'questionnaire.md'],
  'code-tracer': ['proposal.md', 'ticket.md', 'trace/impact.json', 'trace/related.json', 'trace/impact-<branch>.md', 'trace/adapter-draft.json', 'trace/impact.md', 'trace/recheck-<n>.md'],
  'screen-designer': ['proposal.md', 'proposal/mockups/', 'ba.md', 'trace/impact.md', 'screens.md', 'mockup/index.html'],
  architect: ['proposal.md', 'proposal/architecture.md', 'trace/impact.md', 'trace/related.json', 'ticket-brief.md', 'test-scenarios.md', 'questions.md', 'architecture.md'],
  'risk-analyst': ['proposal.md', 'proposal/risk.md', 'ba.md', 'trace/impact.md', 'risk.md'],
  reviewer: ['proposal.md', 'trace/impact.md', 'ticket-brief.md', 'test-scenarios.md', 'questions.md', 'architecture.md', 'spec.md', 'plan.md', 'implementation-notes.md', 'superpowers-review.md', 'review.md'],
  'product-owner': ['proposal.md', 'ticket.md', 'trace/impact.md', 'ba.md', 'screens.md', 'risk.md', 'architecture.md', 'ticket-brief.md', 'corrections.md', 'spec-check.md', 'test-scenarios.md', 'history/', 'spec.md', 'plan.md', 'plan-check.md', 'qa-report.md', 'po-decisions.md'],
  dev: ['proposal/mockups/', 'ticket-brief.md', 'test-scenarios.md', 'spec.md', 'plan.md', 'implementation-notes.md'],
  qa: ['proposal.md', 'trace/impact.md', 'trace/related.json', 'screens.md', 'ticket-brief.md', 'test-scenarios.md', 'spec.md', 'plan.md', 'implementation-notes.md'],
  qc: ['trace/impact.md', 'screens.md', 'ticket-brief.md', 'test-scenarios.md', 'spec.md', 'plan.md', 'implementation-notes.md', 'qa-report.md', 'ui/report.json', 'summary/test-results.md', 'history/'],
  proposer: ['ticket.md', 'trace/impact.md', 'proposal.md', 'proposal/notes.md', 'proposal/questions.md', 'proposal/mockups/', 'proposal/risk.md', 'proposal/architecture.md'],
  'spec-checker': ['proposal.md', 'ticket-brief.md', 'screens.md', 'architecture.md', 'spec-check.md'],
  'feedback-sorter': ['ticket-brief.md', 'test-scenarios.md'],
};

// Keeps the section's opening paragraphs, the table header, the rows for `files`,
// and the ticket-brief subsection only when the agent works with the brief.
export function workFilesFor(section, files) {
  const lines = section.split('\n');
  const tableStart = lines.findIndex((l) => l.startsWith('| File'));
  if (tableStart === -1) return section;
  const sub = lines.findIndex((l, i) => i > tableStart && l.startsWith('### '));
  const rows = lines.slice(tableStart + 2, sub === -1 ? undefined : sub).filter((l) => l.startsWith('|'));
  const keep = rows.filter((r) => {
    const name = (/^\|\s*`([^`]+)`/.exec(r) ?? [])[1];
    return name && files.includes(name);
  });
  const out = [...lines.slice(0, tableStart + 2), ...keep, ''];
  if (sub !== -1 && files.includes('ticket-brief.md')) out.push(...lines.slice(sub));
  return out.join('\n').trimEnd();
}

export function agentBrief(pluginRoot, agent) {
  const spec = AGENT_SECTIONS[agent];
  if (!spec) throw new Error(`unknown agent "${agent}" (have: ${Object.keys(AGENT_SECTIONS).join(', ')})`);
  const parts = [`# Rules for ${agent}`, ruleSections(join(pluginRoot, 'shared', 'rules.md'), spec.rules)];
  if (spec.formats.length) {
    const formatsFile = join(pluginRoot, 'shared', 'formats.md');
    const sections = spec.formats.map((h) => {
      const text = ruleSections(formatsFile, [h]);
      return h === WORK && AGENT_FILES[agent] ? workFilesFor(text, AGENT_FILES[agent]) : text;
    });
    parts.push('# Formats', sections.join('\n\n'));
  }
  return parts.join('\n\n');
}
