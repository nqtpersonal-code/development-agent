// Three cheap helpers for the reviewer, all read from git and the files, never from a model:
// which review rules apply to the files this change touches, which findings cite code the change
// does not touch, and which files that usually change together did not.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseFrontmatter } from './frontmatter.mjs';
import { baseOf } from './commits.mjs';
import { addedLines } from './lintchanged.mjs';
import { extractRefs } from './links.mjs';
import { listRepos } from './workspace.mjs';
import { CODE_EXT, MUST, changePointFiles } from './plancheck.mjs';

const git = (dir, ...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const slash = (p) => String(p).replaceAll('\\', '/');

// ---- what the change touches ------------------------------------------------------------------

// [{ repo, file, path, status }]: per repo the files `base...HEAD` changed (file relative to the repo,
// path relative to the project folder, status A / M / D / R…), and `all`: every tracked file by path.
// `head`: the branch to read (default HEAD, the checked-out one).
export function changeOf(root, base, head = 'HEAD') {
  const changed = [];
  const all = new Set();
  const repos = listRepos(root);
  for (const r of repos) {
    const dir = r.dir === '.' ? root : join(root, r.dir);
    const prefix = r.dir === '.' ? '' : `${slash(r.dir)}/`;
    const b = baseOf(dir, base);
    const files = head === 'HEAD' ? git(dir, 'ls-files') : git(dir, 'ls-tree', '-r', '--name-only', head);
    for (const f of files.stdout.split(/\r?\n/).filter(Boolean)) all.add(prefix + f);
    if (!b) continue;
    for (const l of git(dir, 'diff', '--name-status', `${b}...${head}`).stdout.split(/\r?\n/).filter(Boolean)) {
      const [status, ...names] = l.split('\t');
      const file = slash(names.at(-1));
      changed.push({ repo: r.dir, dir, file, path: prefix + file, status: status[0] });
    }
  }
  return { changed, all, repos };
}

// ---- review rules that apply -------------------------------------------------------------------

function globToRegex(g) {
  let s = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') { if (g[i + 2] === '/') { s += '(?:.*/)?'; i += 2; } else { s += '.*'; i += 1; } }
    else if (c === '*') s += '[^/]*';
    else if (c === '?') s += '[^/]';
    else if (c === '{') { const end = g.indexOf('}', i); if (end === -1) s += '\\{'; else { s += `(?:${g.slice(i + 1, end).split(',').map((x) => x.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|')})`; i = end; } }
    else s += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${s}$`, 'i');
}

// A pattern with no slash matches a file name anywhere; one with a slash matches the path from the
// project folder, or from inside any repo (so `api/**` and `src/**` both work).
export function globMatches(glob, path) {
  const g = slash(glob).trim().replace(/^\.\//, '');
  const p = slash(path);
  if (!g) return false;
  if (!g.includes('/')) return globToRegex(g).test(basename(p));
  const re = globToRegex(g);
  const parts = p.split('/');
  return parts.some((_, i) => re.test(parts.slice(i).join('/')));
}

const globsOf = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean);

function* mdFiles(dir) {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir).sort()) {
    const f = join(dir, e);
    if (statSync(f).isDirectory()) yield* mdFiles(f);
    else if (/\.md$/i.test(e)) yield f;
  }
}

// { apply: [{ file, why }], skipped: [{ file, globs }] } over the rule folders: a rule file with an
// `appliesTo` line (globs, in its front matter) is read only when a changed file matches one.
// Files a plan will touch, for the rules that apply before anything is changed: the brief's must-patch places, the plan's `Files:` lines and file table.
export function plannedFiles(work) {
  const f = (n) => { try { return readFileSync(join(work, n), 'utf8'); } catch { return ''; } };
  const brief = f('ticket-brief.md'), plan = f('plan.md');
  const out = new Set(changePointFiles(brief, MUST));
  for (const m of plan.matchAll(new RegExp('`([^`\\s]+\\.(?:' + CODE_EXT + '))`', 'gi'))) out.add(m[1].replace(/\\/g, '/').replace(/:\d.*$/, ''));
  return [...out];
}

// The folders of review rules: personal, the team's copy in the data folder, and the project's own
// folder in the checkout (project.md → reviewRulesDir), whose files win over a copy of the same name.
export function ruleDirs({ cfg, root }) {
  const own = cfg.project?.reviewRulesDir ? join(root, String(cfg.project.reviewRulesDir)) : null;
  const ownNames = new Set(own && existsSync(own) ? [...mdFiles(own)].map((f) => basename(f)) : []);
  const team = cfg.teamReviewRules;
  const shadowed = team && existsSync(team) ? [...mdFiles(team)].filter((f) => ownNames.has(basename(f))) : [];
  return { dirs: [cfg.reviewRules?.personal, team, own && existsSync(own) ? own : null].filter(Boolean), shadowed, own };
}

export const DEFAULT_SEVERITY = { blocking: 'important', security: 'critical', suggestion: 'minor', nit: 'minor' };
export const severityMap = (cfgProject) => ({ ...DEFAULT_SEVERITY, ...(cfgProject?.severityMap && typeof cfgProject.severityMap === 'object' ? cfgProject.severityMap : {}) });

// project.md → deliverables: files every ticket must carry ({ticket} replaced).
export function deliverablesFor(cfgProject, ticket) {
  const list = Array.isArray(cfgProject?.deliverables) ? cfgProject.deliverables : [];
  return list.filter((d) => d && d.path).map((d) => ({ path: String(d.path).replaceAll('{ticket}', String(ticket)), who: d.who === 'lead' ? 'lead' : 'dev', what: d.what ?? '' }));
}
export const missingDeliverables = (root, list) => list.filter((d) => !existsSync(join(root, d.path))).map((d) => d.path);

export function selectRules({ dirs, paths, skip = [] }) {
  const apply = [];
  const skipped = [];
  const drop = new Set(skip);
  for (const dir of dirs) {
    for (const file of [...mdFiles(dir)].filter((f) => !drop.has(f))) {
      const fm = parseFrontmatter(readFileSync(file, 'utf8'));
      const globs = globsOf(fm.appliesTo ?? fm['applies-to'] ?? fm.applies_to);
      if (!globs.length) { apply.push({ file, why: 'applies to everything' }); continue; }
      const hit = paths.find((p) => globs.some((g) => globMatches(g, p)));
      if (hit) apply.push({ file, why: `matches ${hit}` });
      else skipped.push({ file, globs });
    }
  }
  return { apply, skipped };
}

// ---- findings that cite code the change does not touch ---------------------------------------

const NEAR = 5; // a finding may cite the function around the changed lines

// Added lines of the change by project-relative path: Map(path → Set(line)); also the files the change deletes from or only deletes in.
export function addedByPath(root, base) {
  const added = new Map();
  for (const r of listRepos(root)) {
    const dir = r.dir === '.' ? root : join(root, r.dir);
    const prefix = r.dir === '.' ? '' : `${slash(r.dir)}/`;
    const b = baseOf(dir, base);
    if (!b) continue;
    for (const [f, lines] of addedLines(git(dir, 'diff', '-U0', `${b}...HEAD`).stdout)) added.set(prefix + slash(f), lines);
  }
  return added;
}

// The "critical" and "important" sections of a review: from their heading to the next of the same or a higher level.
function severe(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#{1,6})\s+.*\b(critical|important|nghiêm trọng|quan trọng)\b/i.exec(lines[i]);
    if (!m) continue;
    let j = i + 1;
    while (j < lines.length && !new RegExp(`^#{1,${m[1].length}}\\s`).test(lines[j])) j++;
    out.push({ from: i + 1, text: lines.slice(i, j).join('\n') });
  }
  return out;
}

// Warnings: each critical or important finding whose cited file or lines the change does not touch.
// Findings that name only a file, and files the change only deletes from, are left alone.
export function outsideTheChange({ reviewText, root, base }) {
  const added = addedByPath(root, base);
  const seen = new Set();
  const out = [];
  for (const s of severe(reviewText)) {
    for (const ref of extractRefs(s.text)) {
      const path = slash(ref.path).replace(/^\.\//, '');
      const key = `${path}:${ref.start}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const hit = [...added.keys()].filter((k) => k === path || k.endsWith(`/${path}`) || path.endsWith(`/${k}`));
      const lines = hit.flatMap((k) => [...added.get(k)]);
      if (!hit.length) out.push(`a finding cites ${path}:${ref.start}, a file this change does not touch: show how the change causes it, or move it to "Already in the system"`);
      else if (lines.length && !lines.some((l) => l >= ref.start - NEAR && l <= ref.end + NEAR)) out.push(`a finding cites ${path}:${ref.start}, away from every line this change added: show how the change causes it, or move it to "Already in the system"`);
    }
  }
  return out;
}

// ---- files that change together ---------------------------------------------------------------

const LOCALES = 'en|vi|zh|ja|ko|fr|de|es|pt|ru|it|th|id|ar|hi|nl|pl|tr|sv|da|no|fi|cs|el|he|hu|ro|uk|ms|fil|bn';
const LOCALE = new RegExp(`(^|[._-])(?:${LOCALES})(?:[-_][A-Za-z]{2})?(?=[._-]|\\.[A-Za-z0-9]+$|$)`, 'i');

// Files in the same folder that differ only by a language code form a set; the set changed in part.
function translations(changed, all) {
  const out = [];
  const sets = new Map();
  for (const p of all) {
    const name = basename(p);
    if (!LOCALE.test(name)) continue;
    const key = `${p.slice(0, p.length - name.length)}${name.replace(LOCALE, '$1*')}`;
    if (!sets.has(key)) sets.set(key, []);
    sets.get(key).push(p);
  }
  const touched = new Set(changed.filter((c) => c.status !== 'D').map((c) => c.path));
  for (const members of sets.values()) {
    if (members.length < 2) continue;
    const hit = members.filter((m) => touched.has(m));
    if (hit.length && hit.length < members.length) out.push(`${hit.join(', ')} changed, but ${members.filter((m) => !touched.has(m)).join(', ')} did not: a text added in one language may be missing in the others`);
  }
  return out;
}

// Pairs of files that are meant to change together; each says what is missing.
export function pairedFiles({ changed, all }) {
  const out = translations(changed, all);
  const added = changed.filter((c) => c.status === 'A').map((c) => c.path);
  const touched = new Set(changed.map((c) => c.path));
  // EF Core: a new migration moves the model snapshot.
  const efMigration = added.find((p) => /\/Migrations\/\d{8,}_[^/]+\.cs$/i.test(`/${p}`) && !/\.Designer\.cs$/i.test(p));
  if (efMigration) {
    const dir = efMigration.slice(0, efMigration.lastIndexOf('/') + 1);
    const snap = [...all].find((p) => p.startsWith(dir) && /ModelSnapshot\.cs$/i.test(p));
    if (snap && !touched.has(snap)) out.push(`${efMigration} is a new migration, but ${snap} did not change: the model snapshot is out of step`);
  }
  // Prisma: a changed schema needs a new migration.
  for (const p of changed.filter((c) => /(^|\/)schema\.prisma$/.test(c.path)).map((c) => c.path)) {
    const dir = p.slice(0, p.lastIndexOf('/') + 1);
    const hasMigrations = [...all].some((a) => a.startsWith(`${dir}migrations/`));
    if (hasMigrations && !added.some((a) => a.startsWith(`${dir}migrations/`) && /migration\.sql$/.test(a))) out.push(`${p} changed, but there is no new migration under ${dir}migrations/: the database will not follow`);
  }
  return out;
}
