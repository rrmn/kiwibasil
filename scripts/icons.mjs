// KiwiBasil icon generator: the single source of truth for every toolbar pixel.
//
//   node scripts/icons.mjs                       → dist/icons/*.png + index.json
//   node scripts/icons.mjs --write-svg --preview → also assets/toolbar/*.svg + preview/icons.html
//   node scripts/icons.mjs --selftest            → magenta versions of every state (wiring test)
//
// Toolbar icons must be static images, so animations are rendered here as
// individual PNG frames; the service worker cycles them via chrome.action.setIcon.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const argv = new Set(process.argv.slice(2));
const WRITE_SVG = argv.has('--write-svg');
const PREVIEW = argv.has('--preview');
const SELFTEST = argv.has('--selftest');

const OUT_DIR = SELFTEST ? 'dist/icons-selftest' : 'dist/icons';
const SVG_DIR = 'assets/toolbar';
const PREVIEW_FILE = 'preview/icons.html';

/** Read at runtime by src/background/icon.ts, so timing can never drift. */
const TIMING = { syncFrames: 15, syncFrameMs: 100, celebrateFrames: 12, celebrateFrameMs: 60 };

const STATIC_STATES = ['inactive', 'ready', 'disconnected', 'paused', 'synced', 'stale', 'error'];

const f = (n) => Number(n.toFixed(3));
const clamp = (x) => Math.max(0, Math.min(1, x));
const easeInOutCubic = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeInCubic = (x) => x * x * x;
const easeOutCubic = (x) => 1 - Math.pow(1 - x, 3);
const backOut = (x) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

// ---------------------------------------------------------------------------
// Geometry (hand-tuned per size; 16 is redrawn, never downsampled)
// ---------------------------------------------------------------------------

const GEO = {
    32: {
        cx: 13, cy: 18.5, rSkin: 12.5, rFlesh: 10.8, rim: { r: 10.4, w: 0.6 },
        fleshStops: [0, 0.32, 0.7, 1], core: [3, 2.7], seedY: 12.9, seed: [0.75, 1.25], seeds: 10,
        gloss: { d: 'M4.7 15.5A8.8 8.8 0 0 1 10 10.2', w: 0.9, op: 0.55 },
        leaf: { t: 'translate(21 9.6) rotate(-55)', d: 'M0 0C2.7 -3.7 8 -4 11.2 0C8 3.2 2.7 3 0 0Z', strokeW: 0.4, vein: 'M0.6 0H10.6', veinW: 0.6 },
        skinGrad: [2, 7, 22, 31], leafGrad: [0, -4, 11, 3.2],
        badge: { cx: 25, cy: 25, r: 6.5, cut: 8.25 },
        spinner: { r: 3.3, w: 1.5 },
        check: { pts: [[21.9, 25.1], [24.1, 27.3], [28.1, 22.9]], w: 1.8 },
        ringW: 1.1,
    },
    16: {
        cx: 6.5, cy: 9.5, rSkin: 6.2, rFlesh: 5.3, rim: null,
        fleshStops: [0, 0.35, 0.72, 1], core: [1.5, 1.35], seedY: 6.6, seed: [0.42, 0.7], seeds: 8,
        gloss: { d: 'M2.4 8A4.4 4.4 0 0 1 4.6 5.5', w: 0.6, op: 0.5 },
        leaf: { t: 'translate(10.4 5.1) rotate(-55)', d: 'M0 0C1.35 -1.85 4 -2 5.6 0C4 1.6 1.35 1.5 0 0Z', strokeW: 0, vein: 'M0.3 0H5.3', veinW: 0.4 },
        skinGrad: [1, 3.5, 11, 15.5], leafGrad: [0, -2, 5.6, 1.6],
        badge: { cx: 12.3, cy: 12.3, r: 3.4, cut: 4.3 },
        spinner: { r: 1.75, w: 0.95 },
        check: { pts: [[10.8, 12.4], [11.8, 13.4], [13.8, 11.3]], w: 1.1 },
        ringW: 0.65,
    },
};

const COLOR = {
    flesh: ['#FEFCE8', '#D9F99D', '#84CC16', '#4D7C0F'],
    skin: ['#A47148', '#5B3A1E'],
    leaf: ['#86EFAC', '#22C55E', '#15803D'],
    core: '#FFFBEB', seed: '#1C1917', rim: '#ECFCCB',
    leafStroke: '#166534', vein: '#DCFCE7', veinOp: { 16: 0.85, 32: 0.85 },
};

const SLEEP = {
    flesh: ['#FAFAF9', '#E7E9E1', '#B6BDA9', '#7D8672'],
    skin: ['#A8A29E', '#6B6560'],
    leaf: ['#D6D9CF', '#A5AD98', '#6F7765'],
    core: '#FFFFFF', seed: '#57534E', rim: '#F5F5F4',
    leafStroke: '#57534E', vein: '#F5F5F4', veinOp: { 16: 0.8, 32: 0.85 },
};

/** Loud magenta recolor for the wiring self-test. */
const TEST = {
    flesh: ['#FDF4FF', '#F5D0FE', '#E879F9', '#A21CAF'],
    skin: ['#7E22CE', '#4A044E'],
    leaf: ['#F0ABFC', '#D946EF', '#86198F'],
    core: '#FDF4FF', seed: '#3B0764', rim: '#FAE8FF',
    leafStroke: '#701A75', vein: '#FAE8FF', veinOp: { 16: 0.85, 32: 0.85 },
};

const badgeRecolor = (svg) =>
    svg
        .replaceAll('#F97316', '#C026D3')
        .replaceAll('#64748B', '#7C3AED')
        .replaceAll('#F59E0B', '#DB2777')
        .replaceAll('#EF4444', '#BE123C')
        .replaceAll('#22C55E', '#A21CAF')
        .replaceAll('#4ADE80', '#E879F9')
        .replaceAll('#16A34A', '#86198F')
        .replaceAll('#38BDF8', '#E879F9')
        .replaceAll('#0284C7', '#A21CAF')
        .replaceAll('#0EA5E9', '#C026D3');

// ---------------------------------------------------------------------------
// Kiwi base
// ---------------------------------------------------------------------------

function kiwiDefs(size, p) {
    const g = GEO[size];
    const [sx1, sy1, sx2, sy2] = g.skinGrad;
    const [lx1, ly1, lx2, ly2] = g.leafGrad;
    return (
        `<radialGradient id="kf" cx="${g.cx}" cy="${g.cy}" r="${g.rFlesh}" gradientUnits="userSpaceOnUse">` +
        p.flesh.map((c, i) => `<stop offset="${g.fleshStops[i]}" stop-color="${c}"/>`).join('') +
        `</radialGradient>` +
        `<linearGradient id="ks" x1="${sx1}" y1="${sy1}" x2="${sx2}" y2="${sy2}" gradientUnits="userSpaceOnUse">` +
        `<stop offset="0" stop-color="${p.skin[0]}"/><stop offset="1" stop-color="${p.skin[1]}"/></linearGradient>` +
        `<linearGradient id="kl" x1="${lx1}" y1="${ly1}" x2="${lx2}" y2="${ly2}" gradientUnits="userSpaceOnUse">` +
        `<stop offset="0" stop-color="${p.leaf[0]}"/><stop offset="0.5" stop-color="${p.leaf[1]}"/><stop offset="1" stop-color="${p.leaf[2]}"/></linearGradient>`
    );
}

function kiwiBody(size, p) {
    const g = GEO[size];
    const seeds = Array.from({ length: g.seeds }, (_, i) => {
        const a = (i * 360) / g.seeds;
        const rot = a === 0 ? '' : ` transform="rotate(${f(a)} ${g.cx} ${g.cy})"`;
        return `<ellipse cx="${g.cx}" cy="${g.seedY}" rx="${g.seed[0]}" ry="${g.seed[1]}"${rot}/>`;
    }).join('');
    const leafStroke = g.leaf.strokeW > 0
        ? ` stroke="${p.leafStroke}" stroke-opacity="0.5" stroke-width="${g.leaf.strokeW}"`
        : '';
    return (
        `<circle cx="${g.cx}" cy="${g.cy}" r="${g.rSkin}" fill="url(#ks)"/>` +
        `<circle cx="${g.cx}" cy="${g.cy}" r="${g.rFlesh}" fill="url(#kf)"/>` +
        (g.rim ? `<circle cx="${g.cx}" cy="${g.cy}" r="${g.rim.r}" fill="none" stroke="${p.rim}" stroke-opacity="0.6" stroke-width="${g.rim.w}"/>` : '') +
        `<ellipse cx="${g.cx}" cy="${g.cy}" rx="${g.core[0]}" ry="${g.core[1]}" fill="${p.core}"/>` +
        `<g fill="${p.seed}">${seeds}</g>` +
        `<path d="${g.gloss.d}" fill="none" stroke="#FFFFFF" stroke-opacity="${g.gloss.op}" stroke-width="${g.gloss.w}" stroke-linecap="round"/>` +
        `<g transform="${g.leaf.t}">` +
        `<path d="${g.leaf.d}" fill="url(#kl)"${leafStroke}/>` +
        `<path d="${g.leaf.vein}" fill="none" stroke="${p.vein}" stroke-opacity="${p.veinOp[size]}" stroke-width="${g.leaf.veinW}" stroke-linecap="round"/>` +
        `</g>`
    );
}

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------

const STATIC_BADGES = {
    disconnected: {
        32: '<circle cx="25" cy="25" r="6.5" fill="#F97316"/>' +
            '<path d="M23.3 24.6V23.4A1.7 1.7 0 0 1 26.7 23.4V24.6" fill="none" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round"/>' +
            '<rect x="22.4" y="24.4" width="5.2" height="3.8" rx="0.8" fill="#FFFFFF"/>' +
            '<circle cx="25" cy="26.2" r="0.6" fill="#F97316"/>',
        16: '<circle cx="12.3" cy="12.3" r="3.4" fill="#F97316"/>' +
            '<path d="M11.45 12.2V11.6A0.85 0.85 0 0 1 13.15 11.6V12.2" fill="none" stroke="#FFFFFF" stroke-width="0.75" stroke-linecap="round"/>' +
            '<rect x="10.9" y="12.1" width="2.8" height="2.05" rx="0.45" fill="#FFFFFF"/>',
    },
    paused: {
        32: '<circle cx="25" cy="25" r="6.5" fill="#64748B"/>' +
            '<rect x="22.9" y="22" width="1.6" height="6" rx="0.6" fill="#FFFFFF"/>' +
            '<rect x="25.5" y="22" width="1.6" height="6" rx="0.6" fill="#FFFFFF"/>',
        16: '<circle cx="12.3" cy="12.3" r="3.4" fill="#64748B"/>' +
            '<rect x="11.05" y="10.8" width="0.95" height="3" rx="0.3" fill="#FFFFFF"/>' +
            '<rect x="12.6" y="10.8" width="0.95" height="3" rx="0.3" fill="#FFFFFF"/>',
    },
    stale: {
        32: '<circle cx="25" cy="25" r="6.5" fill="#F59E0B"/>' +
            '<circle cx="25" cy="25" r="3.3" fill="none" stroke="#FFFFFF" stroke-width="1.2"/>' +
            '<path d="M25 23.1V25L26.4 26" fill="none" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>',
        16: '<circle cx="12.3" cy="12.3" r="3.4" fill="#F59E0B"/>' +
            '<circle cx="12.3" cy="12.3" r="1.75" fill="none" stroke="#FFFFFF" stroke-width="0.8"/>' +
            '<path d="M12.3 11.4V12.4H13.1" fill="none" stroke="#FFFFFF" stroke-width="0.75" stroke-linecap="round" stroke-linejoin="round"/>',
    },
    error: {
        32: '<circle cx="25" cy="25" r="6.5" fill="#EF4444"/>' +
            '<path d="M25 21.9V25.6" fill="none" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round"/>' +
            '<circle cx="25" cy="28" r="1.05" fill="#FFFFFF"/>',
        16: '<circle cx="12.3" cy="12.3" r="3.4" fill="#EF4444"/>' +
            '<path d="M12.3 10.6V12.7" fill="none" stroke="#FFFFFF" stroke-width="1.1" stroke-linecap="round"/>' +
            '<circle cx="12.3" cy="14.2" r="0.6" fill="#FFFFFF"/>',
    },
};

/** Green check badge; p = how much of the check is drawn (0..1). */
function syncedArt(size, p = 1) {
    const g = GEO[size];
    const { cx, cy, r } = g.badge;
    const pts = g.check.pts;
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const d = `M${pts.map(([x, y]) => `${x} ${y}`).join('L')}`;
    const defs = size === 32
        ? `<linearGradient id="kok" x1="19" y1="19" x2="31" y2="31" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#4ADE80"/><stop offset="1" stop-color="#16A34A"/></linearGradient>`
        : '';
    const fill = size === 32 ? 'url(#kok)' : '#22C55E';
    let check = '';
    if (p >= 0.999) {
        check = `<path d="${d}" fill="none" stroke="#FFFFFF" stroke-width="${g.check.w}" stroke-linecap="round" stroke-linejoin="round"/>`;
    } else if (p > 0.001) {
        check = `<path d="${d}" fill="none" stroke="#FFFFFF" stroke-width="${g.check.w}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${f(len * p)} ${f(len)}"/>`;
    }
    return { defs, body: `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"/>${check}` };
}

/** Material-style indeterminate arc: head races ahead, tail catches up, seamless loop. */
function spinnerAngles(t) {
    const head = t < 0.5 ? easeInOutCubic(t / 0.5) : 1;
    const tail = t < 0.5 ? 0 : easeInOutCubic((t - 0.5) / 0.5);
    const rot = t * 110; // 250 (sweep) + 110 (rotation) = 360 → frame N ≡ frame 0
    return { a0: rot + tail * 250, a1: rot + head * 250 + 18 };
}

function arc(cx, cy, r, a0, a1) {
    const rad = (a) => ((a - 90) * Math.PI) / 180;
    const x0 = cx + r * Math.cos(rad(a0));
    const y0 = cy + r * Math.sin(rad(a0));
    const x1 = cx + r * Math.cos(rad(a1));
    const y1 = cy + r * Math.sin(rad(a1));
    const large = a1 - a0 > 180 ? 1 : 0;
    return `M${f(x0)} ${f(y0)}A${r} ${r} 0 ${large} 1 ${f(x1)} ${f(y1)}`;
}

function syncingArt(size, t) {
    const g = GEO[size];
    const { cx, cy, r } = g.badge;
    const { a0, a1 } = spinnerAngles(t);
    const defs =
        `<linearGradient id="ksky" x1="${f(cx - r)}" y1="${f(cy - r)}" x2="${f(cx + r)}" y2="${f(cy + r)}" gradientUnits="userSpaceOnUse">` +
        `<stop offset="0" stop-color="#38BDF8"/><stop offset="1" stop-color="#0284C7"/></linearGradient>`;
    const body =
        `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#ksky)"/>` +
        `<circle cx="${cx}" cy="${cy}" r="${g.spinner.r}" fill="none" stroke="#FFFFFF" stroke-opacity="0.28" stroke-width="${g.spinner.w}"/>` +
        `<path d="${arc(cx, cy, g.spinner.r, a0, a1)}" fill="none" stroke="#FFFFFF" stroke-width="${g.spinner.w}" stroke-linecap="round"/>`;
    return { defs, body };
}

function scaled(size, s, body) {
    const { cx, cy } = GEO[size].badge;
    if (Math.abs(s - 1) < 1e-6) return body;
    return `<g transform="translate(${cx} ${cy}) scale(${f(s)}) translate(${-cx} ${-cy})">${body}</g>`;
}

// ---------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------

/**
 * badge: { defs, body, scale, overlay } | null
 * The badge punches a transparent gap (knockout) into the kiwi; the gap
 * tracks the badge scale so animations open and close the hole naturally.
 */
function compose(size, palette, badge) {
    const g = GEO[size];
    let defs = kiwiDefs(size, palette);
    let body = kiwiBody(size, palette);

    if (badge) {
        const s = badge.scale ?? 1;
        const cutR = g.badge.r * s + (g.badge.cut - g.badge.r);
        defs += badge.defs ?? '';

        if (cutR > 0.05) {
            defs +=
                `<mask id="kcut" maskUnits="userSpaceOnUse" x="0" y="0" width="${size}" height="${size}">` +
                `<rect width="${size}" height="${size}" fill="#FFFFFF"/>` +
                `<circle cx="${g.badge.cx}" cy="${g.badge.cy}" r="${f(cutR)}" fill="#000000"/></mask>`;
            body = `<g mask="url(#kcut)">${body}</g>`;
        }

        body += scaled(size, s, badge.body) + (badge.overlay ?? '');
    }

    const scale = 1.1;
    const c = size / 2;
    body = `<g transform="translate(${c} ${c}) scale(${scale}) translate(${-c} ${-c})">${body}</g>`;

    let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><defs>${defs}</defs>${body}</svg>`;
    if (SELFTEST) svg = badgeRecolor(svg);
    return svg;
}

function staticSvg(state, size) {
    if (state === 'inactive') return compose(size, SELFTEST ? TEST : SLEEP, null);
    if (state === 'ready') return compose(size, SELFTEST ? TEST : COLOR, null);
    if (state === 'synced') return compose(size, SELFTEST ? TEST : COLOR, syncedArt(size, 1));
    return compose(size, SELFTEST ? TEST : COLOR, { body: STATIC_BADGES[state][size] });
}

function syncingSvg(size, i) {
    return compose(size, SELFTEST ? TEST : COLOR, syncingArt(size, i / TIMING.syncFrames));
}

/** Spinner collapses into its hole, then the check springs out with a ring pulse. */
function celebrateSvg(size, i) {
    const n = TIMING.celebrateFrames;
    const pre = 4;
    const g = GEO[size];
    if (i < pre) {
        const u = i / (pre - 1);
        const art = syncingArt(size, i / TIMING.syncFrames); // continues from spinner frame 0
        return compose(size, SELFTEST ? TEST : COLOR, { ...art, scale: 1 - 0.8 * easeInCubic(u) });
    }
    const u = (i - pre) / (n - pre - 1);
    const scale = u < 0.55 ? 0.2 + 0.8 * backOut(u / 0.55) : 1;
    const p = clamp((u - 0.2) / 0.5);
    const v = (u - 0.3) / 0.55;
    const art = syncedArt(size, p);
    let overlay = '';
    if (v > 0 && v < 1) {
        const rr = g.badge.r * (1 + 0.38 * easeOutCubic(v));
        overlay = `<circle cx="${g.badge.cx}" cy="${g.badge.cy}" r="${f(rr)}" fill="none" stroke="#4ADE80" stroke-opacity="${f(0.6 * (1 - v))}" stroke-width="${g.ringW}"/>`;
    }
    return compose(size, SELFTEST ? TEST : COLOR, { ...art, scale, overlay });
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

function toPng(svg, width) {
    return new Resvg(svg, {
        fitTo: { mode: 'width', value: width },
        font: { loadSystemFonts: false },
    }).render().asPng();
}

const entries = []; // { name, svg, width, frame?, noSvgCopy? }

for (const size of [16, 32]) {
    for (const state of STATIC_STATES) entries.push({ name: `${state}-${size}`, svg: staticSvg(state, size), width: size });
    entries.push({ name: `syncing-${size}`, svg: syncingSvg(size, 0), width: size }); // static fallback
    for (let i = 0; i < TIMING.syncFrames; i++) entries.push({ name: `syncing-${size}-${i}`, svg: syncingSvg(size, i), width: size, frame: true });
    for (let i = 0; i < TIMING.celebrateFrames; i++) entries.push({ name: `celebrate-${size}-${i}`, svg: celebrateSvg(size, i), width: size, frame: true });
}

if (!SELFTEST) {
    async function readAsset(file) {
        try {
            return await readFile(file, 'utf8');
        } catch {
            throw new Error(`Missing ${file}. The logo sources live in assets/.`);
        }
    }
    const logoSvg = await readAsset('assets/logo.svg');
    const storeSvg = await readAsset('assets/icon-128.svg');
    for (const w of [48, 64, 128, 256]) entries.push({ name: `logo-${w}`, svg: logoSvg, width: w, noSvgCopy: true });
    entries.push({ name: 'icon-128', svg: storeSvg, width: 128, noSvgCopy: true });
}

await mkdir(OUT_DIR, { recursive: true });
await Promise.all(entries.map((e) => writeFile(path.join(OUT_DIR, `${e.name}.png`), toPng(e.svg, e.width))));
await writeFile(path.join(OUT_DIR, 'index.json'), JSON.stringify({ ...TIMING, states: STATIC_STATES }, null, 2) + '\n');

if (WRITE_SVG && !SELFTEST) {
    await mkdir(path.join(SVG_DIR, 'frames'), { recursive: true });
    await Promise.all(
        entries
            .filter((e) => !e.noSvgCopy)
            .map((e) => writeFile(path.join(SVG_DIR, e.frame ? 'frames' : '', `${e.name}.svg`), e.svg + '\n')),
    );
}

if (PREVIEW && !SELFTEST) {
    const rows = [...STATIC_STATES, 'syncing', 'celebrate'];
    const cell = (state, size, px, bg) => {
        const anim = state === 'syncing' || state === 'celebrate';
        const src = anim ? `../dist/icons/${state}-${size}-0.png` : `../dist/icons/${state}-${size}.png`;
        const data = anim ? ` data-anim="${state}" data-size="${size}"` : '';
        return `<td style="background:${bg}"><img src="${src}"${data} width="${px}" height="${px}" class="${px > 32 ? 'px' : ''}"></td>`;
    };
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>KiwiBasil icons</title>
<style>
body{font:13px/1.4 system-ui,sans-serif;margin:32px;color:#1e293b}
table{border-collapse:separate;border-spacing:6px}
th{font-weight:600;text-align:left;padding:4px 8px;color:#64748b}
td{padding:10px 14px;border-radius:10px;text-align:center}
img.px{image-rendering:pixelated}
button{margin:16px 0;padding:8px 16px;border-radius:999px;border:1px solid #cbd5e1;background:#fff;cursor:pointer}
</style></head><body>
<h1>KiwiBasil toolbar icons</h1>
<p>Light and dark Chrome toolbars. “2x” shows the 32 px file at 16 CSS px, exactly as HiDPI Chrome does. Zoom columns are pixel-exact.</p>
<button id="replay">Replay celebration</button>
<table>
<tr><th>state</th><th>16 · light</th><th>2x · light</th><th>16 · dark</th><th>2x · dark</th><th>16 zoom</th><th>32 zoom</th></tr>
${rows.map((s) => `<tr><th>${s}</th>${cell(s, 16, 16, '#FFFFFF')}${cell(s, 32, 16, '#FFFFFF')}${cell(s, 16, 16, '#35363A')}${cell(s, 32, 16, '#35363A')}${cell(s, 16, 128, '#F1F5F9')}${cell(s, 32, 128, '#F1F5F9')}</tr>`).join('\n')}
</table>
<script>
const T = ${JSON.stringify(TIMING)};
let sync = 0, cel = 0;
function paint(kind, i) {
  document.querySelectorAll('img[data-anim="' + kind + '"]').forEach((img) => {
    img.src = '../dist/icons/' + kind + '-' + img.dataset.size + '-' + i + '.png';
  });
}
setInterval(() => { sync = (sync + 1) % T.syncFrames; paint('syncing', sync); }, T.syncFrameMs);
function celebrate() {
  cel = 0;
  const tick = () => { paint('celebrate', cel); cel++; if (cel < T.celebrateFrames) setTimeout(tick, T.celebrateFrameMs); };
  tick();
}
document.getElementById('replay').onclick = celebrate;
setInterval(celebrate, 3000);
celebrate();
</script></body></html>`;
    await mkdir(path.dirname(PREVIEW_FILE), { recursive: true });
    await writeFile(PREVIEW_FILE, html);
}

console.log(
    `Icons → ${OUT_DIR} (${entries.length} PNGs)` +
    (WRITE_SVG && !SELFTEST ? `, SVG sources → ${SVG_DIR}` : '') +
    (PREVIEW && !SELFTEST ? `, preview → ${PREVIEW_FILE}` : '') +
    (SELFTEST ? ' (selftest palette)' : ''),
);