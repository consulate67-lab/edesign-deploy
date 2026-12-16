/**
 * FastReport benzeri sayfa bölümleri:
 * Page Header · Master · Column Header · Detail · Sayfa sonu
 *
 * Yaln?z editör önizlemesi (yumu?ak boya + sol etiket). XSLT?ye yaz?lmaz.
 * - Page Header: QR / barkod alan?
 * - Column Header: kalem tablosu kolon ba?l??? (ÜRÜN, M?KTAR?)
 * - Detail: kalem sat?rlar?
 */

export type DesignBandId =
    | 'pageHeader'
    | 'master'
    | 'columnHeader'
    | 'detail'
    | 'footer';

/** Bant s?n?rlar? (sayfa yüksekli?i oran?, 0?1). */
export type DesignBandLayout = {
    version: 2;
    /** Page Header sonu (QR/barkod alan?n?n alt?). */
    pageHeaderEnd: number;
    /** Master sonu = Column Header ba?lang?c? (kalem tablo ba?l??? üstü). */
    masterEnd: number;
    /** Column Header sonu = Detail ba?lang?c?. */
    columnHeaderEnd: number;
    /** Detail sonu = Sayfa sonu ba?lang?c?. */
    detailEnd: number;
};

export const DEFAULT_BAND_LAYOUT: DesignBandLayout = {
    version: 2,
    pageHeaderEnd: 0.12,
    masterEnd: 0.36,
    columnHeaderEnd: 0.40,
    detailEnd: 0.78,
};

const MIN_BAND = 0.04;

export const clampBandLayout = (layout: DesignBandLayout): DesignBandLayout => {
    let pageHeaderEnd = Math.min(1 - 4 * MIN_BAND, Math.max(MIN_BAND, layout.pageHeaderEnd));
    let masterEnd = Math.min(1 - 3 * MIN_BAND, Math.max(pageHeaderEnd + MIN_BAND * 0.5, layout.masterEnd));
    let columnHeaderEnd = Math.min(1 - 2 * MIN_BAND, Math.max(masterEnd + MIN_BAND * 0.35, layout.columnHeaderEnd));
    let detailEnd = Math.min(1 - MIN_BAND, Math.max(columnHeaderEnd + MIN_BAND, layout.detailEnd));
    if (1 - detailEnd < MIN_BAND) {
        detailEnd = 1 - MIN_BAND;
        columnHeaderEnd = Math.min(columnHeaderEnd, detailEnd - MIN_BAND);
        masterEnd = Math.min(masterEnd, columnHeaderEnd - MIN_BAND * 0.35);
        pageHeaderEnd = Math.min(pageHeaderEnd, masterEnd - MIN_BAND * 0.5);
    }
    return { version: 2, pageHeaderEnd, masterEnd, columnHeaderEnd, detailEnd };
};

export const BAND_ORDER: DesignBandId[] = [
    'pageHeader', 'master', 'columnHeader', 'detail', 'footer',
];

const storageKey = (designId?: number | string | null) =>
    `edxdocu:design-bands:v2:${designId ?? 'draft'}`;

/** Eski v1 kay?tlar?n? da okur. */
export function loadBandLayout(designId?: number | string | null): DesignBandLayout {
    try {
        const raw = localStorage.getItem(storageKey(designId))
            ?? localStorage.getItem(`edxdocu:design-bands:v1:${designId ?? 'draft'}`)
            ?? localStorage.getItem(`edxdocu:design-bands:${designId ?? 'draft'}`);
        if (!raw) return { ...DEFAULT_BAND_LAYOUT };
        const parsed = JSON.parse(raw) as Partial<DesignBandLayout> & { masterEnd?: number; detailEnd?: number };
        if (parsed.version === 2 || parsed.pageHeaderEnd != null) {
            return clampBandLayout({
                version: 2,
                pageHeaderEnd: Number(parsed.pageHeaderEnd) || DEFAULT_BAND_LAYOUT.pageHeaderEnd,
                masterEnd: Number(parsed.masterEnd) || DEFAULT_BAND_LAYOUT.masterEnd,
                columnHeaderEnd: Number(parsed.columnHeaderEnd) || DEFAULT_BAND_LAYOUT.columnHeaderEnd,
                detailEnd: Number(parsed.detailEnd) || DEFAULT_BAND_LAYOUT.detailEnd,
            });
        }
        // v1 ? yakla??k dönü?üm
        const masterEnd = Number(parsed.masterEnd) || DEFAULT_BAND_LAYOUT.masterEnd;
        const detailEnd = Number(parsed.detailEnd) || DEFAULT_BAND_LAYOUT.detailEnd;
        return clampBandLayout({
            version: 2,
            pageHeaderEnd: Math.min(0.18, masterEnd * 0.35),
            masterEnd,
            columnHeaderEnd: masterEnd + Math.min(0.05, (detailEnd - masterEnd) * 0.15),
            detailEnd,
        });
    } catch {
        return { ...DEFAULT_BAND_LAYOUT };
    }
}

export function saveBandLayout(layout: DesignBandLayout, designId?: number | string | null): void {
    try {
        localStorage.setItem(storageKey(designId), JSON.stringify(clampBandLayout(layout)));
    } catch {
        /* ignore */
    }
}

export const BAND_OVERLAY_ID = '__xslt-design-bands';

export type BandShiftSnapshot = {
    el: HTMLElement;
    kind: 'absolute' | 'margin';
    base: number;
    left: number;
    clientTop: number;
};

const SKIP_TAGS = new Set([
    'script', 'style', 'link', 'meta', 'br', 'hr', 'col', 'colgroup',
    'head', 'title', 'noscript', 'html', 'body',
]);

const TABLE_PARTS = new Set(['tr', 'td', 'th', 'thead', 'tbody', 'tfoot']);

const isPageSizedWrapper = (el: HTMLElement, page: HTMLElement) => {
    if (el === page) return true;
    const pr = page.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    if (pr.height < 40 || pr.width < 40) return false;
    return er.width >= pr.width * 0.92
        && er.height >= pr.height * 0.65
        && er.top <= pr.top + 12;
};

export function stripBrokenBandTransforms(root: ParentNode): number {
    let n = 0;
    root.querySelectorAll<HTMLElement>('tr, td, th, thead, tbody, tfoot, table, div, span, p, img').forEach((el) => {
        const t = el.style.transform || '';
        if (!/translateY\s*\(/i.test(t)) return;
        el.style.transform = t.replace(/translateY\s*\([^)]*\)\s*/gi, '').trim();
        if (!el.style.transform) el.style.removeProperty('transform');
        n += 1;
    });
    return n;
}

export function stripBandTranslateYFromXslt(xslt: string): string {
    return xslt.replace(/\bstyle\s*=\s*("([^"]*)"|'([^']*)')/gi, (full, _q, dq, sq) => {
        const style = dq ?? sq ?? '';
        if (!/translateY\s*\(/i.test(style)) return full;
        const next = style
            .replace(/(?:^|;)\s*transform\s*:\s*translateY\([^)]*\)\s*/gi, ';')
            .replace(/transform\s*:\s*([^;]*translateY\([^)]*\)[^;]*)/gi, (_m: string, val: string) => {
                const cleaned = String(val).replace(/translateY\s*\([^)]*\)\s*/gi, '').trim();
                return cleaned ? `transform:${cleaned}` : '';
            })
            .replace(/;;+/g, ';')
            .replace(/^\s*;\s*|\s*;\s*$/g, '')
            .trim();
        const quote = full.includes("'") && !dq ? "'" : '"';
        return next ? `style=${quote}${next}${quote}` : '';
    });
}

export function collectElementsBelowBand(root: HTMLElement, edgeClientY: number): HTMLElement[] {
    const view = root.ownerDocument.defaultView;
    const found: HTMLElement[] = [];

    const tryAdd = (el: HTMLElement) => {
        if (el.id === BAND_OVERLAY_ID || el.closest(`#${BAND_OVERLAY_ID}`)) return;
        if (el.id === '__xslt-a4-guide' || el.closest('#__xslt-a4-guide')) return;
        if (el === root || isPageSizedWrapper(el, root)) return;
        const tag = el.tagName.toLowerCase();
        if (SKIP_TAGS.has(tag) || TABLE_PARTS.has(tag)) return;
        if (el.closest('td, th')) return;
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return;
        if (r.top < edgeClientY - 0.5) return;

        const pos = el.style.position || view?.getComputedStyle(el).position || '';
        if (pos === 'absolute' || pos === 'fixed') found.push(el);
    };

    root.querySelectorAll<HTMLElement>('[data-xslt-obj]').forEach(tryAdd);
    root.querySelectorAll<HTMLElement>('*').forEach((el) => {
        const pos = el.style.position || view?.getComputedStyle(el).position || '';
        if (pos === 'absolute' || pos === 'fixed') tryAdd(el);
    });

    const uniq = [...new Set(found)];
    return uniq.filter((el) => !uniq.some((o) => o !== el && o.contains(el)));
}

export function snapshotBandShiftTargets(root: HTMLElement, edgeClientY: number): BandShiftSnapshot[] {
    const view = root.ownerDocument.defaultView;
    const out: BandShiftSnapshot[] = [];
    for (const el of collectElementsBelowBand(root, edgeClientY)) {
        const r = el.getBoundingClientRect();
        el.style.transform = (el.style.transform || '').replace(/translateY\s*\([^)]*\)\s*/gi, '').trim();
        if (!el.style.transform) el.style.removeProperty('transform');
        const top = parseFloat(el.style.top || '') || parseFloat(view?.getComputedStyle(el).top || '') || 0;
        const left = parseFloat(el.style.left || '') || parseFloat(view?.getComputedStyle(el).left || '') || 0;
        out.push({ el, kind: 'absolute', base: top, left, clientTop: r.top });
    }
    return out;
}

export function applyBandShiftDelta(
    snaps: BandShiftSnapshot[],
    deltaClientPx: number,
    scaleOf: (el: HTMLElement) => number,
): void {
    for (const s of snaps) {
        const scale = scaleOf(s.el) || 1;
        const next = s.base + deltaClientPx / scale;
        if (s.el.style.position !== 'absolute' && s.el.style.position !== 'fixed') {
            s.el.style.position = 'absolute';
            s.el.style.left = `${s.left}px`;
        }
        s.el.style.top = `${next}px`;
    }
}

const BAND_COLORS: Record<DesignBandId, { bg: string; accent: string }> = {
    pageHeader: { bg: 'rgba(59, 130, 246, 0.05)', accent: '#2563eb' },
    master: { bg: 'rgba(14, 165, 233, 0.035)', accent: '#0284c7' },
    columnHeader: { bg: 'rgba(99, 102, 241, 0.05)', accent: '#4f46e5' },
    detail: { bg: 'rgba(16, 185, 129, 0.05)', accent: '#059669' },
    footer: { bg: 'rgba(245, 158, 11, 0.05)', accent: '#d97706' },
};

const looksLikeProductHeader = (tr: HTMLTableRowElement) => {
    if (tr.querySelector('th')) return true;
    const tip = (tr.textContent || '').replace(/\s+/g, ' ');
    const hits = [/ürün|urun|item/i, /miktar|qty/i, /kdv|vat/i, /tutar|amount/i]
        .filter((re) => re.test(tip)).length;
    return hits >= 2;
};

const looksLikeProductDataRow = (tr: HTMLTableRowElement) => {
    if (looksLikeProductHeader(tr)) return false;
    const cells = Array.from(tr.cells);
    if (cells.length < 3) return false;
    const money = cells.filter((c) => /[\d][\d.,]*\s*(?:\u20BA|TL|TRY)?/i.test((c.textContent || '').trim())).length;
    return money >= 2;
};

const tipOf = (el: Element) =>
    `${el.getAttribute('data-xslt-obj') || ''} ${el.id || ''} ${el.className || ''} ${el.getAttribute('alt') || ''} ${el.getAttribute('title') || ''}`;

/** QR / barkod / karekod aday? (sayfan?n üst bölgesinde). */
const isQrOrBarcodeEl = (el: HTMLElement, pageR: DOMRect): boolean => {
    const r = el.getBoundingClientRect();
    if (r.width < 24 || r.height < 24) return false;
    if (r.top > pageR.top + pageR.height * 0.38) return false;
    const tip = tipOf(el);
    if (/karekod|qrcode|qr-?code|\bqr\b|barcode|barkod/i.test(tip)) return true;
    const tag = el.tagName.toLowerCase();
    if (tag === 'canvas') return true;
    // Yakla??k kare görsel (QR)
    if ((tag === 'img' || tag === 'svg') && Math.abs(r.width - r.height) <= Math.max(r.width, r.height) * 0.35) {
        return r.width >= 48 && r.width <= 220;
    }
    return false;
};

/**
 * Page Header alt s?n?r?: QR/barkod?u saran üst blok (sat?r / tablo / kutu).
 */
export function findPageHeaderBottomY(page: HTMLElement): number | null {
    const pageR = page.getBoundingClientRect();
    const markers: HTMLElement[] = [];
    page.querySelectorAll<HTMLElement>('canvas, img, svg, [data-xslt-obj], [class], [id]').forEach((el) => {
        if (el.closest(`#${BAND_OVERLAY_ID}`) || el.closest('#__xslt-a4-guide')) return;
        if (isQrOrBarcodeEl(el, pageR)) markers.push(el);
    });
    if (!markers.length) return null;

    let bottom = pageR.top;
    for (const m of markers) {
        let block: HTMLElement = m;
        // Üst blok: tr ? table ? veya geni? absolute kutu
        const tr = m.closest('tr') as HTMLElement | null;
        const table = m.closest('table') as HTMLElement | null;
        if (tr) block = tr;
        else if (table) {
            const firstRow = (table as HTMLTableElement).rows[0] as HTMLElement | undefined;
            block = firstRow || table;
        } else {
            let p = m.parentElement;
            while (p && p !== page) {
                const pr = p.getBoundingClientRect();
                if (pr.width >= pageR.width * 0.55 && pr.top <= pageR.top + 24) {
                    block = p;
                    break;
                }
                if (pr.height > 200) break;
                p = p.parentElement;
            }
        }
        bottom = Math.max(bottom, block.getBoundingClientRect().bottom, m.getBoundingClientRect().bottom);
    }
    return bottom > pageR.top + 20 ? bottom : null;
}

export function findLineItemTableOnPage(
    page: HTMLElement,
    isLineTable?: (table: HTMLTableElement) => boolean,
): HTMLTableElement | null {
    const tables = Array.from(page.querySelectorAll('table')) as HTMLTableElement[];
    const scored: { t: HTMLTableElement; score: number }[] = [];
    for (const t of tables) {
        if (t.closest(`#${BAND_OVERLAY_ID}`) || t.closest('#__xslt-a4-guide')) continue;
        let score = 0;
        if (/\blines\b/i.test(t.className)) score += 5;
        if (isLineTable?.(t)) score += 4;
        const rows = Array.from(t.rows) as HTMLTableRowElement[];
        if (rows.some(looksLikeProductHeader)) score += 3;
        if (rows.some(looksLikeProductDataRow)) score += 2;
        if (score > 0) scored.push({ t, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored[0]?.t ?? null;
}

const findColumnHeaderRow = (table: HTMLTableElement): HTMLTableRowElement | null => {
    const rows = Array.from(table.rows) as HTMLTableRowElement[];
    return rows.find(looksLikeProductHeader) ?? null;
};

/**
 * Page Header ? QR/barkod
 * Column Header ? kalem kolon ba?l???
 * Detail ? sat?rlar
 * Master ? ikisi aras? (SATICI/SAYIN vb.)
 * Footer ? tablonun alt?
 */
export function inferBandLayoutFromPage(
    page: HTMLElement,
    isLineTable?: (table: HTMLTableElement) => boolean,
): DesignBandLayout {
    const pageR = page.getBoundingClientRect();
    const pageH = pageR.height;
    if (pageH < 80) return { ...DEFAULT_BAND_LAYOUT };

    const ratio = (y: number) => (y - pageR.top) / pageH;

    const table = findLineItemTableOnPage(page, isLineTable);
    const headerBottomY = findPageHeaderBottomY(page);

    let pageHeaderEnd = headerBottomY != null
        ? ratio(headerBottomY)
        : DEFAULT_BAND_LAYOUT.pageHeaderEnd;

    let masterEnd = DEFAULT_BAND_LAYOUT.masterEnd;
    let columnHeaderEnd = DEFAULT_BAND_LAYOUT.columnHeaderEnd;
    let detailEnd = DEFAULT_BAND_LAYOUT.detailEnd;

    if (table) {
        const box = table.getBoundingClientRect();
        const colRow = findColumnHeaderRow(table);
        const colR = colRow?.getBoundingClientRect();

        // Column Header = kolon ba?l?k sat?r?
        if (colR) {
            masterEnd = ratio(colR.top);
            columnHeaderEnd = ratio(colR.bottom);
        } else {
            masterEnd = ratio(box.top);
            columnHeaderEnd = ratio(box.top + Math.min(36, box.height * 0.35));
        }

        // Detail alt?: tablo alt? veya sonraki blok
        let nextTop: number | null = null;
        for (const el of Array.from(page.querySelectorAll<HTMLElement>('table, [data-xslt-obj]'))) {
            if (el === table || table.contains(el) || el.contains(table)) continue;
            if (el.closest(`#${BAND_OVERLAY_ID}`) || el.closest('#__xslt-a4-guide')) continue;
            const r = el.getBoundingClientRect();
            if (r.height < 8 || r.width < 40) continue;
            if (r.top < box.bottom - 2) continue;
            if (nextTop === null || r.top < nextTop) nextTop = r.top;
        }
        let detailBottom = Math.max(box.bottom, (colR?.bottom ?? box.top) + 40) + 6;
        if (nextTop !== null) detailBottom = Math.min(detailBottom, nextTop);
        detailEnd = ratio(detailBottom);
    }

    // Page Header, Master??n içine ta?mas?n
    pageHeaderEnd = Math.min(pageHeaderEnd, masterEnd - 0.02);
    if (pageHeaderEnd < 0.05) pageHeaderEnd = Math.min(0.14, masterEnd * 0.4);

    return clampBandLayout({
        version: 2,
        pageHeaderEnd,
        masterEnd,
        columnHeaderEnd,
        detailEnd,
    });
}

/** FastReport tarz? bölüm katman? ? sürükleme yok. */
export function syncDesignBandOverlay(
    page: HTMLElement | null,
    layout: DesignBandLayout,
    labels: Record<DesignBandId, string>,
    visible: boolean,
): void {
    const doc = page?.ownerDocument;
    let root = doc?.getElementById(BAND_OVERLAY_ID) as HTMLElement | null;
    if (!visible || !page || !doc) {
        root?.remove();
        return;
    }

    const pageCs = doc.defaultView?.getComputedStyle(page);
    if (pageCs && pageCs.position === 'static') page.style.position = 'relative';

    if (!root) {
        root = doc.createElement('div');
        root.id = BAND_OVERLAY_ID;
        root.setAttribute('data-design-bands', '');
        page.appendChild(root);
    } else if (root.parentElement !== page) {
        page.appendChild(root);
    }

    const { pageHeaderEnd, masterEnd, columnHeaderEnd, detailEnd } = clampBandLayout(layout);
    root.style.cssText = [
        'position:absolute',
        'inset:0',
        'z-index:2147483000',
        'pointer-events:none',
        'overflow:visible',
        'font-family:system-ui,sans-serif',
    ].join(';');

    root.innerHTML = '';
    const bands: { id: DesignBandId; top: number; height: number }[] = [
        { id: 'pageHeader', top: 0, height: pageHeaderEnd },
        { id: 'master', top: pageHeaderEnd, height: masterEnd - pageHeaderEnd },
        { id: 'columnHeader', top: masterEnd, height: columnHeaderEnd - masterEnd },
        { id: 'detail', top: columnHeaderEnd, height: detailEnd - columnHeaderEnd },
        { id: 'footer', top: detailEnd, height: 1 - detailEnd },
    ];

    for (const b of bands) {
        if (b.height < 0.008) continue; // çok ince dilimleri çizme
        const colors = BAND_COLORS[b.id];
        const el = doc.createElement('div');
        el.setAttribute('data-band', b.id);
        el.style.cssText = [
            'position:absolute',
            `top:${(b.top * 100).toFixed(3)}%`,
            `height:${(b.height * 100).toFixed(3)}%`,
            'left:0',
            'right:0',
            `background:${colors.bg}`,
            'box-sizing:border-box',
            'pointer-events:none',
            `border-top:1px solid ${colors.accent}33`,
        ].join(';');

        const rail = doc.createElement('div');
        rail.style.cssText = [
            'position:absolute',
            'left:0',
            'top:0',
            'bottom:0',
            'width:18px',
            `background:${colors.accent}18`,
            `border-right:2px solid ${colors.accent}55`,
            'pointer-events:none',
            'box-sizing:border-box',
        ].join(';');
        el.appendChild(rail);

        const tag = doc.createElement('span');
        tag.textContent = labels[b.id];
        tag.style.cssText = [
            'position:absolute',
            'top:4px',
            'left:22px',
            'padding:2px 7px',
            'border-radius:3px',
            'font:700 10px/14px system-ui,sans-serif',
            'letter-spacing:0.35px',
            'text-transform:uppercase',
            `color:${colors.accent}`,
            'background:rgba(255,255,255,0.9)',
            `border:1px solid ${colors.accent}44`,
            'pointer-events:none',
            'user-select:none',
            'opacity:0.92',
            'white-space:nowrap',
        ].join(';');
        el.appendChild(tag);
        root.appendChild(el);
    }
}
