// Design system: knowledge search, direction dealing, DESIGN.md + tokens, previews,
// and redesign preservation snapshots.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as yamlParse, stringify as yamlStringify } from '../lib/vendor/yaml.mjs';
import { tokenize } from '../lib/index.mjs';
import { scale, oklchHex, contrast, parseColor, rgbToHex } from './color.mjs';
import { FwError, exists, readText, atomicWrite, ensureDir } from '../lib/util.mjs';

const KB_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'knowledge');
let KB = null;

export function knowledge() {
  if (KB) return KB;
  const load = (f) => yamlParse(fs.readFileSync(path.join(KB_DIR, f), 'utf8'));
  KB = { directions: load('directions.yaml'), products: load('product-types.yaml'), pairings: load('type-pairings.yaml'), rules: load('ux-rules.yaml'), motion: load('motion.yaml'), three: load('three.yaml'), stacks: load('stacks.yaml') };
  return KB;
}

// BM25-lite across every knowledge domain.
export function search(query, { domain, limit = 8 } = {}) {
  const kb = knowledge();
  const docs = [];
  const push = (d, id, obj) => docs.push({ domain: d, id, obj, toks: tokenize(JSON.stringify(obj)) });
  if (!domain || domain === 'direction') for (const x of kb.directions) push('direction', x.id, x);
  if (!domain || domain === 'product') for (const x of kb.products) push('product', x.id, x);
  if (!domain || domain === 'pairing') for (const x of kb.pairings) push('pairing', x.id, x);
  if (!domain || domain === 'rule') for (const x of kb.rules) push('rule', x.id, x);
  if (!domain || domain === 'stack') for (const x of kb.stacks) push('stack', x.id, x);
  if (!domain || domain === 'motion') kb.motion.rules.forEach((r, i) => push('motion', `motion-${i + 1}`, { rule: r }));
  if (!domain || domain === '3d') kb.three['react-three-fiber'].rules.forEach((r, i) => push('3d', `r3f-${i + 1}`, { rule: r }));
  const q = tokenize(query);
  const N = docs.length;
  const df = new Map();
  for (const d of docs) for (const t of new Set(d.toks)) df.set(t, (df.get(t) || 0) + 1);
  const avg = docs.reduce((s, d) => s + d.toks.length, 0) / Math.max(1, N);
  const res = [];
  for (const d of docs) {
    let s = 0;
    for (const t of q) {
      const f = d.toks.filter((x) => x === t).length;
      if (!f) continue;
      const idf = Math.log(1 + (N - df.get(t) + 0.5) / (df.get(t) + 0.5));
      s += idf * ((f * 2.2) / (f + 1.2 * (0.25 + (0.75 * d.toks.length) / avg)));
    }
    if (d.id.includes(query.toLowerCase())) s += 5;
    if (s > 0) res.push({ domain: d.domain, id: d.id, score: Math.round(s * 100) / 100, item: d.obj });
  }
  return res.sort((a, b) => b.score - a.score).slice(0, limit);
}

// Deal three directions that fit the product, with reasons. Preferences can tilt the deal.
export function dealDirections({ product, brief = '', avoid = [], prefer = [], count = 3 } = {}) {
  const kb = knowledge();
  let p = kb.products.find((x) => x.id === product);
  if (!p && (product || brief)) p = search(`${product || ''} ${brief}`, { domain: 'product', limit: 1 })[0]?.item;
  const scores = new Map();
  for (const d of kb.directions) {
    let s = 0;
    const reasons = [];
    if (p) {
      const rank = (p.directions || []).indexOf(d.id);
      if (rank >= 0) {
        s += 10 - rank * 2;
        reasons.push(`recommended for ${p.name}`);
      }
      if ((d.fits || []).includes(p.id)) {
        s += 3;
        reasons.push('fits this product type');
      }
      if ((d.avoid || []).some((a) => p.id.includes(a) || a.includes(p.id))) {
        s -= 8;
        reasons.push('usually wrong for this product');
      }
      if (p.motion === 'none' && d.motion === 'expressive') s -= 3;
      if (p.density && d.density === p.density) {
        s += 2;
        reasons.push(`${p.density} density matches`);
      }
    }
    if (brief) {
      const bt = new Set(tokenize(brief));
      const overlap = tokenize(`${d.mood} ${d.name} ${(d.moves || []).join(' ')}`).filter((t) => bt.has(t)).length;
      if (overlap) {
        s += overlap * 1.5;
        reasons.push('matches the brief\'s words');
      }
    }
    if (avoid.includes(d.id)) s -= 50;
    if (prefer.includes(d.id)) {
      s += 6;
      reasons.push('matches recorded design preferences');
    }
    scores.set(d.id, { direction: d, score: s, reasons });
  }
  const ranked = [...scores.values()].sort((a, b) => b.score - a.score);
  // Diversity: avoid dealing three near-identical directions.
  const out = [];
  for (const r of ranked) {
    if (out.length >= count) break;
    if (out.some((o) => o.direction.density === r.direction.density && o.direction.motion === r.direction.motion && o.direction.shape.radius === r.direction.shape.radius)) continue;
    out.push(r);
  }
  for (const r of ranked) if (out.length < count && !out.includes(r)) out.push(r);
  return { product: p || null, options: out.map((o) => ({ id: o.direction.id, name: o.direction.name, mood: o.direction.mood, why: o.reasons, type: o.direction.type, palette: o.direction.palette.rule, moves: o.direction.moves, donts: o.direction.donts })) };
}

// Build tokens from a direction, optionally re-hued to a brand colour.
export function buildTokens({ direction, brandHue, product } = {}) {
  const kb = knowledge();
  const d = kb.directions.find((x) => x.id === direction);
  if (!d) throw new FwError('E_INPUT', `unknown direction "${direction}". Options: ${kb.directions.map((x) => x.id).join(', ')}`);
  const accentHue = brandHue ?? d.palette.accent.hue;
  const neutral = scale(d.palette.neutral.hue, Math.min(0.03, d.palette.neutral.chroma * 2));
  const accent = scale(accentHue, d.palette.accent.chroma);
  const dark = /^oklch\(0\.[0-3]/.test(d.palette.paper);
  const bg = d.palette.paper ? rgbToHex(parseColor(d.palette.paper)) : dark ? neutral[950].hex : neutral[50].hex;
  const fg = d.palette.ink ? rgbToHex(parseColor(d.palette.ink)) : dark ? neutral[50].hex : neutral[950].hex;
  let mutedStep = dark ? 300 : 600;
  while (contrast(neutral[mutedStep].hex, bg) < 4.5 && mutedStep < 900 && !dark) mutedStep += 100;
  while (contrast(neutral[mutedStep].hex, bg) < 4.5 && mutedStep > 100 && dark) mutedStep -= 100;
  let accentStep = dark ? 400 : 600;
  while (contrast(accent[accentStep].hex, bg) < 4.5 && accentStep < 950 && !dark) accentStep += 100;
  while (contrast(accent[accentStep].hex, bg) < 4.5 && accentStep > 100 && dark) accentStep -= 100;
  const onAccent = contrast('#ffffff', accent[accentStep].hex) >= 4.5 ? '#ffffff' : neutral[950].hex;
  const motion = kb.motion.tokens;
  const ratio = d.type.scale || 1.25;
  const sizes = {};
  const floors = { xs: 0.75, sm: 0.875 };
  ['xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl', '4xl'].forEach((k, i) => (sizes[k] = `${Math.max(floors[k] || 0, Math.round(Math.pow(ratio, i - 2) * 1000) / 1000)}rem`));
  return {
    meta: { direction: d.id, name: d.name, product: product || null, brandHue: accentHue, theme: dark ? 'dark' : 'light' },
    color: {
      bg, fg,
      surface: dark ? neutral[900].hex : '#ffffff',
      muted: neutral[mutedStep].hex,
      border: dark ? neutral[800].hex : neutral[200].hex,
      accent: accent[accentStep].hex,
      'accent-hover': accent[Math.min(950, accentStep + (dark ? -100 : 100))].hex,
      'on-accent': onAccent,
      success: oklchHex(dark ? 0.75 : 0.5, 0.13, 150),
      warning: oklchHex(dark ? 0.8 : 0.55, 0.13, 75),
      danger: oklchHex(dark ? 0.7 : 0.5, 0.17, 27),
      focus: accent[dark ? 300 : 500].hex,
      scales: { neutral: Object.fromEntries(Object.entries(neutral).map(([k, v]) => [k, v.hex])), accent: Object.fromEntries(Object.entries(accent).map(([k, v]) => [k, v.hex])) },
    },
    font: { display: d.type.display, text: d.type.text, ui: d.type.ui || d.type.text, mono: d.type.mono, scale: ratio, sizes, leading: { tight: 1.15, snug: 1.3, normal: 1.55 }, numerals: d.type.numerals || 'proportional' },
    space: { unit: '4px', scale: [0, 4, 8, 12, 16, 24, 32, 48, 64, 96], density: d.density },
    radius: { sm: d.shape.radius === '0px' ? '0px' : `${Math.max(2, parseInt(d.shape.radius, 10) / 2)}px`, md: d.shape.radius, lg: d.shape.radius === '0px' ? '0px' : `${parseInt(d.shape.radius, 10) * 1.5}px`, full: '9999px' },
    shadow: d.shape.shadow === 'none' ? { sm: 'none', md: 'none', lg: 'none' } : { sm: '0 1px 2px rgb(0 0 0 / 0.06)', md: '0 4px 12px rgb(0 0 0 / 0.08)', lg: '0 12px 32px rgb(0 0 0 / 0.12)' },
    motion: { level: d.motion, duration: motion.duration, easing: motion.easing, spring: motion.spring },
    z: { base: 0, raised: 10, dropdown: 20, sticky: 30, overlay: 40, modal: 50, toast: 60 },
    breakpoints: { sm: '640px', md: '768px', lg: '1024px', xl: '1280px' },
  };
}

export function tokensToCss(t) {
  const lines = [':root {'];
  for (const [k, v] of Object.entries(t.color)) if (typeof v === 'string') lines.push(`  --color-${k}: ${v};`);
  for (const [s, steps] of Object.entries(t.color.scales)) for (const [k, v] of Object.entries(steps)) lines.push(`  --${s}-${k}: ${v};`);
  lines.push(`  --font-display: "${t.font.display}", ui-serif, Georgia, serif;`.replace(/ui-serif, Georgia, serif/, /Sans|Grotesk|Mono|Geist|Hyperlegible|Manrope|Plex|Inter/.test(t.font.display) ? 'ui-sans-serif, system-ui, sans-serif' : 'ui-serif, Georgia, serif'));
  lines.push(`  --font-text: "${t.font.text}", ${/Serif|Literata|Garamond/.test(t.font.text) ? 'ui-serif, Georgia, serif' : 'ui-sans-serif, system-ui, sans-serif'};`);
  lines.push(`  --font-ui: "${t.font.ui}", ui-sans-serif, system-ui, sans-serif;`);
  lines.push(`  --font-mono: "${t.font.mono}", ui-monospace, SFMono-Regular, Menlo, monospace;`);
  for (const [k, v] of Object.entries(t.font.sizes)) lines.push(`  --text-${k}: ${v};`);
  for (const [k, v] of Object.entries(t.font.leading)) lines.push(`  --leading-${k}: ${v};`);
  t.space.scale.forEach((v, i) => lines.push(`  --space-${i}: ${v}px;`));
  for (const [k, v] of Object.entries(t.radius)) lines.push(`  --radius-${k}: ${v};`);
  for (const [k, v] of Object.entries(t.shadow)) lines.push(`  --shadow-${k}: ${v};`);
  for (const [k, v] of Object.entries(t.motion.duration)) lines.push(`  --duration-${k}: ${v};`);
  for (const [k, v] of Object.entries(t.motion.easing)) lines.push(`  --ease-${k}: ${v};`);
  for (const [k, v] of Object.entries(t.z)) lines.push(`  --z-${k}: ${v};`);
  lines.push('}', '', '@media (prefers-reduced-motion: reduce) {', '  *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; scroll-behavior: auto !important; }', '}', '', ':focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }', '');
  return lines.join('\n');
}

// W3C Design Tokens Community Group format.
export function tokensToDtcg(t) {
  const out = { $description: `fw design tokens · ${t.meta.name}`, color: {}, font: { family: {}, size: {} }, space: {}, radius: {}, shadow: {}, duration: {}, easing: {} };
  for (const [k, v] of Object.entries(t.color)) if (typeof v === 'string') out.color[k] = { $type: 'color', $value: v };
  for (const [s, steps] of Object.entries(t.color.scales)) out.color[s] = Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, { $type: 'color', $value: v }]));
  for (const k of ['display', 'text', 'ui', 'mono']) out.font.family[k] = { $type: 'fontFamily', $value: t.font[k] };
  for (const [k, v] of Object.entries(t.font.sizes)) out.font.size[k] = { $type: 'dimension', $value: v };
  t.space.scale.forEach((v, i) => (out.space[i] = { $type: 'dimension', $value: `${v}px` }));
  for (const [k, v] of Object.entries(t.radius)) out.radius[k] = { $type: 'dimension', $value: v };
  for (const [k, v] of Object.entries(t.shadow)) out.shadow[k] = { $type: 'shadow', $value: v };
  for (const [k, v] of Object.entries(t.motion.duration)) out.duration[k] = { $type: 'duration', $value: v };
  for (const [k, v] of Object.entries(t.motion.easing)) out.easing[k] = { $type: 'cubicBezier', $value: v.match(/[\d.]+/g).map(Number) };
  return out;
}

// DESIGN.md: the brand contract agents read. Compatible with the common
// nine-section DESIGN.md layout, plus the framework front-matter holding the tokens.
export function renderDesignMd(t, { productName = 'This product', audience = '', job = '', principles = [] } = {}) {
  const kb = knowledge();
  const d = kb.directions.find((x) => x.id === t.meta.direction);
  const c = t.color;
  const ratio = (a, b) => `${contrast(a, b)}:1`;
  const fm = yamlStringify({ fw: { design: 1, direction: d.id, brandHue: t.meta.brandHue, theme: t.meta.theme }, tokens: { color: Object.fromEntries(Object.entries(c).filter(([, v]) => typeof v === 'string')), font: { display: t.font.display, text: t.font.text, ui: t.font.ui, mono: t.font.mono, scale: t.font.scale }, radius: t.radius, motion: t.motion.level } }, { lineWidth: 0 });
  return `---
${fm.trim()}
---

# ${productName} — Design

> The contract for how ${productName} looks, moves and reads. Agents: read this before any UI work; tokens live in \`design/tokens.css\` (generated by \`fw design tokens\`). Change the front-matter, not the generated files.

## 1. Visual theme and atmosphere

${d.name}: ${d.mood}.${job ? ` The interface exists so that ${audience || 'people'} can ${job}.` : ''} Density is **${t.space.density}**, motion is **${t.motion.level}**.

Principles:
${(principles.length ? principles : ['Structure follows the job: the primary task is visible without scrolling.', 'Real content only: no invented numbers, quotes or logos.', 'One accent colour, used for the primary action and links.']).map((p) => `- ${p}`).join('\n')}

## 2. Colour palette and roles

| Role | Token | Value | Notes |
|---|---|---|---|
| Background | --color-bg | ${c.bg} | page background |
| Text | --color-fg | ${c.fg} | ${ratio(c.fg, c.bg)} on background |
| Surface | --color-surface | ${c.surface} | cards, panels |
| Muted text | --color-muted | ${c.muted} | ${ratio(c.muted, c.bg)} on background |
| Border | --color-border | ${c.border} | dividers, inputs |
| Accent | --color-accent | ${c.accent} | primary action, links (${ratio(c.accent, c.bg)} on background) |
| On accent | --color-on-accent | ${c['on-accent']} | text on accent (${ratio(c['on-accent'], c.accent)}) |
| Success / Warning / Danger | --color-success, --color-warning, --color-danger | ${c.success} / ${c.warning} / ${c.danger} | always paired with an icon or text |
| Focus | --color-focus | ${c.focus} | 2px outline, 2px offset |

Rule: ${d.palette.rule}.

## 3. Typography

Families: display **${t.font.display}**, text **${t.font.text}**, interface **${t.font.ui}**, code **${t.font.mono}** (all open-licensed; self-host or load with font-display: swap).

| Step | Token | Size | Use |
|---|---|---|---|
| 4xl | --text-4xl | ${t.font.sizes['4xl']} | page title |
| 3xl | --text-3xl | ${t.font.sizes['3xl']} | section title |
| 2xl | --text-2xl | ${t.font.sizes['2xl']} | subsection |
| xl | --text-xl | ${t.font.sizes.xl} | lead paragraph |
| lg | --text-lg | ${t.font.sizes.lg} | emphasis |
| base | --text-base | ${t.font.sizes.base} | body (at least 16px on mobile) |
| sm | --text-sm | ${t.font.sizes.sm} | secondary |
| xs | --text-xs | ${t.font.sizes.xs} | captions, never essential content |

Line height: headings ${t.font.leading.tight}, body ${t.font.leading.normal}. Measure 60–72ch. Numerals: ${t.font.numerals}.

## 4. Component stylings

- **Button (primary)**: accent background, on-accent text, radius ${t.radius.md}, min height 40px (44px on touch), states: hover (accent-hover), active (pressed 1px down or darker), focus-visible ring, disabled (40% opacity, no pointer), loading (spinner + keep width).
- **Button (secondary)**: surface background, 1px border, fg text.
- **Input**: 1px border, radius ${t.radius.sm}, visible label above, help text below, error text in danger with an icon, focus ring.
- **Card**: surface, ${t.shadow.md === 'none' ? '1px border' : 'shadow-sm'}, radius ${t.radius.lg}; never nest cards.
- **Navigation**: current page marked with more than colour (weight, underline or indicator).
- **Empty, loading, error states**: designed per view with real copy; skeletons after 300ms.

## 5. Layout principles

4px base unit; spacing scale ${t.space.scale.join(' / ')}px. Grid: 4 columns on phones, 8 on tablets, 12 on desktop with 16–24px gutters. Whitespace separates groups before borders do. Density: ${t.space.density}.

## 6. Depth and elevation

Shadows: ${t.shadow.md === 'none' ? 'none — use borders and surface colour for hierarchy' : `sm ${t.shadow.sm}; md ${t.shadow.md}; lg ${t.shadow.lg}`}. Elevation order: base < raised (10) < dropdown (20) < sticky (30) < overlay (40) < modal (50) < toast (60).

## 7. Do's and don'ts

Do:
${(d.moves || []).map((m) => `- ${m}`).join('\n')}

Don't:
${(d.donts || []).map((m) => `- ${m}`).join('\n')}
- purple-to-blue gradients, gradient headline text, emoji as icons, cards in cards, an uppercase label above every heading (unless justified here)
- invented testimonials, customer logos, statistics or prices

## 8. Responsive behaviour

Breakpoints sm 640, md 768, lg 1024, xl 1280. Verify at 360, 390, 768, 1024, 1280 and 1440px: no horizontal scroll, primary action visible in the first viewport, touch targets at least 44px on phones, navigation collapses without hiding core tasks.

## 9. Motion

Level: **${t.motion.level}**. Durations ${Object.entries(t.motion.duration).map(([k, v]) => `${k} ${v}`).join(', ')}; easing standard \`${t.motion.easing.standard}\`. Animate transform and opacity only; exits faster than entrances; everything has a reduced-motion version.

## 10. Agent prompt guide

When building UI for ${productName}: use the tokens above (never raw hex), the ${t.font.display}/${t.font.text} pairing, ${t.space.density} density and ${t.motion.level} motion; build from the page's job, hero and primary flow first; use only real content; then run \`fw design check\` and fix every floor finding before calling it done.
`;
}

export function parseDesignMd(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  return yamlParse(m[1]);
}

export function writeDesignSystem(root, tokens, opts = {}) {
  const designMd = path.join(root, opts.file || 'DESIGN.md');
  if (exists(designMd) && !opts.force) throw new FwError('E_EXISTS', `${designMd} exists; pass --force to replace it, or edit its front-matter and run fw design tokens`);
  atomicWrite(designMd, renderDesignMd(tokens, opts));
  return writeTokenFiles(root, tokens);
}

export function writeTokenFiles(root, tokens) {
  const dir = path.join(root, 'design');
  ensureDir(dir);
  atomicWrite(path.join(dir, 'tokens.css'), `/* Generated by fw from DESIGN.md. Do not edit; change DESIGN.md and run: fw design tokens */\n${tokensToCss(tokens)}`);
  atomicWrite(path.join(dir, 'tokens.json'), JSON.stringify(tokensToDtcg(tokens), null, 2) + '\n');
  atomicWrite(path.join(dir, 'preview.html'), previewHtml(tokens));
  return { files: ['DESIGN.md', 'design/tokens.css', 'design/tokens.json', 'design/preview.html'] };
}

export function regenerateFromDesignMd(root, file = 'DESIGN.md') {
  const f = path.join(root, file);
  if (!exists(f)) throw new FwError('E_NOT_FOUND', `${file} not found; create it with fw design system --direction <id>`);
  const fm = parseDesignMd(readText(f));
  if (!fm?.fw?.direction) throw new FwError('E_FORMAT', `${file} has no fw front-matter (fw.direction); tokens cannot be generated from it. Add it, or keep tokens by hand.`);
  const t = buildTokens({ direction: fm.fw.direction, brandHue: fm.fw.brandHue });
  if (fm.tokens?.color) Object.assign(t.color, fm.tokens.color);
  if (fm.tokens?.font) Object.assign(t.font, fm.tokens.font);
  if (fm.tokens?.radius) Object.assign(t.radius, fm.tokens.radius);
  return writeTokenFiles(root, t);
}

function previewHtml(t) {
  const c = t.color;
  const sw = Object.entries(c).filter(([, v]) => typeof v === 'string').map(([k, v]) => `<div class="sw"><span style="background:${v}"></span><b>${k}</b><code>${v}</code></div>`).join('');
  const scales = Object.entries(c.scales).map(([n, s]) => `<div class="row">${Object.entries(s).map(([k, v]) => `<div class="step" style="background:${v};color:${contrast('#fff', v) > 4.5 ? '#fff' : '#000'}">${n} ${k}</div>`).join('')}</div>`).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Design preview · ${t.meta.name}</title><link rel="stylesheet" href="tokens.css"><style>
body{margin:0;background:var(--color-bg);color:var(--color-fg);font-family:var(--font-text);line-height:var(--leading-normal)}main{max-width:1100px;margin:0 auto;padding:var(--space-7) var(--space-5)}
h1,h2{font-family:var(--font-display);line-height:var(--leading-tight)}h1{font-size:var(--text-4xl)}h2{font-size:var(--text-2xl);margin-top:var(--space-8)}
.sws{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:var(--space-4)}.sw{display:grid;grid-template-columns:40px 1fr;gap:2px 10px;align-items:center}.sw span{grid-row:span 2;width:40px;height:40px;border-radius:var(--radius-sm);border:1px solid var(--color-border)}.sw code{font-family:var(--font-mono);font-size:var(--text-sm);color:var(--color-muted)}
.row{display:flex;flex-wrap:wrap;margin:6px 0}.step{flex:1 0 80px;padding:10px 6px;font:12px var(--font-mono)}
button{font:600 var(--text-base) var(--font-ui);min-height:44px;padding:0 var(--space-5);border-radius:var(--radius-md);border:1px solid var(--color-border);background:var(--color-surface);color:var(--color-fg);cursor:pointer;transition:background-color var(--duration-quick) var(--ease-standard)}button.primary{background:var(--color-accent);color:var(--color-on-accent);border-color:transparent}button.primary:hover{background:var(--color-accent-hover)}
.card{background:var(--color-surface);border:1px solid var(--color-border);border-radius:var(--radius-lg);box-shadow:var(--shadow-sm);padding:var(--space-5);max-width:360px}label{display:block;font:600 var(--text-sm) var(--font-ui);margin-bottom:6px}input{font:var(--text-base) var(--font-ui);width:100%;box-sizing:border-box;min-height:44px;padding:0 12px;border:1px solid var(--color-border);border-radius:var(--radius-sm);background:var(--color-bg);color:var(--color-fg)}
.muted{color:var(--color-muted)}.type p{margin:4px 0}
</style></head><body><main>
<h1>${t.meta.name} tokens</h1><p class="muted">Direction ${t.meta.direction} · ${t.meta.theme} theme · generated by fw. Check contrast ratios in DESIGN.md.</p>
<h2>Roles</h2><div class="sws">${sw}</div>
<h2>Scales</h2>${scales}
<h2>Type</h2><div class="type">${Object.entries(t.font.sizes).reverse().map(([k, v]) => `<p style="font-size:${v};font-family:${['4xl', '3xl', '2xl'].includes(k) ? 'var(--font-display)' : 'var(--font-text)'}">${k} · The quick brown fox jumps over the lazy dog</p>`).join('')}<p style="font-family:var(--font-mono)">mono · const answer = 42;</p></div>
<h2>Components</h2><p><button class="primary">Save changes</button> <button>Cancel</button></p>
<div class="card"><label for="email">Email address</label><input id="email" type="email" autocomplete="email"><p class="muted" style="font-size:var(--text-sm)">We only use it for receipts.</p></div>
</main></body></html>
`;
}

// Redesign preservation: record what must survive (links, fields, handlers,
// headings, ids) and compare after the change.
export function structureOf(text) {
  const grab = (rx, i = 1) => [...new Set([...text.matchAll(rx)].map((m) => m[i].trim()).filter(Boolean))].sort();
  return {
    links: grab(/\bhref\s*=\s*["']([^"'#][^"']*)["']/g),
    fields: grab(/<(?:input|select|textarea)[^>]*\bname\s*=\s*["']([^"']+)["']/g),
    handlers: grab(/\b(on[A-Z]\w+|on[a-z]+)\s*=\s*[{"']/g),
    headings: grab(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/g).map((h) => h.replace(/<[^>]+>|\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean),
    ids: grab(/\bid\s*=\s*["']([^"']+)["']/g),
    forms: grab(/<form[^>]*\baction\s*=\s*["']([^"']+)["']/g),
  };
}

export function compareStructure(before, after) {
  const missing = {};
  for (const k of Object.keys(before)) {
    const gone = before[k].filter((x) => !after[k]?.includes(x));
    if (gone.length) missing[k] = gone;
  }
  return { kept: !Object.keys(missing).length, missing };
}
