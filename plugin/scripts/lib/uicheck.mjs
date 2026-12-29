import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runtimeRequire } from './runtime.mjs';
import { getDataDir } from './config.mjs';

export const DEFAULT_VIEWPORTS = [
  { name: 'mobile', width: 375, height: 812 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1440, height: 900 },
];

// Runs inside the page. Measures the checklist items marked (measured) in ui-defects.md.
function measure(isPhone) {
  const sel = (el) => {
    if (el.id) return `#${el.id}`;
    const cls = [...el.classList].slice(0, 2).map((c) => `.${c}`).join('');
    return `${el.tagName.toLowerCase()}${cls}`;
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const issues = [];
  const doc = document.documentElement;
  if (doc.scrollWidth > window.innerWidth + 1) {
    issues.push({ type: 'horizontal-overflow', selector: 'html', detail: `page is ${doc.scrollWidth}px wide in a ${window.innerWidth}px window` });
  }
  for (const el of document.querySelectorAll('body *')) {
    if (!visible(el) || !el.textContent.trim() || el.children.length) continue;
    const s = getComputedStyle(el);
    const hides = ['hidden', 'clip'].includes(s.overflowX) || s.textOverflow === 'ellipsis';
    if (hides && el.scrollWidth > el.clientWidth + 1) {
      issues.push({ type: 'text-clipped', selector: sel(el), detail: `"${el.textContent.trim().slice(0, 40)}" needs ${el.scrollWidth}px, has ${el.clientWidth}px` });
    }
  }
  if (isPhone) {
    for (const el of document.querySelectorAll('a, button, input, select, textarea, [role="button"]')) {
      if (!visible(el) || el.type === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (Math.min(r.width, r.height) < 44) {
        issues.push({ type: 'small-tap-target', selector: sel(el), detail: `${Math.round(r.width)}x${Math.round(r.height)}px` });
      }
    }
  }
  // A control or image a screen reader or a voice user cannot name, and text too small to read.
  const named = (el) => {
    if (el.getAttribute('aria-label')?.trim() || el.getAttribute('aria-labelledby') || el.getAttribute('title')?.trim()) return true;
    if (el.textContent.trim()) return true;
    if ([...el.querySelectorAll('img')].some((i) => i.getAttribute('alt')?.trim())) return true;
    return Boolean(el.querySelector('[aria-label]'));
  };
  const labelled = (el) => {
    if (named(el) || el.closest('label')) return true;
    return Boolean(el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`));
  };
  const once = new Set();
  const report = (type, el, detail) => {
    const key = `${type}|${sel(el)}`;
    if (once.has(key)) return;
    once.add(key);
    issues.push({ type, selector: sel(el), detail });
  };
  for (const el of document.querySelectorAll('a, button, [role="button"]')) {
    if (visible(el) && !named(el)) report('unlabeled-control', el, 'no text, aria-label or title: only an icon');
  }
  for (const el of document.querySelectorAll('input, select, textarea')) {
    if (visible(el) && !['hidden', 'submit', 'button', 'reset', 'image'].includes(el.type) && !labelled(el)) report('unlabeled-control', el, 'a field without a label');
  }
  for (const el of document.querySelectorAll('img')) {
    if (visible(el) && !el.hasAttribute('alt')) report('image-no-alt', el, 'an image with no alt attribute (alt="" is fine for a decorative one)');
  }
  if (isPhone) {
    for (const el of document.querySelectorAll('p, li, dd, td, label, input, select, textarea')) {
      if (!visible(el)) continue;
      const isField = /^(input|select|textarea)$/i.test(el.tagName);
      if (!isField && (el.children.length || el.textContent.trim().length < 12)) continue;
      const px = parseFloat(getComputedStyle(el).fontSize);
      if (px < 16) report('small-text', el, `${px}px; a phone wants 16px${isField ? ' in a field (below it iPhones zoom in on focus)' : ' for reading text'}`);
    }
  }
  for (const el of document.querySelectorAll('input, select, textarea')) {
    if (!visible(el) || el.type === 'hidden') continue;
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) continue;
    const top = document.elementFromPoint(cx, cy);
    if (top && top !== el && !el.contains(top) && !top.contains(el) && top.tagName !== 'LABEL') {
      issues.push({ type: 'covered-input', selector: sel(el), detail: `covered by ${sel(top)}` });
    }
  }
  return issues;
}

const SHOWN_FIELD = 'input[type="password"]:visible';
const SIGN_IN = /\/(login|log-in|signin|sign-in|auth)(\/|$|\?|#)/i;

// Why the page reached is not the screen asked for, or null. Measuring a login form would report
// its defects as the screen's, and its picture would be taken for proof.
async function notReached(page, url, ownPassword) {
  if (SIGN_IN.test(page.url()) && !SIGN_IN.test(url)) return `not logged in — nothing was checked: ${url} led to the sign-in page ${page.url()}`;
  if (!ownPassword && await page.locator(SHOWN_FIELD).count()) return `not logged in — nothing was checked: ${url} shows a password field (log in with --login; a screen with a password field of its own also takes --allow-password-field)`;
  return null;
}

// `--login`: a JSON file (a shell can strip the quotes of JSON typed on the command line), or JSON itself.
export function readLogin(value) {
  const text = existsSync(value) ? readFileSync(value, 'utf8') : String(value);
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new Error(`the login is not readable JSON: write it to a file and pass --login <file.json> (${e.message})`);
  }
}

// Runs the login steps; why they did not log in, or null.
async function signIn(page, login) {
  let n = 0;
  try {
    await page.goto(login.url);
    for (const s of login.steps ?? []) {
      n++;
      if (s.action === 'fill') await page.fill(s.selector, s.value ?? '', { timeout: 10000 });
      else if (s.action === 'click') await page.click(s.selector, { timeout: 10000 });
      else if (s.action === 'goto') await page.goto(s.value);
    }
  } catch (e) {
    const s = login.steps?.[n - 1];
    return `not logged in — nothing was checked: login step ${n}${s ? ` (${s.action} ${s.selector ?? s.value})` : ''} could not be done: ${String(e.message).split('\n')[0]}`;
  }
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  await page.locator(SHOWN_FIELD).first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  return await page.locator(SHOWN_FIELD).count() ? 'not logged in — nothing was checked: the login did not work, the sign-in form is still shown after its steps' : null;
}

export async function uiCheck({ url, outDir: out, viewports = DEFAULT_VIEWPORTS, login, waitFor, allowPassword = false, dataDir = getDataDir() }) {
  // Absolute, so that a report never joins the folder to the picture twice.
  const outDir = resolve(out);
  const { chromium } = runtimeRequire(dataDir, 'playwright');
  mkdirSync(outDir, { recursive: true });
  // An earlier run's pictures must not pass for this one's.
  for (const vp of viewports) rmSync(join(outDir, `${vp.name}.png`), { force: true });
  let browser;
  try {
    browser = await chromium.launch();
  } catch (e) {
    if (/Executable doesn't exist|playwright install/i.test(e.message)) throw new Error('the browser for UI checks is not installed: run node <plugin>/scripts/nqt.mjs doctor --install playwright (a one-time download of about a minute)');
    throw e;
  }
  const issues = [];
  const screenshots = [];
  let notChecked = null;
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    // Errors the screen hides from users: script errors and server calls that fail.
    const runtime = new Map();
    const note = (type, detail) => {
      if (!runtime.has(`${type}|${detail}`)) runtime.set(`${type}|${detail}`, { viewport: 'any', type, selector: '-', detail: detail.slice(0, 200) });
    };
    page.on('console', (m) => { if (m.type() === 'error') note('console-error', m.text()); });
    page.on('pageerror', (e) => note('page-error', e.message));
    page.on('response', (r) => { if (r.status() >= 400 && !/favicon\.ico$/.test(r.url())) note('failed-request', `${r.request().method()} ${r.url()} → ${r.status()}`); });
    page.on('requestfailed', (r) => note('failed-request', `${r.method()} ${r.url()} → ${r.failure()?.errorText ?? 'failed'}`));
    if (login) notChecked = await signIn(page, login);
    for (const vp of notChecked ? [] : viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(url, { waitUntil: 'load' });
      // Apps that poll never reach network idle; wait briefly, then measure anyway.
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      // The flag counts only after a login: without one it would open the sign-in form itself.
      notChecked = await notReached(page, url, allowPassword && Boolean(login));
      if (notChecked) break;
      if (waitFor) await page.waitForSelector(waitFor, { timeout: 10000 });
      const found = await page.evaluate(measure, vp.width < 600);
      for (const i of found) issues.push({ viewport: vp.name, ...i });
      const shot = join(outDir, `${vp.name}.png`);
      await page.screenshot({ path: shot, fullPage: true });
      screenshots.push(shot);
    }
    issues.unshift(...runtime.values());
  } finally {
    await browser.close();
  }
  if (notChecked) for (const shot of screenshots.splice(0)) rmSync(shot, { force: true });
  const report = notChecked ? { url, notChecked, screenshots } : { url, issues, screenshots };
  writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  return report;
}

export function summarizeUi(report) {
  if (report.notChecked) return [`ui-check ${report.url}: NOT CHECKED — ${report.notChecked}`];
  if (!report.issues.length) return [`ui-check ${report.url}: no measurable defects (screenshots: ${report.screenshots.length})`];
  const lines = [`ui-check ${report.url}: ${report.issues.length} issue(s)`];
  for (const i of report.issues.slice(0, 8)) lines.push(`  [${i.viewport}] ${i.type} ${i.selector} — ${i.detail}`);
  if (report.issues.length > 8) lines.push(`  … ${report.issues.length - 8} more in report.json`);
  return lines;
}
