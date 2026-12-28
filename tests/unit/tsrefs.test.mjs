import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { blastRadius, summarizeRadius } from '../../plugin/scripts/lib/radius.mjs';
import { tsReferences } from '../../plugin/scripts/lib/tsrefs.mjs';

const root = fileURLToPath(new URL('../fixtures/ts-refs/', import.meta.url));
const comps = [{ name: 'api', root: 'api', kind: 'be' }];

test('the compiler finds a caller that reaches the class only through a factory', () => {
  const without = blastRadius({ file: 'api/src/fees.ts', fn: 'total', projectRoot: root, components: comps, typescript: false });
  assert.ok(!without.callers.some((c) => c.file === 'api/src/bill.ts'), 'name search cannot see it');
  const r = blastRadius({ file: 'api/src/fees.ts', fn: 'total', projectRoot: root, components: comps });
  const hit = r.callers.find((c) => c.file === 'api/src/bill.ts');
  assert.ok(hit, JSON.stringify(r.callers));
  assert.deepEqual(hit.via, ['typescript']);
  assert.ok(!r.callers.some((c) => c.file === 'api/src/other.ts'), 'the other total() is not this one');
});

test('a walk starts from a property or an enum member', () => {
  const amount = blastRadius({ member: 'Invoice.amount', file: 'api/src/fees.ts', projectRoot: root, components: comps });
  assert.deepEqual(amount.callers.map((c) => `${c.file}:${c.enclosing}`), ['api/src/bill.ts:bill']);
  const paid = blastRadius({ member: 'Status.Paid', file: 'api/src/fees.ts', projectRoot: root, components: comps });
  assert.deepEqual(paid.callers.map((c) => `${c.file}:${c.enclosing}`), ['api/src/bill.ts:isPaid']);
});

test('without the compiler a member is searched by name and the summary says so', () => {
  const r = blastRadius({ member: 'Status.Paid', file: 'api/src/fees.ts', projectRoot: root, components: comps, typescript: false });
  assert.ok(r.callers.some((c) => c.file === 'api/src/bill.ts'));
  const out = summarizeRadius(r).join('\n');
  assert.match(out, /references from: name search$/m);
  assert.match(out, /cannot see:/);
});

test('no tsconfig or no typescript gives no source, never an error', () => {
  assert.equal(tsReferences([fileURLToPath(new URL('../fixtures/school-b-api/', import.meta.url))]), null);
});
