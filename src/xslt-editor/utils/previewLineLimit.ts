/**
 * Tasarım önizlemesi: XML’de birden fazla kalem olsa bile tabloda tek satır
 * (+ satır detayı) gösterilir. TaxTotal / LegalMonetaryTotal’a dokunulmaz.
 *
 * 1) XML’den fazla InvoiceLine silinir
 * 2) HTML yedek: kalem tablosunda fazla <tr> kaldırılır
 * 3) Canlı iframe: satır aralığı komşu satırların çizgi (border) mesafesinden ölçülür
 */

const LINE_LOCAL_NAMES = new Set([
    'InvoiceLine',
    'CreditNoteLine',
    'DespatchLine',
    'ReceiptLine',
    'OrderLine',
]);

const LINE_TAG_RE = /<\/?(?:[\w.-]+:)?(?:InvoiceLine|CreditNoteLine|DespatchLine|ReceiptLine|OrderLine)\b/i;

const PRODUCT_HEADER_RE = /(?:^|[\s>#])(?:#|no|sıra|sira)?\s*(?:ürün|urun|mal\s*hizmet|açıklama|aciklama|miktar|birim|kdv|tutar|price|qty|quantity)/i;

export type PreviewLineLimit = {
    xml: string;
    total: number;
    kept: number;
};

const lineLocalName = (el: Element): string => {
    const ln = el.localName || '';
    if (ln) return ln;
    const tn = el.tagName || el.nodeName || '';
    const i = tn.indexOf(':');
    return (i >= 0 ? tn.slice(i + 1) : tn);
};

const isLineEl = (el: Element) => LINE_LOCAL_NAMES.has(lineLocalName(el));

const collectLines = (root: Element): Element[] => {
    const out: Element[] = [];
    const walk = (el: Element) => {
        if (isLineEl(el)) {
            out.push(el);
            return;
        }
        for (const c of Array.from(el.children)) walk(c as Element);
    };
    walk(root);
    return out;
};

/** DOM başarısız olursa kaba ama güvenli: kardeş kalem bloklarını kes. */
const stripExtraLinesByRegex = (xml: string, keep: number): PreviewLineLimit | null => {
    const names = [...LINE_LOCAL_NAMES].join('|');
    const re = new RegExp(
        `<(?:[\\w.-]+:)?(?:${names})\\b[^>]*\\/>|<(?:[\\w.-]+:)?(?:${names})\\b[^>]*>[\\s\\S]*?<\\/(?:[\\w.-]+:)?(?:${names})\\s*>`,
        'gi',
    );
    const matches = Array.from(xml.matchAll(re));
    if (matches.length <= keep) {
        return matches.length ? { xml, total: matches.length, kept: matches.length } : null;
    }
    let out = xml;
    for (let i = matches.length - 1; i >= keep; i--) {
        const m = matches[i];
        if (m.index === undefined) continue;
        out = out.slice(0, m.index) + out.slice(m.index + m[0].length);
    }
    return { xml: out, total: matches.length, kept: keep };
};

/**
 * Her ebeveyn altındaki kalem kardeşlerinden yalnız ilk `keep` tanesini bırakır.
 */
export function limitXmlLinesForPreview(xml: string, keep = 1): PreviewLineLimit {
    const raw = xml.replace(/^\uFEFF/, '');
    if (!raw.trim() || keep < 1) return { xml: raw, total: 0, kept: 0 };

    if (!LINE_TAG_RE.test(raw)) return { xml: raw, total: 0, kept: 0 };

    let doc: Document | null = null;
    try {
        doc = new DOMParser().parseFromString(raw, 'application/xml');
    } catch {
        doc = null;
    }
    const parseFailed = !doc?.documentElement
        || !!doc.querySelector('parsererror')
        || doc.getElementsByTagName('parsererror').length > 0;

    if (parseFailed || !doc?.documentElement) {
        return stripExtraLinesByRegex(raw, keep) ?? { xml: raw, total: 0, kept: 0 };
    }

    const linesNs: Element[] = [];
    for (const name of LINE_LOCAL_NAMES) {
        try {
            const list = doc.getElementsByTagNameNS('*', name);
            for (let i = 0; i < list.length; i++) linesNs.push(list[i]!);
        } catch {
            /* ignore */
        }
        // Bazı motorlarda NS* boş kalır — tagName / localName yedekleri.
        try {
            const plain = doc.getElementsByTagName(name);
            for (let i = 0; i < plain.length; i++) {
                const el = plain[i]!;
                if (!linesNs.includes(el)) linesNs.push(el);
            }
        } catch {
            /* ignore */
        }
    }
    const lines = linesNs.length ? linesNs : collectLines(doc.documentElement);

    if (lines.length <= keep) {
        if (lines.length === 0) {
            return stripExtraLinesByRegex(raw, keep) ?? { xml: raw, total: 0, kept: 0 };
        }
        return { xml: raw, total: lines.length, kept: lines.length };
    }

    const byParent = new Map<Element, Element[]>();
    for (const line of lines) {
        const parent = line.parentElement ?? (line.parentNode as Element | null);
        if (!parent || parent.nodeType !== 1) continue;
        const list = byParent.get(parent) ?? [];
        list.push(line);
        byParent.set(parent, list);
    }

    let total = 0;
    let removed = 0;
    for (const group of byParent.values()) {
        total += group.length;
        for (let i = keep; i < group.length; i++) {
            const node = group[i];
            node?.parentNode?.removeChild(node);
            removed++;
        }
    }
    if (removed === 0) {
        return stripExtraLinesByRegex(raw, keep) ?? { xml: raw, total, kept: total };
    }

    return {
        xml: new XMLSerializer().serializeToString(doc),
        total,
        kept: Math.min(keep, total),
    };
}

const cellText = (c: Element) => (c.textContent || '').replace(/\s+/g, ' ').trim();

const moneyishCount = (tr: HTMLTableRowElement): number => {
    const cells = Array.from(tr.cells);
    // ₺ kelime karakteri değil → sonda \b kullanma (9.090,00 ₺ eşleşmezdi).
    return cells.filter((c) => /[\d][\d.,]*\s*(?:₺|TL|TRY)?/i.test(cellText(c))).length;
};

const looksLikeHeaderRow = (tr: HTMLTableRowElement): boolean => {
    if (tr.querySelector('th')) return true;
    const tip = Array.from(tr.cells).map(cellText).join(' | ');
    if (!tip) return false;
    if (PRODUCT_HEADER_RE.test(tip) && moneyishCount(tr) === 0) return true;
    // Koyu başlık satırı: ÜRÜN / MİKTAR / KDV birlikte
    const hits = [/ürün|urun|item|name/i, /miktar|qty|quantity/i, /kdv|vat|tax/i, /tutar|amount|total/i]
        .filter((re) => re.test(tip)).length;
    return hits >= 2 && moneyishCount(tr) === 0;
};

const looksLikeSeparatorRow = (tr: HTMLTableRowElement): boolean => {
    const tip = (tr.textContent || '').replace(/\s+/g, ' ').trim();
    if (tip.length > 2) return false;
    const cells = Array.from(tr.cells);
    if (!cells.length) return true;
    // İnce çizgi satırı: tek hücre / boş / yalnız border
    if (cells.length === 1 && tip.length <= 2) return true;
    const h = tr.getAttribute('style') || cells[0]?.getAttribute('style') || '';
    return /border-(?:top|bottom)/i.test(h) && tip.length <= 2;
};

/** Asıl kalem satırı (ürün + tutar kolonları). */
const looksLikeProductRow = (tr: HTMLTableRowElement): boolean => {
    if (looksLikeHeaderRow(tr) || looksLikeSeparatorRow(tr)) return false;
    const tip = `${tr.getAttribute('title') || ''} ${tr.innerHTML}`;
    if (/InvoiceLine|CreditNoteLine|DespatchLine|InvoicedQuantity|LineExtensionAmount|Birim Fiyat|BİRİM FİYAT/i.test(tip)) {
        return true;
    }
    const cells = Array.from(tr.cells);
    if (cells.length < 3) return false;
    return moneyishCount(tr) >= 2;
};

/** Aynı kaleme ait detay / not satırı (bir sonraki ürün satırına kadar). */
const looksLikeDetailRow = (tr: HTMLTableRowElement): boolean => {
    if (looksLikeHeaderRow(tr) || looksLikeSeparatorRow(tr) || looksLikeProductRow(tr)) return false;
    const cells = Array.from(tr.cells);
    if (!cells.length) return false;
    const tip = Array.from(cells).map(cellText).join(' ');
    if (/not|açıklama|aciklama|detail|note|açiklama/i.test(tip)) return true;
    if (cells.some((c) => (c.getAttribute('colspan') || '1') !== '1')) return true;
    // Az kolonlu devam satırı
    return cells.length <= 3 && tip.length > 0 && moneyishCount(tr) <= 1;
};

const isProductTable = (table: HTMLTableElement, dataRows: HTMLTableRowElement[]): boolean => {
    if (dataRows.length >= 2) return true;
    const head = Array.from(table.rows).slice(0, 2).map((r) => (r.textContent || '')).join(' ');
    if (PRODUCT_HEADER_RE.test(head)) return true;
    if (/InvoiceLine|InvoicedQuantity|LineExtensionAmount/i.test(table.innerHTML)) return true;
    // Geniş kalem tablosu (çok kolon)
    const first = dataRows[0];
    return !!first && first.cells.length >= 5 && moneyishCount(first) >= 2;
};

/**
 * İlk ürün satırı + hemen ardındaki detay/ayırıcı satırlar = bir “kalem grubu”.
 * Sonraki ürün satırından itibaren fazla gruplar budanır.
 */
const collectLineGroups = (rows: HTMLTableRowElement[]): HTMLTableRowElement[][] => {
    const groups: HTMLTableRowElement[][] = [];
    let i = 0;
    while (i < rows.length) {
        const row = rows[i]!;
        if (looksLikeHeaderRow(row)) {
            i++;
            continue;
        }
        if (looksLikeProductRow(row)) {
            const group: HTMLTableRowElement[] = [row];
            i++;
            while (i < rows.length) {
                const next = rows[i]!;
                if (looksLikeProductRow(next)) break;
                if (looksLikeHeaderRow(next)) break;
                if (looksLikeDetailRow(next) || looksLikeSeparatorRow(next)) {
                    group.push(next);
                    i++;
                    continue;
                }
                // Bilinmeyen ara satır: gruba dahil etme, ürün değilse atla
                if (!looksLikeProductRow(next)) {
                    i++;
                    continue;
                }
                break;
            }
            groups.push(group);
            continue;
        }
        i++;
    }
    return groups;
};

const pitchFromStyles = (sample: HTMLTableRowElement, next?: HTMLTableRowElement): number => {
    const sampleCell = sample.cells[0] as HTMLElement | undefined;
    const readPad = (el: Element | undefined) => {
        if (!el) return 0;
        const cs = el.getAttribute('style') || '';
        const pt = /padding-top\s*:\s*([\d.]+)px/i.exec(cs);
        const pb = /padding-bottom\s*:\s*([\d.]+)px/i.exec(cs);
        const p = /padding\s*:\s*([\d.]+)px/i.exec(cs);
        if (pt || pb) return (pt ? parseFloat(pt[1]!) : 0) + (pb ? parseFloat(pb[1]!) : 0);
        if (p) return parseFloat(p[1]!) * 2;
        return 0;
    };
    const readBorder = (el: Element | undefined) => {
        if (!el) return 0;
        const cs = el.getAttribute('style') || '';
        const bb = /border-bottom(?:-width)?\s*:\s*([\d.]+)px/i.exec(cs);
        const bt = /border-top(?:-width)?\s*:\s*([\d.]+)px/i.exec(cs);
        return (bb ? parseFloat(bb[1]!) : 0) + (bt ? parseFloat(bt[1]!) : 0);
    };
    const readHeight = (el: Element | undefined) => {
        if (!el) return 0;
        const cs = el.getAttribute('style') || '';
        const h = /(?:^|;)\s*height\s*:\s*([\d.]+)px/i.exec(cs);
        return h ? parseFloat(h[1]!) : 0;
    };

    const explicit = readHeight(sample) || readHeight(sampleCell);
    if (explicit >= 16) return explicit;

    const padY = readPad(sampleCell) || readPad(sample) || 8;
    const borderY = readBorder(sample) || readBorder(sampleCell)
        || readBorder(next) || readBorder(next?.cells[0]) || 1;
    return Math.max(28, 18 + padY + borderY * 2);
};

/** Canlı layout: iki satırın üst kenarı farkı = çizgiden çizgiye satır aralığı. */
const pitchFromLayout = (a: HTMLTableRowElement, b: HTMLTableRowElement): number => {
    try {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        const d = Math.round(rb.top - ra.top);
        if (d >= 16 && d < 400) return d;
        const ha = Math.round(ra.height);
        if (ha >= 16 && ha < 400) return ha;
    } catch {
        /* ignore */
    }
    return 0;
};

const applyPitchToRow = (keep: HTMLTableRowElement, pitch: number, borderSample?: HTMLTableRowElement) => {
    keep.setAttribute('data-edesign-preview-line-keep', '1');
    keep.style.boxSizing = 'border-box';
    keep.style.minHeight = `${pitch}px`;
    keep.style.height = `${pitch}px`;
    const cell0 = keep.cells[0] as HTMLElement | undefined;
    if (cell0) {
        cell0.style.boxSizing = 'border-box';
        if (!cell0.style.height) cell0.style.height = `${pitch}px`;
    }
    const borderSrc = borderSample || keep;
    const cs = borderSrc.getAttribute('style') || borderSrc.cells[0]?.getAttribute('style') || '';
    const colorMatch = /border-bottom\s*:\s*[^;]*?(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|[a-z]+)/i.exec(cs);
    const widthMatch = /border-bottom(?:-width)?\s*:\s*([\d.]+)px/i.exec(cs);
    const w = widthMatch ? Math.max(1, parseFloat(widthMatch[1]!)) : 1;
    const color = colorMatch?.[1] || '#94a3b8';
    if (!/border-bottom\s*:/i.test(keep.style.cssText || '')) {
        keep.style.borderBottom = `${w}px solid ${color}`;
    }
};

export type CollapseLineRowsResult = {
    html: string;
    dataRows: number;
    hidden: number;
};

const collapseInDocument = (doc: Document, keepGroups = 1): { dataRows: number; hidden: number; changed: boolean } => {
    let changed = false;
    let maxData = 0;
    let hidden = 0;

    for (const table of Array.from(doc.querySelectorAll('table'))) {
        if (table.getAttribute('data-edesign-line-collapsed')) continue;
        const rows = Array.from(table.rows) as HTMLTableRowElement[];
        const productRows = rows.filter(looksLikeProductRow);
        if (!isProductTable(table, productRows)) continue;
        if (productRows.length > maxData) maxData = productRows.length;

        const groups = collectLineGroups(rows);
        if (groups.length <= keepGroups) continue;

        // Satır aralığı: 1. ve 2. ürün satırı arası (şablondaki çizgi ayrımı).
        const first = groups[0]![0]!;
        const second = groups[1]?.[0];
        const layoutPitch = second ? pitchFromLayout(first, second) : 0;
        const stylePitch = pitchFromStyles(first, second);
        const pitch = layoutPitch || stylePitch;

        for (let g = keepGroups; g < groups.length; g++) {
            for (const tr of groups[g]!) {
                tr.setAttribute('data-edesign-preview-line-hidden', '1');
                tr.parentNode?.removeChild(tr);
                hidden++;
                changed = true;
            }
        }
        applyPitchToRow(first, pitch, second);
        // İlk gruptaki ayırıcı satırlar kalsın; ürün satırı yüksekliği çizgi aralığına çekildi.
        table.setAttribute('data-edesign-line-collapsed', String(groups.length));
        table.setAttribute('data-edesign-line-pitch', String(pitch));
    }

    return { dataRows: maxData, hidden, changed };
};

/**
 * Render sonrası yedek: kalem tablolarında fazla kalem gruplarını sil.
 * Satır aralığı stil tahminidir; canlı ölçüm için collapseExtraLineRowsInLiveDocument kullanın.
 */
export function collapseExtraLineRowsInHtml(html: string, keepDataRows = 1): CollapseLineRowsResult {
    const empty = { html, dataRows: 0, hidden: 0 };
    if (!html.trim() || keepDataRows < 1) return empty;
    let doc: Document;
    try {
        doc = new DOMParser().parseFromString(html, 'text/html');
    } catch {
        return empty;
    }

    const { dataRows, hidden, changed } = collapseInDocument(doc, keepDataRows);
    if (!changed) return { html, dataRows, hidden: 0 };
    return {
        html: `<!DOCTYPE html>${doc.documentElement.outerHTML}`,
        dataRows,
        hidden,
    };
}

/**
 * iframe yüklendikten sonra: çizgiden çizgiye mesafeyi ölç, fazla kalemleri sil,
 * kalan satıra o aralığı uygula. Zaten HTML aşamasında silindiyse no-op.
 */
export function collapseExtraLineRowsInLiveDocument(doc: Document | null | undefined, keepDataRows = 1): CollapseLineRowsResult {
    if (!doc?.body || keepDataRows < 1) return { html: '', dataRows: 0, hidden: 0 };
    const { dataRows, hidden } = collapseInDocument(doc, keepDataRows);
    return { html: '', dataRows, hidden };
}
