// Draws every demo dish as an original SVG illustration and rasterises it to WebP.
// Nothing is downloaded: the artwork is produced entirely by this script, so there is
// no third-party photo licence to track. Needs Playwright's Chromium (dev only).
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from 'playwright';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public/images/menu');
const W = 800, H = 600, X = 400, Y = 300;

let seed = 1;
const rand = () => { // mulberry32: repeatable output for the same seed
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const r = (a, b) => a + rand() * (b - a);
const pick = (a) => a[Math.floor(rand() * a.length)];
const times = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
const f1 = (n) => n.toFixed(1);

function blobPath(cx, cy, rx, ry = rx, wob = 0.08, n = 10) {
  const o = r(0, 6.28);
  const p = Array.from({ length: n }, (_, i) => {
    const a = o + (i / n) * Math.PI * 2, k = 1 + r(-wob, wob);
    return [cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k];
  });
  let d = '';
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [p[(i + n - 1) % n], p[i], p[(i + 1) % n], p[(i + 2) % n]];
    if (!i) d += `M${f1(p1[0])} ${f1(p1[1])}`;
    d += `C${f1(p1[0] + (p2[0] - p0[0]) / 6)} ${f1(p1[1] + (p2[1] - p0[1]) / 6)} ${f1(p2[0] - (p3[0] - p1[0]) / 6)} ${f1(p2[1] - (p3[1] - p1[1]) / 6)} ${f1(p2[0])} ${f1(p2[1])}`;
  }
  return d + 'Z';
}
const blob = (cx, cy, rr, fill, o = {}) => `<path d="${blobPath(cx, cy, rr, o.ry ?? rr, o.wob ?? 0.08, o.n ?? 10)}" fill="${fill}" ${o.x ?? ''}/>`;
const circ = (cx, cy, rr, fill, x = '') => `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(rr)}" fill="${fill}" ${x}/>`;
const g = (filter, body, x = '') => `<g filter="url(#${filter})" ${x}>${body}</g>`;
const at = (x, y, rot, body, s = 1) => `<g transform="translate(${f1(x)} ${f1(y)}) rotate(${f1(rot)}) scale(${s})">${body}</g>`;
/** scatter n things inside a disc */
const scatter = (n, cx, cy, R, fn, ry = R) => times(n, () => { const a = r(0, 6.283), d = Math.sqrt(rand()); return fn(cx + Math.cos(a) * d * R, cy + Math.sin(a) * d * ry); });

const lightFilter = (id, blur, scale, noise, freq, shadow) => `
<filter id="${id}" x="-30%" y="-30%" width="160%" height="160%" color-interpolation-filters="sRGB">
  <feGaussianBlur in="SourceAlpha" stdDeviation="${blur}" result="b"/>
  <feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="3" seed="4" result="n"/>
  <feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${noise} 0 0 0 0" result="na"/>
  <feComposite in="b" in2="na" operator="arithmetic" k1="1" k2="${1 - noise / 2}" result="bump"/>
  <feDiffuseLighting in="bump" surfaceScale="${scale}" lighting-color="#fffaf0" result="l"><feDistantLight azimuth="232" elevation="52"/></feDiffuseLighting>
  <feComposite in="SourceGraphic" in2="l" operator="arithmetic" k1="1.18" k2="0.08" result="lit"/>
  <feSpecularLighting in="bump" surfaceScale="${scale * 0.7}" specularConstant=".5" specularExponent="22" lighting-color="#fff" result="s"><feDistantLight azimuth="232" elevation="52"/></feSpecularLighting>
  <feComposite in="lit" in2="s" operator="arithmetic" k2="1" k3=".32" result="ls"/>
  <feComposite in="ls" in2="SourceAlpha" operator="in" result="c"/>
  <feDropShadow in="c" dx="${shadow}" dy="${shadow * 1.4}" stdDeviation="${shadow}" flood-color="#1a0d05" flood-opacity=".38"/>
</filter>`;
const DEFS = `<defs>
${lightFilter('sm', 2, 4, 0, 0.05, 2)}
${lightFilter('md', 6, 10, 0.25, 0.05, 4)}
${lightFilter('lg', 16, 26, 0.12, 0.03, 8)}
${lightFilter('rough', 4, 9, 0.6, 0.07, 4)}
${lightFilter('crisp', 8, 12, 0.36, 0.05, 5)}
${lightFilter('fine', 5, 6, 0.3, 0.06, 3)}
<filter id="plate" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="10" dy="18" stdDeviation="14" flood-color="#0a1230" flood-opacity=".42"/></filter>
<filter id="blur"><feGaussianBlur stdDeviation="7"/></filter>
<radialGradient id="well" cx=".42" cy=".38" r=".7"><stop offset="0" stop-color="#fff"/><stop offset=".75" stop-color="#f3f5f8"/><stop offset="1" stop-color="#d5dbe5"/></radialGradient>
<linearGradient id="rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#dfe4ec"/></linearGradient>
<radialGradient id="bowlin" cx=".5" cy=".5" r=".5"><stop offset=".7" stop-color="#eef1f6"/><stop offset="1" stop-color="#c3cbd9"/></radialGradient>
</defs>`;

const BLUE = '#1d3fa6';
const plate = (R = 252) => `<g filter="url(#plate)">${circ(X, Y, R, 'url(#rim)')}</g>${circ(X, Y, R - 4, 'none', `stroke="${BLUE}" stroke-width="9"`)}
${circ(X, Y, R * 0.76, 'url(#well)')}${circ(X, Y, R * 0.76, 'none', 'stroke="#c4ccda" stroke-width="2" opacity=".7"')}
<path d="M${X - R * 0.8} ${Y - R * 0.28}A${R * 0.86} ${R * 0.86} 0 0 1 ${X - R * 0.28} ${Y - R * 0.8}" fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" opacity=".9"/>`;
const bowl = (R = 242) => `<g filter="url(#plate)">${circ(X, Y, R, BLUE)}</g>${circ(X, Y, R - 11, 'url(#rim)')}${circ(X, Y, R - 26, 'url(#bowlin)')}`;
const small = (cx, cy, R, fill, extra = '') => `<g filter="url(#sm)">${circ(cx, cy, R, BLUE)}${circ(cx, cy, R - 5, '#fff')}</g>${g('sm', circ(cx, cy, R - 11, fill))}${extra}`;

const leaf = (x, y, s = 1, c = pick(['#4d8b31', '#3d7a2a', '#64a03c'])) => at(x, y, r(0, 360), `<path d="M0 -20C15 -13 15 9 0 21C-15 9 -15 -13 0 -20Z" fill="${c}"/><path d="M0 -15V17" stroke="#cfe3a6" stroke-width="1.4" opacity=".7"/>`, s);
const herbs = (n, R, s = 0.45, cx = X, cy = Y) => g('sm', scatter(n, cx, cy, R, (x, y) => leaf(x, y, r(s * 0.6, s * 1.2))));
const flecks = (n, cx, cy, R, cols, a = 1.5, b = 3.5) => scatter(n, cx, cy, R, (x, y) => circ(x, y, r(a, b), pick(cols)));
const sesame = (n, cx, cy, R, c = '#fff1cf') => g('sm', scatter(n, cx, cy, R, (x, y) => at(x, y, r(0, 360), `<ellipse rx="6" ry="3.6" fill="${c}"/>`)));
const fries = (n, cx, cy, sx, sy, base = 0) => g('sm', times(n, () => at(cx + r(-sx, sx), cy + r(-sy, sy), base + r(-38, 38), `<rect x="-58" y="-7.5" width="${r(96, 122)}" height="15" rx="3" fill="${pick(['#f3bd4c', '#f7cb63', '#eab03e', '#f9d77d'])}"/>`)));
const tomatoSlice = (x, y, R) => at(x, y, r(0, 360), `${circ(0, 0, R, '#d63a24')}${circ(0, 0, R * 0.86, '#ec5f42')}${times(5, (i) => at(0, 0, i * 72, `<ellipse cx="0" cy="${-R * 0.5}" rx="${R * 0.24}" ry="${R * 0.25}" fill="#c42f1c"/>${circ(-3, -R * 0.5, 2.4, '#ffd98a')}${circ(4, -R * 0.42, 2.2, '#ffd98a')}`))}`);
const cuke = (x, y, R) => at(x, y, r(0, 360), `${circ(0, 0, R, '#3f7d35')}${circ(0, 0, R * 0.88, '#d3e8a8')}${circ(0, 0, R * 0.55, '#e5f2c4')}${times(7, (i) => at(0, 0, i * 51, `<ellipse cy="${-R * 0.36}" rx="2" ry="4.5" fill="#f9fbe6"/>`))}`);
const lemon = (x, y, R, rot = 0) => at(x, y, rot, `<path d="M${-R} 0A${R} ${R} 0 0 1 ${R} 0Z" fill="#f4c52b"/><path d="M${-R * 0.87} -2A${R * 0.87} ${R * 0.87} 0 0 1 ${R * 0.87} -2Z" fill="#fff6c9"/>${times(4, (i) => at(0, -4, -67 + i * 45, `<path d="M0 -4L${-R * 0.24} ${-R * 0.72}Q0 ${-R * 0.86} ${R * 0.24} ${-R * 0.72}Z" fill="#f9dc4e"/>`))}`);
const ruffle = (cx, cy, R, c) => blob(cx, cy, R, c, { wob: 0.09, n: 30 });
const strand = (cx, cy, R, c, w) => { const a = r(0, 6.28), a2 = a + r(1, 2.6), k = r(0.55, 1), k2 = r(0.4, 1); return `<path d="M${f1(cx + Math.cos(a) * R * k)} ${f1(cy + Math.sin(a) * R * k)}Q${f1(cx + Math.cos((a + a2) / 2) * R * r(0.2, 1.4))} ${f1(cy + Math.sin((a + a2) / 2) * R * r(0.2, 1.4))} ${f1(cx + Math.cos(a2) * R * k2)} ${f1(cy + Math.sin(a2) * R * k2)}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`; };
const noodles = (n, cx, cy, R, cols, w = 9) => times(Math.ceil(n / 14), () => g('sm', times(14, () => strand(cx, cy, R, pick(cols), w))));
const grains = (n, cx, cy, R, cols = ['#fffdf6', '#f6efe0', '#fff'], ry = R) => blob(cx, cy, R, '#e9dfcb', { ry, wob: 0.03, n: 20 }) + g('sm', scatter(n, cx, cy, R * 0.97, (x, y) => at(x, y, r(0, 360), `<ellipse rx="8.5" ry="3.6" fill="${pick(cols)}"/>`), ry * 0.97));
const drizzle = (pts, c, w = 7) => g('sm', `<path d="${pts}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`);
const zig = (cx, cy, w, h, n) => { let d = `M${cx - w} ${cy - h}`; for (let i = 1; i <= n; i++) d += `Q${cx + (i % 2 ? w * 1.15 : -w * 1.15)} ${cy - h + ((i - 0.6) / n) * 2 * h} ${cx + (i % 2 ? w : -w)} ${cy - h + (i / n) * 2 * h}`; return d; };

const bun = (cx, cy, R, c = '#c97a2b') => g('lg', blob(cx, cy, R, c, { wob: 0.015, n: 14 })) + `<ellipse cx="${cx - R * 0.28}" cy="${cy - R * 0.34}" rx="${R * 0.42}" ry="${R * 0.3}" fill="#ffd9a0" opacity=".33" filter="url(#blur)"/>`;
const burger = ({ under, seeds = 34, bunC }) => plate() + fries(26, 520, 330, 42, 92, 80) + under + bun(338, 288, 118, bunC) + (seeds ? sesame(seeds, 330, 276, 88) : '');

const pizza = (sauce, cheese, tops) => `<g filter="url(#plate)">${circ(X, Y, 262, '#b98a55')}${circ(X, Y, 254, '#cfa06a')}</g>
${g('crisp', blob(X, Y, 238, '#dc9f51', { wob: 0.018, n: 18 }))}${scatter(16, X, Y, 1, () => { const a = r(0, 6.28); return blob(X + Math.cos(a) * 224, Y + Math.sin(a) * 224, r(5, 14), '#7a4015', { x: 'opacity=".45" filter="url(#blur)"' }); })}
${g('fine', blob(X, Y, 206, sauce, { wob: 0.02, n: 18 }))}${cheese}${tops}
<g stroke="#5d2c0c" stroke-width="3" opacity=".5">${times(4, (i) => at(X, Y, i * 45 + 12, '<path d="M-234 0H234"/>'))}</g>`;
const melt = (n, R = 180, c = ['#fff3d0', '#fde7ae', '#fbdc94']) => g('md', scatter(n, X, Y, R, (x, y) => blob(x, y, r(14, 34), pick(c), { wob: 0.22 })));

const falafel = (x, y, R) => blob(x, y, R, pick(['#8a5a24', '#7d4e1c', '#976429']), { wob: 0.07 });
const shroom = (x, y, s) => at(x, y, r(0, 360), `<path d="M-32 4C-36 -26 -16 -36 0 -36S36 -26 32 4C20 10 12 4 10 4L12 32Q0 40 -12 32L-10 4C-12 4 -20 10 -32 4Z" fill="#c39a6b"/><path d="M-24 0C-24 -18 -12 -26 0 -26S24 -18 24 0C14 4 10 -2 6 0V26H-6V0C-10 -2 -14 4 -24 0Z" fill="#ecd6b2"/>`, s);
const berry = (x, y, R, c) => circ(x, y, R, c);
const rasp = (x, y, s = 1) => at(x, y, r(0, 360), `${times(14, (i) => circ(Math.cos(i * 2.4) * Math.sqrt(i) * 4.6, Math.sin(i * 2.4) * Math.sqrt(i) * 4.6, 6, pick(['#cf2344', '#b91a3a', '#dc3a57'])))}`, s);

// ---- drinks are drawn from the side ----
const glass = (liquid, inside, garnish, shape = [92, 74]) => {
  const [t, b] = shape, top = 110, bot = 508;
  const path = `M${X - t} ${top}L${X - b} ${bot - 16}Q${X - b + 2} ${bot} ${X - b + 18} ${bot}H${X + b - 18}Q${X + b - 2} ${bot} ${X + b} ${bot - 16}L${X + t} ${top}Z`;
  return `<ellipse cx="${X + 30}" cy="${bot + 4}" rx="150" ry="20" fill="#0a1230" opacity=".28" filter="url(#blur)"/>
<defs><clipPath id="gl"><path d="${path}"/></clipPath><linearGradient id="lq" x1="0" y1="0" x2="0" y2="1">${liquid.map((c, i) => `<stop offset="${i / (liquid.length - 1)}" stop-color="${c}"/>`).join('')}</linearGradient></defs>
${garnish.back ?? ''}<path d="${path}" fill="#fff" opacity=".35"/>
<g clip-path="url(#gl)"><rect x="250" y="160" width="300" height="360" fill="url(#lq)"/>${inside}<rect x="${X - t + 14}" y="100" width="20" height="420" fill="#fff" opacity=".34"/><rect x="${X + t - 26}" y="100" width="9" height="420" fill="#fff" opacity=".22"/><rect x="250" y="490" width="300" height="20" fill="#fff" opacity=".3"/></g>
<path d="${path}" fill="none" stroke="#fff" stroke-width="5" opacity=".85"/>${garnish.front ?? ''}`;
};
const ice = (n) => times(n, (i) => at(X + r(-44, 44), 190 + i * 40, r(-35, 35), `<rect x="-29" y="-29" width="58" height="58" rx="10" fill="#fff" opacity=".34" stroke="#fff" stroke-width="3" stroke-opacity=".8"/>`));
const straw = (c) => `<g transform="rotate(11 440 300)"><rect x="432" y="44" width="15" height="300" rx="5" fill="${c}"/><rect x="435" y="44" width="4" height="300" fill="#fff" opacity=".5"/></g>`;
const wheel = (x, y, R, rot = 0) => at(x, y, rot, `${circ(0, 0, R, '#f2bf26')}${circ(0, 0, R * 0.88, '#fff8d4')}${times(8, (i) => at(0, 0, i * 45, `<path d="M0 -5L${-R * 0.25} ${-R * 0.72}Q0 ${-R * 0.88} ${R * 0.25} ${-R * 0.72}Z" fill="#f8d949"/>`))}`);

const D = {
  'charred-corn-ribs': ['#f0b429', () => plate() + g('md', times(9, (i) => at(X + (i % 3 - 1) * 96 + r(-10, 10), Y - 78 + Math.floor(i / 3) * 74, -24 + r(-14, 14), `<path d="M-78 -16Q0 -46 78 -16Q86 0 78 16Q0 -8 -78 16Q-86 0 -78 -16Z" fill="#f4d58a"/>${times(12, (k) => times(2, (j) => `<rect x="${-70 + k * 12}" y="${-20 + j * 13 - Math.sin((k / 11) * 3.14) * 13}" width="10.5" height="12" rx="4" fill="${pick(['#f6c22e', '#f9cf4a', '#efb21e', '#8f5414', '#f4bb2a'])}"/>`))}`))) + flecks(70, X, Y, 130, ['#b3371a', '#3d7a2a', '#fff']) + small(X + 150, Y + 128, 50, '#fbf3df', flecks(10, X + 150, Y + 128, 28, ['#c8461f'])) + g('sm', lemon(X - 158, Y + 110, 42, -30))],
  'hummus-warm-flatbread': ['#d8573a', () => plate() + g('crisp', times(4, (i) => at(X, Y, 20 + i * 26, `<path d="M70 0L176 -52Q206 0 176 52Z" fill="${pick(['#dda75e', '#e6b670'])}"/>`))) + g('md', blob(X - 46, Y, 128, '#e6cd9c', { wob: 0.03 })) + drizzle(`M${X - 130} ${Y}A84 84 0 1 1 ${X - 46} ${Y + 82}A56 56 0 1 1 ${X - 20} ${Y - 30}`, '#d6b67c', 13) + g('sm', blob(X - 46, Y + 4, 46, '#c9a21c', { x: 'opacity=".85"' })) + g('sm', scatter(12, X - 46, Y + 2, 44, (x, y) => circ(x, y, 12, '#ddb473'))) + flecks(60, X - 46, Y, 108, ['#b8321a', '#c9472a']) + herbs(9, 96, 0.5, X - 46, Y)],
  'crispy-cauliflower': ['#2d7f74', () => plate() + g('crisp', scatter(26, X - 10, Y, 128, (x, y) => blob(x, y, r(30, 44), pick(['#d8882a', '#c9741f', '#e29a3b', '#b9621a']), { wob: 0.2, n: 9 }))) + drizzle(zig(X - 10, Y, 104, 104, 7), '#b3260f', 6) + sesame(44, X - 10, Y, 132) + herbs(12, 130, 0.5) + small(X + 152, Y + 118, 52, '#fdf6e6')],
  'skin-on-fries': ['#1d3fa6', () => plate() + fries(40, X, Y, 108, 88, 10) + fries(30, X, Y, 72, 62, 70) + g('sm', scatter(44, X, Y, 140, (x, y) => circ(x, y, 2.4, '#fff'))) + herbs(10, 120, 0.32) + small(X + 148, Y + 124, 54, '#c7301b')],
  'market-salad': ['#e58b2f', () => bowl() + g('sm', scatter(70, X, Y, 178, (x, y) => leaf(x, y, r(1.6, 2.7), pick(['#5b9a35', '#75b045', '#3f7f2c', '#8fc257'])))) + g('sm', scatter(8, X, Y, 145, (x, y) => tomatoSlice(x, y, r(26, 34)))) + g('sm', scatter(9, X, Y, 150, (x, y) => cuke(x, y, r(25, 32)))) + g('sm', scatter(12, X, Y, 150, (x, y) => at(x, y, r(0, 360), `<path d="M-22 0A22 22 0 0 1 22 0" fill="none" stroke="#b0447f" stroke-width="6"/>`))) + g('md', scatter(11, X, Y, 140, (x, y) => blob(x, y, r(11, 17), '#fffaf0', { wob: 0.2, n: 6 }))) + g('sm', scatter(26, X, Y, 155, (x, y) => at(x, y, r(0, 360), leafSeed())))],
  'urban-smash-burger': ['#f0b429', () => burger({ under: g('md', ruffle(338, 296, 146, '#74ab3e')) + g('sm', tomatoSlice(272, 372, 52) + tomatoSlice(412, 378, 50)) + g('rough', blob(338, 294, 131, '#54290f', { wob: 0.04, n: 18 })) + g('sm', at(338, 292, 18, '<rect x="-106" y="-106" width="212" height="212" rx="10" fill="#f6ae24"/>')) })],
  'crispy-chicken-burger': ['#d8573a', () => burger({ bunC: '#d08a38', seeds: 0, under: g('md', ruffle(338, 294, 148, '#a9c96a')) + g('crisp', blob(338, 296, 142, '#cf8126', { wob: 0.09, n: 16 })) + g('sm', scatter(9, 338, 300, 1, () => { const a = r(0, 6.28); return cuke(338 + Math.cos(a) * 118, 296 + Math.sin(a) * 118, 26); })) + g('sm', blob(338, 292, 124, '#fbe6c9', { wob: 0.07, n: 16 })) })],
  'halloumi-stack': ['#2d7f74', () => burger({ bunC: '#b96b28', seeds: 40, under: g('md', ruffle(338, 294, 146, '#4e8a34')) + g('sm', times(5, (i) => at(338, 294, i * 72 + 10, `<ellipse cx="0" cy="-116" rx="36" ry="27" fill="#c8351f"/>`))) + g('md', at(338, 292, 40, '<rect x="-108" y="-108" width="216" height="216" rx="18" fill="#f9ecc8"/><g stroke="#a4661f" stroke-width="9" opacity=".75"><path d="M-104 -80H104M-104 -40H104M-104 0H104M-104 40H104M-104 80H104"/></g>')) })],
  'salmon-rice-bowl': ['#1f2f63', () => bowl() + g('sm', grains(620, X, Y, 208)) + g('md', times(6, (i) => at(X - 86 + i * 6, Y - 104 + i * 34, -14, `<path d="M-72 -19Q0 -34 72 -19Q80 0 72 19Q0 6 -72 19Q-80 0 -72 -19Z" fill="${pick(['#f07e4a', '#f38d5b'])}"/><path d="M-50 -20L-40 12M-22 -24L-12 7M8 -25L18 6M38 -22L46 9" stroke="#ffd0ae" stroke-width="5" fill="none"/>`))) + g('sm', times(8, (i) => cuke(X + 60 + (i % 4) * 32, Y - 134 + Math.floor(i / 4) * 34 + (i % 4) * 12, 28))) + g('md', times(5, (i) => at(X + 84 + i * 17, Y + 6 + i * 19, -38, `<path d="M-52 0Q0 -40 52 0Q0 -12 -52 0Z" fill="#86ad3c"/><path d="M-46 -4Q0 -36 46 -4Q0 -16 -46 -4Z" fill="#dbe58a"/>`))) + g('sm', scatter(24, X - 4, Y + 146, 44, (x, y) => blob(x, y, 11, pick(['#8fc04a', '#7db13b']), { ry: 9 }))) + drizzle(zig(X - 70, Y, 62, 88, 6), '#fff0da', 5) + sesame(40, X, Y, 170, '#1d1a18') + sesame(26, X, Y, 170)],
  'falafel-grain-bowl': ['#e58b2f', () => bowl() + g('sm', grains(560, X, Y, 208, ['#d8b06b', '#c99a50', '#e6c68b', '#b98440'])) + g('sm', scatter(26, X + 110, Y - 70, 78, (x, y) => leaf(x, y, r(1.3, 2)))) + g('crisp', falafel(X - 92, Y - 66, 45) + falafel(X - 10, Y - 100, 43) + falafel(X - 112, Y + 26, 44) + falafel(X - 28, Y - 14, 47)) + g('sm', times(6, (i) => tomatoSlice(X + 66 + (i % 3) * 42, Y + 40 + Math.floor(i / 3) * 44, 25))) + g('sm', scatter(26, X - 40, Y + 126, 54, (x, y) => at(x, y, r(0, 360), `<path d="M-26 0Q0 -16 26 0" fill="none" stroke="${pick(['#a82c68', '#c04682'])}" stroke-width="7" stroke-linecap="round"/>`))) + small(X + 20, Y + 34, 40, '#f4e4bf') + drizzle(zig(X - 64, Y - 38, 56, 56, 5), '#f7ead0', 6) + herbs(10, 150, 0.45)],
  'chicken-shawarma-bowl': ['#d8573a', () => bowl() + g('sm', grains(600, X, Y, 208, ['#f7d374', '#f3c453', '#fbe09a'])) + g('rough', scatter(34, X - 66, Y - 18, 104, (x, y) => at(x, y, r(0, 180), `<rect x="-36" y="-11" width="${r(52, 76)}" height="22" rx="9" fill="${pick(['#b5662a', '#a0531d', '#c67b38', '#8c4315'])}"/>`))) + g('sm', times(7, (i) => cuke(X + 104 + (i % 3) * 32, Y - 100 + Math.floor(i / 3) * 40, 25))) + g('sm', times(5, (i) => tomatoSlice(X + 82 + (i % 3) * 42, Y + 58 + Math.floor(i / 3) * 42, 27))) + g('sm', scatter(16, X - 40, Y + 132, 50, (x, y) => at(x, y, r(0, 360), `<path d="M-26 0Q0 -16 26 0" fill="none" stroke="#bf4a86" stroke-width="7" stroke-linecap="round"/>`))) + drizzle(zig(X - 66, Y - 20, 86, 74, 6), '#fffaf0', 7) + herbs(16, 160, 0.5)],
  'miso-noodle-bowl': ['#2d7f74', () => bowl() + circ(X, Y, 212, '#b5742c') + circ(X - 20, Y - 20, 170, '#cc8d3f', 'opacity=".6" filter="url(#blur)"') + noodles(84, X, Y + 10, 172, ['#f4d489', '#edc873', '#f9e0a3'], 9) + g('md', at(X - 88, Y - 78, -20, `<ellipse rx="58" ry="44" fill="#fffdf7"/><ellipse cx="4" cy="2" rx="30" ry="27" fill="#f59a1c"/>`) + at(X - 2, Y - 110, 14, `<ellipse rx="54" ry="42" fill="#fffdf7"/><ellipse cx="2" cy="2" rx="28" ry="25" fill="#f59a1c"/>`)) + g('md', times(3, (i) => shroom(X + 96 + i * 26, Y - 40 + i * 48, 0.95))) + g('sm', times(5, (i) => at(X - 112 + i * 30, Y + 104 + i * 8, 100, `<path d="M-46 0Q-10 -26 46 -8Q56 0 46 8Q-10 26 -46 0Z" fill="${pick(['#4c8a2f', '#67a53d'])}"/><path d="M-46 0H10" stroke="#e6f0c4" stroke-width="7"/>`))) + g('sm', scatter(30, X, Y, 150, (x, y) => circ(x, y, 7, 'none', 'stroke="#7db544" stroke-width="4"'))) + flecks(28, X, Y, 170, ['#c3300f', '#e2521f'], 2, 4)],
  'margherita-pizza': ['#2d7f74', () => pizza('#cc3a1b', melt(8, 170, ['#e9572f']) + g('md', scatter(13, X, Y, 158, (x, y) => blob(x, y, r(26, 38), '#fff8e6', { wob: 0.16 }))), g('sm', scatter(13, X, Y, 165, (x, y) => leaf(x, y, r(1.2, 1.7)))))],
  'beef-pepperoni-pizza': ['#1f2f63', () => pizza('#c93c18', melt(52), g('sm', times(17, (i) => { const a = i * 2.4, d = 40 * Math.sqrt(i) ; const x = X + Math.cos(a) * d, y = Y + Math.sin(a) * d; return circ(x, y, 29, '#8f1d10') + circ(x, y, 25, '#c23a22') + flecks(9, x, y, 20, ['#e88a66', '#9c2414'], 1.5, 3); })) + flecks(60, X, Y, 190, ['#3d7a2a']))],
  'wild-mushroom-pizza': ['#8a4a6b', () => pizza('#f1dfb6', melt(44, 180, ['#fff6dd', '#f8e6b6']), g('md', scatter(17, X, Y, 165, (x, y) => shroom(x, y, r(0.75, 1.05)))) + herbs(26, 180, 0.5))],
  'steak-chimichurri': ['#1f2f63', () => plate() + fries(18, X + 118, Y + 66, 36, 60, 70) + g('rough', times(7, (i) => at(X - 128 + i * 34, Y - 62 + i * 18, 28, `<rect x="-19" y="-78" width="38" height="156" rx="17" fill="#4a2413"/><rect x="-12" y="-68" width="24" height="136" rx="11" fill="${pick(['#b8453c', '#c4544a'])}"/>`))) + drizzle(`M${X - 146} ${Y - 40}Q${X - 60} ${Y - 40} ${X + 20} ${Y + 12}T${X + 90} ${Y + 50}`, '#5b8a26', 26) + flecks(90, X - 34, Y, 100, ['#3b6a17', '#79a838', '#c93b1c', '#dfe7a0'], 2, 5) + g('sm', scatter(12, X + 112, Y - 100, 46, (x, y) => leaf(x, y, r(1.1, 1.7))))],
  'butter-chicken': ['#2d7f74', () => bowl() + g('fine', circ(X, Y, 212, '#d9691f')) + g('rough', scatter(15, X, Y, 140, (x, y) => blob(x, y, r(34, 48), pick(['#c4571a', '#d9732b', '#b34a12']), { wob: 0.16 }))) + circ(X, Y, 206, '#e87b28', 'opacity=".28"') + drizzle(`M${X - 120} ${Y - 20}C${X - 90} ${Y - 130} ${X + 100} ${Y - 130} ${X + 112} ${Y - 10}S${X - 40} ${Y + 110} ${X - 62} ${Y + 20}S${X + 40} ${Y - 40} ${X + 46} ${Y + 14}`, '#fff0d8', 9) + herbs(16, 120, 0.75) + flecks(40, X, Y, 180, ['#a92c0d'])],
  'spaghetti-pomodoro': ['#d8573a', () => plate() + noodles(140, X, Y, 158, ['#f3d07a', '#ecc263', '#f8dc93'], 8) + g('rough', blob(X, Y - 6, 92, '#c9341a', { wob: 0.14, n: 14 })) + g('sm', times(5, (i) => circ(X + Math.cos(i * 1.3) * 54, Y - 6 + Math.sin(i * 1.3) * 48, 23, '#df4a2a'))) + g('sm', times(6, () => strand(X, Y, 130, '#f6d683', 8))) + g('sm', scatter(40, X, Y, 100, (x, y) => at(x, y, r(0, 360), `<rect x="-10" y="-2" width="20" height="4" fill="#fff6d9"/>`))) + g('sm', leaf(X - 10, Y - 20, 1.8) + leaf(X + 16, Y - 4, 1.6) + leaf(X - 4, Y + 16, 1.5))],
  'chocolate-tart': ['#e7a6b2', () => plate(240) + g('crisp', blob(X - 8, Y, 136, '#a8682c', { wob: 0.025, n: 36 })) + g('fine', circ(X - 8, Y, 116, '#3a1a0d')) + `<ellipse cx="${X - 44}" cy="${Y - 48}" rx="46" ry="20" fill="#fff" opacity=".2" transform="rotate(-35 ${X - 44} ${Y - 48})" filter="url(#blur)"/>` + g('sm', rasp(X - 24, Y + 8, 1.3) + rasp(X + 22, Y - 18, 1.2) + rasp(X + 16, Y + 34, 1.25) + leaf(X - 2, Y - 34, 1.1)) + g('md', blob(X + 142, Y + 84, 42, '#fffaf0', { wob: 0.09 })) + flecks(60, X - 8, Y, 104, ['#fff'], 1, 2.4)],
  'berry-cheesecake': ['#1f2f63', () => plate(240) + g('md', `<path d="M${X - 150} ${Y + 20}L${X + 120} ${Y - 104}Q${X + 164} ${Y + 10} ${X + 128} ${Y + 122}Z" fill="#fbeec6"/>`) + g('crisp', `<path d="M${X + 114} ${Y - 106}Q${X + 164} ${Y + 10} ${X + 124} ${Y + 126}L${X + 144} ${Y + 130}Q${X + 186} ${Y + 10} ${X + 134} ${Y - 114}Z" fill="#a8682c"/>`) + g('md', blob(X + 40, Y + 6, 74, '#8f1740', { wob: 0.18, ry: 62 })) + g('sm', scatter(9, X + 44, Y + 4, 52, (x, y) => rasp(x, y, 1.05)) + scatter(12, X + 40, Y + 6, 64, (x, y) => berry(x, y, 13, pick(['#33407e', '#45549a'])))) + g('sm', leaf(X + 60, Y - 30, 1)) + drizzle(`M${X - 110} ${Y + 104}Q${X - 20} ${Y + 150} ${X + 60} ${Y + 138}`, '#a51c4a', 9)],
  'mango-sorbet': ['#2d7f74', () => bowl(196) + g('crisp', circ(X - 54, Y + 30, 82, '#f5a21c') + circ(X + 58, Y + 34, 80, '#f8ae2e') + circ(X + 2, Y - 54, 84, '#fbb93d')) + g('md', scatter(10, X, Y + 14, 62, (x, y) => at(x, y, r(0, 90), '<rect x="-14" y="-14" width="28" height="28" rx="5" fill="#ffcb45"/>'))) + g('sm', leaf(X + 8, Y - 20, 1.5) + leaf(X + 32, Y - 4, 1.3) + leaf(X - 14, Y - 2, 1.2))],
  'mint-lemonade': ['#2d7f74', () => glass(['#fbf3b8', '#f6e88a', '#ecd95f'], ice(7) + wheel(372, 262, 48, 20) + wheel(436, 390, 46, 60) + times(8, () => leaf(X + r(-60, 60), r(190, 470), r(0.9, 1.4))), { back: straw('#1d3fa6'), front: g('sm', leaf(352, 98, 1.7) + leaf(384, 86, 1.8) + leaf(368, 120, 1.4)) })],
  'iced-latte': ['#e7a6b2', () => glass(['#fbf1e2', '#e9c9a0', '#a9672f', '#5b2e12', '#42200c'], ice(6), { back: straw('#101a33') }, [96, 70])],
  'hibiscus-iced-tea': ['#f0b429', () => glass(['#e2446a', '#c41f4a', '#8e0f33'], ice(7) + wheel(424, 300, 46, 20), { back: straw('#fff'), front: g('sm', wheel(484, 124, 46, 10)) })],
  'sparkling-water': ['#1d3fa6', () => glass(['#e9f6fb', '#cfe9f3', '#b3d9ea'], ice(6) + times(60, () => circ(X + r(-80, 80), r(180, 490), r(2, 6), '#fff', 'opacity=".8"')) + wheel(380, 250, 44, 0), { front: g('sm', lemon(486, 118, 44, -20)) }, [84, 78])],
};
function leafSeed() { return `<ellipse rx="7" ry="4" fill="#d9c08a"/>`; }

const HERO = ['margherita-pizza', 'salmon-rice-bowl', 'urban-smash-burger', 'spaghetti-pomodoro', 'mango-sorbet'];
const svg = (body, bg) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${DEFS}${bg ? `<rect width="${W}" height="${H}" fill="${bg}"/><radialGradient id="v" cx=".38" cy=".3" r=".85"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".2"/></radialGradient><rect width="${W}" height="${H}" fill="url(#v)"/>` : ''}${body}</svg>`;

mkdirSync(OUT, { recursive: true });
const only = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage();
const raster = (s, w, h, crop) => page.evaluate(async ([s, w, h, crop]) => {
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
  await img.decode();
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, ...crop, 0, 0, w, h);
  return c.toDataURL('image/webp', 0.86).split(',')[1];
}, [s, w, h, crop]);
let i = 0;
for (const [slug, [bg, draw]] of Object.entries(D)) {
  seed = 7919 * ++i;
  if (only.length && !only.includes(slug)) continue;
  const body = draw();
  writeFileSync(path.join(OUT, `${slug}.webp`), Buffer.from(await raster(svg(body, bg), W, H, [0, 0, W, H]), 'base64'));
  if (HERO.includes(slug)) writeFileSync(path.join(OUT, `cutout-${slug}.webp`), Buffer.from(await raster(svg(body), 720, 720, [100, 0, 600, 600]), 'base64'));
}
await browser.close();
console.log(`Wrote ${only.length || i} dish images to ${OUT}`);
