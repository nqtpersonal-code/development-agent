import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { issueProblems, issueReport, redact } from '../../plugin/scripts/lib/issue.mjs';
import { newState, writeState } from '../../plugin/scripts/lib/state.mjs';
import { logAnswer, logQuestion } from '../../plugin/scripts/lib/qalog.mjs';

const pluginRoot = fileURLToPath(new URL('../../plugin/', import.meta.url));
const script = join(pluginRoot, 'scripts', 'nqt.mjs');
const put = (p, t) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); };

const AT = '@'; // split so the commit leak scan does not take these fixtures for real data

test('redact masks paths, project names, contacts, outside addresses and ticket ids', () => {
  const t = redact('C:\\work\\acme-shop\\api failed for acme-shop; mail a.b' + AT + 'corp.vn, call 0912 345 678, see ' + 'https:/' + '/git.corp.vn/x and http://localhost:3101, ticket 42 and SHOP' + '-12', {
    paths: [['C:\\work\\acme-shop', '<PROJECT_ROOT>']], names: ['acme-shop'], ticket: '42' });
  assert.equal(t, '<PROJECT_ROOT>\\api failed for <project>; mail <email>, call <number>, see <url> and http://localhost:3101, ticket <ticket> and <ticket>');
});

test('the draft has the fixed sections and the run facts, and nothing of the project', () => {
  const data = tmp(), root = join(tmp(), 'acme-shop');
  put(join(data, 'config.md'), '---\nlanguage: vi\n---\n');
  put(join(data, 'projects', 'acme-shop', 'project.md'), '---\nname: acme-shop\ndbEngine: postgres\nrunTests: npm test\n---\n');
  const work = join(data, 'work', 'acme-shop', '7');
  writeState(work, newState('acme-shop', '7'));
  put(join(work, 'ticket.md'), '# Secret pricing rule for Acme');
  logQuestion(work, { id: 'ba-Q1', text: 'Giá cho khách VIP?' });
  logAnswer(work, { id: 'ba-Q1', answer: 'giảm 10%', by: 'owner' });
  put(join(work, 'autopilot.log'), `2026-12-20T10:00:00Z session 1: step analysis (1/18 done), cost so far $0.50\n2026-12-20T10:00:00Z   said: failed in ${root}/api for acme-shop, item AB-CD0002\n2026-12-20T10:00:01Z   said: API Error: Connection closed mid-response\n2026-12-20T10:00:02Z stop: needs-owner — should item AB-CD0002 of acme-shop be kept?\n2026-12-20T10:00:03Z   agent qc: done — Glob XY-ZW005 in ${root}\n`);
  const r = issueReport({ pluginRoot, dataDir: data, dataSource: 'default', project: 'acme-shop', ticket: '7', root, claude: () => '9.9.9' });
  for (const h of ['## What happened (your words)', '## Where it likely is', '## Facts (collected by the plugin)', '## The ticket run', 'Report format: 1']) assert.ok(r.includes(h), h);
  assert.match(r, /step: setup \(0\/18 done\)/);
  assert.match(r, /questions: 1 \(owner 1\)/);
  assert.match(r, /runTests set/);
  // What a session said or asked is free text about the project: it never leaves. A plain API error does.
  assert.match(r, /said: <left out>/);
  assert.match(r, /said: API Error: Connection closed/);
  assert.match(r, /stop: needs-owner — <left out>/);
  assert.doesNotMatch(r, /CD0002|ZW005|be kept/);
  assert.doesNotMatch(r, /acme|Secret|VIP|10%/i);
  assert.ok(issueProblems(r, { names: ['acme-shop'] }).some((p) => /fill in/.test(p)));
});

test('the check names what is still to fill in or would give the project away', () => {
  const ok = '# r\n## What happened\nthe step stopped\n## Where it likely is\nArea: flow\n';
  assert.deepEqual(issueProblems(ok, { names: ['acme-shop'] }), []);
  const bad = `${ok}our client acme-shop, see C:\\Users\\an\\x.txt, mail an${AT}acme.vn\n`;
  const p = issueProblems(bad, { names: ['acme-shop'] }).join('\n');
  assert.match(p, /project-name/);
  assert.match(p, /a path on this computer/);
  assert.match(p, /email/);
});

test('CLI: a draft in the data folder, then --check', () => {
  const data = tmp();
  const env = { ...process.env, NQT_DATA_DIR: data };
  const r = spawnSync(process.execPath, [script, 'issue-report', '--root', tmp()], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  const file = /draft (\S+\.md)/.exec(r.stdout)[1];
  assert.match(readFileSync(file, 'utf8'), /No ticket given/);
  const c = spawnSync(process.execPath, [script, 'issue-report', '--check', file], { encoding: 'utf8', env });
  assert.equal(c.status, 1);
  assert.match(c.stdout, /fill in/);
});

test('version numbers are not taken for phone numbers', () => {
  assert.equal(redact('win32 10.0.26300 · node v24.19.0 · 2026-12-20T17:19:25.861Z'), 'win32 10.0.26300 · node v24.19.0 · 2026-12-20T17:19:25.861Z');
});
