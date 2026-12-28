import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { writeFileSync, mkdirSync, copyFileSync, existsSync, rmSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { callersFromGraph, importsFromGraph, codeStamp, ensureGraph, graphifyCommand, graphifyAvailable, buildGraph } from '../../plugin/scripts/lib/graphify.mjs';
import { analyzeImpact } from '../../plugin/scripts/lib/impact.mjs';

const fx = fileURLToPath(new URL('../fixtures/', import.meta.url));

const real = join(fx, 'graphify'); // a trimmed real graph.json from graphify 0.9.131 (update --no-cluster)

test('callersFromGraph reads the real graph: methods are qualified with their class, callers carry file and class', () => {
  assert.deepEqual(callersFromGraph(real, 'FeesService.invoice'), [{ file: 'src/fees/fees.controller.ts', symbol: 'FeesController.invoice' }]);
  assert.deepEqual(callersFromGraph(real, 'FeesService.total'), [{ file: 'src/fees/fees.service.ts', symbol: 'FeesService.invoice' }]);
  assert.deepEqual(callersFromGraph(real, 'missing'), []);
});

test('callersFromGraph with a bare method name unions every definition of that name', () => {
  const r = callersFromGraph(real, 'invoice');
  assert.deepEqual(r, [{ file: 'src/fees/fees.controller.ts', symbol: 'FeesController.invoice' }]);
});

test('callersFromGraph on a real C# graph: labels already carry the class, no double prefix', () => {
  const cs = join(real, 'csharp');
  const want = [{ file: 'src/Clinic.Api/Controllers/AppointmentsController.cs', symbol: 'AppointmentsController.Today' }];
  assert.deepEqual(callersFromGraph(cs, 'AppointmentRepository.TodayAsync'), want);
  assert.deepEqual(callersFromGraph(cs, 'TodayAsync'), want);
  assert.deepEqual(callersFromGraph(cs, 'IPatientService.GetAsync'), [{ file: 'src/Clinic.Api/Controllers/PatientsController.cs', symbol: 'PatientsController.Get' }]);
});

test('importsFromGraph lists project files a file imports, not packages', () => {
  assert.deepEqual(importsFromGraph(real, 'src/fees/fees.controller.ts'), ['src/fees/fees.service.ts']);
  assert.deepEqual(importsFromGraph(real, 'src/fees/fees.service.ts'), ['src/prisma/prisma.service.ts']);
  assert.deepEqual(importsFromGraph(real, 'nope.ts'), []);
  assert.deepEqual(importsFromGraph(tmp(), 'x.ts'), []);
});

test('without a graph, impact says caller tracing used name search', () => {
  const r = analyzeImpact({
    start: { table: 'students', column: 'full_name' },
    schema: null,
    projectRoot: join(fx, 'school-a'),
    components: [{ name: 'api', root: 'api', kind: 'be' }, { name: 'web', root: 'web', kind: 'fe' }],
    typescript: false,
  });
  assert.ok(r.notes.includes('caller-tracing: name-search (less precise)'));
});

const sh = (cwd, cmd) => execSync(cmd, { cwd, stdio: 'pipe' });
const gitRepo = () => {
  const d = tmp();
  sh(d, 'git init -q');
  writeFileSync(join(d, 'a.ts'), 'export const a = 1;\n');
  sh(d, 'git add . && git -c user.name=t -c user.email=t@t commit -qm init');
  return d;
};

test('codeStamp changes with a new untracked file or an edit, not with nothing', () => {
  const d = gitRepo();
  const s0 = codeStamp(d);
  assert.match(s0, /^[0-9a-f]{64}$/);
  assert.equal(codeStamp(d), s0);
  writeFileSync(join(d, 'b.ts'), 'x');
  const s1 = codeStamp(d);
  assert.notEqual(s1, s0);
  writeFileSync(join(d, 'b.ts'), 'y');
  assert.notEqual(codeStamp(d), s1, 'same file list, different content');
});

test('ensureGraph builds, reuses when the code is unchanged, rebuilds after a change, and reports failure without throwing', () => {
  const d = gitRepo();
  const out = join(tmp(), '_graph');
  let calls = 0;
  const build = (_root, o) => { calls++; mkdirSync(o, { recursive: true }); return { ok: true, outDir: o, note: 'graph built' }; };
  assert.equal(ensureGraph(d, out, { build }).status, 'built');
  assert.equal(ensureGraph(d, out, { build }).status, 'reused');
  assert.equal(calls, 1);
  writeFileSync(join(d, 'new.ts'), 'x');
  assert.equal(ensureGraph(d, out, { build }).status, 'built');
  assert.equal(calls, 2);
  writeFileSync(join(d, 'new2.ts'), 'x');
  const r = ensureGraph(d, out, { build: () => ({ ok: false, note: 'boom' }) });
  assert.equal(r.status, 'failed');
  assert.match(r.note, /boom/);
  assert.equal(ensureGraph(d, out, { build: () => { throw new Error('crash'); } }).status, 'failed');
});

test('graphifyCommand follows NQT_GRAPHIFY_CMD; a broken path means not available', () => {
  const old = process.env.NQT_GRAPHIFY_CMD;
  try {
    process.env.NQT_GRAPHIFY_CMD = join(tmp(), 'no-such-graphify');
    assert.equal(graphifyCommand(), null);
    assert.equal(graphifyAvailable(), false);
    assert.match(buildGraph(tmp(), join(tmp(), 'o')).note, /pip install --user graphifyy==0\.9\.131/);
    const fake = join(tmp(), 'fake.mjs');
    writeFileSync(fake, 'process.exit(0);');
    process.env.NQT_GRAPHIFY_CMD = `node "${fake}"`;
    assert.equal(graphifyCommand(), process.env.NQT_GRAPHIFY_CMD);
    assert.equal(graphifyAvailable(), true);
  } finally {
    if (old === undefined) delete process.env.NQT_GRAPHIFY_CMD; else process.env.NQT_GRAPHIFY_CMD = old;
  }
});

test('graphifyCommand looks in the candidate script dirs: second one wins, none gives null, env beats both', () => {
  const old = process.env.NQT_GRAPHIFY_CMD;
  const oldPath = process.env.PATH;
  try {
    delete process.env.NQT_GRAPHIFY_CMD;
    process.env.PATH = '';
    const name = process.platform === 'win32' ? 'graphify.exe' : 'graphify';
    const empty = tmp();
    const full = tmp();
    // a real executable stands in for graphify: the node binary answers --version with 0
    copyFileSync(process.execPath, join(full, name));
    assert.equal(graphifyCommand({ dirs: [empty, full] }), `"${join(full, name)}"`);
    assert.equal(graphifyCommand({ dirs: [empty, tmp()] }), null);
    assert.equal(graphifyCommand({ dirs: [] }), null);
    const fake = join(tmp(), 'f.mjs');
    writeFileSync(fake, 'process.exit(0);');
    process.env.NQT_GRAPHIFY_CMD = `"${process.execPath}" "${fake}"`;
    assert.equal(graphifyCommand({ dirs: [empty, full] }), process.env.NQT_GRAPHIFY_CMD);
  } finally {
    process.env.PATH = oldPath;
    if (old === undefined) delete process.env.NQT_GRAPHIFY_CMD; else process.env.NQT_GRAPHIFY_CMD = old;
  }
});

test('a failed rebuild leaves no graph and no stamp, so reverting the code rebuilds instead of reusing', () => {
  const d = gitRepo();
  const out = join(tmp(), '_graph');
  const good = (_r, o) => { mkdirSync(o, { recursive: true }); writeFileSync(join(o, 'graph.json'), '{}'); return { ok: true, note: 'ok' }; };
  assert.equal(ensureGraph(d, out, { build: good }).status, 'built');
  writeFileSync(join(d, 'b.ts'), 'x'); // state B
  assert.equal(ensureGraph(d, out, { build: () => ({ ok: false, note: 'boom' }) }).status, 'failed');
  assert.equal(existsSync(join(out, 'graph.json')), false);
  assert.equal(existsSync(join(out, 'stamp.txt')), false);
  rmSync(join(d, 'b.ts')); // back to state A
  assert.equal(ensureGraph(d, out, { build: good }).status, 'built');
  // a build that throws after copying part of the files
  writeFileSync(join(d, 'c.ts'), 'x');
  const partial = (_r, o) => { writeFileSync(join(o, 'part.json'), '{}'); throw new Error('half'); };
  assert.equal(ensureGraph(d, out, { build: partial }).status, 'failed');
  assert.equal(existsSync(join(out, 'graph.json')), false);
  assert.equal(existsSync(join(out, 'stamp.txt')), false);
  rmSync(join(d, 'c.ts'));
  assert.equal(ensureGraph(d, out, { build: good }).status, 'built');
});

test('without usable git state the graph is never reused', () => {
  const d = tmp();
  writeFileSync(join(d, 'a.ts'), 'x');
  assert.equal(codeStamp(d), null);
  const out = join(tmp(), '_graph');
  const build = (_r, o) => { mkdirSync(o, { recursive: true }); return { ok: true, note: 'ok' }; };
  assert.equal(ensureGraph(d, out, { build }).status, 'built');
  assert.equal(ensureGraph(d, out, { build }).status, 'built');
});

test('buildGraph writes to GRAPHIFY_OUT and leaves a pre-existing graphify-out/ and the project untouched, on success and on failure', () => {
  const old = process.env.NQT_GRAPHIFY_CMD;
  try {
    const script = join(tmp(), 'fake.mjs');
    writeFileSync(script, "import { mkdirSync, writeFileSync } from 'node:fs';\nimport { join } from 'node:path';\nif (process.argv[2] === 'update') { const o = process.env.GRAPHIFY_OUT ?? 'graphify-out'; mkdirSync(o, { recursive: true }); writeFileSync(join(o, 'graph.json'), process.env.FAKE_BAD ? 'not json' : '{\"nodes\":[],\"links\":[]}'); process.exit(process.env.FAKE_FAIL ? 1 : 0); }\nprocess.exit(0);\n");
    process.env.NQT_GRAPHIFY_CMD = `"${process.execPath}" "${script}"`;
    const snapshot = (d) => readdirSync(d, { recursive: true }).filter((f) => !String(f).startsWith('.git')).sort().map((f) => `${f}:${statSync(join(d, f)).isFile() ? readFileSync(join(d, f), 'utf8') : ''}`);
    const project = () => {
      const d = gitRepo();
      mkdirSync(join(d, 'graphify-out'));
      writeFileSync(join(d, 'graphify-out', 'graph.json'), '{"mine":true}');
      writeFileSync(join(d, 'graphify-out', 'marker.txt'), 'keep');
      return d;
    };
    const d = project();
    const before = snapshot(d);
    const out = join(tmp(), 'o');
    const r = buildGraph(d, out);
    assert.equal(r.ok, true);
    assert.deepEqual(JSON.parse(readFileSync(join(out, 'graph.json'), 'utf8')), { nodes: [], links: [] });
    assert.deepEqual(snapshot(d), before);
    process.env.FAKE_FAIL = '1';
    const d2 = project();
    const before2 = snapshot(d2);
    const r2 = buildGraph(d2, join(tmp(), 'o2'));
    assert.equal(r2.ok, false);
    assert.deepEqual(snapshot(d2), before2);
    delete process.env.FAKE_FAIL;
    process.env.FAKE_BAD = '1';
    assert.equal(buildGraph(project(), join(tmp(), 'o3')).ok, false, 'graph.json that is not JSON is a failure');
  } finally {
    delete process.env.FAKE_FAIL; delete process.env.FAKE_BAD;
    if (old === undefined) delete process.env.NQT_GRAPHIFY_CMD; else process.env.NQT_GRAPHIFY_CMD = old;
  }
});
