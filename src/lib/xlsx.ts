import { buildZip, type ZipEntry } from './zip.js';
import type { Cell, Sheet } from './sheets.js';

const XML_HDR = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

function colLetter(idx: number): string {
    let s = '';
    let n = idx + 1;
    while (n > 0) {
        const m = (n - 1) % 26;
        s = String.fromCharCode(65 + m) + s;
        n = Math.floor((n - 1) / 26);
    }
    return s;
}

function escapeXml(s: string): string {
    return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        // Strip characters that are illegal in XML 1.0 (common cause of "repair" prompts).
        // eslint-disable-next-line no-control-regex
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '');
}

const STYLE_DEFAULT = 0;
const STYLE_HEADER = 1;
const STYLE_MONEY = 2;

function cellXml(ref: string, v: Cell, style?: number): string {
    if (v === null || v === undefined || v === '') return '';
    const s = style != null && style !== STYLE_DEFAULT ? ` s="${style}"` : '';
    if (typeof v === 'number') {
        if (!Number.isFinite(v)) return '';
        return `<c r="${ref}"${s}><v>${v}</v></c>`;
    }
    if (typeof v === 'boolean') {
        return `<c r="${ref}"${s} t="b"><v>${v ? 1 : 0}</v></c>`;
    }
    return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(v))}</t></is></c>`;
}

function sheetXml(sheet: Sheet): string {
    const colCount = sheet.headers.length;
    const money = new Set(sheet.moneyCols ?? []);

    // Estimate column widths from the header + first 300 rows.
    const widths = sheet.headers.map((h, i) => {
        let w = (h ?? '').length;
        const sample = Math.min(sheet.rows.length, 300);
        for (let r = 0; r < sample; r++) {
            const v = sheet.rows[r]?.[i];
            if (v == null) continue;
            const len = String(v).length;
            if (len > w) w = len;
        }
        return Math.min(Math.max(w + 2, 8), 55);
    });

    const parts: string[] = [];
    parts.push(XML_HDR);
    parts.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">');
    parts.push(
        '<sheetViews><sheetView workbookViewId="0">' +
        '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
        '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/>' +
        '</sheetView></sheetViews>',
    );
    parts.push('<cols>');
    widths.forEach((w, i) => parts.push(`<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`));
    parts.push('</cols>');
    parts.push('<sheetData>');

    parts.push('<row r="1">');
    sheet.headers.forEach((h, i) => {
        parts.push(cellXml(`${colLetter(i)}1`, h, STYLE_HEADER));
    });
    parts.push('</row>');

    for (let r = 0; r < sheet.rows.length; r++) {
        const rn = r + 2;
        parts.push(`<row r="${rn}">`);
        const row = sheet.rows[r];
        for (let i = 0; i < row.length; i++) {
            parts.push(cellXml(`${colLetter(i)}${rn}`, row[i], money.has(i) ? STYLE_MONEY : undefined));
        }
        parts.push('</row>');
    }

    parts.push('</sheetData>');
    if (colCount > 0) {
        parts.push(`<autoFilter ref="A1:${colLetter(colCount - 1)}${sheet.rows.length + 1}"/>`);
    }
    parts.push('</worksheet>');
    return parts.join('');
}

function sanitizeSheetName(name: string): string {
    const cleaned = name.replace(/[:\\/?*\[\]]/g, ' ').trim();
    return (cleaned || 'Sheet').slice(0, 31);
}

/** "$"#,##0.00 style format code derived from an ISO currency code. */
function currencyFormatCode(currencyCode: string | null | undefined): string {
    if (!currencyCode) return '#,##0.00';
    try {
        const parts = new Intl.NumberFormat(undefined, {
            style: 'currency',
            currency: currencyCode,
            currencyDisplay: 'narrowSymbol',
        }).formatToParts(0);
        const symbol = parts.find((p) => p.type === 'currency')?.value;
        if (symbol) return `&quot;${escapeXml(symbol)}&quot;#,##0.00`;
    } catch {
        /* unknown currency code */
    }
    return '#,##0.00';
}

export interface XlsxOptions {
    currencyCode?: string | null;
}

export function buildXlsx(sheets: Sheet[], opts?: XlsxOptions): Uint8Array {
    const enc = new TextEncoder();
    const names = sheets.map((s) => sanitizeSheetName(s.name));
    const moneyFormat = currencyFormatCode(opts?.currencyCode);

    const contentTypes =
        XML_HDR +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        names
            .map(
                (_, i) =>
                    `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
            )
            .join('') +
        '</Types>';

    const rootRels =
        XML_HDR +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>';

    const workbook =
        XML_HDR +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets>' +
        names
            .map((n, i) => `<sheet name="${escapeXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
            .join('') +
        '</sheets></workbook>';

    const workbookRels =
        XML_HDR +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        names
            .map(
                (_, i) =>
                    `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
            )
            .join('') +
        `<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        '</Relationships>';

    const styles =
        XML_HDR +
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        `<numFmts count="1"><numFmt numFmtId="164" formatCode="${moneyFormat}"/></numFmts>` +
        '<fonts count="2">' +
        '<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>' +
        '</fonts>' +
        '<fills count="3">' +
        '<fill><patternFill patternType="none"/></fill>' +
        '<fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FF22C55E"/><bgColor indexed="64"/></patternFill></fill>' +
        '</fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="3">' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
        '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
        '</cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
        '</styleSheet>';

    const entries: ZipEntry[] = [
        { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
        { name: '_rels/.rels', data: enc.encode(rootRels) },
        { name: 'xl/workbook.xml', data: enc.encode(workbook) },
        { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(workbookRels) },
        { name: 'xl/styles.xml', data: enc.encode(styles) },
        ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(sheetXml(s)) })),
    ];
    return buildZip(entries);
}