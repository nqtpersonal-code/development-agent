// What the final report owes the reviewer: every question with its options, answer, who answered and why,
// ordered by how much a person should look at it again; and the technical facts of the change, read from git.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { readLog } from './qalog.mjs';
import { assumptions } from './proposal.mjs';
import { changeOf } from './reviewscope.mjs';
import { baseOf } from './commits.mjs';

const read = (f) => (existsSync(f) ? readFileSync(f, 'utf8').replace(/^\uFEFF/, '') : '');

// The field names are asked for in English; a run has written them in the owner's language all the same.
const FIELDS = { decision: 'Decision|Quyết định', source: 'Source|Nguồn', confidence: 'Confidence|Độ tin cậy', holds: 'Must hold|Phải luôn đúng', ifDifferent: 'If you choose differently|Nếu chọn khác' };

// WORK/po-decisions.md: `### <id> · title · [TAG]` then **Decision** / **Source** / **Confidence** / **If you choose differently**.
export function parsePoDecisions(text) {
  const out = {};
  for (const block of String(text).split(/^### /m).slice(1)) {
    const head = block.split(/\r?\n/)[0];
    const id = head.trim().split(/\s/)[0];
    const field = (name) => (block.match(new RegExp(`\\*\\*(?:${name})\\*\\*:\\s*([\\s\\S]*?)(?=\\n\\*\\*|\\n###|$)`, 'i')) || [, ''])[1].trim();
    out[id] = {
      tags: [...head.matchAll(/\[([A-Z ]+)\]/g)].map((m) => m[1]),
      decision: field(FIELDS.decision), source: field(FIELDS.source), holds: field(FIELDS.holds),
      confidence: field(FIELDS.confidence).toLowerCase().split(/\s/)[0], ifDifferent: field(FIELDS.ifDifferent),
    };
  }
  return out;
}

// Hard rules, never the model's judgement:
//   must   — a red line, something that must always hold left broken, a departure from the approved proposal, or an answer that was changed after it was given;
//   should — decided by a machine (product-owner) with low or medium or unknown confidence;
//   ref    — everything else (the owner's own answers, machine answers of high confidence, decisions the lead recorded by rule).
export function reviewLevel(entry, po) {
  if (entry.redLine || entry.differs || po?.tags?.some((t) => /RED LINE|DIFFERS/.test(t))) return 'must';
  if (/\bbroken\b/i.test(po?.holds ?? '')) return 'must';
  // the owner correcting their own answer needs no review; a machine answer that was changed does
  if ((entry.revisions ?? []).length && entry.by !== 'owner') return 'must';
  if (entry.by === 'product-owner' && (!po || !['high'].includes(po.confidence))) return 'should';
  return 'ref';
}

const optionsOf = (text) => String(text).split(/\r?\n/).filter((l) => /^\s+[-*]\s+\S/.test(l) && !/^\s+[-*]\s+\**(options|evidence|depends on)\**:?\s*$/i.test(l) && !/\*\*(evidence|depends on)\*\*/i.test(l)).map((l) => l.replace(/^\s+[-*]\s+/, '').trim());
// A question's title: its first line, cut at the first sentence when it runs on (the options carry the rest).
const firstLine = (t) => { const l = String(t).split(/\r?\n/)[0].replace(/\*\*/g, '').trim(); const cut = l.search(/[.?!](\s|$)/); return cut > 20 && cut < l.length - 1 ? l.slice(0, cut + 1) : l; };
const clip = (t, n = 400) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));

export function reviewEntries(work) {
  const po = parsePoDecisions(read(join(work, 'po-decisions.md')));
  return readLog(work).filter((e) => e.answer !== null).map((e) => ({ ...e, po: po[e.id] ?? null, level: reviewLevel(e, po[e.id]) }));
}

const T = {
  en: {
    lang: 'en', title: 'Review guide — every question, its options, who answered and why', counts: (n, a, b, c) => `${n} answered: ${a} must review, ${b} should review, ${c} for reference.`,
    holds: 'Must always hold', must: 'Must review', mustNote: 'Red lines, something that must always hold left broken, departures from the approved proposal, answers that were changed.',
    should: 'Should review', shouldNote: 'Decided automatically with low or medium confidence.', ref: 'For reference', none: 'none',
    options: 'Options', chosen: 'Chosen', by: 'Answered by', why: 'Why', other: 'If chosen differently', changed: 'Changed after the first answer', confidence: 'confidence',
    differs: 'DIFFERS FROM THE PROPOSAL', redLine: 'RED LINE', who: { owner: 'the owner', 'product-owner': 'product-owner (automatic)', lead: 'lead (by rule)' },
  },
  vi: {
    lang: 'vi', title: 'Hướng dẫn review — mọi câu hỏi, các phương án, ai trả lời và vì sao', counts: (n, a, b, c) => `${n} câu đã trả lời: ${a} phải xem, ${b} nên xem, ${c} để tham khảo.`,
    holds: 'Điều phải luôn đúng', must: 'Phải xem', mustNote: 'Red line, để một điều phải luôn đúng bị phá, khác với đề xuất đã duyệt, hoặc câu trả lời đã bị đổi.',
    should: 'Nên xem', shouldNote: 'Máy tự quyết với độ tin cậy thấp hoặc trung bình.', ref: 'Để tham khảo', none: 'không có',
    options: 'Các phương án', chosen: 'Đã chọn', by: 'Người trả lời', why: 'Vì sao', other: 'Nếu chọn khác', changed: 'Đã đổi sau câu trả lời đầu', confidence: 'độ tin cậy',
    differs: 'KHÁC VỚI ĐỀ XUẤT', redLine: 'RED LINE', who: { owner: 'chủ ticket', 'product-owner': 'product-owner (tự động)', lead: 'lead (theo luật)' },
  },
};
const tr = (lang) => T[lang] ?? T.en;
// The tags the product-owner writes in its sources, said in the owner's language (the technical ones stay as they are).
const TAGS_VI = { 'COMMON PRACTICE': 'THÔNG LỆ', SAFEST: 'AN TOÀN NHẤT', OWNER: 'CHỦ TICKET', GUESS: 'ĐOÁN', 'RED LINE': 'RED LINE', DIFFERS: 'KHÁC ĐỀ XUẤT', AUTO: 'MÁY QUYẾT' };
const tagged = (text, lang) => (lang === 'vi' ? String(text).replace(/\[([A-Z][A-Z /]*)\]/g, (m, t) => (TAGS_VI[t] ? `[${TAGS_VI[t]}]` : m)) : String(text));
const A = {
  en: { head: 'Appendix: everything in one file', qa: 'A. Questions and answers', tests: 'B. Result of every test case', tech: 'C. Technical facts (read from git)', files: 'Files and what changed in them', db: 'Database', dbNone: 'none (no migration, schema or SQL file changed)', routes: 'Routes added', cfg: 'Configuration and dependency files', none: 'none', notRun: 'No test results yet (summary/test-results.md is missing).', unsureHead: 'What must always hold: not confirmed by the review, or seen broken', unsure: 'not sure', broken: 'broken', assumedHead: 'Assumed in the proposal: approved with it as a whole, check each one' },
  vi: { head: 'Phụ lục: toàn bộ trong một file', qa: 'A. Câu hỏi và câu trả lời', tests: 'B. Kết quả từng test case', tech: 'C. Số liệu kỹ thuật (đọc từ git)', files: 'File đã đổi và đổi gì', db: 'Cơ sở dữ liệu', dbNone: 'không có (không đổi migration, schema hay file SQL)', routes: 'Route mới', cfg: 'File cấu hình và thư viện', none: 'không có', notRun: 'Chưa có kết quả test (thiếu summary/test-results.md).', unsureHead: 'Điều phải luôn đúng: review chưa chắc, hoặc thấy bị phá', unsure: 'không chắc', broken: 'bị phá', assumedHead: 'Giả định trong đề xuất: được duyệt cùng cả đề xuất, hãy xem lại từng điểm' },
};

// The question was written with English field names; say them in the owner's language.
const LABELS_VI = [[/\bbroken\b/g, 'bị phá'], [/\bkept\b/g, 'giữ được'], [/^none\b/i, 'không có'], [/^options:/i, 'Phương án:'], [/^evidence:/i, 'Căn cứ:'], [/^depends on:\s*none\b/i, 'Phụ thuộc: không'], [/^depends on:/i, 'Phụ thuộc:'], [/^example:/i, 'Ví dụ:']];
const worded = (text, lang) => (lang === 'vi' ? LABELS_VI.reduce((t, [re, to]) => t.replace(re, to), String(text)).replace(/\(recommended\)/gi, '(đề xuất)') : String(text));

function block(e, L) {
  const why = tagged(e.reason || e.po?.source || '', L.lang);
  const opts = optionsOf(e.text);
  const lines = [`### ${e.id} — ${clip(firstLine(e.text), 200)}`];
  if (opts.length) lines.push(`- ${L.options}:`, ...opts.map((o) => `  - ${clip(worded(o, L.lang), 240)}`));
  lines.push(`- ${L.chosen}: ${clip(String(e.answer).replace(/\s+/g, ' '), 400)}`);
  lines.push(`- ${L.by}: ${L.who[e.by] ?? e.by}${e.redLine ? ` [${L.redLine}]` : ''}${e.differs ? ` [${L.differs}]` : ''}${e.po?.confidence ? ` · ${L.confidence} ${e.po.confidence}` : ''}`);
  if (why) lines.push(`- ${L.why}: ${clip(why.replace(/\s+/g, ' '), 500)}`);
  if (e.po?.holds) lines.push(`- ${L.holds}: ${clip(worded(e.po.holds.replace(/\s+/g, ' '), L.lang), 500)}`);
  if (e.po?.ifDifferent) lines.push(`- ${L.other}: ${clip(e.po.ifDifferent.replace(/\s+/g, ' '), 400)}`);
  if ((e.revisions ?? []).length) lines.push(`- ${L.changed}: ${e.revisions.map((r) => `"${clip(String(r.answer).replace(/\s+/g, ' '), 80)}" (${r.by})`).join(', ')}`);
  return lines.join('\n');
}

export function reviewGuide(work, lang = 'en') {
  const L = tr(lang);
  const entries = reviewEntries(work);
  const by = (l) => entries.filter((e) => e.level === l);
  const must = by('must'), should = by('should'), ref = by('ref');
  const part = (title, note, list) => (list.length ? [`## ${title}`, note, '', ...list.map((e) => block(e, L)), ''] : [`## ${title}`, L.none, '']);
  const short = [
    ...part(L.must, L.mustNote, must),
    ...part(L.should, L.shouldNote, should),
  ];
  const full = [`# ${L.title}`, '', L.counts(entries.length, must.length, should.length, ref.length), '', ...short,
    `## ${L.ref}`, ref.length ? '' : L.none, ...ref.map((e) => `- ${e.id} · ${clip(firstLine(e.text), 120)} → ${clip(String(e.answer).replace(/\s+/g, ' '), 160)} (${L.who[e.by] ?? e.by})`), ''];
  return { entries, must, should, ref, short: short.join('\n'), md: full.join('\n') };
}

export function writeReviewGuide(work, lang = 'en') {
  const g = reviewGuide(work, lang);
  mkdirSync(join(work, 'summary'), { recursive: true });
  writeFileSync(join(work, 'summary', 'review-guide.md'), g.md, 'utf8');
  return g;
}

// ids the final report must name: every must, and every should (as a warning only)
export function unnamedInReport(work, reportText) {
  const g = reviewGuide(work);
  const named = (id) => new RegExp(`(^|[^\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(reportText);
  return { must: g.must.filter((e) => !named(e.id)).map((e) => e.id), should: g.should.filter((e) => !named(e.id)).map((e) => e.id) };
}

// ---- technical facts from git ----
const DB_FILE = /(^|\/)(migrations?|prisma\/migrations)\/|schema\.prisma$|\.sql$|snapshot\.cs$|\.dbml$/i;
const CONFIG_FILE = /(^|\/)(\.env[^/]*|appsettings[^/]*\.json|package\.json|docker-compose[^/]*|Dockerfile|[^/]*\.config\.[a-z]+|[^/]*\.ya?ml)$/i;
const git = (dir, ...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

export function dbFacts(added) {
  const out = [];
  for (const l of added) {
    let m;
    if ((m = l.match(/CREATE\s+TABLE\s+(?:IF NOT EXISTS\s+)?["`\[]?([\w.]+)/i))) out.push(`new table ${m[1]}`);
    else if ((m = l.match(/ALTER\s+TABLE\s+(?:ONLY\s+)?["`\[]?([\w.]+)["`\]]?\s+(ADD|DROP|ALTER|RENAME)\s+(?:COLUMN\s+)?["`]?([\w]+)?/i))) out.push(`table ${m[1]}: ${m[2].toLowerCase()} ${m[3] ?? ''}`.trim());
    else if ((m = l.match(/DROP\s+TABLE\s+(?:IF EXISTS\s+)?["`\[]?([\w.]+)/i))) out.push(`dropped table ${m[1]}`);
    else if ((m = l.match(/^model\s+(\w+)\s*\{/))) out.push(`new model ${m[1]}`);
    else if ((m = l.match(/CreateTable\(\s*name:\s*"(\w+)"/))) out.push(`new table ${m[1]}`);
    else if ((m = l.match(/(AddColumn|DropColumn|AlterColumn)<[^>]*>\(\s*name:\s*"(\w+)"[^)]*table:\s*"(\w+)"/))) out.push(`table ${m[3]}: ${m[1].replace(/Column/, ' column').toLowerCase()} ${m[2]}`);
  }
  return [...new Set(out)];
}

// { files: [{path,status,functions[]}], db: [{file, facts[]}], routes: [..], config: [..], text }
export function technicalFacts(root, base, lang = 'en') {
  const X = A[lang] ?? A.en;
  const { changed, repos } = changeOf(root, base);
  const files = [], db = [], routes = [], config = [];
  for (const r of repos) {
    const dir = r.dir === '.' ? root : join(root, r.dir);
    const prefix = r.dir === '.' ? '' : `${r.dir.replaceAll('\\', '/')}/`;
    const b = baseOf(dir, base);
    if (!b) continue;
    const diff = git(dir, 'diff', '-U0', '--no-color', `${b}...HEAD`).stdout.split(/\r?\n/);
    let cur = null;
    const per = new Map();
    for (const l of diff) {
      let m;
      if ((m = l.match(/^\+\+\+ b\/(.+)$/))) { cur = { path: prefix + m[1], functions: [], added: [] }; per.set(cur.path, cur); }
      else if (cur && (m = l.match(/^@@ .*? @@\s*(.*)$/)) && m[1]) { const f = m[1].trim().slice(0, 90); if (!cur.functions.includes(f)) cur.functions.push(f); }
      else if (cur && l.startsWith('+') && !l.startsWith('+++')) cur.added.push(l.slice(1).trim());
    }
    for (const c of changed.filter((x) => x.repo === r.dir)) {
      const p = per.get(c.path) ?? { functions: [], added: [] };
      files.push({ path: c.path, status: c.status, functions: p.functions });
      if (DB_FILE.test(c.path)) db.push({ file: c.path, facts: dbFacts(p.added) });
      if (CONFIG_FILE.test(c.path)) config.push(c.path);
      let prefix2 = null;
      for (const a of p.added) {
        const m = a.match(/@(Get|Post|Put|Patch|Delete)\(\s*(?:['"`]([^'"`]*)['"`])?/);
        if (!m) continue;
        prefix2 ??= (git(dir, 'show', `HEAD:${c.file}`).stdout.match(/@Controller\(\s*['"`]([^'"`]*)['"`]/) || [, ''])[1];
        routes.push(`${m[1].toUpperCase()} /${[prefix2, m[2]].filter(Boolean).join('/').replace(/^\/+/, '')} — ${c.path}`);
      }
    }
  }
  const L = [`# ${X.tech}`, ''];
  L.push(`## ${X.files}`);
  for (const f of files) L.push(`- ${f.status} ${f.path}${f.functions.length ? ` — ${f.functions.slice(0, 6).join('; ')}` : ''}`);
  if (!files.length) L.push(X.none);
  L.push('', `## ${X.db}`, ...(db.length ? db.map((d) => `- ${d.file}${d.facts.length ? `: ${d.facts.join('; ')}` : ''}`) : [X.dbNone]));
  L.push('', `## ${X.routes}`, ...(routes.length ? routes.map((x) => `- ${x}`) : [X.none]));
  L.push('', `## ${X.cfg}`, ...(config.length ? config.map((x) => `- ${x}`) : [X.none]), '');
  return { files, db, routes, config, text: L.join('\n') };
}

export function writeTechnicalFacts(work, root, base, lang = 'en') {
  const t = technicalFacts(root, base, lang);
  mkdirSync(join(work, 'summary'), { recursive: true });
  writeFileSync(join(work, 'summary', 'technical-facts.md'), t.text, 'utf8');
  return t;
}

// One file for the reader: the narrative the lead wrote, then an appendix made by script — every question and answer,
// the result of every test case, the technical facts — in the owner's language. Run again: the appendix is replaced.
const START = '<!-- nqt:appendix:start -->';
const END = '<!-- nqt:appendix:end -->';
const demote = (md, by) => md.replace(/^(#{1,5}) /gm, (m, h) => `${h}${'#'.repeat(by)} `);

// What the review could not confirm, or saw broken, is the owner's to know: written by script among
// what needs their review, so it never depends on the lead remembering it.
const UNSURE = ['<!-- nqt:invariants:start -->', '<!-- nqt:invariants:end -->'];
const sectionLines = (text, name) => (new RegExp(`^## ${name}[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'im').exec(text)?.[1] ?? '').split(/\r?\n/);
function unsureBlock(work, L) {
  const conditions = new Map(sectionLines(read(join(work, 'trace', 'impact.md')), 'Invariants').flatMap((l) => {
    const m = /^\s*[-*]\s*(I\d+)\s*·\s*(.*)$/.exec(l);
    return m ? [[m[1], m[2].split(' — ')[0]]] : [];
  }));
  return sectionLines(read(join(work, 'review.md')), 'Invariants').flatMap((l) => {
    const m = /^\s*[-*]\s*(I\d+)\s*·\s*(not sure|broken)\b\s*(\([^)]*\))?/i.exec(l);
    if (!m) return [];
    const word = m[2].toLowerCase() === 'broken' ? L.broken : L.unsure;
    return [`- ${m[1]} · ${word}${m[3] ? ` ${m[3]}` : ''} — ${conditions.get(m[1]) ?? ''}`];
  });
}
// Assumptions of the proposal that the work was built on: nobody was asked about one of them.
function assumedLines(work) {
  const criteria = read(join(work, 'ticket-brief.md')).split(/\r?\n/).filter((l) => /\[ASSUMED\b/.test(l));
  return assumptions(work).flatMap((a) => [`- ${a.id} · ${a.text}`,
    ...criteria.filter((l) => new RegExp(`\\[ASSUMED[^\\]]*\\b${a.id}\\b`).test(l)).map((l) => `  - ${l.replace(/^\s*(?:[-*]|\d+\.)\s+/, '').replace(/\s*`?\[ASSUMED[^\]]*\]`?/g, '').trim()}`)]);
}
function placeUnsure(text, groups, L) {
  const clean = text.replace(new RegExp(`${UNSURE[0]}[\\s\\S]*?${UNSURE[1]}\\r?\\n*`, 'g'), '');
  const full = groups.filter((g) => g.lines.length);
  if (!full.length) return clean;
  const heads = [...clean.matchAll(/^## [^\n]*$/gm)];
  const own = heads.findIndex((h) => /needs? your review|cần bạn xem/i.test(h[0]));
  const at = (own === -1 ? heads[0] : heads[own + 1])?.index ?? clean.length;
  const block = [UNSURE[0], full.map((g) => [`${own === -1 ? '##' : '###'} ${g.head}`, ...g.lines].join('\n')).join('\n\n'), UNSURE[1]].join('\n');
  return `${clean.slice(0, at).trimEnd()}\n\n${block}\n\n${clean.slice(at)}`;
}

export function embedInReport(work, root, base, lang = 'en') {
  const X = A[lang] ?? A.en;
  const file = join(work, 'final-report.md');
  if (!existsSync(file)) throw new Error('write WORK/final-report.md first (the narrative), then embed the appendix');
  const g = reviewGuide(work, lang);
  const qa = g.md.split(/\r?\n/).slice(1).join('\n').trim();
  const tf = join(work, 'summary', 'test-results.md');
  const tests = existsSync(tf) ? read(tf).replace(/^# [^\n]*\n/, '').replace(/\]\((?!https?:|\/|summary\/)(img\/[^)]*)\)/g, '](summary/$1)').trim() : X.notRun;
  const tech = root ? technicalFacts(root, base, lang).text.split(/\r?\n/).slice(1).join('\n').trim() : X.none;
  const body = [START, `# ${X.head}`, '', `## ${X.qa}`, '', demote(qa, 1), '', `## ${X.tests}`, '', demote(tests, 1), '', `## ${X.tech}`, '', demote(tech, 1), END].join('\n');
  let text = placeUnsure(read(file), [{ head: X.assumedHead, lines: assumedLines(work) }, { head: X.unsureHead, lines: unsureBlock(work, X) }], X);
  const a = text.indexOf(START), b = text.indexOf(END);
  text = a !== -1 && b > a ? text.slice(0, a) + body + text.slice(b + END.length) : `${text.trimEnd()}\n\n${body}\n`;
  writeFileSync(file, text, 'utf8');
  return { questions: g.entries.length, hasTests: existsSync(tf), hasTech: Boolean(root), must: g.must.length, should: g.should.length };
}

export const APPENDIX = { START, END };
