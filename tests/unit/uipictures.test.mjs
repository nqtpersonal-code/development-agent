import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from '../helpers/tmp.mjs';
import { buildSummary } from '../../plugin/scripts/lib/summary.mjs';

const put = (w, f, t) => { mkdirSync(join(w, f, '..'), { recursive: true }); writeFileSync(join(w, f), t); };

test('a UI picture written from the work folder is not looked for under ui/ui', () => {
  const w = tmp();
  put(w, 'ui/students/mobile.png', 'm');
  put(w, 'ui/report.json', JSON.stringify({ screens: [{ url: 'u', issues: [], screenshots: ['ui/students/mobile.png'] }] }));
  put(w, 'summary/test-results.md', '# Results\n');
  buildSummary(w);
  const t = readFileSync(join(w, 'summary', 'test-results.md'), 'utf8');
  assert.doesNotMatch(t, /ui\/ui/);
  assert.match(t, /!\[mobile\.png\]\(img\/[^)]*mobile\.png\)/);
});
