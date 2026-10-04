import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const noClean = process.argv.includes('--no-clean');
if (!noClean) await rm('dist', { recursive: true, force: true });

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

execFileSync(npx, ['tsc'], { stdio: 'inherit' });
execFileSync(npx, [
    'tailwindcss',
    '-c', 'tailwind.config.cjs',
    '-i', 'src/styles/tailwind.css',
    '-o', 'dist/styles.css',
    '--minify',
], { stdio: 'inherit' });

const STATIC_EXTS = new Set(['.html', '.json', '.woff2']);
async function walk(dir) {
    for (const e of await readdir(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { await walk(p); continue; }
        if (!STATIC_EXTS.has(path.extname(e.name))) continue;
        const out = path.join('dist', path.relative('src', p));
        await mkdir(path.dirname(out), { recursive: true });
        await cp(p, out);
    }
}
await walk('src');

// Bundled fonts (OFL-licensed): never hotlink Google Fonts from the extension.
const FONTS = [
    ['node_modules/@fontsource/bangers/files/bangers-latin-400-normal.woff2', 'dist/fonts/bangers-latin-400-normal.woff2'],
    ['node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'dist/fonts/inter-latin-wght-normal.woff2'],
];
for (const [from, to] of FONTS) {
    await mkdir(path.dirname(to), { recursive: true });
    await cp(from, to);
}

// Every icon PNG (logo, store icon, toolbar states, animation frames).
execFileSync(process.execPath, ['scripts/icons.mjs'], { stdio: 'inherit' });

console.log('Built → dist/');