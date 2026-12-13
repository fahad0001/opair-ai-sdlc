// Deterministic design lint for HTML, CSS, JSX/TSX, Vue, Svelte and Astro.
// No model, no network. Rules come in three tiers (see knowledge/ux-rules.yaml):
// floor (never ship), reflex (allowed with a stated reason), finish (advice).
//
// Justify a reflex finding in the file:   /* fw-design-ok ai-gradient: brand guideline v3 */
// or project-wide in project/design-ignore.yaml:
//   - { rule: ai-gradient, files: ["src/brand/**"], reason: "brand guideline v3" }
import fs from 'node:fs';
import path from 'node:path';
import { parse as yamlParse } from '../lib/vendor/yaml.mjs';
import { contrast, parseColor, hueOf } from './color.mjs';
import { listFiles, matchAny, toPosix, exists, readText } from '../lib/util.mjs';

const UI_FILE = /\.(?:html?|css|scss|less|[cm]?jsx|tsx|vue|svelte|astro)$/i;
const MARKUP_FILE = /\.(?:html?|[cm]?jsx|tsx|vue|svelte|astro)$/i;
const STYLE_FILE = /\.(?:css|scss|less)$/i;

export const RULES = {
  contrast: { tier: 'floor', title: 'Text contrast below WCAG AA', fix: 'Darken the text or lighten the background until body text reaches 4.5:1 (large text 3:1).' },
  'outline-none': { tier: 'floor', title: 'Focus outline removed without replacement', fix: 'Keep a visible :focus-visible style (outline or ring) whenever you remove the default outline.' },
  'img-alt': { tier: 'floor', title: 'Image without alt attribute', fix: 'Describe the image purpose in alt; use alt="" for decorative images.' },
  'input-label': { tier: 'floor', title: 'Form control without a label', fix: 'Add a <label for>, wrap the input in a label, or use aria-label / aria-labelledby. Placeholder is not a label.' },
  'icon-button-name': { tier: 'floor', title: 'Icon-only button without an accessible name', fix: 'Add aria-label (or visually hidden text) describing the action.' },
  'viewport-zoom': { tier: 'floor', title: 'Pinch zoom disabled', fix: 'Remove user-scalable=no and maximum-scale=1 from the viewport meta tag.' },
  'reduced-motion': { tier: 'floor', title: 'Animation without a reduced-motion alternative', fix: 'Add @media (prefers-reduced-motion: reduce) rules, motion-safe:/motion-reduce: variants, or MotionConfig reducedMotion="user".' },
  'html-lang': { tier: 'floor', title: 'Document language not declared', fix: 'Add lang="…" to the <html> element.' },
  'click-non-interactive': { tier: 'floor', title: 'Click handler on a non-interactive element', fix: 'Use a <button> (or <a> for navigation). If you must, add role, tabIndex=0 and key handlers.' },
  'tabindex-positive': { tier: 'floor', title: 'Positive tabindex', fix: 'Use tabindex 0 or -1 and fix the DOM order instead.' },
  'autoplay-audio': { tier: 'floor', title: 'Media autoplays with sound', fix: 'Add muted (and playsinline) or remove autoplay.' },
  'invented-claims': { tier: 'floor', justifiable: true, title: 'Unverified claim (customers, ratings, awards, statistics)', fix: 'Use a real, sourced claim and note the source (fw-design-ok invented-claims: <source>), or remove it.' },
  'fake-submit': { tier: 'floor', title: 'Form shows success without sending anything', fix: 'Submit to a real endpoint or action, handle errors, and only then show success.' },
  'overflow-vw': { tier: 'floor', title: 'Likely horizontal overflow on phones', fix: 'Use width:100% (not 100vw) and avoid fixed min-widths wider than 360px.' },
  'tiny-targets': { tier: 'floor', title: 'Touch target smaller than 24px', fix: 'Give interactive elements at least 24x24px (44px for primary mobile actions).' },
  'tiny-text': { tier: 'floor', title: 'Text smaller than 12px', fix: 'Use at least 12px for any text and 16px for body text on mobile.' },
  'dead-link': { tier: 'floor', title: 'Link that goes nowhere', fix: 'Link to a real destination, or use a <button> for actions.' },
  'canvas-alt': { tier: 'floor', title: 'Canvas or 3D scene without a text alternative', fix: 'Add role="img" and aria-label (or fallback content), and provide the information as text nearby.' },
  'ai-gradient': { tier: 'reflex', title: 'Purple-to-blue gradient (the default AI look)', fix: 'Derive colour from the brand and the product type; a flat accent usually reads stronger.' },
  'gradient-text': { tier: 'reflex', title: 'Gradient-filled text', fix: 'Use solid text colour; let size and weight carry emphasis.' },
  'default-font-only': { tier: 'reflex', title: 'Only a default sans for everything', fix: 'Pick a pairing that fits the direction (see fw design directions) and build a type scale.' },
  'emoji-icons': { tier: 'reflex', title: 'Emoji used as interface icons', fix: 'Use an icon set (SVG) consistent in stroke and size, with accessible names where needed.' },
  'eyebrow-labels': { tier: 'reflex', title: 'Uppercase label above every heading', fix: 'Keep eyebrows for the rare case they add information; let headings stand alone.' },
  'highlight-word': { tier: 'reflex', title: 'Coloured word inside headlines', fix: 'Write a headline that does not need a highlighted word.' },
  'icon-tiles': { tier: 'reflex', title: 'Icon tile above every card heading', fix: 'Drop the tiles or use real imagery, numbers or examples that carry information.' },
  'nested-cards': { tier: 'reflex', title: 'Card inside a card', fix: 'Flatten: use spacing, dividers or headings for grouping inside a card.' },
  'glass-everywhere': { tier: 'reflex', title: 'Backdrop blur on many surfaces', fix: 'Reserve translucency for one layer over a real backdrop; provide a solid fallback.' },
  'grey-on-colour': { tier: 'reflex', title: 'Grey text on a coloured background', fix: 'Use a light or dark tint of the background hue for secondary text.' },
  'centred-long-text': { tier: 'reflex', title: 'Long centre-aligned paragraph', fix: 'Left-align (start-align) text longer than two lines.' },
  'generic-copy': { tier: 'reflex', title: 'Generic marketing phrases', fix: 'Say what happens next and what the user gets, in the product\'s own words.' },
  'placeholder-content': { tier: 'reflex', title: 'Placeholder content (stock photos, lorem ipsum, sample names)', fix: 'Use real material, or mark placeholders clearly and track them as tasks.' },
  'font-families': { tier: 'reflex', title: 'Too many type families', fix: 'Use at most two families plus a monospace.' },
  'font-sizes': { tier: 'reflex', title: 'No type scale (many distinct sizes)', fix: 'Define a scale (for example 12/14/16/20/24/32/40) as tokens and use only those.' },
  'hardcoded-colours': { tier: 'reflex', title: 'Hard-coded colours despite design tokens', fix: 'Use the tokens from DESIGN.md (CSS variables).' },
  'cursor-pointer': { tier: 'finish', title: 'Clickable element without pointer cursor', fix: 'Add cursor:pointer (or use a button, which you should style).' },
  'transition-all': { tier: 'finish', title: 'transition: all', fix: 'Transition named properties only (transform, opacity, colour).' },
  'layout-animation': { tier: 'finish', title: 'Animating layout properties', fix: 'Animate transform and opacity instead of width, height, top, left or margin.' },
  'img-dimensions': { tier: 'finish', title: 'Image without dimensions', fix: 'Set width and height (or aspect-ratio) to prevent layout shift.' },
  'font-display': { tier: 'finish', title: '@font-face without font-display', fix: 'Add font-display: swap (or optional).' },
  important: { tier: 'finish', title: 'Many !important declarations', fix: 'Fix specificity instead.' },
  'z-index': { tier: 'finish', title: 'Arbitrary large z-index', fix: 'Use a small z-index scale from tokens (for example 10, 20, 30, 40, 50).' },
  'line-length': { tier: 'finish', title: 'Text measure too wide', fix: 'Limit text containers to about 65ch.' },
};

const GENERIC = ['get started', 'learn more', 'unlock', 'supercharge', 'revolutioni', 'seamless', 'elevate your', 'empower', 'next-gen', 'cutting-edge', 'game-changer', 'game changer', 'all-in-one', 'effortless', 'take it to the next level', 'harness the power', 'transform your'];
const PLACEHOLDER = [/lorem ipsum/i, /images\.unsplash\.com|source\.unsplash/i, /placehold\.co|via\.placeholder|placekitten|picsum\.photos/i, /randomuser\.me/i, /\b(?:John|Jane) Doe\b/, /\bAcme (?:Inc|Corp)\b/];
const CLAIMS = [/\b\d{1,3}(?:[,.]\d{3})+\+?\s+(?:happy|satisfied|active|loyal)?\s*(?:customers|users|clients|teams|developers|companies)\b/i, /\btrusted by (?:over |more than )?\d[\d,.]*\+?\s*\w*/i, /\b[45][.,]\d\s*(?:★|\/\s*5|out of 5|stars?)\b/i, /\b(?:award[- ]winning|#1 rated|number one rated)\b/i, /\b\d{2,3}%\s+(?:faster|more|less|fewer|increase|reduction|of (?:teams|users|customers))\b/i];
const EMOJI = /\p{Extended_Pictographic}/u;

function lineOf(text, index) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{([^}]*)\\})`, 'i'));
  return m ? m[1] ?? m[2] ?? m[3] ?? '' : null;
}
function hasAttr(tag, name) {
  return new RegExp(`\\s${name}(?:\\s*=|[\\s/>])`, 'i').test(tag);
}
function classes(tag) {
  return attr(tag, 'class') ?? attr(tag, 'className') ?? '';
}

// CSS blocks (selector + declarations), including <style> contents of markup files.
function cssBlocks(text) {
  const blocks = [];
  const rx = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = rx.exec(text))) blocks.push({ selector: m[1].trim(), body: m[2], index: m.index });
  return blocks;
}
function decl(body, prop) {
  const m = body.match(new RegExp(`(?:^|;|\\s)${prop}\\s*:\\s*([^;]+)`, 'i'));
  return m ? m[1].trim() : null;
}

function styleText(file, text) {
  if (STYLE_FILE.test(file)) return text;
  return [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');
}

function tagsOf(text) {
  const out = [];
  const rx = /<\/?([A-Za-z][\w.:-]*)((?:[^>"'{}]|"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\})*?)(\/?)>/g;
  let m;
  while ((m = rx.exec(text))) out.push({ name: m[1], raw: m[0], close: m[0].startsWith('</'), self: m[3] === '/' || /^(?:img|input|br|hr|meta|link|source|area|col|embed|wbr|track|param)$/i.test(m[1]), index: m.index, end: m.index + m[0].length });
  return out;
}

export function lintText(file, text, ctx = {}) {
  const f = [];
  const add = (rule, index, message, extra = {}) => f.push({ rule, tier: RULES[rule].tier, title: RULES[rule].title, file, line: index >= 0 ? lineOf(text, index) : 1, message: message || RULES[rule].title, fix: RULES[rule].fix, ...extra });
  const isMarkup = MARKUP_FILE.test(file);
  const css = styleText(file, text);
  const cssOffset = STYLE_FILE.test(file) ? 0 : Math.max(0, text.indexOf(css.slice(0, 40)));
  const blocks = cssBlocks(css);

  // ---- CSS rules ----
  for (const b of blocks) {
    const at = cssOffset + b.index;
    const color = decl(b.body, 'color');
    const bg = decl(b.body, 'background-color') || (decl(b.body, 'background') || '').match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)|oklch\([^)]*\)|\b(?:white|black)\b/i)?.[0];
    if (color && bg && parseColor(color) && parseColor(bg)) {
      const ratio = contrast(color, bg);
      const fs_ = decl(b.body, 'font-size');
      const px = fs_ ? (fs_.endsWith('rem') ? parseFloat(fs_) * 16 : parseFloat(fs_)) : 16;
      const bold = /bold|[6-9]00/.test(decl(b.body, 'font-weight') || '');
      const need = px >= 24 || (bold && px >= 18.66) ? 3 : 4.5;
      if (ratio !== null && ratio < need) add('contrast', at, `${b.selector}: ${color} on ${bg} is ${ratio}:1 (needs ${need}:1)`);
      const h = hueOf(bg);
      const t = hueOf(color);
      if (h?.sat > 0.35 && t && t.sat < 0.08 && parseColor(color).r > 80 && parseColor(color).r < 200) add('grey-on-colour', at, `${b.selector}: grey text on a saturated background`);
    }
    const outline = decl(b.body, 'outline');
    if (outline && /^(?:none|0)\b/.test(outline) && !/focus-visible/.test(css) && !/box-shadow/.test(b.body)) add('outline-none', at, `${b.selector} removes the outline and the file defines no :focus-visible style`);
    const fsz = decl(b.body, 'font-size');
    if (fsz) {
      const px = fsz.endsWith('rem') || fsz.endsWith('em') ? parseFloat(fsz) * 16 : fsz.endsWith('px') ? parseFloat(fsz) : null;
      if (px !== null && px < 12) add('tiny-text', at, `${b.selector}: font-size ${fsz}`);
    }
    const w = decl(b.body, 'width');
    if (w && /^100vw/.test(w) && !/fixed|absolute/.test(decl(b.body, 'position') || '')) add('overflow-vw', at, `${b.selector}: width 100vw includes the scrollbar and overflows`);
    const minw = decl(b.body, 'min-width');
    if (minw && parseFloat(minw) > 400 && minw.endsWith('px') && !/@media/.test(b.selector)) add('overflow-vw', at, `${b.selector}: min-width ${minw}`);
    if (/\b(?:button|\.btn|\[role=["']?button|\.icon-button|a\b)/.test(b.selector)) {
      const h = decl(b.body, 'height') || decl(b.body, 'min-height');
      if (h && h.endsWith('px') && parseFloat(h) < 24) add('tiny-targets', at, `${b.selector}: height ${h}`);
    }
    const tr = decl(b.body, 'transition');
    if (tr && /\ball\b/.test(tr)) add('transition-all', at, `${b.selector}: transition: ${tr}`);
    if (tr && /\b(?:width|height|top|left|right|bottom|margin[\w-]*)\b/.test(tr)) add('layout-animation', at, `${b.selector}: transition on layout properties`);
    const z = decl(b.body, 'z-index');
    if (z && parseInt(z, 10) >= 1000) add('z-index', at, `${b.selector}: z-index ${z}`);
    if (/^@font-face/.test(b.selector) && !decl(b.body, 'font-display')) add('font-display', at);
    const bgi = decl(b.body, 'background-image') || decl(b.body, 'background') || '';
    if (/gradient\(/i.test(bgi) && isAiGradient(bgi)) add('ai-gradient', at, `${b.selector}: ${bgi.slice(0, 80)}`);
    if (/background-clip\s*:\s*text/i.test(b.body) && /gradient/i.test(b.body)) add('gradient-text', at, `${b.selector}: gradient text`);
    const mw = decl(b.body, 'max-width');
    if (mw && /^(?:p|article|\.prose|main|\.content)\b/.test(b.selector) && ((mw.endsWith('px') && parseFloat(mw) > 900) || (mw.endsWith('ch') && parseFloat(mw) > 90))) add('line-length', at, `${b.selector}: max-width ${mw}`);
  }
  for (const m of css.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)) if (/\b(?:width|height|top|left|margin)\s*:/.test(m[1])) add('layout-animation', cssOffset + m.index, 'keyframes animate layout properties');
  const importants = (css.match(/!important/g) || []).length;
  if (importants > 3) add('important', cssOffset, `${importants} !important declarations`);
  const blurs = (text.match(/backdrop-filter\s*:|backdrop-blur/g) || []).length;
  if (blurs >= 4) add('glass-everywhere', text.search(/backdrop-filter|backdrop-blur/), `${blurs} blurred surfaces`);

  const animates = /@keyframes|animation\s*:|transition\s*:|\banimate-[\w-]+|\btransition(?:-\w+)?\b(?=[^"']*["'])|<motion\.|framer-motion|from ['"]motion|useSpring|gsap\./.test(text);
  const handlesReduced = /prefers-reduced-motion|motion-safe:|motion-reduce:|useReducedMotion|reducedMotion\s*=|MotionConfig/.test(text);
  if (animates && !handlesReduced && !ctx.globalReducedMotion) add('reduced-motion', text.search(/@keyframes|animation\s*:|transition\s*:|animate-|<motion\.|gsap\./), 'animations without a prefers-reduced-motion alternative (in this file or a global stylesheet)');

  // ---- markup rules ----
  if (isMarkup) {
    const tags = tagsOf(text);
    const ids = new Set([...text.matchAll(/\b(?:for|htmlFor)\s*=\s*["{']?([\w-]+)/g)].map((m) => m[1]));
    const stack = [];
    let eyebrows = 0;
    let highlights = 0;
    let tiles = 0;
    for (let i = 0; i < tags.length; i++) {
      const t = tags[i];
      const n = t.name.toLowerCase();
      const cls = classes(t.raw);
      if (t.close) {
        while (stack.length && stack.at(-1).name !== t.name) stack.pop();
        stack.pop();
        continue;
      }
      if (n === 'html' && !hasAttr(t.raw, 'lang')) add('html-lang', t.index);
      if (n === 'meta' && /viewport/i.test(t.raw) && /user-scalable\s*=\s*(?:no|0)|maximum-scale\s*=\s*1(?:\.0)?\b/i.test(t.raw)) add('viewport-zoom', t.index);
      if (n === 'img' || t.name === 'Image') {
        if (!hasAttr(t.raw, 'alt')) add('img-alt', t.index, `<${t.name}> without alt${attr(t.raw, 'src') ? ` (${String(attr(t.raw, 'src')).slice(0, 60)})` : ''}`);
        if (n === 'img' && !(hasAttr(t.raw, 'width') && hasAttr(t.raw, 'height')) && !/aspect-|aspect-ratio/.test(cls + (attr(t.raw, 'style') || ''))) add('img-dimensions', t.index);
      }
      if ((n === 'input' || n === 'select' || n === 'textarea') && !/type\s*=\s*["']?(?:hidden|submit|button|reset|image)/i.test(t.raw)) {
        const id = attr(t.raw, 'id');
        const labelled = hasAttr(t.raw, 'aria-label') || hasAttr(t.raw, 'aria-labelledby') || (id && ids.has(id)) || stack.some((s) => s.name.toLowerCase() === 'label');
        if (!labelled) add('input-label', t.index, `<${t.name}${attr(t.raw, 'name') ? ` name="${attr(t.raw, 'name')}"` : ''}> has no label${hasAttr(t.raw, 'placeholder') ? ' (placeholder is not a label)' : ''}`);
      }
      if (n === 'button' && !t.self) {
        const closeIdx = text.indexOf('</button>', t.end);
        if (closeIdx > 0) {
          const inner = text.slice(t.end, closeIdx);
          const visibleText = inner.replace(/<svg[\s\S]*?<\/svg>/gi, '').replace(/<[^>]+>/g, '').replace(/\{[^}]*\}/g, '').trim();
          const hasIcon = /<svg|<i\b|Icon\b|<img/i.test(inner);
          if (hasIcon && !visibleText && !hasAttr(t.raw, 'aria-label') && !hasAttr(t.raw, 'aria-labelledby') && !hasAttr(t.raw, 'title') && !/sr-only|visually-hidden/.test(inner)) add('icon-button-name', t.index);
          if (EMOJI.test(visibleText) && visibleText.length <= 4) add('emoji-icons', t.index, `button content is an emoji (${visibleText})`);
        }
      }
      if (/^(?:div|span|li|td|tr|p|img|section|article)$/.test(n) && /\bon(?:Click|click)\s*=/.test(t.raw)) {
        if (!hasAttr(t.raw, 'role') || !/tab[iI]ndex/.test(t.raw)) add('click-non-interactive', t.index, `<${t.name}> with a click handler`);
        if (!/cursor-pointer|cursor:\s*pointer/.test(t.raw)) add('cursor-pointer', t.index);
      }
      const ti = t.raw.match(/tab[iI]ndex\s*=\s*["{']?(\d+)/);
      if (ti && Number(ti[1]) > 0) add('tabindex-positive', t.index);
      if ((n === 'video' || n === 'audio') && hasAttr(t.raw, 'autoplay|autoPlay') && !hasAttr(t.raw, 'muted')) add('autoplay-audio', t.index);
      if ((n === 'video' || n === 'audio') && /\bauto[pP]lay\b/.test(t.raw) && !/\bmuted\b/.test(t.raw)) add('autoplay-audio', t.index);
      if (n === 'a') {
        const href = attr(t.raw, 'href');
        if (href !== null && (/^#?$/.test(href.trim()) || /^javascript:/i.test(href))) add('dead-link', t.index, `href="${href}"`);
      }
      if ((n === 'canvas' || t.name === 'Canvas') && !hasAttr(t.raw, 'aria-label') && !/role\s*=\s*["']img/.test(t.raw)) add('canvas-alt', t.index);
      if (/\b(?:outline-none|focus:outline-none)\b/.test(cls) && !/focus-visible:(?:ring|outline)|focus:ring|focus-within:ring/.test(cls)) add('outline-none', t.index, 'outline-none without a focus-visible ring');
      if (/\bw-screen\b/.test(cls) && !/\bfixed\b|\babsolute\b/.test(cls)) add('overflow-vw', t.index, 'w-screen (100vw) overflows when a scrollbar is present');
      if (/text-\[(?:[0-9]|1[01])px\]/.test(cls)) add('tiny-text', t.index, cls.match(/text-\[\d+px\]/)[0]);
      if (/\bbg-gradient-to-\w+|bg-linear-to-\w+/.test(cls) && /\bfrom-(?:purple|violet|fuchsia|indigo|pink)-\d+/.test(cls) && /\b(?:to|via)-(?:blue|indigo|sky|cyan|violet|purple|pink)-\d+/.test(cls)) add('ai-gradient', t.index, 'purple/blue gradient utilities');
      if (/\bbg-clip-text\b/.test(cls) && /\btext-transparent\b/.test(cls)) add('gradient-text', t.index);
      if (/\btext-gray-\d00\b|\btext-slate-\d00\b|\btext-zinc-\d00\b|\btext-neutral-\d00\b/.test(cls) && /\bbg-(?:blue|indigo|purple|violet|red|green|emerald|orange|pink|teal|sky|rose|amber)-[5-9]00\b/.test(cls)) add('grey-on-colour', t.index);
      if (/\btext-center\b/.test(cls) && (n === 'p' || n === 'div')) {
        const close = text.indexOf(`</${t.name}>`, t.end);
        const inner = close > 0 ? text.slice(t.end, close).replace(/<[^>]+>/g, '').trim() : '';
        if (inner.length > 180) add('centred-long-text', t.index);
      }
      if (/\buppercase\b/.test(cls) && /\btracking-(?:wide|wider|widest|\[)/.test(cls)) {
        const next = tags.slice(i + 1, i + 6).find((x) => !x.close && /^h[1-3]$/i.test(x.name));
        if (next && next.index - t.end < 300) eyebrows++;
      }
      if (/^h[12]$/.test(n) && !t.self) {
        const close = text.indexOf(`</${t.name}>`, t.end);
        const inner = close > 0 ? text.slice(t.end, close) : '';
        if (/<span[^>]*(?:class|className)\s*=\s*["'{][^"'}]*(?:text-(?!white|black|gray|slate|zinc|neutral|inherit|current)[a-z]+-\d{3}|bg-clip-text|gradient)/.test(inner)) highlights++;
      }
      if (/\brounded-(?:lg|xl|2xl|full)\b/.test(cls) && /\b(?:w|size)-(?:8|9|10|11|12|14)\b/.test(cls) && /\bbg-[a-z]+-(?:50|100|500|600)\b/.test(cls)) {
        const window_ = text.slice(t.end, t.end + 500);
        if (/<svg|Icon/.test(window_.slice(0, 200)) && /<h[3-4]/.test(window_)) tiles++;
      }
      const isCard = /(?:^|\s)card(?:\s|$|-)|\bCard\b/.test(cls) || t.name === 'Card' || (/\brounded-(?:md|lg|xl|2xl)\b/.test(cls) && /\b(?:border|shadow(?:-\w+)?)\b/.test(cls) && /\bp-(?:4|5|6|8)\b/.test(cls));
      if (isCard && stack.some((s) => s.card)) add('nested-cards', t.index);
      if (!t.self) stack.push({ name: t.name, card: isCard });
    }
    if (eyebrows >= 3) add('eyebrow-labels', -1, `${eyebrows} headings have an uppercase tracked label above them`);
    if (highlights >= 2) add('highlight-word', -1, `${highlights} headlines highlight a single word`);
    if (tiles >= 3) add('icon-tiles', -1, `${tiles} cards start with an icon tile`);
    // fake submit
    if (/<form\b/i.test(text) && /preventDefault\(\)/.test(text) && /(?:thank|success|submitted|we'?ll be in touch)/i.test(text) && !/fetch\(|axios|\.post\(|action\s*=|formAction|useActionState|useFormState|mutate|mutation|sendBeacon|XMLHttpRequest|supabase|firebase|\$\.ajax|submitForm\(|api\./.test(text)) add('fake-submit', text.search(/<form\b/i));
    // emoji in nav/list/headings
    for (const m of text.matchAll(/<(li|h[1-6]|a|span)[^>]*>\s*(\p{Extended_Pictographic})/gu)) add('emoji-icons', m.index, `emoji "${m[2]}" used as an icon in <${m[1]}>`);
    // visible text checks
    const visible = text.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ');
    const low = visible.toLowerCase();
    const hits = GENERIC.filter((g) => low.includes(g));
    if (hits.length >= 3) add('generic-copy', low.indexOf(hits[0]), `generic phrases: ${hits.join(', ')}`);
    for (const rx of PLACEHOLDER) {
      const m = visible.match(rx);
      if (m) add('placeholder-content', text.indexOf(m[0]), `placeholder: ${m[0]}`);
    }
    for (const rx of CLAIMS) {
      const m = visible.match(rx);
      if (m) add('invented-claims', text.indexOf(m[0]), `claim: "${m[0]}" (is it real and sourced?)`);
    }
  }
  return applyJustifications(text, f, ctx);
}

function isAiGradient(value) {
  const cols = value.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)|oklch\([^)]*\)/gi) || [];
  const hues = cols.map((c) => hueOf(c)).filter((h) => h && h.hue !== null && h.sat > 0.25).map((h) => h.hue);
  const purple = hues.some((h) => h >= 255 && h <= 330);
  const blue = hues.some((h) => h >= 190 && h < 255);
  const pink = hues.some((h) => h > 300 && h <= 345);
  return purple && (blue || pink);
}

function applyJustifications(text, findings, ctx) {
  const inline = {};
  for (const m of text.matchAll(/fw-design-ok\s+([\w-]+)\s*:\s*(.+?)\s*(?:-->|\*\/|\}\s*$|$)/gm)) inline[m[1]] = m[2].trim();
  return findings.map((x) => {
    const reason = inline[x.rule] || ctx.ignores?.find((ig) => ig.rule === x.rule && (!ig.files || matchAny(x.file, ig.files)))?.reason;
    if (reason && (x.tier !== 'floor' || RULES[x.rule].justifiable)) return { ...x, justified: reason };
    return x;
  });
}

export function loadIgnores(root) {
  const f = path.join(root, 'project', 'design-ignore.yaml');
  if (!exists(f)) return [];
  try {
    return yamlParse(readText(f)) || [];
  } catch {
    return [];
  }
}

// Lint a set of files (or a whole tree) with project-level rules.
export function lintFiles(projectOrRoot, files = null, { tiers = ['floor', 'reflex', 'finish'], globs } = {}) {
  const root = typeof projectOrRoot === 'string' ? projectOrRoot : projectOrRoot.spoke?.path || projectOrRoot.root;
  const cfg = typeof projectOrRoot === 'string' ? {} : projectOrRoot.cfg.design || {};
  const uiGlobs = globs || cfg.uiGlobs || ['**/*.{html,htm,css,scss,jsx,tsx,vue,svelte,astro}'];
  const ignoreDirs = /node_modules|\.git|dist|build|\.next|\.fw-cache|coverage|vendor|out\//;
  let list = files ? files.map((f) => path.resolve(root, f)) : listFiles(root, { filter: (p) => UI_FILE.test(p) && !ignoreDirs.test(p) });
  list = list.filter((p) => UI_FILE.test(p) && exists(p) && matchAny(toPosix(path.relative(root, p)), uiGlobs));
  const all = listFiles(root, { filter: (p) => STYLE_FILE.test(p) && !ignoreDirs.test(p) }).slice(0, 300);
  const globalReducedMotion = all.some((p) => /prefers-reduced-motion/.test(readText(p, ''))) || list.some((p) => /prefers-reduced-motion[\s\S]{0,200}\*/.test(readText(p, '')));
  const ctx = { globalReducedMotion, ignores: loadIgnores(root) };
  const findings = [];
  const families = new Set();
  const sizes = new Set();
  let hex = 0;
  const hasTokens = exists(path.join(root, 'design', 'tokens.css')) || exists(path.join(root, cfg.tokensCss || 'tokens.css'));
  for (const abs of list) {
    const rel = toPosix(path.relative(root, abs));
    let text;
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    if (text.length > 1_500_000) continue;
    findings.push(...lintText(rel, text, ctx));
    for (const m of text.matchAll(/font-family\s*:\s*([^;}"]+)/gi)) {
      const first = m[1].split(',')[0].replace(/["']/g, '').trim().toLowerCase();
      if (first && !first.startsWith('var(') && !['inherit', 'initial'].includes(first)) families.add(first);
    }
    for (const m of text.matchAll(/font-size\s*:\s*([\d.]+(?:px|rem))/gi)) sizes.add(m[1]);
    if (hasTokens && !/tokens\.css$/.test(rel)) hex += (text.match(/#[0-9a-f]{6}\b/gi) || []).length;
  }
  if (families.size > 3) findings.push({ rule: 'font-families', tier: 'reflex', title: RULES['font-families'].title, file: '(project)', line: 1, message: `${families.size} families: ${[...families].join(', ')}`, fix: RULES['font-families'].fix });
  const defaults = ['inter', 'system-ui', '-apple-system', 'arial', 'roboto', 'helvetica', 'sans-serif', 'helvetica neue', 'segoe ui'];
  if (families.size >= 1 && [...families].every((x) => defaults.includes(x))) findings.push({ rule: 'default-font-only', tier: 'reflex', title: RULES['default-font-only'].title, file: '(project)', line: 1, message: `only ${[...families].join(', ')}`, fix: RULES['default-font-only'].fix });
  if (sizes.size > 8) findings.push({ rule: 'font-sizes', tier: 'reflex', title: RULES['font-sizes'].title, file: '(project)', line: 1, message: `${sizes.size} distinct font sizes`, fix: RULES['font-sizes'].fix });
  if (hex > 5) findings.push({ rule: 'hardcoded-colours', tier: 'reflex', title: RULES['hardcoded-colours'].title, file: '(project)', line: 1, message: `${hex} hard-coded hex colours outside the tokens file`, fix: RULES['hardcoded-colours'].fix });
  const projIgnores = ctx.ignores;
  const out = findings.map((x) => (x.file === '(project)' && projIgnores.find((ig) => ig.rule === x.rule) ? { ...x, justified: projIgnores.find((ig) => ig.rule === x.rule).reason } : x)).filter((x) => tiers.includes(x.tier));
  const blocking = out.filter((x) => (x.tier === 'floor' && !x.justified) || (x.tier === 'reflex' && !x.justified));
  return {
    files: list.length,
    findings: out,
    summary: { floor: out.filter((x) => x.tier === 'floor' && !x.justified).length, reflex: out.filter((x) => x.tier === 'reflex' && !x.justified).length, finish: out.filter((x) => x.tier === 'finish').length, justified: out.filter((x) => x.justified).length },
    passed: !out.some((x) => x.tier === 'floor' && !x.justified),
    clean: !blocking.length,
  };
}

export function toSarif(result) {
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'fw-design-lint', informationUri: 'https://github.com/fahad0001/opair-ai-sdlc', rules: Object.entries(RULES).map(([id, r]) => ({ id, shortDescription: { text: r.title }, help: { text: r.fix }, properties: { tier: r.tier } })) } },
      results: result.findings.filter((x) => !x.justified).map((x) => ({ ruleId: x.rule, level: x.tier === 'floor' ? 'error' : x.tier === 'reflex' ? 'warning' : 'note', message: { text: `${x.message}. ${x.fix}` }, locations: [{ physicalLocation: { artifactLocation: { uri: x.file }, region: { startLine: x.line } } }] })),
    }],
  };
}
