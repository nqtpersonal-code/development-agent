// A problem report about the plugin, made on the owner's computer and sent by them to its maintainer.
// The facts that place the problem are collected here; nothing of the project itself goes in
// (code, ticket text, answers, names, data), and what could still slip through is masked.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir, platform, release } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseFrontmatter } from './frontmatter.mjs';
import { readState, progress, STEPS } from './state.mjs';
import { readLog } from './qalog.mjs';
import { scanLeaks } from './leaks.mjs';

export const FORMAT = 1;
export const AREAS = ['script', 'flow', 'agent', 'rules', 'project setup', 'environment', 'unclear'];

const read = (f) => (existsSync(f) ? readFileSync(f, 'utf8').replace(/^\uFEFF/, '') : '');
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// What a session said, or asked before it stopped, is free text about the project and no pattern masks
// all of it: only a plain API error is kept.
const quiet = (line) => line.replace(/(\bsaid: |\bstop: (?:needs-owner|needs-environment|error) — )(?!API Error)\S.*$/, '$1<left out>');

// Masks what would tell who the project is: its paths, names, people's contacts, outside addresses.
export function redact(text, { paths = [], names = [], ticket = null } = {}) {
  let t = String(text);
  for (const [p, tag] of paths) {
    if (!p) continue;
    for (const v of new Set([p, p.replace(/\\/g, '/'), p.replace(/\//g, '\\')])) t = t.replace(new RegExp(escape(v), 'gi'), tag);
  }
  t = t.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>');
  t = t.replace(/https?:\/\/(?!localhost\b|127\.0\.0\.1\b)[^\s)"'`<>\]]+/gi, '<url>');
  t = t.replace(/\b[A-Z]{2,10}-\d+\b/g, '<ticket>').replace(/\b[A-Z]{2,10}-[A-Z]{1,6}\d+\b/g, '<code>').replace(/(?<![\w#])#\d{2,}\b/g, '<ticket>');
  t = t.replace(/(?<![\w.:/-])\+?\d[\d -]{7,}\d(?![\w.])/g, '<number>');
  for (const n of names.filter((x) => x && x.length >= 3).sort((a, b) => b.length - a.length)) t = t.replace(new RegExp(escape(n), 'gi'), '<project>');
  if (ticket && String(ticket).length) t = t.replace(new RegExp(`(ticket\\s+)${escape(String(ticket))}\\b`, 'gi'), '$1<ticket>');
  return t;
}

function claudeVersion() {
  const r = spawnSync('claude --version', { encoding: 'utf8', shell: true, timeout: 15000 });
  return (r.stdout || '').trim().split(/\r?\n/)[0] || 'unknown';
}

const yes = (v) => (typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== 'none' ? 'set' : 'none');

export function issueReport({ pluginRoot, dataDir, dataSource, project, ticket, root, now = new Date(), claude = claudeVersion }) {
  const plugin = JSON.parse(read(join(pluginRoot, '.claude-plugin', 'plugin.json')) || '{}');
  const cfg = parseFrontmatter(read(join(dataDir, 'config.md')));
  const fm = project ? parseFrontmatter(read(join(dataDir, 'projects', project, 'project.md'))) : {};
  const work = project && ticket ? join(dataDir, 'work', project, String(ticket)) : null;
  const names = [project, fm.name, ...[].concat(fm.aliases ?? [])].filter(Boolean).map(String);
  const mask = (s) => redact(s, { paths: [[root, '<PROJECT_ROOT>'], [work, '<WORK>'], [dataDir, '<DATA>'], [homedir(), '<HOME>']], names, ticket });

  const facts = [
    `- plugin: nqt ${plugin.version ?? '?'}`,
    `- Claude Code: ${claude()}`,
    `- node ${process.version} · ${platform()} ${release()}`,
    `- data folder: ${dataSource}`,
    `- language: ${cfg.language ?? 'default'} · designBias: ${cfg.designBias ?? 'default'}`,
    `- agentModels overrides: ${Object.entries(cfg.agentModels ?? {}).map(([a, m]) => `${a}=${m}`).join(', ') || 'none'}`,
    `- autopilot: ${JSON.stringify(cfg.autopilot ?? {})}`,
  ];
  if (project) {
    facts.push(`- project facts: dbEngine ${fm.dbEngine ?? '?'} · runApp ${yes(fm.runApp)} · runTests ${yes(fm.runTests)} · runChecks ${yes(fm.runChecks)} · appUrl ${yes(fm.appUrl)} · writeTests ${fm.writeTests ?? '?'}`);
    const pdir = join(dataDir, 'projects', project);
    facts.push(`- project files: ${['tracer/adapter.json', 'ui.md', 'pitfalls.md'].map((f) => `${f} ${existsSync(join(pdir, f)) ? 'yes' : 'no'}`).join(' · ')}`);
  } else facts.push('- project: not given');

  const run = [];
  const state = work ? readState(work) : null;
  if (!work) run.push('No ticket given.');
  else if (!state) run.push('No state for this ticket.');
  else {
    const { done, of } = progress(state);
    run.push(`- step: ${state.current} (${done}/${of} done) · waiting: ${state.waitingFor ? `${state.waitingFor.kind}` : 'nothing'}`);
    run.push(`- flags: ${Object.entries(state.flags).map(([k, v]) => `${k}=${v}`).join(' · ')}`);
    run.push(`- steps: ${STEPS.filter((s) => s !== 'done').map((s) => `${s} ${state.steps[s]}`).join(' · ')}`);
    run.push(`- rounds: ${JSON.stringify(state.rounds ?? {})} · proposal approved: ${state.proposal ? 'yes' : 'no'} · tests locked: ${state.testsLock ? 'yes' : 'no'}`);
    const log = readLog(work);
    const by = log.reduce((m, e) => ({ ...m, [e.by ?? 'open']: (m[e.by ?? 'open'] ?? 0) + 1 }), {});
    run.push(`- questions: ${log.length} (${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}) · open: ${log.filter((e) => e.answer === null).map((e) => e.id).join(', ') || 'none'} · red lines ${log.filter((e) => e.redLine).length} · differs ${log.filter((e) => e.differs).length}`);
    run.push(`- work files: ${readdirSync(work).sort().join(', ')}`);
    const al = read(join(work, 'autopilot.log')).trimEnd().split(/\r?\n/).filter(Boolean);
    if (al.length) run.push('', 'Automatic run log (last 40 lines, masked; read before sending: what the sessions said is left out):', '```', ...al.slice(-40).map((l) => mask(quiet(l)).slice(0, 400)), '```');
  }

  const stamp = now.toISOString().replace(/:\d\d\.\d+Z$/, 'Z');
  return mask(`# nqt problem report
Report format: ${FORMAT} · made ${stamp}

<!-- Read all of it before you send it. Replace anything that names your project, your client, a person or real data. -->

## What happened (your words)

### What I was doing
<fill in>

### What I expected
<fill in>

### What happened instead
<fill in: exact messages when there were any>

### How bad
<one of: blocks my work · wrong result · too slow or too costly · annoying>

### Does it happen again
<one of: every time · sometimes · once>

## Where it likely is

Area: <one of: ${AREAS.join(' · ')}>
Name: <the command, step or agent, e.g. "agent ba" or "step converge">
Why: <the facts below that point there>

## Facts (collected by the plugin)

${facts.join('\n')}

## The ticket run

${run.join('\n')}

## Left out on purpose

The project's code, the ticket text, the answers given, the work files' content, people's names and data.
`);
}

// What would still tell who the project is, before the owner sends the report.
export function issueProblems(text, { names = [] } = {}) {
  const out = [];
  if (/<fill in/.test(text)) out.push('a "<fill in>" part is still empty');
  if (/^Area: </m.test(text)) out.push('"Where it likely is" → Area is not chosen');
  const findings = scanLeaks({ files: [{ path: 'report.md', content: text }], projectNames: names });
  for (const f of findings) out.push(`line ${f.line}: ${f.kind} ${f.match}`);
  text.split(/\r?\n/).forEach((l, i) => {
    if (/[A-Za-z]:[\\/](?!.*<(PROJECT_ROOT|WORK|DATA|HOME)>)/.test(l) || /\/(home|Users)\/[^<\s]/.test(l)) out.push(`line ${i + 1}: a path on this computer`);
    if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(l)) out.push(`line ${i + 1}: an email address`);
  });
  return [...new Set(out)];
}
