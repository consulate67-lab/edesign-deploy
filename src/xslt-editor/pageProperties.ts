/**
 * FastReport benzeri Sayfa Özellikleri (editör ayarı).
 * Kağıt boyutu uygulaması ayrıca bağlanacak; şimdilik saklanır + UI.
 */

export type PagePaperPreset = 'A4' | 'A5' | 'Letter' | 'Legal' | 'Custom';

export type PageDuplexMode = 'Default' | 'Simplex' | 'Vertical' | 'Horizontal';

export type PageProperties = {
    paper: PagePaperPreset;
    /** mm */
    widthMm: number;
    /** mm */
    heightMm: number;
    landscape: boolean;
    leftMarginMm: number;
    topMarginMm: number;
    rightMarginMm: number;
    bottomMarginMm: number;
    mirrorMargins: boolean;
    /** 0/1 = tek kolon */
    columnCount: number;
    columnWidthMm: number;
    duplex: PageDuplexMode;
    watermark: string;
    extraDesignWidth: boolean;
    /** İlk sayfa / diğer sayfalar — yazıcı kaynağı (UI) */
    paperSourceFirst: string;
    paperSourceOther: string;
};

export const DEFAULT_PAGE_PROPERTIES: PageProperties = {
    paper: 'A4',
    widthMm: 210,
    heightMm: 297,
    landscape: false,
    leftMarginMm: 10,
    topMarginMm: 10,
    rightMarginMm: 10,
    bottomMarginMm: 10,
    mirrorMargins: false,
    columnCount: 1,
    columnWidthMm: 0,
    duplex: 'Default',
    watermark: '',
    extraDesignWidth: false,
    paperSourceFirst: '',
    paperSourceOther: '',
};

export const PAPER_PRESETS: { id: PagePaperPreset; w: number; h: number }[] = [
    { id: 'A4', w: 210, h: 297 },
    { id: 'A5', w: 148, h: 210 },
    { id: 'Letter', w: 215.9, h: 279.4 },
    { id: 'Legal', w: 215.9, h: 355.6 },
    { id: 'Custom', w: 210, h: 297 },
];

const storageKey = (designId?: number | string | null) =>
    `edxdocu:page-props:v1:${designId ?? 'draft'}`;

export function loadPageProperties(designId?: number | string | null): PageProperties {
    try {
        const raw = localStorage.getItem(storageKey(designId));
        if (!raw) return { ...DEFAULT_PAGE_PROPERTIES };
        const parsed = JSON.parse(raw) as Partial<PageProperties>;
        return { ...DEFAULT_PAGE_PROPERTIES, ...parsed };
    } catch {
        return { ...DEFAULT_PAGE_PROPERTIES };
    }
}

export function savePageProperties(
    props: PageProperties,
    designId?: number | string | null,
): void {
    try {
        localStorage.setItem(storageKey(designId), JSON.stringify(props));
    } catch {
        /* ignore */
    }
}

export function applyPaperPreset(props: PageProperties, preset: PagePaperPreset): PageProperties {
    const hit = PAPER_PRESETS.find((p) => p.id === preset);
    if (!hit || preset === 'Custom') return { ...props, paper: preset };
    const landscape = props.landscape;
    return {
        ...props,
        paper: preset,
        widthMm: landscape ? hit.h : hit.w,
        heightMm: landscape ? hit.w : hit.h,
    };
}

export function toggleLandscape(props: PageProperties): PageProperties {
    return {
        ...props,
        landscape: !props.landscape,
        widthMm: props.heightMm,
        heightMm: props.widthMm,
    };
}
