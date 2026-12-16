/**
 * FastReport benzeri: orta alan (detail band) yüksekliği → kalem satır yüksekliği.
 * Satır / tablo orta alanın alt çizgisini (ALT ALAN) aşmaz — taşma kırpılır.
 */
import type { DesignBandLayout } from '../designBands';
import { clampBandLayout } from '../designBands';
import { tableHasLineRows } from './tableRows';
import { isInLineContext } from '../fieldCatalog';
import { findLiteralTagByOrdinal, setTagStyleProperty } from './xsltStyleEdit';

const MAX_ROW_PX = 220;

const cellText = (c: Element) => (c.textContent || '').replace(/\s+/g, ' ').trim();

const moneyish = (tr: HTMLTableRowElement) =>
    Array.from(tr.cells).filter((c) => /[\d][\d.,]*\s*(?:₺|TL|TRY)?/i.test(cellText(c))).length;

const isHeaderRow = (tr: HTMLTableRowElement) => {
    if (tr.querySelector('th')) return true;
    const tip = Array.from(tr.cells).map(cellText).join(' | ');
    const hits = [/ürün|urun|item/i, /miktar|qty/i, /kdv|vat/i, /tutar|amount/i]
        .filter((re) => re.test(tip)).length;
    return hits >= 2 && moneyish(tr) === 0;
};

const isProductRow = (tr: HTMLTableRowElement) => {
    if (isHeaderRow(tr)) return false;
    if (tr.getAttribute('data-edesign-preview-line-hidden') === '1') return false;
    if (tr.style.display === 'none') return false;
    const tip = `${tr.getAttribute('title') || ''} ${tr.innerHTML}`;
    if (/InvoiceLine|InvoicedQuantity|LineExtensionAmount|Birim Fiyat|BİRİM FİYAT/i.test(tip)) return true;
    return tr.cells.length >= 3 && moneyish(tr) >= 2;
};

const ordinalOf = (el: Element | null) => {
    if (!el) return null;
    const v = el.getAttribute('data-xsrc');
    return v === null ? null : Number(v);
};

const setImportant = (el: HTMLElement, prop: string, value: string) => {
    el.style.setProperty(prop, value, 'important');
};

/** Kalem (ürün) tabloları: class=lines, for-each satırı veya ürün satırı sezgiseli. */
export function findLineItemTables(page: HTMLElement, xslt?: string): HTMLTableElement[] {
    const seen = new Set<HTMLTableElement>();
    const out: HTMLTableElement[] = [];
    const add = (t: HTMLTableElement | null) => {
        if (!t || seen.has(t)) return;
        seen.add(t);
        out.push(t);
    };

    for (const t of Array.from(page.querySelectorAll('table.lines')) as HTMLTableElement[]) add(t);

    if (xslt) {
        for (const t of Array.from(page.querySelectorAll('table')) as HTMLTableElement[]) {
            if (tableHasLineRows(t, xslt)) add(t);
        }
    }

    if (!out.length) {
        for (const t of Array.from(page.querySelectorAll('table')) as HTMLTableElement[]) {
            const rows = Array.from(t.rows) as HTMLTableRowElement[];
            if (rows.some(isProductRow)) add(t);
        }
    }
    return out;
}

export type BandLineHeightResult = {
    rowHeight: number;
    detailPx: number;
    tables: number;
    rows: number;
};

/**
 * Hücre içeriğini sabit yükseklikli kırpıcıya sar (tr/td max-height tarayıcıda çoğu
 * zaman yok sayılır; taşmayı ancak iç wrapper keser).
 */
const ensureCellClip = (cell: HTMLElement, rowH: number) => {
    let clip = cell.querySelector(':scope > [data-edesign-band-clip]') as HTMLElement | null;
    if (!clip) {
        clip = cell.ownerDocument.createElement('div');
        clip.setAttribute('data-edesign-band-clip', '1');
        while (cell.firstChild) clip.appendChild(cell.firstChild);
        cell.appendChild(clip);
    }
    setImportant(clip, 'box-sizing', 'border-box');
    setImportant(clip, 'height', `${Math.max(0, rowH)}px`);
    setImportant(clip, 'max-height', `${Math.max(0, rowH)}px`);
    setImportant(clip, 'overflow', 'hidden');
    setImportant(clip, 'line-height', '1.15');
    setImportant(clip, 'display', 'block');
    setImportant(clip, 'white-space', 'nowrap');
    setImportant(clip, 'text-overflow', 'ellipsis');
};

const applyRowClamp = (tr: HTMLTableRowElement, rowH: number) => {
    tr.setAttribute('data-edesign-band-row', '1');
    setImportant(tr, 'box-sizing', 'border-box');
    setImportant(tr, 'height', `${rowH}px`);
    setImportant(tr, 'min-height', `${rowH}px`);
    setImportant(tr, 'max-height', `${rowH}px`);
    for (const cell of Array.from(tr.cells) as HTMLElement[]) {
        setImportant(cell, 'box-sizing', 'border-box');
        setImportant(cell, 'height', `${rowH}px`);
        setImportant(cell, 'max-height', `${rowH}px`);
        setImportant(cell, 'overflow', 'hidden');
        setImportant(cell, 'padding-top', '2px');
        setImportant(cell, 'padding-bottom', '2px');
        setImportant(cell, 'vertical-align', 'middle');
        ensureCellClip(cell, Math.max(10, rowH - 4));
    }
};

/**
 * Orta alanın alt sınırına sığacak kalem satır yüksekliği.
 * Hesap: bandBottom − (tablo üstü / başlık sonrası) — tam detailPx değil.
 */
export function applyDetailBandLineRowHeight(
    page: HTMLElement,
    layout: DesignBandLayout,
    xslt?: string,
): BandLineHeightResult {
    const { masterEnd, detailEnd } = clampBandLayout(layout);
    const pageR = page.getBoundingClientRect();
    const pageH = pageR.height;
    if (pageH < 40) {
        return { rowHeight: 0, detailPx: 0, tables: 0, rows: 0 };
    }

    const bandTop = pageR.top + masterEnd * pageH;
    const bandBottom = pageR.top + detailEnd * pageH;
    const detailPx = Math.max(0, bandBottom - bandTop);

    const tables = findLineItemTables(page, xslt);
    let touchedRows = 0;
    let lastRowH = Math.round(detailPx);

    for (const table of tables) {
        const trs = Array.from(table.rows) as HTMLTableRowElement[];
        const tableR = table.getBoundingClientRect();
        // Orta alanla hiç kesişmeyen tabloları atla.
        if (tableR.bottom < bandTop - 8 || tableR.top > bandBottom + 8) continue;

        // Tablo orta alanın üstünden başlıyorsa, kullanılabilir üst = bandTop.
        const tableTopClamped = Math.max(tableR.top, bandTop);

        let headerPx = 0;
        for (const tr of trs) {
            if (!isHeaderRow(tr)) continue;
            const r = tr.getBoundingClientRect();
            if (r.bottom < bandTop - 4 || r.top > bandBottom + 4) continue;
            headerPx += Math.max(0, r.height);
        }

        // Satıra kalan yer: orta alanın alt çizgisine kadar (taşma yok).
        const available = bandBottom - tableTopClamped - headerPx - 2;
        // Sınırın dışına asla çıkma: yer yoksa 0 (satır kırpılır / kaybolur).
        const rowH = Math.round(Math.min(MAX_ROW_PX, Math.max(0, available)));
        lastRowH = rowH;

        // Tablonun tamamı orta alanın altına taşmasın.
        const maxTableH = Math.max(headerPx + rowH, bandBottom - tableTopClamped);
        setImportant(table, 'box-sizing', 'border-box');
        setImportant(table, 'max-height', `${Math.round(maxTableH)}px`);
        setImportant(table, 'overflow', 'hidden');
        table.setAttribute('data-edesign-band-clipped', '1');

        const targets = trs.filter((tr) => (
            isProductRow(tr)
            || tr.getAttribute('data-edesign-preview-line-keep') === '1'
            || tr.getAttribute('data-edesign-band-row') === '1'
        ));

        const applyList = targets.length
            ? targets
            : trs.filter((tr) => {
                if (isHeaderRow(tr)) return false;
                const ord = ordinalOf(tr);
                if (ord === null || !xslt) return false;
                const tag = findLiteralTagByOrdinal(xslt, ord);
                return !!tag && isInLineContext(xslt, tag.start);
            });

        for (const tr of applyList) {
            applyRowClamp(tr, rowH);
            touchedRows++;
        }

        // Başlık + tek satır toplamı hâlâ bandı aşıyorsa satırı tekrar küçült.
        if (applyList[0]) {
            const headBottom = (() => {
                let y = tableTopClamped;
                for (const tr of trs) {
                    if (!isHeaderRow(tr)) continue;
                    const r = tr.getBoundingClientRect();
                    if (r.bottom < bandTop - 4) continue;
                    y = Math.max(y, r.bottom);
                }
                return y;
            })();
            const fit = Math.round(bandBottom - headBottom - 2);
            if (fit < rowH) {
                const fitted = Math.max(0, fit);
                lastRowH = fitted;
                for (const tr of applyList) applyRowClamp(tr, fitted);
                setImportant(table, 'max-height', `${Math.max(0, Math.round(headBottom - tableTopClamped + fitted))}px`);
            }
        }

        table.setAttribute('data-edesign-band-row-h', String(lastRowH));
    }

    return {
        rowHeight: lastRowH,
        detailPx: Math.round(detailPx),
        tables: tables.length,
        rows: touchedRows,
    };
}

/**
 * DOM’daki bant-ayarlı kalem satır yüksekliklerini XSLT for-each şablonuna yazar.
 * (Kırpıcı div XSLT’ye yazılmaz; height/overflow hücreye yazılır.)
 */
export function persistBandLineRowHeightsToXslt(doc: Document, xslt: string): string {
    let next = xslt;
    const seenOrd = new Set<number>();

    const writeStyles = (el: HTMLElement, heightPx: string) => {
        const ord = ordinalOf(el);
        if (ord === null || seenOrd.has(ord) || !Number.isInteger(ord)) return;
        let tag = findLiteralTagByOrdinal(next, ord);
        if (!tag) return;
        if (!isInLineContext(next, tag.start)) return;
        seenOrd.add(ord);
        const styles: Array<[string, string]> = [
            ['box-sizing', 'border-box'],
            ['height', heightPx],
            ['min-height', heightPx],
            ['max-height', heightPx],
            ['overflow', 'hidden'],
        ];
        for (const [prop, value] of styles) {
            tag = findLiteralTagByOrdinal(next, ord);
            if (!tag) return;
            next = setTagStyleProperty(next, tag, prop, value);
        }
    };

    for (const tr of Array.from(doc.querySelectorAll<HTMLTableRowElement>('tr[data-edesign-band-row="1"]'))) {
        const h = tr.style.getPropertyValue('height') || tr.style.height || tr.style.minHeight;
        if (!h) continue;
        writeStyles(tr, h);
        for (const cell of Array.from(tr.cells) as HTMLElement[]) {
            if (!cell.hasAttribute('data-xsrc')) continue;
            writeStyles(cell, h);
        }
    }

    // table.lines max-height (varsa)
    for (const table of Array.from(doc.querySelectorAll<HTMLTableElement>('table[data-edesign-band-clipped="1"]'))) {
        const mh = table.style.getPropertyValue('max-height') || table.style.maxHeight;
        const ord = ordinalOf(table);
        if (!mh || ord === null) continue;
        let tag = findLiteralTagByOrdinal(next, ord);
        if (!tag || tag.name.toLowerCase() !== 'table') continue;
        next = setTagStyleProperty(next, tag, 'box-sizing', 'border-box');
        tag = findLiteralTagByOrdinal(next, ord);
        if (tag) next = setTagStyleProperty(next, tag, 'max-height', mh);
        tag = findLiteralTagByOrdinal(next, ord);
        if (tag) next = setTagStyleProperty(next, tag, 'overflow', 'hidden');
    }

    return next;
}
