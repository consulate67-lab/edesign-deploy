import React, { useState } from 'react';
import { useLocaleT } from '../i18n';
import {
    applyPaperPreset,
    DEFAULT_PAGE_PROPERTIES,
    PAPER_PRESETS,
    toggleLandscape,
    type PageDuplexMode,
    type PagePaperPreset,
    type PageProperties,
} from './pageProperties';

type Props = {
    value: PageProperties;
    onClose: () => void;
    onSave: (next: PageProperties) => void;
};

const fieldStyle: React.CSSProperties = {
    width: '100%',
    padding: '6px 8px',
    borderRadius: '6px',
    border: '1px solid #D9DEF0',
    background: '#fff',
    fontSize: '12px',
    fontFamily: 'inherit',
    boxSizing: 'border-box',
};

const labelStyle: React.CSSProperties = {
    display: 'block',
    fontSize: '11px',
    fontWeight: 600,
    color: '#475569',
    marginBottom: '4px',
};

const groupStyle: React.CSSProperties = {
    border: '1px solid #e2e8f0',
    borderRadius: '8px',
    padding: '12px',
    background: '#f8fafc',
};

const groupTitle: React.CSSProperties = {
    fontSize: '12px',
    fontWeight: 700,
    color: '#0f172a',
    marginBottom: '10px',
};

export function PagePropertiesDialog({ value, onClose, onSave }: Props) {
    const { t } = useLocaleT();
    const [draft, setDraft] = useState<PageProperties>(value);

    const set = <K extends keyof PageProperties>(key: K, v: PageProperties[K]) => {
        setDraft((prev) => ({ ...prev, [key]: v }));
    };

    return (
        <div
            role="dialog"
            aria-modal="true"
            data-page-props-dialog
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: 10050,
                background: 'rgba(15, 23, 42, 0.45)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '16px',
            }}
            onClick={onClose}
        >
            <div
                style={{
                    width: 'min(560px, 100%)',
                    maxHeight: '90vh',
                    overflow: 'auto',
                    background: '#fff',
                    borderRadius: '12px',
                    boxShadow: '0 20px 50px rgba(15,23,42,0.25)',
                    border: '1px solid #e2e8f0',
                }}
                onClick={(e) => e.stopPropagation()}
            >
                <div style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '14px 16px', borderBottom: '1px solid #e2e8f0',
                }}>
                    <div>
                        <div style={{ fontSize: '15px', fontWeight: 700, color: '#0f172a' }}>
                            {t('editor.pageProps.title')}
                        </div>
                        <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                            {t('editor.pageProps.subtitle')}
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        style={{
                            border: 'none', background: 'transparent', cursor: 'pointer',
                            fontSize: '18px', color: '#64748b', lineHeight: 1, padding: '4px 8px',
                        }}
                        aria-label={t('editor.pageProps.close')}
                    >
                        ×
                    </button>
                </div>

                <div style={{ padding: '14px 16px', display: 'grid', gap: '12px' }}>
                    <section style={groupStyle}>
                        <div style={groupTitle}>{t('editor.pageProps.paper')}</div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                            <div>
                                <label style={labelStyle}>{t('editor.pageProps.size')}</label>
                                <select
                                    value={draft.paper}
                                    style={fieldStyle}
                                    onChange={(e) => {
                                        const preset = e.target.value as PagePaperPreset;
                                        setDraft((prev) => applyPaperPreset(prev, preset));
                                    }}
                                >
                                    {PAPER_PRESETS.map((p) => (
                                        <option key={p.id} value={p.id}>{p.id}</option>
                                    ))}
                                </select>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'flex-end', gap: '8px' }}>
                                <label style={{
                                    display: 'flex', alignItems: 'center', gap: '6px',
                                    fontSize: '12px', color: '#334155', cursor: 'pointer', paddingBottom: '6px',
                                }}>
                                    <input
                                        type="checkbox"
                                        checked={draft.landscape}
                                        onChange={() => setDraft((prev) => toggleLandscape(prev))}
                                    />
                                    {t('editor.pageProps.landscape')}
                                </label>
                            </div>
                            <div>
                                <label style={labelStyle}>{t('editor.pageProps.widthMm')}</label>
                                <input
                                    type="number"
                                    min={50}
                                    step={0.1}
                                    value={draft.widthMm}
                                    style={fieldStyle}
                                    onChange={(e) => set('widthMm', Number(e.target.value) || 0)}
                                />
                            </div>
                            <div>
                                <label style={labelStyle}>{t('editor.pageProps.heightMm')}</label>
                                <input
                                    type="number"
                                    min={50}
                                    step={0.1}
                                    value={draft.heightMm}
                                    style={fieldStyle}
                                    onChange={(e) => set('heightMm', Number(e.target.value) || 0)}
                                />
                            </div>
                        </div>
                    </section>

                    <section style={groupStyle}>
                        <div style={groupTitle}>{t('editor.pageProps.margins')}</div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                            {([
                                ['leftMarginMm', 'left'],
                                ['rightMarginMm', 'right'],
                                ['topMarginMm', 'top'],
                                ['bottomMarginMm', 'bottom'],
                            ] as const).map(([key, labelKey]) => (
                                <div key={key}>
                                    <label style={labelStyle}>{t(`editor.pageProps.${labelKey}`)}</label>
                                    <input
                                        type="number"
                                        min={0}
                                        step={0.1}
                                        value={draft[key]}
                                        style={fieldStyle}
                                        onChange={(e) => set(key, Number(e.target.value) || 0)}
                                    />
                                </div>
                            ))}
                        </div>
                        <label style={{
                            display: 'flex', alignItems: 'center', gap: '6px',
                            fontSize: '12px', color: '#334155', marginTop: '10px', cursor: 'pointer',
                        }}>
                            <input
                                type="checkbox"
                                checked={draft.mirrorMargins}
                                onChange={(e) => set('mirrorMargins', e.target.checked)}
                            />
                            {t('editor.pageProps.mirrorMargins')}
                        </label>
                    </section>

                    <section style={groupStyle}>
                        <div style={groupTitle}>{t('editor.pageProps.source')}</div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                            <div>
                                <label style={labelStyle}>{t('editor.pageProps.sourceFirst')}</label>
                                <input
                                    type="text"
                                    value={draft.paperSourceFirst}
                                    style={fieldStyle}
                                    placeholder={t('editor.pageProps.sourcePlaceholder')}
                                    onChange={(e) => set('paperSourceFirst', e.target.value)}
                                />
                            </div>
                            <div>
                                <label style={labelStyle}>{t('editor.pageProps.sourceOther')}</label>
                                <input
                                    type="text"
                                    value={draft.paperSourceOther}
                                    style={fieldStyle}
                                    placeholder={t('editor.pageProps.sourcePlaceholder')}
                                    onChange={(e) => set('paperSourceOther', e.target.value)}
                                />
                            </div>
                        </div>
                    </section>

                    <section style={groupStyle}>
                        <div style={groupTitle}>{t('editor.pageProps.columns')}</div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                            <div>
                                <label style={labelStyle}>{t('editor.pageProps.columnCount')}</label>
                                <input
                                    type="number"
                                    min={0}
                                    max={8}
                                    value={draft.columnCount}
                                    style={fieldStyle}
                                    onChange={(e) => set('columnCount', Math.max(0, Number(e.target.value) || 0))}
                                />
                            </div>
                            <div>
                                <label style={labelStyle}>{t('editor.pageProps.columnWidth')}</label>
                                <input
                                    type="number"
                                    min={0}
                                    step={0.1}
                                    value={draft.columnWidthMm}
                                    style={fieldStyle}
                                    onChange={(e) => set('columnWidthMm', Number(e.target.value) || 0)}
                                />
                            </div>
                        </div>
                    </section>

                    <section style={groupStyle}>
                        <div style={groupTitle}>{t('editor.pageProps.other')}</div>
                        <div style={{ display: 'grid', gap: '10px' }}>
                            <div>
                                <label style={labelStyle}>{t('editor.pageProps.duplex')}</label>
                                <select
                                    value={draft.duplex}
                                    style={fieldStyle}
                                    onChange={(e) => set('duplex', e.target.value as PageDuplexMode)}
                                >
                                    {(['Default', 'Simplex', 'Vertical', 'Horizontal'] as PageDuplexMode[]).map((d) => (
                                        <option key={d} value={d}>{t(`editor.pageProps.duplexModes.${d}`)}</option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label style={labelStyle}>{t('editor.pageProps.watermark')}</label>
                                <input
                                    type="text"
                                    value={draft.watermark}
                                    style={fieldStyle}
                                    onChange={(e) => set('watermark', e.target.value)}
                                />
                            </div>
                            <label style={{
                                display: 'flex', alignItems: 'center', gap: '6px',
                                fontSize: '12px', color: '#334155', cursor: 'pointer',
                            }}>
                                <input
                                    type="checkbox"
                                    checked={draft.extraDesignWidth}
                                    onChange={(e) => set('extraDesignWidth', e.target.checked)}
                                />
                                {t('editor.pageProps.extraDesignWidth')}
                            </label>
                        </div>
                    </section>
                </div>

                <div style={{
                    display: 'flex', justifyContent: 'flex-end', gap: '8px',
                    padding: '12px 16px', borderTop: '1px solid #e2e8f0',
                }}>
                    <button
                        type="button"
                        onClick={() => setDraft({ ...DEFAULT_PAGE_PROPERTIES })}
                        style={{
                            padding: '8px 12px', borderRadius: '6px', border: '1px solid #e2e8f0',
                            background: '#fff', cursor: 'pointer', fontSize: '12px', fontWeight: 600, color: '#64748b',
                        }}
                    >
                        {t('editor.pageProps.reset')}
                    </button>
                    <button
                        type="button"
                        onClick={onClose}
                        style={{
                            padding: '8px 12px', borderRadius: '6px', border: '1px solid #e2e8f0',
                            background: '#fff', cursor: 'pointer', fontSize: '12px', fontWeight: 600, color: '#334155',
                        }}
                    >
                        {t('editor.pageProps.cancel')}
                    </button>
                    <button
                        type="button"
                        onClick={() => onSave(draft)}
                        style={{
                            padding: '8px 14px', borderRadius: '6px', border: 'none',
                            background: '#0284c7', cursor: 'pointer', fontSize: '12px', fontWeight: 700, color: '#fff',
                        }}
                    >
                        {t('editor.pageProps.save')}
                    </button>
                </div>
            </div>
        </div>
    );
}
