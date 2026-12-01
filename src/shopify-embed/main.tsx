/**
 * Shopify gömülü app içindeki tasarım editörü — aynı XSLTEditor bileşeni.
 * Boot: sessionStorage veya üst çerçeveden postMessage (büyük XSLT için).
 */
import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../i18n';
import '../index.css';
import { XSLTEditor } from '../xslt-editor/XsltEditor';
import { ErrorBoundary } from '../components/ErrorBoundary';

type Boot = {
  xslt?: string;
  xml?: string;
  moduleId?: string;
  name?: string;
  designId?: number;
  galleryId?: number;
  /** Vitrinden yüklenen kendi XSLT (manuel fatura formatı). */
  custom?: boolean;
};

function readBootFromStorage(): Boot {
  try {
    const raw = sessionStorage.getItem('edx_shopify_editor');
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Boot;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function ShopifyEmbedEditor() {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    const fromStore = readBootFromStorage();
    if (fromStore.xslt && fromStore.xslt.trim()) {
      setBoot(fromStore);
      return;
    }

    // Üst çerçeve (shopify-app) boot göndersin — sessionStorage boş/quota kırık olabilir
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const data = ev.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'edx-shopify-editor-boot' && data.boot) {
        const b = data.boot as Boot;
        try {
          sessionStorage.setItem('edx_shopify_editor', JSON.stringify(b));
        } catch {
          /* quota — bellekten devam */
        }
        if (b.xslt && String(b.xslt).trim()) {
          setBoot(b);
          setBootError(null);
        } else {
          setBootError('Şablon XSLT boş geldi. Vitrinden şablonu yeniden seçip editörü açın.');
        }
      }
    };
    window.addEventListener('message', onMsg);
    try {
      window.parent?.postMessage({ type: 'edx-shopify-editor-ready' }, window.location.origin);
    } catch {
      /* ignore */
    }
    const t = window.setTimeout(() => {
      setBoot((prev) => {
        if (prev?.xslt) return prev;
        setBootError('Şablon yüklenemedi (üst çerçeve yanıt vermedi). Editörü kapatıp yeniden açın.');
        return prev;
      });
    }, 4000);

    return () => {
      window.removeEventListener('message', onMsg);
      window.clearTimeout(t);
    };
  }, []);

  const onBack = useCallback(() => {
    try {
      window.parent?.postMessage({ type: 'edx-shopify-editor-close' }, window.location.origin);
    } catch {
      /* ignore */
    }
  }, []);

  const onWorkChange = useCallback((work: { moduleId: string; xslt: string; xml: string; designId?: number }) => {
    try {
      sessionStorage.setItem('edx_shopify_editor_work', JSON.stringify(work));
    } catch {
      /* quota */
    }
    try {
      window.parent?.postMessage({ type: 'edx-shopify-editor-work', work }, window.location.origin);
    } catch {
      /* ignore */
    }
  }, []);

  const onShopifyApprove = useCallback(async (payload: {
    name: string;
    taxId?: string;
    galleryId?: number;
    xslt: string;
    xml: string;
    moduleId: string;
  }) => {
    const work = {
      moduleId: payload.moduleId,
      xslt: payload.xslt,
      xml: payload.xml,
      designId: boot?.galleryId || payload.galleryId,
      name: payload.name,
      taxId: payload.taxId,
    };
    try {
      sessionStorage.setItem('edx_shopify_editor_work', JSON.stringify(work));
    } catch {
      /* ignore */
    }
    window.parent?.postMessage(
      {
        type: 'edx-shopify-editor-approve',
        work,
        galleryId: payload.galleryId || boot?.galleryId,
        name: payload.name,
        taxId: payload.taxId,
      },
      window.location.origin,
    );
  }, [boot?.galleryId]);

  if (bootError && !boot?.xslt) {
    return (
      <div style={{ padding: 24, color: '#fecaca', fontFamily: 'system-ui,sans-serif' }}>
        <p style={{ fontWeight: 700 }}>{bootError}</p>
        <button type="button" onClick={onBack} style={{ marginTop: 12, padding: '8px 14px', cursor: 'pointer' }}>
          Geri
        </button>
      </div>
    );
  }

  if (!boot?.xslt) {
    return (
      <div style={{ padding: 24, color: '#94a3b8', fontFamily: 'system-ui,sans-serif' }}>
        Tasarım yükleniyor…
      </div>
    );
  }

  return (
    <div style={{ height: '100%', minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <XSLTEditor
        initialModuleId={boot.moduleId || 'fatura'}
        initialXslt={boot.xslt}
        initialXml={boot.xml}
        docName={boot.name || 'Shopify şablon'}
        channel="shopify"
        galleryId={boot.galleryId}
        customUpload={Boolean(boot.custom)}
        onWorkChange={onWorkChange}
        onShopifyApprove={onShopifyApprove}
        onBack={onBack}
      />
    </div>
  );
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary>
        <ShopifyEmbedEditor />
      </ErrorBoundary>
    </StrictMode>,
  );
}
