import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { readState } from './state.mjs';

const START = '<!-- nqt:ui:start -->';
const END = '<!-- nqt:ui:end -->';
const slash = (p) => p.replaceAll(String.fromCharCode(92), '/');
const readJson = (f, fallback) => {
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return fallback; }
};

// ui/report.json is { screens: [<ui-check result>, …] } (formats.md); one bare result or a bare
// array is read too. Anything else is null: never reported as a screen without issues.
function uiScreens(f) {
  let rep;
  try {
    rep = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  const screens = Array.isArray(rep) ? rep : Array.isArray(rep?.screens) ? rep.screens : Array.isArray(rep?.issues) ? [rep] : null;
  return screens?.length ? screens : null;
}

function uiBlock(work, sumDir) {
  const f = join(work, 'ui', 'report.json');
  if (!existsSync(f)) return null;
  const lines = [START, '## UI check', ''];
  const screens = uiScreens(f);
  if (!screens) lines.push('ui/report.json holds no screen result that could be read: treat the screens as not checked (see ui/ui-report.md).', '');
  for (const [n, s] of (screens ?? []).entries()) {
    const name = s?.url ?? `screen ${n + 1}`;
    if (s?.notChecked) {
      lines.push(`${name}: NOT CHECKED — ${s.notChecked}`, '');
      continue;
    }
    if (!Array.isArray(s?.issues)) {
      lines.push(`${name}: its result in ui/report.json could not be read: treat this screen as not checked`, '');
      continue;
    }
    lines.push(`${name}: ${s.issues.length} issue(s)`, '');
    for (const i of s.issues) lines.push(typeof i === 'string' ? `- ${i}` : `- [${i?.viewport}] ${i?.type} ${i?.selector} - ${i?.detail}`);
    if (s.issues.length) lines.push('');
    for (const shot of [].concat(s.screenshots ?? []).filter((x) => typeof x === 'string')) {
      // Written from ui/ by the checker, or from the work folder ("ui/<screen>/…") by the script.
      const abs = isAbsolute(shot) ? shot : resolve(work, /^(\.[\\/])?ui[\\/]/.test(shot) ? '.' : 'ui', shot);
      lines.push(`![${basename(abs)}](${slash(relative(sumDir, abs))})`);
    }
    if (n < screens.length - 1) lines.push('');
  }
  lines.push(END);
  return lines.join('\n');
}

export function buildSummary(work) {
  const sumDir = join(work, 'summary');
  const imgDir = join(sumDir, 'img');
  mkdirSync(sumDir, { recursive: true });
  const copied = [];
  const missing = [];

  const resultsFile = join(sumDir, 'test-results.md');
  if (existsSync(resultsFile)) {
    let text = readFileSync(resultsFile, 'utf8');
    const block = uiBlock(work, sumDir);
    if (block) {
      const a = text.indexOf(START);
      const b = text.indexOf(END);
      if (a >= 0 && b > a) text = text.slice(0, a) + block + text.slice(b + END.length);
      else text = `${text.replace(/\s*$/, '')}\n\n${block}\n`;
    }
    // ![alt](path) or ![alt](<path with spaces>)
    const re = /(!\[[^\]]*\]\()(?:<([^>\n]+)>|([^)\s]+))(\))/g;
    const decoded = (link) => { try { return decodeURI(link); } catch { return link; } };
    const targets = new Map(); // link -> abs source
    const lost = (link) => { if (!missing.includes(link)) missing.push(link); };
    for (const m of text.matchAll(re)) {
      const link = m[2] ?? m[3];
      if (/^img\//i.test(link)) { if (!existsSync(join(sumDir, decoded(link)))) lost(link); continue; }
      // A web address or an anchor is left alone; "C:/…" is a file.
      if (/^#|^[a-z][a-z0-9+.-]+:/i.test(link)) continue;
      const abs = [link, decoded(link)].map((l) => resolve(sumDir, l)).find((p) => existsSync(p));
      if (abs) targets.set(link, abs);
      else lost(link);
    }
    // The name comes from the path under WORK, so it is the same on every run. Different paths that
    // give one name (a-b/c, a/b-c; or files outside WORK) are told apart by a hash of the path.
    const pathOf = (p) => slash(relative(work, p));
    const plain = (p) => pathOf(p).split('/').filter((x) => x && x !== '.' && x !== '..').join('-').replace(/[\s:<>()%#?]+/g, '-');
    const sources = new Set(targets.values());
    const names = new Map(); // abs -> name
    for (const p of sources) {
      const name = plain(p);
      const clash = /-/.test(pathOf(p)) || pathOf(p).startsWith('..') || isAbsolute(pathOf(p));
      names.set(p, clash ? `${createHash('sha256').update(pathOf(p)).digest('hex').slice(0, 6)}-${name}` : name);
    }
    for (const [p, name] of names) {
      mkdirSync(imgDir, { recursive: true });
      copyFileSync(p, join(imgDir, name));
      copied.push(`img/${name}`);
    }
    text = text.replace(re, (all, pre, angled, bare, post) => {
      const abs = targets.get(angled ?? bare);
      return abs ? `${pre}img/${names.get(abs)}${post}` : all;
    });
    writeFileSync(resultsFile, text, 'utf8');
  }

  const state = readState(work);
  const log = [].concat(readJson(join(sumDir, 'qa-log.json'), []));
  const title = (existsSync(join(work, 'ticket.md')) ? readFileSync(join(work, 'ticket.md'), 'utf8') : '')
    .split(/\r?\n/).find((l) => /^#+\s/.test(l))?.replace(/^#+\s*/, '') ?? 'Ticket';
  const f = state?.flags ?? {};
  const index = [
    `# ${title}`,
    '',
    `- mode: ${f.mode ?? 'not chosen'}`,
    `- tests: ${f.testMode ?? 'not chosen'}`,
    `- ticket system: ${f.ticketSystem ?? 'not chosen'}`,
    `- current step: ${state?.current ?? 'unknown'}`,
    '',
    '## Questions',
    '',
    `- asked: ${log.length}`,
    `- answered: ${log.filter((e) => e.answer != null && e.answer !== '').length}`,
    `- red-line: ${log.filter((e) => e.redLine).length}`,
    `- different from the approved proposal: ${log.filter((e) => e.differs).length}`,
    '',
    '## Files',
    '',
    '- [Questions and answers](qa-log.md)',
    '- [Test results](test-results.md)',
    '- [Final report](../final-report.md)',
    ...(existsSync(join(work, 'proposal.md')) ? ['- [Proposal](../proposal.md)'] : []),
    '',
  ].join('\n');
  writeFileSync(join(sumDir, 'index.md'), index, 'utf8');
  return { index, copied, missing };
}
