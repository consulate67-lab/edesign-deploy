/**
 * FastReport benzeri sayfa bölümleri ? Master / Detail / Sayfa sonu.
 *
 * Editör önizlemesinde yumu?ak alan boyamas? + sol etiket.
 * Sürüklenebilir k?lavuz çizgisi YOK; nesneler serbest düzenlenir,
 * alanlara kilitlenmez. XSLT?ye yaz?lmaz.
 */

export type DesignBandId = 'master' | 'detail' | 'footer';

/** Sistemsel bant s?n?rlar? (sayfa yüksekli?i oran?, 0?1). */
export type DesignBandLayout = {
    version: 1;
    masterEnd: number;
    detailEnd: number;
};

/** FastReport tarz?: üst blok · kalem alan? · sayfa sonu */
export const DEFAULT_BAND_LAYOUT: DesignBandLayout = {
    version: 1,
    masterEnd: 0.36,
    detailEnd: 0.78,
};

const MIN_BAND = 0.08;

export const clampBandLayout = (layout: DesignBandLayout): DesignBandLayout => {
    let masterEnd = Math.min(1 - 2 * MIN_BAND, Math.max(MIN_BAND, layout.masterEnd));
    let detailEnd = Math.min(1 - MIN_BAND, Math.max(masterEnd + MIN_BAND, layout.detailEnd));
    if (detailEnd - masterEnd < MIN_BAND) detailEnd = masterEnd + MIN_BAND;
    if (1 - detailEnd < MIN_BAND) {
        detailEnd = 1 - MIN_BAND;
        masterEnd = Math.min(masterEnd, detailEnd - MIN_BAND);
    }
    return { version: 1, masterEnd, detailEnd };
};

export const BAND_ORDER: DesignBandId[] = ['master', 'detail', 'footer'];

const storageKey = (designId?: number | string | null) =>
    `edxdocu:design-bands:v1:${designId ?? 'draft'}`;

export function loadBandLayout(designId?: number | string | null): DesignBandLayout {
    try {
        const raw = localStorage.getItem(storageKey(designId))
            ?? localStorage.getItem(`edxdocu:design-bands:${designId ?? 'draft'}`);
        if (!raw) return { ...DEFAULT_BAND_LAYOUT };
        const parsed = JSON.parse(raw) as Partial<DesignBandLayout>;
        return clampBandLayout({
            version: 1,
            masterEnd: Number(parsed.masterEnd) || DEFAULT_BAND_LAYOUT.masterEnd,
            detailEnd: Number(parsed.detailEnd) || DEFAULT_BAND_LAYOUT.detailEnd,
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
    master: { bg: 'rgba(14, 165, 233, 0.04)', accent: '#0284c7' },
    detail: { bg: 'rgba(16, 185, 129, 0.045)', accent: '#059669' },
    footer: { bg: 'rgba(245, 158, 11, 0.05)', accent: '#d97706' },
};

/**
 * FastReport tarz? bölüm katman?: yumu?ak boya + sol etiket.
 * Sürükleme tutamac? / mavi k?lavuz yok ? pointer-events:none.
 */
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

    const { masterEnd, detailEnd } = clampBandLayout(layout);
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
        { id: 'master', top: 0, height: masterEnd },
        { id: 'detail', top: masterEnd, height: detailEnd - masterEnd },
        { id: 'footer', top: detailEnd, height: 1 - detailEnd },
    ];

    for (const b of bands) {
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
            'top:6px',
            'left:22px',
            'padding:2px 7px',
            'border-radius:3px',
            'font:700 10px/14px system-ui,sans-serif',
            'letter-spacing:0.4px',
            'text-transform:uppercase',
            `color:${colors.accent}`,
            'background:rgba(255,255,255,0.88)',
            `border:1px solid ${colors.accent}44`,
            'pointer-events:none',
            'user-select:none',
            'opacity:0.92',
        ].join(';');
        el.appendChild(tag);
        root.appendChild(el);
    }
}
