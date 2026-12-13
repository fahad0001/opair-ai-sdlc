// Rendered checks at several widths, using Playwright or Puppeteer when installed
// (optional peer dependency). Without a browser the static lint still runs.
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { ensureDir, exists } from '../lib/util.mjs';

const CHROME_PATHS = [
  process.env.FW_CHROME,
  process.env.PUPPETEER_EXECUTABLE_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

// Find Playwright or Puppeteer next to the engine or in the project being checked.
async function importFrom(mod, root) {
  try {
    return await import(mod);
  } catch {
    const req = createRequire(path.join(root, 'package.json'));
    return import(pathToFileURL(req.resolve(mod)).href);
  }
}

async function loadBrowser(root) {
  for (const mod of ['playwright', 'playwright-core', 'puppeteer', 'puppeteer-core']) {
    try {
      const m = await importFrom(mod, root);
      if (mod.startsWith('playwright')) return { kind: 'playwright', launch: () => (m.chromium || m.default.chromium).launch() };
      const exe = CHROME_PATHS.find((p) => exists(p));
      return { kind: 'puppeteer', launch: () => (m.default || m).launch({ headless: true, ...(mod === 'puppeteer-core' || exe ? { executablePath: exe } : {}), args: process.platform === 'linux' ? ['--no-sandbox'] : [] }) };
    } catch {
      /* try the next */
    }
  }
  return null;
}

const PROBE = () => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const out = { overflow: document.documentElement.scrollWidth > vw + 1, smallTargets: [], lowContrast: [], heroFits: null, missingAlt: 0, focusVisible: null };
  const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; const a = rgb(c); if (a.length >= 3 && (a[3] === undefined || a[3] > 0.5)) return a; } return [255, 255, 255]; };
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  for (const el of document.querySelectorAll('a, button, input, select, textarea, [role=button], [onclick]')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if ((r.width < 24 || r.height < 24) && !(el.tagName === 'A' && getComputedStyle(el).display === 'inline')) out.smallTargets.push(`${el.tagName.toLowerCase()} "${(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  let n = 0;
  for (const el of document.querySelectorAll('p, span, a, li, h1, h2, h3, h4, label, button, td, th, small')) {
    if (n++ > 400 || !visible(el) || !el.innerText?.trim()) continue;
    const s = getComputedStyle(el);
    const fg = rgb(s.color);
    const bg = bgOf(el);
    const L1 = lum(fg); const L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const px = parseFloat(s.fontSize);
    const need = px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
    if (ratio < need) out.lowContrast.push(`${el.tagName.toLowerCase()} "${el.innerText.trim().slice(0, 30)}" ${ratio.toFixed(2)}:1`);
  }
  const h1 = document.querySelector('h1');
  const cta = document.querySelector('main a[class*=button], main button, header a[class*=button], a.btn, .btn, [data-primary]');
  if (h1) out.heroFits = h1.getBoundingClientRect().top < vh && (!cta || cta.getBoundingClientRect().bottom <= vh);
  out.missingAlt = document.querySelectorAll('img:not([alt])').length;
  return out;
};

export async function renderCheck(target, { widths = [360, 390, 768, 1024, 1280, 1440], outDir, root = process.cwd() } = {}) {
  const b = await loadBrowser(root);
  if (!b) return { skipped: true, reason: 'no browser automation installed (npm i -D playwright && npx playwright install chromium)' };
  const url = /^https?:/.test(target) ? target : pathToFileURL(path.resolve(root, target)).href;
  if (!/^https?:/.test(target) && !exists(path.resolve(root, target))) return { skipped: true, reason: `${target} not found` };
  const browser = await b.launch();
  const results = [];
  try {
    for (const w of widths) {
      const page = await browser.newPage();
      if (b.kind === 'playwright') await page.setViewportSize({ width: w, height: Math.round(w < 768 ? w * 2.1 : w * 0.62) });
      else await page.setViewport({ width: w, height: Math.round(w < 768 ? w * 2.1 : w * 0.62) });
      await page.goto(url, { waitUntil: b.kind === 'playwright' ? 'networkidle' : 'networkidle2', timeout: 30000 }).catch(() => {});
      const probe = await page.evaluate(PROBE);
      let shot;
      if (outDir) {
        ensureDir(outDir);
        shot = path.join(outDir, `render-${w}.png`);
        await page.screenshot({ path: shot, fullPage: false });
      }
      results.push({ width: w, ...probe, smallTargets: probe.smallTargets.slice(0, 10), lowContrast: probe.lowContrast.slice(0, 10), screenshot: shot });
      await page.close();
    }
  } finally {
    await browser.close();
  }
  const problems = results.flatMap((r) => [r.overflow && `${r.width}px: horizontal overflow`, r.lowContrast.length && `${r.width}px: ${r.lowContrast.length} low-contrast text`, r.width < 768 && r.smallTargets.length && `${r.width}px: ${r.smallTargets.length} small touch targets`, r.heroFits === false && `${r.width}px: heading or primary action below the first viewport`, r.missingAlt && `${r.width}px: ${r.missingAlt} images without alt`].filter(Boolean));
  return { url, results, problems, passed: !problems.some((p) => /overflow|low-contrast|alt/.test(p)) };
}
