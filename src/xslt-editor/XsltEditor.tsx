/**
 * XSLT Editor — Sprint 7 (2026-10-03)
 * + Sprint 8 Aşama 1 (2026-10-03): Snippet gallery — sol panel, 12 XSLT snippet
 *
 * Selim'in brief'i: "XSLT editörü + canlı preview". Görsel WYSIWYG yerine
 * kod-bazlı editör — XSLT bilen kullanıcılar için (PHP gibi template mantığı).
 *
 * Sprint 8 ekleme: Snippet gallery — kod yazma hızını 2x artırır.
 * Tıkla → Monaco'nun insertSnippet API'si ile ${1:placeholder} cursor oluşur,
 * kullanıcı Tab ile gezer. UBL-TR e-Fatura/e-Arşiv için 12 hazır snippet:
 * Yapı (template/param), Döngü (for-each/sort), Koşul (choose/if),
 * Format (para/tarih), Hesaplama (sum/KDV), Tablo (başlık/satır).
 *
 * ProfesyonelDesigner'a dokunmaz, bağımsız 2. tasarım.
 *
 * Mevcut projenin parçalarını kullanır (yeniden yazmadan):
 * - transformXmlWithXslt (xsltTransformer.ts) — render pipeline
 * - getInlineXslt (xsltContent.ts) — modüle göre inline XSLT
 * - api.saveDesign (api.ts) — DB kayıt
 * - SAMPLE_XML — basit UBL-TR Invoice örneği
 *
 * Layout:
 * - Üst toolbar: Geri, Modül dropdown, Save, Download
 * - Sol 240px: Snippet gallery (kategori filtre + liste)
 * - Orta 1fr: Monaco editor (XSLT / XML alt sekmeleri)
 * - Sağ 1fr: iframe preview + hata banner + render badge
 *
 * 500ms debounce ile canlı preview. Hata banner preview üstünde gösterilir.
 */
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import Editor from '@monaco-editor/react';
import type { editor } from 'monaco-editor';
import {
    ArrowLeft, Save, Download, FileCode2,
    AlertCircle, AlertTriangle, Eye, RefreshCw, CheckCircle2, Sparkles, Search, ZoomIn, ZoomOut,
    PanelLeftClose, PanelLeftOpen, X, Lock, Undo2, Redo2,
    Image as ImageIcon, Type, Table2, TextCursorInput, Calculator, Plus, Columns3, Wallpaper, FileSliders, QrCode, Barcode, BarChart3, ChartNoAxesGantt,
} from 'lucide-react';
import { PagePropertiesDialog } from './PagePropertiesDialog';
import {
    loadPageProperties,
    savePageProperties,
    type PageProperties,
} from './pageProperties';
import { karekodSnippet, hasQrLibrary } from './karekod';
import {
    barcodeSnippet, barcodeContent, barcodeAttrs, readBarcode, defaultBarcode, ensureBarcodeLibrary, hasBarcodeLibrary,
    BARCODE_FORMATS, BARCODE_HEIGHT_MIN, BARCODE_HEIGHT_MAX, type BarcodeModel,
} from './barcode';
import {
    chartSnippet, chartContent, chartAttrs, readChart, defaultChart, shareBarChart, renderChartHtml,
    BAR_HEIGHT_MIN, BAR_HEIGHT_MAX, CHART_TYPES, CHART_SOURCES, CHART_SHOWS, CHART_PALETTES, type ChartModel, type ChartPalette,
} from './chart';
import {
    detectInXslt, xsltLocalNameSet, bindingLabel, contextPathResolver, evaluateField,
    ensureDecimalFormat, isInLineContext, isLineField, lineRootXPath, fieldSnippet, fieldContent, fieldEffectiveXPath,
    formulaSnippet, formulaContent, formulaAttrs,
    readFormula, DEFAULT_FORMULA, FORMULA_OPS, evaluateFormula, formulaSumsLines,
    readFieldTransform, fieldTransformAttrs, evaluateFieldTransform, readCurrencyDisplay, readNumberDecimals,
    currencySymbolOf, evaluateCurrencyCode, NO_TRANSFORM,
    FIELD_FILTERS, FIELD_EXTRACTS, FIELD_CASES,
    type CatalogField, type FormulaModel, type FormulaOp, type FieldTransform, type CurrencyDisplay,
} from './fieldCatalog';
import { transformXmlWithXslt } from '../xsltTransformer';
import { loadCurrentBaseXslt, syncOfficialBaseIfNeeded } from '../designRevisionSync';
import { getAntrepoTemplateById } from './antrepoTemplates';
import { renderAndAnnotateXslt, parseXsltInstrumented, updateXSLTBinding, removeXsltBinding, nextXsltObjId, XSLT_ELEMENT_SNIPPETS, IMAGE_PLACEHOLDER_MARK } from './utils/xsltRender';
import { pickImageFile, readImageFile, dataUrlFormat, dataUrlBytes, formatBytes } from './utils/imageFile';
import type { XsltBinding, XsltInsertType } from './utils/xsltRender';
import {
    findBindingSourceOffset, findEnclosingLiteralTag, findImgTagBySrc, findObjTag,
    setTagAttribute, setTagStyleProperty, setDescendantCellsStyleProperty, replaceElementContent, removeElement, escapeXmlText,
    emptyCellWrappingImg, removeImgAndEmptyCell,
    annotateLiteralTags, findLiteralTagByOrdinal, insertAtTag, moveElement, documentEndOffset,
    bindingSourceOffsets, bindingElementRange, moveElementTracked, insertOffset, elementEnd, findElementContentRange,
    literalOrdinalAt, type SourceTag, type InsertPosition,
} from './utils/xsltStyleEdit';
import { xpathPaths, xmlFieldName, xsltVariables, resolveVariablePath } from './utils/xpathNames';
import { placementOfBinding, placementOfElement, wrapCellContent, TABLE_PARTS } from './utils/placement';
import {
    findLineTableCell, addColumnAfterCell, editColumn, countHiddenColumnCells, showHiddenColumns,
    setElementHiddenInXslt, isHiddenOpenTag, type ColumnAction,
} from './utils/tableColumns';
import {
    findSummaryTableContext, findCardTableContext, findLineItemTableContext,
    addEmptyRowAfter, duplicateRowAfter, removeSummaryRow, countSiblingRows,
    elevateCellTargetToRow, isValidRowDropTarget, addConfiguredRowAfter, moveSummaryRowBy, type SummaryCellSpec,
} from './utils/tableRows';
import {
    limitXmlLinesForPreview,
    collapseExtraLineRowsInHtml,
    collapseExtraLineRowsInLiveDocument,
} from './utils/previewLineLimit';
import { computeAlignDeltas, type AlignKind } from './utils/alignSelection';
import { BG_FITS, readPageBackground, writePageBackground, imageFileToDataUrl, type PageBackground } from './utils/pageBackground';
import { addTestWatermark, stripTestWatermark, stripLeadingBom } from './utils/testWatermark';
import { downloadFieldGuide, withFieldGuide } from './utils/fieldGuide';
import { TutorialHelpButton } from '../help/Tutorials';
import { stripFieldGuide } from './utils/fieldGuideMarker';
import { applyGibLayout, finalizeDelivery, GIB_SIZE_LIMIT, type DeliveryReport, type LayoutResult } from './utils/gibCompliance';
import { applyLegacyViewerCompat } from './utils/legacyViewerCompat';
import { offerBlobDownload } from '../utils/blobDownload';
import { ApproveDialog } from './ApproveDialog';
import i18n, { useLocaleT } from '../i18n';
import { numberStyleOf, type DocLanguage, type NumberStyle } from '../international/registry/docLanguages';
import { docT, documentLanguage } from './docLanguage';
import { buildCatalog } from './catalogI18n';
import {
    DEFAULT_BAND_LAYOUT,
    inferBandLayoutFromPage,
    isBandLayoutAdjusted,
    isDesignBandDragging,
    loadBandLayout,
    saveBandLayout,
    stripBandRelativeFromFlow,
    stripBandRelativeFromXslt,
    stripBandTranslateYFromXslt, stripBrokenBandTransforms,
    syncDesignBandOverlay,
    type BandShiftSnapshot,
    type DesignBandId, type DesignBandLayout,
} from './designBands';
import {
    assignPreviewBands,
    catalogBandOf,
    groupCatalogByBand,
    inferPilotBandLayout,
    updateElementBandFromY,
} from './bandPilot';
import { tableHasLineRows } from './utils/tableRows';
import { syncA4PageGuide } from './pageGuide';

/** Satır formülü kolonunun varsayılan alanı (ilk bulunan). */
const LINE_FORMULA_KEYS = ['Invoice/InvoiceLine/LineExtensionAmount', 'DespatchAdvice/DespatchLine/DeliveredQuantity', 'ReceiptAdvice/ReceiptLine/ReceivedQuantity', 'CreditNote/CreditNoteLine/LineExtensionAmount', 'eBilet/bilet/tutar', 'eYolcuListesi/yolcuListesi/koltukListesi/koltuk/tutar'];

/** Geri al geçmişinde tutulan en fazla adım. */
const HISTORY_LIMIT = 100;
/** Aynı öğede bu süreden kısa aralıklarla yapılan yazma düzenlemeleri tek adım sayılır. */
const HISTORY_COALESCE_MS = 1500;

/** Odak metin girişindeyse Ctrl+Z / Ctrl+Y tarayıcının kendi geri almasına bırakılır. */
function isTextEditingTarget(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el || typeof el.closest !== 'function') return false;
    return !!el.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), .monaco-editor');
}

const CONTAINER_TAGS = new Set(['td', 'th', 'div', 'li', 'section', 'article', 'header', 'footer', 'main', 'aside', 'form', 'fieldset']);
const VOID_TAGS = new Set(['img', 'input', 'br', 'hr', 'meta', 'link', 'area', 'base', 'wbr']);

/**
 * Önizlemedeki bir öğeden ekleme / taşıma hedefi: XSLT'deki literal etiketin
 * sıra numarası (data-xsrc) ve konum. 'auto' kapsayıcılarda (hücre, div)
 * içine, diğerlerinde altına ekler. Eklenen objeler bölünmez kabul edilir
 * (tablo içeriği panelden yeniden üretildiği için içine eklenen kaybolur).
 * null → gövdenin sonu.
 */
type InsertTarget = { el: HTMLElement; ordinal: number; position: InsertPosition };

/** Parçadaki select / test ifadelerinden biri bağlama göre (göreli) mi? */
function hasRelativeSelect(snippet: string): boolean {
    for (const m of snippet.matchAll(/\s(?:select|test)\s*=\s*"([^"]*)"/g)) {
        if (xpathPaths(m[1].replace(/&apos;/g, "'")).some(p => !p.startsWith('/') && !p.startsWith('$'))) return true;
    }
    return false;
}

/**
 * Veri alanının değerini (xsl:value-of) kendi <span>'ına alır; bulunamazsa null.
 * Hücre yalnızca değer / sabit metin parçalarından oluşuyorsa ("385,00" + " TL")
 * hücrenin tüm içeriği birlikte alınır. shift, eski metindeki bir konumun yeni
 * metindeki karşılığını verir.
 */
function wrapBindingValue(xslt: string, bindings: XsltBinding[], index: number, style = ''): { xslt: string; shift: (pos: number) => number } | null {
    const b = bindings[index];
    const offset = b ? findBindingSourceOffset(xslt, bindings, b) : null;
    let range = offset === null ? null : bindingElementRange(xslt, offset);
    if (!range || offset === null) return null;
    const cell = findEnclosingLiteralTag(xslt, offset);
    if (cell && /^t[dh]$/i.test(cell.name)) {
        const content = findElementContentRange(xslt, cell);
        const inner = content ? xslt.slice(content.start, content.end) : '';
        const onlyValues = !inner
            .replace(/<xsl:(?:value-of|copy-of)\b[^>]*?\/>/g, '')
            .replace(/<xsl:text\b[^>]*?(?:\/>|>[^<]*<\/xsl:text>)/g, '')
            .replace(/<!--[\s\S]*?-->/g, '')
            .trim();
        if (content && onlyValues) {
            const start = content.start + (inner.length - inner.trimStart().length);
            const end = content.end - (inner.length - inner.trimEnd().length);
            if (start <= range.start && end >= range.end) range = { start, end };
        }
    }
    const { start: rs, end: re } = range;
    const open = style ? `<span style="${style}">` : '<span>';
    const close = '</span>';
    return {
        xslt: `${xslt.slice(0, rs)}${open}${xslt.slice(rs, re)}${close}${xslt.slice(re)}`,
        shift: (pos) => pos + (pos >= re ? open.length + close.length : pos >= rs ? open.length : 0),
    };
}

const decodeAttr = (v: string) => v
    .replace(/\{\{/g, '{').replace(/\}\}/g, '}')
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/**
 * Alan / formül objelerinin içeriğini bulundukları yere göre yeniden üretir
 * (satır içinde o satırın değeri, satır dışında satırların toplamı).
 * `ids` verilmezse tüm formül objeleri yenilenir.
 */
function refreshObjectContents(xslt: string, catalog: CatalogField[], lang: DocLanguage, ids?: string[]): string {
    const targets = ids ?? [...xslt.matchAll(/<(?:span|div)\b[^>]*\bdata-obj-kind="(?:formula|chart|barcode)"[^>]*>/g)]
        .map(m => m[0].match(/\bdata-xslt-obj="([^"]+)"/)?.[1])
        .filter((x): x is string => !!x);
    let next = xslt;
    for (const id of targets) {
        const tag = findObjTag(next, id);
        if (!tag) continue;
        const el = document.createElement('span');
        for (const m of next.slice(tag.start, tag.end).matchAll(/\s([\w:-]+)\s*=\s*"([^"]*)"/g)) el.setAttribute(m[1], decodeAttr(m[2]));
        const inLine = isInLineContext(next, tag.start);
        const kind = el.getAttribute('data-obj-kind');
        let content: string | null = null;
        if (kind === 'formula') content = formulaContent(readFormula(el), catalog, inLine, lang);
        else if (kind === 'chart') content = chartContent(id, readChart(el), catalog, inLine, lang);
        else if (kind === 'barcode') content = barcodeContent(readBarcode(el), catalog, inLine);
        else if (kind === 'field') {
            const f = catalog.find(x => x.key === el.getAttribute('data-field'));
            if (f) {
                content = fieldContent(
                    f, inLine, lang, readFieldTransform(el), el.getAttribute('data-xpath'),
                    readCurrencyDisplay(el, f),
                    readNumberDecimals(el, f),
                );
            }
        }
        if (content !== null) next = replaceElementContent(next, tag, content);
    }
    next = ensureDecimalFormat(next);
    // Eski gömülü JsBarcode CDATA'sı bozuksa güvenli kopyayla değiştir.
    if (next.includes('data-obj-kind="barcode"') || hasBarcodeLibrary(next)) next = ensureBarcodeLibrary(next);
    return next;
}

/** Yer seçme modunda eklenecek şey: katalog alanı ya da pay çubuğu. */
interface PlacingItem { key: string; label: string; kind?: 'sharebar'; preferredBand?: DesignBandId }

function resolveInsertTarget(
    start: Element | null,
    mode: 'auto' | InsertPosition,
    opts?: { rowMove?: boolean },
): InsertTarget | null {
    let el = start?.closest<HTMLElement>('[data-xsrc]') ?? null;
    if (!el) return null;
    const obj = el.closest<HTMLElement>('[data-xslt-obj]');
    let position: InsertPosition;
    if (obj) {
        el = obj;
        position = 'after';
    } else {
        const tag = el.tagName.toLowerCase();
        if (tag === 'html' || tag === 'body' || tag === 'head') return null;
        if (opts?.rowMove) {
            // Alt toplam satırı taşıma: hedef tr (veya hücrenin satırı) / tablo gövdesi.
            if (tag === 'td' || tag === 'th') {
                const row = el.closest<HTMLElement>('tr[data-xsrc]');
                if (row) { el = row; position = 'after'; }
                else {
                    el = el.closest<HTMLElement>('table[data-xsrc]');
                    if (!el) return null;
                    position = 'inside';
                }
            } else if (tag === 'tr') {
                position = 'after';
            } else if (tag === 'table' || tag === 'tbody' || tag === 'thead' || tag === 'tfoot') {
                position = mode === 'inside' || mode === 'auto' ? 'inside' : 'after';
            } else if (TABLE_PARTS.has(tag)) {
                el = el.closest<HTMLElement>('table[data-xsrc]');
                if (!el) return null;
                position = 'inside';
            } else if (mode === 'auto') {
                position = CONTAINER_TAGS.has(tag) ? 'inside' : 'after';
            } else {
                position = VOID_TAGS.has(tag) ? 'after' : mode;
            }
        } else if (TABLE_PARTS.has(tag)) {
            el = el.closest<HTMLElement>('table[data-xsrc]');
            if (!el) return null;
            position = 'after';
        } else if (mode === 'auto') {
            position = CONTAINER_TAGS.has(tag) ? 'inside' : 'after';
        } else {
            position = VOID_TAGS.has(tag) ? 'after' : mode;
        }
        // Hücrenin "altı" satırın içi olur (geçersiz HTML) — tablonun altına konur.
        if (!opts?.rowMove && position === 'after' && (tag === 'td' || tag === 'th')) {
            el = el.closest<HTMLElement>('table[data-xsrc]');
            if (!el) return null;
        }
    }
    const ordinal = Number(el.getAttribute('data-xsrc'));
    return Number.isNaN(ordinal) ? null : { el, ordinal, position };
}
import { api, designKeyOf } from '../api';
import { hasLicenseLock, licenseIdKind, stripLicenseLock } from '../../shared/license-lock.js';
import { PaymentModal } from '../PaymentModal';
import { XSLT_ELEMENTS, UBL_XPATHS, lintXslt } from './xsltSchema';

// ============================================================================
// Module registry — Selim'in 9 modülü (Selection.tsx ile senkron)
// ============================================================================

interface ModuleDef {
    id: string;
    label: string;
    /** xsltContent.ts INLINE_XSLT_CONTENT key (modüle göre inline XSLT) — minimal şablonlar için */
    inlineKey?: string;
    /** Sprint 9 — Antrepo template ID'si (büyük gerçek XSLT'ler için) */
    antrepoId?: string;
    /** Sprint 9 — Antrepo ise true (dropdown'da "Antrepo" badge gösterir) */
    isAntrepo?: boolean;
}

const MODULES: ModuleDef[] = [
    // Minimal şablonlar (gib/v2/ veya community/)
    { id: 'fatura',        label: 'e-Fatura',          inlineKey: 'gib/v2/e-Fatura-Sablon.xslt' },
    { id: 'arsiv',         label: 'e-Arşiv',           inlineKey: 'gib/v2/e-Arsiv-Sablon.xslt' },
    { id: 'irsaliye',      label: 'e-İrsaliye',        inlineKey: 'community/IRPTeam-eWaybill-Irsaliye-Aracli.xslt' },
    { id: 'irsaliye-yanit', label: 'e-İrsaliye Yanıtı', inlineKey: 'gib/irsaliye-yaniti.xslt' },
    { id: 'ihracat',       label: 'e-İhracat',         inlineKey: 'community/IRPTeam-eFatura.xslt' },
    { id: 'mikro_ihracat', label: 'e-Mikro İhracat',   inlineKey: 'community/IRPTeam-eFatura.xslt' },
    { id: 'smm',           label: 'e-SMM',             inlineKey: 'gib/v2/e-SMM-Sablon.xslt' },
    { id: 'mustahsil',     label: 'e-Müstahsil',       inlineKey: 'gib/v2/e-Mustahsil-Makbuzu.xslt' },
    { id: 'gider-pusulasi', label: 'e-Gider Pusulası', inlineKey: 'gib/gider-pusulasi.xslt' },
    { id: 'doviz',         label: 'e-Döviz / Maden Alım',  inlineKey: 'gib/doviz-maden-alim.xslt' },
    { id: 'doviz-satim',   label: 'e-Döviz / Maden Satım', inlineKey: 'gib/doviz-maden-satim.xslt' },
    { id: 'dekont',        label: 'e-Dekont',          inlineKey: 'gib/dekont.xslt' },
    { id: 'sigorta-komisyon', label: 'e-Sigorta Komisyon', inlineKey: 'gib/sigorta-komisyon-gider.xslt' },
    { id: 'bilet',         label: 'e-Bilet',           inlineKey: 'community/hzkucuk-eFatura-bilet.xslt' },
    { id: 'bilet-rapor',   label: 'e-Bilet Raporu',    inlineKey: 'ebilet/ebilet-rapor.xslt' },
    { id: 'bilet-yolcu',   label: 'e-Yolcu Listesi',   inlineKey: 'ebilet/ebilet-yolcu-listesi.xslt' },
    { id: 'makbuz',        label: 'e-Makbuz',          inlineKey: 'gib/v2/e-Makbuz-Sablon.xslt' },
    { id: 'intl-invoice',  label: 'EN 16931 Fatura',   inlineKey: 'intl/en16931-invoice.xslt' },
    { id: 'intl-despatch', label: 'Peppol Sevk Bildirimi', inlineKey: 'intl/peppol-despatch-advice.xslt' },
    { id: 'intl-ru-upd',   label: 'Rusya УПД 5.03',    inlineKey: 'intl/ru-upd-503.xslt' },
    { id: 'intl-in-einvoice', label: 'Hindistan GST e-Invoice', inlineKey: 'intl/in-gst-einvoice.xslt' },
    { id: 'intl-in-ewaybill', label: 'Hindistan e-Way Bill', inlineKey: 'intl/in-eway-bill.xslt' },
    { id: 'intl-cn-invoice', label: 'Çin 数电票',       inlineKey: 'intl/cn-fully-digital.xslt' },
    { id: 'intl-br-nfe',   label: 'Brezilya NF-e (DANFE)', inlineKey: 'intl/br-nfe-danfe.xslt' },
    { id: 'intl-br-nfce',  label: 'Brezilya NFC-e',    inlineKey: 'intl/br-nfce.xslt' },
    { id: 'intl-br-nfse',  label: 'Brezilya NFS-e (DANFSe)', inlineKey: 'intl/br-nfse-danfse.xslt' },
    { id: 'intl-br-cte',   label: 'Brezilya CT-e (DACTE)', inlineKey: 'intl/br-cte-dacte.xslt' },

    // Sprint 9 — Antrepo profesyonel şablonlar (public/ altından, ?raw inline)
    { id: 'antrepo-fatura', label: 'GİB Resmi e-Fatura', antrepoId: 'antrepo-fatura', isAntrepo: true },
    { id: 'antrepo-arsiv',  label: 'GİB Resmi e-Arşiv',  antrepoId: 'antrepo-arsiv',  isAntrepo: true },
];

// ============================================================================
// Sample XML — basit UBL-TR Invoice örneği (Sprint 1'den alınmış, genişletildi)
// ============================================================================

const SAMPLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
         xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2">
  <cbc:ID>FTR-2026-00001</cbc:ID>
  <cbc:IssueDate>2026-09-28</cbc:IssueDate>
  <cbc:IssueTime>10:00:00</cbc:IssueTime>
  <cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyName><cbc:Name>ÖRNEK TEDARİKÇİ A.Ş.</cbc:Name></cac:PartyName>
      <cac:PostalAddress>
        <cbc:StreetName>Atatürk Cad. No:1</cbc:StreetName>
        <cbc:CityName>İstanbul</cbc:CityName>
      </cac:PostalAddress>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cac:PartyName><cbc:Name>ÖRNEK MÜŞTERİ LTD.</cbc:Name></cac:PartyName>
      <cac:PostalAddress>
        <cbc:StreetName>Cumhuriyet Cad. No:5</cbc:StreetName>
        <cbc:CityName>Ankara</cbc:CityName>
      </cac:PostalAddress>
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">180.00</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="TRY">1000.00</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="TRY">1000.00</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="TRY">1180.00</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="TRY">1180.00</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:InvoiceLine>
    <cbc:ID>1</cbc:ID>
    <cbc:InvoicedQuantity unitCode="C62">10</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="TRY">500.00</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>Örnek Ürün A</cbc:Name></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="TRY">50.00</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
  <cac:InvoiceLine>
    <cbc:ID>2</cbc:ID>
    <cbc:InvoicedQuantity unitCode="C62">10</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="TRY">500.00</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>Örnek Ürün B</cbc:Name></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="TRY">50.00</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
</Invoice>`;

// ============================================================================
// Component
// ============================================================================

interface XsltEditorProps {
    /** Başlangıç modülü (Selection'dan veya default 'fatura'). */
    initialModuleId?: string;
    /** Başlangıç XSLT (yoksa modülün inline XSLT'si yüklenir). */
    initialXslt?: string;
    /** Önizleme verisi (sihirbazda seçilen XML; yoksa yerleşik örnek fatura). */
    initialXml?: string;
    /** Tasarım adı (Save için). */
    docName?: string;
    /** Hesaptaki kayıtlı tasarımdan açıldıysa id'si (Kaydet onu günceller). */
    initialDesignId?: number;
    /** Shopify gömülü editör: Kaydet yerel; Onayla → Billing. */
    channel?: 'shopify';
    /** Shopify galeri şablon id (Billing charge için). */
    galleryId?: number;
    /** Kullanıcının yüklediği kendi XSLT — resmi taban senkronu / eski bant çizgileri uygulanmaz. */
    customUpload?: boolean;
    /** Güncel çalışma (sayfa yenilenince geri yüklemek için). */
    onWorkChange?: (work: { moduleId: string; xslt: string; xml: string; designId?: number }) => void;
    /** Shopify Onayla → üst çerçeveye Billing başlatma isteği. */
    onShopifyApprove?: (payload: { name: string; taxId?: string; galleryId?: number; xslt: string; xml: string; moduleId: string }) => void | Promise<void>;
    /** Geri dön (Selection sayfasına). */
    onBack: () => void;
}

// Sprint 15 Aşama 1 — Preview property drawer için helper componentler.
// Component dışında tanımlı (her render'da yeniden oluşmaz, performans +).
// FieldText: kısa text input (örn. src, alt, font-size).
// FieldSelect: dropdown (örn. font-weight, text-align, object-fit).
// Değer yerel state'te tutulur: currentValue yalnızca ilk değerdir, seçim
// değişince çağıran taraf `key` ile alanı sıfırlar. Kontrollü (value=computed
// style) input yazarken değeri geri sıçratıyordu.
const fieldLabelStyle: React.CSSProperties = {
    display: 'block',
    fontSize: '10px', fontWeight: 700, color: '#5b6680',
    letterSpacing: '0.4px', textTransform: 'uppercase',
    marginBottom: '4px',
};
const fieldInputStyle: React.CSSProperties = {
    boxSizing: 'border-box', width: '100%', minWidth: 0, padding: '6px 8px',
    background: '#f3f5ff', border: '1px solid #D9DEF0',
    borderRadius: '4px', color: '#1e293b',
    fontSize: '12px', fontFamily: 'monospace', outline: 'none',
};
const FieldText: React.FC<{ label: string; currentValue: string; onChange: (v: string) => void; placeholder?: string }> = ({ label, currentValue, onChange, placeholder }) => {
    const [value, setValue] = useState(currentValue);
    return (
        <div style={{ marginBottom: '10px' }}>
            <label style={fieldLabelStyle}>{label}</label>
            <input
                type="text"
                value={value}
                placeholder={placeholder}
                onChange={(e) => { setValue(e.target.value); onChange(e.target.value); }}
                style={fieldInputStyle}
                onFocus={(e) => e.currentTarget.style.borderColor = '#6366f1'}
                onBlur={(e) => e.currentTarget.style.borderColor = '#D9DEF0'}
            />
        </div>
    );
};

/** 0–1 saydamlık: kaydırıcı + sayı; virgül ondalık da kabul edilir. */
const parseOpacity = (raw: string): number | null => {
    const n = Number(String(raw).trim().replace(',', '.'));
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null;
};
const FieldOpacity: React.FC<{ label: string; currentValue: string; onChange: (v: string) => void }> = ({ label, currentValue, onChange }) => {
    const initial = parseOpacity(currentValue) ?? 1;
    const [num, setNum] = useState(initial);
    const [text, setText] = useState(String(initial));
    const commit = (n: number) => {
        const v = Math.round(n * 100) / 100;
        setNum(v);
        setText(String(v));
        onChange(v >= 1 ? '' : String(v));
    };
    return (
        <div style={{ marginBottom: '10px' }} data-opacity-field>
            <label style={fieldLabelStyle}>{label}</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={num}
                    onChange={(e) => commit(Number(e.target.value))}
                    style={{ flex: 1, accentColor: '#db2777' }}
                    aria-label={label}
                />
                <input
                    type="text"
                    inputMode="decimal"
                    value={text}
                    onChange={(e) => {
                        const raw = e.target.value;
                        setText(raw);
                        const n = parseOpacity(raw);
                        if (n === null) return;
                        setNum(n);
                        onChange(n >= 1 ? '' : String(n));
                    }}
                    onBlur={() => {
                        const n = parseOpacity(text) ?? 1;
                        commit(n);
                    }}
                    style={{ ...fieldInputStyle, width: '56px', flexShrink: 0, textAlign: 'center', padding: '6px 4px' }}
                />
            </div>
        </div>
    );
};
/** Ölçü alanı: yalnızca sayı yazılırsa px kabul edilir (mm, %, auto da yazılabilir). */
const FieldLength: React.FC<{ label: string; currentValue: string; placeholder?: string; onChange: (v: string) => void; attr?: string }> = ({ label, currentValue, placeholder, onChange, attr }) => {
    const [value, setValue] = useState(currentValue);
    return (
        <div style={{ minWidth: 0 }}>
            <label style={fieldLabelStyle}>{label}</label>
            <input
                type="text"
                value={value}
                placeholder={placeholder}
                data-length-field={attr}
                onChange={(e) => {
                    const raw = e.target.value;
                    setValue(raw);
                    const v = raw.trim().replace(',', '.');
                    onChange(/^-?\d*\.?\d+$/.test(v) ? `${v}px` : v);
                }}
                style={fieldInputStyle}
                onFocus={(e) => e.currentTarget.style.borderColor = '#6366f1'}
                onBlur={(e) => e.currentTarget.style.borderColor = '#D9DEF0'}
            />
        </div>
    );
};
const roundPx = (v: string) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? `${Math.round(n * 10) / 10}px` : v;
};
/** Kenarın hesaplanmış çizgisi (yoksa boş): "1px solid rgb(0, 0, 0)". */
const sideBorder = (cs: CSSStyleDeclaration, side: 'top' | 'right' | 'bottom' | 'left') => {
    const cap = side[0].toUpperCase() + side.slice(1) as 'Top' | 'Right' | 'Bottom' | 'Left';
    const w = parseFloat(cs[`border${cap}Width`]);
    const style = cs[`border${cap}Style`];
    return w > 0 && style !== 'none' && style !== 'hidden' ? `${roundPx(cs[`border${cap}Width`])} ${style} ${cs[`border${cap}Color`]}` : '';
};
const isImagePlaceholder = (src: string) => src.startsWith('data:image/svg+xml,%3Csvg') && (src.includes(IMAGE_PLACEHOLDER_MARK) || src.includes('%3EResim'));

/**
 * Resim kaynağı: dosya seçilir, `data:<tür>;base64,...` değeri otomatik
 * üretilir. Harici adres (URL) isteyenler için ayrıca metin alanı vardır.
 */
const BASE64_MIME_PREFIXES: [string, string][] = [
    ['iVBOR', 'image/png'], ['/9j/', 'image/jpeg'], ['9j/', 'image/jpeg'],
    ['R0lGOD', 'image/gif'], ['UklGR', 'image/webp'],
    ['PHN2Zy', 'image/svg+xml'], ['PD94bW', 'image/svg+xml'], ['Qk0', 'image/bmp'], ['Qk1', 'image/bmp'],
];
const utf8ToBase64 = (text: string) => {
    let bin = '';
    for (const byte of new TextEncoder().encode(text)) bin += String.fromCharCode(byte);
    return btoa(bin);
};
/** data URL'nin base64 karşılığı (URL-kodlu data URL'ler base64'e çevrilir; harici adres için boş). */
const base64Part = (src: string) => {
    const m = src.match(/^data:([^;,]+)((?:;[^;,]*)*),([\s\S]*)$/);
    if (!m) return null;
    if (/;base64$/i.test(m[2])) return { mime: m[1], data: m[3] };
    try {
        return { mime: m[1], data: utf8ToBase64(decodeURIComponent(m[3])) };
    } catch {
        return null;
    }
};
/** İlk baytlardan MIME (önek eşleşmezse / URL-safe base64). */
const sniffBase64ImageMime = (data: string): string | null => {
    try {
        const head = atob(data.slice(0, 64));
        const b = (i: number) => head.charCodeAt(i);
        if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return 'image/jpeg';
        if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return 'image/png';
        if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46) return 'image/gif';
        if (b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50) return 'image/webp';
        if (b(0) === 0x42 && b(1) === 0x4d) return 'image/bmp';
        if (head.includes('<svg') || head.includes('<?xml')) return 'image/svg+xml';
    } catch { /* ignore */ }
    return null;
};
/** Yapıştırılan saf base64 ya da data URL → data URL; tür ilk baytlardan bulunur. */
const base64ToDataUrl = (raw: string): string | null => {
    let v = raw.trim().replace(/^["']|["']$/g, '');
    // "base64,...." veya yalnızca gövde; data: öneki base64Part ile çözülür.
    if (/^base64,/i.test(v)) v = v.slice(7);
    const part = v.startsWith('data:') ? base64Part(v) : null;
    let data = (part ? part.data : v).replace(/\s+/g, '');
    // JPEG: bazı kopyalamalar baştaki "/" işaretini düşürür → "9j/4AAQ..."
    if (data.startsWith('9j/')) data = `/${data}`;
    // URL-safe base64 → standart
    data = data.replace(/-/g, '+').replace(/_/g, '/');
    if (data.length % 4 === 1) return null;
    while (data.length % 4 !== 0) data += '=';
    if (!data || !/^[A-Za-z0-9+/]+=*$/.test(data)) return null;
    const mime = (part?.mime?.startsWith('image/') ? part.mime : null)
        ?? BASE64_MIME_PREFIXES.find(([p]) => data.startsWith(p))?.[1]
        ?? sniffBase64ImageMime(data);
    return mime ? `data:${mime};base64,${data}` : null;
};

const ImageSourceField: React.FC<{ currentValue: string; onChange: (v: string) => void; readOnly?: boolean }> = ({ currentValue, onChange, readOnly }) => {
    const { t, locale } = useLocaleT();
    const [src, setSrc] = useState(currentValue);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [url, setUrl] = useState(currentValue.startsWith('data:') ? '' : currentValue);
    const [b64Draft, setB64Draft] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const placeholder = !src || isImagePlaceholder(src);
    const format = placeholder ? null : dataUrlFormat(src);
    const b64 = placeholder ? null : base64Part(src);
    const choose = async () => {
        setError(null);
        const file = await pickImageFile();
        if (!file) return;
        setBusy(true);
        try {
            const img = await readImageFile(file);
            setSrc(img.dataUrl);
            setUrl('');
            setB64Draft(null);
            onChange(img.dataUrl);
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setBusy(false);
        }
    };
    const applyBase64 = () => {
        if (b64Draft === null) return;
        const dataUrl = base64ToDataUrl(b64Draft);
        if (!dataUrl) {
            setError(t('editor.image.invalidBase64'));
            return;
        }
        setError(null);
        setSrc(dataUrl);
        setUrl('');
        setB64Draft(null);
        onChange(dataUrl);
    };
    const copyBase64 = async () => {
        if (!b64) return;
        try {
            await navigator.clipboard.writeText(b64.data);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
        } catch {
            setError(t('editor.image.copyFailed'));
        }
    };
    const smallBtn: React.CSSProperties = {
        padding: '4px 8px', borderRadius: '4px', border: '1px solid #D9DEF0', background: '#f3f5ff',
        color: '#334155', fontSize: '10px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
    };
    const base64Box = (
        <div data-image-base64-box>
            <label style={{ ...fieldLabelStyle, marginTop: '10px' }}>
                {t('editor.image.base64Value')}{b64 ? ` · ${b64.mime} · ${t('editor.image.chars', { count: b64.data.length, n: b64.data.length.toLocaleString(locale) })}` : ''}
            </label>
            <textarea
                data-image-base64
                value={b64Draft ?? b64?.data ?? ''}
                readOnly={readOnly}
                spellCheck={false}
                placeholder={readOnly ? t('editor.image.notBase64') : t('editor.image.pasteBase64')}
                onChange={(e) => { setB64Draft(e.target.value); setError(null); }}
                rows={4}
                style={{ ...fieldInputStyle, fontFamily: 'monospace', fontSize: '10px', lineHeight: 1.35, resize: 'vertical', wordBreak: 'break-all', minHeight: '64px' }}
            />
            <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
                <button type="button" data-image-base64-copy disabled={!b64} onClick={copyBase64} style={{ ...smallBtn, opacity: b64 ? 1 : 0.5 }}>
                    {copied ? `✓ ${t('editor.common.copied')}` : t('editor.common.copy')}
                </button>
                {!readOnly && b64Draft !== null && (
                    <>
                        <button type="button" data-image-base64-apply onClick={applyBase64} style={{ ...smallBtn, borderColor: 'rgba(16, 185, 129, 0.5)', color: '#059669' }}>
                            {t('editor.common.apply')}
                        </button>
                        <button type="button" onClick={() => { setB64Draft(null); setError(null); }} style={smallBtn}>
                            {t('editor.common.cancel')}
                        </button>
                    </>
                )}
            </div>
        </div>
    );
    if (readOnly) {
        return (
            <div data-image-source style={{ marginBottom: '10px' }}>
                <label style={fieldLabelStyle}>{t('editor.image.label')}</label>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <div style={{
                        width: '64px', height: '48px', flexShrink: 0, borderRadius: '4px', border: '1px solid #D9DEF0',
                        background: 'repeating-conic-gradient(#f3f5ff 0% 25%, #E3E8F7 0% 50%) 50% / 12px 12px',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
                    }}>
                        {placeholder ? <ImageIcon size={18} color="#6b7690" /> : <img src={src} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />}
                    </div>
                    <div style={{ fontSize: '11px', color: '#c2410c', lineHeight: 1.4 }}>
                        {t('editor.image.fromXml')}
                    </div>
                </div>
                {base64Box}
                {error && <div style={{ marginTop: '6px', fontSize: '11px', color: '#dc2626' }}>{error}</div>}
            </div>
        );
    }
    return (
        <div data-image-source style={{ marginBottom: '10px' }}>
            <label style={fieldLabelStyle}>{t('editor.image.label')}</label>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px' }}>
                <div style={{
                    width: '64px', height: '48px', flexShrink: 0, borderRadius: '4px', border: '1px solid #D9DEF0',
                    background: 'repeating-conic-gradient(#f3f5ff 0% 25%, #E3E8F7 0% 50%) 50% / 12px 12px',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
                }}>
                    {placeholder
                        ? <ImageIcon size={18} color="#6b7690" />
                        : <img src={src} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />}
                </div>
                <div data-image-info style={{ fontSize: '11px', color: '#5b6680', lineHeight: 1.4, minWidth: 0 }}>
                    {placeholder
                        ? t('editor.image.none')
                        : format
                            ? <>{t('editor.image.embedded', { format })} · {formatBytes(dataUrlBytes(src))}</>
                            : <span style={{ wordBreak: 'break-all' }}>{t('editor.image.external')}</span>}
                </div>
            </div>
            <button
                type="button"
                data-image-pick
                disabled={busy}
                onClick={choose}
                style={{
                    width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                    padding: '7px 10px', borderRadius: '4px', border: '1px solid rgba(165,180,252,0.5)',
                    background: 'rgba(99,102,241,0.15)', color: '#4338ca', fontSize: '12px', fontWeight: 700,
                    cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit',
                }}
            >
                <ImageIcon size={14} /> {busy ? t('editor.common.loading') : placeholder ? t('editor.image.choose') : t('editor.image.change')}
            </button>
            {error && <div style={{ marginTop: '6px', fontSize: '11px', color: '#dc2626' }}>{error}</div>}
            {base64Box}
            <label style={{ ...fieldLabelStyle, marginTop: '10px' }}>{t('editor.image.url')}</label>
            <input
                type="text"
                value={url}
                placeholder="https://..."
                onChange={(e) => {
                    const v = e.target.value;
                    setUrl(v);
                    if (v.trim()) { setSrc(v.trim()); onChange(v.trim()); }
                }}
                style={fieldInputStyle}
                onFocus={(e) => e.currentTarget.style.borderColor = '#6366f1'}
                onBlur={(e) => e.currentTarget.style.borderColor = '#D9DEF0'}
            />
        </div>
    );
};

const cssColorToHex = (color: string): string => {
    const m = color.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
    if (m) return '#' + [m[1], m[2], m[3]].map(n => Number(n).toString(16).padStart(2, '0')).join('');
    return /^#[0-9a-f]{6}$/i.test(color) ? color : '#000000';
};
const CHECKER = 'repeating-conic-gradient(#e2e8f0 0% 25%, #ffffff 0% 50%) 50% / 10px 10px';
const FieldColor: React.FC<{ label: string; currentValue: string; onChange: (v: string) => void; placeholder?: string; hint?: React.ReactNode }> = ({ label, currentValue, onChange, placeholder, hint }) => {
    const [value, setValue] = useState(currentValue);
    const update = (v: string) => { setValue(v); onChange(v); };
    const empty = !value.trim();
    return (
        <div style={{ marginBottom: '10px' }}>
            <label style={fieldLabelStyle}>{label}</label>
            <div style={{ display: 'flex', gap: '6px' }}>
                <span style={{ position: 'relative', width: '34px', height: '30px', flexShrink: 0 }}>
                    <input
                        type="color"
                        value={empty ? '#ffffff' : cssColorToHex(value)}
                        onChange={(e) => update(e.target.value)}
                        style={{ width: '34px', height: '30px', padding: 0, border: '1px solid #D9DEF0', borderRadius: '4px', background: '#f3f5ff', cursor: 'pointer' }}
                    />
                    {empty && <span style={{ position: 'absolute', inset: '1px', borderRadius: '3px', background: CHECKER, pointerEvents: 'none' }} />}
                </span>
                <input
                    type="text"
                    value={value}
                    placeholder={placeholder}
                    onChange={(e) => update(e.target.value)}
                    style={{ ...fieldInputStyle, flex: 1 }}
                    onFocus={(e) => e.currentTarget.style.borderColor = '#6366f1'}
                    onBlur={(e) => e.currentTarget.style.borderColor = '#D9DEF0'}
                />
                {!empty && (
                    <button type="button" title={placeholder} onClick={() => { setValue(''); onChange('transparent'); }}
                        style={{ ...fieldInputStyle, width: '28px', flex: 'none', padding: 0, cursor: 'pointer', color: '#dc2626' }}>×</button>
                )}
            </div>
            {hint && <div style={{ fontSize: '10px', color: '#6b7690', lineHeight: 1.45, marginTop: '4px' }}>{hint}</div>}
        </div>
    );
};

/** Renk geçişli arka plan (background-image: linear-gradient). */
const GRADIENT_DIRS = ['', '90deg', '180deg', '135deg'] as const;
const FieldGradient: React.FC<{ label: string; currentValue: string; dirLabels: Record<typeof GRADIENT_DIRS[number], string>; onChange: (v: string) => void }> = ({ label, currentValue, dirLabels, onChange }) => {
    const parsed = useMemo(() => {
        if (!currentValue.startsWith('linear-gradient')) return { dir: '' as typeof GRADIENT_DIRS[number], a: '#ede9fe', b: '#e0f2fe' };
        const colors = currentValue.match(/rgba?\([^)]*\)|#[0-9a-f]{3,8}\b/gi) ?? [];
        const deg = currentValue.match(/(\d+)deg/)?.[1];
        const dir = (GRADIENT_DIRS as readonly string[]).includes(`${deg}deg`) ? `${deg}deg` as typeof GRADIENT_DIRS[number] : '180deg';
        return { dir, a: cssColorToHex(colors[0] ?? '#ede9fe'), b: cssColorToHex(colors[colors.length - 1] ?? '#e0f2fe') };
    }, [currentValue]);
    const [state, setState] = useState(parsed);
    const update = (patch: Partial<typeof state>) => {
        const next = { ...state, ...patch };
        setState(next);
        onChange(next.dir ? `linear-gradient(${next.dir}, ${next.a}, ${next.b})` : '');
    };
    const swatch: React.CSSProperties = { width: '34px', height: '30px', padding: 0, border: '1px solid #D9DEF0', borderRadius: '4px', cursor: 'pointer', flexShrink: 0 };
    return (
        <div data-gradient-field style={{ marginBottom: '10px' }}>
            <label style={fieldLabelStyle}>{label}</label>
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                <select value={state.dir} onChange={(e) => update({ dir: e.target.value as typeof GRADIENT_DIRS[number] })} style={{ ...fieldInputStyle, flex: 1, fontFamily: 'inherit' }}>
                    {GRADIENT_DIRS.map(d => <option key={d} value={d}>{dirLabels[d]}</option>)}
                </select>
                {state.dir && <>
                    <input type="color" value={state.a} onChange={(e) => update({ a: e.target.value })} style={swatch} />
                    <input type="color" value={state.b} onChange={(e) => update({ b: e.target.value })} style={swatch} />
                </>}
            </div>
            {state.dir && <div style={{ height: '8px', marginTop: '5px', borderRadius: '4px', background: `linear-gradient(${state.dir === '180deg' ? '90deg' : state.dir}, ${state.a}, ${state.b})` }} />}
        </div>
    );
};

/** Önizleme hover / seçim / bırakma vurguları — şablonun gerçek arka planı değil. */
const isEditorChromeBackground = (color: string) => {
    const m = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (!m) return false;
    const r = Number(m[1]), g = Number(m[2]), b = Number(m[3]), a = m[4] === undefined ? 1 : Number(m[4]);
    if (!(a > 0) || a >= 0.35) return false;
    // indigo hover, sarı seçim, yeşil bırakma, mor boş etiket
    return (Math.abs(r - 99) <= 2 && Math.abs(g - 102) <= 2 && Math.abs(b - 241) <= 2)
        || (Math.abs(r - 252) <= 2 && Math.abs(g - 211) <= 2 && Math.abs(b - 77) <= 2)
        || (Math.abs(r - 16) <= 2 && Math.abs(g - 185) <= 2 && Math.abs(b - 129) <= 2)
        || (Math.abs(r - 167) <= 2 && Math.abs(g - 139) <= 2 && Math.abs(b - 250) <= 2);
};

/** Öğenin kendi arka planı (inline tercih; hover vurgusu yok sayılır). */
function ownBackground(el: HTMLElement, cs: CSSStyleDeclaration): string {
    const inline = el.style.getPropertyValue('background-color').trim();
    if (inline && inline !== 'transparent') return inline;
    const computed = cs.backgroundColor;
    if (!computed || computed === 'transparent' || computed === 'rgba(0, 0, 0, 0)' || isEditorChromeBackground(computed)) return '';
    return /rgba\([^)]*,\s*0?\.\d+\s*\)/.test(computed) ? computed : cssColorToHex(computed);
}

/** Öğede görünen arka plan, şeffafsa üst öğelerden gelen renk. */
function inheritedBackground(el: HTMLElement): string {
    for (let p = el.parentElement; p && p.tagName !== 'HTML'; p = p.parentElement) {
        const c = p.ownerDocument.defaultView?.getComputedStyle(p);
        if (!c) break;
        if (c.backgroundImage && c.backgroundImage !== 'none') return 'gradient';
        if (c.backgroundColor !== 'rgba(0, 0, 0, 0)' && c.backgroundColor !== 'transparent' && !isEditorChromeBackground(c.backgroundColor)) {
            return cssColorToHex(c.backgroundColor);
        }
    }
    return '';
}
const FieldSelect: React.FC<{ label: string; currentValue: string; options: string[]; onChange: (v: string) => void }> = ({ label, currentValue, options, onChange }) => {
    const [value, setValue] = useState(currentValue);
    const allOptions = value && !options.includes(value) ? [value, ...options] : options;
    return (
    <div style={{ marginBottom: '10px' }}>
        <label style={fieldLabelStyle}>{label}</label>
        <select
            value={value}
            onChange={(e) => { setValue(e.target.value); onChange(e.target.value); }}
            style={{
                width: '100%', padding: '6px 8px',
                background: '#f3f5ff', border: '1px solid #D9DEF0',
                borderRadius: '4px', color: '#1e293b',
                fontSize: '12px', fontFamily: 'monospace', outline: 'none',
            }}
            onFocus={(e) => e.currentTarget.style.borderColor = '#6366f1'}
            onBlur={(e) => e.currentTarget.style.borderColor = '#D9DEF0'}
        >
            {allOptions.map(opt => (
                <option key={opt || '(none)'} value={opt}>{opt || '(default)'}</option>
            ))}
        </select>
    </div>
    );
};
/** Etiketli seçenekli açılır liste; listede olmayan mevcut değer olduğu gibi gösterilir. */
const FieldChoice: React.FC<{ label: string; currentValue: string; options: { value: string; label: string }[]; onChange: (v: string) => void }> = ({ label, currentValue, options, onChange }) => {
    const [value, setValue] = useState(currentValue);
    const all = options.some(o => o.value === value) ? options : [{ value, label: value }, ...options];
    return (
        <div style={{ marginBottom: '10px' }}>
            <label style={fieldLabelStyle}>{label}</label>
            <select value={value} onChange={(e) => { setValue(e.target.value); onChange(e.target.value); }} style={{ ...fieldInputStyle, fontFamily: 'inherit' }}>
                {all.map(o => <option key={o.value || '(none)'} value={o.value}>{o.label}</option>)}
            </select>
        </div>
    );
};

const FieldTextArea: React.FC<{ label: string; currentValue: string; onChange: (v: string) => void }> = ({ label, currentValue, onChange }) => {
    const [value, setValue] = useState(currentValue);
    return (
        <div style={{ marginBottom: '10px' }}>
            <label style={fieldLabelStyle}>{label}</label>
            <textarea
                data-object-text
                value={value}
                spellCheck={false}
                onChange={(e) => { setValue(e.target.value); onChange(e.target.value); }}
                style={{ ...fieldInputStyle, minHeight: '70px', maxHeight: '240px', resize: 'vertical', fontFamily: 'inherit' }}
                onFocus={(e) => e.currentTarget.style.borderColor = '#6366f1'}
                onBlur={(e) => e.currentTarget.style.borderColor = '#D9DEF0'}
            />
        </div>
    );
};

/** Metin → <br/> ile ayrılmış satırlar (XSLT literal içerik ve önizleme HTML'i aynı). */
const textToMarkup = (text: string): string => text.split('\n').map(escapeXmlText).join('<br/>');

type BorderSpec = { width: number; style: string; color: string };
type InnerLines = 'all' | 'horizontal' | 'vertical' | 'none';
type TableModel = {
    header: boolean;
    rows: string[][];
    /** Hücre başına metin hizası ('' → varsayılan); içerik yeniden yazılırken korunur. */
    aligns: string[][];
    frame: BorderSpec;
    inner: BorderSpec & { lines: InnerLines };
    padding: number;
};
const BORDER_STYLES = ['solid', 'dashed', 'dotted', 'double'];
// Çizgi ayarları tabloda data-border-frame="1 solid #000000" ve
// data-border-inner="all 1 solid #000000" olarak saklanır.
const parseBorderSpec = (raw: string | null, fallback: BorderSpec): BorderSpec => {
    const [w, style, color] = (raw || '').trim().split(/\s+/);
    const width = Number(w);
    if (!raw || Number.isNaN(width)) return fallback;
    return { width, style: BORDER_STYLES.includes(style) ? style : 'solid', color: /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#000000' };
};
const borderSpecToAttr = (b: BorderSpec) => `${b.width} ${b.style} ${b.color}`;
const borderCss = (b: BorderSpec) => (b.width > 0 ? `${b.width}px ${b.style} ${b.color}` : 'none');

const readTableModel = (table: HTMLTableElement): TableModel => {
    const rows = Array.from(table.rows);
    const header = rows.length > 0 && Array.from(rows[0].cells).every(c => c.tagName === 'TH');
    const cols = Math.max(1, ...rows.map(r => r.cells.length));
    const legacyWidth = Number(table.getAttribute('border')) || 0;
    const legacy: BorderSpec = { width: legacyWidth, style: 'solid', color: '#000000' };
    const innerRaw = table.getAttribute('data-border-inner');
    const innerParts = (innerRaw || '').trim().split(/\s+/);
    const lines = (['all', 'horizontal', 'vertical', 'none'] as const).find(l => l === innerParts[0]) ?? (legacyWidth > 0 ? 'all' : 'none');
    const padding = Number(table.getAttribute('cellpadding'));
    return {
        header,
        rows: rows.map(r => Array.from({ length: cols }, (_, i) => (r.cells[i]?.textContent || '').trim())),
        aligns: rows.map(r => Array.from({ length: cols }, (_, i) => {
            const c = r.cells[i];
            return c ? (c.style.textAlign || c.getAttribute('align') || '') : '';
        })),
        frame: parseBorderSpec(table.getAttribute('data-border-frame'), legacy),
        inner: { ...parseBorderSpec(innerRaw ? innerParts.slice(1).join(' ') : null, { ...legacy, width: legacyWidth || 1 }), lines },
        padding: Number.isNaN(padding) ? 5 : padding,
    };
};
const tableModelToMarkup = (m: TableModel): string => {
    const line = borderCss(m.inner);
    const horizontal = m.inner.lines === 'all' || m.inner.lines === 'horizontal';
    const vertical = m.inner.lines === 'all' || m.inner.lines === 'vertical';
    return m.rows.map((r, ri) => {
        const cell = m.header && ri === 0 ? 'th' : 'td';
        return `<tr>${r.map((t, ci) => {
            const align = m.aligns?.[ri]?.[ci];
            const css = [
                horizontal && ri > 0 ? `border-top:${line}` : '',
                vertical && ci > 0 ? `border-left:${line}` : '',
                align ? `text-align:${align}` : '',
            ].filter(Boolean).join(';');
            return `<${cell}${css ? ` style="${css}"` : ''}>${escapeXmlText(t)}</${cell}>`;
        }).join('')}</tr>`;
    }).join('');
};

const BorderControls: React.FC<{ spec: BorderSpec; onChange: (b: BorderSpec) => void; testId: string }> = ({ spec, onChange, testId }) => {
    const { t } = useLocaleT();
    return (
    <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }} data-border-controls={testId}>
        <input
            type="number" min={0} max={10} value={spec.width}
            title={t('editor.border.width')}
            data-border-width
            onChange={(e) => onChange({ ...spec, width: Math.min(10, Math.max(0, Number(e.target.value) || 0)) })}
            style={{ ...fieldInputStyle, width: '58px' }}
        />
        <select
            value={spec.style}
            title={t('editor.border.style')}
            data-border-style
            onChange={(e) => onChange({ ...spec, style: e.target.value })}
            style={{ ...fieldInputStyle, flex: 1 }}
        >
            <option value="solid">{t('editor.border.solid')}</option>
            <option value="dashed">{t('editor.border.dashed')}</option>
            <option value="dotted">{t('editor.border.dotted')}</option>
            <option value="double">{t('editor.border.double')}</option>
        </select>
        <input
            type="color" value={spec.color}
            title={t('editor.border.color')}
            data-border-color
            onChange={(e) => onChange({ ...spec, color: e.target.value })}
            style={{ width: '34px', height: '30px', padding: 0, border: '1px solid #D9DEF0', borderRadius: '4px', background: '#f3f5ff', cursor: 'pointer' }}
        />
    </div>
    );
};

const MAX_TABLE_COLS = 12;
const MAX_TABLE_ROWS = 50;
const TableEditor: React.FC<{
    table: HTMLTableElement;
    onChange: (markup: string) => void;
    onAttr: (attr: string, value: string) => void;
    onStyle: (prop: string, value: string) => void;
    docLang: DocLanguage;
}> = ({ table, onChange, onAttr, onStyle, docLang }) => {
    const { t } = useLocaleT();
    const headerText = (n: number) => docT(docLang)('editor.doc.header', { n });
    const [model, setModel] = useState<TableModel>(() => readTableModel(table));
    const cols = model.rows[0]?.length ?? 1;
    const bodyRows = model.rows.length - (model.header ? 1 : 0);
    const update = (next: TableModel) => {
        // Panelden hücrelere yazılmış güncel hizalar modelde yoksa canlı DOM'dan tamamla;
        // içerik yeniden yazılırken hiza kaybolmasın.
        const aligns = next.rows.map((r, ri) => r.map((_, ci) => next.aligns?.[ri]?.[ci]
            || table.rows[ri]?.cells[ci]?.style.textAlign
            || table.rows[ri]?.cells[ci]?.getAttribute('align')
            || ''));
        const withAligns = { ...next, aligns };
        setModel(withAligns);
        onChange(tableModelToMarkup(withAligns));
    };
    // Çerçeve tablonun kendi border'ı, iç çizgiler hücre kenarlarıdır; HTML
    // border="1" hücrelere de çizgi verdiği için 0'a çekilir.
    const updateLines = (next: TableModel) => {
        update(next);
        onAttr('border', '0');
        onAttr('cellpadding', String(next.padding));
        onAttr('data-border-frame', borderSpecToAttr(next.frame));
        onAttr('data-border-inner', `${next.inner.lines} ${borderSpecToAttr(next.inner)}`);
        onStyle('border-collapse', 'collapse');
        onStyle('border', borderCss(next.frame));
    };
    const setCols = (n: number) => {
        const c = Math.min(MAX_TABLE_COLS, Math.max(1, n || 1));
        update({
            ...model,
            rows: model.rows.map((r, ri) => Array.from({ length: c }, (_, i) => r[i] ?? (model.header && ri === 0 ? headerText(i + 1) : ''))),
            aligns: model.rows.map((r, ri) => Array.from({ length: c }, (_, i) => model.aligns?.[ri]?.[i] ?? '')),
        });
    };
    const setBodyRows = (n: number) => {
        const target = Math.min(MAX_TABLE_ROWS, Math.max(1, n || 1)) + (model.header ? 1 : 0);
        const rows = model.rows.slice(0, target);
        const aligns = (model.aligns ?? []).slice(0, target);
        while (rows.length < target) {
            rows.push(Array.from({ length: cols }, () => ''));
            aligns.push(Array.from({ length: cols }, () => ''));
        }
        update({ ...model, rows, aligns });
    };
    const setHeader = (header: boolean) => {
        if (header === model.header) return;
        const rows = header
            ? [Array.from({ length: cols }, (_, i) => headerText(i + 1)), ...model.rows]
            : model.rows.slice(1);
        const aligns = header
            ? [Array.from({ length: cols }, () => ''), ...(model.aligns ?? [])]
            : (model.aligns ?? []).slice(1);
        update({ ...model, header, rows: rows.length ? rows : [Array.from({ length: cols }, () => '')], aligns: aligns.length ? aligns : [Array.from({ length: cols }, () => '')] });
    };
    const setCell = (ri: number, ci: number, v: string) => {
        update({ ...model, rows: model.rows.map((r, i) => (i === ri ? r.map((cell, j) => (j === ci ? v : cell)) : r)) });
    };
    const numberInput = (label: string, value: number, max: number, onSet: (n: number) => void, attr: string) => (
        <div style={{ flex: 1 }}>
            <label style={fieldLabelStyle}>{label}</label>
            <input
                type="number" min={1} max={max} value={value}
                {...{ [attr]: true }}
                onChange={(e) => onSet(Number(e.target.value))}
                style={fieldInputStyle}
            />
        </div>
    );
    return (
        <div data-table-editor>
            <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
                {numberInput(t('editor.table.cols'), cols, MAX_TABLE_COLS, setCols, 'data-table-cols')}
                {numberInput(t('editor.table.rows'), bodyRows, MAX_TABLE_ROWS, setBodyRows, 'data-table-rows')}
            </div>
            <label style={{ ...fieldLabelStyle, display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', marginBottom: '10px' }}>
                <input type="checkbox" data-table-header checked={model.header} onChange={(e) => setHeader(e.target.checked)} />
                {t('editor.table.headerRow')}
            </label>
            <label style={fieldLabelStyle}>{t('editor.table.frame')}</label>
            <BorderControls testId="frame" spec={model.frame} onChange={(frame) => updateLines({ ...model, frame })} />
            <label style={fieldLabelStyle}>{t('editor.table.innerLines')}</label>
            <select
                data-inner-lines
                value={model.inner.lines}
                onChange={(e) => updateLines({ ...model, inner: { ...model.inner, lines: e.target.value as InnerLines } })}
                style={{ ...fieldInputStyle, marginBottom: '6px' }}
            >
                <option value="all">{t('editor.table.linesAll')}</option>
                <option value="horizontal">{t('editor.table.linesHorizontal')}</option>
                <option value="vertical">{t('editor.table.linesVertical')}</option>
                <option value="none">{t('editor.table.linesNone')}</option>
            </select>
            {model.inner.lines !== 'none' && (
                <BorderControls testId="inner" spec={model.inner} onChange={(b) => updateLines({ ...model, inner: { ...b, lines: model.inner.lines } })} />
            )}
            <div style={{ marginBottom: '10px' }}>
                <label style={fieldLabelStyle}>{t('editor.table.padding')}</label>
                <input
                    type="number" min={0} max={40} value={model.padding}
                    data-table-padding
                    onChange={(e) => updateLines({ ...model, padding: Math.min(40, Math.max(0, Number(e.target.value) || 0)) })}
                    style={fieldInputStyle}
                />
            </div>
            <label style={fieldLabelStyle}>{t('editor.table.cells')}</label>
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: '3px', marginBottom: '10px' }}>
                {model.rows.map((r, ri) => r.map((cell, ci) => (
                    <input
                        key={`${ri}-${ci}`}
                        data-table-cell={`${ri}-${ci}`}
                        value={cell}
                        title={model.header && ri === 0 ? t('editor.table.headerCell', { n: ci + 1 }) : t('editor.table.cellAt', { row: ri + (model.header ? 0 : 1), col: ci + 1 })}
                        onChange={(e) => setCell(ri, ci, e.target.value)}
                        style={{ ...fieldInputStyle, padding: '4px 5px', fontSize: '11px', fontWeight: model.header && ri === 0 ? 700 : 400, minWidth: 0 }}
                    />
                )))}
            </div>
        </div>
    );
};

type PositionMode = 'static' | 'relative' | 'absolute';
type PositionUnit = 'px' | 'mm';
const PX_PER_MM = 96 / 25.4;
const readPositionMode = (el: HTMLElement): PositionMode =>
    el.style.position === 'absolute' ? 'absolute' : el.style.position === 'relative' ? 'relative' : 'static';
const parseLength = (raw: string): { px: number; unit: PositionUnit } => {
    const m = raw.trim().match(/^(-?\d*\.?\d+)(px|mm)?$/);
    if (!m) return { px: 0, unit: 'px' };
    const n = parseFloat(m[1]);
    return m[2] === 'mm' ? { px: n * PX_PER_MM, unit: 'mm' } : { px: n, unit: 'px' };
};
const pxToUnit = (px: number, unit: PositionUnit) => (unit === 'mm' ? Math.round((px / PX_PER_MM) * 10) / 10 : Math.round(px));
const formatLength = (px: number, unit: PositionUnit) => `${pxToUnit(px, unit)}${unit}`;

/** Ekran (client) birimi / CSS px oranı — önizleme zoom'u ölçülerek bulunur. */
function clientScale(el: HTMLElement): number {
    const view = el.ownerDocument.defaultView;
    const prev = el.style.left;
    const base = parseFloat(view?.getComputedStyle(el).left || '') || 0;
    const a = el.getBoundingClientRect().left;
    el.style.left = `${base + 100}px`;
    const b = el.getBoundingClientRect().left;
    el.style.left = prev;
    return (b - a) / 100 || 1;
}

const PAGE_TAGS = new Set(['div', 'section', 'article', 'main', 'form', 'center']);
const isPageCandidate = (n: Element): n is HTMLElement =>
    PAGE_TAGS.has(n.tagName.toLowerCase()) && n.hasAttribute('data-xsrc') && !n.hasAttribute('data-xslt-obj');

/**
 * Belgenin sayfa kutusu (ör. ortalanmış 210 mm'lik div). Mutlak konum buna
 * göre yazılır: body'ye göre yazılırsa ortalanmış sayfada pencere / kâğıt
 * genişliği değişince obje sayfadan kayar. Tam genişlikli sarmalayıcının
 * içindeki daha dar ve neredeyse aynı yükseklikteki kutuya inilir — ama
 * çocuk üstten (logo / Page Header) kopuksa inilmez; turuncu sayfa seçimi
 * ekranın en başından başlamalıdır.
 */
function pageRootOf(doc: Document): HTMLElement | null {
    const body = doc.body;
    if (!body) return null;
    const area = (n: HTMLElement) => { const r = n.getBoundingClientRect(); return r.width * r.height; };
    let best: HTMLElement | null = null;
    for (const c of Array.from(body.children)) {
        if (isPageCandidate(c) && (!best || area(c) > area(best))) best = c;
    }
    for (let depth = 0; best && depth < 4; depth++) {
        const outer = best.getBoundingClientRect();
        const inner = Array.from(best.children).find((c): c is HTMLElement => {
            if (!isPageCandidate(c)) return false;
            const r = c.getBoundingClientRect();
            // Üstte logo/QR bırakan iç .page'e inme — Page Header dışarıda kalır.
            if (r.top > outer.top + 16) return false;
            return r.width < outer.width - 2 && r.height >= outer.height * 0.8;
        });
        if (!inner) break;
        best = inner;
    }
    return best && area(best) > 0 ? best : null;
}

/** İçteki .page logo/Page Header'ı dışarıda bırakıyorsa tam sayfa köküne yükselt. */
function preferFullPageRoot(el: HTMLElement): HTMLElement {
    const page = pageRootOf(el.ownerDocument);
    if (!page || page === el || !page.contains(el)) return el;
    const er = el.getBoundingClientRect();
    const pr = page.getBoundingClientRect();
    if (er.top <= pr.top + 16) return el;
    const pageLike = el.classList.contains('page')
        || /\bpage\b/i.test(el.className)
        || (isPageCandidate(el) && er.width >= pr.width * 0.85);
    return pageLike ? page : el;
}

function locatorForDataXsrcEl(el: HTMLElement): { kind: 'el'; ordinal: number; nth: number } | null {
    const ordinal = Number(el.getAttribute('data-xsrc'));
    if (!Number.isInteger(ordinal)) return null;
    const same = Array.from(el.ownerDocument.querySelectorAll(`[data-xsrc="${ordinal}"]`));
    return { kind: 'el', ordinal, nth: Math.max(0, same.indexOf(el)) };
}

/** Sayfanın dışında (body'nin doğrudan çocuğu) duran eklenmiş obje. */
const outsidePage = (el: HTMLElement, page: HTMLElement | null) =>
    !!page && el.parentElement === el.ownerDocument.body && el.hasAttribute('data-xslt-obj') && !page.contains(el);

/** Mutlak konumlu öğe sayfaya göre değil (body'ye göre) mi konumlanıyor? */
function needsPageAnchor(el: HTMLElement): boolean {
    const page = pageRootOf(el.ownerDocument);
    if (!page || page === el || el.contains(page)) return false;
    if (outsidePage(el, page)) return true;
    return page.contains(el) && el.ownerDocument.defaultView?.getComputedStyle(page).position === 'static';
}

/** Tablo hücresi (td/th) içinde mi? */
function inTableCellFlow(el: HTMLElement): boolean {
    return !!el.closest('td, th');
}

/** Absolute öğe hücrede ama konumu hücreye göre değil (body/sayfa) → gösterimde kayma. */
function absoluteEscapedFromCell(el: HTMLElement): boolean {
    const cell = el.closest('td, th') as HTMLElement | null;
    if (!cell || cell === el) return false;
    if (el.style.position !== 'absolute' && el.style.position !== 'fixed') return false;
    const op = el.offsetParent as HTMLElement | null;
    if (!op) return true;
    return op !== cell && !cell.contains(op);
}

/**
 * Akıştan / ebeveynden gelen görsel genişlik-yüksekliği px olarak kilitler.
 * position:absolute sonrası shrink-to-fit veya % genişlik yeniden hesaplanıp
 * ölçü bozulmasın diye pinAbsolute ve taşıma öncesi çağrılır.
 */
function freezeRenderedSize(el: HTMLElement): { width: string; height: string; boxSizing: string } | null {
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    if (w <= 0 || h <= 0) return null;
    const width = `${Math.round(w)}px`;
    const height = `${Math.round(h)}px`;
    const boxSizing = 'border-box';
    el.style.boxSizing = boxSizing;
    el.style.width = width;
    el.style.height = height;
    el.setAttribute('data-xslt-size-frozen', '1');
    return { width, height, boxSizing };
}

/** Tablo/kart hücresi veya satır — absolute’e çevirmek SATICI/SAYIN düzenini bozar. */
function isTableStructureEl(node: HTMLElement): boolean {
    const t = node.tagName.toLowerCase();
    return t === 'table' || t === 'td' || t === 'th' || t === 'tr' || TABLE_PARTS.has(t);
}

/**
 * Tablo içi akış kilitli: hücre/satır ve static/relative içerikler sürüklenince
 * absolute yapılmamalı. Yalnız önceden absolute/fixed serbest objeler sürüklenir.
 */
function flowLockedInTable(node: HTMLElement, doc?: Document): boolean {
    if (isTableStructureEl(node)) return true;
    if (!node.closest('table')) return false;
    const view = doc?.defaultView ?? node.ownerDocument?.defaultView;
    const pos = node.style.position
        || view?.getComputedStyle(node).position
        || '';
    return pos !== 'absolute' && pos !== 'fixed';
}

/**
 * Öğeyi bulunduğu yerde mutlak konuma sabitler (görsel zıplama yok).
 *
 * pdfme / FastReport kuralı: sürükleme yalnız koordinat yazar; DOM ağacını
 * (XSLT iskeletini) taşımaz. Tablo/tr/td asla absolute yapılmaz — aksi halde
 * SATICI/SAYIN ve kalem satırları bozulur. Yalnız body'ye yanlış düşmüş serbest
 * objeler (data-xslt-obj) sayfa kutusuna alınabilir.
 */
function pinAbsolute(el: HTMLElement): { left: number; top: number } {
    const doc = el.ownerDocument;
    const body = doc.body;
    const before = el.getBoundingClientRect();
    const readXY = () => {
        const cs = doc.defaultView?.getComputedStyle(el);
        return {
            left: parseLength(el.style.left || '').px || parseFloat(cs?.left || '') || 0,
            top: parseLength(el.style.top || '').px || parseFloat(cs?.top || '') || 0,
        };
    };
    // Tablo iskeleti: absolute yok — mevcut left/top (relative) kalsın.
    if (isTableStructureEl(el)) return readXY();

    freezeRenderedSize(el);

    const cell = el.closest('td, th') as HTMLElement | null;
    if (cell && cell !== el) {
        if (doc.defaultView?.getComputedStyle(cell).position === 'static') cell.style.position = 'relative';
        el.style.position = 'absolute';
        el.style.left = '0px';
        el.style.top = '0px';
        const origin = el.getBoundingClientRect();
        const scale = clientScale(el);
        const left = (before.left - origin.left) / scale;
        const top = (before.top - origin.top) / scale;
        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
        return { left, top };
    }

    // Tablo içindeki (hücre dışı) öğeyi sayfaya taşıma — XSLT hiyerarşisi bozulmasın.
    if (el.closest('table')) {
        el.style.position = 'absolute';
        el.style.left = '0px';
        el.style.top = '0px';
        const origin = el.getBoundingClientRect();
        const scale = clientScale(el);
        const left = (before.left - origin.left) / scale;
        const top = (before.top - origin.top) / scale;
        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
        return { left, top };
    }

    if (body && doc.defaultView?.getComputedStyle(body).position === 'static') body.style.position = 'relative';
    const page = pageRootOf(doc);
    if (page && page !== el && !el.contains(page)) {
        // Yalnız body'nin doğrudan çocuğu olan serbest eklenmiş objeler.
        if (outsidePage(el, page)) {
            page.appendChild(el);
            el.setAttribute('data-xslt-pin-into', page.getAttribute('data-xsrc') ?? '');
        }
        if (page.contains(el) && doc.defaultView?.getComputedStyle(page).position === 'static') {
            page.style.position = 'relative';
        }
    }
    el.style.position = 'absolute';
    el.style.left = '0px';
    el.style.top = '0px';
    const origin = el.getBoundingClientRect();
    const scale = clientScale(el);
    const left = (before.left - origin.left) / scale;
    const top = (before.top - origin.top) / scale;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    return { left, top };
}

const PositionEditor: React.FC<{
    el: HTMLElement;
    onStyle: (prop: string, value: string) => void;
    onCommit: (mode: PositionMode, left: string, top: string) => void;
}> = ({ el, onStyle, onCommit }) => {
    const { t } = useLocaleT();
    const [mode, setMode] = useState<PositionMode>(() => readPositionMode(el));
    const [unit, setUnit] = useState<PositionUnit>(() => parseLength(el.style.left || '').unit);
    const [pos, setPos] = useState(() => ({ x: parseLength(el.style.left || '0').px, y: parseLength(el.style.top || '0').px }));
    const [text, setText] = useState(() => ({ x: String(pxToUnit(pos.x, unit)), y: String(pxToUnit(pos.y, unit)) }));
    const show = (p: { x: number; y: number }, u: PositionUnit) => {
        setPos(p);
        setText({ x: String(pxToUnit(p.x, u)), y: String(pxToUnit(p.y, u)) });
    };
    const changeMode = (next: PositionMode) => {
        // Tablo/kart iskeleti "Sayfada sabit konum" olamaz — relative kaydır.
        let modeNext = next;
        if (modeNext === 'absolute' && isTableStructureEl(el)) modeNext = 'relative';
        setMode(modeNext);
        if (modeNext === 'static') {
            show({ x: 0, y: 0 }, unit);
            onCommit('static', '', '');
            return;
        }
        const p = modeNext === 'absolute'
            ? (() => { const r = pinAbsolute(el); return { x: r.left, y: r.top }; })()
            : { x: parseLength(el.style.left || '').px || 0, y: parseLength(el.style.top || '').px || 0 };
        if (modeNext === 'relative') {
            el.style.position = 'relative';
            if (!el.style.left) el.style.left = '0px';
            if (!el.style.top) el.style.top = '0px';
        }
        show(p, unit);
        onCommit(modeNext, formatLength(p.x, unit), formatLength(p.y, unit));
    };
    const inCell = inTableCellFlow(el);
    const changeUnit = (next: PositionUnit) => {
        setUnit(next);
        show(pos, next);
        if (mode === 'static') return;
        onStyle('left', formatLength(pos.x, next));
        onStyle('top', formatLength(pos.y, next));
    };
    const changeAxis = (axis: 'x' | 'y', raw: string) => {
        setText(prev => ({ ...prev, [axis]: raw }));
        const n = parseFloat(raw.replace(',', '.'));
        if (!Number.isFinite(n)) return;
        const px = unit === 'mm' ? n * PX_PER_MM : n;
        setPos(p => ({ ...p, [axis]: px }));
        onStyle(axis === 'x' ? 'left' : 'top', `${n}${unit}`);
    };
    const hint = t(`editor.position.hint.${mode}`);
    return (
        <div data-position-editor>
            <label style={fieldLabelStyle}>{t('editor.position.label')}</label>
            <select data-position-mode value={mode} onChange={(e) => changeMode(e.target.value as PositionMode)} style={{ ...fieldInputStyle, marginBottom: '10px' }}>
                <option value="static">{t('editor.position.static')}</option>
                <option value="relative">{t('editor.position.relative')}</option>
                <option value="absolute">{t('editor.position.absolute')}</option>
            </select>
            {mode !== 'static' && (
                <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }}>
                    {(['x', 'y'] as const).map(axis => (
                        <div key={axis} style={{ flex: 1 }}>
                            <label style={fieldLabelStyle}>{axis === 'x' ? t('editor.position.x') : t('editor.position.y')}</label>
                            <input
                                type="number" step={unit === 'mm' ? 0.5 : 1}
                                data-position-axis={axis}
                                value={text[axis]}
                                onChange={(e) => changeAxis(axis, e.target.value)}
                                style={fieldInputStyle}
                            />
                        </div>
                    ))}
                    <div style={{ width: '64px' }}>
                        <label style={fieldLabelStyle}>{t('editor.position.unit')}</label>
                        <select data-position-unit value={unit} onChange={(e) => changeUnit(e.target.value as PositionUnit)} style={fieldInputStyle}>
                            <option value="px">px</option>
                            <option value="mm">mm</option>
                        </select>
                    </div>
                </div>
            )}
            <div style={{ fontSize: '10px', color: '#6b7690', lineHeight: 1.5, marginBottom: '6px' }}>
                {inCell && mode === 'absolute' ? t('editor.position.hint.absoluteInCell') : hint}
            </div>
        </div>
    );
};

const isNumericField = (f: CatalogField) => f.format === 'amount' || f.format === 'number';

/** Katalog alanlarını kategoriye göre gruplanmış <option>'lar olarak verir. */
const CatalogOptions: React.FC<{ fields: CatalogField[]; xmlDoc: Document | null }> = ({ fields, xmlDoc }) => {
    const groups = new Map<string, CatalogField[]>();
    for (const f of fields) groups.set(f.category, [...(groups.get(f.category) ?? []), f]);
    return (
        <>
            {[...groups].map(([cat, list]) => (
                <optgroup key={cat} label={cat}>
                    {list.map(f => {
                        const v = evaluateField(xmlDoc, f);
                        return <option key={f.key} value={f.key}>{f.label}{v ? ` (${v.slice(0, 24)})` : ''}</option>;
                    })}
                </optgroup>
            ))}
        </>
    );
};

/** Belge dilindeki sayı yazımı (önizleme metinleri; XSLT'deki format-number ile aynı ayraçlar). */
const NUMBER_LOCALE: Record<NumberStyle, string> = { dot: 'en-GB', space: 'fr-FR', comma: 'de-DE' };
const formatDocNumber = (n: number, decimals: number, lang: DocLanguage) =>
    n.toLocaleString(NUMBER_LOCALE[numberStyleOf(lang)], { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

/** Formülün örnek XML ile hesaplanan önizleme metni (satır içinde ilk satırın değerleriyle). */
function formulaPreviewText(m: FormulaModel, catalog: CatalogField[], xmlDoc: Document | null, inLine: boolean, lang: DocLanguage): string {
    const r = evaluateFormula(xmlDoc, m, catalog, inLine);
    let num = Number.isFinite(r) ? formatDocNumber(r, m.decimals, lang) : '';
    if (num && m.currency && m.currency !== 'none') {
        const code = evaluateCurrencyCode(xmlDoc, `/*/*[local-name()='DocumentCurrencyCode']`)
            || evaluateCurrencyCode(xmlDoc, `/*/*[local-name()='LegalMonetaryTotal']/*[local-name()='PayableAmount']`)
            || '';
        if (code) num = `${num}\u00a0${m.currency === 'code' ? code : currencySymbolOf(code)}`;
    }
    return `${m.label}${num}${m.suffix}`;
}

const FormulaEditor: React.FC<{
    el: HTMLElement;
    catalog: CatalogField[];
    xmlDoc: Document | null;
    inLine: boolean;
    docLang: DocLanguage;
    onChange: (m: FormulaModel, previewText: string) => void;
}> = ({ el, catalog, xmlDoc, inLine, docLang, onChange }) => {
    const { t } = useLocaleT();
    const [model, setModel] = useState<FormulaModel>(() => readFormula(el));
    const numeric = useMemo(() => catalog.filter(isNumericField), [catalog]);
    const update = (patch: Partial<FormulaModel>) => {
        const next = { ...model, ...patch };
        setModel(next);
        onChange(next, formulaPreviewText(next, catalog, xmlDoc, inLine, docLang));
    };
    const hasB = model.op !== 'none';
    const bIsField = model.b.startsWith('field:');
    const sums = formulaSumsLines(model, catalog, inLine);
    const productOfSums = sums && bIsField && (model.op === 'mul' || model.op === 'div');
    const result = formulaPreviewText({ ...model, label: '', suffix: '' }, catalog, xmlDoc, inLine, docLang);
    return (
        <div data-formula-editor>
            <FieldText label={t('editor.formula.prefix')} currentValue={model.label} placeholder={docT(docLang)('editor.doc.formulaLabel')} onChange={(v) => update({ label: v })} />
            <label style={fieldLabelStyle}>{t('editor.formula.field')}</label>
            <select data-formula-a value={model.a} onChange={(e) => update({ a: e.target.value })} style={{ ...fieldInputStyle, marginBottom: '10px' }}>
                <CatalogOptions fields={numeric} xmlDoc={xmlDoc} />
            </select>
            <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }}>
                <div style={{ flex: 1 }}>
                    <label style={fieldLabelStyle}>{t('editor.formula.op')}</label>
                    <select data-formula-op value={model.op} onChange={(e) => update({ op: e.target.value as FormulaModel['op'] })} style={fieldInputStyle}>
                        {FORMULA_OPS.map(o => <option key={o.id} value={o.id}>{o.symbol ? `${o.symbol} (${t(`editor.formula.ops.${o.id}`)})` : t(`editor.formula.ops.${o.id}`)}</option>)}
                    </select>
                </div>
                {hasB && <div style={{ flex: 1 }}>
                    <label style={fieldLabelStyle}>{t('editor.formula.bKind')}</label>
                    <select
                        data-formula-b-kind
                        value={bIsField ? 'field' : 'number'}
                        onChange={(e) => update({ b: e.target.value === 'field' ? `field:${numeric[0]?.key ?? ''}` : '20' })}
                        style={fieldInputStyle}
                    >
                        <option value="number">{t('editor.formula.constant')}</option>
                        <option value="field">{t('editor.formula.otherField')}</option>
                    </select>
                </div>}
            </div>
            {!hasB ? null : bIsField ? (
                <>
                    <label style={fieldLabelStyle}>{t('editor.formula.secondField')}</label>
                    <select data-formula-b value={model.b.slice(6)} onChange={(e) => update({ b: `field:${e.target.value}` })} style={{ ...fieldInputStyle, marginBottom: '10px' }}>
                        <CatalogOptions fields={numeric} xmlDoc={xmlDoc} />
                    </select>
                </>
            ) : (
                <div style={{ marginBottom: '10px' }}>
                    <label style={fieldLabelStyle}>{model.op === 'percent' ? t('editor.formula.percent') : t('editor.formula.number')}</label>
                    <input data-formula-b type="text" inputMode="decimal" value={model.b} onChange={(e) => update({ b: e.target.value })} style={fieldInputStyle} />
                </div>
            )}
            <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }}>
                <div style={{ width: '90px' }}>
                    <label style={fieldLabelStyle}>{t('editor.formula.decimals')}</label>
                    <input data-formula-decimals type="number" min={0} max={4} value={model.decimals}
                        onChange={(e) => update({ decimals: Math.min(4, Math.max(0, Number(e.target.value) || 0)) })} style={fieldInputStyle} />
                </div>
                <div style={{ flex: 1 }}>
                    <label style={fieldLabelStyle}>{t('editor.panel.currency')}</label>
                    <select
                        data-formula-currency
                        value={model.currency || 'none'}
                        onChange={(e) => update({ currency: e.target.value as CurrencyDisplay })}
                        style={fieldInputStyle}
                    >
                        <option value="symbol">{t('editor.panel.currencySymbol')}</option>
                        <option value="code">{t('editor.panel.currencyCode')}</option>
                        <option value="none">{t('editor.panel.currencyNone')}</option>
                    </select>
                </div>
            </div>
            <FieldText label={t('editor.formula.suffix')} currentValue={model.suffix} placeholder={t('editor.formula.suffixPlaceholder')} onChange={(v) => update({ suffix: v })} />
            <div style={{ fontSize: '10px', color: '#6b7690', margin: '-4px 0 10px', lineHeight: 1.4 }}>{t('editor.panel.currencyNote')}</div>
            {sums && (
                <div data-formula-sum-note style={{ marginBottom: '8px', fontSize: '11px', lineHeight: 1.45, color: productOfSums ? '#c2410c' : '#2563eb' }}>
                    {productOfSums ? t('editor.formula.sumProduct') : t('editor.formula.sumNote')}
                </div>
            )}
            <div data-formula-result style={{ padding: '8px 10px', background: '#f7f8ff', border: '1px dashed #D9DEF0', borderRadius: '4px', fontSize: '12px', color: '#1e293b', marginBottom: '10px' }}>
                {inLine ? t('editor.formula.resultLine') : t('editor.formula.result')}: <b>{result || '—'}</b>
            </div>
            <label style={fieldLabelStyle}>{t('editor.formula.exportField')}</label>
            <select
                data-formula-export
                value={model.exportField || ''}
                onChange={(e) => update({ exportField: e.target.value })}
                style={{ ...fieldInputStyle, marginBottom: '6px' }}
            >
                <option value="">{t('editor.formula.exportNone')}</option>
                <CatalogOptions fields={catalog} xmlDoc={xmlDoc} />
            </select>
            <div style={{ fontSize: '10px', color: '#6b7690', marginBottom: '4px', lineHeight: 1.45 }}>
                {t('editor.formula.exportHint')}
            </div>
        </div>
    );
};

/** Grafik değerine uygulanan işlem (formül nesnesindeki işlemlerle aynı). */
const ChartFormula: React.FC<{
    op: FormulaOp;
    b: string;
    fields: CatalogField[];
    xmlDoc: Document | null;
    compact?: boolean;
    onChange: (patch: { op?: FormulaOp; b?: string }) => void;
}> = ({ op, b, fields, xmlDoc, compact, onChange }) => {
    const { t } = useLocaleT();
    const bIsField = b.startsWith('field:');
    const label = (text: string) => (compact ? null : <label style={fieldLabelStyle}>{text}</label>);
    return (
        <div data-chart-formula style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: compact ? 0 : '10px' }}>
            <div style={{ flex: '1 1 45%', minWidth: 0 }}>
                {label(t('editor.chart.formula'))}
                <select data-chart-op value={op} title={t('editor.chart.formula')} onChange={(e) => onChange({ op: e.target.value as FormulaOp })} style={fieldInputStyle}>
                    {FORMULA_OPS.map(o => <option key={o.id} value={o.id}>{o.symbol ? `${o.symbol} (${t(`editor.formula.ops.${o.id}`)})` : t(`editor.formula.ops.${o.id}`)}</option>)}
                </select>
            </div>
            {op !== 'none' && (
                <div style={{ flex: '1 1 45%', minWidth: 0 }}>
                    {label(t('editor.formula.bKind'))}
                    <select
                        data-chart-b-kind
                        value={bIsField ? 'field' : 'number'}
                        title={t('editor.formula.bKind')}
                        onChange={(e) => onChange({ b: e.target.value === 'field' ? `field:${fields[0]?.key ?? ''}` : '20' })}
                        style={fieldInputStyle}
                    >
                        <option value="number">{t('editor.formula.constant')}</option>
                        <option value="field">{t('editor.formula.otherField')}</option>
                    </select>
                </div>
            )}
            {op !== 'none' && (
                <div style={{ flex: '1 1 100%', minWidth: 0 }}>
                    {label(bIsField ? t('editor.formula.secondField') : op === 'percent' ? t('editor.formula.percent') : t('editor.formula.number'))}
                    {bIsField ? (
                        <select data-chart-b value={b.slice(6)} onChange={(e) => onChange({ b: `field:${e.target.value}` })} style={fieldInputStyle}>
                            <CatalogOptions fields={fields} xmlDoc={xmlDoc} />
                        </select>
                    ) : (
                        <input data-chart-b type="text" inputMode="decimal" value={b}
                            placeholder={op === 'percent' ? t('editor.formula.percent') : t('editor.formula.number')}
                            onChange={(e) => onChange({ b: e.target.value })} style={fieldInputStyle} />
                    )}
                </div>
            )}
        </div>
    );
};

/** Barkod objesi: tür, değer alanı, boyut. */
const BarcodeEditor: React.FC<{
    el: HTMLElement;
    catalog: CatalogField[];
    xmlDoc: Document | null;
    inLine: boolean;
    onChange: (m: BarcodeModel) => void;
}> = ({ el, catalog, xmlDoc, inLine, onChange }) => {
    const { t } = useLocaleT();
    const [model, setModel] = useState<BarcodeModel>(() => readBarcode(el));
    const modelRef = useRef(model);
    const sample = useMemo(() => {
        const f = catalog.find(x => x.key === model.field);
        if (!f || !xmlDoc) return '';
        try { return evaluateField(xmlDoc, f); } catch { return ''; }
    }, [catalog, model.field, xmlDoc]);
    const update = (patch: Partial<BarcodeModel>) => {
        const next = { ...modelRef.current, ...patch };
        modelRef.current = next;
        setModel(next);
        onChange(next);
    };
    return (
        <div data-barcode-editor>
            {inLine && (
                <div data-barcode-inline-note style={{ marginBottom: '10px', fontSize: '11px', lineHeight: 1.45, color: '#2563eb' }}>
                    {t('editor.barcode.inlineNote')}
                </div>
            )}
            <label style={fieldLabelStyle}>{t('editor.barcode.format')}</label>
            <select
                data-barcode-format
                value={model.format}
                onChange={(e) => update({ format: e.target.value as BarcodeModel['format'] })}
                style={{ ...fieldInputStyle, marginBottom: '10px' }}
            >
                {BARCODE_FORMATS.map(f => (
                    <option key={f} value={f}>{t(`editor.barcode.formats.${f}`)}</option>
                ))}
            </select>
            <label style={fieldLabelStyle}>{t('editor.barcode.field')}</label>
            <select
                data-barcode-field
                value={model.field}
                onChange={(e) => update({ field: e.target.value })}
                style={{ ...fieldInputStyle, marginBottom: '4px' }}
            >
                <CatalogOptions fields={catalog} xmlDoc={xmlDoc} />
            </select>
            <div data-barcode-sample style={{ fontSize: '10px', lineHeight: 1.4, marginBottom: '10px', color: sample ? '#64748b' : '#b45309' }}>
                {sample
                    ? t('editor.barcode.sample', { value: sample.length > 80 ? `${sample.slice(0, 77)}…` : sample })
                    : t('editor.barcode.emptySample')}
            </div>
            <label style={{ ...fieldLabelStyle, display: 'flex', alignItems: 'center', gap: 8, textTransform: 'none', letterSpacing: 0, fontSize: '12px', fontWeight: 600, color: '#334155' }}>
                <input
                    type="checkbox"
                    data-barcode-displayvalue
                    checked={model.displayValue}
                    onChange={(e) => update({ displayValue: e.target.checked })}
                />
                {t('editor.barcode.displayValue')}
            </label>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <div style={{ flex: 1 }}>
                    <label style={fieldLabelStyle}>{t('editor.barcode.height')}</label>
                    <input
                        type="number"
                        data-barcode-height
                        min={BARCODE_HEIGHT_MIN}
                        max={BARCODE_HEIGHT_MAX}
                        value={model.height}
                        onChange={(e) => update({ height: Number(e.target.value) || 40 })}
                        style={fieldInputStyle}
                    />
                </div>
                <div style={{ flex: 1 }}>
                    <label style={fieldLabelStyle}>{t('editor.barcode.moduleWidth')}</label>
                    <input
                        type="number"
                        data-barcode-width
                        min={0.6}
                        max={4}
                        step={0.1}
                        value={model.moduleWidth}
                        onChange={(e) => update({ moduleWidth: Number(e.target.value) || 1.4 })}
                        style={fieldInputStyle}
                    />
                </div>
            </div>
        </div>
    );
};

/** Grafik objesi: tür, veri kaynağı (belge satırları / elle satırlar), renkler ve gösterim. */
const ChartEditor: React.FC<{
    el: HTMLElement;
    id: string;
    catalog: CatalogField[];
    xmlDoc: Document | null;
    inLine: boolean;
    docLang: DocLanguage;
    onChange: (m: ChartModel, previewHtml: string) => void;
}> = ({ el, id, catalog, xmlDoc, inLine, docLang, onChange }) => {
    const { t } = useLocaleT();
    const [model, setModel] = useState<ChartModel>(() => readChart(el));
    const [colorsKey, setColorsKey] = useState(0);
    const numeric = useMemo(() => catalog.filter(isNumericField), [catalog]);
    const lineNums = useMemo(() => numeric.filter(isLineField), [numeric]);
    const valueField = catalog.find(f => f.key === model.value);
    const root = valueField ? lineRootXPath(valueField) : null;
    const lineLabels = useMemo(() => catalog.filter(f => isLineField(f) && lineRootXPath(f) === root), [catalog, root]);
    const formulaFields = useMemo(() => numeric.filter(f => !isLineField(f) || lineRootXPath(f) === root), [numeric, root]);
    const bField = model.b.startsWith('field:') ? catalog.find(f => f.key === model.b.slice(6)) : undefined;
    const perLineList = model.op !== 'none' && model.op !== 'add' && model.op !== 'sub' && !!bField && isLineField(bField);
    const render = (m: ChartModel) => renderChartHtml(id, m, catalog, inLine, xmlDoc, docLang);
    const html = useMemo(() => renderChartHtml(id, model, catalog, inLine, xmlDoc, docLang), [id, model, catalog, inLine, xmlDoc, docLang]);
    const modelRef = useRef(model);
    const update = (patch: Partial<ChartModel>) => {
        const next = { ...modelRef.current, ...patch };
        modelRef.current = next;
        setModel(next);
        onChange(next, render(next));
    };
    const setRow = (i: number, patch: Partial<ChartModel['rows'][number]>) =>
        update({ rows: modelRef.current.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
    const byLines = inLine || model.source === 'lines';
    const half: React.CSSProperties = { flex: 1, minWidth: 0 };
    const pick = (active: boolean): React.CSSProperties => ({
        flex: 1, padding: '6px 4px', borderRadius: '4px', cursor: 'pointer', fontSize: '11px', fontWeight: 700, fontFamily: 'inherit',
        background: active ? 'rgba(94, 234, 212, 0.16)' : '#f3f5ff', color: active ? '#0d9488' : '#5b6680',
        border: `1px solid ${active ? '#0d9488' : '#D9DEF0'}`,
    });
    return (
        <div data-chart-editor>
            {inLine ? (
                <div data-chart-inline-note style={{ marginBottom: '10px', fontSize: '11px', lineHeight: 1.45, color: '#2563eb' }}>{t('editor.chart.inlineNote')}</div>
            ) : (
                <>
                    <label style={fieldLabelStyle}>{t('editor.chart.type')}</label>
                    <div style={{ display: 'flex', gap: '4px', marginBottom: '10px' }}>
                        {CHART_TYPES.map(type => (
                            <button key={type} type="button" data-chart-type={type} onClick={() => update({ type })} style={pick(model.type === type)}>
                                {t(`editor.chart.types.${type}`)}
                            </button>
                        ))}
                    </div>
                    <label style={fieldLabelStyle}>{t('editor.chart.source')}</label>
                    <select data-chart-source value={model.source} onChange={(e) => update({ source: e.target.value as ChartModel['source'] })} style={{ ...fieldInputStyle, marginBottom: '10px' }}>
                        {CHART_SOURCES.map(s => <option key={s} value={s}>{t(`editor.chart.sources.${s}`)}</option>)}
                    </select>
                </>
            )}
            {byLines ? (
                <>
                    <label style={fieldLabelStyle}>{t('editor.chart.value')}</label>
                    <select data-chart-value value={model.value} onChange={(e) => update({ value: e.target.value })} style={{ ...fieldInputStyle, marginBottom: '10px' }}>
                        <CatalogOptions fields={lineNums} xmlDoc={xmlDoc} />
                    </select>
                    <ChartFormula op={model.op} b={model.b} fields={formulaFields} xmlDoc={xmlDoc} onChange={update} />
                    {perLineList && (
                        <div data-chart-formula-note style={{ marginTop: '-4px', marginBottom: '10px', fontSize: '11px', lineHeight: 1.45, color: '#2563eb' }}>{t('editor.chart.formulaNote')}</div>
                    )}
                    {!inLine && (
                        <>
                            <label style={fieldLabelStyle}>{t('editor.chart.label')}</label>
                            <select data-chart-label value={model.label} onChange={(e) => update({ label: e.target.value })} style={{ ...fieldInputStyle, marginBottom: '10px' }}>
                                <option value="">{t('editor.chart.labelNone')}</option>
                                <CatalogOptions fields={lineLabels} xmlDoc={xmlDoc} />
                            </select>
                        </>
                    )}
                </>
            ) : (
                <div data-chart-rows style={{ marginBottom: '10px' }}>
                    <label style={fieldLabelStyle}>{t('editor.chart.rows')}</label>
                    {model.rows.map((r, i) => {
                        const isField = r.value.startsWith('field:');
                        return (
                            <div key={i} data-chart-row={i} style={{ padding: '6px', marginBottom: '6px', border: '1px solid #D9DEF0', borderRadius: '4px' }}>
                                <div style={{ display: 'flex', gap: '4px', marginBottom: '4px' }}>
                                    <input data-chart-row-label type="text" value={r.label} placeholder={t('editor.chart.rowLabel')} onChange={(e) => setRow(i, { label: e.target.value })} style={{ ...fieldInputStyle, flex: 1 }} />
                                    <button type="button" data-chart-row-remove title={t('editor.chart.remove')} onClick={() => update({ rows: model.rows.filter((_, j) => j !== i) })}
                                        style={{ ...fieldInputStyle, width: '30px', flex: 'none', cursor: 'pointer', color: '#dc2626', padding: 0 }}>×</button>
                                </div>
                                <div style={{ display: 'flex', gap: '4px' }}>
                                    <select
                                        data-chart-row-value
                                        value={isField ? r.value.slice(6) : '#'}
                                        onChange={(e) => {
                                            const key = e.target.value;
                                            const f = catalog.find(x => x.key === key);
                                            setRow(i, key === '#' ? { value: '0' } : { value: `field:${key}`, label: r.label || f?.label || '' });
                                        }}
                                        style={{ ...fieldInputStyle, flex: 1 }}
                                    >
                                        <option value="#">{t('editor.chart.constant')}</option>
                                        <CatalogOptions fields={numeric} xmlDoc={xmlDoc} />
                                    </select>
                                    {!isField && (
                                        <input data-chart-row-number type="text" inputMode="decimal" value={r.value} onChange={(e) => setRow(i, { value: e.target.value })} style={{ ...fieldInputStyle, width: '80px', flex: 'none' }} />
                                    )}
                                </div>
                                {isField && (
                                    <div style={{ marginTop: '4px' }}>
                                        <ChartFormula compact op={r.op ?? 'none'} b={r.b ?? '20'} fields={numeric} xmlDoc={xmlDoc} onChange={(p) => setRow(i, p)} />
                                    </div>
                                )}
                            </div>
                        );
                    })}
                    <button type="button" data-chart-row-add onClick={() => update({ rows: [...model.rows, { label: '', value: `field:${numeric[0]?.key ?? ''}` }] })}
                        style={{ ...fieldInputStyle, cursor: 'pointer', color: '#0d9488', fontFamily: 'inherit', fontWeight: 700 }}>
                        + {t('editor.chart.addRow')}
                    </button>
                </div>
            )}
            {!inLine && <FieldText label={t('editor.chart.title')} currentValue={model.title} placeholder={t('editor.chart.titlePlaceholder')} onChange={(v) => update({ title: v })} />}
            {inLine && (
                <div data-chart-bar-style>
                    <div key={colorsKey} style={{ display: 'flex', gap: '6px' }}>
                        <div style={half}>
                            <FieldColor label={t('editor.chart.color1')} currentValue={model.c1} placeholder={t('editor.chart.colorAuto')} onChange={(v) => update({ c1: v === 'transparent' ? '' : v })} />
                        </div>
                        <div style={half}>
                            <FieldColor label={t('editor.chart.color2')} currentValue={model.c2} placeholder={t('editor.chart.colorAuto')} onChange={(v) => update({ c2: v === 'transparent' ? '' : v })} />
                        </div>
                    </div>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'flex-start' }}>
                        <div style={half}>
                            <FieldColor label={t('editor.chart.track')} currentValue={model.track} placeholder={t('editor.panel.transparent')} onChange={(v) => update({ track: v })} />
                        </div>
                        <div style={{ width: '80px', marginBottom: '10px' }}>
                            <label style={fieldLabelStyle}>{t('editor.chart.barHeight')}</label>
                            <input data-chart-height type="number" min={BAR_HEIGHT_MIN} max={BAR_HEIGHT_MAX} value={model.height}
                                onChange={(e) => update({ height: Math.min(BAR_HEIGHT_MAX, Math.max(BAR_HEIGHT_MIN, Number(e.target.value) || BAR_HEIGHT_MIN)) })} style={fieldInputStyle} />
                        </div>
                    </div>
                </div>
            )}
            <label style={fieldLabelStyle}>{t('editor.chart.palette')}</label>
            <div style={{ display: 'flex', gap: '4px', marginBottom: '10px', flexWrap: 'wrap' }}>
                {(Object.keys(CHART_PALETTES) as ChartPalette[]).map(p => (
                    <button key={p} type="button" data-chart-palette={p} title={t(`editor.chart.palettes.${p}`)} onClick={() => {
                        if (!inLine) { update({ palette: p }); return; }
                        update({ palette: p, c1: CHART_PALETTES[p][0], c2: CHART_PALETTES[p][1] });
                        setColorsKey(k => k + 1);
                    }}
                        style={{ display: 'flex', gap: '2px', padding: '4px', borderRadius: '5px', cursor: 'pointer', background: '#f3f5ff', border: `1px solid ${model.palette === p ? '#0d9488' : '#D9DEF0'}` }}>
                        {CHART_PALETTES[p].slice(0, 4).map(c => <span key={c} style={{ width: '10px', height: '14px', borderRadius: '2px', background: c }} />)}
                    </button>
                ))}
            </div>
            <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }}>
                <div style={half}>
                    <label style={fieldLabelStyle}>{t('editor.chart.show')}</label>
                    <select data-chart-show value={model.show} onChange={(e) => update({ show: e.target.value as ChartModel['show'] })} style={fieldInputStyle}>
                        {CHART_SHOWS.map(s => <option key={s} value={s}>{t(`editor.chart.shows.${s}`)}</option>)}
                    </select>
                </div>
                <div style={{ width: '80px' }}>
                    <label style={fieldLabelStyle}>{t('editor.formula.decimals')}</label>
                    <input data-chart-decimals type="number" min={0} max={4} value={model.decimals}
                        onChange={(e) => update({ decimals: Math.min(4, Math.max(0, Number(e.target.value) || 0)) })} style={fieldInputStyle} />
                </div>
            </div>
            {!inLine && model.source === 'lines' && (
                <div style={{ display: 'flex', gap: '6px', marginBottom: '10px', alignItems: 'flex-end' }}>
                    <label style={{ ...half, display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: model.type === 'donut' ? '#6b7690' : '#334155', cursor: 'pointer' }}>
                        <input data-chart-sort type="checkbox" checked={model.sort && model.type !== 'donut'} disabled={model.type === 'donut'} onChange={(e) => update({ sort: e.target.checked })} />
                        {t('editor.chart.sort')}
                    </label>
                    <div style={{ width: '80px' }}>
                        <label style={fieldLabelStyle}>{t('editor.chart.limit')}</label>
                        <input data-chart-limit type="number" min={1} max={20} value={model.limit}
                            onChange={(e) => update({ limit: Math.min(20, Math.max(1, Number(e.target.value) || 1)) })} style={fieldInputStyle} />
                    </div>
                </div>
            )}
            <label style={fieldLabelStyle}>{t('editor.chart.preview')}</label>
            <div data-chart-preview style={{ padding: '12px', background: '#ffffff', borderRadius: '8px', color: '#0f172a', fontFamily: 'Inter, system-ui, sans-serif', overflow: 'hidden' }}>
                {html ? <div dangerouslySetInnerHTML={{ __html: html }} /> : <span style={{ fontSize: '11px', color: '#6b7690' }}>{t('editor.chart.empty')}</span>}
            </div>
        </div>
    );
};

/** Veri alanının değerini işleme: birden çok satırdan seçme ve değerin bir kısmını alma. */
const FieldTransformEditor: React.FC<{
    el: HTMLElement;
    catalog: CatalogField[];
    xmlDoc: Document | null;
    docLang: DocLanguage;
    onChange: (tx: FieldTransform) => void;
}> = ({ el, catalog, xmlDoc, docLang, onChange }) => {
    const { t } = useLocaleT();
    const [tx, setTx] = useState<FieldTransform>(() => readFieldTransform(el));
    const update = (patch: Partial<FieldTransform>) => {
        const next = { ...tx, ...patch };
        setTx(next);
        onChange(next);
    };
    const field = catalog.find(f => f.key === el.getAttribute('data-field'));
    const result = field ? evaluateFieldTransform(xmlDoc, field, tx, docLang) : '';
    const input = (key: 'a' | 'b' | 'filterText', label: string, numeric = false, placeholder?: string) => (
        <div style={{ flex: 1, minWidth: 0 }}>
            <label style={fieldLabelStyle}>{label}</label>
            <input
                data-tx-input={key}
                type={numeric ? 'number' : 'text'}
                min={numeric ? 1 : undefined}
                value={tx[key]}
                placeholder={placeholder}
                onChange={(e) => update({ [key]: e.target.value })}
                style={fieldInputStyle}
            />
        </div>
    );
    return (
        <div data-field-transform>
            <label style={fieldLabelStyle}>{t('editor.fieldTx.filter')}</label>
            <select data-tx-filter value={tx.filter} onChange={(e) => update({ filter: e.target.value as FieldTransform['filter'] })} style={{ ...fieldInputStyle, marginBottom: '6px' }}>
                {FIELD_FILTERS.map(id => <option key={id} value={id}>{t(`editor.fieldTx.filters.${id}`)}</option>)}
            </select>
            {tx.filter !== 'none' && <div style={{ display: 'flex', marginBottom: '10px' }}>{input('filterText', '', false, t('editor.fieldTx.filterPlaceholder'))}</div>}
            {tx.filter === 'none' && <div style={{ height: '4px' }} />}
            <label style={fieldLabelStyle}>{t('editor.fieldTx.extract')}</label>
            <select data-tx-extract value={tx.extract} onChange={(e) => update({ extract: e.target.value as FieldTransform['extract'], a: '', b: '' })} style={{ ...fieldInputStyle, marginBottom: '10px' }}>
                {FIELD_EXTRACTS.map(id => <option key={id} value={id}>{t(`editor.fieldTx.extracts.${id}`)}</option>)}
            </select>
            {tx.extract !== 'all' && (
                <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }}>
                    {(tx.extract === 'first' || tx.extract === 'last') && input('a', t('editor.fieldTx.count'), true)}
                    {tx.extract === 'sub' && <>{input('a', t('editor.fieldTx.start'), true)}{input('b', t('editor.fieldTx.length'), true)}</>}
                    {(tx.extract === 'before' || tx.extract === 'after') && input('a', t('editor.fieldTx.separator'), false, ':')}
                    {tx.extract === 'between' && <>{input('a', t('editor.fieldTx.startMarker'))}{input('b', t('editor.fieldTx.endMarker'))}</>}
                </div>
            )}
            <div style={{ display: 'flex', gap: '6px', marginBottom: '10px', alignItems: 'flex-end' }}>
                <label style={{ ...fieldLabelStyle, flex: 1, display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', marginBottom: 0, paddingBottom: '8px' }}>
                    <input data-tx-trim type="checkbox" checked={tx.trim} onChange={(e) => update({ trim: e.target.checked })} />
                    {t('editor.fieldTx.trim')}
                </label>
                <div style={{ flex: 1 }}>
                    <label style={fieldLabelStyle}>{t('editor.fieldTx.case')}</label>
                    <select data-tx-case value={tx.case} onChange={(e) => update({ case: e.target.value as FieldTransform['case'] })} style={fieldInputStyle}>
                        {FIELD_CASES.map(id => <option key={id} value={id}>{t(`editor.fieldTx.cases.${id}`)}</option>)}
                    </select>
                </div>
            </div>
            <div data-tx-result style={{ padding: '8px 10px', background: '#f7f8ff', border: '1px dashed #D9DEF0', borderRadius: '4px', fontSize: '12px', color: '#1e293b', marginBottom: '8px', wordBreak: 'break-word' }}>
                {t('editor.fieldTx.result')}: <b>{result || '—'}</b>
            </div>
        </div>
    );
};

export const XSLTEditor: React.FC<XsltEditorProps> = ({
    initialModuleId = 'fatura',
    initialXslt,
    initialXml,
    docName,
    initialDesignId,
    channel,
    galleryId,
    customUpload = false,
    onWorkChange,
    onShopifyApprove,
    onBack,
}) => {
    const isShopify = channel === 'shopify';
    // Menüler arayüz dilinde (üstteki dil seçici); tasarıma eklenen objeler belge dilinde.
    const { t, locale } = useLocaleT();
    const docTitle = docName || t('editor.save.defaultName');
    // ------------------------------------------------------------------------
    // State
    // ------------------------------------------------------------------------
    const [moduleId] = useState<string>(initialModuleId);
    const [xsltContent, setXsltContent] = useState<string>('');
    const [revisionNotice, setRevisionNotice] = useState<{ kind: 'applied' | 'review'; text: string } | null>(null);
    const [xmlContent, setXmlContent] = useState<string>(initialXml || SAMPLE_XML);
    const [activeTab] = useState<'xslt' | 'xml'>('xslt');
    const [previewHtml, setPreviewHtml] = useState<string>('');
    const [previewError, setPreviewError] = useState<string | null>(null);
    /** Önizlemede tek kalem gösterimi: XML’deki toplam / gösterilen. */
    const [previewLineLimit, setPreviewLineLimit] = useState<{ total: number; kept: number } | null>(null);
    // Sprint 11 Aşama 2 (2026-10-03) — Zoom default 1.00 (önceki 0.60).
    // Selim'in test ekranında scaledHeight = scrollHeight × 0.60 = 600px, container
    // ~640px → sığıyor → scroll YOK → alt içerik kesik (HESAP BİLGİLERİMİZ,
    // dipnot metni görünmüyor). Zoom 1.0 = scaledHeight = scrollHeight = container'dan
    // büyük → native scroll tetiklenir, tüm içerik erişilebilir. Zoom slider ile
    // küçültme hâlâ mümkün (%50-200%).
    const [previewZoom, setPreviewZoom] = useState<number>(1.00);
    const previewZoomRef = useRef<number>(previewZoom);
    previewZoomRef.current = previewZoom;
    // Sprint 10 Aşama 2 (2026-10-03) — iframe içeriğinin doğal yüksekliği (px).
    // iframe onLoad'ta iframe.contentDocument.body.scrollHeight ölçülerek set edilir.
    // scaledHeight = iframeHeight × previewZoom → container overflow doğal tetiklenir.
    const [iframeContentHeight, setIframeContentHeight] = useState<number>(800);
    // Her iframe onLoad'da artar; doküman dinleyicileri yüklenen yeni dokümana bağlanır.
    const [iframeLoadCount, setIframeLoadCount] = useState(0);
    const [renderDurationMs, setRenderDurationMs] = useState<number>(0);
    const [isRendering, setIsRendering] = useState<boolean>(false);
    const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
    const [saveMessage, setSaveMessage] = useState<string>('');

    const iframeRef = useRef<HTMLIFrameElement>(null);
    const previewContainerRef = useRef<HTMLDivElement>(null);
    // Önizleme %100 açılır; resize/re-render sonrası otomatik sığdırma yalnızca
    // "Fit" ile açıldığında yapılır, +/- ile elle zoom tekrar kapatır.
    const autoFitRef = useRef<boolean>(false);
    const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
    // Sprint 8 Aşama 2 — Monaco API instance (provider kayıt + marker set için)
    const monacoRef = useRef<typeof import('monaco-editor') | null>(null);
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Sprint 14 Aşama 2 + Sprint 15 Aşama 1 — Property panel state (sağ drawer).
    // Discriminated union: source 'xslt' ise XSLT binding, source 'preview' ise
    // preview HTML element. Drawer source'a göre farklı form render eder.
    // - xslt: xpath/text/attribute inline edit (Sprint 14 Aşama 2)
    // - preview: tip-spesifik stil özellikleri (Sprint 15 Aşama 1)
    // Seçim: binding (sol panel / binding'li önizleme öğesi) ve/veya önizleme
    // öğesi. locator, iframe yeniden render edildiğinde öğeyi yeni dokümanda
    // tekrar bulmak ve XSLT kaynağındaki etiketi çözmek için kullanılır.
    type PreviewLocator =
        | { kind: 'bind'; index: number }
        | { kind: 'img'; src: string; ordinal: number }
        | { kind: 'obj'; id: string }
        | { kind: 'el'; ordinal: number; nth: number };
    type SelectedObject = {
        id: number;
        binding: XsltBinding | null;
        element: HTMLElement | null;
        locator: PreviewLocator | null;
    } | null;
    const [selectedObject, setSelectedObject] = useState<SelectedObject>(null);
    /** Ctrl/Cmd+tık ile biriken seçimler (hizalama / toplu taşıma). */
    const [multiLocators, setMultiLocators] = useState<PreviewLocator[]>([]);
    const multiLocatorsRef = useRef(multiLocators);
    multiLocatorsRef.current = multiLocators;
    const [movingMulti, setMovingMulti] = useState<PreviewLocator[] | null>(null);
    const movingMultiRef = useRef(movingMulti);
    movingMultiRef.current = movingMulti;
    type RowSlot = { id: number; kind: 'text' | 'field'; text: string; fieldKey: string };
    const [rowComposerOpen, setRowComposerOpen] = useState(false);
    const rowComposerOpenRef = useRef(false);
    rowComposerOpenRef.current = rowComposerOpen;
    const rowSlotIdRef = useRef(2);
    const emptyRowSlots = useCallback((): RowSlot[] => {
        rowSlotIdRef.current = 2;
        return [
            { id: 1, kind: 'text', text: '', fieldKey: '' },
            { id: 2, kind: 'field', text: '', fieldKey: '' },
        ];
    }, []);
    const [rowSlots, setRowSlots] = useState<RowSlot[]>(() => [
        { id: 1, kind: 'text', text: '', fieldKey: '' },
        { id: 2, kind: 'field', text: '', fieldKey: '' },
    ]);
    const rowSlotsRef = useRef(rowSlots);
    rowSlotsRef.current = rowSlots;
    const selectionIdRef = useRef(0);
    const sameLocator = useCallback((a: PreviewLocator, b: PreviewLocator) => {
        if (a.kind !== b.kind) return false;
        if (a.kind === 'bind' && b.kind === 'bind') return a.index === b.index;
        if (a.kind === 'obj' && b.kind === 'obj') return a.id === b.id;
        if (a.kind === 'el' && b.kind === 'el') return a.ordinal === b.ordinal && a.nth === b.nth;
        if (a.kind === 'img' && b.kind === 'img') return a.src === b.src && a.ordinal === b.ordinal;
        return false;
    }, []);
    const pendingStyleRef = useRef<Record<string, string>>({});
    const pendingAttrRef = useRef<Record<string, string>>({});
    const pendingContentRef = useRef<string | null>(null);
    /** Panelden verilen text-align tablonun hücrelerine de yayılsın mı (th varsayılanı ortalı). */
    const pendingCellAlignRef = useRef(false);
    // Ekle panelinden eklenen obje, yeni önizleme yüklenince seçilir.
    const pendingSelectRef = useRef<PreviewLocator | null>(null);
    // Tıklayarak eklemede konum; 'end' gövdenin sonu, diğerleri seçili öğeye göre.
    const [insertMode, setInsertMode] = useState<'end' | InsertPosition>('after');
    // Taşıma modu: seçili obje / veri alanı, önizlemede tıklanan hedefe taşınır.
    const [moving, setMoving] = useState<PreviewLocator | null>(null);
    const movingRef = useRef<PreviewLocator | null>(null);
    movingRef.current = moving;
    /** Soldan seçilen alan ya da pay çubuğu: sayfada tıklanan yere eklenir. */
    const [placing, setPlacing] = useState<PlacingItem | null>(null);
    const placingRef = useRef<PlacingItem | null>(null);
    placingRef.current = placing;
    // Taşınan veri alanı yeni önizlemede kaynak aralığındaki sırasıyla yeniden seçilir.
    const pendingBindRangeRef = useRef<{ start: number; end: number; nth: number } | null>(null);
    /** Önizlemede sürükleme bitince Konum alanlarını yeniden okutmak için. */
    const [positionRev, setPositionRev] = useState(0);
    const suppressClickUntilRef = useRef(0);
    const sourceEditDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const previewScrollRef = useRef<number>(0);
    const pendingPreviewScrollRef = useRef<number | null>(null);
    // Draft state — source'a göre alanlar:
    // - xslt: { value: string; attrName?: string }
    // - preview: Record<string, string> (örn: { 'font-weight': 'bold', color: '#9a3412' })
    const [propertyDraft, setPropertyDraft] = useState<Record<string, string>>({});
    const propertyDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Sprint 14 Aşama 1 — Sol panel XSLT alanları 3-gruplu liste.
    // parseXsltInstrumented Pass 1 (dropdown), Pass 2 (static), Pass 3 (element)
    // binding'lerini kategorize gösterir. Selim'in brief'i: "xslt içindeki
    // tüm alanları özelliklerini gruplayarak kendi başlıkları altında getirelim".
    const [xsltSearch, setXsltSearch] = useState<string>('');
    const [xsltGroupExpanded, setXsltGroupExpanded] = useState<Record<'dropdown' | 'static' | 'element', boolean>>({
        dropdown: true,
        static: true,
        element: true,
    });
    // Sprint 9 Aşama 2c (2026-10-03) — Sol snippet paneli aç/kapat toggle.
    // Sprint 14 Aşama 1: artık 'XSLT Alanları' paneli (snippet gallery kaldırıldı).
    // Kapatılınca preview + editör tüm genişliği kaplar.
    const [snippetPanelOpen, setSnippetPanelOpen] = useState<boolean>(true);
    // Sprint 11 Aşama 6 (2026-10-03) — Preview'de tıklayınca editöre direkt
    // koordinat tabanlı scroll + highlight. data-line + data-column attribute'ları
    // renderAndAnnotateXslt tarafından eklenir (XSLT içindeki GERÇEK pozisyon).
    // XPath arama (Sprint 11.4 + 11.5) tamamen kaldırıldı — %100 doğru sonuç.
    // null değer: henüz tıklama yok
    const [previewSelectedLine, setPreviewSelectedLine] = useState<number | null>(null);
    const [previewSelectedColumn, setPreviewSelectedColumn] = useState<number | null>(null);
    // XSLT bindings listesi (xpath + offset + line + column). previewHtml
    // annotation'ında kullanılır.
    // Sprint 11 Aşama 8 — instrumented XSLT + bindings. parseXsltInstrumented
    // XSLT'e <xsl:comment>BIND_X</xsl:comment> marker ekler, render DOM comment
    // takibi ile %100 binding-text eşleşmesi sağlar.
    const [xsltInstrumented, setXsltInstrumented] = useState<{
        instrumentedXslt: string;
        bindings: import('./utils/xsltRender').XsltBinding[];
    }>({ instrumentedXslt: '', bindings: [] });

    // Sprint 16 Aşama 4 — Render edilen binding index'leri (0-based, bindings
    // array'inde pozisyon). xsl:if koşul false / xsl:choose boş / Pass 3
    // marker eklenmemiş elementler burada OLMAMAZ → sol panel kırmızı
    // gösterir. Hata varsa boş Set → renklendirme yapılmaz (default görünüm).
    const [renderedBindingIndexes, setRenderedBindingIndexes] = useState<Set<number>>(new Set());

    // ------------------------------------------------------------------------
    // Geri al / ileri al — tasarımın tek kaynağı xsltContent olduğundan geçmiş
    // XSLT anlık görüntüleri tutar. Aynı öğede art arda yazılan değişiklikler
    // (aynı editKey, HISTORY_COALESCE_MS içinde) tek adımda birleşir.
    // ------------------------------------------------------------------------
    const historyRef = useRef<{ past: string[]; future: string[]; current: string; key: string | null; at: number }>(
        { past: [], future: [], current: '', key: null, at: 0 }
    );
    /** Bir sonraki xsltContent değişikliğinin birleştirme anahtarı (yazma türü düzenlemeler). */
    const editKeyRef = useRef<string | null>(null);
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
    const syncHistoryState = useCallback(() => {
        const { past, future } = historyRef.current;
        setHistoryState(s => (s.canUndo === past.length > 0 && s.canRedo === future.length > 0
            ? s
            : { canUndo: past.length > 0, canRedo: future.length > 0 }));
    }, []);
    const resetHistory = useCallback((content: string) => {
        historyRef.current = { past: [], future: [], current: content, key: null, at: 0 };
        editKeyRef.current = null;
        syncHistoryState();
    }, [syncHistoryState]);
    const recordHistory = useCallback((next: string) => {
        const h = historyRef.current;
        if (!next || next === h.current) return;
        const key = editKeyRef.current;
        editKeyRef.current = null;
        const now = Date.now();
        if (!h.current) {
            h.current = next;
            return;
        }
        const coalesce = key !== null && key === h.key && now - h.at < HISTORY_COALESCE_MS && h.future.length === 0;
        if (!coalesce) {
            h.past.push(h.current);
            if (h.past.length > HISTORY_LIMIT) h.past.splice(0, h.past.length - HISTORY_LIMIT);
        }
        h.future = [];
        h.current = next;
        h.key = key;
        h.at = now;
        syncHistoryState();
    }, [syncHistoryState]);
    useEffect(() => { recordHistory(xsltContent); }, [xsltContent, recordHistory]);

    // ------------------------------------------------------------------------
    // Mevcut modül tanımı
    // ------------------------------------------------------------------------
    const currentModule = useMemo(
        () => MODULES.find(m => m.id === moduleId) || MODULES[0],
        [moduleId]
    );

    // ------------------------------------------------------------------------
    // Modül değişimi → inline XSLT yükle
    // ------------------------------------------------------------------------
    useEffect(() => {
        let cancelled = false;
        pendingPreviewScrollRef.current = 0;
        setSelectedObject(null);
        setRevisionNotice(null);
        // Önceki belgeye ait bekleyen düzenlemeler yeni belgeye yazılmasın.
        if (sourceEditDebounceRef.current) clearTimeout(sourceEditDebounceRef.current);
        if (propertyDebounceRef.current) clearTimeout(propertyDebounceRef.current);
        sourceEditDebounceRef.current = null;
        propertyDebounceRef.current = null;
        pendingStyleRef.current = {};
        pendingAttrRef.current = {};
        pendingContentRef.current = null;
        pendingCellAlignRef.current = false;
        // Farklı belge yüklenince geri al geçmişi sıfırlanır.
        const load = (content: string) => {
            resetHistory(content);
            setXsltContent(content);
        };
        const run = async () => {
            if (initialXslt && moduleId === initialModuleId) {
                let userXslt = stripFieldGuide(stripLeadingBom(stripTestWatermark(initialXslt)));
                // Anahtarsız taslakta eski onay kilidi kalsın → düzenle+onay engellenmesin
                if (hasLicenseLock(userXslt) && !designKeyOf(userXslt)) {
                    userXslt = stripLicenseLock(userXslt);
                }
                // Kendi yüklenen XSLT: resmi GİB senkronu / bant kayma artıkları yok
                if (customUpload) {
                    userXslt = stripBandRelativeFromXslt(stripBandTranslateYFromXslt(userXslt));
                    if (!cancelled) load(userXslt);
                    return;
                }
                if (designKeyOf(userXslt)) {
                    if (!cancelled) load(userXslt);
                    return;
                }
                const synced = await syncOfficialBaseIfNeeded(userXslt, currentModule.inlineKey, moduleId);
                if (cancelled) return;
                const next = synced.xslt;
                load(refreshObjectContents(next, catalogRef.current, documentLanguage(next, initialXml || SAMPLE_XML)));
                if (synced.kind === 'applied') {
                    setRevisionNotice({ kind: 'applied', text: t('designs.revisionAppliedToast') });
                } else if (synced.kind === 'review') {
                    setRevisionNotice({ kind: 'review', text: synced.summary });
                }
                return;
            }
            // Sprint 9 — Antrepo ise antrepoTemplates'tan al
            if (currentModule.antrepoId) {
                const tmpl = getAntrepoTemplateById(currentModule.antrepoId);
                if (tmpl) {
                    if (!cancelled) {
                        load(stripLeadingBom(tmpl.xslt));
                        console.log(
                            `[XSLTEditor] Module switch → ${currentModule.id} loaded Antrepo ${tmpl.xslt.length} chars`
                        );
                    }
                    return;
                }
                console.warn(`[XSLTEditor] Antrepo template bulunamadı: ${currentModule.antrepoId}`);
                if (!cancelled) load('<!-- Antrepo template bulunamadı -->');
                return;
            }
            // Resmi yayın varsa onu, yoksa paket içi şablonu kullan
            const base = await loadCurrentBaseXslt(currentModule.inlineKey);
            if (cancelled) return;
            if (base) {
                load(base);
                console.log(
                    `[XSLTEditor] Module switch → ${currentModule.id} loaded ${base.length} chars from ${currentModule.inlineKey}`
                );
            } else {
                console.warn(`[XSLTEditor] Inline XSLT yok: ${currentModule.inlineKey}`);
                load('<!-- Bu modül için inline XSLT bulunamadı -->');
            }
        };
        void run();
        return () => { cancelled = true; };
    }, [moduleId, currentModule.antrepoId, currentModule.inlineKey, initialXslt, initialXml, initialModuleId, customUpload, resetHistory, t]);

    // ------------------------------------------------------------------------
    // Canlı preview — 500ms debounce
    // ------------------------------------------------------------------------
    const renderPreview = useCallback(() => {
        setIsRendering(true);
        const start = performance.now();
        try {
            // BOM temizle (xsltRender kendi yapar ama garanti olsun)
            let cleanXslt = xsltContent;
            if (cleanXslt.charCodeAt(0) === 0xFEFF) cleanXslt = cleanXslt.slice(1);
            let cleanXml = xmlContent;
            if (cleanXml.charCodeAt(0) === 0xFEFF) cleanXml = cleanXml.slice(1);

            // Tasarım önizlemesi: çok kalemli XML’de tek satır + satır detayı;
            // TaxTotal / LegalMonetaryTotal aynen kalır → alt toplam bozulmaz.
            const limited = limitXmlLinesForPreview(cleanXml, 1);
            cleanXml = limited.xml;
            const lineInfo = limited.total > limited.kept
                ? { total: limited.total, kept: limited.kept }
                : null;
            setPreviewLineLimit(lineInfo);

            // Sprint 11 Aşama 6 + 8 — koordinatlı annotated render + comment-marker
            // tracking. renderAndAnnotateXslt instrumented XSLT kullanır, her
            // <xsl:comment>BIND_X</xsl:comment> marker'ı sonrasındaki dolu text
            // node'a annotation ekler → %100 doğru binding-text eşleşmesi.
            const result = renderAndAnnotateXslt(
                cleanXml,
                annotateLiteralTags(xsltInstrumented.instrumentedXslt),
                xsltInstrumented.bindings
            );
            // XML kesilse bile XSLT fazla satır basarsa HTML’de gizle; satır aralığı
            // (çizgi ayrımı) ilk satırda min-height ile korunur.
            let previewOut = result.html;
            if (!result.error && previewOut) {
                const collapsed = collapseExtraLineRowsInHtml(previewOut, 1);
                previewOut = collapsed.html;
                if (collapsed.hidden > 0) {
                    setPreviewLineLimit({
                        total: Math.max(lineInfo?.total ?? 0, collapsed.dataRows),
                        kept: 1,
                    });
                }
            }
            // Stil/metin düzenlemesi sonrası yeniden render'da önizleme başa
            // atlamasın — yeni doküman yüklenince bu konuma dönülür.
            if (pendingPreviewScrollRef.current !== null) {
                previewScrollRef.current = pendingPreviewScrollRef.current;
                pendingPreviewScrollRef.current = null;
            } else {
                previewScrollRef.current = iframeRef.current?.contentWindow?.scrollY ?? 0;
            }
            setPreviewHtml(previewOut);
            setPreviewError(result.error);
            setRenderDurationMs(result.durationMs);
            // Sprint 16 Aşama 4 — Render edilen binding index'leri.
            // Hata varsa boş Set (renklendirme yapılmaz, default görünüm).
            setRenderedBindingIndexes(result.renderedBindings ?? new Set());
        } catch (err) {
            setPreviewError((err as Error).message || i18n.t('editor.preview.unknownError'));
            setPreviewHtml('');
            setPreviewLineLimit(null);
            setRenderDurationMs(performance.now() - start);
            setRenderedBindingIndexes(new Set()); // hata → renklendirme YOK
        } finally {
            setIsRendering(false);
        }
    }, [xsltContent, xmlContent, xsltInstrumented]);

    // Debounce trigger
    useEffect(() => {
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(renderPreview, 500);
        return () => {
            if (debounceRef.current) clearTimeout(debounceRef.current);
        };
    }, [renderPreview]);

    // İlk mount → hemen render (debounce yok)
    useEffect(() => {
        renderPreview();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ------------------------------------------------------------------------
    // Hesaptaki tasarım: kaydedilince id, onaylanınca (kredi harcanınca) anahtar
    // alır. Onaylı tasarım kilitlidir: düzenlenemez, yalnızca tekrar indirilir.
    // ------------------------------------------------------------------------
    const flushSourceEditsRef = useRef<() => void>(() => {});
    const persistLiveLayoutToXsltRef = useRef<() => void>(() => {});
    const [design, setDesign] = useState<{ id?: number; key?: string; paid: boolean; paidAt?: string | null; name?: string; taxId?: string | null }>(
        { id: initialDesignId, paid: false }
    );
    const designPaidRef = useRef(design.paid);
    designPaidRef.current = design.paid;
    const [showPayment, setShowPayment] = useState(false);
    useEffect(() => {
        const key = designKeyOf(initialXslt);
        if (!key) return;
        let cancelled = false;
        api.getDesignByKey(key).then(d => {
            if (cancelled || !d) return;
            setDesign({ id: d.id, key: d.design_key ?? key, paid: d.paid, paidAt: d.paid_at, name: d.name, taxId: d.license_tax_id });
            if (d.paid) {
                setSaveStatus('saved');
                setSaveMessage(`🔒 ${i18n.t('editor.save.lockedHint')}`);
            }
        }).catch(err => console.warn('[XSLTEditor] Tasarım anahtarı sorgulanamadı:', err));
        return () => { cancelled = true; };
    }, [initialXslt]);

    // Kayıtlı tasarım id ile açıldıysa (ör. sayfa yenilendi) onay kilidini sunucudan al.
    useEffect(() => {
        if (!initialDesignId) return;
        let cancelled = false;
        api.getDesign(initialDesignId).then((r: { design?: { id: number; design_key?: string | null; paid?: boolean; paid_at?: string | null; name?: string; license_tax_id?: string | null } }) => {
            const d = r?.design;
            if (cancelled || !d) return;
            if (!d.paid) {
                setDesign(prev => ({ ...prev, id: d.id, name: d.name }));
                // Kayıtlı taslakta kalmış lisans kilidi → temizle (yeniden onaylanabilir)
                if (hasLicenseLock(xsltContentRef.current)) {
                    const clean = stripLicenseLock(xsltContentRef.current);
                    if (clean !== xsltContentRef.current) {
                        xsltContentRef.current = clean;
                        setXsltContent(clean);
                    }
                }
                return;
            }
            setDesign({ id: d.id, key: d.design_key ?? undefined, paid: true, paidAt: d.paid_at, name: d.name, taxId: d.license_tax_id });
            setSaveStatus('saved');
            setSaveMessage(`🔒 ${i18n.t('editor.save.lockedHint')}`);
        }).catch(err => console.warn('[XSLTEditor] Tasarım durumu alınamadı:', err));
        return () => { cancelled = true; };
    }, [initialDesignId]);

    useEffect(() => {
        if (!design.id) return;
        void import('../support/realtime').then((m) => m.reportDesign({
            id: design.id!,
            name: design.name || docTitle || `Tasarım #${design.id}`,
            moduleId,
        }));
        return () => { void import('../support/realtime').then((m) => m.reportDesign(null)); };
    }, [design.id, design.name, docTitle, moduleId]);

    useEffect(() => {
        if (!onWorkChange || !xsltContent) return;
        const t = setTimeout(() => onWorkChange({ moduleId, xslt: xsltContent, xml: xmlContent, designId: design.id }), 800);
        return () => clearTimeout(t);
    }, [onWorkChange, moduleId, xsltContent, xmlContent, design.id]);

    // ------------------------------------------------------------------------
    // Save — hesaptaki tasarımı günceller, yoksa yeni taslak oluşturur
    // ------------------------------------------------------------------------
    const handleSave = useCallback(async () => {
        if (design.paid) return;
        flushSourceEditsRef.current();
        // Önizlemedeki güncel konum/ölçüleri XSLT’ye işle — kayıt sonrası kayma olmasın
        persistLiveLayoutToXsltRef.current?.();
        const content = xsltContentRef.current;
        setSaveStatus('saving');
        setSaveMessage(i18n.t('editor.save.saving'));
        try {
            // Shopify: hesap JWT yok — taslak yerel + üst çerçeveye aktarılır; ücret yok
            if (isShopify) {
                const designName = design.name || (window.prompt?.(i18n.t('editor.save.namePrompt'), docTitle) ?? docTitle);
                if (!designName || !String(designName).trim()) {
                    setSaveStatus('idle');
                    setSaveMessage(i18n.t('editor.save.cancelled'));
                    return;
                }
                const localId = design.id && design.id > 0 ? design.id : (galleryId || Date.now());
                setDesign(prev => ({ ...prev, id: localId, name: String(designName).trim() }));
                onWorkChange?.({ moduleId, xslt: content, xml: xmlContent, designId: localId });
                setSaveStatus('saved');
                setSaveMessage(`✅ ${i18n.t('editor.save.savedAs', { name: String(designName).trim() })}`);
                return;
            }
            if (design.id) {
                await api.updateDesign(design.id, { xslt_content: content, xml_content: xmlContent });
                setSaveStatus('saved');
                setSaveMessage(`✅ ${i18n.t('editor.save.saved')}`);
                return;
            }
            const designName = window.prompt?.(i18n.t('editor.save.namePrompt'), docTitle) ?? docTitle;
            if (!designName || !designName.trim()) {
                setSaveStatus('idle');
                setSaveMessage(i18n.t('editor.save.cancelled'));
                return;
            }
            const result = await api.saveDesign({
                name: designName.trim(),
                module_id: moduleId,
                xslt_content: content,
                xml_content: xmlContent,
                custom_content: undefined,
                theme_color: '#1e3a8a',
                sections: {},
                status: 'draft',
            });
            setDesign(prev => ({ ...prev, id: result.design.id, name: result.design.name }));
            setSaveStatus('saved');
            setSaveMessage(`✅ ${i18n.t('editor.save.savedAs', { name: result.design.name })}`);
        } catch (err) {
            setSaveStatus('error');
            setSaveMessage(`⚠ ${i18n.t('editor.save.error', { message: (err as Error).message })}`);
        }
    }, [design.id, design.name, design.paid, docTitle, galleryId, isShopify, moduleId, onWorkChange, xmlContent]);

    /** Kaydedilmemiş tasarım indirilemez / onaylanamaz; kullanıcı Kaydet'e yönlendirilir. */
    const needsSave = !design.paid && !design.id;
    const [saveHint, setSaveHint] = useState(false);
    const requireSaved = useCallback((): boolean => {
        if (!needsSave) return true;
        setSaveStatus('error');
        setSaveMessage(`⚠ ${i18n.t('editor.save.saveFirst')}`);
        setSaveHint(true);
        setTimeout(() => setSaveHint(false), 2400);
        return false;
    }, [needsSave]);

    /** Kayıtlı taslaktaki son hali indirilecek dosyayla aynı olsun diye günceller. */
    const syncSavedDesign = useCallback(async (): Promise<boolean> => {
        if (!design.id || design.paid) return true;
        if (isShopify) {
            persistLiveLayoutToXsltRef.current?.();
            onWorkChange?.({
                moduleId,
                xslt: xsltContentRef.current,
                xml: xmlContent,
                designId: design.id,
            });
            return true;
        }
        try {
            persistLiveLayoutToXsltRef.current?.();
            await api.updateDesign(design.id, { xslt_content: xsltContentRef.current, xml_content: xmlContent });
            return true;
        } catch (err) {
            setSaveStatus('error');
            setSaveMessage(`⚠ ${i18n.t('editor.save.error', { message: (err as Error).message })}`);
            return false;
        }
    }, [design.id, design.paid, isShopify, moduleId, onWorkChange, xmlContent]);

    /**
     * Alt bant (footer) çizgisinin altında duran serbest absolute objeler.
     * Bunlar teslimde akışa çevrilir; yoksa gerçek belgede satır sayısı
     * artınca sabit `top` yüzünden satırların üstüne binerler.
     */
    const footerObjectIds = useCallback((): Set<string> => {
        const ids = new Set<string>();
        const doc = iframeRef.current?.contentDocument;
        if (!doc?.body) return ids;
        const page = pageRootOf(doc) || doc.body;
        const pr = page.getBoundingClientRect();
        if (pr.height <= 0) return ids;
        const edgeY = pr.top + bandLayoutRef.current.detailEnd * pr.height;
        doc.querySelectorAll<HTMLElement>('[data-xslt-obj]').forEach((el) => {
            const id = el.getAttribute('data-xslt-obj');
            if (!id || el.closest('td, th')) return;
            const pos = el.style.position || doc.defaultView?.getComputedStyle(el).position || '';
            if (pos !== 'absolute' && pos !== 'fixed') return;
            if (el.getBoundingClientRect().top >= edgeY - 2) ids.add(id);
        });
        return ids;
    }, []);

    const downloadXslt = useCallback((content: string, suffix = ''): DeliveryReport => {
        const base = (design.name || docTitle).trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '_');
        const fileName = `${base}_${moduleId}${suffix}.xslt`;
        const clean = applyLegacyViewerCompat(stripLeadingBom(content));
        const { content: out, report } = finalizeDelivery(clean, x => withFieldGuide(x, xmlContent, catalogRef.current, design.name || docTitle), footerObjectIds());
        // await sonrası çağrılsa bile yedek banner ile indirilebilir.
        // Normalde tek dosya: alan rehberi çıktının içine gömülü. Ayrı .txt
        // yalnız rehber boyut sınırından gömülemediğinde iner; her indirmede
        // otomatik ikinci dosya tarayıcıda takılıp asıl indirmeyi bozuyordu.
        offerBlobDownload(out, fileName, 'application/xml;charset=utf-8');
        if (report.guideDropped) {
            const catalog = catalogRef.current;
            setTimeout(() => downloadFieldGuide(`${base}_${moduleId}${suffix}`, clean, xmlContent, catalog, design.name || docTitle), 400);
        }
        return report;
    }, [design.name, docTitle, moduleId, xmlContent, footerObjectIds]);

    const [gibReport, setGibReport] = useState<{ report: DeliveryReport; layout: LayoutResult } | null>(null);

    /** İndirme anında önizlemeye göre kolon oranları ve sayfa genişliği düzeltilir. */
    const gibLayout = useCallback((xslt: string): LayoutResult => {
        try {
            return applyGibLayout(xslt, iframeRef.current?.contentDocument);
        } catch (err) {
            console.warn('[gib] düzen denetimi yapılamadı', err);
            return { xslt, rows: 0, responsive: 0 };
        }
    }, []);

    // ------------------------------------------------------------------------
    // Test indirme — ücretsiz, sayfa ortasında TEST filigranı ile
    // ------------------------------------------------------------------------
    const handleTestDownload = useCallback(async () => {
        if (!requireSaved()) return;
        flushSourceEditsRef.current();
        const layout = gibLayout(xsltContentRef.current);
        const marked = addTestWatermark(layout.xslt);
        if (!marked) {
            setSaveStatus('error');
            setSaveMessage(`⚠ ${i18n.t('editor.save.testFailed')}`);
            return;
        }
        if (!(await syncSavedDesign())) return;
        const report = downloadXslt(marked, '_TEST');
        setSaveStatus('saved');
        setSaveMessage(`🧪 ${i18n.t('editor.save.testDone')}`);
        setGibReport({ report, layout });
    }, [downloadXslt, gibLayout, requireSaved, syncSavedDesign]);

    // ------------------------------------------------------------------------
    // Onay — ilk onayda 1 tasarım hakkı; TEST yazısız dosya indirilir.
    // Onaylanmış tasarımın sonraki indirmeleri ücretsizdir.
    // ------------------------------------------------------------------------
    const [approveOpen, setApproveOpen] = useState(false);
    /** Onaylı dosya bu oturumda indirildi: kilit panelinde tekrar "İndir" yerine "Tamam" gösterilir. */
    const [justDownloaded, setJustDownloaded] = useState(false);
    const [lockNoticeClosed, setLockNoticeClosed] = useState(false);
    const handleApprove = useCallback(async (name: string, taxId?: string) => {
        if (!requireSaved()) return;
        flushSourceEditsRef.current();
        setSaveStatus('saving');
        setSaveMessage(i18n.t('editor.save.approving'));
        const layout = design.paid ? { xslt: xsltContentRef.current, rows: 0, responsive: 0 } : gibLayout(xsltContentRef.current);
        try {
            // Shopify: sitede ücret yok — doğrudan Shopify Billing ($49); sayfadan çıkılır
            if (isShopify) {
                persistLiveLayoutToXsltRef.current?.();
                const xslt = stripFieldGuide(stripLeadingBom(stripTestWatermark(layout.xslt)));
                onWorkChange?.({ moduleId, xslt, xml: xmlContent, designId: design.id });
                setSaveMessage(i18n.t('editor.save.shopifyBilling'));
                await onShopifyApprove?.({
                    name,
                    taxId,
                    galleryId,
                    xslt,
                    xml: xmlContent,
                    moduleId,
                });
                setApproveOpen(false);
                return;
            }
            const r = await api.exportDesign({
                design_id: design.id,
                design_key: design.key,
                name,
                module_id: moduleId,
                xslt_content: stripFieldGuide(stripLeadingBom(stripTestWatermark(layout.xslt))),
                xml_content: xmlContent,
                license_tax_id: taxId,
            });
            const out = r.design.xslt_content ?? xsltContentRef.current;
            // Onaylanan tasarım kilitlenir; önceki adımlara geri dönülemez.
            resetHistory(out);
            if (out !== xsltContentRef.current) {
                xsltContentRef.current = out;
                setXsltContent(out);
            }
            if (r.design.xml_content && r.design.xml_content !== xmlContent) setXmlContent(r.design.xml_content);
            setDesign({ id: r.design.id, key: r.design.design_key ?? undefined, paid: true, paidAt: r.design.paid_at, name: r.design.name, taxId: r.design.license_tax_id });
            const report = downloadXslt(out);
            setJustDownloaded(true);
            setApproveOpen(false);
            setSaveStatus('saved');
            const licensed = r.design.license_tax_id ? ` · ${i18n.t('editor.save.licensedFor', { taxId: r.design.license_tax_id })}` : '';
            setSaveMessage(r.charged
                ? `✅ ${i18n.t('editor.save.approved', { licensed, credits: r.credits })}`
                : `✅ ${i18n.t('editor.save.downloadedFree', { licensed })}`);
            setGibReport({ report, layout });
            setSelectedObject(null);
        } catch (err) {
            const e = err as Error & { paymentRequired?: boolean };
            setSaveStatus('error');
            setSaveMessage(`⚠ ${e.message}`);
            if (e.paymentRequired) {
                setApproveOpen(false);
                setShowPayment(true);
            }
            throw e;
        }
    }, [design, galleryId, isShopify, moduleId, xmlContent, downloadXslt, gibLayout, onShopifyApprove, onWorkChange, resetHistory, requireSaved]);

    // ------------------------------------------------------------------------
    // Sprint 14 Aşama 1 — XSLT alanları 3-gruplu liste (snippet gallery kaldırıldı)
    // ------------------------------------------------------------------------
    // xsltInstrumented.bindings'i kind'e göre grupla + arama filtresi uygula.
    // "Tüm Belge Alanları": XML türüne göre katalog, şablonda kullanılıp
    // kullanılmadığı ve örnek verideki değeri.
    const catalog = useMemo(() => buildCatalog(xmlContent, locale), [xmlContent, locale]);
    const catalogRef = useRef(catalog);
    catalogRef.current = catalog;
    // Belge dili sihirbazda seçilen ülkeden gelir (şablonun lang parametresi);
    // eklenen kolon başlıkları vb. bu dilde, menüler arayüz dilinde kalır.
    const docLang = useMemo(() => documentLanguage(xsltContent, xmlContent), [xsltContent, xmlContent]);
    const docLangRef = useRef(docLang);
    docLangRef.current = docLang;
    const docCatalog = useMemo(() => (docLang === locale ? catalog : buildCatalog(xmlContent, docLang)), [catalog, docLang, locale, xmlContent]);
    const docCatalogRef = useRef(docCatalog);
    docCatalogRef.current = docCatalog;
    /**
     * Tasarımdaki veri alanlarının Türkçe adları (katalogla eşleşenler) ve
     * XML'deki adları. İfadedeki her yol ayrı adlandırılır; `$değişken/...`
     * yolları değişkenin select'iyle açılır.
     */
    const bindingInfo = useMemo(() => {
        const lineStarts = [0];
        for (let i = xsltContent.indexOf('\n'); i >= 0; i = xsltContent.indexOf('\n', i + 1)) lineStarts.push(i + 1);
        const contextOf = contextPathResolver(xsltContent);
        const vars = xsltVariables(xsltContent);
        const unique = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];
        return new Map(xsltInstrumented.bindings.map((b): [XsltBinding, { label: string | null; xml: string }] => {
            if ((b.kind || 'dropdown') !== 'dropdown') return [b, { label: null, xml: '' }];
            const offset = (lineStarts[b.line - 1] ?? 0) + Math.max(0, b.column - 1);
            const context = contextOf(offset);
            const paths = xpathPaths(b.xpath).map(p => {
                const r = resolveVariablePath(p, offset, vars, contextOf);
                return { path: r.path, context: r.context ?? context };
            });
            const labels = unique(paths.map(p => bindingLabel(p.path, catalog, p.context)));
            const direct = bindingLabel(b.xpath, catalog, context);
            const label = labels.length ? labels.join(' + ') : direct;
            const xml = unique(paths.map(p => xmlFieldName(p.path, p.context)))
                .filter(n => n !== '.' && !n.startsWith('$'))
                .join(', ');
            return [b, { label, xml }];
        }));
    }, [xsltInstrumented.bindings, catalog, xsltContent]);
    const bindingLabels = useMemo(
        () => new Map([...bindingInfo].map(([b, info]): [XsltBinding, string | null] => [b, info.label])),
        [bindingInfo],
    );
    // Element yapısı (xsl:if / for-each) tasarım yapan kullanıcı için anlamlı
    // olmadığından listelenmez.
    const filteredBindingsByGroup = useMemo(() => {
        const q = xsltSearch.trim().toLocaleLowerCase(locale);
        const groups: { dropdown: XsltBinding[]; static: XsltBinding[] } = { dropdown: [], static: [] };
        for (const b of xsltInstrumented.bindings) {
            const kind = b.kind || 'dropdown';
            if (kind === 'element') continue;
            const info = bindingInfo.get(b);
            if (q && !`${b.xpath} ${info?.label ?? ''} ${info?.xml ?? ''}`.toLocaleLowerCase(locale).includes(q)) continue;
            groups[kind].push(b);
        }
        return groups;
    }, [xsltInstrumented.bindings, xsltSearch, bindingInfo, locale]);
    const xmlDoc = useMemo(() => {
        const doc = new DOMParser().parseFromString(xmlContent.replace(/^\uFEFF/, ''), 'application/xml');
        return doc.getElementsByTagName('parsererror').length ? null : doc;
    }, [xmlContent]);
    const xmlDocRef = useRef(xmlDoc);
    xmlDocRef.current = xmlDoc;
    const catalogStatus = useMemo(() => {
        const names = xsltLocalNameSet(xsltContent);
        return catalog.map(f => ({ f, inXslt: detectInXslt(names, xsltContent, f), value: evaluateField(xmlDoc, f) }));
    }, [catalog, xsltContent, xmlDoc]);
    /** Tüm hazır + manuel XSLT: bant katalog grupları + önizleme üyeliği. */
    const filteredCatalog = useMemo(() => {
        const q = xsltSearch.trim().toLocaleLowerCase(locale);
        const filtered = catalogStatus.filter((s) => (
            !q || `${s.f.label} ${s.f.category} ${s.f.path}`.toLocaleLowerCase(locale).includes(q)
        ));
        return groupCatalogByBand(filtered).map((g) => [g.band, g.items] as const);
    }, [catalogStatus, xsltSearch, locale]);
    const [catalogOpen, setCatalogOpen] = useState<Record<string, boolean>>({});
    // Kendi XSLT’de bantlar açık kalır; yükseklikler sürüklenerek ayarlanır.
    const [bandsVisible, setBandsVisible] = useState(true);
    const bandsVisibleRef = useRef(bandsVisible);
    bandsVisibleRef.current = bandsVisible;
    const bandStorageId = customUpload
        ? 'custom-upload'
        : (initialDesignId ?? (galleryId != null ? `g-${galleryId}` : 'draft'));
    const [bandLayout, setBandLayout] = useState<DesignBandLayout>(() => (
        isBandLayoutAdjusted(bandStorageId) ? loadBandLayout(bandStorageId) : { ...DEFAULT_BAND_LAYOUT }
    ));
    const bandLayoutRef = useRef(bandLayout);
    // Sürükleme sırasında canlı oranları ezme.
    if (!isDesignBandDragging()) bandLayoutRef.current = bandLayout;
    const bandAdjustedRef = useRef(isBandLayoutAdjusted(bandStorageId));
    useEffect(() => {
        const adjusted = isBandLayoutAdjusted(bandStorageId);
        bandAdjustedRef.current = adjusted;
        setBandLayout(adjusted ? loadBandLayout(bandStorageId) : { ...DEFAULT_BAND_LAYOUT });
    }, [bandStorageId]);

    /**
     * Monaco editor'a snippet yapıştır.
     * executeEdits + forceInsertMarkers: ${1:placeholder} cursor otomatik.
     * Editor yoksa no-op (Monaco yüklenene kadar bekle).
     *
     * NOT: forceInsertMarkers Monaco'nun runtime'ında var, public TS type'ında
     * yok. Cast gerekli. Alternatif: editor.action.insertSnippet command'u —
     * ama o runtime'da async, cursor position garanti değil.
     *
     * Sprint 10 Aşama 2c (2026-10-03): snippet eklendikten sonra cursor
     * position → editor.revealPositionInCenter + deltaDecorations (sarı
     * highlight 2s). Kullanıcı snippet'ın nereye eklendiğini görsün.
     */
    const selectedObjectRef = useRef(selectedObject);
    useEffect(() => { selectedObjectRef.current = selectedObject; }, [selectedObject]);
    const bindingsRef = useRef(xsltInstrumented.bindings);
    bindingsRef.current = xsltInstrumented.bindings;
    const xsltContentRef = useRef(xsltContent);
    xsltContentRef.current = xsltContent;

    const bindPlacement = useCallback(
        (xslt: string, index: number) => placementOfBinding(xslt, bindingsRef.current, index),
        [],
    );
    const selectedBindPlacement = useMemo(
        () => (selectedObject?.locator?.kind === 'bind' ? placementOfBinding(xsltContent, xsltInstrumented.bindings, selectedObject.locator.index)
            : selectedObject?.locator?.kind === 'el' ? placementOfElement(xsltContent, selectedObject.locator.ordinal)
            : null),
        [selectedObject, xsltContent, xsltInstrumented.bindings],
    );

    const findPreviewElement = useCallback((locator: PreviewLocator | null): HTMLElement | null => {
        const doc = iframeRef.current?.contentDocument;
        if (!doc || !locator) return null;
        if (locator.kind === 'bind') {
            return doc.querySelector<HTMLElement>(`[data-render-indexes~="${locator.index}"]`);
        }
        if (locator.kind === 'obj') {
            return doc.querySelector<HTMLElement>(`[data-xslt-obj="${CSS.escape(locator.id)}"]`);
        }
        if (locator.kind === 'el') {
            const same = doc.querySelectorAll<HTMLElement>(`[data-xsrc="${locator.ordinal}"]`);
            return same[locator.nth] ?? same[0] ?? null;
        }
        const imgs = Array.from(doc.querySelectorAll('img')).filter(img => img.getAttribute('src') === locator.src);
        return imgs[locator.ordinal] ?? null;
    }, []);

    /** Seçili öğe önizlemede turuncu çerçeveyle işaretlenir; çoklu seçim mor; taşınabilir veri alanı sürükleme imleci alır. */
    useEffect(() => {
        const doc = iframeRef.current?.contentDocument;
        if (!doc) return;
        doc.querySelectorAll('[data-xslt-selected]').forEach(n => n.removeAttribute('data-xslt-selected'));
        doc.querySelectorAll('[data-xslt-multi]').forEach(n => n.removeAttribute('data-xslt-multi'));
        doc.querySelectorAll('[data-xslt-movable]').forEach(n => n.removeAttribute('data-xslt-movable'));
        for (const loc of multiLocators) {
            findPreviewElement(loc)?.setAttribute('data-xslt-multi', '');
        }
        selectedObject?.element?.setAttribute('data-xslt-selected', 'true');
        if (selectedBindPlacement?.movable || selectedBindPlacement?.detach === 'cell') selectedObject?.element?.setAttribute('data-xslt-movable', '');
    }, [selectedObject, selectedBindPlacement, multiLocators, findPreviewElement]);

    const resolveSourceTag = useCallback((xslt: string, locator: PreviewLocator | null): SourceTag | null => {
        if (!locator) return null;
        if (locator.kind === 'img') return findImgTagBySrc(xslt, locator.src, locator.ordinal);
        if (locator.kind === 'obj') return findObjTag(xslt, locator.id);
        if (locator.kind === 'el') return findLiteralTagByOrdinal(xslt, locator.ordinal);
        const bindings = bindingsRef.current;
        const b = bindings[locator.index];
        if (!b) return null;
        const offset = findBindingSourceOffset(xslt, bindings, b);
        return offset === null ? null : findEnclosingLiteralTag(xslt, offset);
    }, []);

    const selectedSourceTagFound = useMemo(
        () => selectedObject?.locator ? resolveSourceTag(xsltContent, selectedObject.locator) !== null : false,
        [selectedObject, xsltContent, resolveSourceTag]
    );

    /**
     * Bekleyen stil / attribute değişikliklerini seçili öğenin XSLT'deki
     * etiketine yazar. Etiket bulunamazsa değişiklik sadece önizlemede kalır.
     */
    const flushSourceEdits = useCallback(() => {
        if (sourceEditDebounceRef.current) {
            clearTimeout(sourceEditDebounceRef.current);
            sourceEditDebounceRef.current = null;
        }
        const styles = pendingStyleRef.current;
        const attrs = pendingAttrRef.current;
        const content = pendingContentRef.current;
        const cellAlign = pendingCellAlignRef.current;
        pendingStyleRef.current = {};
        pendingAttrRef.current = {};
        pendingContentRef.current = null;
        pendingCellAlignRef.current = false;
        const sel = selectedObjectRef.current;
        if (!sel?.locator) return;
        let locator = sel.locator;
        let next = xsltContentRef.current;
        for (const [prop, value] of Object.entries(styles)) {
            const tag = resolveSourceTag(next, locator);
            if (!tag) return;
            next = setTagStyleProperty(next, tag, prop, value);
            // Tabloya verilen metin hizası başlık (th) ve hücrelere de yazılır;
            // th tarayıcı varsayılanıyla ortalı olduğu için tabloya yazmak yetmez.
            if (prop === 'text-align' && cellAlign) {
                const again = resolveSourceTag(next, locator);
                if (again) next = setDescendantCellsStyleProperty(next, again, prop, value);
            }
        }
        for (const [attr, value] of Object.entries(attrs)) {
            const tag = resolveSourceTag(next, locator);
            if (!tag) return;
            next = setTagAttribute(next, tag, attr, value);
            if (attr === 'src' && locator.kind === 'img') locator = { ...locator, src: value };
        }
        if (content !== null) {
            const tag = resolveSourceTag(next, locator);
            if (tag) next = replaceElementContent(next, tag, content);
            if (content.includes('format-number(')) next = ensureDecimalFormat(next);
        }
        if (locator !== sel.locator) {
            const updated = { ...sel, locator };
            selectedObjectRef.current = updated;
            setSelectedObject(updated);
        }
        if (next !== xsltContentRef.current) {
            xsltContentRef.current = next;
            editKeyRef.current = `prop:${sel.id}:${[...Object.keys(styles), ...Object.keys(attrs), ...(content !== null ? ['content'] : [])].sort().join(',')}`;
            setXsltContent(next);
            console.log(`[XSLTEditor] Özellik XSLT'ye yazıldı → ${[...Object.keys(styles), ...Object.keys(attrs), ...(content !== null ? ['içerik'] : [])].join(', ')}`);
        }
    }, [resolveSourceTag]);
    flushSourceEditsRef.current = flushSourceEdits;

    const scheduleSourceFlush = useCallback(() => {
        if (sourceEditDebounceRef.current) clearTimeout(sourceEditDebounceRef.current);
        sourceEditDebounceRef.current = setTimeout(flushSourceEdits, 600);
    }, [flushSourceEdits]);

    /** CSS özelliği: önizlemeye anında uygulanır, 600ms sonra XSLT'ye yazılır. */
    const handleStyleChange = useCallback((prop: string, value: string) => {
        const sel = selectedObjectRef.current;
        if (!sel) return;
        let v = value.trim();
        if (prop === 'opacity') {
            if (!v) {
                v = '';
            } else {
                const n = Number(v.replace(',', '.'));
                v = Number.isFinite(n) ? String(Math.min(1, Math.max(0, Math.round(n * 100) / 100))) : '';
                if (v === '1') v = '';
            }
        }
        if (sel.element) {
            if (v) sel.element.style.setProperty(prop, v);
            else sel.element.style.removeProperty(prop);
        }
        // Metin hizası: tablo (ya da tablo içeren öğe) seçiliyse hücrelere de
        // uygulanır. th varsayılan olarak ortalı olduğu için tablonun kendi
        // hizası başlıklara ulaşmaz; sayfa köküne uygulanırsa tüm belge
        // hücreleri değişeceğinden kök öğede yayılmaz.
        if (prop === 'text-align' && sel.element) {
            const el = sel.element;
            const isPageRoot = el.hasAttribute('data-xsrc') && !el.hasAttribute('data-xslt-obj');
            const propagate = el.tagName === 'TABLE'
                || (el.tagName !== 'BODY' && el.tagName !== 'HTML' && !isPageRoot && !!el.querySelector('table'));
            pendingCellAlignRef.current = propagate;
            if (propagate) {
                el.querySelectorAll('td, th').forEach((c) => {
                    if (v) (c as HTMLElement).style.setProperty(prop, v);
                    else (c as HTMLElement).style.removeProperty(prop);
                });
            }
        }
        if (!sel.locator) return;
        pendingStyleRef.current[prop] = v;
        scheduleSourceFlush();
    }, [scheduleSourceFlush]);

    /** HTML attribute (resim src / alt): önizleme + XSLT. */
    const handleAttrChange = useCallback((attr: string, value: string) => {
        const sel = selectedObjectRef.current;
        if (!sel) return;
        sel.element?.setAttribute(attr, value);
        if (!sel.locator) return;
        pendingAttrRef.current[attr] = value;
        scheduleSourceFlush();
    }, [scheduleSourceFlush]);

    /**
     * Yeni objeyi hedefe göre (null → gövdenin sonu) ekler ve seçer. Snippet,
     * konumun satır döngüsü içinde olup olmadığına göre üretilir (satır
     * alanları orada göreli yolla her satırın değerini basar).
     */
    const insertSnippet = useCallback((build: (id: string, inLine: boolean) => string | null, target: InsertTarget | null, what: string): boolean => {
        const xslt = xsltContentRef.current;
        const id = nextXsltObjId(xslt);
        const mark = '<!--edesign-insert-->';
        const tag = target ? findLiteralTagByOrdinal(xslt, target.ordinal) : null;
        let updated: string;
        if (tag && target) {
            updated = insertAtTag(xslt, tag, mark, target.position);
        } else {
            const end = documentEndOffset(xslt);
            if (end < 0) return false;
            updated = `${xslt.slice(0, end)}    ${mark}\n${xslt.slice(end)}`;
        }
        const at = updated.indexOf(mark);
        if (at < 0) return false;
        const snippet = build(id, isInLineContext(updated, at));
        if (snippet === null) return false;
        updated = updated.slice(0, at) + snippet + updated.slice(at + mark.length);
        if (snippet.includes('format-number(')) updated = ensureDecimalFormat(updated);
        if (!tag) pendingPreviewScrollRef.current = Number.MAX_SAFE_INTEGER;
        pendingSelectRef.current = { kind: 'obj', id };
        xsltContentRef.current = updated;
        setXsltContent(updated);
        console.log(`[XSLTEditor] Obje eklendi: ${what} → ${target ? `<${target.el.tagName.toLowerCase()}> ${target.position === 'inside' ? 'içine' : 'altına'}` : 'sayfa sonu'}`);
        return true;
    }, []);

    /** Pay çubuğu yalnız satır (kalem) döngüsünün içine konur; konamazsa uyarır ve false döner. */
    const insertShareBar = useCallback((target: InsertTarget | null): boolean => {
        const cat = catalogRef.current;
        const m = shareBarChart(cat);
        const warn = (key: 'editor.placing.shareBarNoLines' | 'editor.placing.shareBarNeedLine') => {
            setSaveStatus('error');
            setSaveMessage(`⚠ ${i18n.t(key)}`);
            return false;
        };
        if (!cat.some(f => f.key === m.value && isLineField(f))) return warn('editor.placing.shareBarNoLines');
        const ok = insertSnippet((id, inLine) => (inLine ? chartSnippet(id, m, cat, true, docLangRef.current) : null), target, 'pay çubuğu');
        if (!ok) return warn('editor.placing.shareBarNeedLine');
        setSaveStatus('idle');
        setSaveMessage('');
        return true;
    }, [insertSnippet]);

    const insertObject = useCallback((type: XsltInsertType | 'formula' | 'karekod' | 'barcode' | 'chart', target: InsertTarget | null) => {
        if (type === 'karekod') {
            insertSnippet((id) => karekodSnippet(id, !hasQrLibrary(xsltContentRef.current)), target, 'karekod');
            return;
        }
        if (type === 'barcode') {
            const cat = catalogRef.current;
            const ok = insertSnippet((id, inLine) => barcodeSnippet(id, defaultBarcode(cat, inLine), cat, inLine), target, 'barkod');
            if (ok) {
                const withLib = ensureBarcodeLibrary(xsltContentRef.current);
                if (withLib !== xsltContentRef.current) {
                    xsltContentRef.current = withLib;
                    setXsltContent(withLib);
                }
            }
            return;
        }
        if (type === 'chart') {
            const cat = catalogRef.current;
            insertSnippet((id, inLine) => chartSnippet(id, defaultChart(cat), cat, inLine, docLangRef.current), target, 'grafik');
            return;
        }
        if (type === 'image') {
            void pickImageFile().then(async (file) => {
                if (file === null) return;
                if (file === undefined) {
                    insertSnippet((id) => XSLT_ELEMENT_SNIPPETS.image(id, docLangRef.current), target, 'resim');
                    return;
                }
                try {
                    const img = await readImageFile(file);
                    insertSnippet((id) => XSLT_ELEMENT_SNIPPETS.image(id, docLangRef.current, img.dataUrl, Math.min(200, img.width || 200)), target, `resim (${file.name})`);
                } catch (e) {
                    setSaveStatus('error');
                    setSaveMessage(`⚠ ${e instanceof Error ? e.message : String(e)}`);
                }
            });
            return;
        }
        if (type !== 'formula') {
            insertSnippet((id) => XSLT_ELEMENT_SNIPPETS[type](id, docLangRef.current), target, type);
            return;
        }
        const cat = catalogRef.current;
        const lang = docLangRef.current;
        const a = cat.some(f => f.key === DEFAULT_FORMULA.a) ? DEFAULT_FORMULA.a : cat.find(isNumericField)?.key ?? '';
        const label = docT(lang)('editor.doc.formulaLabel');
        insertSnippet((id, inLine) => formulaSnippet(id, { ...DEFAULT_FORMULA, a, label }, cat, inLine, lang), target, 'formül');
    }, [insertSnippet]);

    /** Katalogdan veri alanı ekler. */
    const insertField = useCallback((key: string, target: InsertTarget | null) => {
        const f = catalogRef.current.find(x => x.key === key);
        if (f) insertSnippet((id, inLine) => fieldSnippet(id, f, inLine, docLangRef.current), target, f.label);
    }, [insertSnippet]);

    /** Yer seçme modunda seçilen yere ekler; eklenemezse (false) mod sürer. */
    const placeChosen = useCallback((p: PlacingItem, target: InsertTarget | null): boolean => {
        if (p.kind === 'sharebar') return insertShareBar(target);
        insertField(p.key, target);
        return true;
    }, [insertShareBar, insertField]);

    /**
     * Seçili hücre satır (kalem) tablosundaysa, sağına yeni kolon ekler:
     * kalem satırına alan / satır formülü / boş hücre, başlığa kolon adı.
     * Seçim satır tablosunda değilse false.
     */
    const insertColumn = useCallback((what: 'field' | 'formula' | 'chart' | 'barcode' | 'empty', key?: string): boolean => {
        const xslt = xsltContentRef.current;
        const ctx = findLineTableCell(selectedObjectRef.current?.element ?? null, xslt);
        if (!ctx) return false;
        const cat = catalogRef.current;
        const lang = docLangRef.current;
        const dt = docT(lang);
        const id = nextXsltObjId(xslt);
        let header = dt('editor.doc.newColumn');
        let line = '';
        if (what === 'field') {
            const f = cat.find(x => x.key === key);
            if (!f) return false;
            header = docCatalogRef.current.find(x => x.key === key)?.label ?? f.label;
            line = fieldSnippet(id, f, true, lang);
        } else if (what === 'formula') {
            const a = cat.find(f => LINE_FORMULA_KEYS.includes(f.key))?.key
                ?? cat.find(f => isLineField(f) && isNumericField(f))?.key
                ?? DEFAULT_FORMULA.a;
            header = dt('editor.doc.computed');
            line = formulaSnippet(id, { ...DEFAULT_FORMULA, a, label: '', suffix: '' }, cat, true, lang);
        } else if (what === 'barcode') {
            const m = defaultBarcode(cat, true);
            if (!m.field) return false;
            header = docCatalogRef.current.find(x => x.key === m.field)?.label ?? i18n.t('editor.insert.barcode');
            line = barcodeSnippet(id, m, cat, true) ?? '';
            if (!line) return false;
        } else if (what === 'chart') {
            const m = defaultChart(cat);
            if (!cat.some(f => f.key === m.value && isLineField(f))) return false;
            header = `${docCatalogRef.current.find(x => x.key === m.value)?.label ?? m.title} %`;
            line = chartSnippet(id, m, cat, true, lang);
        }
        let updated = addColumnAfterCell(xslt, ctx, kind => kind === 'line'
            ? line
            : kind === 'header' ? `<span style="font-weight:bold;"><xsl:text>${escapeXmlText(header)}</xsl:text></span>` : '');
        if (!updated) return false;
        if (line.includes('format-number(')) updated = ensureDecimalFormat(updated);
        if (what === 'barcode') updated = ensureBarcodeLibrary(updated);
        if (line) pendingSelectRef.current = { kind: 'obj', id };
        xsltContentRef.current = updated;
        setXsltContent(updated);
        console.log(`[XSLTEditor] Kolon eklendi: ${header} → seçili kolonun sağına`);
        return true;
    }, []);

    /**
     * Seçili hücrenin kolonunu satır tablosunun tüm satırlarından siler ya da
     * gizler (başlık ve veri hücreleri birlikte — kayma olmaz).
     */
    const applyColumnEdit = useCallback((action: ColumnAction) => {
        flushSourceEditsRef.current();
        const xslt = xsltContentRef.current;
        const ctx = findLineTableCell(selectedObjectRef.current?.element ?? null, xslt);
        if (!ctx) return;
        const name = (ctx.cell.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
        const r = editColumn(xslt, ctx, action);
        if (!r.ok) {
            setSaveStatus('error');
            setSaveMessage(`⚠ ${r.error}`);
            return;
        }
        selectedObjectRef.current = null;
        setSelectedObject(null);
        xsltContentRef.current = r.xslt;
        setXsltContent(r.xslt);
        setSaveStatus('idle');
        setSaveMessage(`${action === 'remove' ? `🗑 ${i18n.t('editor.column.removed')}` : `👁 ${i18n.t('editor.column.hidden')}`}${name ? ` · "${name}"` : ''} · ${i18n.t('editor.column.undoHint')}`);
        console.log(`[XSLTEditor] Kolon ${action === 'remove' ? 'silindi' : 'gizlendi'}: "${name}" (${r.cells} kaynak hücre)`);
    }, []);

    const hiddenColumnCells = useMemo(() => countHiddenColumnCells(xsltContent), [xsltContent]);
    const revealHiddenColumns = useCallback(() => {
        flushSourceEditsRef.current();
        const xslt = xsltContentRef.current;
        const next = showHiddenColumns(xslt);
        if (next === xslt) return;
        xsltContentRef.current = next;
        setXsltContent(next);
        setSaveStatus('idle');
        setSaveMessage(`👁 ${i18n.t('editor.column.revealed')}`);
    }, []);

    // Arka plan resmi (sayfa veya seçili çerçeve)
    const [bgOpen, setBgOpen] = useState(false);
    const [bgError, setBgError] = useState<string | null>(null);
    const [pagePropsOpen, setPagePropsOpen] = useState(false);
    const [pageProps, setPageProps] = useState<PageProperties>(() => loadPageProperties(bandStorageId));
    useEffect(() => {
        setPageProps(loadPageProperties(bandStorageId));
    }, [bandStorageId]);
    const pageBg = useMemo(() => readPageBackground(xsltContent), [xsltContent]);
    /** patch.target === 'element' verilirse seçili öğe çerçeve olarak işaretlenir. */
    const applyBackground = useCallback((patch: Partial<PageBackground> | null) => {
        flushSourceEditsRef.current();
        const xslt = xsltContentRef.current;
        let next: string | null;
        if (patch === null) {
            next = writePageBackground(xslt, null);
        } else {
            const bg: PageBackground = { image: '', target: 'page', fit: 'width', opacity: 1, ...readPageBackground(xslt), ...patch };
            if (!bg.image) return;
            const el = patch.target === 'element' ? selectedObjectRef.current?.element?.closest('[data-xsrc]') : null;
            if (patch.target === 'element' && !el) {
                setBgError(i18n.t('editor.background.selectFrame'));
                return;
            }
            next = writePageBackground(xslt, bg, el ? Number(el.getAttribute('data-xsrc')) : undefined);
        }
        if (next === null) {
            setBgError(i18n.t('editor.background.noPlace'));
            return;
        }
        setBgError(null);
        if (next === xslt) return;
        xsltContentRef.current = next;
        setXsltContent(next);
    }, []);
    const selectedLineCell = useMemo(
        () => findLineTableCell(selectedObject?.element ?? null, xsltContent),
        [selectedObject, xsltContent],
    );
    const selectedSummaryCtx = useMemo(
        () => findSummaryTableContext(selectedObject?.element ?? null, xsltContent),
        [selectedObject, xsltContent],
    );
    const selectedCardCtx = useMemo(
        () => findCardTableContext(selectedObject?.element ?? null, xsltContent),
        [selectedObject, xsltContent],
    );
    const selectedLineTableCtx = useMemo(
        () => findLineItemTableContext(selectedObject?.element ?? null, xsltContent),
        [selectedObject, xsltContent],
    );

    /** Taşınacak öğenin önizlemedeki kutusunu XSLT stilinde px olarak sabitler. */
    const freezeSelectedSizeIntoXslt = useCallback((xslt: string, tag: SourceTag): string => {
        const sel = selectedObjectRef.current;
        const el = sel?.element;
        if (!el) return xslt;
        const frozen = freezeRenderedSize(el);
        if (!frozen) return xslt;
        let next = setTagStyleProperty(xslt, tag, 'box-sizing', frozen.boxSizing);
        let open = resolveSourceTag(next, sel?.locator ?? null);
        if (!open) return next;
        next = setTagStyleProperty(next, open, 'width', frozen.width);
        open = resolveSourceTag(next, sel?.locator ?? null);
        if (!open) return next;
        return setTagStyleProperty(next, open, 'height', frozen.height);
    }, [resolveSourceTag]);

    const moveObject = useCallback((id: string, target: InsertTarget | null) => {
        let xslt = xsltContentRef.current;
        let src = findObjTag(xslt, id);
        if (!src) return;
        xslt = freezeSelectedSizeIntoXslt(xslt, src);
        src = findObjTag(xslt, id);
        if (!src) return;
        const tag = target ? findLiteralTagByOrdinal(xslt, target.ordinal) : null;
        if (target && !tag) return;
        const moved = moveElement(xslt, src, tag, target?.position ?? 'after');
        if (!moved || moved === xslt) return;
        const updated = refreshObjectContents(moved, catalogRef.current, docLangRef.current, [id]);
        console.log(`[XSLTEditor] Obje taşındı: ${id} → ${tag ? `<${tag.name}> ${target?.position === 'inside' ? 'içine' : 'altına'}` : 'sayfa sonu'}`);
        if (!tag) pendingPreviewScrollRef.current = Number.MAX_SAFE_INTEGER;
        pendingSelectRef.current = { kind: 'obj', id };
        xsltContentRef.current = updated;
        setXsltContent(updated);
    }, [freezeSelectedSizeIntoXslt]);

    /**
     * XML'den gelen veri alanını (kapsayıcı etiketiyle) hedefin altına /
     * içine taşır. Bağlamı değişecek (değeri boş kalacak) taşımalar reddedilir.
     */
    const moveBinding = useCallback((index: number, target: InsertTarget | null) => {
        flushSourceEditsRef.current();
        let xslt = xsltContentRef.current;
        // Hedef, önizlemedeki (ayırmadan önceki) kaynağa göre numaralıdır.
        let tag = target ? findLiteralTagByOrdinal(xslt, target.ordinal) : null;
        if (target && !tag) return;
        let p = bindPlacement(xslt, index);
        if (!p.movable && p.detach === 'cell') {
            // Hücredeki / gövdedeki değer önce kendi kutusuna alınır, sonra taşınır.
            const wrapped = wrapBindingValue(xslt, bindingsRef.current, index);
            if (wrapped) {
                xslt = wrapped.xslt;
                if (tag) tag = { ...tag, start: wrapped.shift(tag.start), end: wrapped.shift(tag.end) };
                p = bindPlacement(xslt, index);
            }
        }
        if (!p.movable || !p.tag) {
            setSaveMessage(`⚠ ${p.reason ?? i18n.t('editor.move.fieldFixed')}`);
            return;
        }
        xslt = freezeSelectedSizeIntoXslt(xslt, p.tag);
        p = bindPlacement(xslt, index);
        if (!p.movable || !p.tag) {
            setSaveMessage(`⚠ ${p.reason ?? i18n.t('editor.move.fieldFixed')}`);
            return;
        }
        if (tag) {
            const shifted = findLiteralTagByOrdinal(xslt, target!.ordinal);
            if (shifted) tag = shifted;
        }
        const position = target?.position ?? 'after';
        const at = tag ? insertOffset(xslt, tag, position) : documentEndOffset(xslt);
        if (at < 0) return;
        if (isInLineContext(xslt, at)) {
            setSaveMessage(`⚠ ${i18n.t('editor.move.fieldIntoLines')}`);
            return;
        }
        const contextOf = contextPathResolver(xslt);
        if (contextOf(p.tag.start) !== contextOf(at) && hasRelativeSelect(xslt.slice(p.tag.start, elementEnd(xslt, p.tag)))) {
            setSaveMessage(`⚠ ${i18n.t('editor.move.fieldOtherSection')}`);
            return;
        }
        const moved = moveElementTracked(xslt, p.tag, tag, position);
        if (!moved || moved.xslt === xslt) return;
        const offsets = bindingSourceOffsets(xslt, bindingsRef.current);
        const own = offsets[index] ?? p.tag.start;
        const nth = offsets.filter(o => o !== null && o >= p.tag!.start && o < own).length;
        pendingBindRangeRef.current = { start: moved.start, end: moved.end, nth };
        if (!tag) pendingPreviewScrollRef.current = Number.MAX_SAFE_INTEGER;
        xsltContentRef.current = moved.xslt;
        setXsltContent(moved.xslt);
        setSaveMessage(`↕ ${i18n.t('editor.move.fieldMoved')}`);
        console.log(`[XSLTEditor] Veri alanı taşındı: B${index + 1} <${p.tag.name}> → ${tag ? `<${tag.name}> ${position === 'inside' ? 'içine' : 'altına'}` : 'sayfa sonu'}`);
    }, [bindPlacement, freezeSelectedSizeIntoXslt]);

    /** Önizlemede seçilen literal öğeyi (metin kutusu, çizgi, tablo...) içindekilerle birlikte taşır. */
    const moveLiteral = useCallback((ordinal: number, target: InsertTarget | null) => {
        flushSourceEdits();
        let xslt = xsltContentRef.current;
        let p = placementOfElement(xslt, ordinal);
        let tag = target ? findLiteralTagByOrdinal(xslt, target.ordinal) : null;
        if (target && !tag) return;
        if (!p.movable && p.detach === 'cell' && p.tag) {
            // Hücrenin içeriği önce kendi kutusuna alınır, hücre yerinde kalır.
            const wrapped = wrapCellContent(xslt, p.tag);
            if (wrapped) {
                xslt = wrapped.xslt;
                if (tag) tag = { ...tag, start: wrapped.shift(tag.start), end: wrapped.shift(tag.end) };
                p = { tag: wrapped.span, movable: true, detach: null, reason: null };
            }
        }
        if (!p.movable || !p.tag) {
            setSaveMessage(`⚠ ${p.reason ?? i18n.t('editor.move.elementFixed')}`);
            return;
        }
        if (p.tag.name.toLowerCase() !== 'tr') {
            xslt = freezeSelectedSizeIntoXslt(xslt, p.tag);
            p = placementOfElement(xslt, ordinal);
            if (!p.movable || !p.tag) {
                setSaveMessage(`⚠ ${p.reason ?? i18n.t('editor.move.elementFixed')}`);
                return;
            }
            if (tag && target) {
                const shifted = findLiteralTagByOrdinal(xslt, target.ordinal);
                if (shifted) tag = shifted;
            }
        }
        const isRow = p.tag.name.toLowerCase() === 'tr';
        if (isRow && !tag) {
            setSaveMessage(`⚠ ${i18n.t('editor.rows.keepInTable')}`);
            return;
        }
        const position = target?.position ?? 'after';
        if (isRow && tag) {
            tag = elevateCellTargetToRow(xslt, tag);
            if (!isValidRowDropTarget(xslt, tag, position)) {
                setSaveMessage(`⚠ ${i18n.t('editor.rows.dropHint')}`);
                return;
            }
        }
        const at = tag ? insertOffset(xslt, tag, position) : documentEndOffset(xslt);
        if (at < 0) return;
        if (isInLineContext(xslt, at)) {
            setSaveMessage(`⚠ ${i18n.t('editor.move.elementIntoLines')}`);
            return;
        }
        const contextOf = contextPathResolver(xslt);
        if (contextOf(p.tag.start) !== contextOf(at) && hasRelativeSelect(xslt.slice(p.tag.start, elementEnd(xslt, p.tag)))) {
            setSaveMessage(`⚠ ${i18n.t('editor.move.elementOtherSection')}`);
            return;
        }
        const moved = moveElementTracked(xslt, p.tag, tag, position);
        if (!moved) {
            setSaveMessage(`⚠ ${i18n.t('editor.move.intoItself')}`);
            return;
        }
        if (moved.xslt === xslt) return;
        const newOrdinal = literalOrdinalAt(moved.xslt, moved.start);
        if (newOrdinal !== null) pendingSelectRef.current = { kind: 'el', ordinal: newOrdinal, nth: 0 };
        if (!tag) pendingPreviewScrollRef.current = Number.MAX_SAFE_INTEGER;
        xsltContentRef.current = moved.xslt;
        setXsltContent(moved.xslt);
        setSaveMessage(`↕ ${isRow ? i18n.t('editor.rows.moved') : i18n.t('editor.move.elementMoved')}`);
        console.log(`[XSLTEditor] Öğe taşındı: <${p.tag.name}> → ${tag ? `<${tag.name}> ${position === 'inside' ? 'içine' : 'altına'}` : 'sayfa sonu'}`);
    }, [flushSourceEdits, freezeSelectedSizeIntoXslt]);

    const isMovingRow = useCallback((loc: PreviewLocator | null) => {
        if (!loc || loc.kind !== 'el') return false;
        const tag = findLiteralTagByOrdinal(xsltContentRef.current, loc.ordinal);
        return tag?.name.toLowerCase() === 'tr';
    }, []);

    const applySummaryRowEdit = useCallback((fn: (xslt: string, rowTag: SourceTag) => string | null) => {
        flushSourceEdits();
        const ctx = findSummaryTableContext(selectedObjectRef.current?.element ?? null, xsltContentRef.current);
        if (!ctx) {
            setSaveMessage(`⚠ ${i18n.t('editor.rows.needSummary')}`);
            return;
        }
        const rawNext = fn(xsltContentRef.current, ctx.rowTag);
        if (!rawNext) {
            setSaveMessage(`⚠ ${i18n.t('editor.rows.editFailed')}`);
            return;
        }
        if (rawNext === xsltContentRef.current) return;
        // Yeni satırdaki sayı alanları format-number kullanır; decimal-format
        // bildirimi yoksa dönüşüm hata verir — eksikse ekle.
        const next = rawNext.includes('format-number(') ? ensureDecimalFormat(rawNext) : rawNext;
        xsltContentRef.current = next;
        setXsltContent(next);
        setSaveMessage(`✓ ${i18n.t('editor.rows.updated')}`);
    }, [flushSourceEdits]);

    /** Veri alanının değerini kendi <span>'ına alır; hücreden / etiketinden bağımsız taşınabilir olur. */
    const detachBinding = useCallback((index: number) => {
        flushSourceEditsRef.current();
        const next = wrapBindingValue(xsltContentRef.current, bindingsRef.current, index)?.xslt;
        if (!next) return;
        pendingSelectRef.current = { kind: 'bind', index };
        xsltContentRef.current = next;
        setXsltContent(next);
        setSaveMessage(`✂ ${i18n.t('editor.move.detached')}`);
    }, []);

    /** Hücrenin içeriğini kendi <span>'ına alır ve onu seçer. */
    const detachCell = useCallback((ordinal: number) => {
        flushSourceEditsRef.current();
        const cell = findLiteralTagByOrdinal(xsltContentRef.current, ordinal);
        const wrapped = cell ? wrapCellContent(xsltContentRef.current, cell) : null;
        if (!wrapped) return;
        const spanOrdinal = literalOrdinalAt(wrapped.xslt, wrapped.span.start);
        if (spanOrdinal !== null) pendingSelectRef.current = { kind: 'el', ordinal: spanOrdinal, nth: 0 };
        xsltContentRef.current = wrapped.xslt;
        setXsltContent(wrapped.xslt);
        setSaveMessage(`✂ ${i18n.t('editor.move.detached')}`);
    }, []);

    const moveTo = useCallback((loc: PreviewLocator, target: InsertTarget | null) => {
        if (loc.kind === 'obj') moveObject(loc.id, target);
        else if (loc.kind === 'bind') moveBinding(loc.index, target);
        else if (loc.kind === 'el') moveLiteral(loc.ordinal, target);
    }, [moveObject, moveBinding, moveLiteral]);
    const moveToRef = useRef(moveTo);
    moveToRef.current = moveTo;

    /**
     * Konumlandırmayı (position/left/top) önizlemeye ve hemen XSLT'ye yazar.
     * Mutlak konum body'ye göre olsun diye XSLT'deki <body>'ye de
     * position:relative eklenir (zaten bir position yoksa).
     */
    const commitPosition = useCallback((el: HTMLElement, locator: PreviewLocator, mode: PositionMode, left: string, top: string) => {
        flushSourceEdits();
        const values: [string, string][] = [
            ['position', mode === 'static' ? '' : mode],
            ['left', mode === 'static' ? '' : left],
            ['top', mode === 'static' ? '' : top],
        ];
        // pinAbsolute ile kilitlenen ölçüleri XSLT'ye de yaz (yeniden çizimde kaybolmasın).
        const sizeFrozen = el.getAttribute('data-xslt-size-frozen') === '1';
        if (mode === 'absolute' && sizeFrozen) {
            if (el.style.boxSizing) values.push(['box-sizing', el.style.boxSizing]);
            if (el.style.width) values.push(['width', el.style.width]);
            if (el.style.height) values.push(['height', el.style.height]);
        }
        if (mode === 'static') {
            el.removeAttribute('data-xslt-size-frozen');
            // Tablo hücresine dönüşte veya donmuş ölçüden çıkışta width/height kilidini de temizle.
            if (inTableCellFlow(el) || sizeFrozen) {
                values.push(['width', ''], ['height', ''], ['box-sizing', '']);
            }
        }
        for (const [prop, v] of values) {
            if (v) el.style.setProperty(prop, v);
            else el.style.removeProperty(prop);
        }
        let next = xsltContentRef.current;
        const body = el.ownerDocument.body;
        const makeRelative = (anchor: HTMLElement, tagName?: string) => {
            if (!anchor.hasAttribute('data-xsrc')) return;
            const tag = findLiteralTagByOrdinal(next, Number(anchor.getAttribute('data-xsrc')));
            if (tag && (!tagName || tag.name.toLowerCase() === tagName) && !/position\s*:/.test(next.slice(tag.start, tag.end))) {
                next = setTagStyleProperty(next, tag, 'position', 'relative');
            }
        };
        const pinInto = el.getAttribute('data-xslt-pin-into');
        el.removeAttribute('data-xslt-pin-into');
        if (mode === 'absolute') {
            // Hücre içi absolute: konumu hücreye kilitle (sayfa absolute → kayma).
            const cell = el.closest('td, th') as HTMLElement | null;
            if (cell && cell !== el) {
                if (!cell.style.position || cell.style.position === 'static') cell.style.position = 'relative';
                makeRelative(cell);
            } else if (body) {
                makeRelative(body, 'body');
            }
            const anchor = el.offsetParent as HTMLElement | null;
            if (anchor && anchor !== body && anchor !== cell && anchor.tagName.toLowerCase() !== 'html') makeRelative(anchor);
            if (pinInto && locator.kind === 'obj') {
                const src = findObjTag(next, locator.id);
                const pageTag = findLiteralTagByOrdinal(next, Number(pinInto));
                const moved = src && pageTag ? moveElement(next, src, pageTag, 'inside') : null;
                if (moved) next = refreshObjectContents(moved, catalogRef.current, docLangRef.current, [locator.id]);
            }
        }
        for (const [prop, v] of values) {
            const tag = resolveSourceTag(next, locator);
            if (!tag) return;
            next = setTagStyleProperty(next, tag, prop, v);
        }
        if (sizeFrozen) el.removeAttribute('data-xslt-size-frozen');
        if (next === xsltContentRef.current) return;
        xsltContentRef.current = next;
        setXsltContent(next);
        console.log(`[XSLTEditor] Konum XSLT'ye yazıldı → ${mode}${mode === 'static' ? '' : ` ${left}, ${top}`}`);
    }, [flushSourceEdits, resolveSourceTag]);

    /** Objenin iç içeriği (metin / tablo satırları): önizleme + XSLT. */
    const handleContentChange = useCallback((markup: string, previewText?: string, previewHtml?: string) => {
        const sel = selectedObjectRef.current;
        if (!sel) return;
        if (sel.element) {
            if (previewHtml !== undefined) sel.element.innerHTML = previewHtml;
            else if (previewText !== undefined) sel.element.textContent = previewText;
            else sel.element.innerHTML = markup;
        }
        if (!sel.locator) return;
        pendingContentRef.current = markup;
        scheduleSourceFlush();
    }, [scheduleSourceFlush]);

    const objInLine = useCallback((id: string) => {
        const tag = findObjTag(xsltContentRef.current, id);
        return tag ? isInLineContext(xsltContentRef.current, tag.start) : false;
    }, []);

    /** Seçili objenin XSLT'deki konumu satır döngüsü içinde mi? */
    const selectedObjInLine = useCallback(() => {
        const loc = selectedObjectRef.current?.locator;
        if (loc?.kind !== 'obj') return false;
        const tag = findObjTag(xsltContentRef.current, loc.id);
        return tag ? isInLineContext(xsltContentRef.current, tag.start) : false;
    }, []);

    const handleFormulaChange = useCallback((m: FormulaModel, previewText: string) => {
        const content = formulaContent(m, catalogRef.current, selectedObjInLine(), docLangRef.current);
        if (content === null) return;
        for (const [attr, value] of formulaAttrs(m)) handleAttrChange(attr, value);
        handleContentChange(content, previewText);
    }, [selectedObjInLine, handleAttrChange, handleContentChange]);

    const handleChartChange = useCallback((m: ChartModel, previewHtml: string) => {
        const loc = selectedObjectRef.current?.locator;
        if (loc?.kind !== 'obj') return;
        const content = chartContent(loc.id, m, catalogRef.current, objInLine(loc.id), docLangRef.current);
        if (content === null) return;
        for (const [attr, value] of chartAttrs(m)) handleAttrChange(attr, value);
        handleContentChange(content, undefined, previewHtml);
    }, [objInLine, handleAttrChange, handleContentChange]);

    const handleBarcodeChange = useCallback((m: BarcodeModel) => {
        const content = barcodeContent(m, catalogRef.current, selectedObjInLine());
        if (content === null) return;
        // Önizleme DOM'unu textContent ile silme: XSLT flush sonrası tam yenilenir.
        for (const [attr, value] of barcodeAttrs(m)) {
            selectedObjectRef.current?.element?.setAttribute(attr, value);
            pendingAttrRef.current[attr] = value;
        }
        pendingContentRef.current = content;
        scheduleSourceFlush();
    }, [selectedObjInLine, scheduleSourceFlush]);

    const handleFieldChange = useCallback((key: string) => {
        const f = catalogRef.current.find(x => x.key === key);
        if (!f) return;
        const el = selectedObjectRef.current?.element;
        const tx = el ? readFieldTransform(el) : NO_TRANSFORM;
        const currency = readCurrencyDisplay(el ?? null, f);
        const decimals = readNumberDecimals(el ?? null, f);
        if (f.format === 'amount' && !el?.getAttribute('data-currency')) handleAttrChange('data-currency', currency);
        if ((f.format === 'amount' || f.format === 'number') && !el?.getAttribute('data-decimals')) {
            handleAttrChange('data-decimals', String(decimals));
        }
        handleAttrChange('data-field', key);
        handleAttrChange('data-xpath', ''); // katalog alanına dönünce özel XPath temizlenir
        handleContentChange(
            fieldContent(f, selectedObjInLine(), docLangRef.current, tx, null, currency, decimals),
            evaluateFieldTransform(xmlDocRef.current, f, tx, docLangRef.current, currency, decimals),
        );
    }, [selectedObjInLine, handleAttrChange, handleContentChange]);

    const handleFieldTransformChange = useCallback((tx: FieldTransform) => {
        const el = selectedObjectRef.current?.element;
        const f = catalogRef.current.find(x => x.key === el?.getAttribute('data-field'));
        if (!f) return;
        for (const [attr, value] of fieldTransformAttrs(tx)) handleAttrChange(attr, value);
        const custom = el?.getAttribute('data-xpath');
        const currency = readCurrencyDisplay(el ?? null, f);
        const decimals = readNumberDecimals(el ?? null, f);
        handleContentChange(
            fieldContent(f, selectedObjInLine(), docLangRef.current, tx, custom, currency, decimals),
            evaluateFieldTransform(xmlDocRef.current, f, tx, docLangRef.current, currency, decimals),
        );
    }, [selectedObjInLine, handleAttrChange, handleContentChange]);

    /** Alan objesinde XPath ifadesini elle ayarla (özet / toplam hücreleri dahil). */
    const handleFieldXPathChange = useCallback((xpath: string) => {
        const el = selectedObjectRef.current?.element;
        const f = catalogRef.current.find(x => x.key === el?.getAttribute('data-field'));
        if (!f || !el) return;
        const trimmed = xpath.trim();
        const tx = readFieldTransform(el);
        const currency = readCurrencyDisplay(el, f);
        const decimals = readNumberDecimals(el, f);
        const defaultXp = fieldEffectiveXPath(f, selectedObjInLine(), tx, docLangRef.current);
        const custom = trimmed && trimmed !== defaultXp ? trimmed : '';
        handleAttrChange('data-xpath', custom);
        handleContentChange(
            fieldContent(f, selectedObjInLine(), docLangRef.current, tx, custom || null, currency, decimals),
            evaluateFieldTransform(xmlDocRef.current, f, tx, docLangRef.current, currency, decimals),
        );
    }, [selectedObjInLine, handleAttrChange, handleContentChange]);

    const rebuildFieldContent = useCallback((el: HTMLElement, f: CatalogField, currency: CurrencyDisplay, decimals: number) => {
        const tx = readFieldTransform(el);
        const custom = el.getAttribute('data-xpath');
        handleContentChange(
            fieldContent(f, selectedObjInLine(), docLangRef.current, tx, custom, currency, decimals),
            evaluateFieldTransform(xmlDocRef.current, f, tx, docLangRef.current, currency, decimals),
        );
    }, [selectedObjInLine, handleContentChange]);

    const handleFieldCurrencyChange = useCallback((mode: CurrencyDisplay) => {
        const el = selectedObjectRef.current?.element;
        const f = catalogRef.current.find(x => x.key === el?.getAttribute('data-field'));
        if (!f || !el) return;
        handleAttrChange('data-currency', mode);
        rebuildFieldContent(el, f, mode, readNumberDecimals(el, f));
    }, [handleAttrChange, rebuildFieldContent]);

    const handleFieldDecimalsChange = useCallback((decimals: number) => {
        const el = selectedObjectRef.current?.element;
        const f = catalogRef.current.find(x => x.key === el?.getAttribute('data-field'));
        if (!f || !el) return;
        const dec = Math.min(4, Math.max(0, decimals));
        handleAttrChange('data-decimals', String(dec));
        rebuildFieldContent(el, f, readCurrencyDisplay(el, f), dec);
    }, [handleAttrChange, rebuildFieldContent]);

    /** Tutar alanı seçilince para birimi yoksa varsayılan sembolü uygula (₺ / $ / €…). */
    useEffect(() => {
        const el = selectedObject?.element;
        if (!el || selectedObject?.locator?.kind !== 'obj') return;
        if (el.getAttribute('data-obj-kind') !== 'field') return;
        const f = catalogRef.current.find((x) => x.key === el.getAttribute('data-field'));
        if (!f || f.format !== 'amount') return;
        if (el.getAttribute('data-currency')) return;
        handleFieldCurrencyChange('symbol');
    }, [selectedObject?.id, selectedObject?.element, handleFieldCurrencyChange]);

    /** Özet hücredeki çıplak xsl:value-of'u düzenlenebilir alan objesine çevirir. */
    const upgradeSummaryCellToField = useCallback((fieldKey: string) => {
        flushSourceEdits();
        const ctx = findSummaryTableContext(selectedObjectRef.current?.element ?? null, xsltContentRef.current);
        const cell = ctx?.cell;
        if (!cell) {
            setSaveMessage(`⚠ ${i18n.t('editor.rows.needSummary')}`);
            return;
        }
        const f = catalogRef.current.find((c) => c.key === fieldKey);
        if (!f) return;
        const ord = Number(cell.getAttribute('data-xsrc'));
        if (Number.isNaN(ord)) return;
        let xslt = xsltContentRef.current;
        const cellTag = findLiteralTagByOrdinal(xslt, ord);
        if (!cellTag) return;
        const range = findElementContentRange(xslt, cellTag);
        if (!range) return;
        const id = nextXsltObjId(xslt);
        const snippet = fieldSnippet(id, f, false, docLangRef.current);
        xslt = `${xslt.slice(0, range.start)}${snippet}${xslt.slice(range.end)}`;
        pendingSelectRef.current = { kind: 'obj', id };
        xsltContentRef.current = xslt;
        setXsltContent(xslt);
        setSaveMessage(`✓ ${i18n.t('editor.rows.fieldUpgraded')}`);
    }, [flushSourceEdits]);

    const openSelection = useCallback((binding: XsltBinding | null, element: HTMLElement | null, locator: PreviewLocator | null, additive = false) => {
        flushSourceEdits();
        // İç .page logo/Page Header üstünü kesiyorsa turuncu çerçeveyi tam sayfaya al.
        let el = element;
        let loc = locator;
        let bind = binding;
        if (el && (!bind || loc?.kind === 'el')) {
            const full = preferFullPageRoot(el);
            if (full !== el) {
                const fullLoc = locatorForDataXsrcEl(full);
                if (fullLoc) {
                    el = full;
                    loc = fullLoc;
                    bind = null;
                }
            }
        }
        if (!additive) {
            setMultiLocators(loc ? [loc] : []);
        } else if (loc) {
            setMultiLocators((prev) => {
                const primary = selectedObjectRef.current?.locator;
                let base = prev.length ? [...prev] : (primary ? [primary] : []);
                if (primary && !base.some((p) => sameLocator(p, primary))) base = [primary, ...base];
                if (base.some((p) => sameLocator(p, loc))) return base.filter((p) => !sameLocator(p, loc));
                return [...base, loc];
            });
        }
        selectionIdRef.current += 1;
        setSelectedObject({ id: selectionIdRef.current, binding: bind, element: el, locator: loc });
        let draftValue = '';
        let attrName: string | undefined;
        if (bind?.kind === 'static') {
            draftValue = bind.xpath.replace(/^static:\s*/, '');
        } else if (bind?.kind === 'element') {
            // xpath formatı: <xsl:if test="..."> → test="..." parçasını al
            const m = bind.xpath.match(/(\w+)="([^"]*)"/);
            if (m) { attrName = m[1]; draftValue = m[2]; }
            else { attrName = 'select'; draftValue = ''; }
        } else if (bind) {
            draftValue = bind.xpath;
            attrName = 'select';
        }
        const draft: Record<string, string> = { value: draftValue };
        if (attrName) draft['__attr__'] = attrName;
        setPropertyDraft(draft);
    }, [flushSourceEdits, sameLocator]);

    const closeSelection = useCallback(() => {
        flushSourceEdits();
        setSelectedObject(null);
        setMultiLocators([]);
        setMovingMulti(null);
        setRowComposerOpen(false);
    }, [flushSourceEdits]);

    /** Küme / hücre içindeki taşınabilir kök objeler (iç içe olanlar elenir). */
    const collectPortableGroup = useCallback((root: HTMLElement): { el: HTMLElement; loc: PreviewLocator }[] => {
        const objs = Array.from(root.querySelectorAll<HTMLElement>('[data-xslt-obj]'))
            .filter((n) => n !== root && !!n.getAttribute('data-xslt-obj'));
        const roots = objs.filter((n) => !objs.some((o) => o !== n && o.contains(n)));
        return roots.map((n) => ({
            el: n,
            loc: { kind: 'obj' as const, id: n.getAttribute('data-xslt-obj') || '' },
        })).filter((x) => !!x.loc.id);
    }, []);

    /** Gruptaki alanları toplu seçime alır → üstteki hizalama paketi açılır. */
    const selectGroupForAlign = useCallback((root: HTMLElement) => {
        const group = collectPortableGroup(root);
        if (group.length < 2) {
            setSaveMessage(`⚠ ${i18n.t('editor.align.groupTooFew')}`);
            return;
        }
        flushSourceEdits();
        const locs = group.map((g) => g.loc);
        // Önce birincil seçim, sonra multi — openSelection multi’yi tek elemana indirir
        openSelection(null, group[0].el, group[0].loc);
        multiLocatorsRef.current = locs; // applyAlign hemen okuyabilsin
        setMultiLocators(locs);
        setSaveMessage(`⊞ ${i18n.t('editor.align.title', { count: group.length })}`);
    }, [collectPortableGroup, flushSourceEdits, openSelection]);

    const applyAlign = useCallback((kind: AlignKind) => {
        flushSourceEdits();
        const locs = multiLocatorsRef.current;
        if (locs.length < 2) return;
        const items = locs
            .map((loc) => {
                const el = findPreviewElement(loc);
                return el ? { loc, el } : null;
            })
            .filter((x): x is { loc: PreviewLocator; el: HTMLElement } => !!x);
        if (items.length < 2) return;
        // Kalem satırı (for-each) içindeki alanlar akışta kalır — hizalanmaz
        const usable = items.filter((it) => {
            const tag = resolveSourceTag(xsltContentRef.current, it.loc);
            return !(tag && isInLineContext(xsltContentRef.current, tag.start));
        });
        if (usable.length < 2) {
            setSaveMessage(`⚠ ${i18n.t('editor.align.skipTable')}`);
            return;
        }
        // Akıştaki / tablo hücresindeki öğeleri absolute yapma — SATICI kayması.
        const keepAbsolute = usable.filter((it) => {
            if (flowLockedInTable(it.el)) return false;
            return readPositionMode(it.el) === 'absolute';
        });
        if (keepAbsolute.length < 2) {
            setSaveMessage(`⚠ ${i18n.t('editor.align.skipTable')}`);
            return;
        }
        for (const it of keepAbsolute) {
            freezeRenderedSize(it.el);
            if (needsPageAnchor(it.el) || absoluteEscapedFromCell(it.el)) pinAbsolute(it.el);
        }
        const deltas = computeAlignDeltas(keepAbsolute.map((i) => i.el), kind);
        // Tek XSLT yazımı — her objede setXsltContent kayma üretir
        let next = xsltContentRef.current;
        for (let i = 0; i < deltas.length; i++) {
            const { el, left, top } = deltas[i];
            const loc = keepAbsolute[i].loc;
            const leftS = `${left}px`;
            const topS = `${top}px`;
            el.style.position = 'absolute';
            el.style.left = leftS;
            el.style.top = topS;
            const cell = el.closest('td, th') as HTMLElement | null;
            if (cell && cell !== el && cell.hasAttribute('data-xsrc')) {
                const cellTag = findLiteralTagByOrdinal(next, Number(cell.getAttribute('data-xsrc')));
                if (cellTag && !/\bposition\s*:/.test(next.slice(cellTag.start, cellTag.end))) {
                    next = setTagStyleProperty(next, cellTag, 'position', 'relative');
                }
            }
            const frozen = el.getAttribute('data-xslt-size-frozen') === '1';
            const props: [string, string][] = [
                ['position', 'absolute'],
                ['left', leftS],
                ['top', topS],
            ];
            if (frozen) {
                if (el.style.boxSizing) props.push(['box-sizing', el.style.boxSizing]);
                if (el.style.width) props.push(['width', el.style.width]);
                if (el.style.height) props.push(['height', el.style.height]);
            }
            for (const [prop, v] of props) {
                const tag = resolveSourceTag(next, loc);
                if (!tag) break;
                next = setTagStyleProperty(next, tag, prop, v);
            }
            el.removeAttribute('data-xslt-size-frozen');
        }
        if (next !== xsltContentRef.current) {
            xsltContentRef.current = next;
            editKeyRef.current = `align:${Date.now()}`;
            setXsltContent(next);
        }
        setSaveMessage(`⊞ ${i18n.t('editor.align.done')}`);
        setPositionRev((r) => r + 1);
    }, [flushSourceEdits, findPreviewElement, resolveSourceTag]);

    const applyConfiguredSummaryRow = useCallback((slots?: RowSlot[]) => {
        const useSlots = slots ?? rowSlotsRef.current;
        if (!useSlots.some((s) => (s.kind === 'text' ? s.text.trim() : !!s.fieldKey))) return;
        let nextId = (() => {
            let max = 0;
            for (const m of xsltContentRef.current.matchAll(/data-xslt-obj="obj-(\d+)"/g)) max = Math.max(max, Number(m[1]));
            return max + 1;
        })();
        const escapeLabel = (s: string) => s
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        let firstObjId: string | null = null;
        const cells: SummaryCellSpec[] = useSlots.map((s) => {
            if (s.kind === 'text') {
                // Etiket de data-xslt-obj olsun → hücrede taşınabilir (detach gerekmez)
                const id = `obj-${nextId++}`;
                if (!firstObjId) firstObjId = id;
                const text = s.text.trim() ? escapeLabel(s.text) : '&#160;';
                return { kind: 'field', content: `<span data-xslt-obj="${id}" data-obj-kind="text">${text}</span>` };
            }
            const f = catalogRef.current.find((c) => c.key === s.fieldKey);
            if (!f) {
                const id = `obj-${nextId++}`;
                if (!firstObjId) firstObjId = id;
                return { kind: 'field', content: `<span data-xslt-obj="${id}" data-obj-kind="text">&#160;</span>` };
            }
            const id = `obj-${nextId++}`;
            if (!firstObjId) firstObjId = id;
            // Diğer eklenen objeler gibi data-obj-kind=field → XPath / gösterilen alan paneli
            return { kind: 'field', content: fieldSnippet(id, f, false, docLangRef.current) };
        });
        applySummaryRowEdit((xslt, tag) => addConfiguredRowAfter(xslt, tag, cells));
        if (firstObjId) pendingSelectRef.current = { kind: 'obj', id: firstObjId };
        setRowSlots(emptyRowSlots());
        setRowComposerOpen(false);
    }, [applySummaryRowEdit, emptyRowSlots]);

    /** Satır bestecisi açıkken soldaki katalog alanını satır kolonlarına ekler. */
    const addCatalogFieldToRowComposer = useCallback((key: string) => {
        const f = catalogRef.current.find((c) => c.key === key);
        if (!f) return;
        const label = docCatalogRef.current.find((c) => c.key === key)?.label ?? f.label;
        setRowSlots((prev) => {
            const emptyField = prev.find((s) => s.kind === 'field' && !s.fieldKey);
            const emptyText = prev.find((s) => s.kind === 'text' && !s.text.trim());
            if (emptyField || emptyText) {
                return prev.map((s) => {
                    if (emptyText && s.id === emptyText.id) return { ...s, text: label };
                    if (emptyField && s.id === emptyField.id) return { ...s, fieldKey: key };
                    return s;
                });
            }
            rowSlotIdRef.current += 2;
            return [
                ...prev,
                { id: rowSlotIdRef.current - 1, kind: 'text', text: label, fieldKey: '' },
                { id: rowSlotIdRef.current, kind: 'field', text: '', fieldKey: key },
            ];
        });
        setRowComposerOpen(true);
        setSaveMessage(`＋ ${i18n.t('editor.rows.fieldAdded', { label })}`);
    }, []);

    useEffect(() => {
        const doc = iframeRef.current?.contentDocument;
        if (doc?.documentElement) {
            if (placing) doc.documentElement.setAttribute('data-xslt-placing', '');
            else {
                doc.documentElement.removeAttribute('data-xslt-placing');
                doc.querySelectorAll('[data-xslt-drop]').forEach(n => n.removeAttribute('data-xslt-drop'));
            }
        }
        if (!placing) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPlacing(null); };
        document.addEventListener('keydown', onKey);
        doc?.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('keydown', onKey);
            doc?.removeEventListener('keydown', onKey);
        };
    }, [placing]);

    useEffect(() => {
        if (!selectedObject) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                if (movingRef.current) {
                    setMoving(null);
                    setMovingMulti(null);
                } else closeSelection();
                e.stopPropagation();
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [selectedObject, closeSelection]);

    // Sol panelden alan tıklanınca: önizlemedeki karşılığına kaydır, çerçevele
    // ve özellik panelini o öğenin tüm özellikleriyle aç.
    const handleBindingClick = useCallback((b: XsltBinding) => {
        setPreviewSelectedLine(b.line);
        setPreviewSelectedColumn(b.column);
        const index = xsltInstrumented.bindings.indexOf(b);
        const locator: PreviewLocator | null = (b.kind || 'dropdown') !== 'element' && index >= 0
            ? { kind: 'bind', index }
            : null;
        const el = findPreviewElement(locator);
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        openSelection(b, el, locator);
    }, [xsltInstrumented.bindings, findPreviewElement, openSelection]);

    /**
     * Statik metin / element attribute düzenleme (300ms debounce). Dinamik
     * veri alanlarının XPath'i salt okunurdur — veri XML'den gelir.
     */
    const pendingPropertyApplyRef = useRef<(() => void) | null>(null);
    const handleXsltPropertyChange = useCallback((newValue: string) => {
        setPropertyDraft(prev => ({ ...prev, value: newValue }));
        if (propertyDebounceRef.current) clearTimeout(propertyDebounceRef.current);
        const apply = () => {
            propertyDebounceRef.current = null;
            pendingPropertyApplyRef.current = null;
            const sel = selectedObjectRef.current;
            const b = sel?.binding;
            if (!b || (b.kind || 'dropdown') === 'dropdown') return;
            const current = xsltContentRef.current;
            const updated = updateXSLTBinding(current, b, newValue);
            if (updated !== current) {
                xsltContentRef.current = updated;
                editKeyRef.current = `text:${sel.id}`;
                setXsltContent(updated);
            } else {
                console.warn(`[XSLTEditor] XSLT property update no-op (line=${b.line}) — tag multi-line olabilir`);
            }
        };
        pendingPropertyApplyRef.current = apply;
        propertyDebounceRef.current = setTimeout(apply, 300);
    }, []);

    /** Bekleyen (debounce'lu) tüm düzenlemeleri hemen XSLT'ye yazar ve geçmişe işler. */
    const flushAllPendingEdits = useCallback(() => {
        if (propertyDebounceRef.current) clearTimeout(propertyDebounceRef.current);
        pendingPropertyApplyRef.current?.();
        flushSourceEdits();
        recordHistory(xsltContentRef.current);
    }, [flushSourceEdits, recordHistory]);

    const restoreHistory = useCallback((direction: 'undo' | 'redo') => {
        if (design.paid) return;
        flushAllPendingEdits();
        const h = historyRef.current;
        const target = direction === 'undo' ? h.past.pop() : h.future.pop();
        if (target === undefined) return;
        (direction === 'undo' ? h.future : h.past).push(h.current);
        h.current = target;
        h.key = null;
        // Seçim / taşıma eski dokümana ait olabilir; geri yüklenen tasarım temiz açılır.
        setMoving(null);
        setMovingMulti(null);
        setMultiLocators([]);
        pendingBindRangeRef.current = null;
        selectedObjectRef.current = null;
        setSelectedObject(null);
        pendingSelectRef.current = null;
        pendingPreviewScrollRef.current = iframeRef.current?.contentWindow?.scrollY ?? 0;
        xsltContentRef.current = target;
        setXsltContent(target);
        syncHistoryState();
        setSaveStatus('idle');
        setSaveMessage(direction === 'undo' ? `↶ ${i18n.t('editor.history.undone')}` : `↷ ${i18n.t('editor.history.redone')}`);
    }, [design.paid, flushAllPendingEdits, syncHistoryState]);
    const undo = useCallback(() => restoreHistory('undo'), [restoreHistory]);
    const redo = useCallback(() => restoreHistory('redo'), [restoreHistory]);

    /** Ctrl+Z geri al; Ctrl+Y / Ctrl+Shift+Z ileri al. Metin girişlerinde tarayıcıya bırakılır. */
    const undoRedoKeyRef = useRef<(e: KeyboardEvent) => void>(() => {});
    undoRedoKeyRef.current = (e: KeyboardEvent) => {
        if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return;
        const k = e.key.length === 1 ? e.key.toLowerCase() : '';
        const isUndo = (k === 'z' || (!k && e.code === 'KeyZ')) && !e.shiftKey;
        const isRedo = k === 'y' || (!k && e.code === 'KeyY') || ((k === 'z' || (!k && e.code === 'KeyZ')) && e.shiftKey);
        if (!isUndo && !isRedo) return;
        if (isTextEditingTarget(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        if (isUndo) undo();
        else redo();
    };
    const handleUndoRedoKey = useCallback((e: KeyboardEvent) => undoRedoKeyRef.current(e), []);
    useEffect(() => {
        document.addEventListener('keydown', handleUndoRedoKey);
        return () => document.removeEventListener('keydown', handleUndoRedoKey);
    }, [handleUndoRedoKey]);

    /**
     * Editor mount — ref + Monaco API sakla, XSLT autocomplete provider kayıt.
     * 2 provider: XSLT element + UBL-TR XPath (select="..." içinde).
     * (handleEditorMount detayı Sprint 8 Aşama 2 bloğunda — aşağıda).
     */

    // ------------------------------------------------------------------------
    // Sprint 8 Aşama 2 — XSLT autocomplete + lint
    // ------------------------------------------------------------------------

    /**
     * Lint runner — xsltContent değişince 800ms debounce ile lint et,
     * Monaco'ya marker yaz. Tag balance, deprecated, format-number uyarıları.
     */
    useEffect(() => {
        if (activeTab !== 'xslt') return; // sadece XSLT tab'ında lint et
        const monaco = monacoRef.current;
        if (!monaco) return;

        const t = setTimeout(() => {
            const ed = editorRef.current;
            if (!ed) return;
            const model = ed.getModel();
            if (!model) return;

            const issues = lintXslt(xsltContent);
            const markers = issues.map(issue => ({
                severity: issue.severity === 'error'
                    ? monaco.MarkerSeverity.Error
                    : issue.severity === 'warning'
                        ? monaco.MarkerSeverity.Warning
                        : monaco.MarkerSeverity.Info,
                message: issue.message,
                startLineNumber: issue.lineNumber,
                startColumn: issue.column,
                endLineNumber: issue.endLineNumber,
                endColumn: issue.endColumn,
            }));
            monaco.editor.setModelMarkers(model, 'xslt-lint', markers);
        }, 800);

        return () => clearTimeout(t);
    }, [xsltContent, activeTab]);

    /**
     * Editor mount — ref + Monaco API sakla, XSLT autocomplete provider kayıt.
     * 2 provider: XSLT element + UBL-TR XPath (select="..." içinde).
     */
    const handleEditorMount = useCallback((ed: editor.IStandaloneCodeEditor, monaco: typeof import('monaco-editor')) => {
        editorRef.current = ed;
        monacoRef.current = monaco;
        console.log('[XSLTEditor] Monaco editor mount edildi, XSLT provider kayıt ediliyor');

        // ── Provider 1: XSLT element + attribute ─────────────────────────
        // Trigger: < (yeni tag),  (attribute space), = (attribute value start)
        monaco.languages.registerCompletionItemProvider('xml', {
            triggerCharacters: ['<', ' ', '='],
            provideCompletionItems: (model, position) => {
                const line = model.getLineContent(position.lineNumber);
                const beforeCursor = line.substring(0, position.column - 1);

                const word = model.getWordUntilPosition(position);
                const range = {
                    startLineNumber: position.lineNumber,
                    endLineNumber: position.lineNumber,
                    startColumn: word.startColumn,
                    endColumn: word.endColumn,
                };

                // 1. "xsl:" prefix'i — XSLT element öner
                if (beforeCursor.match(/<\s*xsl:$/)) {
                    return {
                        suggestions: XSLT_ELEMENTS.map(el => ({
                            label: el.fullName,
                            kind: monaco.languages.CompletionItemKind.Function,
                            insertText: el.empty
                                ? `${el.name} $1/>$0`
                                : `${el.name} $1>$0</${el.fullName}>`,
                            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                            documentation: {
                                value: `**${el.fullName}**\n\n${el.description}\n\nCommon attrs: ${el.commonAttrs.join(', ') || 'yok'}`,
                                isTrusted: true,
                            },
                            detail: el.fullName,
                            range,
                        })),
                    };
                }

                // 2. "<" — herhangi bir tag açılışı (xsl: veya diğer)
                if (beforeCursor.endsWith('<') || beforeCursor.match(/<\s*$/)) {
                    const suggestions = [
                        ...XSLT_ELEMENTS.map(el => ({
                            label: el.fullName,
                            kind: monaco.languages.CompletionItemKind.Function,
                            insertText: el.empty
                                ? `${el.name} $1/>$0`
                                : `${el.name} $1>$0</${el.fullName}>`,
                            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                            documentation: { value: `${el.description}` },
                            detail: el.fullName,
                            range,
                        })),
                        // HTML template root için
                        {
                            label: 'html',
                            kind: monaco.languages.CompletionItemKind.Snippet,
                            insertText: 'html>$1</html>',
                            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                            documentation: 'HTML kök element',
                            range,
                        },
                    ];
                    return { suggestions };
                }

                // 3. Attribute space (xsl:for-each gibi tag'in içi) — XSLT attribute öner
                if (beforeCursor.match(/<\s*xsl:\w+\s+$/)) {
                    const tagMatch = beforeCursor.match(/<\s*xsl:(\w+)/);
                    const tagName = tagMatch?.[1];
                    const elDef = XSLT_ELEMENTS.find(e => e.name === tagName);
                    if (!elDef) return { suggestions: [] };
                    return {
                        suggestions: elDef.commonAttrs.map(attr => ({
                            label: attr,
                            kind: monaco.languages.CompletionItemKind.Property,
                            insertText: `${attr}="$1"`,
                            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                            documentation: `${elDef.fullName} @${attr}`,
                            range,
                        })),
                    };
                }

                return { suggestions: [] };
            },
        });

        // ── Provider 2: UBL-TR XPath (select="..." içinde) ─────────────
        // Trigger: " (select attribute value start)
        monaco.languages.registerCompletionItemProvider('xml', {
            triggerCharacters: ['"', ':', '/'],
            provideCompletionItems: (model, position) => {
                const line = model.getLineContent(position.lineNumber);
                const beforeCursor = line.substring(0, position.column - 1);

                // select="..." içinde miyiz?
                // Yaklaşık tespit: son olarak select=" açıldı ve henüz " kapanmadı
                const lastQuoteIdx = beforeCursor.lastIndexOf('"');
                const lastOpenIdx = beforeCursor.lastIndexOf('select="');
                if (lastOpenIdx === -1 || lastQuoteIdx > lastOpenIdx) {
                    return { suggestions: [] };
                }

                const word = model.getWordUntilPosition(position);
                const range = {
                    startLineNumber: position.lineNumber,
                    endLineNumber: position.lineNumber,
                    startColumn: word.startColumn,
                    endColumn: word.endColumn,
                };

                return {
                    suggestions: UBL_XPATHS.map(x => ({
                        label: x.xpath,
                        kind: monaco.languages.CompletionItemKind.Field,
                        insertText: x.xpath,
                        documentation: { value: x.description },
                        detail: 'UBL-TR XPath',
                        range,
                    })),
                };
            },
        });
    }, []);

    // ------------------------------------------------------------------------
    // Sprint 11 Aşama 6 — Preview click → editör KOORDİNAT tabanlı scroll + highlight
    // ------------------------------------------------------------------------

    /**
     * XSLT içindeki xsl:value-of / xsl:copy-of binding'lerini parse et.
     * Her binding xpath + offset + line + column içerir (regex tabanlı,
     * XSLT string içindeki GERÇEK pozisyon). xsltContent değiştiğinde
     * yeniden hesapla → renderAndAnnotateXslt bu koordinatları render
     * DOM'a data-line + data-column olarak ekler.
     */
    useEffect(() => {
        setXsltInstrumented(parseXsltInstrumented(xsltContent));
    }, [xsltContent]);

    /**
     * Sprint 11 Aşama 7 — Monaco sol kenarda glyphMargin decoration.
     * Her binding için XSLT satırında küçük mor rozet + hover tooltip
     * (B1 → ./cac:Item/cbc:Name). Kullanıcı editörde hangi satırın
     * annotation'lı olduğunu net görür → haritalama netleşir.
     * glyphMarginWidth: 18 ile sol kenarda ~4px glyph + boşluk bırakılır.
     */
    const bindDecorationIdsRef = useRef<string[]>([]);

    useEffect(() => {
        const ed = editorRef.current;
        const monaco = monacoRef.current;
        if (!ed || !monaco) return;

        const decorations = xsltInstrumented.bindings.map((b, i) => ({
            range: new monaco.Range(b.line, 1, b.line, 1),
            options: {
                glyphMarginClassName: 'xslt-bind-glyph',
                glyphMarginHoverMessage: {
                    value: `**B${i + 1}** → \`${b.xpath}\` _(line ${b.line}:${b.column})_`,
                },
            },
        }));

        const oldIds = bindDecorationIdsRef.current;
        const newIds = ed.deltaDecorations(oldIds, decorations);
        bindDecorationIdsRef.current = newIds;

        return () => {
            if (ed && newIds.length > 0) {
                ed.deltaDecorations(newIds, []);
            }
        };
    }, [xsltInstrumented.bindings]);

    /**
     * Preview click → editör scroll + highlight (koordinat tabanlı).
     * previewSelectedLine/Column state'leri renderAndAnnotateXslt'in
     * eklediği data-line/data-column'dan gelir. XPath ARAMA YOK —
     * %100 doğru sonuç, multi-match sorunu ortadan kalktı.
     */
    useEffect(() => {
        if (previewSelectedLine === null || previewSelectedColumn === null) return;
        const ed = editorRef.current;
        const monaco = monacoRef.current;
        if (!ed || !monaco) return;

        const position = {
            lineNumber: previewSelectedLine,
            column: previewSelectedColumn,
        };
        ed.revealPositionInCenter(position);
        ed.setPosition(position);
        ed.focus();

        // 2 saniye sarı highlight — select="..." pattern'i bul ve highlight'la
        // (Monaco decoration'da tam xpath'i vurgulamak için)
        const model = ed.getModel();
        if (!model) return;
        const fullText = model.getValue();
        const lineStart = model.getOffsetAt({ lineNumber: previewSelectedLine, column: 1 });
        const lineEnd = model.getOffsetAt({ lineNumber: previewSelectedLine + 1, column: 1 }) - 1;
        const lineText = fullText.substring(lineStart, lineEnd);
        const xpathMatch = lineText.match(/select="([^"]+)"/);
        const highlightLen = xpathMatch ? xpathMatch[1].length : Math.min(20, lineText.length - position.column + 1);

        const decorationIds = ed.deltaDecorations([], [
            {
                range: new monaco.Range(
                    position.lineNumber, position.column,
                    position.lineNumber, position.column + highlightLen
                ),
                options: { inlineClassName: 'xslt-click-highlight' },
            },
        ]);
        setTimeout(() => {
            ed.deltaDecorations(decorationIds, []);
        }, 2000);

        console.log(
            `[XSLTEditor] Preview click → line=${previewSelectedLine}:` +
            `column=${previewSelectedColumn} highlight=${highlightLen} chars`
        );
    }, [previewSelectedLine, previewSelectedColumn]);

    /**
     * iframe.contentDocument.body click handler.
     * Tıklanan element'ten data-line + data-column al → state. Bu %100
     * doğru sonuç verir (annotation renderAndAnnotateXslt'te XSLT koordinatına
     * bağlı). XPath arama / multi-match sorunu YOK.
     */
    const handleIframeBodyClick = useCallback((e: Event) => {
        const target = e.target as HTMLElement | null;
        if (!target || typeof target.closest !== 'function') return;
        if (Date.now() < suppressClickUntilRef.current) {
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        const movingLoc = movingRef.current;
        if (movingLoc) {
            e.preventDefault();
            e.stopPropagation();
            const group = movingMultiRef.current;
            setMoving(null);
            setMovingMulti(null);
            const rowMove = isMovingRow(movingLoc) || !!(group?.some((l) => isMovingRow(l)));
            const drop = resolveInsertTarget(target, 'auto', { rowMove });
            if (group && group.length > 1) {
                const withEl = group
                    .map((loc) => {
                        const el = findPreviewElement(loc);
                        return el ? { loc, el } : null;
                    })
                    .filter((x): x is { loc: PreviewLocator; el: HTMLElement } => !!x);
                withEl.sort((a, b) => {
                    const p = a.el.compareDocumentPosition(b.el);
                    if (p & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
                    if (p & Node.DOCUMENT_POSITION_PRECEDING) return 1;
                    return 0;
                });
                for (const item of [...withEl].reverse()) moveTo(item.loc, drop);
            } else {
                moveTo(movingLoc, drop);
            }
            return;
        }
        const placingItem = placingRef.current;
        if (placingItem) {
            e.preventDefault();
            e.stopPropagation();
            if (placeChosen(placingItem, resolveInsertTarget(target, 'auto'))) setPlacing(null);
            return;
        }
        // Sprint 16 Aşama 3 — Tüm elementlere tıklama desteği. Önceki kod
        // sadece data-render-index olan elementlerde çalışıyordu
        // (closest('[data-render-index]') null ise return). e-Fatura-Sablon
        // XSLT'sinde 99 HTML element var ama sadece 38'inde data-render-index
        // var (xsl:value-of ile gelen dinamik veriler). Statik div/table
        // cell/başlık gibi 61 element tıklanamıyordu → Selim "hiçbir objeye
        // tıklayamıyorum" şikayeti. closest bulamazsa target'ın kendisini
        // kullan → tüm element'lere drawer aç.
        const indexedEl = target.closest('[data-render-index]') as HTMLElement | null
            || target;
        let lineAttr = indexedEl.getAttribute('data-line');
        let colAttr = indexedEl.getAttribute('data-column');
        let renderIndex = indexedEl.getAttribute('data-render-index');

        // Sprint 16 Aşama 5b — Statik element'e tıklayınca Monaco scroll.
        // indexedEl data-line yoksa (statik div/td/başlık), en yakın
        // data-render-index'li element'i bul → onun line'ına git.
        // Strateji: (1) parent'ları yukarı tara, (2) yoksa child querySelector.
        // Hiç bulunamazsa scroll yapma (sadece style paneli).
        if (!lineAttr || !colAttr) {
            // (1) Parent'ları yukarı tara
            let p: HTMLElement | null = target.parentElement;
            while (p) {
                const pLine = p.getAttribute('data-line');
                const pCol = p.getAttribute('data-column');
                if (pLine && pCol) {
                    lineAttr = pLine;
                    colAttr = pCol;
                    renderIndex = p.getAttribute('data-render-index');
                    break;
                }
                p = p.parentElement;
            }
            // (2) Hala yoksa child'larda querySelector (ilk data-render-index)
            if ((!lineAttr || !colAttr) && typeof target.querySelector === 'function') {
                const child = target.querySelector('[data-render-index]');
                if (child) {
                    lineAttr = child.getAttribute('data-line');
                    colAttr = child.getAttribute('data-column');
                    renderIndex = child.getAttribute('data-render-index');
                }
            }
        }

        if (lineAttr && colAttr) {
            const line = Number(lineAttr);
            const column = Number(colAttr);
            if (!isNaN(line) && !isNaN(column)) {
                setPreviewSelectedLine(line);
                setPreviewSelectedColumn(column);
            }
        }
        e.preventDefault();
        e.stopPropagation();
        const additive = !!(e as MouseEvent).ctrlKey || !!(e as MouseEvent).metaKey;
        // renderIndex yukarıda parent/child taramasıyla doldurulmuş olabilir;
        // seçimin XSLT karşılığı yalnızca öğenin kendi annotation'ından çözülür.
        const ownIndex = indexedEl.getAttribute('data-render-index');
        const objEl = target.closest<HTMLElement>('[data-xslt-obj]');
        let locator: PreviewLocator | null = null;
        let binding: XsltBinding | null = null;
        if (objEl) {
            openSelection(null, objEl, { kind: 'obj', id: objEl.getAttribute('data-xslt-obj') || '' }, additive);
            return;
        }
        // İsimli şablondaki değer (tarih, birim, kod...) her çağrıda ayrı yerde basılır;
        // taşınacak olan, önizlemede değeri saran çağrı yerindeki öğedir.
        const viaCaller = ownIndex !== null && !bindPlacement(xsltContentRef.current, Number(ownIndex)).tag
            && !!indexedEl.closest('[data-xsrc]');
        if (ownIndex !== null && !viaCaller) {
            const index = Number(ownIndex);
            locator = { kind: 'bind', index };
            binding = bindingsRef.current[index] ?? null;
        } else if (indexedEl.tagName.toLowerCase() === 'img') {
            const src = indexedEl.getAttribute('src') || '';
            const sameSrc = Array.from(indexedEl.ownerDocument.querySelectorAll('img'))
                .filter(img => img.getAttribute('src') === src);
            locator = { kind: 'img', src, ordinal: sameSrc.indexOf(indexedEl as HTMLImageElement) };
        } else {
            const srcEl = indexedEl.closest<HTMLElement>('[data-xsrc]');
            const ordinal = Number(srcEl?.getAttribute('data-xsrc'));
            if (srcEl && Number.isInteger(ordinal)) {
                const same = Array.from(srcEl.ownerDocument.querySelectorAll(`[data-xsrc="${ordinal}"]`));
                locator = { kind: 'el', ordinal, nth: Math.max(0, same.indexOf(srcEl)) };
                openSelection(null, srcEl, locator, additive);
                return;
            }
        }
        openSelection(binding, indexedEl, locator, additive);
        console.log(`[XSLTEditor] Preview click → ${indexedEl.tagName} render-index=${renderIndex ?? '(yok — sadece stil paneli)'}`);
    }, [openSelection, moveTo, bindPlacement, placeChosen, isMovingRow, findPreviewElement]);

    /**
     * iframe yüklendiğinde:
     * 1. Content height ölç → 3 zaman noktasında (hemen + 50ms + 300ms)
     *    font/image yüklendikten sonra doğru scrollHeight. setIframeContentHeight
     *    debug amaçlı (style'a bağlanmadı — Sprint 10 A2c).
     * 2. Click listener bağla → preview click → editör scroll/highlight
     *    (Sprint 10 Aşama 2b, defensive: capture:true + setTimeout retry).
     *
     * iframe.contentDocument.body bazen ilk render'da null olabiliyor
     * (React render race). Bu yüzden useEffect yerine iframe onLoad event'i
     * kullanıyoruz — srcDoc her değiştiğinde tetiklenir.
     *
     * Sprint 10 Aşama 2c (2026-10-03): iframe.style.height artık KALDIRILDI.
     * iframe natural height (content'in gerçek yüksekliği) kullanılıyor;
     * iframe.style.overflow = 'hidden' → iframe kendi scroll'u yok,
     * container overflow:auto hem yatay hem dikey scroll'u tetikler.
     * Önceki yaklaşım (iframe.style.height = scrollHeight + iframe kendi
     * scroll) container'a scroll geçirmiyordu — Selim'in test ekranında
     * sağ ve alt kesik görünüyordu.
     */
    /**
     * Zoom'u iframe dokümanına uygular. Antrepo XSLT'lerinde body sabit
     * genişlikte (793px) olduğu için zoom uygulanmazsa sayfa geniş önizleme
     * alanında dar bir şerit olarak sola yaslı kalıyordu. Body ayrıca yatayda
     * ortalanır.
     */
    const applyPreviewZoom = useCallback((zoom: number) => {
        const doc = iframeRef.current?.contentDocument;
        if (!doc || !doc.documentElement) return;
        if (doc.head && !doc.getElementById('__xslt-preview-layout')) {
            const style = doc.createElement('style');
            style.id = '__xslt-preview-layout';
            style.textContent = 'body{margin-left:auto !important;margin-right:auto !important;}'
                + '[data-edesign-hidden]{display:none !important;width:0 !important;height:0 !important;min-width:0 !important;min-height:0 !important;margin:0 !important;padding:0 !important;border:none !important;outline:none !important;overflow:hidden !important;}'
                + '[data-xslt-selected]{outline:2px solid #f59e0b !important;outline-offset:2px;}'
                + '[data-xslt-multi]{outline:2px solid #6366f1 !important;outline-offset:2px;}'
                + '[data-xslt-selected][data-xslt-multi]{outline:2px solid #f59e0b !important;outline-offset:2px;}'
                + '[data-xslt-obj],img[data-xslt-selected],[data-xslt-movable]{cursor:move !important;}[data-xslt-obj]:hover{outline:2px dashed #6366f1;outline-offset:2px;}'
                + '[data-edesign-hidden]:hover,[data-edesign-hidden][data-xslt-selected],[data-edesign-hidden][data-xslt-multi]{outline:none !important;}'
                + '[data-xslt-dragging]{opacity:0.85;outline:2px solid #10b981 !important;}'
                + '[data-xslt-drop=inside]{outline:2px dashed #10b981 !important;outline-offset:-2px;background-color:rgba(16,185,129,0.08) !important;}'
                + '[data-xslt-drop=after]{box-shadow:0 3px 0 0 #10b981 !important;}'
                /* Boş alan rozeti: donmuş width/height ile büyük kutu bırakmasın (üst üste binme). */
                + '[data-empty-label]{display:inline-block;width:auto !important;height:auto !important;max-width:14em;min-width:40px;min-height:12px;padding:0 4px;outline:1px dashed #a78bfa;outline-offset:1px;background-color:rgba(167,139,250,0.10);vertical-align:middle;overflow:hidden;}'
                + '[data-empty-label]::before{content:attr(data-empty-label);font:italic 9px/12px system-ui,sans-serif;color:#7c3aed;letter-spacing:0;text-transform:none;}'
                + 'html[data-xslt-placing] *{cursor:crosshair !important;}'
                + '#__xslt-design-bands,#__xslt-a4-guide{user-select:none;-webkit-user-select:none;}'
                + '#__xslt-a4-guide{pointer-events:none !important;}';
            doc.head.appendChild(style);
        }
        doc.documentElement.style.setProperty('zoom', String(zoom));
    }, []);

    const bandLabels = useCallback((): Record<DesignBandId, string> => ({
        pageHeader: i18n.t('editor.bands.pageHeader'),
        master: i18n.t('editor.bands.master'),
        columnHeader: i18n.t('editor.bands.columnHeader'),
        detail: i18n.t('editor.bands.detail'),
        footer: i18n.t('editor.bands.footer'),
    }), []);

    /** Önizlemedeki gerçek konum/ölçüleri tek seferde XSLT’ye yazar (kayıt/indirme öncesi). */
    const persistLiveLayoutToXslt = useCallback(() => {
        flushSourceEdits();
        const doc = iframeRef.current?.contentDocument;
        if (!doc?.body) return;
        let next = stripBandTranslateYFromXslt(xsltContentRef.current);
        const props = [
            'position', 'left', 'top', 'right', 'bottom',
            'width', 'height', 'box-sizing',
            'margin-top', 'margin-left', 'margin-right', 'margin-bottom',
            'z-index',
        ] as const;
        const writeEl = (el: HTMLElement, locator: PreviewLocator) => {
            for (const prop of props) {
                const v = el.style.getPropertyValue(prop);
                if (!v) continue;
                const tag = resolveSourceTag(next, locator);
                if (!tag) return;
                next = setTagStyleProperty(next, tag, prop, v);
            }
            if ((el.style.position === 'absolute' || el.style.position === 'fixed')) {
                const cell = el.closest('td, th') as HTMLElement | null;
                if (cell && cell !== el && cell.hasAttribute('data-xsrc')) {
                    const cellTag = findLiteralTagByOrdinal(next, Number(cell.getAttribute('data-xsrc')));
                    if (cellTag && !/\bposition\s*:/.test(next.slice(cellTag.start, cellTag.end))) {
                        next = setTagStyleProperty(next, cellTag, 'position', 'relative');
                    }
                }
            }
        };
        for (const el of Array.from(doc.querySelectorAll<HTMLElement>('[data-xslt-obj]'))) {
            const id = el.getAttribute('data-xslt-obj');
            if (id) writeEl(el, { kind: 'obj', id });
        }
        // Serbest absolute (obj kimliği olmayan) literal’ler
        for (const el of Array.from(doc.querySelectorAll<HTMLElement>('[data-xsrc]'))) {
            if (el.hasAttribute('data-xslt-obj')) continue;
            const pos = el.style.position;
            if (pos !== 'absolute' && pos !== 'fixed') continue;
            if (el.closest('td, th') === el) continue;
            const ordinal = Number(el.getAttribute('data-xsrc'));
            if (!Number.isInteger(ordinal)) continue;
            const same = doc.querySelectorAll(`[data-xsrc="${ordinal}"]`);
            writeEl(el, { kind: 'el', ordinal, nth: Math.max(0, Array.from(same).indexOf(el)) });
        }
        // Alt bant objelerini kaynağa işaretle: teslimde (editör + liste +
        // Shopify) akışa çevrilirler; işaret yoksa satır sayısı artınca
        // absolute obje satırların üstüne biner. Bant üstüne taşınan
        // objenin işareti kaldırılır. Önizleme ölçülemiyorsa dokunma.
        {
            const anchorPage = pageRootOf(doc) || doc.body;
            const footerIds = anchorPage.getBoundingClientRect().height > 0 ? footerObjectIds() : null;
            if (footerIds) {
                for (const el of Array.from(doc.querySelectorAll<HTMLElement>('[data-xslt-obj]'))) {
                    const id = el.getAttribute('data-xslt-obj');
                    if (!id) continue;
                    const tag = findObjTag(next, id);
                    if (!tag) continue;
                    const tagText = next.slice(tag.start, tag.end);
                    if (footerIds.has(id) && !tagText.includes('data-edesign-anchor')) {
                        next = setTagAttribute(next, tag, 'data-edesign-anchor', 'footer');
                    } else if (!footerIds.has(id) && tagText.includes('data-edesign-anchor')) {
                        const cleaned = tagText.replace(/\sdata-edesign-anchor\s*=\s*(["'])footer\1/, '');
                        if (cleaned !== tagText) next = next.slice(0, tag.start) + cleaned + next.slice(tag.end);
                    }
                }
            }
        }
        if (next !== xsltContentRef.current) {
            xsltContentRef.current = next;
            editKeyRef.current = `persist-layout:${Date.now()}`;
            setXsltContent(next);
        }
    }, [flushSourceEdits, resolveSourceTag, footerObjectIds]);

    persistLiveLayoutToXsltRef.current = persistLiveLayoutToXslt;

    const locatorOfBandEl = useCallback((el: HTMLElement): PreviewLocator | null => {
        const doc = el.ownerDocument;
        const objId = el.getAttribute('data-xslt-obj');
        if (objId) return { kind: 'obj', id: objId };
        const ri = el.getAttribute('data-render-index');
        if (ri != null && ri !== '' && !Number.isNaN(Number(ri))) return { kind: 'bind', index: Number(ri) };
        let node: HTMLElement | null = el;
        while (node && node !== doc.body) {
            const xsrc = node.getAttribute('data-xsrc');
            if (xsrc != null && xsrc !== '' && !Number.isNaN(Number(xsrc))) {
                const same = doc.querySelectorAll(`[data-xsrc="${xsrc}"]`);
                const nth = Math.max(0, Array.from(same).indexOf(node));
                return { kind: 'el', ordinal: Number(xsrc), nth };
            }
            node = node.parentElement;
        }
        return null;
    }, []);

    /** Bant sınırı sürüklenince: oranları sakla + alttaki absolute objeleri XSLT’ye yaz. */
    const commitBandShift = useCallback((layout: DesignBandLayout, snaps: BandShiftSnapshot[]) => {
        bandAdjustedRef.current = true;
        bandLayoutRef.current = layout;
        saveBandLayout(layout, bandStorageId, true);
        setBandLayout(layout);

        const deltaOf = (s: BandShiftSnapshot) => {
            if (s.kind === 'margin') return (parseFloat(s.el.style.marginTop) || 0) - s.base;
            return (parseFloat(s.el.style.top) || 0) - s.base;
        };
        const movedSnaps = snaps.filter((s) => Math.abs(deltaOf(s)) > 0.5);
        if (!movedSnaps.length) {
            setSaveMessage(
                snaps.length
                    ? i18n.t('editor.bands.heightAdjusted')
                    : `⚠ ${i18n.t('editor.bands.noneBelow')}`,
            );
            return;
        }

        flushSourceEdits();
        let next = stripBandRelativeFromXslt(stripBandTranslateYFromXslt(xsltContentRef.current));
        let moved = 0;
        for (const s of movedSnaps) {
            // Relative top asla XSLT’ye yazılmaz (eski Detail kayması).
            if (s.kind === 'relative') {
                s.el.style.removeProperty('top');
                s.el.style.removeProperty('left');
                s.el.style.removeProperty('position');
                continue;
            }
            const loc = locatorOfBandEl(s.el);
            if (!loc) continue;
            if (s.kind === 'margin') {
                // Kalem tablosu: yalnız margin-top (position:relative+top yok).
                const mt = formatLength(parseFloat(s.el.style.marginTop) || 0, 'px');
                s.el.style.marginTop = mt;
                const tag = resolveSourceTag(next, loc);
                if (tag) {
                    next = setTagStyleProperty(next, tag, 'margin-top', mt);
                    moved += 1;
                }
                continue;
            }
            // Tablo iskeleti absolute yapılmaz.
            if (/^(table|thead|tbody|tfoot|tr|td|th|caption|colgroup|col)$/i.test(s.el.tagName)) {
                continue;
            }
            const left = formatLength(parseFloat(s.el.style.left) || s.left, 'px');
            const top = formatLength(parseFloat(s.el.style.top) || s.base, 'px');
            if (s.el.style.position !== 'absolute' && s.el.style.position !== 'fixed') {
                s.el.style.position = 'absolute';
            }
            s.el.style.left = left;
            s.el.style.top = top;
            for (const [prop, v] of [['position', 'absolute'], ['left', left], ['top', top]] as const) {
                const tag = resolveSourceTag(next, loc);
                if (!tag) break;
                next = setTagStyleProperty(next, tag, prop, v);
            }
            moved += 1;
        }
        if (next !== xsltContentRef.current) {
            xsltContentRef.current = next;
            editKeyRef.current = `band-shift:${Date.now()}`;
            setXsltContent(next);
        }
        if (moved > 0) {
            setSaveMessage(`↕ ${i18n.t('editor.bands.shifted', { count: moved })}`);
            setPositionRev((r) => r + 1);
        } else {
            setSaveMessage(i18n.t('editor.bands.heightAdjusted'));
        }
    }, [bandStorageId, flushSourceEdits, locatorOfBandEl, resolveSourceTag]);

    const refreshBandOverlay = useCallback(() => {
        const doc = iframeRef.current?.contentDocument;
        if (!doc?.body) return;
        const page = pageRootOf(doc) || doc.body;
        // Kullanıcı ayarlamadıysa QR / kolon başlığı / satıra göre otomatik hizala.
        // Ayarladıysa sürüklenen oranları koru (içerik ezilmez).
        let layout = bandLayoutRef.current;
        // Sürükleme veya kullanıcı ayarı varken otomatik çıkarım yapma.
        if (!bandAdjustedRef.current && !isDesignBandDragging()) {
            const xslt = xsltContentRef.current;
            const isLine = (table: HTMLTableElement) => tableHasLineRows(table, xslt);
            layout = inferPilotBandLayout(page)
                ?? inferBandLayoutFromPage(page, isLine);
            bandLayoutRef.current = layout;
        }
        // Önceki bant sürüklemenin tabloya yazdığı relative top kalıntısını temizle.
        stripBandRelativeFromFlow(page);
        assignPreviewBands(page, layout, (table) => tableHasLineRows(table, xsltContentRef.current));
        syncA4PageGuide(page, true);
        syncDesignBandOverlay(
            page,
            layout,
            bandLabels(),
            bandsVisibleRef.current,
            {
                getLayout: () => bandLayoutRef.current,
                setLayoutLive: (next) => { bandLayoutRef.current = next; },
                onDragEnd: commitBandShift,
                scaleOf: clientScale,
                isLineTable: (table) => tableHasLineRows(table, xsltContentRef.current),
            },
        );
    }, [bandLabels, commitBandShift]);

    const fitZoomToContainer = useCallback(() => {
        // Genişliğe sığdır: fatura önizleme alanını yatayda doldurur, dikeyde
        // iframe içinde kaydırılır. Genişlik+yükseklik birlikte sığdırıldığında
        // (eski min(scaleW, scaleH)) A4 sayfa okunamayacak kadar küçülüyordu.
        const iframe = iframeRef.current;
        if (!iframe) return 1.0;
        const doc = iframe.contentDocument;
        if (!doc || !doc.body || !doc.documentElement) return 1.0;
        const root = doc.documentElement;
        const prevZoom = root.style.getPropertyValue('zoom');
        root.style.setProperty('zoom', '1');
        const body = doc.body;
        const contentWidth = Math.max(body.scrollWidth, body.offsetWidth);
        if (prevZoom) root.style.setProperty('zoom', prevZoom);
        else root.style.removeProperty('zoom');
        // 20px dikey scrollbar payı + her iki yanda 16px kenar boşluğu
        const availableWidth = iframe.clientWidth - 20;
        const naturalWidth = contentWidth + 32;
        if (naturalWidth <= 0 || availableWidth <= 0) return 1.0;
        const scale = availableWidth / naturalWidth;
        return Math.min(2.0, Math.max(0.25, Math.round(scale * 100) / 100));
    }, []);

    useEffect(() => {
        applyPreviewZoom(previewZoom);
    }, [previewZoom, applyPreviewZoom]);

    useEffect(() => {
        refreshBandOverlay();
    }, [bandLayout, bandsVisible, previewHtml, iframeLoadCount, refreshBandOverlay]);

    useEffect(() => {
        const container = previewContainerRef.current;
        if (!container || typeof ResizeObserver === 'undefined') return;
        let frame = 0;
        const observer = new ResizeObserver(() => {
            if (!autoFitRef.current) return;
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => setPreviewZoom(fitZoomToContainer()));
        });
        observer.observe(container);
        return () => {
            cancelAnimationFrame(frame);
            observer.disconnect();
        };
    }, [fitZoomToContainer]);

    const handleIframeLoad = useCallback(() => {
        const iframe = iframeRef.current;
        if (!iframe) return;
        const doc = iframe.contentDocument;
        if (!doc) return;

        const bindListener = () => {
            const body = doc.body;
            if (!body) {
                console.warn('[XSLTEditor] iframe.body null — 100ms sonra retry');
                setTimeout(bindListener, 100);
                return;
            }

            // (1) İçerik yüksekliğini ölç — 3 zaman noktası:
            // - hemen (ilk DOM hazır)
            // - 50ms (paint sonrası font/layout)
            // - 300ms (image/font async yüklendikten sonra)
            const measureHeight = () => {
                const h = body.scrollHeight || body.offsetHeight || 800;
                setIframeContentHeight(h);
                console.log(`[XSLTEditor] iframe measured — body.scrollHeight=${h}px`);
            };
            // Kalem tablosu: canlı layout’ta çizgiden çizgiye aralığı ölç, fazla satırları sil.
            const liveCollapse = collapseExtraLineRowsInLiveDocument(doc, 1);
            if (liveCollapse.hidden > 0) {
                setPreviewLineLimit({
                    total: Math.max(liveCollapse.dataRows, 1 + liveCollapse.hidden),
                    kept: 1,
                });
            }

            measureHeight();
            setTimeout(measureHeight, 50);
            setTimeout(measureHeight, 300);

            // (2) Click listener bağla (capture:true → draggable content'te bile click yakalanır)
            // Sprint 16 — Event delegation: doc.addEventListener (body yerine).
            // Büyük XSLT'lerde body yavaş hazırlanıyor → body.addEventListener
            // kayboluyor. doc.addEventListener her zaman aktif.
            doc.addEventListener('click', handleIframeBodyClick, { capture: true });
            console.log('[XSLTEditor] iframe click listener attached (doc, capture:true)');
            setIframeLoadCount(c => c + 1);

            // (3) srcDoc her değiştiğinde yeni doküman gelir — mevcut zoom'u
            // hemen uygula (titreme olmasın), auto-fit açıksa 350ms sonra
            // (measureHeight 300ms + 50ms pay) genişliğe göre yeniden sığdır.
            applyPreviewZoom(previewZoomRef.current);
            // Eski bant translateY + kaçmış absolute’leri TEK XSLT yazımında düzelt
            // (her objede setXsltContent → yeniden çizim üst üste binmeye yol açıyordu).
            {
                const page = pageRootOf(doc) || doc.body;
                const nRel = stripBandRelativeFromFlow(page);
                const nDom = stripBrokenBandTransforms(doc) + nRel;
                let next = stripBandRelativeFromXslt(stripBandTranslateYFromXslt(xsltContentRef.current));
                const writePos = (el: HTMLElement, id: string, left: string, top: string) => {
                    const loc: PreviewLocator = { kind: 'obj', id };
                    for (const [prop, v] of [['position', 'absolute'], ['left', left], ['top', top]] as const) {
                        const tag = resolveSourceTag(next, loc);
                        if (!tag) return;
                        next = setTagStyleProperty(next, tag, prop, v);
                    }
                    const cell = el.closest('td, th') as HTMLElement | null;
                    if (cell && cell !== el && cell.hasAttribute('data-xsrc')) {
                        const cellTag = findLiteralTagByOrdinal(next, Number(cell.getAttribute('data-xsrc')));
                        if (cellTag && !/\bposition\s*:/.test(next.slice(cellTag.start, cellTag.end))) {
                            next = setTagStyleProperty(next, cellTag, 'position', 'relative');
                        }
                    }
                };
                const escaped = Array.from(doc.querySelectorAll<HTMLElement>('[data-xslt-obj]'))
                    .filter((n) => absoluteEscapedFromCell(n));
                for (const n of escaped) {
                    const id = n.getAttribute('data-xslt-obj') ?? '';
                    if (!id) continue;
                    const unit = parseLength(n.style.left || '').unit;
                    const p = pinAbsolute(n);
                    writePos(n, id, formatLength(p.left, unit), formatLength(p.top, unit));
                }
                let strayCount = 0;
                if (!designPaidRef.current) {
                    const stray = Array.from(doc.querySelectorAll<HTMLElement>('[data-xslt-obj]'))
                        .filter(n => n.style.position === 'absolute' && needsPageAnchor(n) && !inTableCellFlow(n));
                    for (const n of stray) {
                        const id = n.getAttribute('data-xslt-obj') ?? '';
                        if (!id) continue;
                        const unit = parseLength(n.style.left || '').unit;
                        const p = pinAbsolute(n);
                        writePos(n, id, formatLength(p.left, unit), formatLength(p.top, unit));
                        strayCount += 1;
                    }
                }
                if (next !== xsltContentRef.current) {
                    xsltContentRef.current = next;
                    editKeyRef.current = `layout-fix:${Date.now()}`;
                    setXsltContent(next);
                    if (escaped.length) setSaveMessage(`📌 ${i18n.t('editor.position.cellReanchored', { count: escaped.length })}`);
                    else if (strayCount) setSaveMessage(`📌 ${i18n.t('editor.position.reanchored', { count: strayCount })}`);
                    else if (nDom > 0) setSaveMessage(`🧹 ${i18n.t('editor.bands.cleanedTransforms')}`);
                } else if (nDom > 0) {
                    setSaveMessage(`🧹 ${i18n.t('editor.bands.cleanedTransforms')}`);
                }
            }
            refreshBandOverlay();
            // Örnek XML'de değeri olmayan alan objesi önizlemede kesikli kutuyla gösterilir (yalnız editörde).
            // Gizli alanlara uygulanmaz; absolute/donmuş ölçü boşken büyük kutu bırakmasın diye küçültülür.
            doc.querySelectorAll<HTMLElement>('[data-obj-kind="field"]').forEach(n => {
                n.removeAttribute('data-empty-label');
                if (n.hasAttribute('data-edesign-hidden') || n.closest('[data-edesign-hidden]')) return;
                const view = doc.defaultView;
                const cs = view?.getComputedStyle(n);
                if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return;
                if ((n.textContent ?? '').trim() || n.querySelector('img')) return;
                const key = n.getAttribute('data-field') ?? '';
                n.setAttribute('data-empty-label', catalogRef.current.find(f => f.key === key)?.label ?? key.split('/').pop() ?? '');
                // Donmuş px ölçü + boş rozet = sayfada kaymış büyük kare; yalnız önizlemede küçült.
                if (n.style.position === 'absolute' || n.style.position === 'fixed' || n.getAttribute('data-xslt-size-frozen') === '1') {
                    n.style.width = 'auto';
                    n.style.height = 'auto';
                    n.style.minWidth = '';
                    n.style.minHeight = '';
                }
            });
            if (placingRef.current) doc.documentElement.setAttribute('data-xslt-placing', '');
            // Yeniden render sonrası seçili öğeyi yeni dokümanda tekrar bul
            // ve önceki kaydırma konumuna dön.
            const sel = selectedObjectRef.current;
            if (sel?.locator) {
                const el = findPreviewElement(sel.locator);
                const binding = sel.locator.kind === 'bind' ? bindingsRef.current[sel.locator.index] ?? sel.binding : sel.binding;
                if (el !== sel.element || binding !== sel.binding) {
                    const updated = { ...sel, element: el, binding };
                    selectedObjectRef.current = updated;
                    setSelectedObject(updated);
                }
            }
            doc.defaultView?.scrollTo(0, previewScrollRef.current);
            let toSelect = pendingSelectRef.current;
            pendingSelectRef.current = null;
            const movedRange = pendingBindRangeRef.current;
            pendingBindRangeRef.current = null;
            if (movedRange) {
                const inside = bindingSourceOffsets(xsltContentRef.current, bindingsRef.current)
                    .map((o, i): [number | null, number] => [o, i])
                    .filter((x): x is [number, number] => x[0] !== null && x[0] >= movedRange.start && x[0] < movedRange.end)
                    .sort((a, b) => a[0] - b[0]);
                const hit = inside[movedRange.nth] ?? inside[0];
                if (hit) toSelect = { kind: 'bind', index: hit[1] };
                else {
                    selectedObjectRef.current = null;
                    setSelectedObject(null);
                }
            }
            const newEl = toSelect ? findPreviewElement(toSelect) : null;
            if (newEl && toSelect) {
                newEl.scrollIntoView({ block: 'center' });
                openSelection(toSelect.kind === 'bind' ? bindingsRef.current[toSelect.index] ?? null : null, newEl, toSelect);
            }
            setTimeout(() => {
                if (!autoFitRef.current) return;
                const zoom = fitZoomToContainer();
                setPreviewZoom(zoom);
                applyPreviewZoom(zoom);
                console.log(`[XSLTEditor] auto-fit zoom=${zoom.toFixed(2)}`);
            }, 350);
        };

        bindListener();
    }, [handleIframeBodyClick, fitZoomToContainer, applyPreviewZoom, findPreviewElement, openSelection, resolveSourceTag, refreshBandOverlay]);

    /**
     * iframe onLoad → handleIframeLoad. previewHtml değiştiğinde iframe
     * yeniden yüklenir → onLoad yeniden tetiklenir.
     * Eski useEffect [previewHtml] kaldırıldı (race condition + cleanup karışıktı).
     */
    useEffect(() => {
        const iframe = iframeRef.current;
        if (!iframe) return;
        const doc = iframe.contentDocument;
        if (!doc || !doc.body) return;

        // Önceki listener varsa temizle
        doc.removeEventListener('click', handleIframeBodyClick, { capture: true });
        // Yeniden bağla (previewHtml değişti, yeni body)
        const body = doc.body;
        const scrollH = body.scrollHeight || body.offsetHeight || 800;
        setIframeContentHeight(scrollH);
        // HTML aşaması kaçırdıysa: canlıda çizgi aralığını ölçüp fazla kalemleri sil.
        {
            const liveCollapse = collapseExtraLineRowsInLiveDocument(doc, 1);
            if (liveCollapse.hidden > 0) {
                setPreviewLineLimit({
                    total: Math.max(liveCollapse.dataRows, 1 + liveCollapse.hidden),
                    kept: 1,
                });
            }
        }
        // Sprint 16 — Event delegation: doc.addEventListener (body yerine).
        // Büyük XSLT'lerde (Antrepo 130k chars) body yavaş hazırlanıyor veya
        // re-render'da body'si değişebiliyor → body'sine bind listener kayboluyor.
        // document'te bind → her zaman çalışır, body değişse bile.
        doc.addEventListener('click', handleIframeBodyClick, { capture: true });
        // Sürükle-bırak ve taşıma modunda bırakılacak yer önizlemede işaretlenir.
        const markDropTarget = (t: InsertTarget | null) => {
            doc.querySelectorAll('[data-xslt-drop]').forEach(n => {
                if (n !== t?.el) n.removeAttribute('data-xslt-drop');
            });
            t?.el.setAttribute('data-xslt-drop', t.position);
        };
        const dragOverHandler = (e: DragEvent) => {
            const dt = e.dataTransfer;
            if (dt && (dt.types.includes('text/x-xslt-element') || dt.types.includes('text/x-xslt-field') || dt.types.includes('text/x-xslt-bind'))) {
                e.preventDefault();
                dt.dropEffect = dt.types.includes('text/x-xslt-bind') ? 'move' : 'copy';
                markDropTarget(resolveInsertTarget(e.target as Element, 'auto'));
            }
        };
        const dragLeaveHandler = (e: DragEvent) => {
            if (!e.relatedTarget) markDropTarget(null);
        };
        const dropHandler = (e: DragEvent) => {
            const type = e.dataTransfer?.getData('text/x-xslt-element') as XsltInsertType | 'formula' | 'karekod' | 'barcode' | 'chart' | 'sharebar' | '';
            const fieldKey = e.dataTransfer?.getData('text/x-xslt-field') ?? '';
            const bindIndex = e.dataTransfer?.getData('text/x-xslt-bind') ?? '';
            markDropTarget(null);
            if (!type && !fieldKey && !bindIndex) return;
            e.preventDefault();
            e.stopPropagation();
            const target = resolveInsertTarget(e.target as Element, 'auto');
            if (type === 'sharebar') insertShareBar(target);
            else if (type) insertObject(type, target);
            else if (fieldKey) insertField(fieldKey, target);
            else moveBinding(Number(bindIndex), target);
        };
        const moveOverHandler = (e: MouseEvent) => {
            if (movingRef.current || placingRef.current) {
                const loc = movingRef.current;
                const rowMove = !!(loc && loc.kind === 'el' && findLiteralTagByOrdinal(xsltContentRef.current, loc.ordinal)?.name.toLowerCase() === 'tr');
                markDropTarget(resolveInsertTarget(e.target as Element, 'auto', { rowMove }));
            }
        };
        // Eklenen objeler (ve seçili resim) önizlemede sürüklenerek konumlandırılır.
        type DragCompanion = { el: HTMLElement; locator: PreviewLocator; left: number; top: number };
        type DragState = {
            el: HTMLElement; locator: PreviewLocator; sx: number; sy: number; started: boolean;
            mode: PositionMode; unit: PositionUnit; left: number; top: number; scale: number;
            /** Hücredeki veri: önizlemede kopyası sürüklenir, bırakınca değer hücreden ayrılıp oraya sabitlenir. */
            source?: HTMLElement;
            /** Çoklu seçimde birlikte taşınan diğer öğeler. */
            companions?: DragCompanion[];
            /** Özet/alt toplam satırı: absolute değil, kardeş <tr> sırası. */
            summaryRow?: boolean;
            /** SATICI/SAYIN veya kalem tablosu: tüm <table> relative kaydırılır. */
            cardTable?: boolean;
            lastX?: number;
            lastY?: number;
            originOpacity?: string;
        };
        let drag: DragState | null = null;
        /** Kart veya kalem tablosu: yalnız <table> seçiliyken relative blok kaydır. */
        const beginBlockTableDrag = (from: HTMLElement, ev: MouseEvent): boolean => {
            if (design.paid) return false;
            const xslt = xsltContentRef.current;
            const ctx = findCardTableContext(from, xslt) ?? findLineItemTableContext(from, xslt);
            if (!ctx || from !== ctx.table) return false;
            const ordinal = Number(ctx.table.getAttribute('data-xsrc'));
            if (Number.isNaN(ordinal)) return false;
            if (!placementOfElement(xslt, ordinal).movable) return false;
            const same = Array.from(ctx.table.ownerDocument.querySelectorAll(`[data-xsrc="${ordinal}"]`));
            ev.preventDefault();
            drag = {
                el: ctx.table,
                locator: { kind: 'el', ordinal, nth: Math.max(0, same.indexOf(ctx.table)) },
                sx: ev.clientX, sy: ev.clientY, started: false,
                mode: 'relative', unit: 'px', left: 0, top: 0, scale: 1,
                cardTable: true, lastX: ev.clientX, lastY: ev.clientY,
            };
            return true;
        };
        /** Özet satır hücresi seçiliyse sürükleme birimi = tüm <tr>. */
        const beginSummaryRowDrag = (from: HTMLElement, ev: MouseEvent): boolean => {
            if (design.paid) return false;
            const ctx = findSummaryTableContext(from, xsltContentRef.current);
            if (!ctx?.row?.hasAttribute('data-xsrc')) return false;
            const ordinal = Number(ctx.row.getAttribute('data-xsrc'));
            if (Number.isNaN(ordinal)) return false;
            const same = Array.from(ctx.row.ownerDocument.querySelectorAll(`[data-xsrc="${ordinal}"]`));
            ev.preventDefault();
            drag = {
                el: ctx.row,
                locator: { kind: 'el', ordinal, nth: Math.max(0, same.indexOf(ctx.row)) },
                sx: ev.clientX, sy: ev.clientY, started: false,
                mode: 'static', unit: 'px', left: 0, top: 0, scale: 1,
                summaryRow: true, lastX: ev.clientX, lastY: ev.clientY,
            };
            return true;
        };
        const dropDetached = (d: DragState & { source: HTMLElement }) => {
            const ghost = d.el;
            const probe = doc.createElement('span');
            probe.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;';
            const previewRules = Array.from(doc.styleSheets).flatMap(s => {
                try { return Array.from(s.cssRules); } catch { return []; }
            }).filter((r): r is CSSStyleRule => 'selectorText' in r
                && (r as CSSStyleRule).selectorText === '[data-render-index]' && (r as CSSStyleRule).style.position === 'relative');
            previewRules.forEach(r => r.style.removeProperty('position'));
            d.source.appendChild(probe);
            const g = ghost.getBoundingClientRect();
            const o = probe.getBoundingClientRect();
            probe.remove();
            previewRules.forEach(r => r.style.setProperty('position', 'relative'));
            ghost.remove();
            const left = Math.round((g.left - o.left) / d.scale);
            const top = Math.round((g.top - o.top) / d.scale);
            if (d.locator.kind !== 'bind') return;
            const index = d.locator.index;
            flushSourceEditsRef.current();
            const srcBox = d.source;
            const size = freezeRenderedSize(srcBox);
            const sizeCss = size
                ? `box-sizing:${size.boxSizing};width:${size.width};height:${size.height};`
                : '';
            let next = wrapBindingValue(
                xsltContentRef.current,
                bindingsRef.current,
                index,
                `position:absolute;left:${left}px;top:${top}px;${sizeCss}`,
            )?.xslt;
            if (!next) return;
            const bodyTag = body.hasAttribute('data-xsrc') ? findLiteralTagByOrdinal(next, Number(body.getAttribute('data-xsrc'))) : null;
            if (bodyTag && bodyTag.name.toLowerCase() === 'body' && !/position\s*:/.test(next.slice(bodyTag.start, bodyTag.end))) {
                next = setTagStyleProperty(next, bodyTag, 'position', 'relative');
            }
            pendingSelectRef.current = { kind: 'bind', index };
            xsltContentRef.current = next;
            setXsltContent(next);
            setSaveMessage(`↕ ${i18n.t('editor.move.detachedMoved')}`);
        };
        const endDrag = () => {
            const d = drag;
            drag = null;
            if (!d?.started) return;
            d.el.removeAttribute('data-xslt-dragging');
            suppressClickUntilRef.current = Date.now() + 300;
            if (d.summaryRow) {
                if (d.originOpacity !== undefined) d.el.style.opacity = d.originOpacity;
                else d.el.style.removeProperty('opacity');
                markDropTarget(null);
                const cx = d.lastX ?? d.sx;
                const cy = d.lastY ?? d.sy;
                const under = doc.elementFromPoint(cx, cy) as Element | null;
                let target = resolveInsertTarget(under, 'auto', { rowMove: true });
                if (target?.el === d.el || (target && d.el.contains(target.el))) {
                    setSaveMessage(`ℹ ${i18n.t('editor.rows.dropHint')}`);
                    return;
                }
                // InsertPosition yalnız after|inside — "önce" için bir önceki satırın altına bırak.
                if (target?.el.tagName === 'TR') {
                    const r = target.el.getBoundingClientRect();
                    if (cy <= (r.top + r.bottom) / 2) {
                        const prev = target.el.previousElementSibling as HTMLElement | null;
                        if (prev === d.el) {
                            setSaveMessage(`ℹ ${i18n.t('editor.rows.dropHint')}`);
                            return;
                        }
                        if (prev?.tagName === 'TR' && prev.hasAttribute('data-xsrc')) {
                            const ordinal = Number(prev.getAttribute('data-xsrc'));
                            if (!Number.isNaN(ordinal)) {
                                target = { el: prev, ordinal, position: 'after' };
                            }
                        } else {
                            // İlk satırın üstüne: kardeş indekslerine göre adım adım kaydır.
                            const parent = target.el.parentElement;
                            const rows = parent
                                ? Array.from(parent.children).filter((n): n is HTMLElement => (
                                    n instanceof HTMLElement && n.tagName === 'TR' && n.hasAttribute('data-xsrc')
                                ))
                                : [];
                            const from = rows.indexOf(d.el);
                            const to = rows.indexOf(target.el);
                            if (from >= 0 && to >= 0 && from !== to) {
                                flushSourceEditsRef.current();
                                let xslt = xsltContentRef.current;
                                let tag = findLiteralTagByOrdinal(xslt, d.locator.kind === 'el' ? d.locator.ordinal : -1);
                                if (!tag) {
                                    setSaveMessage(`⚠ ${i18n.t('editor.rows.editFailed')}`);
                                    return;
                                }
                                const steps = to < from ? to - from : to - from - 1;
                                const dir = (steps < 0 ? -1 : 1) as -1 | 1;
                                for (let i = 0; i < Math.abs(steps); i++) {
                                    const next = moveSummaryRowBy(xslt, tag, dir);
                                    if (!next || next === xslt) break;
                                    xslt = next;
                                    tag = findLiteralTagByOrdinal(xslt, d.locator.kind === 'el' ? d.locator.ordinal : -1) ?? tag;
                                }
                                if (xslt !== xsltContentRef.current) {
                                    xsltContentRef.current = xslt;
                                    setXsltContent(xslt);
                                    setSaveMessage(`↕ ${i18n.t('editor.rows.moved')}`);
                                }
                                return;
                            }
                        }
                    }
                }
                if (!target) {
                    setSaveMessage(`ℹ ${i18n.t('editor.rows.dropHint')}`);
                    return;
                }
                moveToRef.current(d.locator, target);
                return;
            }
            if (d.source) {
                dropDetached({ ...d, source: d.source });
                return;
            }
            const left = formatLength(parseFloat(d.el.style.left) || 0, d.unit);
            const top = formatLength(parseFloat(d.el.style.top) || 0, d.unit);
            commitPosition(d.el, d.locator, d.mode, left, top);
            const movedEls: HTMLElement[] = [d.el];
            for (const c of d.companions || []) {
                const cLeft = formatLength(parseFloat(c.el.style.left) || 0, d.unit);
                const cTop = formatLength(parseFloat(c.el.style.top) || 0, d.unit);
                commitPosition(c.el, c.locator, 'absolute', cLeft, cTop);
                c.el.removeAttribute('data-xslt-dragging');
                movedEls.push(c.el);
            }
            // Bırakılan Y konumuna göre bant üyeliğini güncelle (XSLT’ye yazılmaz).
            {
                const page = pageRootOf(doc) || doc.body;
                if (page) {
                    for (const el of movedEls) updateElementBandFromY(el, page, bandLayoutRef.current);
                }
            }
            // Çakışan objeleri otomatik aşağı kaydırma YOK — alan içi düzeni bozuyordu.
            if (selectedObjectRef.current?.element !== d.el) openSelection(null, d.el, d.locator);
            setPositionRev(r => r + 1);
        };
        const mouseDownHandler = (e: MouseEvent) => {
            if (e.button !== 0 || movingRef.current || placingRef.current) return;
            const target = e.target as HTMLElement;
            // Bant tutamacı kendi pointerdown’ını kullanır (Pointer Capture).
            if (target.closest?.('[data-band-handle]')) return;
            const obj = target.closest?.('[data-xslt-obj]') as HTMLElement | null;
            const sel = selectedObjectRef.current;
            // Kart / kalem tablosu: yalnız tablo seçiliyse blok olarak kayar.
            if (sel?.element && sel.element.contains(target) && beginBlockTableDrag(sel.element, e)) return;
            // Özet satır (Mal/Hizmet Toplamı vb.): seçili hücre/satır sürüklenince tüm <tr> taşınır.
            if (sel?.element && sel.element.contains(target) && beginSummaryRowDrag(sel.element, e)) return;
            let el: HTMLElement | null = null;
            let locator: PreviewLocator | null = null;
            if (obj) {
                if (isTableStructureEl(obj)) return;
                el = obj;
                locator = { kind: 'obj', id: obj.getAttribute('data-xslt-obj') || '' };
            } else if (sel?.element && sel.locator?.kind === 'img' && sel.element.contains(target)) {
                el = sel.element;
                locator = sel.locator;
            } else if (sel?.element && sel.locator?.kind === 'bind' && sel.element.contains(target)
                && bindPlacement(xsltContentRef.current, sel.locator.index).movable) {
                if (isTableStructureEl(sel.element)) return;
                el = sel.element;
                locator = sel.locator;
            } else if (sel?.element && sel.locator?.kind === 'bind' && sel.element.contains(target) && !design.paid
                && bindPlacement(xsltContentRef.current, sel.locator.index).detach === 'cell') {
                // Hücredeki veri: ghost ile ayırıp absolute koy (tablo hücresinin kendisi değil).
                e.preventDefault();
                drag = { el: sel.element, source: sel.element, locator: sel.locator, sx: e.clientX, sy: e.clientY, started: false, mode: 'absolute', unit: 'px', left: 0, top: 0, scale: 1 };
                return;
            } else if (sel?.element && sel.locator?.kind === 'el' && sel.element.contains(target)
                && placementOfElement(xsltContentRef.current, sel.locator.ordinal).movable) {
                // td/tr/table değil; FATURA BİLGİLERİ gibi iç div tek başına relative kayar.
                if (isTableStructureEl(sel.element)) return;
                el = sel.element;
                locator = sel.locator;
            }
            if (!el || !locator) return;
            if (isTableStructureEl(el)) return;
            e.preventDefault();
            const startMode = readPositionMode(el) === 'absolute' ? 'absolute' : 'relative';
            drag = { el, locator, sx: e.clientX, sy: e.clientY, started: false, mode: startMode, unit: 'px', left: 0, top: 0, scale: 1 };
        };
        const mouseMoveHandler = (e: MouseEvent) => {
            if (!drag) return;
            if ((e.buttons & 1) === 0) { endDrag(); return; }
            drag.lastX = e.clientX;
            drag.lastY = e.clientY;
            const dx = e.clientX - drag.sx;
            const dy = e.clientY - drag.sy;
            if (!drag.started) {
                if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
                if (drag.summaryRow) {
                    drag.started = true;
                    drag.originOpacity = drag.el.style.opacity || '';
                    drag.el.style.opacity = '0.55';
                    drag.el.setAttribute('data-xslt-dragging', '');
                    e.preventDefault();
                    markDropTarget(resolveInsertTarget(e.target as Element, 'auto', { rowMove: true }));
                    return;
                }
                if (drag.source) {
                    const src = drag.source;
                    const view = doc.defaultView;
                    const scs = view?.getComputedStyle(src);
                    if (view && view.getComputedStyle(body).position === 'static') body.style.position = 'relative';
                    const ghost = doc.createElement('span');
                    ghost.textContent = (src.textContent || '').trim().slice(0, 80) || '…';
                    ghost.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap;pointer-events:none;z-index:2147483647;'
                        + 'background:rgba(16,185,129,0.12);outline:2px dashed #10b981;';
                    if (scs) {
                        ghost.style.font = scs.font;
                        ghost.style.color = scs.color;
                    }
                    body.appendChild(ghost);
                    const origin = ghost.getBoundingClientRect();
                    const scale = clientScale(ghost);
                    const r = src.getBoundingClientRect();
                    drag.scale = scale;
                    drag.left = (r.left - origin.left) / scale + (parseFloat(scs?.paddingLeft || '') || 0);
                    drag.top = (r.top - origin.top) / scale + (parseFloat(scs?.paddingTop || '') || 0);
                    drag.el = ghost;
                    drag.started = true;
                    ghost.setAttribute('data-xslt-dragging', '');
                    e.preventDefault();
                    ghost.style.left = `${drag.left + dx / scale}px`;
                    ghost.style.top = `${drag.top + dy / scale}px`;
                    return;
                }
                const el = drag.el;
                // Tablo iskeleti (td/tr/table) sürüklenmez; kart bloğu hariç.
                if (!drag.cardTable && isTableStructureEl(el)) {
                    drag = null;
                    return;
                }
                drag.started = true;
                drag.unit = parseLength(el.style.left || el.style.top || '').unit;
                drag.mode = readPositionMode(el);
                if (drag.cardTable) {
                    el.style.position = 'relative';
                    drag.mode = 'relative';
                    const cs = doc.defaultView?.getComputedStyle(el);
                    drag.left = parseLength(el.style.left || '').px || parseFloat(cs?.left || '') || 0;
                    drag.top = parseLength(el.style.top || '').px || parseFloat(cs?.top || '') || 0;
                    drag.scale = clientScale(el);
                    el.setAttribute('data-xslt-dragging', '');
                    e.preventDefault();
                    return;
                }
                // Tek öğe: absolute yapma / tabloya yükseltme yok — yalnız bu öğeyi relative kaydır.
                if (drag.mode === 'static' || drag.mode === 'relative') {
                    if (isTableStructureEl(el)) {
                        drag = null;
                        setSaveMessage(`⚠ ${i18n.t('editor.position.flowDragBlocked')}`);
                        return;
                    }
                    el.style.position = 'relative';
                    drag.mode = 'relative';
                    const cs = doc.defaultView?.getComputedStyle(el);
                    drag.left = parseLength(el.style.left || '').px || parseFloat(cs?.left || '') || 0;
                    drag.top = parseLength(el.style.top || '').px || parseFloat(cs?.top || '') || 0;
                    drag.scale = clientScale(el);
                    el.setAttribute('data-xslt-dragging', '');
                    e.preventDefault();
                    return;
                }
                if (drag.mode === 'absolute' && (needsPageAnchor(el) || absoluteEscapedFromCell(el))) {
                    const pinned = pinAbsolute(el);
                    drag.left = pinned.left;
                    drag.top = pinned.top;
                } else {
                    // computed her zaman px — inline `50mm` parseFloat ile 50 sanılmasın
                    const cs = doc.defaultView?.getComputedStyle(el);
                    drag.left = parseLength(el.style.left || '').px || parseFloat(cs?.left || '') || 0;
                    drag.top = parseLength(el.style.top || '').px || parseFloat(cs?.top || '') || 0;
                }
                drag.scale = clientScale(el);
                el.setAttribute('data-xslt-dragging', '');
                const multi = multiLocatorsRef.current;
                if (multi.length > 1 && drag.locator) {
                    const companions: DragCompanion[] = [];
                    for (const loc of multi) {
                        if (sameLocator(loc, drag.locator)) continue;
                        const cel = findPreviewElement(loc);
                        if (!cel || cel === el) continue;
                        if (flowLockedInTable(cel, doc) || readPositionMode(cel) === 'static') continue;
                        freezeRenderedSize(cel);
                        if (needsPageAnchor(cel) || absoluteEscapedFromCell(cel)) pinAbsolute(cel);
                        const ccs = doc.defaultView?.getComputedStyle(cel);
                        companions.push({
                            el: cel,
                            locator: loc,
                            left: parseFloat(ccs?.left || '') || 0,
                            top: parseFloat(ccs?.top || '') || 0,
                        });
                        cel.setAttribute('data-xslt-dragging', '');
                    }
                    drag.companions = companions;
                }
            }
            e.preventDefault();
            if (drag.summaryRow) {
                markDropTarget(resolveInsertTarget(e.target as Element, 'auto', { rowMove: true }));
                return;
            }
            drag.el.style.left = `${drag.left + dx / drag.scale}px`;
            drag.el.style.top = `${drag.top + dy / drag.scale}px`;
            for (const c of drag.companions || []) {
                c.el.style.left = `${c.left + dx / drag.scale}px`;
                c.el.style.top = `${c.top + dy / drag.scale}px`;
            }
        };
        body.addEventListener('dragover', dragOverHandler);
        body.addEventListener('dragleave', dragLeaveHandler);
        body.addEventListener('drop', dropHandler);
        doc.addEventListener('mouseover', moveOverHandler);
        doc.addEventListener('mousedown', mouseDownHandler, { capture: true });
        doc.addEventListener('mousemove', mouseMoveHandler);
        doc.addEventListener('mouseup', endDrag);
        // Odak önizlemedeyken klavye olayları iframe dokümanında kalır.
        doc.addEventListener('keydown', handleUndoRedoKey);
        console.log(`[XSLTEditor] iframe listener re-bound (previewHtml changed, scrollHeight=${scrollH})`);

        // srcDoc değişirken iframe.contentDocument body'si henüz null olan yeni
        // dokümanı gösterebilir — dinleyiciler eklendikleri doc/body'den kaldırılır.
        return () => {
            doc.removeEventListener('click', handleIframeBodyClick, { capture: true });
            body.removeEventListener('dragover', dragOverHandler);
            body.removeEventListener('dragleave', dragLeaveHandler);
            body.removeEventListener('drop', dropHandler);
            doc.removeEventListener('mouseover', moveOverHandler);
            doc.removeEventListener('mousedown', mouseDownHandler, { capture: true });
            doc.removeEventListener('mousemove', mouseMoveHandler);
            doc.removeEventListener('mouseup', endDrag);
            doc.removeEventListener('keydown', handleUndoRedoKey);
        };
    }, [previewHtml, iframeLoadCount, handleIframeBodyClick, insertObject, insertShareBar, insertField, moveBinding, bindPlacement, commitPosition, openSelection, handleUndoRedoKey, design.paid, findPreviewElement, sameLocator]);

    // Taşıma modu bitince önizlemedeki hedef işareti kaldırılır.
    useEffect(() => {
        if (moving) return;
        iframeRef.current?.contentDocument?.querySelectorAll('[data-xslt-drop]')
            .forEach(n => n.removeAttribute('data-xslt-drop'));
    }, [moving]);

    // ------------------------------------------------------------------------
    // Render
    // ------------------------------------------------------------------------
    return (
        <div
            data-xslt-editor
            style={{
                display: 'flex',
                flexDirection: 'column',
                // #root display:flex (index.css) — flex:1 olmadan editör içerik
                // genişliğine büzülüp sayfanın sağını boş bırakıyor.
                flex: 1,
                width: '100%',
                minWidth: 0,
                height: '100vh',
                background: 'linear-gradient(180deg, #f5f3ff 0%, #eef4ff 100%)',
                color: '#1e293b',
                fontFamily: 'system-ui, -apple-system, sans-serif',
                overflow: 'hidden',
            }}
        >
            {revisionNotice && (
                <div
                    data-revision-notice={revisionNotice.kind}
                    style={{
                        display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 16px',
                        background: revisionNotice.kind === 'applied' ? 'rgba(16, 185, 129, 0.1)' : 'rgba(245, 158, 11, 0.12)',
                        borderBottom: `1px solid ${revisionNotice.kind === 'applied' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(245, 158, 11, 0.4)'}`,
                        color: revisionNotice.kind === 'applied' ? '#047857' : '#92400e',
                        fontSize: 12, lineHeight: 1.45, flexShrink: 0,
                    }}
                >
                    {revisionNotice.kind === 'applied'
                        ? <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                        : <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />}
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 800, marginBottom: 2 }}>
                            {revisionNotice.kind === 'applied'
                                ? t('designs.revisionAppliedToast')
                                : t('designs.revisionReviewTitle')}
                        </div>
                        {revisionNotice.kind === 'review' && (
                            <div>
                                {t('designs.revisionReviewBody')}
                                {revisionNotice.text ? ` (${revisionNotice.text})` : ''}
                            </div>
                        )}
                    </div>
                    <button
                        type="button"
                        onClick={() => setRevisionNotice(null)}
                        aria-label={t('common.close')}
                        style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', padding: 2 }}
                    >
                        <X size={14} />
                    </button>
                </div>
            )}

            {/* Üst toolbar — 56px */}
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    height: '56px',
                    padding: '0 16px',
                    background: 'linear-gradient(90deg, #7c3aed, #2563eb 55%, #06b6d4) left bottom / 100% 3px no-repeat, linear-gradient(90deg, #f3e8ff 0%, #e0f2fe 55%, #ccfbf1 100%)',
                    flexShrink: 0,
                }}
            >
                {/* Geri butonu */}
                <button
                    onClick={onBack}
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '6px 12px',
                        background: 'rgba(99, 102, 241, 0.15)',
                        border: '1px solid rgba(99, 102, 241, 0.4)',
                        borderRadius: '6px',
                        color: '#4f46e5',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: 'pointer',
                    }}
                    title={t('editor.toolbar.back')}
                >
                    <ArrowLeft size={16} />
                    {t('editor.toolbar.back')}
                </button>

                {/* Sprint 9 Aşama 2c — Sol snippet paneli aç/kapat toggle.
                    Kapatıldığında preview + editör tüm genişliği kaplar. */}
                <button
                    onClick={() => setSnippetPanelOpen(!snippetPanelOpen)}
                    title={snippetPanelOpen ? t('editor.toolbar.closePanel') : t('editor.toolbar.openPanel')}
                    data-toggle-snippet-panel
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '6px 10px',
                        background: snippetPanelOpen ? 'rgba(16, 185, 129, 0.15)' : 'rgba(99, 102, 241, 0.15)',
                        border: '1px solid ' + (snippetPanelOpen ? 'rgba(16, 185, 129, 0.4)' : 'rgba(99, 102, 241, 0.4)'),
                        borderRadius: '6px',
                        color: snippetPanelOpen ? '#059669' : '#4f46e5',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer',
                    }}
                >
                    {snippetPanelOpen
                        ? <PanelLeftClose size={14} />
                        : <PanelLeftOpen size={14} />}
                    {snippetPanelOpen ? t('editor.toolbar.panel') : t('editor.toolbar.panelOpen')}
                </button>

                {/* Tasarım adı */}
                <div
                    style={{
                        fontSize: '14px',
                        fontWeight: 700,
                        color: '#334155',
                        marginRight: '8px',
                    }}
                >
                    {docTitle}
                </div>

                {/* Geri al / ileri al */}
                {!design.paid && (
                    <div style={{ display: 'flex', gap: '4px' }}>
                        {([
                            { dir: 'undo', label: t('editor.history.undo'), hint: t('editor.history.undoHint'), empty: t('editor.history.undoEmpty'), Icon: Undo2, enabled: historyState.canUndo, run: undo },
                            { dir: 'redo', label: t('editor.history.redo'), hint: t('editor.history.redoHint'), empty: t('editor.history.redoEmpty'), Icon: Redo2, enabled: historyState.canRedo, run: redo },
                        ] as const).map(({ dir, label, hint, empty, Icon, enabled, run }) => (
                            <button
                                key={dir}
                                type="button"
                                data-history={dir}
                                onClick={run}
                                disabled={!enabled}
                                title={enabled ? hint : `${label} — ${empty}`}
                                aria-label={label}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '6px 10px',
                                    background: enabled ? 'rgba(148, 163, 184, 0.12)' : 'transparent',
                                    border: `1px solid ${enabled ? 'rgba(148, 163, 184, 0.45)' : 'rgba(148, 163, 184, 0.18)'}`,
                                    borderRadius: '6px',
                                    color: enabled ? '#1e293b' : '#5B6680',
                                    fontSize: '12px',
                                    fontWeight: 600,
                                    fontFamily: 'inherit',
                                    cursor: enabled ? 'pointer' : 'not-allowed',
                                }}
                            >
                                <Icon size={14} />
                                {label}
                            </button>
                        ))}
                    </div>
                )}

                {/* Spacer */}
                <div style={{ flex: 1 }} />

                <TutorialHelpButton />

                {/* Save status message */}
                {saveMessage && (
                    <div
                        style={{
                            padding: '4px 10px',
                            background: saveStatus === 'error'
                                ? 'rgba(239, 68, 68, 0.15)'
                                : saveStatus === 'saved'
                                    ? 'rgba(16, 185, 129, 0.15)'
                                    : 'transparent',
                            border: saveStatus === 'error'
                                ? '1px solid rgba(239, 68, 68, 0.4)'
                                : saveStatus === 'saved'
                                    ? '1px solid rgba(16, 185, 129, 0.4)'
                                    : '1px solid transparent',
                            borderRadius: '4px',
                            color: saveStatus === 'error'
                                ? '#dc2626'
                                : saveStatus === 'saved'
                                    ? '#059669'
                                    : '#5b6680',
                            fontSize: '11px',
                            fontWeight: 600,
                            maxWidth: '320px',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        {saveMessage}
                    </div>
                )}

                {/* Save butonu */}
                {!design.paid && <button
                    onClick={handleSave}
                    data-save
                    disabled={saveStatus === 'saving'}
                    title={design.id ? t('editor.toolbar.saveAs', { name: design.name || docTitle }) : t('editor.toolbar.saveNew')}
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '6px 12px',
                        background: saveStatus === 'saved' ? 'rgba(16, 185, 129, 0.2)' : 'rgba(99, 102, 241, 0.15)',
                        border: saveHint ? '1px solid #d97706' : '1px solid rgba(99, 102, 241, 0.4)',
                        boxShadow: saveHint ? '0 0 0 3px rgba(251, 191, 36, 0.45)' : 'none',
                        transition: 'box-shadow 0.2s, border-color 0.2s',
                        borderRadius: '6px',
                        color: '#4f46e5',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: saveStatus === 'saving' ? 'wait' : 'pointer',
                        opacity: saveStatus === 'saving' ? 0.6 : 1,
                    }}
                >
                    {saveStatus === 'saving' ? (
                        <RefreshCw size={14} className="spin" />
                    ) : saveStatus === 'saved' ? (
                        <CheckCircle2 size={14} />
                    ) : (
                        <Save size={14} />
                    )}
                    {t('editor.toolbar.save')}
                </button>}

                {!design.paid && (
                    <button
                        onClick={() => { void handleTestDownload(); }}
                        data-test-download
                        data-needs-save={needsSave ? '1' : undefined}
                        disabled={saveStatus === 'saving'}
                        title={needsSave ? t('editor.toolbar.needsSave') : t('editor.toolbar.testHint')}
                        style={{
                            opacity: needsSave ? 0.45 : 1,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '6px 12px',
                            background: 'rgba(245, 158, 11, 0.12)',
                            border: '1px solid rgba(245, 158, 11, 0.45)',
                            borderRadius: '6px',
                            color: '#c2410c',
                            fontSize: '13px',
                            fontWeight: 600,
                            cursor: needsSave ? 'not-allowed' : 'pointer',
                        }}
                    >
                        <Download size={14} />
                        {t('editor.toolbar.testDownload')}
                        <span style={{ padding: '1px 6px', borderRadius: 999, fontSize: '10px', fontWeight: 700, background: 'rgba(245, 158, 11, 0.25)' }}>
                            {t('editor.toolbar.free')}
                        </span>
                    </button>
                )}

                <button
                    onClick={() => {
                        if (design.paid) { handleApprove(design.name || docTitle).catch(() => {}); return; }
                        if (requireSaved()) setApproveOpen(true);
                    }}
                    data-download
                    data-approve
                    data-needs-save={needsSave ? '1' : undefined}
                    disabled={saveStatus === 'saving'}
                    title={design.paid
                        ? t('editor.toolbar.lockedHint')
                        : needsSave
                            ? t('editor.toolbar.needsSave')
                            : t('editor.toolbar.approveHint')}
                    style={{
                        opacity: needsSave ? 0.45 : 1,
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '6px 14px',
                        background: 'linear-gradient(135deg, #10b981, #059669)',
                        border: 'none',
                        borderRadius: '6px',
                        color: 'white',
                        fontSize: '13px',
                        fontWeight: 700,
                        cursor: needsSave ? 'not-allowed' : 'pointer',
                        boxShadow: needsSave ? 'none' : '0 2px 8px rgba(16, 185, 129, 0.3)',
                    }}
                >
                    {design.paid ? <Download size={14} /> : <CheckCircle2 size={14} />}
                    {design.paid ? t('editor.toolbar.download') : t('editor.toolbar.approve')}
                    <span style={{
                        padding: '1px 6px', borderRadius: 999, fontSize: '10px', fontWeight: 700,
                        background: design.paid ? 'rgba(255, 255, 255, 0.25)' : 'rgba(255, 255, 255, 0.2)',
                    }}>
                        {design.paid ? t('editor.toolbar.free') : (isShopify ? t('editor.toolbar.shopifyPrice') : t('editor.toolbar.oneCredit'))}
                    </span>
                </button>
            </div>
            <PaymentModal isOpen={showPayment} onClose={() => setShowPayment(false)} onSuccess={() => setShowPayment(false)} />
            {approveOpen && (
                <ApproveDialog
                    defaultName={design.name || docTitle}
                    billingMode={isShopify ? 'shopify' : 'credits'}
                    onTestDownload={handleTestDownload}
                    onApprove={handleApprove}
                    onBuy={() => { setApproveOpen(false); setShowPayment(true); }}
                    onClose={() => setApproveOpen(false)}
                />
            )}

            {/* Ana grid: snippet panel varsa 240px, yoksa 0 + Preview (1fr).
                Sprint 16 Aşama 5d — Monaco editör kaldırıldı (Xslt Tasarım ekranında
                sadece preview + snippet panel + drawer). Önceki 3-kolon
                (snippet | Monaco | Preview) yerine 2-kolon (snippet | Preview 1fr).
                Property Drawer position: absolute right:0 ile overlay (Sprint 14 A2). */}
            <div
                style={{
                    display: 'grid',
                    gridTemplateColumns: snippetPanelOpen ? '240px 1fr' : '0px 1fr',
                    // Satır yüksekliği içeriğe (453 alanlık sol liste) göre büyürse
                    // sol liste ve önizleme kaydırılamaz, alt kısımları kesilir.
                    gridTemplateRows: 'minmax(0, 1fr)',
                    flex: 1,
                    minHeight: 0,
                    position: 'relative',  // Sprint 14 Aşama 2 — property drawer absolute right:0
                    transition: 'grid-template-columns 0.2s ease',
                }}
            >
                {design.paid && !lockNoticeClosed && (
                    <div
                        data-design-locked
                        style={{
                            position: 'absolute', inset: 0, zIndex: 50,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            background: 'rgba(49, 46, 129, 0.25)', backdropFilter: 'blur(1px)',
                        }}
                    >
                        <div style={{
                            maxWidth: 440, padding: '24px 26px', borderRadius: 14, textAlign: 'center',
                            background: '#ffffff', border: '1px solid rgba(16, 185, 129, 0.4)',
                            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.5)', color: '#1e293b',
                        }}>
                            <Lock size={30} color="#059669" style={{ marginBottom: 10 }} />
                            <div style={{ fontSize: 17, fontWeight: 800, marginBottom: 6 }}>{t('editor.locked.title')}</div>
                            <div style={{ fontSize: 13, lineHeight: 1.6, color: '#5b6680', marginBottom: 18 }}>
                                {t('editor.locked.body')}
                            </div>
                            {design.taxId && (
                                <div data-locked-tax-id style={{ fontSize: 12, lineHeight: 1.5, color: '#c2410c', marginTop: -8, marginBottom: 16 }}>
                                    {t('editor.locked.taxId', { kind: licenseIdKind(design.taxId), taxId: design.taxId })}
                                </div>
                            )}
                            {justDownloaded && (
                                <div data-locked-downloaded style={{ fontSize: 13, fontWeight: 700, color: '#059669', marginTop: -6, marginBottom: 16 }}>
                                    ✓ {t('editor.locked.downloaded')}
                                </div>
                            )}
                            {justDownloaded ? (
                                <button
                                    type="button"
                                    data-locked-ok
                                    autoFocus
                                    onClick={() => (onBack ? onBack() : setLockNoticeClosed(true))}
                                    style={{
                                        display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 28px', borderRadius: 8,
                                        border: 'none', cursor: 'pointer', fontWeight: 700, fontSize: 13, fontFamily: 'inherit',
                                        background: 'linear-gradient(135deg, #10b981, #059669)', color: 'white',
                                    }}
                                >
                                    <CheckCircle2 size={14} /> {t('editor.common.ok')}
                                </button>
                            ) : (
                            <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
                                <button
                                    type="button"
                                    data-locked-download
                                    onClick={() => handleApprove(design.name || docTitle).catch(() => {})}
                                    style={{
                                        display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 16px', borderRadius: 8,
                                        border: 'none', cursor: 'pointer', fontWeight: 700, fontSize: 13, fontFamily: 'inherit',
                                        background: 'linear-gradient(135deg, #10b981, #059669)', color: 'white',
                                    }}
                                >
                                    <Download size={14} /> {t('editor.toolbar.download')}
                                </button>
                                {onBack && (
                                    <button
                                        type="button"
                                        onClick={onBack}
                                        style={{
                                            display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 16px', borderRadius: 8,
                                            cursor: 'pointer', fontWeight: 600, fontSize: 13, fontFamily: 'inherit',
                                            background: 'transparent', border: '1px solid rgba(148, 163, 184, 0.35)', color: '#334155',
                                        }}
                                    >
                                        <ArrowLeft size={14} /> {t('editor.toolbar.back')}
                                    </button>
                                )}
                            </div>
                            )}
                        </div>
                    </div>
                )}
                {/* SOL — Snippet gallery (Sprint 8 Aşama 1) */}
                <div
                    data-field-panel
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        background: '#ffffff',
                        borderRight: '1px solid #D9DEF0',
                        minWidth: 0,
                        overflow: 'hidden',
                    }}
                >
                    {/* Snippet header */}
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            padding: '0 12px',
                            height: '36px',
                            background: 'linear-gradient(90deg, #d1fae5, #ecfdf5)',
                            borderBottom: '1px solid #a7f3d0',
                            fontSize: '11px',
                            fontWeight: 700,
                            letterSpacing: '0.5px',
                            textTransform: 'uppercase',
                            color: '#059669',
                        }}
                    >
                        <Sparkles size={13} />
                        <span>{t('editor.fields.title')}</span>
                        <span style={{
                            marginLeft: 'auto',
                            padding: '2px 6px',
                            background: 'rgba(16, 185, 129, 0.18)',
                            borderRadius: '3px',
                            fontSize: '9px',
                            color: '#059669',
                        }}>
                            {filteredBindingsByGroup.dropdown.length + filteredBindingsByGroup.static.length}
                        </span>
                        {/* Sprint 9 Aşama 2c — Panel kapat butonu (X) */}
                        <button
                            onClick={() => setSnippetPanelOpen(false)}
                            title={t('editor.toolbar.closePanel')}
                            data-close-snippet-panel
                            style={{
                                marginLeft: '6px',
                                padding: '2px 4px',
                                background: 'transparent',
                                border: 'none',
                                color: '#6b7690',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                borderRadius: '3px',
                            }}
                            onMouseEnter={(e) => {
                                e.currentTarget.style.background = 'rgba(239, 68, 68, 0.15)';
                                e.currentTarget.style.color = '#dc2626';
                            }}
                            onMouseLeave={(e) => {
                                e.currentTarget.style.background = 'transparent';
                                e.currentTarget.style.color = '#6b7690';
                            }}
                        >
                            <X size={12} />
                        </button>
                    </div>

                    {/* Arama input */}
                    <div
                        style={{
                            padding: '8px 10px',
                            borderBottom: '1px solid #e4e8f6',
                        }}
                    >
                        <div style={{ position: 'relative', minWidth: 0 }}>
                            <Search
                                size={12}
                                style={{
                                    position: 'absolute',
                                    left: 8,
                                    top: '50%',
                                    transform: 'translateY(-50%)',
                                    color: '#6b7690',
                                    pointerEvents: 'none',
                                }}
                            />
                            <input
                                type="text"
                                data-field-search
                                value={xsltSearch}
                                onChange={(e) => setXsltSearch(e.target.value)}
                                placeholder={t('editor.fields.search')}
                                style={{
                                    display: 'block',
                                    boxSizing: 'border-box',
                                    width: '100%',
                                    minWidth: 0,
                                    textOverflow: 'ellipsis',
                                    padding: '6px 8px 6px 26px',
                                    background: '#f3f5ff',
                                    border: '1px solid #D9DEF0',
                                    borderRadius: '4px',
                                    color: '#1e293b',
                                    fontSize: '11px',
                                    outline: 'none',
                                }}
                                onFocus={(e) => e.currentTarget.style.borderColor = '#6366f1'}
                                onBlur={(e) => e.currentTarget.style.borderColor = '#D9DEF0'}
                            />
                        </div>
                        {renderedBindingIndexes.size > 0 && (
                            <div style={{ display: 'flex', gap: '10px', marginTop: '6px', fontSize: '9px', color: '#5b6680' }}>
                                <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    <span style={{ width: '9px', height: '9px', borderRadius: '2px', background: 'rgba(16, 185, 129, 0.35)', borderLeft: '3px solid #10b981' }} />
                                    {t('editor.fields.visible')}
                                </span>
                                <span style={{ display: 'flex', alignItems: 'center', gap: '4px', opacity: 0.7 }}>
                                    <span style={{ width: '9px', height: '9px', borderRadius: '2px', background: '#f3f5ff', borderLeft: '3px solid #B9C3DE' }} />
                                    {t('editor.fields.hidden')}
                                </span>
                            </div>
                        )}
                    </div>

                    {/* Alan listesi: önce "Tüm Belge Alanları" (order:-1), sonra tasarımdaki alanlar */}
                    <div
                        style={{
                            flex: 1,
                            minHeight: 0,
                            overflowY: 'auto',
                            padding: '6px',
                            display: 'flex',
                            flexDirection: 'column',
                        }}
                    >
                        {xsltInstrumented.bindings.length === 0 ? (
                            <div
                                style={{
                                    padding: '20px 12px',
                                    textAlign: 'center',
                                    color: '#6b7690',
                                    fontSize: '11px',
                                }}
                            >
                                {t('editor.fields.noBindings')}
                            </div>
                        ) : (
                            (['dropdown', 'static'] as const).map(group => {
                                const list = filteredBindingsByGroup[group];
                                const groupLabel = group === 'dropdown' ? t('editor.fields.dataFields') : t('editor.fields.staticTexts');
                                const groupColor = group === 'dropdown' ? '#4f46e5'
                                    : group === 'static' ? '#059669'
                                    : '#c2410c';
                                const groupBg = group === 'dropdown' ? 'rgba(99, 102, 241, 0.18)'
                                    : group === 'static' ? 'rgba(16, 185, 129, 0.18)'
                                    : 'rgba(252, 211, 77, 0.18)';
                                const groupHasRenderStatus = renderedBindingIndexes.size > 0;
                                const renderedCount = groupHasRenderStatus
                                    ? list.filter(b => renderedBindingIndexes.has(xsltInstrumented.bindings.indexOf(b))).length
                                    : 0;
                                return (
                                    <div key={group} style={{ marginBottom: '8px', flexShrink: 0 }}>
                                        <button
                                            onClick={() => setXsltGroupExpanded(prev => ({ ...prev, [group]: !prev[group] }))}
                                            style={{
                                                width: '100%',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '6px',
                                                padding: '6px 8px',
                                                background: groupBg,
                                                border: '1px solid ' + groupColor + '40',
                                                borderRadius: '4px',
                                                color: groupColor,
                                                fontSize: '10px',
                                                fontWeight: 700,
                                                cursor: 'pointer',
                                                textTransform: 'uppercase',
                                                letterSpacing: '0.4px',
                                            }}
                                        >
                                            <span>{xsltGroupExpanded[group] ? '▼' : '▶'}</span>
                                            <span>{groupLabel}</span>
                                            <span style={{
                                                marginLeft: 'auto',
                                                padding: '1px 5px',
                                                background: '#ffffff',
                                                borderRadius: '3px',
                                                fontSize: '9px',
                                                fontWeight: 700,
                                                color: groupColor,
                                            }}
                                                title={groupHasRenderStatus ? t('editor.fields.renderedCount', { count: renderedCount, total: list.length }) : undefined}
                                            >
                                                {groupHasRenderStatus ? `${renderedCount}/${list.length}` : list.length}
                                            </span>
                                        </button>
                                        {xsltGroupExpanded[group] && list.length > 0 && (
                                            <div style={{ marginTop: '4px' }}>
                                                {list.map((b, idx) => {
                                                    const globalIndex = xsltInstrumented.bindings.indexOf(b) + 1;
                                                    // Sprint 16 Aşama 4 — Render durumu rengi.
                                                    // Render DOM'da görünüyorsa (renderedBindingIndexes'te
                                                    // var) yeşil, görünmüyorsa kırmızı, render
                                                    // henüz yapılmadıysa / hata varsa renksiz.
                                                    const isRendered = renderedBindingIndexes.has(globalIndex - 1);
                                                    const showRenderStatus = groupHasRenderStatus;
                                                    const isSelected = selectedObject?.binding === b
                                                        || (selectedObject?.locator?.kind === 'bind' && selectedObject.locator.index === globalIndex - 1);
                                                    // Tasarımda görünen alanlar yeşil zeminle öne çıkar,
                                                    // görünmeyenler soluklaşır; seçili alan mor çerçeveli.
                                                    const itemBg = isSelected ? 'rgba(99, 102, 241, 0.28)'
                                                        : showRenderStatus && isRendered ? 'rgba(16, 185, 129, 0.16)'
                                                        : '#f3f5ff';
                                                    const itemBorder = isSelected ? 'rgba(129, 140, 248, 0.9)'
                                                        : showRenderStatus && isRendered ? 'rgba(16, 185, 129, 0.45)'
                                                        : '#D9DEF0';
                                                    const itemBorderLeft = showRenderStatus
                                                        ? `3px solid ${isRendered ? '#10b981' : '#B9C3DE'}`
                                                        : `1px solid ${itemBorder}`;
                                                    const itemTextColor = showRenderStatus && isRendered ? '#d1fae5' : '#e2e8f0';
                                                    const itemOpacity = showRenderStatus && !isRendered && !isSelected ? 0.55 : 1;
                                                    const info = bindingInfo.get(b);
                                                    const trLabel = info?.label ?? null;
                                                    const xmlName = info?.xml ?? '';
                                                    const isStatic = b.kind === 'static';
                                                    const displayText = isStatic
                                                        ? b.xpath.replace(/^static:\s*/, '').slice(0, 36)
                                                        : trLabel ?? (xmlName || b.xpath);
                                                    return (
                                                        <div
                                                            key={idx}
                                                            data-xslt-binding
                                                            data-bind-line={b.line}
                                                            data-bind-col={b.column}
                                                            onClick={() => handleBindingClick(b)}
                                                            draggable={!design.paid && isRendered}
                                                            onDragStart={(e) => {
                                                                e.dataTransfer.setData('text/x-xslt-bind', String(globalIndex - 1));
                                                                e.dataTransfer.effectAllowed = 'move';
                                                            }}
                                                            data-rendered={showRenderStatus ? String(isRendered) : undefined}
                                                            title={`${trLabel ? `${trLabel}\n` : ''}${xmlName ? `XML: ${xmlName}\n` : ''}XPath: ${b.xpath}\n${t('editor.fields.lineCol', { line: b.line, col: b.column })}${showRenderStatus ? (isRendered ? `\n✓ ${t('editor.fields.renderedDrag')}` : `\n✗ ${t('editor.fields.notRendered')}`) : ''}`}
                                                            style={{
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                gap: '6px',
                                                                padding: '5px 8px 5px 11px',
                                                                marginBottom: '2px',
                                                                background: itemBg,
                                                                border: `1px solid ${itemBorder}`,
                                                                borderLeft: itemBorderLeft,
                                                                borderRadius: '3px',
                                                                cursor: 'pointer',
                                                                opacity: itemOpacity,
                                                                transition: 'background 0.1s, border-color 0.1s, opacity 0.1s',
                                                            }}
                                                            onMouseEnter={(e) => {
                                                                e.currentTarget.style.background = 'rgba(99, 102, 241, 0.2)';
                                                                e.currentTarget.style.opacity = '1';
                                                            }}
                                                            onMouseLeave={(e) => {
                                                                e.currentTarget.style.background = itemBg;
                                                                e.currentTarget.style.opacity = String(itemOpacity);
                                                            }}
                                                        >
                                                            <span style={{
                                                                minWidth: '24px',
                                                                padding: '1px 4px',
                                                                background: groupBg,
                                                                border: '1px solid ' + groupColor + '50',
                                                                borderRadius: '3px',
                                                                fontSize: '9px',
                                                                fontWeight: 700,
                                                                color: groupColor,
                                                                textAlign: 'center',
                                                                fontFamily: 'monospace',
                                                            }}>
                                                                B{globalIndex}
                                                            </span>
                                                            <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                                                                <span style={{
                                                                    fontSize: trLabel || isStatic ? '11px' : '10px',
                                                                    color: itemTextColor,
                                                                    fontFamily: trLabel || isStatic ? 'inherit' : 'monospace',
                                                                    whiteSpace: 'nowrap',
                                                                    overflow: 'hidden',
                                                                    textOverflow: 'ellipsis',
                                                                }}>
                                                                    {displayText}
                                                                </span>
                                                                {!isStatic && (
                                                                    <span data-bind-xml-name style={{
                                                                        fontSize: '9px',
                                                                        color: '#0284c7',
                                                                        fontFamily: 'monospace',
                                                                        whiteSpace: 'nowrap',
                                                                        overflow: 'hidden',
                                                                        textOverflow: 'ellipsis',
                                                                        opacity: 0.85,
                                                                    }}>
                                                                        {trLabel ? `XML: ${xmlName || b.xpath}` : b.xpath}
                                                                    </span>
                                                                )}
                                                            </span>
                                                            <span style={{
                                                                fontSize: '9px',
                                                                color: '#6b7690',
                                                                fontFamily: 'monospace',
                                                            }}>
                                                                {b.line}:{b.column}
                                                            </span>
                                                            {/* Sprint 16 Aşama 4b — Render durumu ikonu.
                                                                showRenderStatus (renderedBindingIndexes.size > 0):
                                                                  ✓ (yeşil) = render DOM'da görünüyor
                                                                  ✗ (kırmızı) = render DOM'da görünmüyor (xsl:if false vb.)
                                                                  · (gri nokta) = render henüz yok / hata
                                                                border-left renk çubuğuna ek olarak görsel feedback sağlar.
                                                                XML yüklenmediğinde Set boş → tüm ·, kullanıcı render
                                                                yapmadığını anlar. */}
                                                            <span
                                                                title={showRenderStatus
                                                                    ? (isRendered ? t('editor.fields.rendered') : t('editor.fields.notRenderedWhy'))
                                                                    : t('editor.fields.notRenderedYet')}
                                                                style={{
                                                                    fontSize: '12px',
                                                                    fontWeight: 700,
                                                                    color: showRenderStatus
                                                                        ? (isRendered ? '#10b981' : '#ef4444')
                                                                        : '#6b7690',
                                                                    minWidth: '12px',
                                                                    textAlign: 'center',
                                                                    lineHeight: '1',
                                                                }}
                                                            >
                                                                {showRenderStatus ? (isRendered ? '✓' : '✗') : '·'}
                                                            </span>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        )}

                        <div data-field-catalog style={{ order: -1, marginBottom: '8px', flexShrink: 0 }}>
                            <div style={{
                                display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 8px',
                                background: rowComposerOpen ? 'rgba(15, 118, 110, 0.18)' : 'rgba(14, 165, 233, 0.16)',
                                border: rowComposerOpen ? '1px solid rgba(15, 118, 110, 0.45)' : '1px solid rgba(56, 189, 248, 0.35)',
                                borderRadius: '4px',
                                color: rowComposerOpen ? '#0f766e' : '#0284c7', fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px',
                            }}>
                                <span>{t('editor.catalog.title')}</span>
                                <span style={{ marginLeft: 'auto', padding: '1px 5px', background: '#ffffff', borderRadius: '3px', fontSize: '9px' }}
                                    title={t('editor.catalog.countHint')}>
                                    {catalogStatus.filter(s => s.inXslt).length}/{catalogStatus.length}
                                </span>
                            </div>
                            <div style={{ fontSize: '9px', color: '#6b7690', margin: '4px 2px 6px', lineHeight: 1.4 }}>
                                {rowComposerOpen
                                    ? <>＋ {t('editor.rows.catalogPickHint')}</>
                                    : <>✓ {t('editor.catalog.used')} · <b style={{ color: '#0284c7' }}>+</b> {t('editor.catalog.help')}</>}
                            </div>
                            <div style={{ fontSize: '9px', color: '#64748b', margin: '0 2px 8px', lineHeight: 1.35 }}>
                                {t('editor.bands.catalogHint')}
                            </div>
                            {filteredCatalog.map(([category, items]) => {
                                const open = catalogOpen[category] ?? (category === 'master' || category === 'detail' || !!xsltSearch.trim());
                                const bandTitle = (category in bandLabels())
                                    ? bandLabels()[category as DesignBandId]
                                    : category;
                                return (
                                    <div key={category} style={{ marginBottom: '4px' }}>
                                        <button
                                            data-catalog-category={category}
                                            onClick={() => setCatalogOpen(prev => ({ ...prev, [category]: !open }))}
                                            style={{
                                                width: '100%', display: 'flex', alignItems: 'center', gap: '6px', padding: '5px 8px',
                                                background: 'rgba(14, 165, 233, 0.10)',
                                                border: '1px solid rgba(56, 189, 248, 0.35)',
                                                borderRadius: '4px',
                                                color: '#334155', fontSize: '11px', fontWeight: 600, cursor: 'pointer', textAlign: 'left',
                                            }}
                                        >
                                            <span style={{ fontSize: '9px', color: '#6b7690' }}>{open ? '▼' : '▶'}</span>
                                            <span>{bandTitle}</span>
                                            <span style={{ marginLeft: 'auto', fontSize: '9px', color: '#6b7690' }}>
                                                {items.filter(s => s.inXslt).length}/{items.length}
                                            </span>
                                        </button>
                                        {open && items.map(({ f, inXslt, value }) => {
                                            const existing = inXslt
                                                ? xsltInstrumented.bindings.find(b => (b.kind || 'dropdown') === 'dropdown' && bindingLabels.get(b) === f.label)
                                                : undefined;
                                            const insertHere = () => {
                                                if (rowComposerOpenRef.current && !isLineField(f)) {
                                                    addCatalogFieldToRowComposer(f.key);
                                                    return;
                                                }
                                                if (isLineField(f) && insertMode === 'after' && insertColumn('field', f.key)) return;
                                                setMoving(null);
                                                setPlacing({
                                                    key: f.key,
                                                    label: f.label,
                                                    preferredBand: catalogBandOf(f),
                                                });
                                            };
                                            return (
                                                <div
                                                    key={f.key}
                                                    data-catalog-field={f.key}
                                                    data-in-xslt={String(inXslt)}
                                                    draggable
                                                    onDragStart={(e) => {
                                                        e.dataTransfer.setData('text/x-xslt-field', f.key);
                                                        e.dataTransfer.effectAllowed = 'copy';
                                                    }}
                                                    onClick={() => (existing ? handleBindingClick(existing) : insertHere())}
                                                    title={`${f.label}\n${f.path.replace(/\//g, ' › ')}${isLineField(f) ? `\n${t('editor.catalog.lineField')}` : ''}\n${existing ? t('editor.catalog.goTo') : t('editor.catalog.insertAt')}`}
                                                    style={{
                                                        display: 'flex', alignItems: 'center', gap: '6px', margin: '2px 0 2px 8px', padding: '4px 6px 4px 8px',
                                                        background: '#f3f5ff', border: '1px solid #D9DEF0',
                                                        borderLeft: `3px solid ${inXslt ? '#10b981' : '#D9DEF0'}`, borderRadius: '3px', cursor: 'grab',
                                                    }}
                                                    onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(14, 165, 233, 0.15)'; }}
                                                    onMouseLeave={(e) => { e.currentTarget.style.background = '#f3f5ff'; }}
                                                >
                                                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
                                                        <span style={{ display: 'block', fontSize: '11px', color: '#1e293b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                            {f.label}
                                                        </span>
                                                        <span style={{ display: 'block', fontSize: '9px', color: value ? '#5b6680' : '#5B6680', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                            {value || t('editor.catalog.noSample')}
                                                        </span>
                                                    </span>
                                                    {inXslt && <span title={t('editor.catalog.usedTitle')} style={{ color: '#10b981', fontSize: '12px', fontWeight: 700 }}>✓</span>}
                                                    <button
                                                        data-catalog-insert={f.key}
                                                        title={t('editor.catalog.add')}
                                                        onClick={(e) => { e.stopPropagation(); insertHere(); }}
                                                        style={{
                                                            display: 'flex', alignItems: 'center', justifyContent: 'center', width: '20px', height: '20px', padding: 0,
                                                            background: 'rgba(14, 165, 233, 0.18)', border: '1px solid rgba(56, 189, 248, 0.4)', borderRadius: '4px',
                                                            color: '#0284c7', cursor: 'pointer', flexShrink: 0,
                                                        }}
                                                    >
                                                        <Plus size={12} />
                                                    </button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>

                {/* ORTA — Preview (Sprint 16 Aşama 5d — Monaco editör kaldırıldı)
                    Önceki yapı: 3-kolon snippet | Monaco | Preview.
                    Şimdi: 2-kolon snippet | Preview 1fr. Monaco editör ve tab
                    header tamamen kaldırıldı (Selim: "ortadaki editör penceresini
                    kaldırabilirsin" + "preview sayfayı doldursun").
                    xsltContent/xmlContent state'leri preview render için hâlâ
                    gerekli (Sprint 16 A5b scroll highlight + Sprint 15 drawer).
                    Monaco/activeTab/handleEditorMount kodları kullanılmıyor
                    ama ileride geri eklenebilir diye state korunur. */}

                {/* SAĞ — Preview */}
                <div
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        background: '#ffffff',
                        minWidth: 0,
                    }}
                >
                    {/* Preview header */}
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            padding: '0 12px',
                            height: '36px',
                            background: 'linear-gradient(90deg, #d1fae5, #e0f2fe 60%, #ede9fe)',
                            borderBottom: '1px solid #c7d2fe',
                            fontSize: '11px',
                            fontWeight: 700,
                            letterSpacing: '0.5px',
                            textTransform: 'uppercase',
                        }}
                    >
                        <Eye size={13} color="#059669" />
                        <span style={{ color: '#059669' }}>{t('editor.preview.title')}</span>
                        {previewLineLimit && (
                            <span
                                title={t('editor.preview.singleLineHint')}
                                style={{
                                    marginLeft: '8px',
                                    padding: '2px 8px',
                                    borderRadius: '4px',
                                    background: 'rgba(124, 58, 237, 0.12)',
                                    border: '1px solid rgba(124, 58, 237, 0.35)',
                                    color: '#6d28d9',
                                    fontSize: '10px',
                                    fontWeight: 700,
                                    textTransform: 'none',
                                    letterSpacing: 0,
                                    maxWidth: '420px',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                }}
                            >
                                {t('editor.preview.singleLine', {
                                    kept: previewLineLimit.kept,
                                    total: previewLineLimit.total,
                                })}
                            </span>
                        )}
                        <div style={{ flex: 1 }} />
                        {isRendering ? (
                            <span style={{ color: '#d97706', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <RefreshCw size={11} className="spin" /> {t('editor.preview.rendering')}
                            </span>
                        ) : previewError ? (
                            <span style={{ color: '#dc2626', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <AlertCircle size={11} /> {t('editor.preview.error')}
                            </span>
                        ) : (
                            <span style={{ color: '#059669', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <CheckCircle2 size={11} /> {renderDurationMs.toFixed(1)}ms
                            </span>
                        )}

                        {/* Sprint 9 Aşama 2a — Zoom butonları (küçük) */}
                        <span style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '2px',
                            padding: '0 4px',
                            marginLeft: '8px',
                            borderLeft: '1px solid #D9DEF0',
                        }}>
                            <button
                                onClick={() => {
                                    autoFitRef.current = false;
                                    setPreviewZoom(z => Math.max(0.25, Math.round((z - 0.1) * 100) / 100));
                                }}
                                title={t('editor.preview.zoomOut')}
                                style={{
                                    padding: '2px 4px',
                                    background: 'transparent',
                                    border: 'none',
                                    color: '#5b6680',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                }}
                                onMouseEnter={(e) => e.currentTarget.style.color = '#4f46e5'}
                                onMouseLeave={(e) => e.currentTarget.style.color = '#5b6680'}
                            >
                                <ZoomOut size={11} />
                            </button>
                            <span style={{
                                fontSize: '10px',
                                fontFamily: 'monospace',
                                color: '#334155',
                                minWidth: '34px',
                                textAlign: 'center',
                                padding: '0 2px',
                            }}>
                                {Math.round(previewZoom * 100)}%
                            </span>
                            <button
                                onClick={() => {
                                    autoFitRef.current = false;
                                    setPreviewZoom(z => Math.min(2.0, Math.round((z + 0.1) * 100) / 100));
                                }}
                                title={t('editor.preview.zoomIn')}
                                style={{
                                    padding: '2px 4px',
                                    background: 'transparent',
                                    border: 'none',
                                    color: '#5b6680',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                }}
                                onMouseEnter={(e) => e.currentTarget.style.color = '#4f46e5'}
                                onMouseLeave={(e) => e.currentTarget.style.color = '#5b6680'}
                            >
                                <ZoomIn size={11} />
                            </button>
                            <button
                                type="button"
                                onClick={() => setBandsVisible((v) => !v)}
                                title={t('editor.bands.toggleHint')}
                                style={{
                                    padding: '1px 5px',
                                    background: bandsVisible ? 'rgba(14, 165, 233, 0.18)' : 'transparent',
                                    border: bandsVisible ? '1px solid rgba(14, 165, 233, 0.45)' : '1px solid transparent',
                                    borderRadius: '3px',
                                    color: bandsVisible ? '#0284c7' : '#5b6680',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    fontSize: '10px',
                                    fontWeight: 600,
                                }}
                            >
                                <ChartNoAxesGantt size={11} />
                                {t('editor.bands.toggle')}
                            </button>
                            <button
                                onClick={() => {
                                    autoFitRef.current = true;
                                    setPreviewZoom(fitZoomToContainer());
                                }}
                                title={t('editor.preview.fitHint')}
                                style={{
                                    padding: '1px 5px',
                                    background: 'transparent',
                                    border: '1px solid #D9DEF0',
                                    borderRadius: '2px',
                                    color: '#5b6680',
                                    fontSize: '9px',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.3px',
                                    marginLeft: '2px',
                                }}
                                onMouseEnter={(e) => {
                                    e.currentTarget.style.background = 'rgba(99, 102, 241, 0.15)';
                                    e.currentTarget.style.borderColor = 'rgba(99, 102, 241, 0.5)';
                                    e.currentTarget.style.color = '#4f46e5';
                                }}
                                onMouseLeave={(e) => {
                                    e.currentTarget.style.background = 'transparent';
                                    e.currentTarget.style.borderColor = '#D9DEF0';
                                    e.currentTarget.style.color = '#5b6680';
                                }}
                            >
                                {t('editor.preview.fit')}
                            </button>
                        </span>
                    </div>

                    {/* Obje ekleme çubuğu: tıklayınca seçili konuma eklenir,
                        sürükleyince önizlemede bırakılan yere. */}
                    <div
                        data-insert-panel
                        style={{
                            display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 12px',
                            background: 'linear-gradient(90deg, #faf5ff, #f0f9ff)', borderBottom: '1px solid #e4e8f6', flexWrap: 'wrap',
                        }}
                    >
                        <span style={{ fontSize: '10px', fontWeight: 700, color: '#5b6680', letterSpacing: '0.4px', textTransform: 'uppercase', marginRight: '2px' }}>
                            {t('editor.insert.title')}
                        </span>
                        {([
                            { type: 'text', label: t('editor.insert.text'), Icon: Type, color: '#059669' },
                            { type: 'image', label: t('editor.insert.image'), Icon: ImageIcon, color: '#4f46e5' },
                            { type: 'table', label: t('editor.insert.table'), Icon: Table2, color: '#c2410c' },
                            { type: 'formula', label: t('editor.insert.formula'), Icon: Calculator, color: '#db2777' },
                            { type: 'input', label: t('editor.insert.input'), Icon: TextCursorInput, color: '#dc2626' },
                            { type: 'karekod', label: t('editor.insert.qr'), Icon: QrCode, color: '#2563eb' },
                            { type: 'barcode', label: t('editor.insert.barcode'), Icon: Barcode, color: '#7c3aed' },
                            { type: 'chart', label: t('editor.insert.chart'), Icon: BarChart3, color: '#0d9488' },
                            { type: 'sharebar', label: t('editor.insert.shareBar'), Icon: ChartNoAxesGantt, color: '#0891b2' },
                        ] as const).map(({ type, label, Icon, color }) => (
                            <div
                                key={type}
                                draggable
                                data-insert-type={type}
                                title={type === 'sharebar' ? t('editor.insert.shareBarHint') : t('editor.insert.hint', { label })}
                                onDragStart={(e) => {
                                    e.dataTransfer.setData('text/x-xslt-element', type);
                                    e.dataTransfer.effectAllowed = 'copy';
                                }}
                                onClick={() => {
                                    if (type === 'sharebar') {
                                        setPlacing({ key: '', label, kind: 'sharebar' });
                                        return;
                                    }
                                    if ((type === 'formula' || type === 'chart' || type === 'barcode') && insertMode === 'after' && insertColumn(type)) return;
                                    insertObject(type, insertMode === 'end'
                                        ? null
                                        : resolveInsertTarget(selectedObjectRef.current?.element ?? null, insertMode));
                                }}
                                style={{
                                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px',
                                    width: '68px', height: '56px', background: '#f3f5ff', border: `1px solid ${color}55`,
                                    borderRadius: '8px', color, fontSize: '11px', fontWeight: 700, cursor: 'grab', userSelect: 'none',
                                }}
                                onMouseEnter={(e) => { e.currentTarget.style.background = `${color}22`; e.currentTarget.style.borderColor = color; }}
                                onMouseLeave={(e) => { e.currentTarget.style.background = '#f3f5ff'; e.currentTarget.style.borderColor = `${color}55`; }}
                            >
                                <Icon size={22} />
                                {label}
                            </div>
                        ))}
                        <button
                            type="button"
                            data-insert-column
                            disabled={!selectedLineCell}
                            onClick={() => insertColumn('empty')}
                            title={selectedLineCell ? t('editor.insert.columnHint') : t('editor.insert.columnDisabled')}
                            style={{
                                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px',
                                width: '68px', height: '56px', background: '#f3f5ff', border: '1px solid #67e8f955',
                                borderRadius: '8px', color: '#0891b2', fontSize: '11px', fontWeight: 700, fontFamily: 'inherit',
                                cursor: selectedLineCell ? 'pointer' : 'not-allowed', opacity: selectedLineCell ? 1 : 0.45,
                            }}
                        >
                            <Columns3 size={22} />
                            {t('editor.insert.column')}
                        </button>
                        {hiddenColumnCells > 0 && (
                            <button
                                type="button"
                                data-show-hidden-columns
                                onClick={revealHiddenColumns}
                                title={t('editor.insert.showHiddenHint')}
                                style={{
                                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px',
                                    width: '68px', height: '56px', background: '#f3f5ff', border: '1px solid #fcd34d55',
                                    borderRadius: '8px', color: '#c2410c', fontSize: '10px', fontWeight: 700, fontFamily: 'inherit',
                                    cursor: 'pointer', lineHeight: 1.1, textAlign: 'center',
                                }}
                            >
                                <Eye size={20} />
                                {t('editor.insert.showHidden')}
                            </button>
                        )}
                        <button
                            type="button"
                            data-bg-toggle
                            onClick={() => setBgOpen(v => !v)}
                            title={t('editor.background.hint')}
                            style={{
                                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px',
                                width: '68px', height: '56px', background: bgOpen || pageBg ? '#c4b5fd22' : '#f3f5ff',
                                border: `1px solid ${bgOpen ? '#7c3aed' : '#c4b5fd55'}`,
                                borderRadius: '8px', color: '#7c3aed', fontSize: '11px', fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
                            }}
                        >
                            <Wallpaper size={22} />
                            {t('editor.background.title')}
                        </button>
                        <button
                            type="button"
                            data-page-props-toggle
                            onClick={() => setPagePropsOpen(true)}
                            title={t('editor.pageProps.hint')}
                            style={{
                                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px',
                                width: '68px', height: '56px',
                                background: pagePropsOpen ? 'rgba(14, 165, 233, 0.12)' : '#f3f5ff',
                                border: `1px solid ${pagePropsOpen ? '#0284c7' : '#7dd3fc55'}`,
                                borderRadius: '8px', color: '#0369a1', fontSize: '10px', fontWeight: 700, fontFamily: 'inherit',
                                cursor: 'pointer', lineHeight: 1.15, textAlign: 'center', padding: '4px',
                            }}
                        >
                            <FileSliders size={20} />
                            {t('editor.pageProps.title')}
                        </button>
                        <div style={{ marginLeft: 'auto', display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '190px' }}>
                            <select
                                data-insert-mode
                                value={insertMode}
                                onChange={(e) => setInsertMode(e.target.value as 'end' | InsertPosition)}
                                title={t('editor.insert.modeHint')}
                                style={{ ...fieldInputStyle, padding: '5px 8px', fontSize: '11px', fontFamily: 'inherit' }}
                            >
                                <option value="after">{t('editor.insert.after')}</option>
                                <option value="inside">{t('editor.insert.inside')}</option>
                                <option value="end">{t('editor.insert.end')}</option>
                            </select>
                            <span style={{ fontSize: '10px', color: '#6b7690' }}>
                                {insertMode === 'end'
                                    ? t('editor.insert.endHint')
                                    : selectedObject?.element ? t('editor.insert.selected', { tag: selectedObject.element.tagName.toLowerCase() }) : t('editor.insert.noSelection')}
                                {' · '}{t('editor.insert.dragHint')}
                            </span>
                        </div>
                        {selectedLineCell && insertMode === 'after' && (
                            <div data-line-column-hint style={{
                                flexBasis: '100%', fontSize: '10px', color: '#0891b2', padding: '4px 8px',
                                background: 'rgba(103, 232, 249, 0.08)', border: '1px solid rgba(103, 232, 249, 0.25)', borderRadius: '4px',
                            }}>
                                {t('editor.insert.lineColumnHint')}
                            </div>
                        )}
                    </div>

                    {bgOpen && (
                        <div
                            data-bg-panel
                            style={{
                                display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 12px', flexWrap: 'wrap',
                                background: '#eef4ff', borderBottom: '1px solid #e4e8f6', fontSize: '11px', color: '#334155',
                            }}
                        >
                            <div style={{
                                width: '56px', height: '72px', borderRadius: '4px', border: '1px solid #D9DEF0', flexShrink: 0,
                                background: pageBg ? `#fff url("${pageBg.image}") center top / 100% auto no-repeat` : '#E9EDFB',
                                display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#5B6680', fontSize: '9px', textAlign: 'center',
                            }}>
                                {!pageBg && t('editor.background.none')}
                            </div>
                            <label style={{
                                padding: '6px 10px', borderRadius: '6px', cursor: 'pointer', fontWeight: 700,
                                background: 'rgba(196, 181, 253, 0.15)', border: '1px solid rgba(196, 181, 253, 0.5)', color: '#6d28d9',
                            }}>
                                {pageBg ? t('editor.image.change') : t('editor.image.choose')}
                                <input
                                    type="file"
                                    accept="image/png,image/jpeg,image/svg+xml,image/webp"
                                    data-bg-file
                                    style={{ display: 'none' }}
                                    onChange={async (e) => {
                                        const file = e.target.files?.[0];
                                        e.target.value = '';
                                        if (!file) return;
                                        if (file.size > 8 * 1024 * 1024) { setBgError(t('editor.background.tooLarge')); return; }
                                        try {
                                            applyBackground({ image: await imageFileToDataUrl(file) });
                                        } catch (err) {
                                            setBgError((err as Error).message);
                                        }
                                    }}
                                />
                            </label>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                <span style={{ color: '#5b6680' }}>{t('editor.background.target')}</span>
                                <select
                                    data-bg-target
                                    value={pageBg?.target ?? 'page'}
                                    disabled={!pageBg}
                                    onChange={(e) => applyBackground({ target: e.target.value as PageBackground['target'] })}
                                    style={{ ...fieldInputStyle, padding: '5px 8px', fontSize: '11px', fontFamily: 'inherit' }}
                                >
                                    <option value="page">{t('editor.background.page')}</option>
                                    <option value="element">{t('editor.background.element')}</option>
                                </select>
                            </label>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                <span style={{ color: '#5b6680' }}>{t('editor.background.fit')}</span>
                                <select
                                    data-bg-fit
                                    value={pageBg?.fit ?? 'width'}
                                    disabled={!pageBg}
                                    onChange={(e) => applyBackground({ fit: e.target.value as PageBackground['fit'] })}
                                    style={{ ...fieldInputStyle, padding: '5px 8px', fontSize: '11px', fontFamily: 'inherit' }}
                                >
                                    {BG_FITS.map(f => <option key={f.id} value={f.id}>{t(`editor.background.fits.${f.id}`)}</option>)}
                                </select>
                            </label>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                <span style={{ color: '#5b6680' }}>{t('editor.background.opacity')}</span>
                                <select
                                    data-bg-opacity
                                    value={String(pageBg?.opacity ?? 1)}
                                    disabled={!pageBg}
                                    onChange={(e) => applyBackground({ opacity: Number(e.target.value) })}
                                    style={{ ...fieldInputStyle, padding: '5px 8px', fontSize: '11px', fontFamily: 'inherit' }}
                                >
                                    {[1, 0.75, 0.5, 0.3, 0.15].map(o => <option key={o} value={String(o)}>{o.toLocaleString(locale, { style: 'percent' })}</option>)}
                                </select>
                            </label>
                            {pageBg && (
                                <button
                                    type="button"
                                    data-bg-remove
                                    onClick={() => applyBackground(null)}
                                    style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #7f1d1d', background: 'transparent', color: '#dc2626', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                >
                                    {t('editor.background.remove')}
                                </button>
                            )}
                            <span style={{ flex: 1, minWidth: '200px', color: bgError ? '#dc2626' : '#6b7690', fontSize: '10px', lineHeight: 1.4 }}>
                                {bgError ?? (pageBg?.target === 'element' ? t('editor.background.elementHint') : t('editor.background.pageHint'))}
                                {pageBg && ` · ${(pageBg.image.length / 1024).toFixed(0)} kB`}
                            </span>
                        </div>
                    )}

                    {placing && (
                        <div
                            data-place-banner
                            style={{
                                display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap',
                                padding: '8px 12px', background: 'linear-gradient(90deg, #ede9fe, #e0f2fe)',
                                borderBottom: '1px solid #c4b5fd', color: '#5b21b6', fontSize: '11px',
                            }}
                        >
                            <span style={{ flex: 1, minWidth: '220px' }}>
                                📍 {placing.kind === 'sharebar' ? t('editor.placing.shareBar') : t('editor.placing.banner', { label: placing.label })}
                            </span>
                            {selectedObject?.element && (
                                <button
                                    data-place-selected
                                    onClick={() => { if (placeChosen(placing, resolveInsertTarget(selectedObjectRef.current?.element ?? null, 'after'))) setPlacing(null); }}
                                    style={{ padding: '4px 8px', background: '#ffffff', border: '1px solid #c4b5fd', borderRadius: '4px', color: '#6d28d9', fontSize: '10px', fontWeight: 700, cursor: 'pointer' }}
                                >
                                    {t('editor.placing.afterSelected')}
                                </button>
                            )}
                            {placing.kind !== 'sharebar' && (
                                <button
                                    data-place-end
                                    onClick={() => { const p = placing; setPlacing(null); insertField(p.key, null); }}
                                    style={{ padding: '4px 8px', background: '#ffffff', border: '1px solid #c4b5fd', borderRadius: '4px', color: '#6d28d9', fontSize: '10px', fontWeight: 700, cursor: 'pointer' }}
                                >
                                    {t('editor.move.toEnd')}
                                </button>
                            )}
                            <button
                                data-place-cancel
                                onClick={() => setPlacing(null)}
                                style={{ padding: '4px 8px', background: 'transparent', border: '1px solid #D9DEF0', borderRadius: '4px', color: '#5b6680', fontSize: '10px', fontWeight: 700, cursor: 'pointer' }}
                            >
                                {t('editor.common.cancelAction')}
                            </button>
                        </div>
                    )}

                    {gibReport && (() => {
                        const { report, layout } = gibReport;
                        const warn = report.overLimit || report.external.length > 0;
                        const row = (ok: boolean, text: string) => (
                            <li style={{ color: ok ? '#047857' : '#b45309' }}>{ok ? '✓' : '⚠'} {text}</li>
                        );
                        return (
                            <div
                                data-gib-report
                                style={{
                                    display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 12px',
                                    background: warn ? 'linear-gradient(90deg, #fef3c7, #fff7ed)' : 'linear-gradient(90deg, #d1fae5, #e0f2fe)',
                                    borderBottom: `1px solid ${warn ? '#fcd34d' : '#6ee7b7'}`, fontSize: '11px', lineHeight: 1.5,
                                }}
                            >
                                <div style={{ flex: 1, minWidth: '220px' }}>
                                    <div style={{ fontWeight: 700, color: '#1f2937' }}>{t('editor.gib.title')}</div>
                                    <ul style={{ margin: '2px 0 0', paddingLeft: '16px', listStyle: 'none' }}>
                                        {row(!report.overLimit, t(report.overLimit ? 'editor.gib.sizeOver' : 'editor.gib.sizeOk', {
                                            kb: (report.bytes / 1024).toFixed(1), limit: GIB_SIZE_LIMIT / 1024,
                                        }))}
                                        {row(!report.external.length, report.external.length
                                            ? t('editor.gib.external', { count: report.external.length, list: report.external.slice(0, 3).join(' · ') })
                                            : t('editor.gib.noExternal'))}
                                        {row(true, layout.rows ? t('editor.gib.columnsFixed', { count: layout.rows }) : t('editor.gib.columnsOk'))}
                                        {row(true, layout.responsive ? t('editor.gib.responsiveFixed', { count: layout.responsive }) : t('editor.gib.responsiveOk'))}
                                        {report.guideDropped && row(true, t('editor.gib.guideTxt'))}
                                    </ul>
                                </div>
                                <button
                                    data-gib-report-close
                                    onClick={() => setGibReport(null)}
                                    title={t('editor.gib.close')}
                                    style={{ padding: '2px 8px', background: 'transparent', border: '1px solid #D9DEF0', borderRadius: '4px', color: '#5b6680', fontSize: '12px', cursor: 'pointer' }}
                                >
                                    ✕
                                </button>
                            </div>
                        );
                    })()}

                    {moving && (
                        <div
                            data-move-banner
                            style={{
                                display: 'flex', alignItems: 'center', gap: '8px',
                                padding: '8px 12px', background: 'rgba(16, 185, 129, 0.12)',
                                borderBottom: '1px solid rgba(16, 185, 129, 0.4)',
                                color: '#059669', fontSize: '11px',
                            }}
                        >
                            <span style={{ flex: 1 }}>
                                ↕ {movingMulti && movingMulti.length > 1
                                    ? t('editor.move.bannerMulti', { count: movingMulti.length })
                                    : t('editor.move.banner')}
                            </span>
                            <button
                                onClick={() => {
                                    const loc = moving;
                                    const group = movingMulti;
                                    setMoving(null);
                                    setMovingMulti(null);
                                    if (group && group.length > 1) {
                                        for (const item of [...group].reverse()) moveTo(item, null);
                                    } else {
                                        moveTo(loc, null);
                                    }
                                }}
                                style={{ padding: '4px 8px', background: 'transparent', border: '1px solid rgba(16, 185, 129, 0.5)', borderRadius: '4px', color: '#059669', fontSize: '10px', fontWeight: 700, cursor: 'pointer' }}
                            >
                                {t('editor.move.toEnd')}
                            </button>
                            <button
                                onClick={() => { setMoving(null); setMovingMulti(null); }}
                                style={{ padding: '4px 8px', background: 'transparent', border: '1px solid #D9DEF0', borderRadius: '4px', color: '#5b6680', fontSize: '10px', fontWeight: 700, cursor: 'pointer' }}
                            >
                                {t('editor.common.cancelAction')}
                            </button>
                        </div>
                    )}

                    {!moving && multiLocators.length > 1 && (
                        <div
                            data-align-banner
                            style={{
                                display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap',
                                padding: '8px 12px', background: 'rgba(99, 102, 241, 0.10)',
                                borderBottom: '1px solid rgba(99, 102, 241, 0.35)',
                                color: '#4338ca', fontSize: '11px',
                            }}
                        >
                            <span style={{ fontWeight: 700, marginRight: '4px' }}>
                                ⊞ {t('editor.align.title', { count: multiLocators.length })}
                            </span>
                            {([
                                ['left', 'editor.align.left'],
                                ['center', 'editor.align.center'],
                                ['right', 'editor.align.right'],
                                ['top', 'editor.align.top'],
                                ['middle', 'editor.align.middle'],
                                ['bottom', 'editor.align.bottom'],
                            ] as const).map(([kind, key]) => (
                                <button
                                    key={kind}
                                    type="button"
                                    data-align={kind}
                                    onClick={() => applyAlign(kind)}
                                    title={t(key)}
                                    style={{ padding: '3px 8px', background: '#fff', border: '1px solid rgba(99, 102, 241, 0.45)', borderRadius: '4px', color: '#4338ca', fontSize: '10px', fontWeight: 700, cursor: 'pointer' }}
                                >
                                    {t(key)}
                                </button>
                            ))}
                            <button
                                type="button"
                                data-multi-move
                                onClick={() => {
                                    flushSourceEdits();
                                    const primary = selectedObject?.locator ?? multiLocators[0];
                                    setMoving(primary);
                                    setMovingMulti(multiLocators);
                                }}
                                title={t('editor.align.moveHint')}
                                style={{ padding: '3px 8px', background: 'rgba(16, 185, 129, 0.15)', border: '1px solid rgba(16, 185, 129, 0.45)', borderRadius: '4px', color: '#059669', fontSize: '10px', fontWeight: 700, cursor: 'pointer', marginLeft: 'auto' }}
                            >
                                ↕ {t('editor.align.move')}
                            </button>
                            <button
                                type="button"
                                onClick={() => setMultiLocators(selectedObject?.locator ? [selectedObject.locator] : [])}
                                style={{ padding: '3px 8px', background: 'transparent', border: '1px solid #D9DEF0', borderRadius: '4px', color: '#5b6680', fontSize: '10px', fontWeight: 700, cursor: 'pointer' }}
                            >
                                {t('editor.align.clear')}
                            </button>
                        </div>
                    )}

                    {/* Hata banner */}
                    {previewError && (
                        <div
                            style={{
                                padding: '10px 16px',
                                background: 'rgba(239, 68, 68, 0.12)',
                                borderBottom: '1px solid rgba(239, 68, 68, 0.4)',
                                color: '#dc2626',
                                fontSize: '12px',
                                fontFamily: 'monospace',
                                maxHeight: '120px',
                                overflow: 'auto',
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                                <AlertCircle size={14} />
                                <strong>{t('editor.preview.errorTitle')}</strong>
                            </div>
                            <div style={{ whiteSpace: 'pre-wrap', fontSize: '11px' }}>
                                {previewError}
                            </div>
                        </div>
                    )}

                    {/* iframe — Sprint 11 Aşama 1 (2026-10-03): scaled render TAMAMEN YENIDEN.
                        transform: scale KALDIRILDI (3 farklı yaklaşım denendi, hepsi
                        container overflow:auto + flex layout quirks'ına takıldı).

                        Yeni yaklaşım: scaledWidth/scaledHeight iframe'in GERÇEK
                        width/height'i olarak set edilir (CSS zoom property kullanmadan,
                        yani transform'suz). iframe natural layout'a scaled boyutuyla
                        katılır → container overflow:auto scroll DOĞAL tetikler.

                        scaledWidth = previewZoom × 100% (container'ın yüzdesi)
                        scaledHeight = iframeContentHeight × previewZoom (px)

                        Container block layout'a geçti (flex center yerine), iframe
                        display:block + margin:0 auto ile ortalanır. */}
                    <div ref={previewContainerRef} style={{
                        flex: 1, minHeight: 0, position: 'relative',
                        // Sprint 16 Aşama 5c — Container background/padding kaldırıldı.
                        // Eski: '#475569' + radial-gradient (ofis zemini) + padding 16px 8px.
                        // iframe doğal width (örn. e-Fatura A4 ~595px) container içinde
                        // sola yaslanır, boş gri alan olmaz. Selim'in "boşluk kısmını
                        // doldurmuyorsun" → "bu bant içinde kalsın" geri bildirimi.
                        background: 'transparent',
                        overflow: 'auto',  // scroll DOĞAL — iframe scaledHeight container'ı aşarsa scroll
                        padding: 0,
                    }}>
                        {previewHtml ? (
                            <iframe
                                ref={iframeRef}
                                srcDoc={previewHtml}
                                onLoad={handleIframeLoad}
                                style={{
                                    border: '1px solid rgba(0,0,0,0.12)',
                                    background: 'white',
                                    boxShadow: '0 25px 50px -12px rgba(0,0,0,0.55), 0 12px 24px -8px rgba(0,0,0,0.35), 0 0 0 1px rgba(0,0,0,0.04)',
                                    borderRadius: '2px',  // hafif köşe yumuşama (kağıt kenarı)
                                    // Sprint 16 Aşama 5a — iframe width: container'ı tam doldur.
                                    // Eski formül (100/zoom)*0.95 yanlıştı: zoom > 1 daha küçültüyordu.
                                    // Şimdi width: 100%, zoom sadece height scaling için kullanılıyor.
                                    width: '100%',
                                    maxWidth: 'none',
                                    minWidth: '0',
                                    // Sprint 16 Aşama 5f — iframe height: 100% (container'ı kapla).
                                    // Önceki: Math.round(iframeContentHeight * previewZoom) px
                                    // → content yüksekliği × zoom, iframe kendi scroll'u çıkıyordu
                                    // (Selim: "fatura canlı izle ekranında neden scroll çıkıyor").
                                    // Yeni: iframe container'ın tüm yüksekliğini kaplar, içerik
                                    // büyükse container scroll eder (overflow:auto zaten var).
                                    height: '100%',
                                    overflow: 'hidden',  // iframe kendi scroll'unu gizle — container scroll
                                    display: 'block',
                                    margin: '0',  // Sprint 16 Aşama 5c — sola yaslı (auto kaldırıldı, padding kalktı)
                                }}
                                title="XSLT Render Preview"
                            />
                        ) : (
                            <div
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    height: '100%',
                                    color: '#5b6680',
                                    fontSize: '14px',
                                    background: '#f3f5ff',
                                }}
                            >
                                {previewError ? t('editor.preview.failed') : t('editor.preview.waiting')}
                            </div>
                        )}
                    </div>
                </div>

                {/* Sprint 14 Aşama 2 + Sprint 15 Aşama 1 — Property Drawer (sağ slide-in, 360px).
                    source='xslt' ise XSLT binding edit (Sprint 14 Aşama 2).
                    source='preview' ise preview element tip-spesifik stil paneli (Sprint 15 Aşama 1). */}
                <div
                    data-property-drawer
                    style={{
                        position: 'absolute',
                        right: 0,
                        top: 0,
                        bottom: 0,
                        width: '360px',
                        background: '#ffffff',
                        borderLeft: '1px solid #D9DEF0',
                        transform: selectedObject ? 'translateX(0)' : 'translateX(100%)',
                        transition: 'transform 0.25s ease',
                        display: 'flex',
                        flexDirection: 'column',
                        zIndex: 10,
                        boxShadow: selectedObject ? '-8px 0 24px rgba(79, 70, 229, 0.18)' : 'none',
                    }}
                >
                    {selectedObject && (() => {
                        const sel = selectedObject;
                        const liveB = sel.locator?.kind === 'bind' ? xsltInstrumented.bindings[sel.locator.index] : undefined;
                        const b = liveB && sel.binding && liveB.xpath === sel.binding.xpath ? liveB : sel.binding;
                        const el = sel.element;
                        const kind = b ? (b.kind || 'dropdown') : null;
                        const tag = el ? el.tagName.toLowerCase() : '';
                        const view = el?.ownerDocument.defaultView;
                        const cs = el && view ? view.getComputedStyle(el) : null;
                        const isImg = tag === 'img';
                        const isInput = ['input', 'button', 'textarea', 'select'].includes(tag);
                        const isObj = sel.locator?.kind === 'obj';
                        const isTable = tag === 'table';
                        const objKind = isObj ? el?.getAttribute('data-obj-kind') : null;
                        const isFormula = objKind === 'formula';
                        const isField = objKind === 'field';
                        const isKarekod = objKind === 'karekod';
                        const isBarcode = objKind === 'barcode';
                        const isChart = objKind === 'chart';
                        const isCell = tag === 'td' || tag === 'th';
                        const isLiteral = sel.locator?.kind === 'el';
                        const elRect = el?.getBoundingClientRect();
                        const isLine = !!el && !isImg && (tag === 'hr'
                            || (!(el.textContent || '').trim() && !el.querySelector('img') && !!elRect && (elRect.height <= 6 || elRect.width <= 6)));
                        const bindingIndex = sel.locator?.kind === 'bind'
                            ? sel.locator.index
                            : (b ? xsltInstrumented.bindings.indexOf(b) : -1);
                        const kindDisplay = kind === 'dropdown' ? t('editor.panel.kind.dynamic')
                            : kind === 'static' ? t('editor.panel.kind.static')
                            : kind === 'element' ? t('editor.panel.kind.element')
                            : isObj ? `${t('editor.panel.kind.object')} · ${isFormula ? t('editor.insert.formula') : isField ? t('editor.panel.kind.field') : isKarekod ? t('editor.insert.qr') : isBarcode ? t('editor.insert.barcode') : isChart ? t('editor.insert.chart') : isImg ? t('editor.insert.image') : isTable ? t('editor.insert.table') : isInput ? t('editor.insert.input') : t('editor.insert.text')}`
                            : isImg ? t('editor.insert.image')
                            : isLine ? t('editor.panel.kind.line')
                            : isCell ? t('editor.panel.kind.cell')
                            : isLiteral ? t('editor.panel.kind.literal') : t('editor.panel.kind.preview');
                        // Öğeyi içeren şablon grupları (en yakın 4): tıklanınca grup seçilir.
                        const ancestors: HTMLElement[] = [];
                        for (let p = el?.parentElement ?? null; p && ancestors.length < 4; p = p.parentElement) {
                            const ptag = p.tagName.toLowerCase();
                            if (ptag === 'body' || ptag === 'html') break;
                            if (p.hasAttribute('data-xsrc') || p.hasAttribute('data-xslt-obj')) ancestors.push(p);
                        }
                        const selectAncestor = (p: HTMLElement) => {
                            const objId = p.getAttribute('data-xslt-obj');
                            if (objId) { openSelection(null, p, { kind: 'obj', id: objId }); return; }
                            const ordinal = Number(p.getAttribute('data-xsrc'));
                            const same = Array.from(p.ownerDocument.querySelectorAll(`[data-xsrc="${ordinal}"]`));
                            openSelection(null, p, { kind: 'el', ordinal, nth: Math.max(0, same.indexOf(p)) });
                        };
                        const nodeName = (n: HTMLElement) => `${n.tagName.toLowerCase()}${n.classList[0] ? `.${n.classList[0]}` : ''}`;
                        const kindColor = kind === 'dropdown' ? '#4f46e5'
                            : kind === 'static' ? '#059669'
                            : '#c2410c';
                        const canPersist = !!el && selectedSourceTagFound;
                        const fieldKey = (name: string) => `${sel.id}-${name}`;
                        const sectionTitle = (text: string, color = '#5b6680') => (
                            <div style={{ fontSize: '10px', fontWeight: 700, color, letterSpacing: '0.4px', textTransform: 'uppercase', margin: '14px 0 8px', paddingTop: '12px', borderTop: '1px solid #e4e8f6' }}>
                                {text}
                            </div>
                        );
                        const noteBox = (text: React.ReactNode, tone: 'info' | 'ok' | 'warn') => {
                            const c = tone === 'ok' ? ['rgba(16, 185, 129, 0.08)', 'rgba(16, 185, 129, 0.3)', '#059669']
                                : tone === 'warn' ? ['rgba(252, 211, 77, 0.06)', 'rgba(252, 211, 77, 0.3)', '#c2410c']
                                : ['rgba(99, 102, 241, 0.08)', 'rgba(99, 102, 241, 0.25)', '#94a3b8'];
                            return (
                                <div style={{ marginTop: '10px', padding: '10px 12px', background: c[0], border: `1px solid ${c[1]}`, borderRadius: '4px', fontSize: '10px', color: c[2], lineHeight: 1.5 }}>
                                    {text}
                                </div>
                            );
                        };
                        // Satır tablosunda hücrenin kendisi seçiliyse tek hücreyi silmek /
                        // gizlemek başlık ile veriyi kaydırır; işlem tüm kolona uygulanır.
                        // Şablonda doğrudan yazılmış, yalnız metin (ve <br/>) içeren öğe: metni düzenlenebilir.
                        const literalText = (() => {
                            if (!isLiteral || !el || !canPersist || isLine || isImg || isTable) return null;
                            const srcTag = resolveSourceTag(xsltContent, sel.locator);
                            const range = srcTag ? findElementContentRange(xsltContent, srcTag) : null;
                            if (!range) return null;
                            const inner = xsltContent.slice(range.start, range.end);
                            if (/<(?!br\s*\/?>)/i.test(inner)) return null;
                            const doc = new DOMParser().parseFromString(
                                `<x>${inner.replace(/\s+/g, ' ').replace(/\s*<br\s*\/?>\s*/gi, '\n')}</x>`, 'application/xml');
                            if (doc.getElementsByTagName('parsererror').length) return null;
                            return (doc.documentElement.textContent ?? '').split('\n').map(s => s.trim()).join('\n');
                        })();
                        const isColumnCell = !!selectedLineCell && (tag === 'td' || tag === 'th') && selectedLineCell.cell === el;
                        const elMovable = isLiteral && !!el && !!selectedBindPlacement?.movable && !design.paid;
                        const removable = isColumnCell || !!b || ((sel.locator?.kind === 'img' || isObj) && canPersist) || (elMovable && canPersist);
                        const handleRemove = () => {
                            if (isColumnCell) {
                                applyColumnEdit('remove');
                                return;
                            }
                            if (b) {
                                const updated = removeXsltBinding(xsltContent, b);
                                if (updated !== xsltContent) { setXsltContent(updated); closeSelection(); }
                                else console.warn(`[XSLTEditor] XSLT'ten sil no-op (line=${b.line}, multi-line olabilir)`);
                                return;
                            }
                            const tagRange = resolveSourceTag(xsltContent, sel.locator);
                            if (!tagRange) {
                                setSaveMessage(`⚠ ${t('editor.panel.notPersisted')}`);
                                return;
                            }
                            // Logo: yalnız img içeren hücreyi de kaldır — boş 60px sütun kalmasın
                            const next = tagRange.name.toLowerCase() === 'img'
                                ? removeImgAndEmptyCell(xsltContent, tagRange)
                                : removeElement(xsltContent, tagRange);
                            setXsltContent(next);
                            closeSelection();
                            setSaveStatus('idle');
                            setSaveMessage(`🗑 ${t('editor.panel.removedPersisted')}`);
                        };
                        return (
                            <>
                                <div style={{
                                    padding: '12px 14px', background: 'linear-gradient(90deg, #ede9fe, #e0f2fe)',
                                    borderBottom: '1px solid #c7d2fe',
                                    display: 'flex', alignItems: 'center', gap: '8px',
                                }}>
                                    <div style={{
                                        minWidth: '34px', padding: '2px 6px',
                                        background: 'rgba(99, 102, 241, 0.2)',
                                        border: '1px solid rgba(99, 102, 241, 0.5)',
                                        borderRadius: '4px', fontSize: '11px', fontWeight: 700,
                                        color: '#4f46e5', textAlign: 'center', fontFamily: 'monospace',
                                    }}>
                                        {bindingIndex >= 0 ? `B${bindingIndex + 1}` : `<${tag || '?'}>`}
                                    </div>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        <div style={{ fontSize: '12px', fontWeight: 700, color: '#1e293b', letterSpacing: '0.4px' }}>
                                            {t('editor.panel.title')}
                                        </div>
                                        <div style={{ fontSize: '10px', color: kindColor, fontWeight: 600, letterSpacing: '0.3px' }}>
                                            {kindDisplay}{b?.elementType ? ` · xsl:${b.elementType}` : ''}{tag ? ` · <${tag}>` : ''}
                                        </div>
                                    </div>
                                    <button
                                        onClick={closeSelection}
                                        title={t('editor.panel.close')}
                                        data-close-property-drawer
                                        style={{ padding: '4px 8px', background: 'transparent', border: '1px solid #D9DEF0', borderRadius: '4px', color: '#5b6680', cursor: 'pointer', fontSize: '11px' }}
                                        onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(239, 68, 68, 0.15)'; e.currentTarget.style.color = '#dc2626'; }}
                                        onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#5b6680'; }}
                                    >
                                        ✕
                                    </button>
                                </div>

                                {ancestors.length > 0 && (
                                    <div data-parent-path style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', padding: '6px 14px', background: '#faf5ff', borderBottom: '1px solid #e4e8f6', fontSize: '10px', color: '#6b7690' }}>
                                        <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px' }}>{t('editor.panel.parents')}:</span>
                                        {[...ancestors].reverse().map((p, i) => (
                                            <React.Fragment key={i}>
                                                {i > 0 && <span>›</span>}
                                                <button
                                                    type="button"
                                                    data-select-parent={ancestors.length - 1 - i}
                                                    title={t('editor.panel.selectParent')}
                                                    onClick={() => selectAncestor(p)}
                                                    style={{ padding: '2px 6px', background: '#ffffff', border: '1px solid #c4b5fd', borderRadius: '10px', color: '#6d28d9', fontSize: '10px', fontWeight: 600, fontFamily: 'monospace', cursor: 'pointer' }}
                                                >
                                                    {nodeName(p)}
                                                </button>
                                            </React.Fragment>
                                        ))}
                                    </div>
                                )}

                                <div style={{ flex: 1, padding: '0 14px 14px', overflowY: 'auto' }}>
                                    {selectedLineCell && el && (
                                        <div data-column-actions>
                                            {sectionTitle(t('editor.panel.column.title'), '#0891b2')}
                                            <div style={{ display: 'flex', gap: '6px' }}>
                                                <button
                                                    type="button"
                                                    data-column-remove
                                                    onClick={() => applyColumnEdit('remove')}
                                                    title={t('editor.panel.column.removeHint')}
                                                    style={{ flex: 1, padding: '6px 8px', background: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.4)', borderRadius: '4px', color: '#dc2626', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                                >
                                                    🗑 {t('editor.panel.column.remove')}
                                                </button>
                                                <button
                                                    type="button"
                                                    data-column-hide
                                                    onClick={() => applyColumnEdit('hide')}
                                                    title={t('editor.panel.column.hideHint')}
                                                    style={{ flex: 1, padding: '6px 8px', background: 'rgba(252, 211, 77, 0.15)', border: '1px solid rgba(252, 211, 77, 0.4)', borderRadius: '4px', color: '#c2410c', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                                >
                                                    👁 {t('editor.panel.column.hide')}
                                                </button>
                                            </div>
                                            {noteBox(t('editor.panel.column.note'), 'info')}
                                        </div>
                                    )}
                                    {selectedCardCtx && el && !design.paid && (
                                        <div data-card-table-actions>
                                            {sectionTitle(t('editor.cards.title'), '#0369a1')}
                                            {noteBox(t('editor.cards.note'), 'info')}
                                            <button
                                                type="button"
                                                data-card-table-move
                                                onClick={() => {
                                                    const table = selectedCardCtx.table;
                                                    const ordinal = Number(table.getAttribute('data-xsrc'));
                                                    if (Number.isNaN(ordinal)) return;
                                                    const same = Array.from(table.ownerDocument.querySelectorAll(`[data-xsrc="${ordinal}"]`));
                                                    const nth = Math.max(0, same.indexOf(table));
                                                    openSelection(null, table, { kind: 'el', ordinal, nth });
                                                    setSaveMessage(`↕ ${t('editor.cards.dragHint')}`);
                                                }}
                                                title={t('editor.cards.moveHint')}
                                                style={{ width: '100%', marginTop: '8px', padding: '7px 10px', background: 'rgba(14, 165, 233, 0.15)', border: '1px solid rgba(14, 165, 233, 0.45)', borderRadius: '4px', color: '#0369a1', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                            >
                                                ↕ {t('editor.cards.move')}
                                            </button>
                                            <div style={{ fontSize: '10px', color: '#64748b', marginTop: '6px', lineHeight: 1.4 }}>
                                                {t('editor.cards.dragHint')}
                                            </div>
                                        </div>
                                    )}
                                    {selectedLineTableCtx && el && !design.paid && (
                                        <div data-line-table-actions>
                                            {sectionTitle(t('editor.lineTable.title'), '#7c3aed')}
                                            {noteBox(t('editor.lineTable.note'), 'info')}
                                            <button
                                                type="button"
                                                data-line-table-move
                                                onClick={() => {
                                                    const table = selectedLineTableCtx.table;
                                                    const ordinal = Number(table.getAttribute('data-xsrc'));
                                                    if (Number.isNaN(ordinal)) return;
                                                    const same = Array.from(table.ownerDocument.querySelectorAll(`[data-xsrc="${ordinal}"]`));
                                                    const nth = Math.max(0, same.indexOf(table));
                                                    openSelection(null, table, { kind: 'el', ordinal, nth });
                                                    setSaveMessage(`↕ ${t('editor.lineTable.dragHint')}`);
                                                }}
                                                title={t('editor.lineTable.moveHint')}
                                                style={{ width: '100%', marginTop: '8px', padding: '7px 10px', background: 'rgba(124, 58, 237, 0.12)', border: '1px solid rgba(124, 58, 237, 0.4)', borderRadius: '4px', color: '#6d28d9', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                            >
                                                ↕ {t('editor.lineTable.move')}
                                            </button>
                                            <div style={{ fontSize: '10px', color: '#64748b', marginTop: '6px', lineHeight: 1.4 }}>
                                                {t('editor.lineTable.dragHint')}
                                            </div>
                                        </div>
                                    )}
                                    {selectedSummaryCtx && el && !design.paid && (
                                        <div data-summary-row-actions>
                                            {sectionTitle(t('editor.rows.title'), '#0f766e')}
                                            {noteBox(t('editor.rows.note'), 'info')}
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
                                                <button
                                                    type="button"
                                                    data-row-add
                                                    onClick={() => setRowComposerOpen((o) => {
                                                        if (o) return false;
                                                        setRowSlots(emptyRowSlots());
                                                        setPlacing(null);
                                                        return true;
                                                    })}
                                                    title={t('editor.rows.addHint')}
                                                    style={{ flex: '1 1 40%', padding: '6px 8px', background: rowComposerOpen ? 'rgba(15, 118, 110, 0.22)' : 'rgba(15, 118, 110, 0.12)', border: '1px solid rgba(15, 118, 110, 0.4)', borderRadius: '4px', color: '#0f766e', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                                >
                                                    + {t('editor.rows.add')}
                                                </button>
                                                <button
                                                    type="button"
                                                    data-row-blank
                                                    onClick={() => applySummaryRowEdit(addEmptyRowAfter)}
                                                    title={t('editor.rows.blankHint')}
                                                    style={{ flex: '1 1 40%', padding: '6px 8px', background: 'rgba(15, 118, 110, 0.08)', border: '1px solid rgba(15, 118, 110, 0.3)', borderRadius: '4px', color: '#0f766e', fontSize: '11px', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                                                >
                                                    + {t('editor.rows.blank')}
                                                </button>
                                                <button
                                                    type="button"
                                                    data-row-dup
                                                    onClick={() => applySummaryRowEdit(duplicateRowAfter)}
                                                    title={t('editor.rows.dupHint')}
                                                    style={{ flex: '1 1 40%', padding: '6px 8px', background: 'rgba(15, 118, 110, 0.12)', border: '1px solid rgba(15, 118, 110, 0.4)', borderRadius: '4px', color: '#0f766e', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                                >
                                                    ⧉ {t('editor.rows.dup')}
                                                </button>
                                                <button
                                                    type="button"
                                                    data-row-up
                                                    onClick={() => applySummaryRowEdit((xslt, tag) => moveSummaryRowBy(xslt, tag, -1))}
                                                    title={t('editor.rows.moveUp')}
                                                    style={{ flex: '1 1 18%', padding: '6px 8px', background: 'rgba(16, 185, 129, 0.12)', border: '1px solid rgba(16, 185, 129, 0.45)', borderRadius: '4px', color: '#059669', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                                >
                                                    ↑
                                                </button>
                                                <button
                                                    type="button"
                                                    data-row-down
                                                    onClick={() => applySummaryRowEdit((xslt, tag) => moveSummaryRowBy(xslt, tag, 1))}
                                                    title={t('editor.rows.moveDown')}
                                                    style={{ flex: '1 1 18%', padding: '6px 8px', background: 'rgba(16, 185, 129, 0.12)', border: '1px solid rgba(16, 185, 129, 0.45)', borderRadius: '4px', color: '#059669', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                                >
                                                    ↓
                                                </button>
                                                <button
                                                    type="button"
                                                    data-row-move
                                                    disabled={tag !== 'tr' && !selectedSummaryCtx.row.hasAttribute('data-xsrc')}
                                                    onClick={() => {
                                                        const row = selectedSummaryCtx.row;
                                                        const ordinal = Number(row.getAttribute('data-xsrc'));
                                                        if (Number.isNaN(ordinal)) return;
                                                        const same = Array.from(row.ownerDocument.querySelectorAll(`[data-xsrc="${ordinal}"]`));
                                                        openSelection(null, row, { kind: 'el', ordinal, nth: Math.max(0, same.indexOf(row)) });
                                                        flushSourceEdits();
                                                        setMoving({ kind: 'el', ordinal, nth: Math.max(0, same.indexOf(row)) });
                                                    }}
                                                    title={t('editor.rows.moveHint')}
                                                    style={{ flex: '1 1 40%', padding: '6px 8px', background: 'rgba(16, 185, 129, 0.12)', border: '1px solid rgba(16, 185, 129, 0.45)', borderRadius: '4px', color: '#059669', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                                >
                                                    ↕ {t('editor.rows.move')}
                                                </button>
                                                <button
                                                    type="button"
                                                    data-row-remove
                                                    disabled={countSiblingRows(xsltContent, selectedSummaryCtx.rowTag) <= 1}
                                                    onClick={() => applySummaryRowEdit(removeSummaryRow)}
                                                    title={t('editor.rows.removeHint')}
                                                    style={{ flex: '1 1 40%', padding: '6px 8px', background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: '4px', color: '#dc2626', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', opacity: countSiblingRows(xsltContent, selectedSummaryCtx.rowTag) <= 1 ? 0.45 : 1 }}
                                                >
                                                    🗑 {t('editor.rows.remove')}
                                                </button>
                                            </div>
                                            {rowComposerOpen && (() => {
                                                const totals = catalog.filter((f) => !isLineField(f)
                                                    && /LegalMonetaryTotal|TaxTotal|WithholdingTaxTotal|AllowanceCharge|PayableRounding/i.test(f.path));
                                                const others = catalog.filter((f) => !isLineField(f) && !totals.some((tf) => tf.key === f.key));
                                                return (
                                                    <div
                                                        data-row-composer
                                                        style={{ marginTop: '10px', padding: '10px', background: '#f0fdfa', border: '1px solid rgba(15, 118, 110, 0.25)', borderRadius: '6px' }}
                                                    >
                                                        <div style={{ fontSize: '11px', fontWeight: 700, color: '#0f766e', marginBottom: '6px' }}>
                                                            {t('editor.rows.composerTitle')}
                                                        </div>
                                                        <div style={{
                                                            fontSize: '10px', color: '#0f766e', marginBottom: '8px', lineHeight: 1.45,
                                                            padding: '6px 8px', background: 'rgba(14, 165, 233, 0.12)', border: '1px solid rgba(56, 189, 248, 0.35)', borderRadius: '4px',
                                                        }}>
                                                            {t('editor.rows.composerHint')}
                                                        </div>
                                                        {rowSlots.map((slot, idx) => (
                                                            <div
                                                                key={slot.id}
                                                                data-row-slot={idx}
                                                                style={{ display: 'grid', gridTemplateColumns: '28px 72px 1fr auto', gap: '4px', alignItems: 'center', marginBottom: '6px' }}
                                                            >
                                                                <span style={{ fontSize: '10px', fontWeight: 700, color: '#0f766e' }}>{idx + 1}.</span>
                                                                <select
                                                                    value={slot.kind}
                                                                    onChange={(e) => {
                                                                        const kind = e.target.value as 'text' | 'field';
                                                                        setRowSlots((prev) => prev.map((s) => s.id === slot.id ? { ...s, kind } : s));
                                                                    }}
                                                                    style={{ fontSize: '10px', padding: '4px', border: '1px solid #D9DEF0', borderRadius: '4px' }}
                                                                >
                                                                    <option value="text">{t('editor.rows.slotText')}</option>
                                                                    <option value="field">{t('editor.rows.slotField')}</option>
                                                                </select>
                                                                {slot.kind === 'text' ? (
                                                                    <input
                                                                        type="text"
                                                                        value={slot.text}
                                                                        placeholder={t('editor.rows.slotTextPh')}
                                                                        onChange={(e) => setRowSlots((prev) => prev.map((s) => s.id === slot.id ? { ...s, text: e.target.value } : s))}
                                                                        style={{ fontSize: '11px', padding: '4px 6px', border: '1px solid #D9DEF0', borderRadius: '4px' }}
                                                                    />
                                                                ) : (
                                                                    <select
                                                                        value={slot.fieldKey}
                                                                        onChange={(e) => setRowSlots((prev) => prev.map((s) => s.id === slot.id ? { ...s, fieldKey: e.target.value } : s))}
                                                                        style={{ fontSize: '10px', padding: '4px', border: '1px solid #D9DEF0', borderRadius: '4px' }}
                                                                    >
                                                                        <option value="">{t('editor.rows.pickField')}</option>
                                                                        <optgroup label={t('editor.rows.totalsGroup')}>
                                                                            {totals.map((f) => (
                                                                                <option key={f.key} value={f.key}>{f.label}</option>
                                                                            ))}
                                                                        </optgroup>
                                                                        <optgroup label={t('editor.rows.allFieldsGroup')}>
                                                                            {others.map((f) => (
                                                                                <option key={f.key} value={f.key}>{f.label}</option>
                                                                            ))}
                                                                        </optgroup>
                                                                    </select>
                                                                )}
                                                                <div style={{ display: 'flex', gap: '2px' }}>
                                                                    <button
                                                                        type="button"
                                                                        disabled={idx === 0}
                                                                        onClick={() => setRowSlots((prev) => {
                                                                            if (idx === 0) return prev;
                                                                            const next = [...prev];
                                                                            [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                                                            return next;
                                                                        })}
                                                                        title={t('editor.rows.moveUp')}
                                                                        style={{ padding: '2px 5px', fontSize: '10px', cursor: idx === 0 ? 'default' : 'pointer', opacity: idx === 0 ? 0.4 : 1, border: '1px solid #D9DEF0', borderRadius: '3px', background: '#fff' }}
                                                                    >
                                                                        ↑
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        disabled={idx === rowSlots.length - 1}
                                                                        onClick={() => setRowSlots((prev) => {
                                                                            if (idx >= prev.length - 1) return prev;
                                                                            const next = [...prev];
                                                                            [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                                                                            return next;
                                                                        })}
                                                                        title={t('editor.rows.moveDown')}
                                                                        style={{ padding: '2px 5px', fontSize: '10px', cursor: idx === rowSlots.length - 1 ? 'default' : 'pointer', opacity: idx === rowSlots.length - 1 ? 0.4 : 1, border: '1px solid #D9DEF0', borderRadius: '3px', background: '#fff' }}
                                                                    >
                                                                        ↓
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        disabled={rowSlots.length <= 1}
                                                                        onClick={() => setRowSlots((prev) => prev.filter((s) => s.id !== slot.id))}
                                                                        title={t('editor.rows.removeSlot')}
                                                                        style={{ padding: '2px 5px', fontSize: '10px', cursor: rowSlots.length <= 1 ? 'default' : 'pointer', opacity: rowSlots.length <= 1 ? 0.4 : 1, border: '1px solid rgba(239,68,68,0.35)', borderRadius: '3px', background: '#fff', color: '#dc2626' }}
                                                                    >
                                                                        ×
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        ))}
                                                        <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    rowSlotIdRef.current += 1;
                                                                    setRowSlots((prev) => [...prev, { id: rowSlotIdRef.current, kind: 'field', text: '', fieldKey: '' }]);
                                                                }}
                                                                style={{ flex: 1, padding: '5px 8px', fontSize: '10px', fontWeight: 700, border: '1px dashed rgba(15,118,110,0.45)', borderRadius: '4px', background: '#fff', color: '#0f766e', cursor: 'pointer' }}
                                                            >
                                                                + {t('editor.rows.addSlot')}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                data-row-composer-apply
                                                                onClick={() => applyConfiguredSummaryRow()}
                                                                style={{ flex: 1, padding: '5px 8px', fontSize: '10px', fontWeight: 700, border: '1px solid rgba(15,118,110,0.5)', borderRadius: '4px', background: 'rgba(15,118,110,0.15)', color: '#0f766e', cursor: 'pointer' }}
                                                            >
                                                                ✓ {t('editor.rows.applyComposer')}
                                                            </button>
                                                        </div>
                                                    </div>
                                                );
                                            })()}
                                            {selectedSummaryCtx.cell && !isField && !selectedSummaryCtx.cell.querySelector('[data-obj-kind="field"]') && (
                                                <div data-summary-field-upgrade style={{ marginTop: '12px' }}>
                                                    {sectionTitle(t('editor.rows.upgradeTitle'), '#0284c7')}
                                                    {noteBox(t('editor.rows.upgradeHint'), 'info')}
                                                    <label style={fieldLabelStyle}>{t('editor.panel.shownField')}</label>
                                                    <select
                                                        data-summary-upgrade-field
                                                        defaultValue=""
                                                        onChange={(e) => {
                                                            const key = e.target.value;
                                                            if (key) upgradeSummaryCellToField(key);
                                                        }}
                                                        style={{ ...fieldInputStyle, marginBottom: '6px' }}
                                                    >
                                                        <option value="">{t('editor.rows.pickField')}</option>
                                                        <CatalogOptions fields={catalog.filter((f) => !isLineField(f))} xmlDoc={xmlDoc} />
                                                    </select>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                    {kind === 'dropdown' && b && (
                                        <>
                                            {sectionTitle(t('editor.panel.xmlField'), '#4f46e5')}
                                            <div data-bind-info style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 10px', fontSize: '11px', alignItems: 'baseline' }}>
                                                <span style={{ color: '#5b6680' }}>{t('editor.panel.fieldName')}</span>
                                                <span data-bind-label style={{ color: '#1e293b', fontWeight: 700 }}>{bindingInfo.get(b)?.label ?? '—'}</span>
                                                <span style={{ color: '#5b6680' }}>{t('editor.panel.xmlName')}</span>
                                                <span data-bind-xml style={{ color: '#0284c7', fontFamily: 'monospace', wordBreak: 'break-all' }}>{bindingInfo.get(b)?.xml || '—'}</span>
                                            </div>
                                            <label style={{ ...fieldLabelStyle, marginTop: '10px' }}>{t('editor.panel.xpath')}</label>
                                            <div
                                                data-readonly-xpath
                                                style={{
                                                    padding: '8px 10px', background: '#f7f8ff',
                                                    border: '1px dashed #D9DEF0', borderRadius: '4px',
                                                    color: '#334155', fontSize: '12px', fontFamily: 'monospace',
                                                    wordBreak: 'break-all',
                                                }}
                                            >
                                                {b.xpath}
                                            </div>
                                            {el && (
                                                <div style={{ marginTop: '8px', fontSize: '11px', color: '#5b6680' }}>
                                                    {t('editor.panel.previewValue')}{' '}
                                                    <span style={{ color: '#1e293b', fontWeight: 600, wordBreak: 'break-all' }}>
                                                        {(el.textContent || '').trim().slice(0, 120) || t('editor.panel.empty')}
                                                    </span>
                                                </div>
                                            )}
                                            {noteBox(`🔒 ${t('editor.panel.xmlLocked')}`, 'info')}
                                        </>
                                    )}

                                    {el && !design.paid && (() => {
                                        const group = collectPortableGroup(el);
                                        const showMoveStatus = (sel.locator?.kind === 'bind' || isLiteral) && selectedBindPlacement
                                            && (selectedBindPlacement.detach || !selectedBindPlacement.movable);
                                        const showGroupAlign = group.length >= 2;
                                        if (!showMoveStatus && !showGroupAlign) return null;
                                        const alignKinds = [
                                            ['left', 'editor.align.left'],
                                            ['center', 'editor.align.center'],
                                            ['right', 'editor.align.right'],
                                            ['top', 'editor.align.top'],
                                            ['middle', 'editor.align.middle'],
                                            ['bottom', 'editor.align.bottom'],
                                        ] as const;
                                        return (
                                            <div data-bind-move-status>
                                                {showMoveStatus && (
                                                    <>
                                                        {sectionTitle(t('editor.panel.move.title'), '#059669')}
                                                        {group.length > 0 ? (
                                                            noteBox(t('editor.panel.move.cellPortable'), 'info')
                                                        ) : selectedBindPlacement && !selectedBindPlacement.movable && (selectedBindPlacement.detach === 'cell'
                                                            ? noteBox(t('editor.panel.move.inCell'), 'info')
                                                            : noteBox(selectedBindPlacement.reason, 'warn'))}
                                                        {group.map(({ el: kid, loc }) => {
                                                            const id = loc.kind === 'obj' ? loc.id : '';
                                                            const kidKind = kid.getAttribute('data-obj-kind');
                                                            const key = kid.getAttribute('data-field') || '';
                                                            const fObj = key ? catalog.find((c) => c.key === key) : null;
                                                            const label = kidKind === 'field'
                                                                ? (fObj?.label ?? key.split('/').pop() ?? key)
                                                                : ((kid.textContent || '').trim().slice(0, 40) || t('editor.insert.text'));
                                                            if (!id) return null;
                                                            return (
                                                                <button
                                                                    key={id}
                                                                    type="button"
                                                                    data-move-cell-child
                                                                    onClick={() => {
                                                                        flushSourceEdits();
                                                                        openSelection(null, kid, { kind: 'obj', id });
                                                                        setMoving({ kind: 'obj', id });
                                                                    }}
                                                                    style={{ width: '100%', marginTop: '6px', padding: '7px 10px', background: 'rgba(16, 185, 129, 0.15)', border: '1px solid rgba(16, 185, 129, 0.45)', borderRadius: '4px', color: '#059669', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}
                                                                >
                                                                    ↕ {t('editor.panel.move.button')} · {label}
                                                                </button>
                                                            );
                                                        })}
                                                        {selectedBindPlacement?.detach && group.length === 0 && (
                                                            <button
                                                                type="button"
                                                                data-bind-detach
                                                                onClick={() => {
                                                                    if (sel.locator?.kind === 'bind') detachBinding(sel.locator.index);
                                                                    else if (sel.locator?.kind === 'el') detachCell(sel.locator.ordinal);
                                                                }}
                                                                title={t('editor.panel.move.detachHint')}
                                                                style={{ width: '100%', marginTop: '8px', padding: '7px 10px', background: 'rgba(16, 185, 129, 0.15)', border: '1px solid rgba(16, 185, 129, 0.45)', borderRadius: '4px', color: '#059669', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                                            >
                                                                ✂ {selectedBindPlacement.detach === 'cell' ? t('editor.panel.move.detachCell') : t('editor.panel.move.detachValue')}
                                                            </button>
                                                        )}
                                                        {selectedBindPlacement?.detach && group.length > 0 && (
                                                            <button
                                                                type="button"
                                                                data-bind-detach
                                                                onClick={() => {
                                                                    if (sel.locator?.kind === 'bind') detachBinding(sel.locator.index);
                                                                    else if (sel.locator?.kind === 'el') detachCell(sel.locator.ordinal);
                                                                }}
                                                                title={t('editor.panel.move.detachHint')}
                                                                style={{ width: '100%', marginTop: '8px', padding: '7px 10px', background: 'rgba(16, 185, 129, 0.08)', border: '1px dashed rgba(16, 185, 129, 0.35)', borderRadius: '4px', color: '#059669', fontSize: '10px', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                                                            >
                                                                ✂ {selectedBindPlacement.detach === 'cell' ? t('editor.panel.move.detachCell') : t('editor.panel.move.detachValue')}
                                                            </button>
                                                        )}
                                                        {selectedBindPlacement?.detach === 'value' && group.length === 0 && noteBox(t('editor.panel.move.valueNote'), 'info')}
                                                    </>
                                                )}
                                                {showGroupAlign && (
                                                    <div data-group-align style={{ marginTop: showMoveStatus ? '12px' : 0 }}>
                                                        {sectionTitle(t('editor.align.groupTitle'), '#4338ca')}
                                                        {noteBox(t('editor.align.groupHint'), 'info')}
                                                        <button
                                                            type="button"
                                                            data-group-select-align
                                                            onClick={() => selectGroupForAlign(el)}
                                                            style={{ width: '100%', marginBottom: '8px', padding: '7px 10px', background: 'rgba(99, 102, 241, 0.12)', border: '1px solid rgba(99, 102, 241, 0.45)', borderRadius: '4px', color: '#4338ca', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                                        >
                                                            ⊞ {t('editor.align.selectGroup', { count: group.length })}
                                                        </button>
                                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                                                            {alignKinds.map(([kind, key]) => (
                                                                <button
                                                                    key={kind}
                                                                    type="button"
                                                                    data-align={kind}
                                                                    onClick={() => {
                                                                        selectGroupForAlign(el);
                                                                        applyAlign(kind);
                                                                    }}
                                                                    title={t(key)}
                                                                    style={{ padding: '4px 8px', background: '#fff', border: '1px solid rgba(99, 102, 241, 0.45)', borderRadius: '4px', color: '#4338ca', fontSize: '10px', fontWeight: 700, cursor: 'pointer' }}
                                                                >
                                                                    {t(key)}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })()}

                                    {kind !== 'element' && el && (() => {
                                        const all = [el, ...Array.from(el.querySelectorAll<HTMLElement>('[data-render-indexes]'))]
                                            .flatMap(n => (n.getAttribute('data-render-indexes') || '').split(/\s+/).filter(Boolean).map(Number))
                                            .filter((n, i, list) => Number.isInteger(n) && n !== bindingIndex && list.indexOf(n) === i && !!xsltInstrumented.bindings[n]);
                                        const dynamic = all.filter(i => (xsltInstrumented.bindings[i].kind || 'dropdown') === 'dropdown');
                                        const inner = (kind === 'dropdown' ? dynamic : [...dynamic, ...all.filter(i => !dynamic.includes(i))]).slice(0, 15);
                                        // Satır ekle ile konan alan objeleri örnek XML'de yoksa BIND basılmaz;
                                        // data-field üzerinden yine de VERİ ALANI listesinde göster.
                                        const fieldObjs = Array.from(el.querySelectorAll<HTMLElement>('[data-obj-kind="field"][data-field]'))
                                            .filter((n) => n !== el || !isField)
                                            .filter((n) => !n.hasAttribute('data-edesign-hidden') && !n.closest('[data-edesign-hidden]'));
                                        const listedKeys = new Set(fieldObjs.map((n) => n.getAttribute('data-field') || ''));
                                        // Binding zaten listelenen alanla aynıysa tekrar etme (xpath ucu ≈ key)
                                        const bindOnly = inner.filter((i) => {
                                            const ib = xsltInstrumented.bindings[i];
                                            if (!ib || ib.kind === 'static') return true;
                                            const xml = bindingInfo.get(ib)?.xml || '';
                                            return ![...listedKeys].some((k) => k && (xml === k || ib.xpath.includes(k) || k.endsWith(xml)));
                                        });
                                        if (kind === 'dropdown' && !dynamic.length && !fieldObjs.length) return null;
                                        const totalFields = fieldObjs.length + bindOnly.filter((i) => (xsltInstrumented.bindings[i]?.kind || 'dropdown') === 'dropdown').length;
                                        if (kind === 'dropdown' && !totalFields) return null;
                                        // Seçili öğe zaten alan objesi ise kendi paneli var; yalnız iç/kardeş alanlar kalsın
                                        if (isField && !fieldObjs.length && !bindOnly.length) return null;
                                        return (
                                            <div data-contained-fields>
                                                {sectionTitle(kind === 'dropdown' ? t('editor.panel.otherFields', { count: Math.max(dynamic.length, fieldObjs.length) })
                                                    : totalFields ? `${t('editor.panel.xmlField')} · ${t('editor.panel.fieldsHere', { count: totalFields })}` : t('editor.panel.xmlField'), '#4f46e5')}
                                                {!totalFields && !fieldObjs.length && (
                                                    <div data-no-xml-field style={{ fontSize: '11px', color: '#5b6680', marginBottom: '6px' }}>
                                                        {kind === 'static' ? t('editor.panel.staticNote') : t('editor.panel.noXmlNote')}
                                                    </div>
                                                )}
                                                {fieldObjs.map((obj) => {
                                                    const id = obj.getAttribute('data-xslt-obj') || '';
                                                    const key = obj.getAttribute('data-field') || '';
                                                    const fObj = catalog.find((c) => c.key === key);
                                                    const label = fObj?.label ?? key.split('/').pop() ?? key;
                                                    return (
                                                        <button
                                                            key={`obj-${id || key}`}
                                                            type="button"
                                                            onClick={() => openSelection(null, obj, { kind: 'obj', id })}
                                                            title={key}
                                                            style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', width: '100%', marginBottom: '3px', padding: '5px 8px', background: '#f3f5ff', border: '1px solid #D9DEF0', borderRadius: '4px', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}
                                                        >
                                                            <span style={{ fontSize: '11px', color: '#1e293b', fontWeight: 600 }}>{label}</span>
                                                            <span style={{ fontSize: '9px', color: '#0284c7', fontFamily: 'monospace', wordBreak: 'break-all' }}>XML: {key}</span>
                                                            {!design.paid && id && (
                                                                <span
                                                                    role="button"
                                                                    tabIndex={0}
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        flushSourceEdits();
                                                                        openSelection(null, obj, { kind: 'obj', id });
                                                                        setMoving({ kind: 'obj', id });
                                                                    }}
                                                                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); flushSourceEdits(); openSelection(null, obj, { kind: 'obj', id }); setMoving({ kind: 'obj', id }); } }}
                                                                    style={{ marginTop: '4px', fontSize: '10px', fontWeight: 700, color: '#059669' }}
                                                                >
                                                                    ↕ {t('editor.panel.move.button')}
                                                                </span>
                                                            )}
                                                        </button>
                                                    );
                                                })}
                                                {bindOnly.map(i => {
                                                    const ib = xsltInstrumented.bindings[i];
                                                    if (!ib) return null;
                                                    const ii = bindingInfo.get(ib);
                                                    return (
                                                        <button
                                                            key={i}
                                                            type="button"
                                                            onClick={() => handleBindingClick(ib)}
                                                            title={ib.xpath}
                                                            style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', width: '100%', marginBottom: '3px', padding: '5px 8px', background: '#f3f5ff', border: '1px solid #D9DEF0', borderRadius: '4px', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}
                                                        >
                                                            <span style={{ fontSize: '11px', color: '#1e293b', fontWeight: 600 }}>B{i + 1} · {ii?.label ?? (ib.kind === 'static' ? ib.xpath.replace(/^static:\s*/, '').slice(0, 40) : ii?.xml || ib.xpath)}</span>
                                                            {ib.kind !== 'static' && <span style={{ fontSize: '9px', color: '#0284c7', fontFamily: 'monospace', wordBreak: 'break-all' }}>XML: {ii?.xml || ib.xpath}</span>}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        );
                                    })()}

                                    {literalText !== null && (
                                        <>
                                            {sectionTitle(t('editor.panel.textContent'), '#059669')}
                                            <FieldTextArea key={fieldKey('literal-text')} label={t('editor.insert.text')} currentValue={literalText} onChange={(v) => handleContentChange(textToMarkup(v))} />
                                        </>
                                    )}

                                    {kind === 'static' && (
                                        <>
                                            {sectionTitle(t('editor.panel.textContent'), '#059669')}
                                            <textarea
                                                data-property-input
                                                value={propertyDraft.value || ''}
                                                onChange={(e) => handleXsltPropertyChange(e.target.value)}
                                                spellCheck={false}
                                                style={{
                                                    boxSizing: 'border-box', width: '100%', minHeight: '60px', maxHeight: '220px',
                                                    padding: '8px 10px', background: '#f3f5ff',
                                                    border: '1px solid #D9DEF0', borderRadius: '4px',
                                                    color: '#1e293b', fontSize: '12px', fontFamily: 'monospace',
                                                    resize: 'vertical', outline: 'none',
                                                }}
                                                onFocus={(e) => e.currentTarget.style.borderColor = '#6366f1'}
                                                onBlur={(e) => e.currentTarget.style.borderColor = '#D9DEF0'}
                                            />
                                        </>
                                    )}

                                    {kind === 'element' && b && (
                                        <>
                                            {sectionTitle(`${t('editor.panel.condition')} (${propertyDraft['__attr__'] || 'select'})`, '#c2410c')}
                                            <textarea
                                                data-property-input
                                                value={propertyDraft.value || ''}
                                                onChange={(e) => handleXsltPropertyChange(e.target.value)}
                                                spellCheck={false}
                                                style={{
                                                    boxSizing: 'border-box', width: '100%', minHeight: '60px', maxHeight: '220px',
                                                    padding: '8px 10px', background: '#f3f5ff',
                                                    border: '1px solid #D9DEF0', borderRadius: '4px',
                                                    color: '#1e293b', fontSize: '12px', fontFamily: 'monospace',
                                                    resize: 'vertical', outline: 'none',
                                                }}
                                                onFocus={(e) => e.currentTarget.style.borderColor = '#6366f1'}
                                                onBlur={(e) => e.currentTarget.style.borderColor = '#D9DEF0'}
                                            />
                                            {noteBox(t('editor.panel.elementNote'), 'info')}
                                        </>
                                    )}

                                    {b && kind !== 'element' && !el && noteBox(t('editor.panel.notVisible'), 'warn')}

                                    {isObj && el && isTable && (
                                        <>
                                            {sectionTitle(t('editor.insert.table'), '#c2410c')}
                                            <TableEditor key={fieldKey('table')} table={el as HTMLTableElement} onChange={handleContentChange} onAttr={handleAttrChange} onStyle={handleStyleChange} docLang={docLang} />
                                        </>
                                    )}

                                    {isObj && el && isFormula && (
                                        <>
                                            {sectionTitle(t('editor.insert.formula'), '#db2777')}
                                            <FormulaEditor key={fieldKey('formula')} el={el} catalog={catalog} xmlDoc={xmlDoc} inLine={selectedObjInLine()} docLang={docLang} onChange={handleFormulaChange} />
                                            {noteBox(t('editor.panel.formulaNote'), 'info')}
                                        </>
                                    )}

                                    {isObj && el && isField && (() => {
                                        const fieldKeyAttr = el.getAttribute('data-field') ?? '';
                                        const fObj = catalog.find((x) => x.key === fieldKeyAttr);
                                        const tx = readFieldTransform(el);
                                        const customXp = el.getAttribute('data-xpath') || '';
                                        const effectiveXp = fObj
                                            ? fieldEffectiveXPath(fObj, selectedObjInLine(), tx, docLang, customXp)
                                            : customXp;
                                        return (
                                            <>
                                                {sectionTitle(t('editor.panel.kind.field'), '#0284c7')}
                                                <label style={fieldLabelStyle}>{t('editor.panel.shownField')}</label>
                                                <select
                                                    key={fieldKey('field')}
                                                    data-field-select
                                                    defaultValue={fieldKeyAttr}
                                                    onChange={(e) => handleFieldChange(e.target.value)}
                                                    style={{ ...fieldInputStyle, marginBottom: '10px' }}
                                                >
                                                    <CatalogOptions fields={catalog} xmlDoc={xmlDoc} />
                                                </select>
                                                {noteBox(t('editor.panel.fieldNote', { sample: formatDocNumber(1234.56, 2, docLang) }), 'info')}
                                                {fObj && (fObj.format === 'amount' || fObj.format === 'number') && (
                                                    <>
                                                        {sectionTitle(t('editor.panel.numberFormat'), '#0f766e')}
                                                        <div style={{ display: 'flex', gap: '6px', marginBottom: '8px' }}>
                                                            <div style={{ width: '90px' }}>
                                                                <label style={fieldLabelStyle}>{t('editor.formula.decimals')}</label>
                                                                <input
                                                                    key={fieldKey(`decimals-${el.getAttribute('data-decimals') ?? ''}`)}
                                                                    data-field-decimals
                                                                    type="number"
                                                                    min={0}
                                                                    max={4}
                                                                    defaultValue={readNumberDecimals(el, fObj)}
                                                                    onChange={(e) => handleFieldDecimalsChange(Number(e.target.value))}
                                                                    style={fieldInputStyle}
                                                                />
                                                            </div>
                                                            <div style={{ flex: 1 }}>
                                                                <label style={fieldLabelStyle}>{t('editor.panel.currency')}</label>
                                                                <select
                                                                    key={fieldKey(`currency-${el.getAttribute('data-currency') || 'symbol'}`)}
                                                                    data-field-currency
                                                                    defaultValue={readCurrencyDisplay(el, fObj)}
                                                                    onChange={(e) => handleFieldCurrencyChange(e.target.value as CurrencyDisplay)}
                                                                    style={fieldInputStyle}
                                                                >
                                                                    <option value="symbol">{t('editor.panel.currencySymbol')}</option>
                                                                    <option value="code">{t('editor.panel.currencyCode')}</option>
                                                                    <option value="none">{t('editor.panel.currencyNone')}</option>
                                                                </select>
                                                            </div>
                                                        </div>
                                                        {noteBox(t('editor.panel.numberFormatNote', { sample: formatDocNumber(1234.56, readNumberDecimals(el, fObj), docLang) }), 'info')}
                                                    </>
                                                )}
                                                <label style={{ ...fieldLabelStyle, marginTop: '10px' }}>{t('editor.panel.xpath')}</label>
                                                <textarea
                                                    key={fieldKey(`field-xpath-${customXp || effectiveXp}`)}
                                                    data-field-xpath
                                                    defaultValue={effectiveXp}
                                                    onBlur={(e) => handleFieldXPathChange(e.target.value)}
                                                    spellCheck={false}
                                                    title={t('editor.panel.xpathEditHint')}
                                                    style={{
                                                        boxSizing: 'border-box', width: '100%', minHeight: '56px', maxHeight: '160px',
                                                        padding: '8px 10px', background: '#f3f5ff',
                                                        border: '1px solid #D9DEF0', borderRadius: '4px',
                                                        color: '#1e293b', fontSize: '11px', fontFamily: 'monospace',
                                                        resize: 'vertical', outline: 'none', marginBottom: '8px',
                                                    }}
                                                />
                                                {noteBox(t('editor.panel.xpathEditNote'), 'info')}
                                                {sectionTitle(t('editor.fieldTx.title'), '#4f46e5')}
                                                <FieldTransformEditor key={fieldKey('field-tx')} el={el} catalog={catalog} xmlDoc={xmlDoc} docLang={docLang} onChange={handleFieldTransformChange} />
                                                {noteBox(t('editor.fieldTx.hint'), 'info')}
                                            </>
                                        );
                                    })()}

                                    {isObj && el && isKarekod && (
                                        <>
                                            {sectionTitle(t('editor.insert.qr'), '#2563eb')}
                                            <FieldText key={fieldKey('qr-size')} label={t('editor.panel.qrSize')} currentValue={el.style.width || '120px'} onChange={(v) => { handleStyleChange('width', v); handleStyleChange('height', v); }} />
                                            {noteBox(t('editor.panel.qrNote'), 'info')}
                                        </>
                                    )}

                                    {isObj && el && isBarcode && (
                                        <>
                                            {sectionTitle(t('editor.insert.barcode'), '#7c3aed')}
                                            <BarcodeEditor key={fieldKey('barcode')} el={el} catalog={catalog} xmlDoc={xmlDoc} inLine={sel.locator?.kind === 'obj' ? objInLine(sel.locator.id) : false} onChange={handleBarcodeChange} />
                                            {noteBox(t('editor.barcode.note'), 'info')}
                                        </>
                                    )}

                                    {isObj && el && isChart && sel.locator?.kind === 'obj' && (
                                        <>
                                            {sectionTitle(t('editor.insert.chart'), '#0d9488')}
                                            <ChartEditor key={fieldKey('chart')} el={el} id={sel.locator.id} catalog={catalog} xmlDoc={xmlDoc} inLine={objInLine(sel.locator.id)} docLang={docLang} onChange={handleChartChange} />
                                            {noteBox(t('editor.chart.note'), 'info')}
                                        </>
                                    )}

                                    {isObj && el && !isImg && !isInput && !isTable && !isFormula && !isField && !isKarekod && !isBarcode && !isChart && (
                                        <>
                                            {sectionTitle(t('editor.panel.textContent'), '#059669')}
                                            <FieldTextArea key={fieldKey('text')} label={t('editor.insert.text')} currentValue={el.innerText} onChange={(v) => handleContentChange(textToMarkup(v))} />
                                        </>
                                    )}

                                    {el && canPersist && sel.locator && (isObj || sel.locator.kind === 'img' || ((sel.locator.kind === 'bind' || isLiteral) && !!selectedBindPlacement?.movable)) && (
                                        <>
                                            {sectionTitle(t('editor.panel.position'), '#059669')}
                                            <PositionEditor
                                                key={fieldKey(`position-${positionRev}`)}
                                                el={el}
                                                onStyle={handleStyleChange}
                                                onCommit={(mode, left, top) => {
                                                    const cur = selectedObjectRef.current;
                                                    if (cur?.element && cur.locator) commitPosition(cur.element, cur.locator, mode, left, top);
                                                }}
                                            />
                                        </>
                                    )}

                                    {el && cs && !isLine && (() => {
                                        const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '10px' };
                                        const ownBg = ownBackground(el, cs);
                                        const fromParent = !ownBg && cs.backgroundImage === 'none' ? inheritedBackground(el) : '';
                                        const shadowValue = cs.boxShadow === 'none' ? '' : cs.boxShadow;
                                        const shadowOptions = [
                                            { value: '', label: t('editor.panel.shadows.none') },
                                            { value: '0 1px 3px rgba(15, 23, 42, 0.12)', label: t('editor.panel.shadows.soft') },
                                            { value: '0 4px 14px rgba(15, 23, 42, 0.16)', label: t('editor.panel.shadows.medium') },
                                            { value: '0 12px 30px rgba(15, 23, 42, 0.24)', label: t('editor.panel.shadows.strong') },
                                        ];
                                        const sides = (['top', 'left', 'bottom', 'right'] as const).map(side => [side, t(`editor.panel.sides.${side}`)] as const);
                                        return (
                                            <div data-appearance-editor>
                                                {sectionTitle(t('editor.panel.appearance'), '#db2777')}
                                                <FieldColor
                                                    key={fieldKey('background-color')}
                                                    label={t('editor.panel.background')}
                                                    currentValue={ownBg}
                                                    placeholder={t('editor.panel.transparent')}
                                                    hint={fromParent && fromParent !== 'gradient'
                                                        ? t('editor.panel.bgFromParent', { color: fromParent })
                                                        : fromParent === 'gradient' ? t('editor.panel.bgFromParentGradient') : undefined}
                                                    onChange={(v) => handleStyleChange('background-color', v)}
                                                />
                                                <FieldGradient
                                                    key={fieldKey('background-image')}
                                                    label={t('editor.panel.gradient')}
                                                    currentValue={cs.backgroundImage === 'none' ? '' : cs.backgroundImage}
                                                    dirLabels={{ '': t('editor.panel.gradientDirs.none'), '90deg': t('editor.panel.gradientDirs.horizontal'), '180deg': t('editor.panel.gradientDirs.vertical'), '135deg': t('editor.panel.gradientDirs.diagonal') }}
                                                    onChange={(v) => handleStyleChange('background-image', v || 'none')}
                                                />
                                                <div style={grid}>
                                                    <FieldText key={fieldKey('border-radius')} label={t('editor.panel.radius')} currentValue={cs.borderRadius === '0px' ? '' : cs.borderRadius} placeholder="0px" onChange={(v) => handleStyleChange('border-radius', v)} />
                                                    <FieldOpacity key={fieldKey('opacity')} label={t('editor.panel.opacity')} currentValue={cs.opacity || '1'} onChange={(v) => handleStyleChange('opacity', v)} />
                                                </div>
                                                <FieldChoice
                                                    key={fieldKey('box-shadow')}
                                                    label={t('editor.panel.shadow')}
                                                    currentValue={shadowValue}
                                                    options={shadowOptions.some(o => o.value === shadowValue) ? shadowOptions : [...shadowOptions, { value: shadowValue, label: t('editor.panel.shadows.custom') }]}
                                                    onChange={(v) => handleStyleChange('box-shadow', v || 'none')}
                                                />
                                                {!isCell && (
                                                    <div style={grid}>
                                                        {sides.map(([side, text]) => (
                                                            <FieldLength
                                                                key={fieldKey(`padding-${side}`)}
                                                                attr={`padding-${side}`}
                                                                label={t('editor.panel.paddingSide', { side: text })}
                                                                currentValue={el.style.getPropertyValue(`padding-${side}`)}
                                                                placeholder={roundPx(cs.getPropertyValue(`padding-${side}`))}
                                                                onChange={(v) => handleStyleChange(`padding-${side}`, v)}
                                                            />
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })()}

                                    {el && cs && (() => {
                                        const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '10px' };
                                        const spacing = isCell ? 'padding' : 'margin';
                                        const sides = (['top', 'left', 'bottom', 'right'] as const).map(side => [side, t(`editor.panel.sides.${side}`)] as const);
                                        return (
                                            <div data-dimension-editor>
                                                {sectionTitle(isLine ? t('editor.panel.sizeLine') : t('editor.panel.size'), '#0891b2')}
                                                {!isImg && (
                                                    <div style={grid}>
                                                        <FieldLength key={fieldKey('dim-width')} attr="width" label={t('editor.panel.width')} currentValue={el.style.width} placeholder={roundPx(cs.width)} onChange={(v) => handleStyleChange('width', v)} />
                                                        <FieldLength key={fieldKey('dim-height')} attr="height" label={isLine ? t('editor.panel.heightLine') : t('editor.panel.height')} currentValue={el.style.height} placeholder={roundPx(cs.height)} onChange={(v) => handleStyleChange('height', v)} />
                                                    </div>
                                                )}
                                                <div style={grid}>
                                                    {sides.map(([side, text]) => (
                                                        <FieldLength
                                                            key={fieldKey(`${spacing}-${side}`)}
                                                            attr={`${spacing}-${side}`}
                                                            label={t(isCell ? 'editor.panel.paddingSide' : 'editor.panel.marginSide', { side: text })}
                                                            currentValue={el.style.getPropertyValue(`${spacing}-${side}`)}
                                                            placeholder={roundPx(cs.getPropertyValue(`${spacing}-${side}`))}
                                                            onChange={(v) => handleStyleChange(`${spacing}-${side}`, v)}
                                                        />
                                                    ))}
                                                </div>
                                                <div style={{ fontSize: '10px', color: '#6b7690', lineHeight: 1.5, marginBottom: '6px' }}>
                                                    {t('editor.panel.lengthHint')}
                                                    {isCell ? ` ${t('editor.panel.cellPaddingHint')}` : ''}
                                                </div>

                                                {sectionTitle(t('editor.panel.border'), '#0891b2')}
                                                <FieldText key={fieldKey('border')} label={t('editor.panel.borderAll')} currentValue={el.style.border || ''} placeholder={t('editor.panel.borderPlaceholder')} onChange={(v) => handleStyleChange('border', v)} />
                                                <div style={{ ...grid, marginBottom: 0 }}>
                                                    {sides.map(([side]) => (
                                                        <FieldText
                                                            key={fieldKey(`border-${side}`)}
                                                            label={t(`editor.panel.borderSides.${side}`)}
                                                            currentValue={el.style.getPropertyValue(`border-${side}`) || sideBorder(cs, side)}
                                                            placeholder={t('editor.panel.none')}
                                                            onChange={(v) => handleStyleChange(`border-${side}`, v)}
                                                        />
                                                    ))}
                                                </div>
                                                <div style={{ fontSize: '10px', color: '#6b7690', lineHeight: 1.5 }}>
                                                    {t('editor.panel.borderHint')}
                                                </div>
                                            </div>
                                        );
                                    })()}

                                    {el && cs && isImg && (
                                        <>
                                            {sectionTitle(t('editor.insert.image'), '#c2410c')}
                                            <ImageSourceField
                                                key={fieldKey('src')}
                                                readOnly={!canPersist}
                                                currentValue={el.getAttribute('src') || ''}
                                                onChange={(v) => {
                                                    handleAttrChange('src', v);
                                                    if (v.startsWith('data:')) flushSourceEditsRef.current();
                                                }}
                                            />
                                            <FieldText key={fieldKey('alt')} label={t('editor.panel.alt')} currentValue={el.getAttribute('alt') || ''} onChange={(v) => handleAttrChange('alt', v)} />
                                            <FieldText key={fieldKey('width')} label={`${t('editor.panel.width')} (width)`} currentValue={el.style.width || el.getAttribute('width') || cs.width} onChange={(v) => handleStyleChange('width', v)} />
                                            <FieldText key={fieldKey('height')} label={`${t('editor.panel.height')} (height)`} currentValue={el.style.height || el.getAttribute('height') || ''} placeholder="auto" onChange={(v) => handleStyleChange('height', v)} />
                                            <FieldSelect key={fieldKey('object-fit')} label={t('editor.panel.objectFit')} currentValue={el.style.objectFit || ''} options={['', 'contain', 'cover', 'fill', 'scale-down', 'none']} onChange={(v) => handleStyleChange('object-fit', v)} />
                                        </>
                                    )}

                                    {el && cs && !isImg && (
                                        <>
                                            {!isLine && <>
                                            {sectionTitle(t('editor.panel.font'), '#c2410c')}
                                            <FieldText key={fieldKey('font-family')} label={t('editor.panel.fontFamily')} currentValue={cs.fontFamily} onChange={(v) => handleStyleChange('font-family', v)} />
                                            <FieldText key={fieldKey('font-size')} label={t('editor.panel.fontSize')} currentValue={cs.fontSize} onChange={(v) => handleStyleChange('font-size', v)} />
                                            <FieldSelect key={fieldKey('font-weight')} label={t('editor.panel.fontWeight')} currentValue={cs.fontWeight} options={['normal', 'bold', '100', '200', '300', '400', '500', '600', '700', '800', '900']} onChange={(v) => handleStyleChange('font-weight', v)} />
                                            <FieldSelect key={fieldKey('font-style')} label={t('editor.panel.fontStyle')} currentValue={cs.fontStyle} options={['normal', 'italic', 'oblique']} onChange={(v) => handleStyleChange('font-style', v)} />
                                            <FieldSelect key={fieldKey('text-decoration-line')} label={t('editor.panel.textDecoration')} currentValue={cs.textDecorationLine} options={['none', 'underline', 'line-through', 'overline']} onChange={(v) => handleStyleChange('text-decoration-line', v)} />
                                            <FieldColor key={fieldKey('color')} label={t('editor.panel.color')} currentValue={cs.color} onChange={(v) => handleStyleChange('color', v)} />
                                            <FieldSelect key={fieldKey('text-align')} label={t('editor.panel.textAlign')} currentValue={cs.textAlign} options={['left', 'right', 'center', 'justify', 'start', 'end']} onChange={(v) => handleStyleChange('text-align', v)} />
                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                                                <FieldText key={fieldKey('letter-spacing')} label={t('editor.panel.letterSpacing')} currentValue={cs.letterSpacing === 'normal' ? '' : cs.letterSpacing} placeholder="normal" onChange={(v) => handleStyleChange('letter-spacing', v)} />
                                                <FieldText key={fieldKey('line-height')} label={t('editor.panel.lineHeight')} currentValue={cs.lineHeight === 'normal' ? '' : cs.lineHeight} placeholder="normal" onChange={(v) => handleStyleChange('line-height', v)} />
                                            </div>
                                            <FieldChoice
                                                key={fieldKey('text-transform')}
                                                label={t('editor.panel.textTransform')}
                                                currentValue={cs.textTransform}
                                                options={(['none', 'uppercase', 'lowercase', 'capitalize'] as const).map(v => ({ value: v, label: t(`editor.panel.transforms.${v}`) }))}
                                                onChange={(v) => handleStyleChange('text-transform', v)}
                                            />
                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                                                <FieldChoice
                                                    key={fieldKey('font-variant')}
                                                    label={t('editor.panel.smallCaps')}
                                                    currentValue={cs.fontVariantCaps === 'small-caps' ? 'small-caps' : 'normal'}
                                                    options={[{ value: 'normal', label: t('editor.panel.no') }, { value: 'small-caps', label: t('editor.panel.yes') }]}
                                                    onChange={(v) => handleStyleChange('font-variant', v)}
                                                />
                                                <FieldChoice
                                                    key={fieldKey('white-space')}
                                                    label={t('editor.panel.wrap')}
                                                    currentValue={cs.whiteSpace === 'nowrap' ? 'nowrap' : 'normal'}
                                                    options={[{ value: 'normal', label: t('editor.panel.wraps.normal') }, { value: 'nowrap', label: t('editor.panel.wraps.nowrap') }]}
                                                    onChange={(v) => handleStyleChange('white-space', v)}
                                                />
                                            </div>
                                            {(isCell || cs.display.startsWith('inline')) && (
                                                <FieldChoice
                                                    key={fieldKey('vertical-align')}
                                                    label={t('editor.panel.verticalAlign')}
                                                    currentValue={cs.verticalAlign}
                                                    options={(['top', 'middle', 'bottom', 'baseline'] as const).map(v => ({ value: v, label: t(`editor.panel.valigns.${v}`) }))}
                                                    onChange={(v) => handleStyleChange('vertical-align', v)}
                                                />
                                            )}
                                            </>}

                                            {isInput && (
                                                <>
                                                    {sectionTitle('Input', '#c2410c')}
                                                    <FieldText key={fieldKey('placeholder')} label="placeholder" currentValue={el.getAttribute('placeholder') || ''} onChange={(v) => handleAttrChange('placeholder', v)} />
                                                    <FieldText key={fieldKey('value')} label="value" currentValue={el.getAttribute('value') || ''} onChange={(v) => handleAttrChange('value', v)} />
                                                </>
                                            )}
                                        </>
                                    )}

                                    {el && (canPersist
                                        ? noteBox(`✓ ${t('editor.panel.persisted')}`, 'ok')
                                        : noteBox(`⚠ ${t('editor.panel.notPersisted')}`, 'warn'))}
                                </div>

                                <div style={{
                                    padding: '10px 14px', background: '#f5f3ff',
                                    borderTop: '1px solid #e4e8f6',
                                    display: 'flex', justifyContent: 'space-between', gap: '6px',
                                }}>
                                    {el && (
                                        <button
                                            onClick={() => {
                                                if (isColumnCell) { applyColumnEdit('hide'); return; }
                                                flushSourceEdits();
                                                const locator = sel.locator;
                                                const tag = resolveSourceTag(xsltContentRef.current, locator);
                                                if (!tag || design.paid) {
                                                    // Kaynak yoksa yalnız önizleme; taşıma sonrası geri gelebilir.
                                                    el.style.display = el.style.display === 'none' ? '' : 'none';
                                                    closeSelection();
                                                    if (!tag) setSaveMessage(`⚠ ${t('editor.panel.notPersisted')}`);
                                                    return;
                                                }
                                                const open = xsltContentRef.current.slice(tag.start, tag.end);
                                                const hide = !isHiddenOpenTag(open);
                                                // Logo hücresi: img yerine td gizlenir (şablon CSS .logo{display:block} ezilmesin)
                                                const cell = tag.name.toLowerCase() === 'img'
                                                    ? emptyCellWrappingImg(xsltContentRef.current, tag)
                                                    : null;
                                                const target = cell ?? tag;
                                                const next = setElementHiddenInXslt(xsltContentRef.current, target, hide);
                                                if (next === xsltContentRef.current) {
                                                    el.style.display = hide ? 'none' : '';
                                                    if (hide) {
                                                        el.setAttribute('data-edesign-hidden', 'oge');
                                                        el.removeAttribute('data-empty-label');
                                                        el.style.width = '';
                                                        el.style.height = '';
                                                    } else {
                                                        el.removeAttribute('data-edesign-hidden');
                                                    }
                                                    closeSelection();
                                                    return;
                                                }
                                                xsltContentRef.current = next;
                                                setXsltContent(next);
                                                setSaveStatus('idle');
                                                setSaveMessage(hide ? `👁 ${t('editor.panel.hiddenPersisted')}` : `👁 ${t('editor.panel.shownPersisted')}`);
                                                closeSelection();
                                            }}
                                            title={isColumnCell ? t('editor.panel.hideColumnHint') : t('editor.panel.hideHint')}
                                            data-hide-preview-element
                                            style={{ flex: 1, padding: '6px 8px', background: 'rgba(252, 211, 77, 0.15)', border: '1px solid rgba(252, 211, 77, 0.4)', borderRadius: '4px', color: '#c2410c', fontSize: '10px', fontWeight: 700, cursor: 'pointer' }}
                                        >
                                            👁 {isColumnCell ? t('editor.panel.column.hide') : t('editor.panel.hide')}
                                        </button>
                                    )}
                                    {((isObj && canPersist && sel.locator?.kind === 'obj') || (sel.locator?.kind === 'bind' && !!el && (!!selectedBindPlacement?.movable || selectedBindPlacement?.detach === 'cell') && !design.paid) || (elMovable && canPersist)) && (
                                        <button
                                            onClick={() => {
                                                flushSourceEdits();
                                                setMoving(sel.locator);
                                                setMovingMulti(multiLocators.length > 1 ? multiLocators : null);
                                            }}
                                            title={multiLocators.length > 1
                                                ? t('editor.align.moveHint')
                                                : (isObj ? t('editor.panel.moveObject') : isLiteral ? t('editor.panel.moveElement') : t('editor.panel.moveField'))}
                                            data-move-object
                                            style={{ flex: 1, padding: '6px 8px', background: moving ? 'rgba(16, 185, 129, 0.3)' : 'rgba(16, 185, 129, 0.15)', border: '1px solid rgba(16, 185, 129, 0.4)', borderRadius: '4px', color: '#059669', fontSize: '10px', fontWeight: 700, cursor: 'pointer' }}
                                        >
                                            ↕ {multiLocators.length > 1
                                                ? t('editor.align.moveCount', { count: multiLocators.length })
                                                : t('editor.panel.move.button')}
                                        </button>
                                    )}
                                    {removable && (
                                        <button
                                            onClick={handleRemove}
                                            title={isColumnCell ? t('editor.panel.removeColumnHint') : t('editor.panel.removeHint')}
                                            data-remove-from-xslt
                                            style={{ flex: 1, padding: '6px 8px', background: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.4)', borderRadius: '4px', color: '#dc2626', fontSize: '10px', fontWeight: 700, cursor: 'pointer' }}
                                        >
                                            🗑 {isColumnCell ? t('editor.panel.removeColumn') : t('editor.panel.remove')}
                                        </button>
                                    )}
                                </div>
                            </>
                        );
                    })()}
                </div>
            </div>
            {pagePropsOpen && (
                <PagePropertiesDialog
                    value={pageProps}
                    onClose={() => setPagePropsOpen(false)}
                    onSave={(next) => {
                        setPageProps(next);
                        savePageProperties(next, bandStorageId);
                        setPagePropsOpen(false);
                        setSaveMessage(`📄 ${t('editor.pageProps.saved')}`);
                    }}
                />
            )}
        </div>
    );
};

export default XSLTEditor;
