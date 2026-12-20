import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { blastRadius, summarizeRadius } from '../../plugin/scripts/lib/radius.mjs';
import { analyzeImpact, summarizeImpact } from '../../plugin/scripts/lib/impact.mjs';
import { callersFromGraph, graphLookup } from '../../plugin/scripts/lib/graphify.mjs';

const plugin = fileURLToPath(new URL('../../plugin/', import.meta.url));
const comps = [{ name: 'api', root: 'api', kind: 'be' }, { name: 'web', root: 'web', kind: 'fe' }];
const SERVICE = 'api/src/pay/pay.service.ts';
const CONTROLLER = 'api/src/pay/pay.controller.ts';
const ALIAS = 'api/src/pay/alias.ts';

const FILES = {
  [SERVICE]: `export class PayService implements Payable {
  total(n: number) {
    return db.payments.amount_due * n;
  }

  plain(n: number) {
    return this.total(n);
  }
}
`,
  // Reaches total() through a name built at runtime: name search cannot see it.
  [ALIAS]: `import { PayService } from './pay.service';

export class AliasRunner {
  runAlias(pay: PayService, n: number) {
    const f = pay['to' + 'tal'];
    return f(n);
  }
}
`,
  [CONTROLLER]: `import { Controller, Get } from '@nestjs/common';
import { AliasRunner } from './alias';

@Controller('api/pay')
export class PayController {
  constructor(private readonly runner: AliasRunner) {}

  @Get('sum')
  sum() {
    return this.runner.runAlias(null, 2);
  }
}
`,
  'web/src/App.tsx': `export const r = <Route path="/pay" element={<PayPage />} />;\n`,
  'web/src/PayPage.tsx': `export default function PayPage() {\n  return getJson('/api/pay/sum');\n}\n`,
  'tools/outside.ts': `export function outside() {\n  return 1;\n}\n`,
  'api/dist/pay.js': `function built() {\n  return 1;\n}\n`,
};

function project(extra = {}) {
  const root = tmp();
  for (const [f, text] of Object.entries({ ...FILES, ...extra })) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), text);
  }
  return root;
}
const radius = (root, graphCallers, fn = 'total', file = SERVICE) => blastRadius({ file, fn, projectRoot: root, components: comps, graphCallers });
const edges = (map) => (symbol) => map[symbol] ?? [];
const alias = { file: ALIAS, symbol: 'AliasRunner.runAlias' };

test('radius: a caller only the graph knows is added via graph and walked up to its route and screen', () => {
  const root = project();
  const base = radius(root);
  assert.deepEqual(base.callers.map((c) => c.enclosing), ['plain']);
  assert.deepEqual(base.routes, []);
  assert.deepEqual(radius(root, () => []), base, 'a graph that adds nothing changes nothing');

  const r = radius(root, edges({ 'PayService.total': [alias] }));
  assert.deepEqual(r.callers.slice(0, base.callers.length), base.callers, 'name-search callers come first, unchanged');
  const found = r.callers.find((c) => c.file === ALIAS);
  assert.equal(found.enclosing, 'runAlias');
  assert.deepEqual(found.via, ['graph']);
  assert.ok(found.line > 1, 'points inside the caller, not at the top of the file');
  assert.deepEqual(r.callers.find((c) => c.file === CONTROLLER).via, ['graph'], 'reached only thanks to the graph');
  assert.equal(r.routes.length, 1);
  assert.match(r.routes[0], /pay\/sum$/);
  assert.deepEqual(r.screens, ['/pay']);
  assert.ok(summarizeRadius(r).some((l) => /only by the code graph/.test(l)));
  assert.ok(!summarizeRadius(base).some((l) => /graph/.test(l)));
});

test('radius: a caller found by both sources appears once, in its name-search form', () => {
  const root = project();
  const both = edges({ 'PayService.total': [{ file: SERVICE, symbol: 'PayService.plain' }] });
  assert.deepEqual(radius(root, both), radius(root));
});

test('radius: a call inside a nested arrow is the same caller the graph names by its method', () => {
  const root = project({ 'api/src/pay/nested.ts': `import { PayService } from './pay.service';
export class Nested {
  outer(pay: PayService) {
    const inner = () => {
      return pay.total(1);
    };
    return inner();
  }
}
` });
  const g = edges({ 'PayService.total': [{ file: 'api/src/pay/nested.ts', symbol: 'Nested.outer' }] });
  const r = radius(root, g);
  assert.ok(!r.callers.some((c) => c.via && c.enclosing === 'outer' && c.calls === 'total'), JSON.stringify(r.callers));
});

test('radius: cycles in the graph end, and the depth limit holds for graph callers', () => {
  const loop = project({ 'api/src/a.ts': 'export function aa() {\n  return 1;\n}\n\nexport function bb() {\n  return 2;\n}\n' });
  const a = { file: 'api/src/a.ts', symbol: 'aa' };
  const b = { file: 'api/src/a.ts', symbol: 'bb' };
  const r = radius(loop, edges({ 'PayService.total': [a], aa: [b], bb: [a, b] }));
  assert.deepEqual(r.callers.filter((c) => c.via).map((c) => c.enclosing), ['aa', 'bb']);

  const steps = Array.from({ length: 8 }, (_, i) => `export function step${i}() {\n  return ${i};\n}\n`).join('\n');
  const deep = project({ 'api/src/steps.ts': steps });
  const at = (i) => ({ file: 'api/src/steps.ts', symbol: `step${i}` });
  const map = { 'PayService.total': [at(0)] };
  for (let i = 0; i < 7; i++) map[`step${i}`] = [at(i + 1)];
  assert.deepEqual(radius(deep, edges(map)).callers.filter((c) => c.via).map((c) => c.enclosing), ['step0', 'step1', 'step2', 'step3']);
});

test('radius: graph files outside the scanned back end, ignored folders and symbols that are gone are skipped', () => {
  const root = project();
  const bad = [
    { file: 'tools/outside.ts', symbol: 'outside' },
    { file: 'api/dist/pay.js', symbol: 'built' },
    { file: 'api/src/deleted.ts', symbol: 'gone' },
    { file: ALIAS, symbol: 'AliasRunner.renamedSince' },
    { file: '', symbol: '' },
    {},
  ];
  assert.deepEqual(radius(root, () => bad), radius(root));
});

test('radius: graph paths match whatever the separator, and the letter case on Windows', () => {
  const root = project();
  const file = process.platform === 'win32' ? ALIAS.replace(/\//g, '\\').toUpperCase() : ALIAS.replace(/\//g, '\\');
  const r = radius(root, edges({ 'PayService.total': [{ ...alias, file }] }));
  assert.equal(r.callers.filter((c) => c.file === ALIAS).length, 1, 'reported with the real path');
});

test('the graph is asked for Class.method and the interface method when the class is known, else the bare name', () => {
  const root = project({ 'api/src/payable.ts': 'export interface Payable {\n  total(n: number): number;\n}\n', 'api/src/free.ts': 'class Other {\n  x() {\n    return 1;\n  }\n}\n\nexport function free() {\n  return 2;\n}\n' });
  const asked = [];
  const ask = (s, o) => (asked.push([s, o.file]), []);
  radius(root, ask);
  assert.deepEqual(asked.slice(0, 2), [['PayService.total', SERVICE], ['Payable.total', 'api/src/payable.ts']]);
  assert.ok(!asked.some(([s]) => s === 'total'));
  asked.length = 0;
  radius(root, ask, 'free', 'api/src/free.ts');
  assert.deepEqual(asked, [['free', 'api/src/free.ts']]);
});

test('a base type is looked up only where it is certain: not generic, declared in one scanned file', () => {
  const extra = {
    'api/src/Repo.cs': 'public class PatientRepo : BaseRepo<Patient>, IRepo<Patient>, ITwice, IOnce\n{\n    public int Get(int id)\n    {\n        return id;\n    }\n}\n',
    'api/src/Base.cs': 'public class BaseRepo<T>\n{\n}\npublic interface IRepo<T>\n{\n}\npublic interface ITwice\n{\n}\npublic interface IOnce\n{\n}\n',
    'api/src/Other.cs': 'public interface ITwice\n{\n}\n',
  };
  const asked = [];
  radius(project(extra), (s, o) => (asked.push([s, o.file]), []), 'Get', 'api/src/Repo.cs');
  assert.deepEqual(asked, [['PatientRepo.Get', 'api/src/Repo.cs'], ['IOnce.Get', 'api/src/Base.cs']]);
});

const graphDir = (nodes, links) => {
  const dir = tmp();
  writeFileSync(join(dir, 'graph.json'), JSON.stringify({ nodes, links }));
  return dir;
};

// Five modules, each with its own list(), linked correctly by the graph.
const NAMES = ['students', 'teachers', 'classes', 'rooms', 'fees'];
function listProject() {
  const extra = {};
  const nodes = [];
  const links = [];
  for (const n of NAMES) {
    extra[`api/src/${n}.repo.js`] = `export function list() {\n  return db.query('select ${n}_code from ${n}');\n}\n`;
    extra[`api/src/${n}.routes.js`] = `import * as repo from './${n}.repo.js';\n\nrouter.get('/api/${n}', ${n}Handler);\n\nexport function ${n}Handler(req, res) {\n  res.json(repo.list());\n}\n`;
    nodes.push({ id: `${n}r`, label: 'list()', source_file: `api/src/${n}.repo.js` }, { id: `${n}h`, label: `${n}Handler()`, source_file: `api/src/${n}.routes.js` });
    links.push({ source: `${n}h`, target: `${n}r`, relation: 'calls' });
  }
  return { root: project(extra), dir: graphDir(nodes, links) };
}

test('five modules with their own list(): the graph adds no caller of another list()', () => {
  const { root, dir } = listProject();
  const file = 'api/src/students.repo.js';
  const base = radius(root, undefined, 'list', file);
  assert.deepEqual(base.routes, ['GET /api/students']);
  assert.deepEqual(radius(root, graphLookup(dir), 'list', file), base);
  const places = (graphCallers) => analyzeImpact({ start: { table: 'students', column: 'students_code' }, schema: null, projectRoot: root, components: comps, graphCallers }).places;
  assert.deepEqual(places(graphLookup(dir)), places());
});

test('callersFromGraph with the defining file keeps only that definition, in class methods too, and never guesses', () => {
  const node = (id, label, source_file) => ({ id, label, source_file });
  const dir = graphDir(
    [node('c1', 'Svc', 'a/x.ts'), node('m1', '.get()', 'a/x.ts'), node('c2', 'Svc', 'b/x.ts'), node('m2', '.get()', 'b/x.ts'), node('f', 'get()', 'a/x.ts'), node('u1', 'one()', 'a/u.ts'), node('u2', 'two()', 'b/u.ts'), node('u3', 'three()', 'a/u.ts')],
    [['c1', 'm1', 'method'], ['c2', 'm2', 'method'], ['u1', 'm1', 'calls'], ['u2', 'm2', 'calls'], ['u3', 'f', 'calls']].map(([source, target, relation]) => ({ source, target, relation })),
  );
  const at = (s, file) => callersFromGraph(dir, s, { file }).map((c) => c.symbol);
  assert.deepEqual(at('Svc.get', 'a/x.ts'), ['one']);
  assert.deepEqual(at('Svc.get', 'b\\x.ts'), ['two']);
  assert.deepEqual(at('get', 'a/x.ts'), ['three'], 'the function, not the method of the same name');
  assert.deepEqual(at('Svc.get', 'c/not-in-graph.ts'), []);
  assert.deepEqual(at('get', 'c/not-in-graph.ts'), []);
});

test('a function re-exported through index.ts still gets its graph callers', () => {
  const root = project({
    'api/src/shared/rounding.ts': 'export function roundMoney(n: number) {\n  return Math.round(n);\n}\n',
    'api/src/shared/index.ts': "export { roundMoney } from './rounding';\n",
    'api/src/sums/sums.service.ts': "import { roundMoney } from '../shared';\n\nexport class SumsService {\n  sum(n: number) {\n    return roundMoney(n);\n  }\n}\n",
  });
  // The shape Graphify 0.9.131 writes: the edge goes to the definition, not to index.ts.
  const dir = graphDir(
    [{ id: 'r', label: 'roundMoney()', source_file: 'api/src/shared/rounding.ts' }, { id: 'k', label: 'SumsService', source_file: 'api/src/sums/sums.service.ts' }, { id: 's', label: '.sum()', source_file: 'api/src/sums/sums.service.ts' }],
    [{ source: 'k', target: 's', relation: 'method' }, { source: 's', target: 'r', relation: 'calls' }],
  );
  const file = 'api/src/shared/rounding.ts';
  assert.deepEqual(radius(root, undefined, 'roundMoney', file).callers, []);
  assert.deepEqual(radius(root, graphLookup(dir), 'roundMoney', file).callers.map((c) => [c.enclosing, c.via]), [['sum', ['graph']]]);
});

test('impact: a graph-only caller in a file that is already a place leaves the place alone and is noted', () => {
  const root = project({ [SERVICE]: FILES[SERVICE].replace(/}\n$/, "\n  hidden(n: number) {\n    return this['to' + 'tal'](n);\n  }\n}\n") });
  const impact = (graphCallers) => analyzeImpact({ start: { table: 'payments', column: 'amount_due' }, schema: null, projectRoot: root, components: comps, graphCallers });
  const base = impact();
  const r = impact(edges({ 'PayService.total': [{ file: SERVICE, symbol: 'PayService.hidden' }] }));
  assert.deepEqual(r.places, base.places);
  const note = `code graph: also called from ${SERVICE}:hidden`;
  assert.ok(r.notes.includes(note), r.notes.join('\n'));
  r.notes.unshift('a', 'b', 'c', 'd');
  assert.ok(summarizeImpact(r).some((l) => l.includes(note)), 'never cut from the printed summary');
});

test('impact: graph-only places are suspected and never change a place found by name', () => {
  const root = project();
  const impact = (graphCallers) => analyzeImpact({ start: { table: 'payments', column: 'amount_due' }, schema: null, projectRoot: root, components: comps, graphCallers });
  const base = impact();
  assert.ok(base.places.some((p) => p.file === SERVICE));
  const r = impact(edges({ 'PayService.total': [alias, { file: SERVICE, symbol: 'PayService.plain' }] }));
  assert.deepEqual(r.places.slice(0, base.places.length), base.places);
  const added = r.places.slice(base.places.length);
  assert.deepEqual(added.map((p) => p.file), [ALIAS, CONTROLLER, 'web/src/PayPage.tsx']);
  for (const p of added) {
    assert.equal(p.certainty, 'suspected');
    assert.equal(p.reason, 'caller found by the code graph');
    assert.equal(p.via[0], 'graph');
  }
  assert.equal(added[2].screen, '/pay');
  assert.equal(new Set(r.places.map((p) => p.id)).size, r.places.length);
  assert.match(r.routes.at(-1), /pay\/sum$/);
  assert.ok(r.notes.some((n) => /code graph/.test(n)));
  assert.ok(summarizeImpact(r).some((l) => l.startsWith('suspected') && l.includes(ALIAS)));
});

test('a missing, corrupt or oddly shaped graph.json never throws and adds no callers', () => {
  const dir = tmp();
  assert.equal(graphLookup(dir), null);
  for (const text of ['{ not json', 'null', '[]', '42', '{"nodes":5,"links":7}', '{"nodes":[null,{}],"links":[null,{"relation":"calls"}]}', '{"nodes":[{"id":"a","label":"x()"}],"links":[null,{"relation":"calls","source":"a","target":"a"}]}']) {
    writeFileSync(join(dir, 'graph.json'), text);
    assert.doesNotThrow(() => callersFromGraph(dir, 'x'), text);
    const root = project();
    assert.deepEqual(radius(root, graphLookup(dir)), radius(root), text);
  }
});

test('radius, risk-signals, risk-level and impact read the graph of the project', () => {
  const root = project();
  const data = tmp();
  mkdirSync(join(data, 'projects', 'sample', 'tracer'), { recursive: true });
  writeFileSync(join(data, 'projects', 'sample', 'tracer', 'adapter.json'), JSON.stringify({ version: 1, components: comps }));
  const run = (...args) => {
    const r = spawnSync(process.execPath, [join(plugin, 'scripts', 'nqt.mjs'), ...args, '--project', 'sample', '--root', root], { encoding: 'utf8', env: { ...process.env, NQT_DATA_DIR: data } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout;
  };
  const fn = ['--file', SERVICE, '--function', 'total'];
  const cmds = [['radius', ...fn], ['risk-signals', ...fn], ['risk-level', ...fn], ['impact', '--table', 'payments', '--column', 'amount_due']];
  const before = cmds.map((c) => run(...c));
  for (const out of before) assert.doesNotMatch(out, /unconfirmed/);
  const graph = join(data, 'work', 'sample', '_graph');
  mkdirSync(graph, { recursive: true });
  writeFileSync(join(graph, 'graph.json'), JSON.stringify({
    nodes: [
      { id: 's', label: 'PayService' }, { id: 't', label: '.total()', source_file: SERVICE },
      { id: 'r', label: 'AliasRunner' }, { id: 'a', label: '.runAlias()', source_file: ALIAS },
    ],
    links: [{ source: 's', target: 't', relation: 'method' }, { source: 'r', target: 'a', relation: 'method' }, { source: 'a', target: 't', relation: 'calls' }],
  }));
  const after = cmds.map((c) => run(...c));
  assert.match(after[0], /3 call sites, 1 API routes, 1 screens/);
  assert.match(after[1], /3 call sites, 1 API routes, 1 screens/);
  assert.match(before[2], / 0 APIs, 0 screens/);
  assert.match(after[2], / 1 APIs, 1 screens/);
  for (const i of [0, 1, 2]) assert.match(after[i], /unconfirmed, from the code graph only: 1 API routes, 1 screens/);
  assert.match(after[3], /alias\.ts/);
  writeFileSync(join(graph, 'graph.json'), '{ broken');
  assert.deepEqual(cmds.map((c) => run(...c)), before);
});

test('setup and review build the graph and a failed build is reported under Not scanned', () => {
  const read = (p) => readFileSync(join(plugin, p), 'utf8');
  const flow = read('skills/task-assistant/references/flow.md');
  const step = (name) => flow.split(/^## /m).find((s) => s.startsWith(`${name}\n`) || s.startsWith(`${name}\r\n`));
  assert.match(read('agents/setup.md'), /graph-build --project PROJECT --root "PROJECT_ROOT"/);
  assert.match(step('review'), /^1\. .*graph-build/m);
  for (const s of ['analysis', 'review']) assert.match(step(s), /Not scanned/, s);
  assert.match(read('agents/code-tracer.md'), /GRAPH=failed/);
  assert.match(read('agents/reviewer.md'), /GRAPH=failed/);
});
