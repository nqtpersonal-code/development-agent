// Owner answers go straight into ticket-brief.md, so the lead records them
// without reading the brief back into its context.
const SECTIONS = ['Summary', 'Requirements', 'Acceptance criteria', 'Screens', 'Impact summary', 'Change points', 'Fix mode', 'Owner answers', 'Open questions'];

export function briefSkeleton() {
  return `# Ticket brief\n\n${SECTIONS.map((s, i) => `## ${i + 1}. ${s}\n`).join('\n')}`;
}

// The words of a UTF-8 text file: no BOM, LF line breaks, no blank lines around them.
export const plainText = (text) => text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();

// "ba-Q1: answer" or "ba-Q1 → answer". An answer runs over as many lines as it needs, until the
// next line that starts with another of `ids` (the ids in this ticket's log); a line that starts
// with any other id ("F1: …" quoted inside a comment) is part of the answer and goes to `onStray`.
export function parseAnswers(text, ids, { onStray = () => {} } = {}) {
  const known = new Set(ids);
  const out = [];
  for (const line of plainText(text).split('\n')) {
    const m = /^\s*(?:-\s+)?([A-Za-z][\w-]*)\s*(?::|→|->)[ \t]*(.*)$/.exec(line);
    if (m && known.has(m[1]) && !out.some((x) => x.q === m[1])) {
      out.push({ q: m[1], a: m[2] });
      continue;
    }
    const idLike = m && /^(?:[A-Za-z][\w-]*-Q?\d+|[FQ]\d+)$/.test(m[1]);
    const last = out.at(-1);
    if (!last) {
      if (!line.trim()) continue;
      throw new Error(idLike ? `no question ${m[1]} in the log: run ask first` : `the file has text before the first "<id>: " line ("${line.trim().slice(0, 60)}"): start each answer with its log id, or pass one --q <id> with --file`);
    }
    if (idLike) onStray(m[1], last.q);
    last.a += `\n${line}`;
  }
  return out.map(({ q, a }) => ({ q, a: plainText(a) }));
}

// Text under a "- " bullet: later lines are indented, so the answer stays one list item
// and none of its lines can be read as a new bullet, heading or table of the document.
export const underBullet = (text) => String(text).split(/\r?\n/).map((l, i) => (i && l.trim() ? `  ${l}` : l)).join('\n');

// Only questions from an agent's work file (ba-Q1, spec-check-Q2, or a legacy bare Q1) belong to
// the agreement in the brief; start, approval, free Q&A, feedback and other ids stay in the log only.
export const isFileQuestion = (id) => /^([A-Za-z][\w-]*-)?Q\d+$/.test(id);

// Answers given by the product-owner agent in autopilot carry this tag, so the final
// report can list them for the owner and they never count as the owner's own precedent.
export const PO_TAG = '[decided by the product-owner agent]';

// Where the body of the "Owner answers" section starts and ends; null without the section.
function answersRange(text) {
  const head = /^##[^\n]*Owner answers[^\n]*\n/im.exec(text);
  if (!head) return null;
  const start = head.index + head[0].length;
  const next = text.slice(start).search(/^## /m);
  return { start, end: next === -1 ? text.length : start + next };
}

export function ownerAnswers(text) {
  const r = answersRange(text.replace(/\r\n/g, '\n'));
  return r ? text.replace(/\r\n/g, '\n').slice(r.start, r.end).trim() : '';
}

// Replaces the whole section; everything else in the brief stays.
export function setOwnerAnswers(text, body) {
  const t = text.replace(/\r\n/g, '\n');
  const r = answersRange(t);
  if (!r) return `${t.trimEnd()}\n\n## Owner answers\n\n${body}\n`;
  return `${t.slice(0, r.start)}${body ? `\n${body}\n` : ''}\n${t.slice(r.end)}`;
}

export function addOwnerAnswers(text, answers, date, { byPo = false } = {}) {
  const lines = answers.map(({ q, a }) => `- ${q} → ${underBullet(a)} (${date})${byPo ? ` ${PO_TAG}` : ''}`).join('\n');
  const head = /^##[^\n]*Owner answers[^\n]*\n/im.exec(text);
  if (!head) return `${text.trimEnd()}\n\n## Owner answers\n\n${lines}\n`;
  const start = head.index + head[0].length;
  const next = text.slice(start).search(/^## /m);
  const end = next === -1 ? text.length : start + next;
  const body = text.slice(start, end).trimEnd();
  return `${text.slice(0, start)}${body || '\n'}${body ? '\n' : ''}${lines}\n${next === -1 ? '' : '\n'}${text.slice(end)}`;
}
