import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { readState } from './state.mjs';

const START = '<!-- nqt:ui:start -->';
const END = '<!-- nqt:ui:end -->';
const slash = (p) => p.replaceAll(String.fromCharCode(92), '/');
const readJson = (f, fallback) => {
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return fallback; }
};

function uiBlock(work, sumDir) {
  const f = join(work, 'ui', 'report.json');
  if (!existsSync(f)) return null;
  const rep = readJson(f, null);
  if (!rep) return null;
  const lines = [START, '## UI check', '', `${rep.url ?? ''}: ${(rep.issues ?? []).length} issue(s)`, ''];
  for (const i of rep.issues ?? []) lines.push(`- [${i.viewport}] ${i.type} ${i.selector} - ${i.detail}`);
  if ((rep.issues ?? []).length) lines.push('');
  for (const s of rep.screenshots ?? []) {
    const abs = isAbsolute(s) ? s : resolve(work, 'ui', s);
    lines.push(`![${basename(abs)}](${slash(relative(sumDir, abs))})`);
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
    const re = /(!\[[^\]]*\]\()([^)\s]+)(\))/g;
    const targets = new Map(); // link -> abs source
    for (const m of text.matchAll(re)) {
      const link = m[2];
      if (/^([a-z][a-z0-9+.-]*:|#|img\/)/i.test(link)) continue;
      targets.set(link, resolve(sumDir, decodeURI(link)));
    }
    const sources = new Set([...targets.values()].filter((p) => existsSync(p)));
    const count = new Map();
    for (const p of sources) count.set(basename(p), (count.get(basename(p)) ?? 0) + 1);
    // Names chosen earlier are kept, so a second run never renames an image.
    const mapFile = join(sumDir, '.img-sources.json');
    const prior = readJson(mapFile, {});
    const names = new Map(); // abs -> name
    for (const p of [...sources].sort()) {
      const key = slash(relative(sumDir, p));
      if (prior[key]) { names.set(p, prior[key]); continue; }
      const own = basename(p);
      const name = count.get(own) > 1 || existsSync(join(imgDir, own)) && readFileSync(join(imgDir, own)).compare(readFileSync(p)) !== 0
        ? `${basename(dirname(p))}-${own}` : own;
      names.set(p, name);
      prior[key] = name;
    }
    if (names.size) {
      mkdirSync(imgDir, { recursive: true });
      writeFileSync(mapFile, JSON.stringify(prior, null, 2), 'utf8');
    }
    for (const [p, name] of names) {
      mkdirSync(imgDir, { recursive: true });
      copyFileSync(p, join(imgDir, name));
      copied.push(`img/${name}`);
    }
    text = text.replace(re, (all, pre, link, post) => {
      const abs = targets.get(link);
      if (!abs) return all;
      if (!names.has(abs)) {
        if (!missing.includes(link)) missing.push(link);
        return all;
      }
      return `${pre}img/${names.get(abs)}${post}`;
    });
    writeFileSync(resultsFile, text, 'utf8');
  }

  const state = readState(work);
  const log = readJson(join(sumDir, 'qa-log.json'), []);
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
    '',
    '## Files',
    '',
    '- [Questions and answers](qa-log.md)',
    '- [Test results](test-results.md)',
    '- [Final report](../final-report.md)',
    '',
  ].join('\n');
  writeFileSync(join(sumDir, 'index.md'), index, 'utf8');
  return { index, copied, missing };
}
