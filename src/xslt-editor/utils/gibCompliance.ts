/**
 * İndirilen XSLT'yi e-belge yükleme kurallarına göre hazırlar ve denetler:
 * - Dosya boyutu genellikle 150 KB altında olmalı.
 * - Dışarıdan kaynak (resim URL'si, betik, stil dosyası) yüklenmemeli.
 * - Tablo kolon oranları toplamı %100'ü aşmamalı, sayfa dar ekranda taşmamalı.
 */
import {
    XML_TAG_RE_SOURCE, findLiteralTagByOrdinal, findObjTag, setTagAttribute, setTagStyleProperty,
} from './xsltStyleEdit';

export const GIB_SIZE_LIMIT = 150 * 1024;

export const byteLength = (s: string) => new TextEncoder().encode(s).length;

/**
 * İki eleman etiketi arasındaki yalnız boşluktan oluşan girintiyi tek satır
 * sonuna indirir. XSLT 1.0 bu düğümleri zaten stil sayfasından atar (xsl:text
 * ve xml:space="preserve" hariç), bu yüzden çıktı değişmez. CDATA / yorum
 * bitişiğindeki boşluk komşu metnin parçası olabileceğinden dokunulmaz.
 */
export function compactXslt(xslt: string): string {
    if (/\sxml:space\s*=\s*["']preserve/.test(xslt)) return xslt;
    const nl = xslt.includes('\r\n') ? '\r\n' : '\n';
    const re = new RegExp(XML_TAG_RE_SOURCE, 'g');
    let out = '';
    let last = 0;
    let prevIsTag = false;
    let inText = false;
    for (let m: RegExpExecArray | null; (m = re.exec(xslt));) {
        const isTag = !!m[2];
        const gap = xslt.slice(last, m.index);
        out += prevIsTag && isTag && !inText && gap.includes('\n') && /^[ \t\r\n]+$/.test(gap) ? nl : gap;
        out += m[0];
        last = m.index + m[0].length;
        prevIsTag = isTag;
        if (m[2] === 'xsl:text') inText = m[1] !== '/' && m[4] !== '/';
    }
    return out + xslt.slice(last);
}

const RESOURCE_TAG_RE = /<(img|script|link|iframe|frame|embed|object|source|audio|video|input|image|use)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const RESOURCE_ATTR_RE = /\s(?:src|href|data|xlink:href|background)\s*=\s*(["'])([\s\S]*?)\1/gi;
const CSS_URL_RE = /url\(\s*(?:&quot;|&apos;|["'])?\s*((?:https?:)?\/\/[^"')\s&]+)/gi;
const CSS_IMPORT_RE = /@import\s+(?:url\(\s*)?(?:&quot;|&apos;|["'])?([^"');\s&]+)/gi;
const XSL_SRC_RE = /<xsl:attribute\s+name\s*=\s*["']src["']\s*>\s*((?:https?:)?\/\/[^<\s]+)/gi;

const isEmbedded = (v: string) => {
    const s = v.trim();
    return !s || s.startsWith('#') || /^data:/i.test(s) || s.includes('{') || /^(?:javascript|about):/i.test(s);
};

/** Belge açılırken dışarıdan yüklenecek kaynaklar (resim, betik, stil, yazı tipi). */
export function findExternalLinks(xslt: string): string[] {
    const found = new Set<string>();
    const add = (v: string) => found.add(v.trim().slice(0, 120));
    for (const m of xslt.matchAll(RESOURCE_TAG_RE)) {
        for (const a of m[2].matchAll(RESOURCE_ATTR_RE)) {
            if (!isEmbedded(a[2])) add(a[2]);
        }
    }
    for (const m of xslt.matchAll(CSS_URL_RE)) add(m[1]);
    for (const m of xslt.matchAll(CSS_IMPORT_RE)) add(m[1]);
    for (const m of xslt.matchAll(XSL_SRC_RE)) add(m[1]);
    return [...found];
}

// Eski onaylı dosyalardaki çevrimiçi lisans mührü (shared/license-lock.js → buildSeal):
// belge her açıldığında dış adrese istek attığı için indirmede çıkarılır. Çevrimdışı
// VKN kilidi mühürden bağımsızdır.
const ONLINE_SEAL_RE = new RegExp(
    '<([\\w.-]+):element name="style"><\\1:attribute name="type">text/css</\\1:attribute>'
    + '<\\1:text>@media print\\{\\.(x[a-z]{7})\\{position:fixed!important\\}\\}</\\1:text></\\1:element>'
    + '<\\1:element name="div"><\\1:attribute name="class">\\2</\\1:attribute>'
    + '<\\1:attribute name="style"><\\1:value-of select="concat\\([^"]*?url\\([^"]*"/></\\1:attribute></\\1:element>',
    'g',
);

export const stripOnlineSeal = (xslt: string) => xslt.replace(ONLINE_SEAL_RE, '');

const VIEWPORT_META = '<meta name="viewport" content="width=device-width, initial-scale=1"/>';

/** Mobil tarayıcıların sayfayı masaüstü genişliğinde küçültmemesi için viewport bildirimi. */
export function ensureViewportMeta(xslt: string): string {
    if (/<meta\b[^>]*\bname\s*=\s*["']viewport["']/i.test(xslt)) return xslt;
    const head = xslt.match(/<head\b(?:[^>"']|"[^"]*"|'[^']*')*?(?<!\/)>/i);
    if (head?.index === undefined) return xslt;
    const at = head.index + head[0].length;
    return xslt.slice(0, at) + VIEWPORT_META + xslt.slice(at);
}

interface LayoutFix {
    ordinal: number;
    tag: string;
    via: 'attr' | 'style';
    prop: string;
    value: string;
}

export interface LayoutResult {
    xslt: string;
    /** Kolon oranları %100'e indirilen satırlar. */
    rows: number;
    /** Sabit genişliğine max-width:100% eklenen sayfa / tablo kutuları. */
    responsive: number;
}

const PCT_RE = /^\s*(\d+(?:\.\d+)?)\s*%\s*$/;
const FIXED_CSS_RE = /^\s*\d+(?:\.\d+)?(?:px|mm|cm|pt|pc|in)\s*$/i;
const FIXED_ATTR_RE = /^\s*\d+(?:\.\d+)?(?:px)?\s*$/i;
const BOX_TAGS = new Set(['body', 'div', 'table', 'section', 'article', 'main', 'form', 'center']);
const MIN_BOX_WIDTH = 400;

const ordinalOf = (el: Element) => {
    const v = el.getAttribute('data-xsrc');
    return v === null ? null : Number(v);
};

function percentWidth(el: HTMLElement): { value: number; via: 'attr' | 'style' } | null {
    const inline = el.style.width;
    if (inline) {
        const m = inline.match(PCT_RE);
        return m ? { value: Number(m[1]), via: 'style' } : null;
    }
    const m = el.getAttribute('width')?.match(PCT_RE);
    return m ? { value: Number(m[1]), via: 'attr' } : null;
}

/** Yüzdeli kolonları toplamı %100'ü aşan satırları orantılı olarak %100'e indirir. */
function balanceColumns(doc: Document, fixes: LayoutFix[]): number {
    const done = new Set<number>();
    let rows = 0;
    const groups: HTMLElement[][] = [
        ...Array.from(doc.querySelectorAll('tr')).map(tr => Array.from((tr as HTMLTableRowElement).cells)),
        ...Array.from(doc.querySelectorAll('colgroup')).map(g => Array.from(g.querySelectorAll('col'))),
    ];
    for (const cells of groups) {
        if (cells.length < 2) continue;
        const widths = cells.map(percentWidth);
        const ords = cells.map(ordinalOf);
        if (widths.some(w => !w) || ords.some(o => o === null || done.has(o))) continue;
        const sum = widths.reduce((a, w) => a + w!.value, 0);
        if (sum <= 100.5) continue;
        let acc = 0;
        cells.forEach((c, i) => {
            const v = i === cells.length - 1
                ? Math.round((100 - acc) * 100) / 100
                : Math.round((widths[i]!.value * 100 / sum) * 100) / 100;
            acc += v;
            done.add(ords[i]!);
            fixes.push({ ordinal: ords[i]!, tag: c.tagName.toLowerCase(), via: widths[i]!.via, prop: 'width', value: `${v}%` });
        });
        rows++;
    }
    return rows;
}

function sheetWidthRules(doc: Document): { selector: string; width: string }[] {
    const rules: { selector: string; width: string }[] = [];
    for (const sheet of Array.from(doc.styleSheets)) {
        let list: CSSRuleList;
        try {
            list = sheet.cssRules;
        } catch {
            continue;
        }
        for (const r of Array.from(list)) {
            const rule = r as CSSStyleRule;
            if (typeof rule.selectorText === 'string' && rule.style?.width) rules.push({ selector: rule.selectorText, width: rule.style.width });
        }
    }
    return rules;
}

function hasFixedWidth(el: HTMLElement, rules: { selector: string; width: string }[]): boolean {
    if (el.style.width) return FIXED_CSS_RE.test(el.style.width);
    const attr = el.getAttribute('width');
    if (attr !== null) return FIXED_ATTR_RE.test(attr);
    let fixed = false;
    for (const r of rules) {
        try {
            if (el.matches(r.selector)) fixed = FIXED_CSS_RE.test(r.width);
        } catch {
            // Tarayıcının tanımadığı seçici.
        }
    }
    return fixed;
}

/**
 * Sabit genişlikli dış sayfa / tablo kutusuna max-width:100% ekler: masaüstünde
 * ve baskıda genişlik aynı kalır, dar ekranda yatay taşma olmaz.
 */
function makeResponsive(doc: Document, fixes: LayoutFix[]): number {
    const win = doc.defaultView;
    const body = doc.body;
    if (!win || !body) return 0;
    const rules = sheetWidthRules(doc);
    let count = 0;
    const visit = (el: HTMLElement, depth: number) => {
        const tag = el.tagName.toLowerCase();
        const ord = ordinalOf(el);
        const cs = win.getComputedStyle(el);
        if (!BOX_TAGS.has(tag) || el.hasAttribute('data-xslt-obj') || cs.position === 'absolute' || cs.position === 'fixed') return;
        if (ord !== null && cs.maxWidth === 'none' && el.getBoundingClientRect().width >= MIN_BOX_WIDTH && hasFixedWidth(el, rules)) {
            fixes.push({ ordinal: ord, tag, via: 'style', prop: 'max-width', value: '100%' });
            count++;
            return;
        }
        if (depth >= 4) return;
        for (const c of Array.from(el.children)) visit(c as HTMLElement, depth + 1);
    };
    visit(body, 0);
    return count;
}

/**
 * Önizleme belgesine bakarak kolon oranlarını ve sayfa genişliğini düzeltir.
 * `xslt`, önizlemenin data-xsrc sıra numaralarının ait olduğu kaynak olmalı.
 */
export function applyGibLayout(xslt: string, doc: Document | null | undefined): LayoutResult {
    if (!doc?.body) return { xslt, rows: 0, responsive: 0 };
    const fixes: LayoutFix[] = [];
    const rows = balanceColumns(doc, fixes);
    const responsive = makeResponsive(doc, fixes);
    let out = xslt;
    let applied = 0;
    for (const f of fixes) {
        const tag = findLiteralTagByOrdinal(out, f.ordinal);
        if (!tag || tag.name.toLowerCase() !== f.tag) continue;
        if (out.slice(tag.start, tag.end).includes('{')) continue;
        out = f.via === 'attr' ? setTagAttribute(out, tag, f.prop, f.value) : setTagStyleProperty(out, tag, f.prop, f.value);
        applied++;
    }
    return applied ? { xslt: out, rows, responsive } : { xslt, rows: 0, responsive: 0 };
}

export interface DeliveryReport {
    bytes: number;
    overLimit: boolean;
    external: string[];
    /** Alan rehberi sınırı aşacağı için XSLT'ye gömülmedi (yalnız .txt olarak iner). */
    guideDropped: boolean;
    /** Alt bantta absolute dururken akışa çevrilen obje sayısı. */
    flowed: number;
}

const FOOTER_ANCHOR_RE = /\sdata-edesign-anchor\s*=\s*(["'])footer\1/;
const OBJ_ID_RE = /\sdata-xslt-obj\s*=\s*(["'])([\s\S]*?)\1/;

/**
 * Bu `top` değerinin (mm karşılığı) altındaki absolute öğeler üst bantta
 * sayılır; üstündekiler alt bant (footer) öğesidir. A4'te kalem tablosu
 * ~120 mm'de başlar, örnek satırlarla ~150 mm'de biter; 130 mm bu aralığın
 * ortasıdır. XSLT render edilen satır sayısını bilemez; akış dışında hiçbir
 * konum satır artışına uyum sağlayamaz — sınıflama bu yüzden dosyanın kendi
 * `top` değerinden yapılır (önizleme ölçümü / işaret gerektirmez, kayıtlı
 * eski tasarımlarda da çalışır).
 */
export const FOOTER_FLOW_MIN_TOP_MM = 130;

const topToMm = (style: string): number | null => {
    const raw = style.match(/(?:^|;)\s*top\s*:\s*([^;]+)/i)?.[1]?.trim().toLowerCase();
    if (!raw) return null;
    const m = raw.match(/^(-?\d*\.?\d+)(mm|cm|in|pt|pc|px|%)?$/);
    if (!m) return null;
    const v = parseFloat(m[1]);
    switch (m[2] || 'px') {
        case 'mm': return v;
        case 'cm': return v * 10;
        case 'in': return v * 25.4;
        case 'pt': return v * (25.4 / 72);
        case 'pc': return v * (25.4 / 6);
        case '%': return v * 2.97; // A4 yüksekliği 297 mm
        default: return v * (25.4 / 96); // px @96dpi
    }
};

/** Akışa çevrilebilir blok öğeler (işaretsiz literal'lerde yalnız bunlar). */
const FLOWABLE_LITERAL_TAGS = new Set(['table', 'div', 'fieldset', 'p', 'section', 'article', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const VOID_TAGS = new Set(['img', 'br', 'hr', 'input', 'meta', 'link', 'col', 'area', 'base', 'wbr']);

/**
 * Alt bant (footer) objelerini akışa çevirir.
 *
 * Serbest objeler `position:absolute` + sabit `top` ile durur; tasarım
 * anındaki örnek belgede az satır varken sorun çıkmaz ama gerçek faturada
 * kalem sayısı artınca satır tablosu uzar ve absolute obje satırların
 * üstüne biner. Akışa çevrilen obje, belgenin sonunda (genel toplamlardan
 * sonra) doğal sırada dizilir — tutar bloğu gibi her zaman en sonda gelir.
 *
 * Hangi öğeler akışa çevrilir (hücre içindeki öğeler asla):
 * - `data-edesign-anchor="footer"` işaretli objeler (editör kaydederken yazar),
 * - çağıranın `onlyIds` ile bildirdikleri (editör indirme anında önizlemeden ölçer),
 * - işaretsiz kayıtlı tasarımlar için: `data-xslt-obj` objeleri ve blok
 *   literal'ler, `top` değeri FOOTER_FLOW_MIN_TOP_MM üstündeyse.
 *
 * `left` yatay konumu `margin-left` olarak korunur.
 */
export function flowFooterObjects(xslt: string, onlyIds?: ReadonlySet<string>): { xslt: string; count: number } {
    type Target = { id: string | null; tag: SourceTagLike };
    const targets: Target[] = [];
    const stack: string[] = [];
    const re = new RegExp(XML_TAG_RE_SOURCE, 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(xslt)) !== null) {
        const name = (m[2] || '').toLowerCase();
        if (!name) continue;
        if (m[1] === '/') {
            for (let i = stack.length - 1; i >= 0; i--) {
                if (stack[i] === name) { stack.length = i; break; }
            }
            continue;
        }
        const attrs = m[3] || '';
        const idm = attrs.match(OBJ_ID_RE);
        const style = attrs.match(/\sstyle\s*=\s*(["'])([\s\S]*?)\1/)?.[2] || '';
        const absolute = /position\s*:\s*(absolute|fixed)/i.test(style);
        if (absolute && !stack.includes('td') && !stack.includes('th')) {
            const marked = FOOTER_ANCHOR_RE.test(attrs) || !!(idm && onlyIds && onlyIds.has(idm[2]));
            const topMm = topToMm(style);
            const deep = topMm !== null && topMm >= FOOTER_FLOW_MIN_TOP_MM;
            if (marked || (deep && (idm || FLOWABLE_LITERAL_TAGS.has(name)))) {
                targets.push({ id: idm ? idm[2] : null, tag: { name: m[2], start: m.index, end: m.index + m[0].length } });
            }
        }
        if (m[4] !== '/' && !VOID_TAGS.has(name)) stack.push(name);
    }

    const usable = (v?: string) => !!v && v !== 'auto' && v !== '0' && v !== '0px';
    /** Etiketin style'ından konum özelliklerini tek geçişte söker. */
    const deflowTag = (src: string, tag: SourceTagLike): string => {
        const tagText = src.slice(tag.start, tag.end);
        const sm = tagText.match(/(\sstyle\s*=\s*)(["'])([\s\S]*?)\2/);
        if (!sm) return src;
        const parts = sm[3].split(';').map((p) => p.trim()).filter(Boolean);
        const get = (prop: string) => parts.find((p) => p.toLowerCase().startsWith(`${prop}:`))?.slice(prop.length + 1).trim();
        const left = get('left');
        const right = get('right');
        const kept = parts.filter((p) => !/^(position|top|bottom|left|right)\s*:/i.test(p));
        if (usable(left)) kept.push(`margin-left:${left}`);
        else if (usable(right)) kept.push('margin-left:auto');
        if (/^(img|input)$/i.test(tag.name) && !kept.some((p) => /^display\s*:/i.test(p))) kept.push('display:block');
        const newTag = kept.length
            ? tagText.replace(sm[0], `${sm[1]}${sm[2]}${kept.join(';')}${sm[2]}`)
            : tagText.replace(sm[0], '');
        return src.slice(0, tag.start) + newTag + src.slice(tag.end);
    };

    let next = xslt;
    // Sondan başa uygula (offset kayması olmasın); objelerde etiketi yeniden bul.
    for (let i = targets.length - 1; i >= 0; i--) {
        const t = targets[i];
        if (t.id) {
            const tag = findObjTag(next, t.id);
            if (tag) next = deflowTag(next, tag);
        } else {
            next = deflowTag(next, t.tag);
        }
    }
    return { xslt: next, count: targets.length };
}

type SourceTagLike = { name: string; start: number; end: number };

/**
 * Yazdırma / PDF motorları için A4 @page kuralı yoksa ekler.
 * height sabitlemez (çok satırlı fatura sayfa kırarak uzayabilir); yalnız kağıt boyutu.
 */
export function ensurePrintPageRules(xslt: string): string {
    if (/@page\s*\{[^}]*\bsize\s*:/i.test(xslt)) return xslt;
    const rule = '\n@page { size: A4; margin: 10mm; }\n';
    const styleOpen = xslt.match(/<style\b[^>]*>/i);
    if (styleOpen && styleOpen.index != null) {
        const at = styleOpen.index + styleOpen[0].length;
        return xslt.slice(0, at) + rule + xslt.slice(at);
    }
    const headEnd = xslt.search(/<\/head>/i);
    if (headEnd >= 0) {
        return `${xslt.slice(0, headEnd)}<style type="text/css">${rule}</style>${xslt.slice(headEnd)}`;
    }
    return xslt;
}

/**
 * İndirilecek son dosya: çevrimiçi mühür çıkarılır, girinti sıkıştırılır, viewport eklenir; alan rehberi
 * yalnız 150 KB sınırını aşmıyorsa dosyaya gömülür. Alt bant objeleri akışa çevrilir
 * (bkz. flowFooterObjects); `flowObjIds` editörün önizlemeden ölçtüğü ek objelerdir.
 */
export function finalizeDelivery(xslt: string, addGuide?: (x: string) => string, flowObjIds?: ReadonlySet<string>): { content: string; report: DeliveryReport } {
    const flowed = flowFooterObjects(xslt, flowObjIds);
    const base = ensurePrintPageRules(ensureViewportMeta(compactXslt(stripOnlineSeal(flowed.xslt))));
    let content = base;
    let guideDropped = false;
    if (addGuide) {
        const withGuide = addGuide(base);
        if (byteLength(withGuide) <= GIB_SIZE_LIMIT) content = withGuide;
        else guideDropped = withGuide !== base;
    }
    const bytes = byteLength(content);
    return {
        content,
        report: { bytes, overLimit: bytes > GIB_SIZE_LIMIT, external: findExternalLinks(content), guideDropped, flowed: flowed.count },
    };
}
