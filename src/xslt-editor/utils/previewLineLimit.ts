/**
 * Tasarım önizlemesi: XML’de birden fazla kalem olsa bile tabloda tek satır
 * gösterilir. Alt toplam / vergi LegalMonetaryTotal & TaxTotal’dan geldiği için
 * dokunulmaz — XSLT bu düğümleri okumaya devam eder.
 *
 * İndirme / onay / gerçek çıktı tam XML kullanır; yalnız canlı önizleme sınırlanır.
 */

/** UBL-TR ve benzeri kalem düğümleri (localName). */
const LINE_LOCAL_NAMES = new Set([
    'InvoiceLine',
    'CreditNoteLine',
    'DespatchLine',
    'ReceiptLine',
    'OrderLine',
]);

export type PreviewLineLimit = {
    xml: string;
    /** XML’deki toplam kalem sayısı (tüm ebeveynler). */
    total: number;
    /** Önizlemede bırakılan kalem. */
    kept: number;
};

const collectLines = (root: Element): Element[] => {
    const out: Element[] = [];
    const walk = (el: Element) => {
        if (LINE_LOCAL_NAMES.has(el.localName)) {
            out.push(el);
            return;
        }
        for (const c of Array.from(el.children)) walk(c as Element);
    };
    walk(root);
    return out;
};

/**
 * Her ebeveyn altındaki kalem kardeşlerinden yalnız ilk `keep` tanesini bırakır.
 * Toplam düğümlerine (TaxTotal, LegalMonetaryTotal vb.) dokunulmaz.
 */
export function limitXmlLinesForPreview(xml: string, keep = 1): PreviewLineLimit {
    const raw = xml.replace(/^\uFEFF/, '');
    if (!raw.trim() || keep < 1) return { xml: raw, total: 0, kept: 0 };

    let doc: Document;
    try {
        doc = new DOMParser().parseFromString(raw, 'application/xml');
    } catch {
        return { xml: raw, total: 0, kept: 0 };
    }
    if (doc.getElementsByTagName('parsererror').length) {
        return { xml: raw, total: 0, kept: 0 };
    }
    const root = doc.documentElement;
    if (!root) return { xml: raw, total: 0, kept: 0 };

    const lines = collectLines(root);
    if (lines.length <= keep) {
        return { xml: raw, total: lines.length, kept: lines.length };
    }

    const byParent = new Map<Element, Element[]>();
    for (const line of lines) {
        const parent = line.parentElement;
        if (!parent) continue;
        const list = byParent.get(parent) ?? [];
        list.push(line);
        byParent.set(parent, list);
    }

    let total = 0;
    let removed = 0;
    for (const group of byParent.values()) {
        total += group.length;
        for (let i = keep; i < group.length; i++) {
            group[i].parentElement?.removeChild(group[i]);
            removed++;
        }
    }
    if (removed === 0) return { xml: raw, total, kept: total };

    return {
        xml: new XMLSerializer().serializeToString(doc),
        total,
        kept: Math.min(keep, total),
    };
}
