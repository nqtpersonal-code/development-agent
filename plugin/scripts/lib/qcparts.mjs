// What a test round runs, and in which parts. Round 1 runs everything. A later round runs what
// did not pass, the regression scenarios and what rests on the code changed since the round
// before; the rest keeps its pass, written into this round's progress. Whenever the reach of a
// change cannot be told (shared code, a database file, a file no criterion names), everything runs.
// Parts keep a cut agent from losing more than one of them.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { scenarioIds } from './workcheck.mjs';
import { enclosingFunction } from './routes.mjs';
import { walkFiles, readText } from './files.mjs';

const PART = 6;
const WHOLE_UP_TO = 8;
const DB_FILE = /(^|\/)migrations?\/|\.prisma$|\.sql$|ModelSnapshot\.cs$/i;
const CODE = /\.([cm]?[jt]sx?|cs|java|kt|swift|dart|vue|svelte|html|cshtml|razor|py)$/i;
const TEST = /\.(test|spec)\.[cm]?[jt]sx?$|Tests?\.cs$/;
const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// { <scenario>: { round, result, from } } from the latest round before `round`, and the ids done in `round`.
function records(work, round) {
  const dir = join(work, 'progress');
  const last = new Map();
  const done = new Set();
  for (const name of existsSync(dir) ? readdirSync(dir).filter((f) => /qc.*\.md$/i.test(f)) : []) {
    for (const m of readFileSync(join(dir, name), 'utf8').matchAll(/^- R(\d+) (\S+) · (pass|fail|not tested)\b(.*)$/gm)) {
      const [, r, id, result, rest] = m;
      if (Number(r) === round) done.add(id);
      else if (Number(r) < round && Number(r) >= (last.get(id)?.round ?? 0)) last.set(id, { round: Number(r), result, from: Number(/kept from round (\d+)/.exec(rest)?.[1] ?? r) });
    }
  }
  return { last, done };
}

// The commit each round started on.
function heads(work, round, root) {
  const file = join(work, 'progress', 'qc-heads.json');
  let all = {};
  try { all = JSON.parse(readFileSync(file, 'utf8')); } catch { /* none yet */ }
  const head = root ? spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout?.trim() : '';
  if (head && !all[round]) {
    all[round] = head;
    mkdirSync(join(work, 'progress'), { recursive: true });
    writeFileSync(file, JSON.stringify(all));
  }
  return all;
}

const git = (root, args) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.split(/\r?\n/).filter(Boolean) : null;
};

// The names a change to `file` touches: the functions around the changed lines and what is declared on them.
function touchedNames(root, since, file) {
  const text = readText(join(root, file)) ?? '';
  const lines = text.split(/\r?\n/);
  const out = new Set();
  const changed = [];
  for (const l of git(root, ['diff', '--unified=0', since, '--', file]) ?? []) {
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (m) for (let n = Number(m[1]); n < Number(m[1]) + Number(m[2] ?? 1); n++) changed.push(n);
  }
  for (const n of changed) {
    const declared = /\b(?:function|const|let|var|class|enum|interface|type)\s+([A-Za-z_$][\w$]*)/.exec(lines[n - 1] ?? '')?.[1];
    const name = enclosingFunction(text, n) ?? declared;
    out.add(name ?? basename(file, extname(file)));
  }
  return [...out];
}

// Why everything must run again after the change since `since`, or the changed files.
function reach(root, since, rows) {
  const tracked = git(root, ['diff', '--name-only', since]);
  if (!tracked) return { why: 'the commit of the round before cannot be read' };
  const files = [...new Set([...tracked, ...(git(root, ['ls-files', '--others', '--exclude-standard']) ?? [])])].filter((f) => !TEST.test(f));
  const db = files.find((f) => DB_FILE.test(f));
  if (db) return { why: `a database file changed (${db})` };
  const code = files.filter((f) => CODE.test(f));
  const others = code.length ? [...walkFiles(root)].filter((p) => CODE.test(p)).map((p) => ({ p: p.replace(/\\/g, '/'), text: readText(p) ?? '' })) : [];
  for (const f of code) {
    for (const name of touchedNames(root, since, f)) {
      const word = new RegExp(`(?<![\\w$])${esc(name)}(?![\\w$])`);
      const users = others.filter((o) => !o.p.endsWith(`/${f}`) && !TEST.test(o.p) && word.test(o.text)).length;
      if (users >= 2) return { why: `${name} in ${f} is used in ${users} other files` };
    }
    if (!rows.some((r) => r.files.some((x) => f.endsWith(x) || x.endsWith(f)))) return { why: `${f} is named by no criterion in the Spec to code table` };
  }
  return { files: code };
}

// The rows of the report's "Spec to code" table: { text, files }.
function specRows(work) {
  const file = join(work, 'qa-report.md');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const at = /^#{1,6}[^\n]*spec[\s_-]*to[\s_-]*code[^\n]*$/im.exec(text);
  if (!at) return [];
  const rest = text.slice(at.index + at[0].length).split(/^#{1,6} /m)[0];
  return rest.split(/\r?\n/).filter((l) => l.startsWith('|'))
    .map((l) => ({ text: l, files: [...l.matchAll(/([\w.@/\\-]+\.[A-Za-z]{1,6})(?::|#L)\d+/g)].map((m) => m[1].replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')) }));
}

export function qcParts(work, { round = 1, root, all = false } = {}) {
  const file = join(work, 'test-scenarios.md');
  if (!existsSync(file)) throw new Error('no test-scenarios.md in the work folder');
  const n = Number(round) || 1;
  const ids = [...new Set(scenarioIds(readFileSync(file, 'utf8')))];
  const { last, done } = records(work, n);
  const at = heads(work, n, root);
  let left = ids.filter((id) => !done.has(id));
  const kept = [];
  let why = '';
  if (n > 1 && !all) {
    const since = at[n - 1];
    const rows = specRows(work);
    const changed = !root || !since ? { why: 'the commit of the round before is not known' } : reach(root, since, rows);
    why = changed.why ?? '';
    if (!why) {
      const rests = (id) => {
        const mine = rows.filter((r) => new RegExp(`(?<![\\w])${esc(id)}(?![\\w])`).test(r.text));
        return !mine.length || mine.some((r) => r.files.some((x) => changed.files.some((f) => f.endsWith(x) || x.endsWith(f))));
      };
      for (const id of left) if (!/^R\d/.test(id) && last.get(id)?.result === 'pass' && !rests(id)) kept.push(id);
      left = left.filter((id) => !kept.includes(id));
      if (kept.length) {
        mkdirSync(join(work, 'progress'), { recursive: true });
        appendFileSync(join(work, 'progress', 'qc.md'), `\n${kept.map((id) => `- R${n} ${id} · pass · kept from round ${last.get(id).from} (the code it rests on has not changed)`).join('\n')}\n`);
      }
    }
  }
  const parts = left.length <= WHOLE_UP_TO ? (left.length ? [left] : [])
    : Array.from({ length: Math.ceil(left.length / PART) }, (_, i) => left.slice(i * PART, (i + 1) * PART));
  return { parts, kept, why };
}
