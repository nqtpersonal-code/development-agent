import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmp } from '../helpers/tmp.mjs';
import { newState, writeState } from '../../plugin/scripts/lib/state.mjs';
import { buildSummary } from '../../plugin/scripts/lib/summary.mjs';

const put = (p, t) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); };

function fixture() {
  const work = tmp();
  put(join(work, 'ticket.md'), '# Export orders to CSV\n\nbody\n');
  const s = newState('shop', 7);
  s.flags.mode = 'auto'; s.flags.testMode = 'review'; s.flags.ticketSystem = 'github';
  s.current = 'review';
  writeState(work, s);
  put(join(work, 'summary/qa-log.json'), JSON.stringify([
    { id: 'q1', text: 'a?', step: 'analysis', at: 'x', answer: 'yes', by: 'owner', reason: null, redLine: false, revisions: [] },
    { id: 'q2', text: 'b?', step: 'brief', at: 'x', answer: 'no', by: 'po', reason: null, redLine: true, revisions: [] },
    { id: 'q3', text: 'c?', step: 'brief', at: 'x', answer: null, by: null, reason: null, redLine: false, revisions: [] },
  ]));
  put(join(work, 'ui/a/375.png'), 'AAA');
  put(join(work, 'qa/b/375.png'), 'BBB');
  put(join(work, 'summary/test-results.md'),
    '# Results\n![one](../ui/a/375.png)\n![two](../qa/b/375.png)\n![gone](../qa/gone.png)\n\n<!-- nqt:ui:start -->\nold\n<!-- nqt:ui:end -->\n');
  put(join(work, 'ui/report.json'), JSON.stringify({ url: 'http://localhost:3000/orders', issues: [{ viewport: 'mobile', type: 'text-clipped', selector: '.t', detail: 'cut' }], screenshots: [join(work, 'ui/a/375.png')] }));
  return work;
}

test('buildSummary copies images, rewrites links, writes the index', () => {
  const work = fixture();
  const r = buildSummary(work);
  assert.deepEqual(r.missing, ['../qa/gone.png']);
  assert.equal(r.copied.length, 2);
  const imgs = readdirSync(join(work, 'summary/img')).sort();
  assert.deepEqual(imgs, ['qa-b-375.png', 'ui-a-375.png']);
  const t = readFileSync(join(work, 'summary/test-results.md'), 'utf8');
  assert.match(t, /\(img\/ui-a-375\.png\)/);
  assert.match(t, /\(img\/qa-b-375\.png\)/);
  assert.match(t, /\(\.\.\/qa\/gone\.png\)/);
  assert.equal(readFileSync(join(work, 'summary/img/qa-b-375.png'), 'utf8'), 'BBB');
  assert.equal(t.split('nqt:ui:start').length, 2);
  assert.match(t, /text-clipped/);
  assert.doesNotMatch(t, /\nold\n/);
  assert.match(r.index, /Export orders to CSV/);
  for (const w of ['auto', 'review', 'github', 'review']) assert.ok(r.index.includes(w), w);
  assert.match(r.index, /asked: 3/);
  assert.match(r.index, /answered: 2/);
  assert.match(r.index, /red-line: 1/);
  for (const l of ['qa-log.md', 'test-results.md', '../final-report.md']) assert.ok(r.index.includes(l), l);
  assert.equal(readFileSync(join(work, 'summary/index.md'), 'utf8'), r.index);
});

test('buildSummary twice gives the same files', () => {
  const work = fixture();
  buildSummary(work);
  const snap = () => ['index.md', 'test-results.md'].map((f) => readFileSync(join(work, 'summary', f), 'utf8')).concat(readdirSync(join(work, 'summary/img')).sort());
  const a = snap();
  const r2 = buildSummary(work);
  assert.deepEqual(snap(), a);
  assert.deepEqual(r2.missing, ['../qa/gone.png']);
});

test('no ui report leaves the markers untouched', () => {
  const work = fixture();
  writeFileSync(join(work, 'ui/report.json'), '');
  mkdirSync(join(work, 'x'), { recursive: true });
  const w2 = tmp();
  put(join(w2, 'ticket.md'), '# T\n');
  put(join(w2, 'summary/test-results.md'), '<!-- nqt:ui:start -->\nkeep\n<!-- nqt:ui:end -->\n');
  buildSummary(w2);
  assert.match(readFileSync(join(w2, 'summary/test-results.md'), 'utf8'), /keep/);
});

test('CLI summary prints counts and missing paths', () => {
  const work = fixture();
  const r = spawnSync(process.execPath, [new URL('../../plugin/scripts/nqt.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), 'summary', work], { encoding: 'utf8' });
  assert.match(r.stdout, /summary: 2 image\(s\) copied, 1 missing/);
  assert.match(r.stdout, /\.\.\/qa\/gone\.png/);
});

test('same parent folder and file name in different trees get distinct names', () => {
  const w = tmp();
  put(join(w, 'ticket.md'), '# T\n');
  put(join(w, 'ui/tc2/375.png'), 'UI');
  put(join(w, 'qa/tc2/375.png'), 'QA');
  put(join(w, 'summary/test-results.md'), '![a](../ui/tc2/375.png)\n![b](../qa/tc2/375.png)\n');
  const r = buildSummary(w);
  assert.equal(r.copied.length, 2);
  const t = readFileSync(join(w, 'summary/test-results.md'), 'utf8');
  assert.match(t, /\(img\/ui-tc2-375\.png\)/);
  assert.match(t, /\(img\/qa-tc2-375\.png\)/);
  assert.equal(readFileSync(join(w, 'summary/img/ui-tc2-375.png'), 'utf8'), 'UI');
  assert.equal(readFileSync(join(w, 'summary/img/qa-tc2-375.png'), 'utf8'), 'QA');
  assert.equal(existsSync(join(w, 'summary/.img-sources.json')), false);
});
