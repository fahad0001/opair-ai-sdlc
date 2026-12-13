// Colour parsing, conversion (sRGB, HSL, OKLCH) and WCAG contrast.
const NAMED = { white: '#ffffff', black: '#000000', red: '#ff0000', green: '#008000', blue: '#0000ff', gray: '#808080', grey: '#808080', silver: '#c0c0c0', navy: '#000080', purple: '#800080', teal: '#008080', orange: '#ffa500', yellow: '#ffff00', transparent: null };

export function parseColor(input) {
  if (!input) return null;
  const s = String(input).trim().toLowerCase();
  if (s in NAMED) return NAMED[s] ? parseColor(NAMED[s]) : null;
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    const n = parseInt(h.slice(0, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a };
  }
  m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map((x) => (x.endsWith('%') ? (parseFloat(x) * 2.55) : parseFloat(x)));
    return { r: p[0], g: p[1], b: p[2], a: p[3] !== undefined ? (p[3] > 1 ? p[3] / 255 : p[3]) : 1 };
  }
  m = s.match(/^hsla?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map((x) => parseFloat(x));
    const [r, g, b] = hslToRgb(p[0], p[1] / 100, p[2] / 100);
    return { r, g, b, a: p[3] ?? 1 };
  }
  m = s.match(/^oklch\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    const L = p[0].endsWith('%') ? parseFloat(p[0]) / 100 : parseFloat(p[0]);
    const [r, g, b] = oklchToRgb(L, parseFloat(p[1]), parseFloat(p[2]) || 0);
    return { r, g, b, a: p[3] ? parseFloat(p[3]) : 1 };
  }
  return null;
}

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

export function oklchToRgb(L, C, H) {
  const hr = (H * Math.PI) / 180;
  const a = C * Math.cos(hr);
  const b = C * Math.sin(hr);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  const lr = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  const enc = (v) => {
    const c = Math.max(0, Math.min(1, v));
    return (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255;
  };
  return [enc(lr), enc(lg), enc(lb)];
}

export function rgbToHex({ r, g, b }) {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
}

export function oklchHex(L, C, H) {
  const [r, g, b] = oklchToRgb(L, C, H);
  return rgbToHex({ r, g, b });
}

export function luminance({ r, g, b }) {
  const f = (v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrast(fg, bg) {
  const a = typeof fg === 'string' ? parseColor(fg) : fg;
  const b = typeof bg === 'string' ? parseColor(bg) : bg;
  if (!a || !b) return null;
  const blended = a.a < 1 ? { r: a.r * a.a + b.r * (1 - a.a), g: a.g * a.a + b.g * (1 - a.a), b: a.b * a.a + b.b * (1 - a.a) } : a;
  const L1 = luminance(blended);
  const L2 = luminance(b);
  return Math.round(((Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)) * 100) / 100;
}

export function hueOf(c) {
  const p = typeof c === 'string' ? parseColor(c) : c;
  if (!p) return null;
  const r = p.r / 255;
  const g = p.g / 255;
  const b = p.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 0.08) return { hue: null, sat: 0 };
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const l = (max + min) / 2;
  const sat = d / (1 - Math.abs(2 * l - 1));
  return { hue: h, sat };
}

// Lightness scale for a hue in OKLCH (50..950), clamping chroma toward the ends.
export function scale(hue, chroma) {
  const steps = { 50: 0.975, 100: 0.95, 200: 0.9, 300: 0.83, 400: 0.74, 500: 0.64, 600: 0.55, 700: 0.47, 800: 0.39, 900: 0.31, 950: 0.24 };
  const out = {};
  for (const [k, L] of Object.entries(steps)) {
    const c = chroma * (1 - Math.abs(L - 0.6) * 0.9);
    out[k] = { oklch: `oklch(${L} ${c.toFixed(3)} ${hue})`, hex: oklchHex(L, c, hue) };
  }
  return out;
}
