// The checks of a review without a ticket, run by script so none is left out: what switches a check
// off, where changed names are still used, files that usually change together, and the project's traps.
// Every item has an id the review must give a verdict on.
import { spawnSync } from 'node:child_process';
import { findSilenced } from './silenced.mjs';
import { diffReach } from './diffreach.mjs';
import { changeOf, pairedFiles } from './reviewscope.mjs';
import { parsePitfalls } from './pitfalls.mjs';

export function branchChecks({ root, base, head, pitfallsText = '' }) {
  const g = spawnSync('git', ['diff', '-U0', `${base}...${head}`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });
  if (g.status !== 0) throw new Error(`git diff failed: ${(g.stderr || '').trim().slice(0, 200)}`);
  const reach = diffReach({ root, base, head });
  const { changed, all } = changeOf(root, base, head);
  return {
    reach,
    silenced: findSilenced(g.stdout).map((h) => `${h.file}:${h.line} [${h.kind}] ${h.text}`),
    names: reach.map((c) => `${c.name} (${c.kind}, ${c.change}) · ${c.uses.length ? `used at ${c.uses.map((u) => `${u.file}:${u.line}`).join(', ')}` : 'no use found'}`),
    paired: pairedFiles({ changed, all }),
    pitfalls: parsePitfalls(pitfallsText).map((e) => `${e.text}${e.links.length ? ` (${e.links.map((l) => l.path).join(', ')})` : ''}`),
  };
}

const SECTIONS = [
  ['S', 'silenced', 'Checks switched off and debugging left behind'],
  ['R', 'names', 'Changed names and where they are used outside the change'],
  ['F', 'paired', 'Files that usually change together'],
  ['P', 'pitfalls', "The project's pitfalls"],
];

export function checksText(checks, { branch, base }) {
  const body = SECTIONS.map(([letter, key, title]) => `## ${title}\n\n${checks[key].length ? checks[key].map((t, i) => `- ${letter}${i + 1} · ${t}`).join('\n') : 'none'}\n`);
  return `# Checks run by script: ${branch} against ${base}\n\n${body.join('\n')}`;
}

export const checkIds = (text) => [...String(text).matchAll(/^- ([SRFP]\d+) · /gm)].map((m) => m[1]);
