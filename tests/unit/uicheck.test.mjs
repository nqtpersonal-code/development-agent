import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { tmp } from '../helpers/tmp.mjs';
import { getDataDir } from '../../plugin/scripts/lib/config.mjs';
import { uiCheck, summarizeUi, readLogin } from '../../plugin/scripts/lib/uicheck.mjs';

const ui = fileURLToPath(new URL('../fixtures/ui/', import.meta.url));
const url = (f) => pathToFileURL(join(ui, f)).href;

test('a broken page shows all four measurable defects on a phone', async () => {
  const out = tmp();
  const r = await uiCheck({ url: url('bad.html'), outDir: out, dataDir: getDataDir() });
  const mobile = new Set(r.issues.filter((i) => i.viewport === 'mobile').map((i) => i.type));
  for (const t of ['horizontal-overflow', 'text-clipped', 'small-tap-target', 'covered-input']) assert.ok(mobile.has(t), `missing ${t}`);
  for (const v of ['mobile', 'tablet', 'desktop']) assert.ok(existsSync(join(out, `${v}.png`)), `${v}.png`);
  assert.ok(existsSync(join(out, 'report.json')));
});

test('a responsive page shows no defects', async () => {
  const r = await uiCheck({ url: url('good.html'), outDir: tmp(), dataDir: getDataDir() });
  assert.deepEqual(r.issues, []);
});

test('names, alt text and text size are measured; a tap target under 44px is small', async () => {
  const r = await uiCheck({ url: url('bad.html'), outDir: tmp(), dataDir: getDataDir() });
  const phone = r.issues.filter((i) => i.viewport === 'mobile');
  const has = (type, selector) => phone.some((i) => i.type === type && i.selector === selector);
  assert.ok(has('unlabeled-control', '#icon'), 'an icon-only button has no name');
  assert.ok(has('unlabeled-control', '#name'), 'a field without a label');
  assert.ok(has('image-no-alt', '#pic'));
  assert.ok(has('small-text', '#note'));
  assert.ok(!r.issues.some((i) => i.viewport === 'desktop' && i.type === 'small-text'), 'text size is judged on phones only');
});

test('a login page is not measured as the screen: nothing is written but the reason', async () => {
  const out = tmp();
  const r = await uiCheck({ url: url('login.html'), outDir: out, dataDir: getDataDir() });
  assert.match(r.notChecked, /not logged in/);
  assert.equal(r.issues, undefined);
  assert.deepEqual(r.screenshots, []);
  assert.ok(!existsSync(join(out, 'mobile.png')));
  assert.match(summarizeUi(r)[0], /NOT CHECKED/);
});

const signIn = (user) => ({ url: url('app.html'), steps: [
  { action: 'fill', selector: 'input[name=user]', value: user },
  { action: 'fill', selector: 'input[type=password]', value: 'x' },
  { action: 'click', selector: 'button' },
] });

test('after a login that works, a screen with a password field of its own is measured when said so', async () => {
  const settings = `${url('app.html')}?settings`;
  const r = await uiCheck({ url: settings, outDir: tmp(), dataDir: getDataDir(), login: signIn('clerk'), allowPassword: true });
  assert.equal(r.notChecked, undefined, r.notChecked);
  assert.equal(r.screenshots.length, 3);
  assert.match((await uiCheck({ url: settings, outDir: tmp(), dataDir: getDataDir(), login: signIn('clerk') })).notChecked, /password field/);
});

test('the password flag does not open the sign-in form: without a login, or with one that fails', async () => {
  const none = await uiCheck({ url: url('app.html'), outDir: tmp(), dataDir: getDataDir(), allowPassword: true });
  assert.match(none.notChecked, /password field/);
  assert.match(none.notChecked, /--login/);
  const wrong = await uiCheck({ url: url('app.html'), outDir: tmp(), dataDir: getDataDir(), login: signIn('nobody'), allowPassword: true });
  assert.match(wrong.notChecked, /the login did not work/);
});

test('a login step that cannot be done is written as not checked, not thrown', async () => {
  const out = tmp();
  const login = { url: url('app.html'), steps: [{ action: 'fill', selector: 'input[type=text]', value: 'clerk' }] };
  const r = await uiCheck({ url: url('app.html'), outDir: out, dataDir: getDataDir(), login });
  assert.match(r.notChecked, /login step 1 \(fill input\[type=text\]\)/);
  assert.ok(existsSync(join(out, 'report.json')));
});

test('the login may be given as a file, which no shell can rewrite', () => {
  const dir = tmp();
  const file = join(dir, 'login.json');
  writeFileSync(file, `\uFEFF${JSON.stringify(signIn('clerk'))}`);
  assert.deepEqual(readLogin(file), signIn('clerk'));
  assert.deepEqual(readLogin(JSON.stringify(signIn('clerk'))), signIn('clerk'));
  assert.throws(() => readLogin('{url:x}'), /--login <file\.json>/);
});

test('screenshot paths are absolute even when the out folder is given relative', async () => {
  const out = tmp();
  const cwd = process.cwd();
  process.chdir(out);
  try {
    const r = await uiCheck({ url: url('good.html'), outDir: 'shots', dataDir: getDataDir() });
    assert.ok(r.screenshots.every((p) => isAbsolute(p)), r.screenshots.join());
  } finally {
    process.chdir(cwd);
  }
});
