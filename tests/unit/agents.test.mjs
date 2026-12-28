import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentBrief } from '../../plugin/scripts/lib/docs.mjs';
import { parseFrontmatter } from '../../plugin/scripts/lib/frontmatter.mjs';

const plugin = fileURLToPath(new URL('../../plugin/', import.meta.url));
const AGENTS = ['product-owner', 'setup', 'ba', 'code-tracer', 'screen-designer', 'system-explainer', 'architect', 'risk-analyst', 'plan-checker', 'dev', 'reviewer', 'qa', 'qc', 'spec-checker', 'ui-checker', 'proposer', 'feedback-sorter'];
const SKILLS = ['task-assistant', 'ask-system', 'retro', 'add-pattern', 'report-issue', 'review-branch', 'gather-feedback'];
const RULE_HEADINGS = [
  'Natural-language interface', 'Source labels', 'Never guess', 'Code and DB are truth', 'Surgical changes',
  'Repo hygiene', 'Local DB guard', 'Language and nicknames', 'Confidentiality', 'Pattern library priority',
  'When the owner doubts a conclusion', 'Token discipline', 'Commands',
  'One business rule, many implementations', 'Preserve the scene', 'Owner-facing words', 'When a rule is relaxed', 'Untrusted input', 'Design for extension', 'Asking the owner', 'Proposal', 'Screen names', 'Certainty of an answer',
];
const read = (p) => readFileSync(join(plugin, p), 'utf8');
const present = (dir, names, ext) => names.filter((n) => existsSync(join(plugin, dir, ext ? `${n}${ext}` : n)));

test('rules.md has every heading agents cite', () => {
  const rules = read('shared/rules.md');
  for (const h of RULE_HEADINGS) assert.ok(rules.includes(`## ${h}`), h);
});

test('agent files exist with valid frontmatter, cite shared rules and have no placeholders', () => {
  const have = present('agents', AGENTS, '.md');
  assert.ok(have.length >= 5, `expected agents, found ${have.join(', ') || 'none'}`);
  for (const a of have) {
    const text = read(`agents/${a}.md`);
    const fm = parseFrontmatter(text);
    assert.equal(fm.name, a, `${a}: name`);
    assert.ok(typeof fm.description === 'string' && fm.description.length > 40, `${a}: description`);
    assert.ok(typeof fm.tools === 'string' && fm.tools.length > 0, `${a}: tools`);
    assert.ok(text.includes(`nqt.mjs" brief-for ${a}\``), `${a}: must load its rules with brief-for`);
    assert.doesNotMatch(text, /PLUGIN\/agents\/|Read `PLUGIN\/shared\/(rules|formats)\.md`/, `${a}: must not read other prompts or whole shared docs`);
    assert.doesNotMatch(text, /\bTODO\b|\bTBD\b/, `${a}: placeholder`);
    for (const m of text.matchAll(/rules\.md → ([^"\n)]+?)(?:["\n)]|$)/g)) {
      assert.ok(RULE_HEADINGS.includes(m[1].trim()), `${a}: cites unknown rule heading "${m[1].trim()}"`);
    }
  }
});

test('every agent named in the plan exists', () => {
  assert.deepEqual(present('agents', AGENTS, '.md'), AGENTS);
});

test('skills exist with frontmatter and their referenced files exist', () => {
  for (const s of present('skills', SKILLS)) {
    const text = read(`skills/${s}/SKILL.md`);
    const fm = parseFrontmatter(text);
    assert.equal(fm.name, s);
    assert.ok(typeof fm.description === 'string' && fm.description.length > 40, `${s}: description`);
    for (const m of text.matchAll(/\]\((references\/[^)#]+)\)/g)) {
      assert.ok(existsSync(join(plugin, 'skills', s, m[1])), `${s}: missing ${m[1]}`);
    }
  }
  assert.deepEqual(present('skills', SKILLS), SKILLS);
});

test('old work-ticket and auto-ticket skills are gone and no longer named', () => {
  for (const s of ['work-ticket', 'auto-ticket']) assert.ok(!existsSync(join(plugin, 'skills', s)), `skills/${s} still exists`);
  const files = [join(plugin, '..', 'README.md')];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(md|mjs|js|json)$/.test(e.name)) files.push(p);
    }
  };
  walk(plugin);
  for (const f of files) assert.doesNotMatch(readFileSync(f, 'utf8'), /\/nqt:(work|auto)-ticket\b/, f);
});

test('starter pattern packs have index.md with required frontmatter', () => {
  for (const pack of readdirSync(join(plugin, 'starter-patterns'))) {
    const fm = parseFrontmatter(read(`starter-patterns/${pack}/index.md`));
    for (const k of ['title', 'teaches', 'languages', 'frameworks', 'layers', 'situations']) assert.ok(fm[k], `${pack}: ${k}`);
    assert.ok(readdirSync(join(plugin, 'starter-patterns', pack)).length >= 2, `${pack}: needs content beside index.md`);
  }
});

test('brief-for qc and spec-checker print their work-file rows; qa no longer runs tests', () => {
  const qc = agentBrief(plugin, 'qc');
  assert.match(qc, /`qa-report\.md`/);
  assert.match(qc, /`summary\/test-results\.md`/);
  assert.match(qc, /Spec to code/);
  const sc = agentBrief(plugin, 'spec-checker');
  assert.match(sc, /`spec-check\.md`/);
  assert.ok(existsSync(join(plugin, 'shared/checklists/spec-quality.md')));
  assert.doesNotMatch(agentBrief(plugin, 'qa'), /`qa-report\.md`/);
  assert.doesNotMatch(read('agents/qa.md'), /Run mode|MODE` \(`design` \| `run`\)/);
  const po = read('agents/product-owner.md');
  assert.match(po, /\[RED LINE\]/);
  assert.doesNotMatch(po, /owner-decides/);
  assert.doesNotMatch(agentBrief(plugin, 'product-owner'), /owner-decides/);
  assert.doesNotMatch(read('agents/ui-checker.md'), /section appended/);
});

test('owner corrections are kept durably: corrections.md row for ba, ba keeps earlier decisions, flow passes the file', () => {
  assert.match(agentBrief(plugin, 'ba'), /`corrections\.md`/);
  const ba = read('agents/ba.md');
  assert.match(ba, /CORRECTIONS_FILE/);
  assert.match(ba, /[Kk]eep every decision already in `WORK\/ticket-brief\.md`/);
  const flow = read('skills/task-assistant/references/flow.md');
  assert.match(flow, /WORK\/corrections\.md/);
  assert.doesNotMatch(flow, /CORRECTIONS=/);
  assert.match(flow, /CORRECTIONS_FILE/);
});

test('effort is never above medium: every agent says low or medium, and the runner starts its sessions at medium', async () => {
  for (const a of AGENTS) {
    const fm = parseFrontmatter(readFileSync(join(plugin, 'agents', `${a}.md`), 'utf8'));
    assert.match(String(fm.effort), /^(low|medium)$/, `${a}: effort ${fm.effort}`);
  }
  const { claudeCommand } = await import('../../plugin/scripts/lib/autopilot.mjs');
  assert.match(claudeCommand(), / --effort medium /);
});

test('analysis problems about impact.md go to the code-tracer, which writes it', () => {
  const flow = readFileSync(join(plugin, 'skills/task-assistant/references/flow.md'), 'utf8');
  const analysis = flow.slice(flow.indexOf('## analysis'), flow.indexOf('## screens'));
  assert.match(analysis, /problems that name `impact\.md` → `nqt:code-tracer`/);
});

test('the reviewer runs one command per call, so a permission rule cannot drop several checks at once', () => {
  assert.match(read('agents/reviewer.md'), /One command per call/);
});

test('an automatic lead waits for its agents, and qc records each scenario as it is known', () => {
  assert.match(read('skills/task-assistant/SKILL.md'), /run_in_background: false/);
  assert.match(read('agents/qc.md'), /- R<ROUND> <scenario id> · pass \| fail \| not tested/);
});
