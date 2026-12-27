import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, cpSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseFrontmatter } from './frontmatter.mjs';

const DIRS = ['projects', 'work', 'patterns', 'review-rules', 'runtime'];

const DEFAULT_CONFIG = `---
# Language the team uses with you: vi (Vietnamese) or en (English).
language: vi
# How new code is shaped (a project can override it in project.md):
#   ask        = give new code a seam (a design pattern on its likely axis of growth) so it is easy to extend, never touching
#                existing logic to do so, and ask you to decide the structure choices that matter (pattern names are used)
#   extensible = the same, decided without asking
#   minimal    = the smallest change only
designBias: ask
# Model per agent, overriding the plugin's default: haiku for easy work (setup, ui-checker), opus for
# the technical design (architect), sonnet for all the others.
# Values: haiku | sonnet | opus | inherit (= the model of your session). A project can override it in project.md.
agentModels:
  # reviewer: opus
# Autopilot (/nqt:task-assistant, automatic mode): the product-owner agent answers every question for you; on these
# red lines it picks the narrowest option that keeps today's behaviour and tags it [RED LINE] for you to review
# first. A run stops when its cost passes maxCostUsd.
autopilot:
  maxCostUsd: 10
  # model: sonnet     # model of the lead in an automatic run (haiku | sonnet | opus | inherit)
  # redLines:
  #   - deleting or rewriting existing data in bulk
  #   - how money is calculated
# Folder of your PERSONAL review rules (every .md inside is read, unless its front matter has appliesTo: [globs] and no changed file matches). Empty = <data dir>/review-rules
reviewRules:
  personal:
# The plugin's source folder (git repo), so /nqt:retro proposes agent/workflow fixes in the right place. Empty: retro asks.
pluginSourceDir:
# Nicknames for agents and steps (used only when talking to you). Empty = default names.
nicknames:
  agents:
    # ba: Anna
    # qa: Tom
  steps:
    # analysis: Ticket deep-dive
---

# nqt configuration

Edit the values at the top of this file (between the two --- lines). Team review rules
go in projects/<project-name>/review-rules/.
`;

// The data folder lives outside ~/.claude: Claude Code protects every file under ~/.claude, so
// agents could not write their work files there without a prompt (and never in an unattended run).
// Data from the old place is moved once; if the move fails (a file in use), the old place is used.
// Where the owner chose to keep it (data-dir --set), one line in a file outside it.
export const locationFile = (home = homedir()) => join(home, '.nqt-location');

function chosenDir(home) {
  const f = locationFile(home);
  if (!existsSync(f)) return null;
  return readFileSync(f, 'utf8').replace(/^\uFEFF/, '').trim() || null;
}

// Where the data folder comes from: env, the owner's choice, or the default (unused yet → "new").
export function dataDirSource({ home = homedir(), env = process.env } = {}) {
  if (env.NQT_DATA_DIR) return 'env';
  if (chosenDir(home)) return 'chosen';
  return existsSync(join(home, '.nqt')) || existsSync(join(home, '.claude', 'nqt')) ? 'default' : 'new';
}

export function getDataDir({ home = homedir(), env = process.env } = {}) {
  if (env.NQT_DATA_DIR) return env.NQT_DATA_DIR;
  const chosen = chosenDir(home);
  if (chosen) return chosen;
  const dir = join(home, '.nqt');
  const legacy = join(home, '.claude', 'nqt');
  if (!existsSync(dir) && existsSync(legacy)) {
    try {
      renameSync(legacy, dir);
    } catch {
      return legacy;
    }
  }
  return dir;
}

export function ensureDataDir(dataDir, pluginRoot) {
  const created = [];
  if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });
  for (const d of DIRS) {
    const p = join(dataDir, d);
    if (!existsSync(p)) {
      mkdirSync(p, { recursive: true });
      created.push(d);
    }
  }
  const cfg = join(dataDir, 'config.md');
  if (!existsSync(cfg)) {
    try {
      writeFileSync(cfg, DEFAULT_CONFIG, { encoding: 'utf8', flag: 'wx' });
      created.push('config.md');
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  const starters = join(pluginRoot, 'starter-patterns');
  if (existsSync(starters)) {
    for (const pack of readdirSync(starters)) {
      const dest = join(dataDir, 'patterns', pack);
      if (!existsSync(dest)) {
        // Copied beside it, then renamed: runs that start at the same moment never see half a pack.
        const part = `${dest}.${process.pid}.tmp`;
        cpSync(join(starters, pack), part, { recursive: true });
        try {
          renameSync(part, dest);
        } catch (e) {
          rmSync(part, { recursive: true, force: true });
          if (!existsSync(dest)) throw e;
        }
        created.push(`patterns/${pack}`);
      }
    }
  }
  return { created };
}

function readFm(path) {
  return existsSync(path) ? parseFrontmatter(readFileSync(path, 'utf8')) : {};
}

const asMap = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const asLang = (v) => (v === 'en' ? 'en' : 'vi');
// ask (default): new code gets a seam for growth, and the owner decides the structure choices that matter;
// extensible: the same, decided without asking; minimal: the smallest change only.
const asBias = (v) => (v === 'minimal' || v === 'extensible' ? v : 'ask');
const MODELS = ['haiku', 'sonnet', 'opus', 'inherit'];
// agentModels: { reviewer: opus } overrides an agent's own model for this owner or project.
const asModels = (v) => Object.fromEntries(Object.entries(asMap(v)).filter(([, m]) => MODELS.includes(String(m))).map(([a, m]) => [a, String(m)]));
const DEFAULT_RED_LINES = [
  'deleting or rewriting existing data in bulk',
  'how money is calculated (fees, prices, discounts, refunds, totals)',
  "who may see or change what, when it differs from today (new permissions or roles, access to data those users are not given today)",
  'personal data leaving the system or being kept longer',
  'the ticket contradicts itself, or two readings give two different features',
];
// Autopilot: the product-owner agent answers for the owner, red lines included (tagged [RED LINE]);
// a run stops when its cost passes maxCostUsd.
const asAutopilot = (v) => {
  const a = asMap(v);
  const cost = Number(a.maxCostUsd);
  const lines = [].concat(a.redLines ?? []).map(String).filter(Boolean);
  const model = MODELS.includes(String(a.model)) ? String(a.model) : 'sonnet';
  return { model, maxCostUsd: Number.isFinite(cost) && cost > 0 ? cost : 10, redLines: lines.length ? lines : DEFAULT_RED_LINES };
};

export function loadConfig(dataDir) {
  const fm = readFm(join(dataDir, 'config.md'));
  const personal = typeof asMap(fm.reviewRules).personal === 'string' && asMap(fm.reviewRules).personal
    ? asMap(fm.reviewRules).personal
    : join(dataDir, 'review-rules');
  return {
    language: asLang(fm.language),
    designBias: asBias(fm.designBias),
    agentModels: asModels(fm.agentModels),
    autopilot: asAutopilot(fm.autopilot),
    reviewRules: { personal },
    pluginSourceDir: typeof fm.pluginSourceDir === 'string' && fm.pluginSourceDir ? fm.pluginSourceDir : '',
    nicknames: {
      agents: asMap(asMap(fm.nicknames).agents),
      steps: asMap(asMap(fm.nicknames).steps),
    },
  };
}

export function projectConfig(dataDir, project) {
  const base = loadConfig(dataDir);
  const fm = readFm(join(dataDir, 'projects', project, 'project.md'));
  return {
    ...base,
    project: fm,
    language: fm.language ? asLang(fm.language) : base.language,
    designBias: fm.designBias ? asBias(fm.designBias) : base.designBias,
    agentModels: { ...base.agentModels, ...asModels(fm.agentModels) },
    autopilot: fm.autopilot ? asAutopilot({ ...base.autopilot, ...asMap(fm.autopilot) }) : base.autopilot,
    teamReviewRules: join(dataDir, 'projects', project, 'review-rules'),
  };
}
