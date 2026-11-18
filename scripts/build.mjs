// Builds the extension into dist/.
//
//   node scripts/build.mjs             development build (with source maps)
//   node scripts/build.mjs --release   store build: no source maps
//   node scripts/build.mjs --no-clean  keep dist/ (used by npm run watch)
//
// The version in dist/manifest.json always comes from package.json, so
// `npm version patch|minor|major` is the only place a release number changes.

import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const args = new Set(process.argv.slice(2));
const noClean = args.has('--no-clean');
const release = args.has('--release');

if (!noClean) await rm('dist', { recursive: true, force: true });

// Run the tools through node directly: works the same on macOS, Linux and
// Windows (no npx, no .cmd shims).
const run = (script, scriptArgs) => execFileSync(process.execPath, [script, ...scriptArgs], { stdio: 'inherit' });

run('node_modules/typescript/bin/tsc', release ? ['--sourceMap', 'false'] : []);
run('node_modules/tailwindcss/lib/cli.js', [
    '-c', 'tailwind.config.cjs',
    '-i', 'src/styles/tailwind.css',
    '-o', 'dist/styles.css',
    '--minify',
]);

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
// The OFL requires the license to travel with the font files.
const FONTS = [
    ['node_modules/@fontsource/bangers/files/bangers-latin-400-normal.woff2', 'dist/fonts/bangers-latin-400-normal.woff2'],
    ['node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'dist/fonts/inter-latin-wght-normal.woff2'],
    ['node_modules/@fontsource/bangers/LICENSE', 'dist/fonts/LICENSE-bangers.txt'],
    ['node_modules/@fontsource-variable/inter/LICENSE', 'dist/fonts/LICENSE-inter.txt'],
];
for (const [from, to] of FONTS) {
    await mkdir(path.dirname(to), { recursive: true });
    await cp(from, to);
}

// Every icon PNG (logo, store icon, toolbar states, animation frames).
run('scripts/icons.mjs', []);

// ---------------------------------------------------------------------------
// Manifest: inject the version, then check what Chrome and the store check.
// ---------------------------------------------------------------------------

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const manifest = JSON.parse(await readFile('src/manifest.json', 'utf8'));
manifest.version = pkg.version;
await writeFile('dist/manifest.json', JSON.stringify(manifest, null, 4) + '\n');

const problems = [];
if (!/^\d+(\.\d+){0,3}$/.test(manifest.version)) problems.push(`version "${manifest.version}" must be 1 to 4 dot-separated numbers`);
if (manifest.name.length > 75) problems.push(`name is ${manifest.name.length} characters (max 75)`);
if ((manifest.short_name ?? '').length > 12) problems.push(`short_name is ${manifest.short_name.length} characters (max 12 shows untruncated)`);
if (manifest.description.length > 132) problems.push(`description is ${manifest.description.length} characters (max 132)`);

const referenced = [
    ...Object.values(manifest.icons ?? {}),
    ...Object.values(manifest.action?.default_icon ?? {}),
    manifest.action?.default_popup,
    manifest.background?.service_worker,
    ...(manifest.content_scripts ?? []).flatMap((c) => [...(c.js ?? []), ...(c.css ?? [])]),
].filter(Boolean);
for (const file of referenced) {
    try {
        await stat(path.join('dist', file));
    } catch {
        problems.push(`manifest points to ${file}, which is not in dist/`);
    }
}

if (release) {
    const maps = [];
    async function findMaps(dir) {
        for (const e of await readdir(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) await findMaps(p);
            else if (e.name.endsWith('.map')) maps.push(p);
        }
    }
    await findMaps('dist');
    if (maps.length > 0) problems.push(`release build contains source maps: ${maps.join(', ')}`);
}

if (problems.length > 0) {
    console.error(`\nBuild check failed:\n- ${problems.join('\n- ')}`);
    process.exit(1);
}

console.log(`Built ${manifest.name} ${manifest.version}${release ? ' (release)' : ''} → dist/`);
