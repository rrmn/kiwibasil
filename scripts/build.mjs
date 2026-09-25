import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const noClean = process.argv.includes('--no-clean');
if (!noClean) await rm('dist', { recursive: true, force: true });

execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['tsc'], { stdio: 'inherit' });

const STATIC_EXTS = new Set(['.html', '.css', '.json']);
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
console.log('Built → dist/');