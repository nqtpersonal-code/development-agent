import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { callersFromGraph, importsFromGraph } from '../../plugin/scripts/lib/graphify.mjs';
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
  });
  assert.ok(r.notes.includes('caller-tracing: name-search (less precise)'));
});
