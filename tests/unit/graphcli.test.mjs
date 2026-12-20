import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';

const nqt = fileURLToPath(new URL('../../plugin/scripts/nqt.mjs', import.meta.url));
const run = (args, env) => spawnSync(process.execPath, [nqt, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });

// A fake graphify: --version exits 0; `update` writes graph.json into GRAPHIFY_OUT.
function fakeGraphify() {
  const f = join(tmp(), 'fake-graphify.mjs');
  writeFileSync(f, "import { mkdirSync, writeFileSync } from 'node:fs';\nif (process.argv[2] === 'update') { const o = process.env.GRAPHIFY_OUT; mkdirSync(o, { recursive: true }); writeFileSync(o + '/graph.json', '{\"nodes\":[],\"links\":[]}'); }\nprocess.exit(0);\n");
  return `"${process.execPath}" "${f}"`;
}

test('graph-build: built, reused, built again after a new file; exit 0 each time', () => {
  const data = tmp();
  const proj = tmp();
  execSync('git init -q', { cwd: proj });
  writeFileSync(join(proj, 'a.ts'), 'export const a = 1;\n');
  execSync('git add . && git -c user.name=t -c user.email=t@t commit -qm init', { cwd: proj });
  const env = { NQT_DATA_DIR: data, NQT_GRAPHIFY_CMD: fakeGraphify() };
  const go = () => run(['graph-build', '--project', 'sample', '--root', proj], env);
  let r = go();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^graph: built/m);
  r = go();
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^graph: reused/m);
  writeFileSync(join(proj, 'b.ts'), 'x');
  r = go();
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^graph: built/m);
});

test('start with Graphify missing prints MISSING graphify with the pip command and exits 1', () => {
  const data = tmp();
  const r = run(['start', '--ticket', '1', '--root', tmp()], { NQT_DATA_DIR: data, NQT_GRAPHIFY_CMD: join(tmp(), 'nope') });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /start: MISSING .*graphify/);
  assert.match(r.stdout, /pip install --user graphifyy==0\.9\.131/);
});
