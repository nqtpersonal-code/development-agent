// The proposal as a comment for the team, in plain words: the owner pastes it into the ticket themselves
// (nqt never writes to the tracker). Code links, technical direction and mockup files stay out.
import { sectionOf, itemBlocks } from './proposal.mjs';
import { isNone } from './facts.mjs';

const LABELS = {
  en: { title: 'Proposal', understanding: 'How we understand it', items: 'What will be done', example: 'Example', notDoing: 'Not doing', team: "Needs the team's opinion", none: 'none' },
  vi: { title: 'Đề xuất', understanding: 'Cách hiểu', items: 'Sẽ làm', example: 'Ví dụ', notDoing: 'Không làm', team: 'Cần ý kiến của nhóm', none: 'không có' },
};
const labelsFor = (language = 'en') => (/^(vi|viet)/i.test(String(language)) ? LABELS.vi : LABELS.en);

const CODEISH = /[\\/]|\.\w{1,5}(?::\d+)?$|\w\(\)|[a-z][A-Z]|_\w/;
// One line without links to code, code spans or file references; a link keeps its label when the label is plain words.
export function plainText(line) {
  return line
    .replace(/\[([^\]]*)\]\([^)]*\)/g, (_, label) => (CODEISH.test(label) ? '' : label))
    .replace(/`[^`]*`/g, '')
    .replace(/\b[\w./-]+\.\w{1,5}:\d+\b/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/[ \t]+([,.;:])/g, '$1')
    .replace(/(\S)[ \t]{2,}/g, '$1 ')
    .trimEnd();
}

const bodyLines = (text) => (text ?? '').split(/\r?\n/).map(plainText).filter((l) => l.trim() && !/^#{1,6}\s/.test(l));
const field = (block, name) => new RegExp(`^\\s*[-*]?\\s*[*_]*(?:[^:\\n]{0,30}\\()?${name}\\)?[*_]*\\s*:\\s*(.+)$`, 'im').exec(block)?.[1];

export function proposalComment(proposalText, { language } = {}) {
  const L = labelsFor(language);
  const out = [`## ${L.title}`, ''];
  const understanding = bodyLines(sectionOf(proposalText, 'Understanding'));
  if (understanding.length) out.push(`**${L.understanding}**`, ...understanding, '');
  out.push(`**${L.items}**`);
  for (const block of Object.values(itemBlocks(sectionOf(proposalText, 'Work items') ?? proposalText))) {
    const title = plainText(block.split('\n')[0].replace(/^\s*(?:#{1,6}\s+|[-*]\s+|\|\s*)/, '').replace(/\s*\|\s*$/, '').replace(/\s*\|\s*/g, ' · '));
    const after = field(block, 'Afterwards');
    const example = field(block, 'Example');
    out.push(`- ${title}${after ? `: ${plainText(after)}` : ''}`);
    if (example) out.push(`  ${L.example}: ${plainText(example)}`);
  }
  out.push('');
  const notDoing = sectionOf(proposalText, 'Not doing');
  out.push(`**${L.notDoing}**`, ...(isNone(notDoing ?? '') ? [L.none] : bodyLines(notDoing)), '');
  const questions = sectionOf(proposalText, 'Questions');
  out.push(`**${L.team}**`, ...(questions === null || isNone(questions) ? [L.none] : bodyLines(questions)), '');
  return out.join('\n');
}
