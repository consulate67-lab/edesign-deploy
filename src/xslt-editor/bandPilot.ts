/**
 * FastReport bant üyeliği — tüm hazır ve manuel XSLT tasarımları.
 * Bant üyeliği editör önizlemesinde kalır (XSLT’ye yazılmaz).
 * Katalog grupları + varsayılan ekleme konumu + Y’ye göre bant ataması.
 */
import { isLineField, type CatalogField } from './fieldCatalog';
import {
    BAND_ORDER,
    clampBandLayout,
    findLineItemTableOnPage,
    type DesignBandId,
    type DesignBandLayout,
} from './designBands';

/** @deprecated Artık tüm tasarımlarda bantlar açık; geriye dönük uyumluluk. */
export const BAND_PILOT_TEMPLATE_ID = 'perakende-magaza-arsiv';

/** Önizleme DOM’unda bant işareti (teslim/XSLT’ye yazılmaz). */
export const PREVIEW_BAND_ATTR = 'data-edesign-band';

const FOOTER_PATH_RE =
    /\/(LegalMonetaryTotal|TaxTotal|WithholdingTaxTotal|PaymentMeans|PaymentTerms|PricingExchangeRate|TaxCurrencyCode|PricingCurrencyCode|AllowanceCharge)\b/;

const FOOTER_CATEGORY_RE =
    /^(Tutarlar|Vergiler|Vergi Türleri|Ödeme|Döviz\s*\/\s*Kur|Kesintiler|Totals|Taxes|Payment|Currency)/i;

/**
 * Bant özellikleri tüm hazır ve manuel XSLT’lerde açıktır.
 * (Eski pilot kapısı; imza korunsun diye bırakıldı.)
 */
export function isBandPilotDesign(docName?: string | null, xslt?: string | null): boolean {
    void docName;
    void xslt;
    return true;
}

/** Katalog alanını FastReport bandına yerleştirir (sol panel). */
export function catalogBandOf(f: CatalogField): DesignBandId {
    if (isLineField(f)) return 'detail';
    if (FOOTER_PATH_RE.test(f.path)) return 'footer';
    if (/^Satır\b/i.test(f.category) || /\b(Line|Kalem|Item)\b/i.test(f.category)) return 'detail';
    if (FOOTER_CATEGORY_RE.test(f.category)) return 'footer';
    // Belge başlığı / karekod alanı — Page Header’a yakın alanlar az; çoğu Master.
    if (/Karekod|QR|Barkod|Barcode/i.test(f.label) || /Karekod|QR|Barkod/i.test(f.category)) {
        return 'pageHeader';
    }
    return 'master';
}

export function bandIdAtRatio(layout: DesignBandLayout, ratio: number): DesignBandId {
    const L = clampBandLayout(layout);
    if (ratio < L.pageHeaderEnd) return 'pageHeader';
    if (ratio < L.masterEnd) return 'master';
    if (ratio < L.columnHeaderEnd) return 'columnHeader';
    if (ratio < L.detailEnd) return 'detail';
    return 'footer';
}

/** Bant dikey aralığı (sayfa oranı). */
export function bandSpan(layout: DesignBandLayout, id: DesignBandId): { top: number; bottom: number } {
    const L = clampBandLayout(layout);
    switch (id) {
        case 'pageHeader': return { top: 0, bottom: L.pageHeaderEnd };
        case 'master': return { top: L.pageHeaderEnd, bottom: L.masterEnd };
        case 'columnHeader': return { top: L.masterEnd, bottom: L.columnHeaderEnd };
        case 'detail': return { top: L.columnHeaderEnd, bottom: L.detailEnd };
        case 'footer': return { top: L.detailEnd, bottom: 1 };
    }
}

/**
 * Sınıf tabanlı şablonlar (.banner / .cards / .lines / .bottom) için bant çıkarımı.
 * Yoksa null → çağıran taraf geometric inferBandLayoutFromPage kullanır.
 */
export function inferPilotBandLayout(page: HTMLElement): DesignBandLayout | null {
    const banner = page.querySelector('.banner') as HTMLElement | null;
    const lines = (
        page.querySelector('table.lines') as HTMLTableElement | null
    ) ?? findLineItemTableOnPage(page);
    if (!banner && !lines) return null;
    if (!lines) return null;

    const pageR = page.getBoundingClientRect();
    const pageH = pageR.height;
    if (pageH < 80) return null;
    const ratio = (y: number) => (y - pageR.top) / pageH;

    const campaign = page.querySelector('.campaign') as HTMLElement | null;
    const cards = page.querySelector('table.cards') as HTMLElement | null;
    const bottom = page.querySelector('.bottom, .totals, .grand, .footer, .vat, .words') as HTMLElement | null;
    const footer = page.querySelector('.footer') as HTMLElement | null;

    let pageHeaderEnd: number;
    if (banner) {
        const bannerBottom = banner.getBoundingClientRect().bottom;
        pageHeaderEnd = ratio(campaign ? campaign.getBoundingClientRect().bottom : bannerBottom);
    } else {
        // Manuel / GİB şablon: üstteki logo/QR bloğu yoksa hafif üst dilim
        pageHeaderEnd = DEFAULT_PAGE_HEADER_FALLBACK;
        const topImg = page.querySelector('img, canvas, svg, [data-obj-kind="karekod"], [data-obj-kind="barcode"]') as HTMLElement | null;
        if (topImg) {
            const r = topImg.getBoundingClientRect();
            if (r.top < pageR.top + pageH * 0.35) {
                pageHeaderEnd = Math.max(pageHeaderEnd, ratio(r.bottom + 4));
            }
        }
    }

    const colRow = Array.from(lines.rows).find((tr) => {
        if (tr.querySelector('th')) return true;
        const tip = (tr.textContent || '').replace(/\s+/g, ' ');
        return [/ürün|urun|item/i, /miktar|qty/i, /kdv|vat/i, /tutar|amount/i]
            .filter((re) => re.test(tip)).length >= 2;
    }) ?? null;

    const cardsBottom = cards?.getBoundingClientRect().bottom;
    const masterEnd = ratio(
        colRow ? colRow.getBoundingClientRect().top
            : (cardsBottom ?? lines.getBoundingClientRect().top),
    );
    const columnHeaderEnd = ratio(
        colRow ? colRow.getBoundingClientRect().bottom
            : lines.getBoundingClientRect().top + 28,
    );
    const detailEnd = ratio(
        bottom?.getBoundingClientRect().top
            ?? footer?.getBoundingClientRect().top
            ?? lines.getBoundingClientRect().bottom + 8,
    );

    return clampBandLayout({
        version: 2,
        pageHeaderEnd,
        masterEnd,
        columnHeaderEnd,
        detailEnd,
    });
}

const DEFAULT_PAGE_HEADER_FALLBACK = 0.12;

/**
 * Önizlemede objelere bant ata (yalnız DOM attribute).
 * kind/heuristik + Y konumu — hazır ve manuel XSLT.
 */
export function assignPreviewBands(
    page: HTMLElement,
    layout: DesignBandLayout,
    isLineTable?: (table: HTMLTableElement) => boolean,
): number {
    const pageR = page.getBoundingClientRect();
    const pageH = pageR.height || 1;
    let n = 0;
    const mark = (el: HTMLElement, band: DesignBandId) => {
        if (el.getAttribute(PREVIEW_BAND_ATTR) !== band) {
            el.setAttribute(PREVIEW_BAND_ATTR, band);
            n += 1;
        }
    };

    const lineTable = findLineItemTableOnPage(page, isLineTable);

    const L = clampBandLayout(layout);
    const colTop = pageR.top + pageH * L.masterEnd;
    const colBottom = pageR.top + pageH * L.columnHeaderEnd;

    page.querySelectorAll<HTMLElement>('[data-xslt-obj]').forEach((el) => {
        const kind = el.getAttribute('data-obj-kind') || '';
        if (kind === 'karekod' || kind === 'barcode') {
            mark(el, 'pageHeader');
            return;
        }
        if (lineTable && lineTable.contains(el)) {
            const th = el.closest('th');
            const tr = el.closest('tr') as HTMLTableRowElement | null;
            const headRow = Array.from(lineTable.rows).find((r) => !!r.querySelector('th')) ?? lineTable.rows[0] ?? null;
            const isHead = !!th || (!!tr && tr === headRow);
            mark(el, isHead ? 'columnHeader' : 'detail');
            return;
        }
        if (el.closest('table.lines')) {
            const th = el.closest('th');
            mark(el, th ? 'columnHeader' : 'detail');
            return;
        }
        if (el.closest('.banner, .qr-tile, .header')) {
            mark(el, 'pageHeader');
            return;
        }
        if (el.closest('.bottom, .totals, .grand, .footer, .vat, .words')) {
            mark(el, 'footer');
            return;
        }
        if (el.closest('.cards, .campaign, .content, .party, .seller, .buyer')) {
            mark(el, 'master');
            return;
        }
        // Kolon başlığı bandı Y aralığındaki serbest objeler → Column Header
        const r = el.getBoundingClientRect();
        const mid = (r.top + r.bottom) / 2;
        if (mid >= colTop - 2 && mid <= colBottom + 2) {
            mark(el, 'columnHeader');
            return;
        }
        mark(el, bandIdAtRatio(layout, (mid - pageR.top) / pageH));
    });

    // Yapısal bloklar (tablo vb.) — sürükleme hedefi için
    const banner = page.querySelector('.banner') as HTMLElement | null;
    if (banner) mark(banner, 'pageHeader');
    const cards = page.querySelector('table.cards') as HTMLElement | null;
    if (cards) mark(cards, 'master');
    if (lineTable) {
        mark(lineTable, 'detail');
        const head = Array.from(lineTable.rows).find((tr) => !!tr.querySelector('th'))
            ?? lineTable.rows[0]
            ?? null;
        if (head) mark(head as HTMLElement, 'columnHeader');
    }
    const bottom = page.querySelector('.bottom, .totals, .grand') as HTMLElement | null;
    if (bottom) mark(bottom, 'footer');

    return n;
}

/** Bırakma / sürükleme sonrası bandı Y’ye göre güncelle. */
export function updateElementBandFromY(el: HTMLElement, page: HTMLElement, layout: DesignBandLayout): DesignBandId {
    const pageR = page.getBoundingClientRect();
    const mid = (el.getBoundingClientRect().top + el.getBoundingClientRect().bottom) / 2;
    const band = bandIdAtRatio(layout, (mid - pageR.top) / pageR.height);
    el.setAttribute(PREVIEW_BAND_ATTR, band);
    return band;
}

/**
 * Kataloğdan eklerken varsayılan absolute konum (sayfa px, bant ortası-üstü).
 */
export function defaultAbsoluteInBand(
    page: HTMLElement,
    layout: DesignBandLayout,
    band: DesignBandId,
    size = { w: 160, h: 28 },
): { left: number; top: number } {
    const pageR = page.getBoundingClientRect();
    const span = bandSpan(layout, band);
    const y = pageR.height * (span.top + (span.bottom - span.top) * 0.12);
    const x = Math.max(24, pageR.width * 0.08);
    let top = y;
    const occupied = Array.from(page.querySelectorAll<HTMLElement>('[data-xslt-obj]'))
        .filter((el) => el.getAttribute(PREVIEW_BAND_ATTR) === band && (el.style.position === 'absolute' || el.style.position === 'fixed'))
        .map((el) => el.getBoundingClientRect());
    for (let guard = 0; guard < 12; guard++) {
        const hit = occupied.some((r) => Math.abs(r.top - (pageR.top + top)) < size.h + 4);
        if (!hit) break;
        top += size.h + 8;
    }
    return { left: Math.round(x), top: Math.round(top) };
}

export function groupCatalogByBand<T extends { f: CatalogField }>(
    items: T[],
): { band: DesignBandId; items: T[] }[] {
    const map = new Map<DesignBandId, T[]>();
    for (const id of BAND_ORDER) map.set(id, []);
    for (const s of items) {
        const b = catalogBandOf(s.f);
        map.get(b)!.push(s);
    }
    return BAND_ORDER
        .map((band) => ({ band, items: map.get(band) ?? [] }))
        .filter((g) => g.items.length > 0);
}

/**
 * Absolute objeleri atanmış bandın dikey aralığına oturt.
 * Akış (static) içeriğe dokunulmaz.
 */
export function clampAbsoluteObjectsIntoBands(
    page: HTMLElement,
    layout: DesignBandLayout,
    scaleOf: (el: HTMLElement) => number,
): HTMLElement[] {
    const pageR = page.getBoundingClientRect();
    const pageH = pageR.height || 1;
    const moved: HTMLElement[] = [];
    page.querySelectorAll<HTMLElement>('[data-xslt-obj]').forEach((el) => {
        const pos = el.style.position || '';
        if (pos !== 'absolute' && pos !== 'fixed') return;
        const band = (el.getAttribute(PREVIEW_BAND_ATTR) || '') as DesignBandId;
        if (!BAND_ORDER.includes(band)) return;
        const span = bandSpan(layout, band);
        const r = el.getBoundingClientRect();
        const topRatio = (r.top - pageR.top) / pageH;
        if (topRatio >= span.top - 0.008 && topRatio <= span.bottom - 0.01) return;
        const scale = scaleOf(el) || 1;
        const targetClientY = pageR.top + pageH * (span.top + Math.min(0.04, (span.bottom - span.top) * 0.15));
        const curTop = parseFloat(el.style.top || '') || 0;
        const delta = (targetClientY - r.top) / scale;
        el.style.top = `${curTop + delta}px`;
        moved.push(el);
    });
    return moved;
}
