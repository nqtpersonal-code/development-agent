// Owner answers go straight into ticket-brief.md, so the lead records them
// without reading the brief back into its context.
const SECTIONS = ['Summary', 'Requirements', 'Acceptance criteria', 'Screens', 'Impact summary', 'Change points', 'Fix mode', 'Owner answers', 'Open questions'];

export function briefSkeleton() {
  return `# Ticket brief\n\n${SECTIONS.map((s, i) => `## ${i + 1}. ${s}\n`).join('\n')}`;
}

// "Q1: answer" or "Q1 → answer", one per line; other lines are ignored.
export function parseAnswers(text) {
  return text.split(/\r?\n/)
    // Any Q&A log id: <prefix>-Q<n> (ba-Q1), <prefix>-<n> (approval-3, smell-1), F<n>, or a bare Q<n>.
    .map((l) => /^\s*-?\s*([A-Za-z][\w-]*-Q?\d+|F\d+|Q\d+)\s*(?::|→|->)\s*(.+?)\s*$/.exec(l))
    .filter(Boolean)
    .map((m) => ({ q: m[1], a: m[2] }));
}

// Only questions from an agent's work file (ba-Q1, spec-check-Q2, or a legacy bare Q1) belong to
// the agreement in the brief; start, approval, free Q&A, feedback and other ids stay in the log only.
export const isFileQuestion = (id) => /^([A-Za-z][\w-]*-)?Q\d+$/.test(id);

// Answers given by the product-owner agent in autopilot carry this tag, so the final
// report can list them for the owner and they never count as the owner's own precedent.
export const PO_TAG = '[decided by the product-owner agent]';

export function addOwnerAnswers(text, answers, date, { byPo = false } = {}) {
  const lines = answers.map(({ q, a }) => `- ${q} → ${a} (${date})${byPo ? ` ${PO_TAG}` : ''}`).join('\n');
  const head = /^##[^\n]*Owner answers[^\n]*\n/im.exec(text);
  if (!head) return `${text.trimEnd()}\n\n## Owner answers\n\n${lines}\n`;
  const start = head.index + head[0].length;
  const next = text.slice(start).search(/^## /m);
  const end = next === -1 ? text.length : start + next;
  const body = text.slice(start, end).trimEnd();
  return `${text.slice(0, start)}${body || '\n'}${body ? '\n' : ''}${lines}\n${next === -1 ? '' : '\n'}${text.slice(end)}`;
}
