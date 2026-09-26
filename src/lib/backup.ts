import type { ZipEntry } from './zip.js';

export interface BackupData {
    staff: any | null;
    company: any | null;
    clients: any[];
    appointments: any[];
    sales: any[];
    fileNames: string[];
}

// Minimal ZIP reader (STORE + DEFLATE via DecompressionStream), matching
// src/lib/zip.ts's writer. Enough for our own backups.
const SIG_LFH = 0x04034b50;
const SIG_CDH = 0x02014b50;
const SIG_EOCD = 0x06054b50;

interface CentralEntry {
    name: string;
    method: number;
    compressedSize: number;
    uncompressedSize: number;
    localHeaderOffset: number;
}

function findEocd(bytes: Uint8Array): number {
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
        if (
            bytes[i] === 0x50 && bytes[i + 1] === 0x4b &&
            bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06
        ) return i;
    }
    throw new Error('Not a ZIP file (no end of central directory).');
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([data.buffer as ArrayBuffer]).stream().pipeThrough(ds);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
}

async function readZipEntries(bytes: Uint8Array): Promise<ZipEntry[]> {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const eocd = findEocd(bytes);
    const count = view.getUint16(eocd + 10, true);
    let cdOffset = view.getUint32(eocd + 16, true);

    const dec = new TextDecoder();
    const central: CentralEntry[] = [];
    for (let i = 0; i < count; i++) {
        if (view.getUint32(cdOffset, true) !== SIG_CDH) throw new Error('Corrupt ZIP central directory.');
        const method = view.getUint16(cdOffset + 10, true);
        const compressedSize = view.getUint32(cdOffset + 20, true);
        const uncompressedSize = view.getUint32(cdOffset + 24, true);
        const nameLen = view.getUint16(cdOffset + 28, true);
        const extraLen = view.getUint16(cdOffset + 30, true);
        const commentLen = view.getUint16(cdOffset + 32, true);
        const localHeaderOffset = view.getUint32(cdOffset + 42, true);
        const name = dec.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
        central.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
        cdOffset += 46 + nameLen + extraLen + commentLen;
    }

    const out: ZipEntry[] = [];
    for (const e of central) {
        const lh = e.localHeaderOffset;
        if (view.getUint32(lh, true) !== SIG_LFH) throw new Error(`Corrupt ZIP entry: ${e.name}`);
        const nameLen = view.getUint16(lh + 26, true);
        const extraLen = view.getUint16(lh + 28, true);
        const dataStart = lh + 30 + nameLen + extraLen;
        const raw = bytes.subarray(dataStart, dataStart + e.compressedSize);
        const data = e.method === 0 ? raw : e.method === 8 ? await inflate(raw) : null;
        if (data === null) throw new Error(`Unsupported compression method ${e.method} for ${e.name}.`);
        out.push({ name: e.name, data });
    }
    return out;
}

function parseJsonl(text: string): any[] {
    const out: any[] = [];
    for (const line of text.split('\n')) {
        const t = line.trim();
        if (t === '') continue;
        try {
            out.push(JSON.parse(t));
        } catch {
            /* skip unparseable lines */
        }
    }
    return out;
}

function ingestFile(name: string, text: string, into: BackupData): void {
    into.fileNames.push(name);
    if (name.endsWith('staff.json')) {
        try { into.staff = JSON.parse(text); } catch { /* ignore */ }
    } else if (name.endsWith('company.json')) {
        try { into.company = JSON.parse(text); } catch { /* ignore */ }
    } else if (name.includes('clients')) {
        into.clients.push(...parseJsonl(text));
    } else if (name.includes('appointments') && name.includes('details')) {
        into.appointments.push(...parseJsonl(text));
    } else if (name.includes('sale-details')) {
        into.sales.push(...parseJsonl(text));
    }
}

export async function parseBackupFiles(files: File[]): Promise<BackupData> {
    const data: BackupData = { staff: null, company: null, clients: [], appointments: [], sales: [], fileNames: [] };
    const dec = new TextDecoder();

    for (const file of files) {
        if (file.name.toLowerCase().endsWith('.zip')) {
            const bytes = new Uint8Array(await file.arrayBuffer());
            const entries = await readZipEntries(bytes);
            for (const entry of entries) {
                ingestFile(entry.name, dec.decode(entry.data), data);
            }
        } else {
            ingestFile(file.name, await file.text(), data);
        }
    }
    return data;
}