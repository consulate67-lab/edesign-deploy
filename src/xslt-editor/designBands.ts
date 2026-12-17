/**
 * FastReport benzeri sayfa bölümleri:
 * Page Header → Master → Column Header → Detail → Sayfa sonu
 *
 * Yalnız editör önizlemesi (yumuşak boya + sol etiket). XSLT'ye yazılmaz.
 * - Page Header: QR / barkod alanı
 * - Column Header: kalem tablosu kolon başlığı (ÜRÜN, MİKTAR…)
 * - Detail: kalem satırları
 * Bant sınırları sürükleyerek yükseklik ayarlanır; içerik sabit kalır.
 */

export type DesignBandId =
    | 'pageHeader'
    | 'master'
    | 'columnHeader'
    | 'detail'
    | 'footer';

/** Bant sınırları (sayfa yüksekliği oranı, 0–1). */
export type DesignBandLayout = {
    version: 2;
    /** Page Header sonu (QR/barkod alanının altı). */
    pageHeaderEnd: number;
    /** Master sonu = Column Header başlangıcı. */
    masterEnd: number;
    /** Column Header sonu = Detail başlangıcı. */
    columnHeaderEnd: number;
    /** Detail sonu = Sayfa sonu başlangıcı. */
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

type StoredBandLayout = DesignBandLayout & { adjusted?: boolean };

/** Kullanıcı sürükleyerek ayarladı mı? */
export function isBandLayoutAdjusted(designId?: number | string | null): boolean {
    try {
        const raw = localStorage.getItem(storageKey(designId));
        if (!raw) return false;
        return !!(JSON.parse(raw) as StoredBandLayout).adjusted;
    } catch {
        return false;
    }
}

/** Eski v1 kayıtlarını da okur. */
export function loadBandLayout(designId?: number | string | null): DesignBandLayout {
    try {
        const raw = localStorage.getItem(storageKey(designId))
            ?? localStorage.getItem(`edxdocu:design-bands:v1:${designId ?? 'draft'}`)
            ?? localStorage.getItem(`edxdocu:design-bands:${designId ?? 'draft'}`);
        if (!raw) return { ...DEFAULT_BAND_LAYOUT };
        const parsed = JSON.parse(raw) as Partial<StoredBandLayout>;
        if (parsed.version === 2 || parsed.pageHeaderEnd != null) {
            return clampBandLayout({
                version: 2,
                pageHeaderEnd: Number(parsed.pageHeaderEnd) || DEFAULT_BAND_LAYOUT.pageHeaderEnd,
                masterEnd: Number(parsed.masterEnd) || DEFAULT_BAND_LAYOUT.masterEnd,
                columnHeaderEnd: Number(parsed.columnHeaderEnd) || DEFAULT_BAND_LAYOUT.columnHeaderEnd,
                detailEnd: Number(parsed.detailEnd) || DEFAULT_BAND_LAYOUT.detailEnd,
            });
        }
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

export function saveBandLayout(
    layout: DesignBandLayout,
    designId?: number | string | null,
    adjusted = true,
): void {
    try {
        const payload: StoredBandLayout = { ...clampBandLayout(layout), adjusted };
        localStorage.setItem(storageKey(designId), JSON.stringify(payload));
    } catch {
        /* ignore */
    }
}

export type BandEdge = 'pageHeaderEnd' | 'masterEnd' | 'columnHeaderEnd' | 'detailEnd';

export type BandOverlayHandlers = {
    getLayout: () => DesignBandLayout;
    setLayoutLive: (layout: DesignBandLayout) => void;
    /** S�r�kleme bitince oranlar + kayan objeler (XSLT�ye yaz?l?r). */
    onDragEnd: (layout: DesignBandLayout, snaps: BandShiftSnapshot[]) => void;
    scaleOf: (el: HTMLElement) => number;
    /** Kalem tablosunu tan?mak i�in (Column Header / Master kayd?rmas?). */
    isLineTable?: (table: HTMLTableElement) => boolean;
};

export const BAND_OVERLAY_ID = '__xslt-design-bands';

export type BandShiftSnapshot = {
    el: HTMLElement;
    kind: 'absolute' | 'margin' | 'relative';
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

/** Kenar s�r�klenince hangi bantlar?n �yeleri birlikte kayar. */
export const BANDS_SHIFTED_BY_EDGE: Record<BandEdge, DesignBandId[]> = {
    pageHeaderEnd: ['master', 'columnHeader', 'detail', 'footer'],
    masterEnd: ['columnHeader', 'detail', 'footer'],
    columnHeaderEnd: ['detail', 'footer'],
    detailEnd: ['footer'],
};

/** S�r�klenen kenar?n kayd?raca?? Y aral??? (sonraki band?n d???na ta?mas?n). */
export function shiftRangeForEdge(
    layout: DesignBandLayout,
    edge: BandEdge,
    pageTop: number,
    pageH: number,
): { minY: number; maxY: number } {
    const y = (ratio: number) => pageTop + ratio * pageH;
    const cur = clampBandLayout(layout);
    switch (edge) {
        case 'pageHeaderEnd':
            return { minY: y(cur.pageHeaderEnd), maxY: Number.POSITIVE_INFINITY };
        case 'masterEnd':
            return { minY: y(cur.masterEnd), maxY: Number.POSITIVE_INFINITY };
        case 'columnHeaderEnd':
            // Yaln?z Detail � Sayfa sonu toplamlar?n? Column Header �ekmesin.
            return { minY: y(cur.columnHeaderEnd), maxY: y(cur.detailEnd) };
        case 'detailEnd':
            return { minY: y(cur.detailEnd), maxY: Number.POSITIVE_INFINITY };
    }
}

const PREVIEW_BAND_ATTR = 'data-edesign-band';

const bandIdFromEl = (el: HTMLElement, layout: DesignBandLayout, pageTop: number, pageH: number): DesignBandId => {
    const marked = el.getAttribute(PREVIEW_BAND_ATTR) as DesignBandId | null;
    if (marked && BAND_ORDER.includes(marked)) return marked;
    const r = el.getBoundingClientRect();
    const mid = (r.top + r.bottom) / 2;
    const ratio = pageH > 0 ? (mid - pageTop) / pageH : 0;
    const L = clampBandLayout(layout);
    if (ratio < L.pageHeaderEnd) return 'pageHeader';
    if (ratio < L.masterEnd) return 'master';
    if (ratio < L.columnHeaderEnd) return 'columnHeader';
    if (ratio < L.detailEnd) return 'detail';
    return 'footer';
};

export function collectElementsBelowBand(
    root: HTMLElement,
    edgeClientY: number,
    maxClientY: number = Number.POSITIVE_INFINITY,
): HTMLElement[] {
    const view = root.ownerDocument.defaultView;
    const found: HTMLElement[] = [];

    const tryAdd = (el: HTMLElement) => {
        if (el.id === BAND_OVERLAY_ID || el.closest(`#${BAND_OVERLAY_ID}`)) return;
        if (el.id === '__xslt-a4-guide' || el.closest('#__xslt-a4-guide')) return;
        if (el === root || isPageSizedWrapper(el, root)) return;
        const tag = el.tagName.toLowerCase();
        if (SKIP_TAGS.has(tag) || TABLE_PARTS.has(tag)) return;
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return;
        if (r.top < edgeClientY - 0.5) return;
        if (Number.isFinite(maxClientY) && r.top >= maxClientY - 0.5) return;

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

/**
 * Bant kenarı sürüklenince kayacak hedefler:
 * - Banda ait absolute objeler (üyelik attr veya Y konumundan)
 * - Master / Page Header kenarında kalem tablosu (margin-top; relative top yok)
 * Tablo iskeleti position:relative yapılmaz (eski Detail kayması hatası).
 */
export function snapshotBandShiftTargets(
    root: HTMLElement,
    edgeClientY: number,
    maxClientY: number = Number.POSITIVE_INFINITY,
    opts?: {
        edge?: BandEdge;
        layout?: DesignBandLayout;
        isLineTable?: (table: HTMLTableElement) => boolean;
    },
): BandShiftSnapshot[] {
    const view = root.ownerDocument.defaultView;
    const out: BandShiftSnapshot[] = [];
    const seen = new Set<HTMLElement>();
    const layout = clampBandLayout(opts?.layout ?? DEFAULT_BAND_LAYOUT);
    const pageR = root.getBoundingClientRect();
    const pageH = pageR.height || 1;
    const shiftBands = opts?.edge ? new Set(BANDS_SHIFTED_BY_EDGE[opts.edge]) : null;

    const pushAbs = (el: HTMLElement) => {
        if (seen.has(el)) return;
        if (el.id === BAND_OVERLAY_ID || el.closest(`#${BAND_OVERLAY_ID}`)) return;
        if (el.id === '__xslt-a4-guide' || el.closest('#__xslt-a4-guide')) return;
        if (el === root || isPageSizedWrapper(el, root)) return;
        const tag = el.tagName.toLowerCase();
        if (SKIP_TAGS.has(tag) || TABLE_PARTS.has(tag)) return;
        if (tag === 'table') return;
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return;
        if (shiftBands) {
            const band = bandIdFromEl(el, layout, pageR.top, pageH);
            if (!shiftBands.has(band)) return;
        } else {
            if (r.top < edgeClientY - 0.5) return;
            if (Number.isFinite(maxClientY) && r.top >= maxClientY - 0.5) return;
        }
        const pos = el.style.position || view?.getComputedStyle(el).position || '';
        if (pos !== 'absolute' && pos !== 'fixed') return;
        el.style.transform = (el.style.transform || '').replace(/translateY\s*\([^)]*\)\s*/gi, '').trim();
        if (!el.style.transform) el.style.removeProperty('transform');
        const top = parseFloat(el.style.top || '') || parseFloat(view?.getComputedStyle(el).top || '') || 0;
        const left = parseFloat(el.style.left || '') || parseFloat(view?.getComputedStyle(el).left || '') || 0;
        seen.add(el);
        out.push({ el, kind: 'absolute', base: top, left, clientTop: r.top });
    };

    root.querySelectorAll<HTMLElement>('[data-xslt-obj]').forEach(pushAbs);
    root.querySelectorAll<HTMLElement>('*').forEach((el) => {
        const pos = el.style.position || view?.getComputedStyle(el).position || '';
        if (pos === 'absolute' || pos === 'fixed') pushAbs(el);
    });

    if (opts?.edge === 'pageHeaderEnd' || opts?.edge === 'masterEnd') {
        const table = findLineItemTableOnPage(root, opts.isLineTable);
        if (table && !seen.has(table)) {
            const mt = parseFloat(table.style.marginTop || '') || 0;
            seen.add(table);
            out.push({
                el: table,
                kind: 'margin',
                base: mt,
                left: 0,
                clientTop: table.getBoundingClientRect().top,
            });
        }
    }

    return out.filter((s) => !out.some((o) => o !== s && o.el.contains(s.el)));
}

/**
 * Bant s�r�klemenin tabloya yazd??? position:relative + top kal?nt?s?n? temizler.
 * Ak?? d�zenini (Column Header / Detail) geri getirir.
 */
export function stripBandRelativeFromFlow(root: ParentNode): number {
    let n = 0;
    const sel = 'table, table.lines, table.cards, table.bottom, .bottom, .vat, .words, .content';
    root.querySelectorAll<HTMLElement>(sel).forEach((el) => {
        const pos = el.style.position;
        const top = el.style.top;
        if ((pos === 'relative' || pos === 'absolute') && top) {
            el.style.removeProperty('top');
            el.style.removeProperty('left');
            el.style.removeProperty('position');
            n += 1;
        }
    });
    return n;
}

/** XSLT kayna??ndan tablo/ak?? �zerindeki bant relative top stillerini siler. */
export function stripBandRelativeFromXslt(xslt: string): string {
    // class="lines|cards|bottom|vat|words|content" veya <table ... style="...position:relative;top:...">
    return xslt.replace(
        /<(table|div|section)\b([^>]*?\bclass\s*=\s*(["'])[^"']*\b(lines|cards|bottom|vat|words|content|banner)\b[^"']*\3)([^>]*)>/gi,
        (full, tag, before, _q, _cls, after) => {
            const open = String(before) + String(after);
            if (!/style\s*=/i.test(open) && !/style\s*=/i.test(full)) return full;
            return full.replace(/\bstyle\s*=\s*("([^"]*)"|'([^']*)')/i, (sm, _q2, dq, sq) => {
                const style = dq ?? sq ?? '';
                if (!/position\s*:\s*relative/i.test(style) && !/position\s*:\s*absolute/i.test(style)) return sm;
                if (!/\btop\s*:/i.test(style)) return sm;
                const next = style
                    .replace(/(?:^|;)\s*position\s*:\s*(relative|absolute)\s*/gi, ';')
                    .replace(/(?:^|;)\s*top\s*:[^;]*/gi, ';')
                    .replace(/(?:^|;)\s*left\s*:[^;]*/gi, ';')
                    .replace(/;;+/g, ';')
                    .replace(/^\s*;\s*|\s*;\s*$/g, '')
                    .trim();
                const quote = dq != null ? '"' : "'";
                return next ? `style=${quote}${next}${quote}` : '';
            });
        },
    );
}

export function applyBandShiftDelta(
    snaps: BandShiftSnapshot[],
    deltaClientPx: number,
    scaleOf: (el: HTMLElement) => number,
): void {
    for (const s of snaps) {
        const scale = scaleOf(s.el) || 1;
        const next = s.base + deltaClientPx / scale;
        if (s.kind === 'margin') {
            s.el.style.marginTop = `${next}px`;
            continue;
        }
        if (s.kind === 'relative') {
            if (s.el.style.position !== 'relative' && s.el.style.position !== 'absolute') {
                s.el.style.position = 'relative';
            }
            s.el.style.top = `${next}px`;
            continue;
        }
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
    const hits = [/�r�n|urun|item|mal\s*hizmet/i, /miktar|qty|quantity/i, /kdv|vat|tax/i, /tutar|amount|price/i]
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

/** QR / barkod / karekod aday? (sayfan?n �st b�lgesinde). */
const isQrOrBarcodeEl = (el: HTMLElement, pageR: DOMRect): boolean => {
    const r = el.getBoundingClientRect();
    if (r.width < 24 || r.height < 24) return false;
    if (r.top > pageR.top + pageR.height * 0.38) return false;
    const tip = tipOf(el);
    if (/karekod|qrcode|qr-?code|\bqr\b|barcode|barkod/i.test(tip)) return true;
    const tag = el.tagName.toLowerCase();
    if (tag === 'canvas') return true;
    // Yakla??k kare g�rsel (QR)
    if ((tag === 'img' || tag === 'svg') && Math.abs(r.width - r.height) <= Math.max(r.width, r.height) * 0.35) {
        return r.width >= 48 && r.width <= 220;
    }
    return false;
};

/**
 * Page Header alt s?n?r?: QR/barkod?u saran �st blok (sat?r / tablo / kutu).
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
        // �st blok: tr ? table ? veya geni? absolute kutu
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

    // Page Header, Master içine taşmasın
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

type ActiveBandDrag = {
    edge: BandEdge;
    pageTop: number;
    pageH: number;
    startRatio: number;
    snaps: BandShiftSnapshot[];
    pointerId: number;
    handle: HTMLElement;
};

let activeDrag: ActiveBandDrag | null = null;
let boundHandlers: BandOverlayHandlers | null = null;

/** S�r�kleme s?ras?nda otomatik hizalamay? durdurmak i�in. */
export function isDesignBandDragging(): boolean {
    return !!activeDrag;
}

const EDGE_ACCENT: Record<BandEdge, string> = {
    pageHeaderEnd: '#2563eb',
    masterEnd: '#0284c7',
    columnHeaderEnd: '#4f46e5',
    detailEnd: '#059669',
};

const applyLayoutToLayers = (root: HTMLElement, layout: DesignBandLayout) => {
    const { pageHeaderEnd, masterEnd, columnHeaderEnd, detailEnd } = clampBandLayout(layout);
    const bands: { id: DesignBandId; top: number; height: number }[] = [
        { id: 'pageHeader', top: 0, height: pageHeaderEnd },
        { id: 'master', top: pageHeaderEnd, height: masterEnd - pageHeaderEnd },
        { id: 'columnHeader', top: masterEnd, height: columnHeaderEnd - masterEnd },
        { id: 'detail', top: columnHeaderEnd, height: detailEnd - columnHeaderEnd },
        { id: 'footer', top: detailEnd, height: 1 - detailEnd },
    ];
    for (const b of bands) {
        const el = root.querySelector(`[data-band="${b.id}"]`) as HTMLElement | null;
        if (!el) continue;
        el.style.top = `${(b.top * 100).toFixed(3)}%`;
        el.style.height = `${(b.height * 100).toFixed(3)}%`;
        el.style.display = b.height < 0.008 ? 'none' : '';
    }
    const ratios: Record<BandEdge, number> = {
        pageHeaderEnd, masterEnd, columnHeaderEnd, detailEnd,
    };
    for (const edge of Object.keys(ratios) as BandEdge[]) {
        const h = root.querySelector(`[data-band-handle="${edge}"]`) as HTMLElement | null;
        if (h && (!activeDrag || activeDrag.edge !== edge)) {
            h.style.top = `${(ratios[edge] * 100).toFixed(3)}%`;
        }
    }
};

const draftFromEdge = (cur: DesignBandLayout, edge: BandEdge, raw: number): DesignBandLayout => {
    const next = { ...cur };
    next[edge] = raw;
    return clampBandLayout(next);
};

const finishDrag = () => {
    const d = activeDrag;
    activeDrag = null;
    if (!d || !boundHandlers) return;
    boundHandlers.onDragEnd(boundHandlers.getLayout(), d.snaps);
};

const onHandlePointerMove = (e: PointerEvent) => {
    if (!activeDrag || !boundHandlers) return;
    if (e.pointerId !== activeDrag.pointerId) return;
    const raw = (e.clientY - activeDrag.pageTop) / activeDrag.pageH;
    const draft = draftFromEdge(boundHandlers.getLayout(), activeDrag.edge, raw);
    const ratio = draft[activeDrag.edge];
    const deltaClient = (ratio - activeDrag.startRatio) * activeDrag.pageH;
    applyBandShiftDelta(activeDrag.snaps, deltaClient, boundHandlers.scaleOf);
    boundHandlers.setLayoutLive(draft);
    activeDrag.handle.style.top = `${(ratio * 100).toFixed(3)}%`;
    const bandEl = activeDrag.handle.ownerDocument.getElementById(BAND_OVERLAY_ID);
    if (bandEl) applyLayoutToLayers(bandEl, draft);
    e.preventDefault();
};

const onHandlePointerUp = (e: PointerEvent) => {
    if (!activeDrag || e.pointerId !== activeDrag.pointerId) return;
    try { activeDrag.handle.releasePointerCapture(e.pointerId); } catch { /* */ }
    activeDrag.handle.removeEventListener('pointermove', onHandlePointerMove);
    activeDrag.handle.removeEventListener('pointerup', onHandlePointerUp);
    activeDrag.handle.removeEventListener('pointercancel', onHandlePointerUp);
    finishDrag();
};

/**
 * FastReport b�l�m katman? + s?n?r tutama�lar?.
 * S?n?r s�r�klenince �izginin alt?ndaki serbest (absolute) objeler birlikte kayar.
 */
export function syncDesignBandOverlay(
    page: HTMLElement | null,
    layout: DesignBandLayout,
    labels: Record<DesignBandId, string>,
    visible: boolean,
    handlers?: BandOverlayHandlers | null,
): void {
    const doc = page?.ownerDocument;
    let root = doc?.getElementById(BAND_OVERLAY_ID) as HTMLElement | null;
    if (!visible || !page || !doc) {
        root?.remove();
        boundHandlers = null;
        return;
    }
    if (handlers) boundHandlers = handlers;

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

    const clamped = clampBandLayout(layout);
    root.style.cssText = [
        'position:absolute',
        'inset:0',
        'z-index:2147483000',
        'pointer-events:none',
        'overflow:visible',
        'font-family:system-ui,sans-serif',
    ].join(';');

    if (!activeDrag) {
        root.innerHTML = '';
        const bands: { id: DesignBandId; top: number; height: number }[] = [
            { id: 'pageHeader', top: 0, height: clamped.pageHeaderEnd },
            { id: 'master', top: clamped.pageHeaderEnd, height: clamped.masterEnd - clamped.pageHeaderEnd },
            { id: 'columnHeader', top: clamped.masterEnd, height: clamped.columnHeaderEnd - clamped.masterEnd },
            { id: 'detail', top: clamped.columnHeaderEnd, height: clamped.detailEnd - clamped.columnHeaderEnd },
            { id: 'footer', top: clamped.detailEnd, height: 1 - clamped.detailEnd },
        ];

        for (const b of bands) {
            if (b.height < 0.008) continue;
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

        const edges: { edge: BandEdge; ratio: number; title: string }[] = [
            { edge: 'pageHeaderEnd', ratio: clamped.pageHeaderEnd, title: labels.pageHeader },
            { edge: 'masterEnd', ratio: clamped.masterEnd, title: labels.master },
            { edge: 'columnHeaderEnd', ratio: clamped.columnHeaderEnd, title: labels.columnHeader },
            { edge: 'detailEnd', ratio: clamped.detailEnd, title: labels.detail },
        ];

        for (const { edge, ratio, title } of edges) {
            const accent = EDGE_ACCENT[edge];
            const handle = doc.createElement('div');
            handle.setAttribute('data-band-handle', edge);
            handle.title = `${title} � s�r�kleyince alttaki objeler birlikte kayar`;
            handle.style.cssText = [
                'position:absolute',
                'left:0',
                'right:0',
                'height:14px',
                'margin-top:-7px',
                'cursor:row-resize',
                'pointer-events:auto',
                'touch-action:none',
                'z-index:6',
                'background:transparent',
            ].join(';');
            const line = doc.createElement('div');
            line.style.cssText = [
                'position:absolute',
                'left:18px',
                'right:8px',
                'top:6px',
                'height:2px',
                `background:${accent}`,
                'opacity:0.85',
                'box-shadow:0 0 0 1px rgba(255,255,255,0.65)',
                'pointer-events:none',
            ].join(';');
            const grip = doc.createElement('div');
            grip.style.cssText = [
                'position:absolute',
                'left:50%',
                'top:3px',
                'transform:translateX(-50%)',
                'width:36px',
                'height:8px',
                'border-radius:4px',
                `background:${accent}`,
                'box-shadow:0 1px 2px rgba(15,23,42,0.2)',
                'pointer-events:none',
            ].join(';');
            handle.appendChild(line);
            handle.appendChild(grip);
            handle.style.top = `${(ratio * 100).toFixed(3)}%`;

            handle.addEventListener('pointerdown', (ev: PointerEvent) => {
                if (ev.button !== 0 || !boundHandlers || activeDrag) return;
                const pr = page.getBoundingClientRect();
                if (pr.height <= 0) return;
                ev.preventDefault();
                ev.stopPropagation();
                const startLayout = clampBandLayout(boundHandlers.getLayout());
                const startRatio = startLayout[edge];
                const { minY, maxY } = shiftRangeForEdge(startLayout, edge, pr.top, pr.height);
                const snapOpts = { edge, layout: startLayout, isLineTable: boundHandlers.isLineTable };
                let snaps = snapshotBandShiftTargets(page, minY, maxY, snapOpts);
                if (!snaps.length && page !== doc.body) {
                    snaps = snapshotBandShiftTargets(doc.body, minY, maxY, snapOpts);
                }
                activeDrag = {
                    edge,
                    pageTop: pr.top,
                    pageH: pr.height,
                    startRatio,
                    snaps,
                    pointerId: ev.pointerId,
                    handle,
                };
                try { handle.setPointerCapture(ev.pointerId); } catch { /* */ }
                handle.addEventListener('pointermove', onHandlePointerMove);
                handle.addEventListener('pointerup', onHandlePointerUp);
                handle.addEventListener('pointercancel', onHandlePointerUp);
            });
            root.appendChild(handle);
        }
    } else {
        applyLayoutToLayers(root, clamped);
    }
}
