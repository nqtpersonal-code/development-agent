// Before the feature branch is made: other branches of the same ticket (someone may have started it),
// the branch prefix for the ticket's kind, and files left changed in the working tree.
import { globMatches } from './reviewscope.mjs';

// Branch names holding the ticket number as a whole token after "/" or "-" (any prefix, local or origin/…).
export function sameTicketBranches(branchNames, ticket) {
  const n = String(ticket).replace(/^#/, '');
  // After "/", or after "-" not preceded by a digit; not followed by "-<digit>": a date (2024-12-01) is not a ticket.
  const re = new RegExp(`(?:/|(?<!\\d)-)${n}(?:$|[_/.]|-(?!\\d))`);
  return branchNames.map((b) => b.trim().replace(/^\*\s*/, '').replace(/^remotes\//, '')).filter((b) => re.test(b));
}

// The ticket title as the slug part of a branch name: ASCII, lower case, at most 40 characters.
export const slugOf = (title) => String(title ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'work';

// branchPattern with {ticket} and {slug}; the printed prefix replaces its first part.
export function branchName({ pattern = 'feature/{ticket}-{slug}', prefix, ticket, title }) {
  const name = String(pattern).replaceAll('{ticket}', String(ticket).replace(/^#/, '')).replaceAll('{slug}', slugOf(title));
  return name.includes('/') ? `${prefix}/${name.slice(name.indexOf('/') + 1)}` : name;
}

const DEFAULT_PREFIX = { bug: 'bugfix', hotfix: 'hotfix' };
export function prefixFor(cfgProject = {}, { kind, labels = [] } = {}) {
  const map = cfgProject.branchPrefixes ?? {};
  for (const l of labels) if (map[l]) return map[l];
  if (kind && map[kind]) return map[kind];
  return DEFAULT_PREFIX[kind] ?? 'feature';
}

const TIMESTAMP = /\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}(?::\d{2})?|\b\d{10,13}\b/;
// Changed tracked files: those matching ignoreDirty are restored; the others are the owner's to decide,
// with a note when the only change is one line holding a date or time (a build stamp, a generated header).
export function dirtyVerdict(statusLines, diffByFile = {}, ignoreGlobs = []) {
  const restore = [];
  const ask = [];
  for (const line of statusLines) {
    if (!line.trim() || line.startsWith('??')) continue;
    const file = line.slice(3).trim().replace(/^.* -> /, '').replace(/^"|"$/g, '');
    if (ignoreGlobs.some((g) => globMatches(g, file))) { restore.push(file); continue; }
    const changed = (diffByFile[file] ?? '').split(/\r?\n/).filter((l) => /^[-+]/.test(l) && !/^(?:---|\+\+\+) /.test(l));
    const removed = changed.filter((l) => l.startsWith('-'));
    const added = changed.filter((l) => l.startsWith('+'));
    const onlyTimestamp = removed.length === 1 && added.length === 1 && TIMESTAMP.test(removed[0]) && TIMESTAMP.test(added[0])
      && removed[0].slice(1).replace(new RegExp(TIMESTAMP, 'g'), '') === added[0].slice(1).replace(new RegExp(TIMESTAMP, 'g'), '');
    ask.push({ file, onlyTimestamp });
  }
  return { restore, ask };
}
