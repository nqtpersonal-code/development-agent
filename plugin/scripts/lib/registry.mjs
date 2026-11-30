import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Readers (Strategy + Registry): each source of schema facts is one file in
// readers/ that default-exports { id, kind, detect(ctx), read(ctx) }. The core
// never names a reader, so a new database or ORM is one new file plus its test.
export const READER_KINDS = ['catalog'];
const DEFAULT_DIR = join(dirname(fileURLToPath(import.meta.url)), 'readers');

export function validateReader(r, file) {
  const bad = (what) => { throw new Error(`reader ${file}: ${what}`); };
  if (!r || typeof r !== 'object') bad('no default export object');
  if (typeof r.id !== 'string' || !r.id) bad('id must be a non-empty string');
  if (!READER_KINDS.includes(r.kind)) bad(`kind must be one of ${READER_KINDS.join(', ')} (got ${r.kind})`);
  if (typeof r.detect !== 'function') bad('detect(ctx) must be a function');
  if (typeof r.read !== 'function') bad('read(ctx) must be a function');
}

const cache = new Map();

export async function loadReaders(dir = DEFAULT_DIR) {
  if (cache.has(dir)) return cache.get(dir);
  const readers = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort()) {
    const r = (await import(pathToFileURL(join(dir, file)).href)).default;
    validateReader(r, file);
    if (readers.some((x) => x.id === r.id)) throw new Error(`duplicate reader id ${r.id} (${file})`);
    readers.push(r);
  }
  cache.set(dir, readers);
  return readers;
}

// The first reader of `kind` whose detect says it applies; a detect that throws does not apply.
export async function pickReader(kind, ctx, readers) {
  const tried = [];
  for (const r of (readers ?? await loadReaders()).filter((x) => x.kind === kind)) {
    let d;
    try {
      d = r.detect(ctx) ?? {};
    } catch (e) {
      d = { applies: false, why: e.message };
    }
    if (d.applies) return { reader: r, tried };
    tried.push({ id: r.id, why: d.why ?? '' });
  }
  return { reader: null, tried };
}
