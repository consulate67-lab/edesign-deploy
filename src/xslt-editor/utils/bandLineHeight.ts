/**
 * FastReport benzeri: orta alan (detail band) yüksekliği → kalem satır yüksekliği.
 * İki mavi çizgi arası daralınca / genişleyince ürün satırı buna göre ayarlanır.
 */
import type { DesignBandLayout } from '../designBands';
import { clampBandLayout } from '../designBands';
import { tableHasLineRows } from './tableRows';
import { isInLineContext } from '../fieldCatalog';
import { findLiteralTagByOrdinal, setTagStyleProperty } from './xsltStyleEdit';

const MIN_ROW_PX = 16;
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
 * Orta alan piksel yüksekliğinden kalem satır yüksekliğini hesaplayıp DOM’a yazar.
 * Başlık satırı orta alanın içindeyse düşülür (FastReport: detail = kayıt satırı).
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
        // Orta alanla hiç kesişmeyen tabloları atla (özet tabloları vb.).
        if (tableR.bottom < bandTop - 8 || tableR.top > bandBottom + 8) continue;

        let headerPx = 0;
        for (const tr of trs) {
            if (!isHeaderRow(tr)) continue;
            const r = tr.getBoundingClientRect();
            if (r.bottom < bandTop - 4 || r.top > bandBottom + 4) continue;
            headerPx += Math.max(0, r.height);
        }

        // Orta alana sığacak tek kalem satırı yüksekliği.
        const rowH = Math.round(
            Math.min(MAX_ROW_PX, Math.max(MIN_ROW_PX, detailPx - headerPx - 2)),
        );
        lastRowH = rowH;

        const targets = trs.filter((tr) => (
            isProductRow(tr)
            || tr.getAttribute('data-edesign-preview-line-keep') === '1'
            || tr.getAttribute('data-edesign-band-row') === '1'
        ));

        // Hiç ürün satırı yoksa for-each şablon satırını (data-xsrc + line context) dene.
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
            tr.setAttribute('data-edesign-band-row', '1');
            tr.style.boxSizing = 'border-box';
            tr.style.height = `${rowH}px`;
            tr.style.minHeight = `${rowH}px`;
            tr.style.maxHeight = `${rowH}px`;
            for (const cell of Array.from(tr.cells) as HTMLElement[]) {
                cell.style.boxSizing = 'border-box';
                cell.style.height = `${rowH}px`;
                cell.style.maxHeight = `${rowH}px`;
                cell.style.overflow = 'hidden';
            }
            touchedRows++;
        }

        table.setAttribute('data-edesign-band-row-h', String(rowH));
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
 */
export function persistBandLineRowHeightsToXslt(doc: Document, xslt: string): string {
    let next = xslt;
    const seenOrd = new Set<number>();

    const writeHeight = (el: HTMLElement, heightPx: string) => {
        const ord = ordinalOf(el);
        if (ord === null || seenOrd.has(ord) || !Number.isInteger(ord)) return;
        let tag = findLiteralTagByOrdinal(next, ord);
        if (!tag) return;
        // Kalem for-each içindeki tr / td.
        if (!isInLineContext(next, tag.start)) return;
        seenOrd.add(ord);
        for (const prop of ['box-sizing', 'height', 'min-height', 'max-height'] as const) {
            tag = findLiteralTagByOrdinal(next, ord);
            if (!tag) return;
            const value = prop === 'box-sizing' ? 'border-box' : heightPx;
            next = setTagStyleProperty(next, tag, prop, value);
        }
    };

    for (const tr of Array.from(doc.querySelectorAll<HTMLTableRowElement>('tr[data-edesign-band-row="1"]'))) {
        const h = tr.style.height || tr.style.minHeight;
        if (!h) continue;
        writeHeight(tr, h);
        for (const cell of Array.from(tr.cells) as HTMLElement[]) {
            if (!cell.hasAttribute('data-xsrc')) continue;
            writeHeight(cell, h);
        }
    }
    return next;
}
