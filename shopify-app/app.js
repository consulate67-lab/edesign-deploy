(() => {
  const qs = new URLSearchParams(location.search);
  const STEP_IDS = ['intro', 'catalog', 'customize', 'download'];
  const stepFromUrl = () => {
    const s = (qs.get('step') || '').toLowerCase();
    return STEP_IDS.includes(s) ? s : 'intro';
  };
  const state = {
    step: stepFromUrl(), // intro | catalog | customize | download
    shop: (qs.get('shop') || sessionStorage.getItem('edx_shopify_shop') || '').toLowerCase(),
    country: (qs.get('country') || sessionStorage.getItem('edx_shopify_country') || 'TR').toUpperCase(),
    docType: (qs.get('doc_type') || sessionStorage.getItem('edx_shopify_doc') || '').toLowerCase(),
    sector: (qs.get('sector') || sessionStorage.getItem('edx_shopify_sector') || '').toLowerCase(),
    templates: [],
    selected: null,
    previewHtml: '',
    previewXml: '',
    previewBusy: false,
    previewWarning: '',
    bootstrap: null,
    docTypes: [
      { id: '', label: 'Tümü' },
      { id: 'fatura', label: 'e-Fatura' },
      { id: 'arsiv', label: 'e-Arşiv' },
      { id: 'irsaliye', label: 'e-İrsaliye' },
    ],
    countries: [
      { code: 'TR', label: 'Türkiye (TR)' },
      { code: 'DE', label: 'Almanya (DE)' },
      { code: 'BR', label: 'Brezilya (BR)' },
      { code: 'US', label: 'ABD (US)' },
      { code: 'IN', label: 'Hindistan (IN)' },
      { code: 'CN', label: 'Çin (CN)' },
      { code: 'RU', label: 'Rusya (RU)' },
    ],
    sectors: [],
    orders: [],
    orderId: sessionStorage.getItem('edx_shopify_order') || '',
    ordersWarning: '',
    downloadApproved: false,
    fullEditor: false,
    editorUrl: '',
    editorBusy: false,
    editorBoot: null, // iframe'e postMessage ile giden son boot
    form: {
      company_name: '',
      phone: '',
      email: '',
      website: '',
      address: '',
      city: '',
      zip: '',
      banks: [{ bank_name: '', account_name: '', iban: '' }],
      accent: '#1e3a8a',
      logo_url: '',
      logo_data: '',
    },
    shopProfile: null,
    shopFilled: false,
    shopWarning: '',
    workingXslt: null,
    workingXml: null,
    customUploaded: false, // vitrinde kendi XSLT / fatura formatı seçildi
    previewTimer: null,
    purchased: false,
  };

  const $ = (id) => document.getElementById(id);
  const msgEl = () => $('msg');

  function showMsg(text, kind) {
    const el = msgEl();
    if (!text) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.hidden = false;
    el.textContent = text;
    el.className = 'msg' + (kind === 'err' ? ' err' : kind === 'ok' ? ' ok' : '');
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function shopHeaders() {
    const h = { Accept: 'application/json' };
    if (state.shop) h['X-Shopify-Shop'] = state.shop;
    return h;
  }

  function isEmbeddedAdmin() {
    try {
      if (window.shopify && typeof window.shopify.idToken === 'function') return true;
      if (window.top !== window.self) return true;
    } catch {
      // cross-origin parent → admin iframe
      return true;
    }
    return false;
  }

  async function idTokenHeader() {
    try {
      if (window.shopify && typeof window.shopify.idToken === 'function') {
        const token = await window.shopify.idToken();
        if (token) return { Authorization: `Bearer ${token}` };
      }
    } catch {
      /* App Bridge yoksa / admin dışı */
    }
    return {};
  }

  async function ensureAppBridge(apiKey) {
    const meta = document.querySelector('meta[name="shopify-api-key"]');
    if (apiKey && meta && !meta.content) meta.content = apiKey;
    if (apiKey && !meta) {
      const m = document.createElement('meta');
      m.name = 'shopify-api-key';
      m.content = apiKey;
      // CDN script’ten önce olmalı
      const bridge = document.querySelector('script[src*="shopifycloud/app-bridge"]');
      document.head.insertBefore(m, bridge || document.head.firstChild);
    }
    // CDN script zaten index.html’de — ikinci kez yükleme (telemetriyi bozar)
    if (!window.shopify) {
      const existing = document.querySelector('script[src*="shopifycloud/app-bridge"]');
      if (existing) {
        await new Promise((resolve) => {
          if (window.shopify) return resolve();
          existing.addEventListener('load', () => resolve(), { once: true });
          existing.addEventListener('error', () => resolve(), { once: true });
          setTimeout(resolve, 2000);
        });
      }
    }
    for (let i = 0; i < 60 && !(window.shopify && typeof window.shopify.idToken === 'function'); i += 1) {
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  async function api(path, opts = {}) {
    const url = new URL(path, location.origin);
    if (state.shop && !url.searchParams.get('shop')) url.searchParams.set('shop', state.shop);
    const doFetch = async (auth) => fetch(url.toString(), {
      ...opts,
      headers: {
        ...shopHeaders(),
        ...auth,
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...opts.headers,
      },
    });
    // Embedded checks: Bearer zorunlu — token’sız istek telemetriyi geçirmez
    let auth = await idTokenHeader();
    if (!auth.Authorization) {
      await ensureAppBridge(document.querySelector('meta[name="shopify-api-key"]')?.content || '');
      auth = await idTokenHeader();
    }
    if (!auth.Authorization && isEmbeddedAdmin()) {
      throw new Error('Shopify oturum token alınamadı. Uygulamayı Admin → Apps → EdXDocu içinden açıp yenileyin.');
    }
    let res = await doFetch(auth);
    if (res.status === 401 && res.headers.get('X-Shopify-Retry-Invalid-Session-Request') === '1') {
      auth = await idTokenHeader();
      if (!auth.Authorization) throw new Error('Shopify oturum token yenilenemedi.');
      res = await doFetch(auth);
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('json')) {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || res.statusText);
      return data;
    }
    if (!res.ok) throw new Error((await res.text()) || res.statusText);
    return res;
  }

  /** Partner embedded check’in gördüğü açık Bearer isteği */
  async function pingSessionToken() {
    if (!isEmbeddedAdmin()) return false;
    await ensureAppBridge(document.querySelector('meta[name="shopify-api-key"]')?.content || '');
    const auth = await idTokenHeader();
    if (!auth.Authorization) return false;
    const res = await fetch(`/api/shopify/ui/session-ping?shop=${encodeURIComponent(state.shop || '')}`, {
      headers: { Accept: 'application/json', ...shopHeaders(), ...auth },
    });
    return res.ok;
  }

  function tplApi(id, suffix) {
    return `/api/shopify/ui/templates/${encodeURIComponent(String(id))}${suffix || ''}`;
  }

  function setStep(step, { syncUrl = true } = {}) {
    if (!STEP_IDS.includes(step)) step = 'intro';
    state.step = step;
    if (syncUrl) {
      const u = new URL(location.href);
      if (step === 'intro') u.searchParams.delete('step');
      else u.searchParams.set('step', step);
      history.replaceState({}, '', u);
    }
    render();
  }

  window.addEventListener('popstate', () => {
    const next = new URLSearchParams(location.search).get('step') || 'intro';
    if (STEP_IDS.includes(next) && next !== state.step) {
      setStep(next, { syncUrl: false });
    }
  });

  function priceLabel(cents) {
    return `$${((cents || 0) / 100).toFixed(2)}`;
  }

  function docTypeLabel(id) {
    return ({ fatura: 'e-Fatura', arsiv: 'e-Arşiv', irsaliye: 'e-İrsaliye' })[id] || id || '';
  }

  function renderSteps() {
    const order = ['intro', 'catalog', 'customize', 'download'];
    const labels = {
      intro: ['1. Başla', 'Nasıl kullanılır'],
      catalog: ['2. Şablon', 'Tasarım seçin'],
      customize: ['3. Özelleştir', 'Logo / renk / unvan'],
      download: ['4. İndir', 'Test → onay → XSLT'],
    };
    const idx = order.indexOf(state.step);
    return order.map((key, i) => {
      const cls = ['step'];
      if (key === state.step) cls.push('active');
      if (i < idx) cls.push('done');
      return `<div class="${cls.join(' ')}"><strong>${labels[key][0]}</strong>${labels[key][1]}</div>`;
    }).join('');
  }

  function countryOptionsHtml() {
    const opts = state.countries?.length ? state.countries : [];
    return [
      '<option value="">Tümü</option>',
      ...opts.map((c) => {
        const code = typeof c === 'string' ? c : c.code;
        const label = typeof c === 'string' ? c : (c.label || c.code);
        return `<option value="${escapeHtml(code)}">${escapeHtml(label)}</option>`;
      }),
    ].join('');
  }

  function sectorOptionsHtml() {
    return [
      '<option value="">Tüm sektörler</option>',
      ...(state.sectors || []).map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.label || s.id)}</option>`),
    ].join('');
  }

  function orderOptionsHtml() {
    const opts = [
      '<option value="">Örnek veri (varsayılan)</option>',
      ...(state.orders || []).map((o) => {
        const when = o.created_at ? String(o.created_at).slice(0, 10) : '';
        const label = [o.name || o.id, o.customer, o.total && `${o.total} ${o.currency || ''}`.trim(), when]
          .filter(Boolean)
          .join(' · ');
        return `<option value="${escapeHtml(o.id)}">${escapeHtml(label)}</option>`;
      }),
    ];
    return opts.join('');
  }

  function orderHintHtml() {
    if (state.ordersWarning) {
      return `<p class="meta" style="margin:6px 0 0">Sipariş listesi: ${escapeHtml(state.ordersWarning)}</p>`;
    }
    if (!state.shop) {
      return '<p class="meta" style="margin:6px 0 0">Mağaza oturumu yok; örnek veri kullanılır.</p>';
    }
    if (!(state.orders || []).length) {
      return '<p class="meta" style="margin:6px 0 0">Kayıtlı sipariş yok — örnek XML ile önizlenir. Mağazada sipariş oluşunca burada listelenir.</p>';
    }
    if (state.orderId) {
      const o = state.orders.find((x) => String(x.id) === String(state.orderId));
      return `<p class="meta" style="margin:6px 0 0">Önizleme: <strong>${escapeHtml(o?.name || 'seçili sipariş')}</strong> verisi faturaya işleniyor.</p>`;
    }
    return '<p class="meta" style="margin:6px 0 0">Örnek veri seçili. Gerçek sipariş seçerek faturanın nasıl duracağını görün.</p>';
  }

  function previewStageHtml() {
    if (!state.selected) {
      return '<div class="preview-placeholder">Soldan hazır şablon seçin veya kendi XSLT dosyanızı yükleyin; üstten sipariş seçerek faturanın nasıl görüneceğine bakın.</div>';
    }
    if (state.previewBusy) {
      return `<div class="preview-placeholder">${state.customUploaded ? 'Kendi XSLT’nizle' : 'Sipariş / şablon'} önizlemesi hazırlanıyor…</div>`;
    }
    return `<iframe class="preview-frame" title="Şablon önizleme" srcdoc="${escapeHtml(state.previewHtml || '<p style=padding:16px;font-family:sans-serif>Önizleme yok</p>')}"></iframe>`;
  }

  function renderIntro() {
    const how = state.bootstrap?.how_to || [];
    const reinstall = state.bootstrap?.needs_reinstall || /kurulu değil|not installed/i.test(state.shopWarning || state.bootstrap?.shop_warning || '');
    const installUrl = state.bootstrap?.install_url || '';
    return `
      <section class="panel">
        <h2>Hazır e-fatura şablonları</h2>
        <p class="lead">
          Shopify mağazanız için hazır XSLT seçin veya kendi fatura formatınızı (XSLT) yükleyin;
          siparişinizle önizleyin, markanızı uygulayın. Önce test indirin; onayladıktan sonra gerçek dosyayı alın.
        </p>
        ${reinstall ? `
          <div class="preview-warn" style="margin-bottom:14px">
            <strong>Yeniden kurulum gerekli.</strong>
            Client ID değiştiyse eski kurulum geçersizdir.
            Dev Dashboard → EdXDocu → <em>Distribution / Dağıtım</em> → Custom → mağaza domain’ini yazıp
            <em>Generate link</em> ile yeni imzalı yükleme bağlantısı oluşturun
            ${state.shop ? ` (mağaza: <code>${escapeHtml(state.shop)}</code>)` : ''}.
            Eski / imzasız linkler “geçersiz” hatası verir (~7 günde de süresi dolar).
            ${installUrl ? `<div style="margin-top:10px"><a class="install-link" href="${escapeHtml(installUrl)}" target="_top" rel="noopener">Yükleme sayfası</a></div>` : ''}
          </div>
        ` : ''}
        <div class="howto">
          ${how.map((h, i) => `
            <article>
              <div class="n">${i + 1}</div>
              <h3>${escapeHtml(h.title)}</h3>
              <p>${escapeHtml(h.body)}</p>
            </article>
          `).join('')}
        </div>
        <div class="footer-actions">
          <div></div>
          <div class="right">
            <button type="button" id="btn-start">Şablonlara geç</button>
          </div>
        </div>
      </section>
    `;
  }

  function renderCatalog() {
    const isTR = state.country === 'TR';
    const customCard = state.customUploaded && state.selected?.custom
      ? `
          <article class="card selected custom-xslt-card" data-id="custom-upload">
            <h3>${escapeHtml(state.selected.name)}</h3>
            <div class="meta">Kendi fatura formatınız · yüklenen XSLT</div>
            <div class="meta clamp">Manuel seçim — önizleme ve düzenleme bu XSLT ile yapılır.</div>
            <div class="card-foot">
              <div class="price">${priceLabel(state.selected.price_cents)}</div>
              <button type="button" disabled>Seçili</button>
            </div>
          </article>`
      : '';
    const cards = state.templates.length
      ? state.templates.map((t) => {
          const sel = !state.customUploaded && String(state.selected?.id) === String(t.id);
          return `
          <article class="card ${sel ? 'selected' : ''}" data-id="${escapeHtml(String(t.id))}">
            <h3>${escapeHtml(t.name)}</h3>
            <div class="meta">${escapeHtml(docTypeLabel(t.doc_type_id || t.module_id))} · ${escapeHtml(t.sector_label || t.sector || '')}</div>
            <div class="meta clamp">${escapeHtml(t.description || 'Hazır fatura / irsaliye XSLT şablonu.')}</div>
            <div class="card-foot">
              <div class="price">${priceLabel(t.price_cents)}</div>
              <button type="button" data-pick="${escapeHtml(String(t.id))}">${sel ? 'Seçili' : 'Seç'}</button>
            </div>
          </article>`;
        }).join('')
      : (customCard ? '' : `<div class="empty">Bu filtre için şablon yok. Ülke veya filtreleri değiştirin — ya da kendi XSLT dosyanızı yükleyin.</div>`);

    const tabs = isTR
      ? (state.docTypes || []).map((d) => `
      <button type="button" class="tab ${state.docType === d.id ? 'active' : ''}" data-doc="${escapeHtml(d.id)}">${escapeHtml(d.label)}</button>
    `).join('')
      : '';

    const warn = (state.previewWarning || state.ordersWarning)
      ? `<div class="preview-warn">${escapeHtml(state.previewWarning || state.ordersWarning)}</div>` : '';

    return `
      <section class="panel catalog-panel">
        <h2>Şablon vitrini</h2>
        <p class="lead">${isTR
    ? 'Hazır şablon seçin veya kendi XSLT / fatura formatınızı yükleyin. Siparişle sağda önizleyin.'
    : 'Hazır şablon veya kendi XSLT dosyanız. e-Fatura / sektör filtreleri yalnız Türkiye seçiliyken görünür.'}</p>
        ${renderXsltUploadPanel()}
        <div class="toolbar">
          <label class="field">Ülke
            <select id="country">${countryOptionsHtml()}</select>
          </label>
          ${isTR ? `<label class="field">Sektör<select id="sector">${sectorOptionsHtml()}</select></label>` : ''}
          <label class="field grow">Shopify siparişi (fatura önizlemesi)
            <select id="order-pick">${orderOptionsHtml()}</select>
          </label>
          <button type="button" class="ghost" id="btn-reload">Yenile</button>
        </div>
        ${orderHintHtml()}
        ${isTR ? `<div class="tabs" id="doc-tabs">${tabs}</div>` : ''}
        <div class="catalog-split">
          <div class="catalog-list"><div class="grid grid-compact">${customCard}${cards}</div></div>
          <aside class="catalog-preview">
            <div class="preview-head">
              <strong>${state.selected ? escapeHtml(state.selected.name) : 'Önizleme'}</strong>
              ${state.selected
    ? `<span class="meta">${state.customUploaded ? 'Kendi XSLT' : escapeHtml(docTypeLabel(state.selected.doc_type_id || state.selected.module_id))}</span>`
    : ''}
            </div>
            ${warn}
            <div class="preview-stage" id="preview-stage">${previewStageHtml()}</div>
          </aside>
        </div>
        <div class="footer-actions">
          <button type="button" class="ghost" id="btn-back-intro">Geri</button>
          <div class="right">
            <button type="button" id="btn-to-customize" ${state.selected ? '' : 'disabled'}>Özelleştirmeye geç</button>
          </div>
        </div>
      </section>
    `;
  }

  function renderCustomize() {
    const t = state.selected;
    if (!t) {
      return `<section class="panel"><p class="lead">Önce bir şablon seçin.</p>
        <button type="button" id="btn-back-catalog">Vitrine dön</button></section>`;
    }
    const warn = state.previewWarning
      ? `<div class="preview-warn">${escapeHtml(state.previewWarning)}</div>` : '';

    if (state.fullEditor) {
      // Asla design_url (ana site) kullanma — boot'suz boş editör açılır
      const src = state.editorUrl || '/shopify/editor/';
      return `
      <section class="panel catalog-panel editor-panel">
        <div class="editor-toolbar">
          <div>
            <h2 style="margin:0">Tasarım editörü · ${escapeHtml(t.name)}</h2>
            <p class="lead" style="margin:6px 0 0">Editör bu ekranda açık. Bitince kapatıp indirmeye geçebilirsiniz.</p>
          </div>
          <div class="right editor-actions">
            <button type="button" class="ghost" id="btn-close-editor">Editörü kapat</button>
            <button type="button" class="ghost" id="btn-open-editor">Yeniden yükle</button>
            <button type="button" id="btn-to-download">İndirmeye geç</button>
          </div>
        </div>
        ${state.editorBusy
    ? '<div class="preview-placeholder">Tasarım editörü yükleniyor…</div>'
    : `<iframe class="editor-frame" id="edx-editor-frame" title="edXdocu tasarım editörü" src="${escapeHtml(src)}"></iframe>`}
      </section>`;
    }

    return `
      <section class="panel catalog-panel">
        <h2>Özelleştir · ${escapeHtml(t.name)}</h2>
        <p class="lead">Shopify mağaza bilgileriniz API’den doldurulur; banka hesaplarını ekleyin. Değişiklikler sağdaki önizlemeye ve editöre taşınır.</p>
        ${state.shopWarning ? `<div class="preview-warn">${escapeHtml(state.shopWarning)}</div>` : ''}
        <div class="catalog-split">
          <div>
            <div class="form-grid">
              <label class="field span2">Şirket / unvan
                <input id="company" placeholder="Shopify mağaza ünvanı" value="${escapeHtml(state.form.company_name)}" />
              </label>
              <label class="field">Telefon
                <input id="phone" placeholder="0850…" value="${escapeHtml(state.form.phone)}" />
              </label>
              <label class="field">E-posta
                <input id="email" type="email" placeholder="info@…" value="${escapeHtml(state.form.email)}" />
              </label>
              <label class="field span2">İnternet adresi
                <input id="website" placeholder="https://…" value="${escapeHtml(state.form.website)}" />
              </label>
              <label class="field span2">Adres
                <input id="address" placeholder="Mahalle / cadde / no" value="${escapeHtml(state.form.address)}" />
              </label>
              <label class="field">Şehir
                <input id="city" value="${escapeHtml(state.form.city)}" />
              </label>
              <label class="field">Posta kodu
                <input id="zip" value="${escapeHtml(state.form.zip)}" />
              </label>
              <div class="span2 banks-block">
                <div class="banks-head">
                  <strong>Banka hesapları</strong>
                  <button type="button" class="ghost" id="btn-add-bank">+ Hesap ekle</button>
                </div>
                ${banksFormHtml()}
              </div>
              <label class="field">Accent rengi
                <input id="accent" type="color" value="${escapeHtml(state.form.accent || '#1e3a8a')}" />
              </label>
              <label class="field">Logo URL
                <input id="logo_url" placeholder="https://..." value="${escapeHtml(state.form.logo_url)}" />
              </label>
              <label class="field span2">veya logo dosyası
                <input id="logo_file" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" />
              </label>
              <label class="field span2">Shopify siparişi (editörden önce fatura görünümü)
                <select id="order-pick">${orderOptionsHtml()}</select>
              </label>
            </div>
            ${orderHintHtml()}
            <div class="preview-box" id="logo-preview">Logo seçerseniz burada görünür.</div>
            <div class="footer-actions" style="margin-top:14px">
              <button type="button" class="ghost" id="btn-back-catalog2">Geri</button>
              <div class="right">
                <button type="button" class="ghost" id="btn-open-editor">Tam editörde aç</button>
                <button type="button" id="btn-to-download">İndirmeye geç</button>
              </div>
            </div>
          </div>
          <aside class="catalog-preview">
            <div class="preview-head"><strong>Canlı önizleme · sipariş verisi</strong></div>
            ${warn}
            <div class="preview-stage" id="preview-stage">${previewStageHtml()}</div>
          </aside>
        </div>
      </section>
    `;
  }

  function banksFormHtml() {
    const banks = Array.isArray(state.form.banks) && state.form.banks.length
      ? state.form.banks
      : [{ bank_name: '', account_name: '', iban: '' }];
    return banks.map((b, i) => `
      <div class="bank-row" data-bank-idx="${i}">
        <label class="field">Banka
          <input data-bank-field="bank_name" data-bank-idx="${i}" placeholder="Örn. Ziraat" value="${escapeHtml(b.bank_name || '')}" />
        </label>
        <label class="field">Hesap adı
          <input data-bank-field="account_name" data-bank-idx="${i}" placeholder="Hesap sahibi" value="${escapeHtml(b.account_name || '')}" />
        </label>
        <label class="field span2">IBAN
          <input data-bank-field="iban" data-bank-idx="${i}" placeholder="TRxx …" value="${escapeHtml(b.iban || '')}" />
        </label>
        ${banks.length > 1 ? `<button type="button" class="ghost bank-remove" data-bank-remove="${i}">Kaldır</button>` : ''}
      </div>
    `).join('');
  }

  function brandBodyFromForm(extra = {}) {
    const payload = supplierPayload();
    return {
      ...payload,
      address: [payload.address, state.form.city, state.form.zip].filter(Boolean).join(', '),
      accent: state.form.accent,
      logo_url: logoPayload(),
      download: false,
      ...extra,
    };
  }

  /** Özelleştirme formunu (logo/renk/banka) XSLT’ye uygula — editör ve indirme ortak. */
  async function applyBrandToXslt(baseXslt) {
    const body = brandBodyFromForm({ xslt: baseXslt || undefined });
    const data = await api(tplApi(state.selected.id, '/brand'), {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return data.xslt || baseXslt;
  }

  function pushBootToEditorFrame() {
    if (!state.editorBoot?.xslt) return;
    const frame = document.getElementById('edx-editor-frame');
    if (!frame?.contentWindow) return;
    try {
      frame.contentWindow.postMessage(
        { type: 'edx-shopify-editor-boot', boot: state.editorBoot },
        location.origin,
      );
    } catch {
      /* ignore */
    }
  }

  async function openFullEditor() {
    if (!state.selected) return;
    state.fullEditor = true;
    state.editorBusy = true;
    state.editorUrl = '';
    state.editorBoot = null;
    render();
    try {
      readCustomizeForm();
      await loadShopProfile();
      const src = await api(tplApi(state.selected.id, `/preview-source${supplierQuery()}`));
      // Editör, vitrindeki sipariş önizlemesiyle aynı XML’i görsün
      let xml = state.previewXml || src.xml || state.workingXml || '';
      if (!state.orderId && state.workingXml) {
        try {
          const patched = await api('/api/shopify/ui/patch-xml', {
            method: 'POST',
            body: JSON.stringify({ xml: state.workingXml, ...supplierPayload() }),
          });
          xml = patched.xml || xml;
        } catch {
          /* keep */
        }
      }
      let galleryId = state.selected.id;
      try {
        const ed = await api(tplApi(state.selected.id, '/editor-src'));
        if (ed.gallery_id) galleryId = ed.gallery_id;
      } catch {
        /* selected.id yeterli */
      }
      let xslt = state.workingXslt || src.xslt || '';
      if (!state.workingXslt && xslt) {
        try {
          xslt = await applyBrandToXslt(xslt);
        } catch (brandErr) {
          console.warn('[shopify] brand before editor', brandErr.message);
        }
      }
      if (!xslt || !String(xslt).trim()) {
        throw new Error('Şablon XSLT boş geldi. Başka bir şablon seçip tekrar deneyin.');
      }
      if (!xml || !String(xml).trim()) {
        xml = src.xml || '';
      }
      const boot = {
        xslt,
        xml,
        moduleId: src.module_id || state.selected.module_id || 'fatura',
        name: src.name || state.selected.name || 'Shopify şablon',
        galleryId,
        custom: Boolean(state.customUploaded || state.selected?.custom),
      };
      state.editorBoot = boot;
      try {
        sessionStorage.setItem('edx_shopify_editor', JSON.stringify(boot));
      } catch (err) {
        console.warn('[shopify] editor boot sessionStorage:', err?.message || err);
      }
      state.editorUrl = `/shopify/editor/?t=${Date.now()}`;
    } catch (e) {
      showMsg(e.message || 'Editör hazırlanamadı.', 'err');
      state.fullEditor = false;
      state.editorBoot = null;
    } finally {
      state.editorBusy = false;
      render();
      // iframe mount sonrası boot gönder
      setTimeout(pushBootToEditorFrame, 50);
      setTimeout(pushBootToEditorFrame, 300);
    }
  }

  async function closeEditorAndSync() {
    let work = null;
    try {
      work = JSON.parse(sessionStorage.getItem('edx_shopify_editor_work') || 'null');
    } catch {
      work = null;
    }
    state.fullEditor = false;
    state.editorUrl = '';
    if (work?.xslt) {
      state.workingXslt = work.xslt;
      if (work.xml) state.workingXml = work.xml;
    }
    setStep('customize');
    if (state.selected) {
      await loadPreview(state.selected);
      refreshPreviewStage();
    }
  }

  function onEditorMessage(ev) {
    if (ev.origin !== location.origin) return;
    const data = ev.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'edx-shopify-editor-ready') {
      pushBootToEditorFrame();
      return;
    }
    if (data.type === 'edx-shopify-editor-close') {
      closeEditorAndSync();
      return;
    }
    if (data.type === 'edx-shopify-editor-work' && data.work?.xslt) {
      try {
        sessionStorage.setItem('edx_shopify_editor_work', JSON.stringify(data.work));
      } catch {
        /* ignore */
      }
      state.workingXslt = data.work.xslt;
      if (data.work.xml) state.workingXml = data.work.xml;
      return;
    }
    // Editör Onayla → Shopify Billing; uygulama sayfasından çıkılır
    if (data.type === 'edx-shopify-editor-approve') {
      if (data.work?.xslt) {
        try {
          sessionStorage.setItem('edx_shopify_editor_work', JSON.stringify(data.work));
        } catch {
          /* ignore */
        }
        state.workingXslt = data.work.xslt;
        if (data.work.xml) state.workingXml = data.work.xml;
      }
      state.downloadApproved = true;
      purchaseFromEditor(data.galleryId).catch((e) => showMsg(e.message || 'Ödeme başlatılamadı.', 'err'));
    }
  }
  window.addEventListener('message', onEditorMessage);

  function clearWorkSession() {
    try {
      sessionStorage.removeItem('edx_shopify_editor_work');
      sessionStorage.removeItem('edx_shopify_editor');
      sessionStorage.removeItem('edx_shopify_checkout');
    } catch {
      /* ignore */
    }
  }

  /** Gerçek indirme sonrası veya kullanıcı isteğiyle sihirbazı başa alır */
  function resetWizard(message) {
    state.selected = null;
    state.purchased = false;
    state.downloadApproved = false;
    state.workingXslt = null;
    state.workingXml = null;
    state.customUploaded = false;
    state.previewHtml = '';
    state.previewXml = '';
    state.previewWarning = '';
    state.fullEditor = false;
    state.editorUrl = '';
    state.editorBoot = null;
    state.editorBusy = false;
    clearWorkSession();
    showMsg(
      message
        || 'Başa döndünüz. Şablon vitrininden hazır tasarım veya kendi XSLT dosyanızı seçebilirsiniz.',
      'ok',
    );
    setStep('intro');
  }

  function renderXsltUploadPanel() {
    return `
      <div class="xslt-upload-panel xslt-upload-panel--primary">
        <h3>Kendi XSLT / fatura formatınız</h3>
        <p class="lead xslt-upload-hint">
          Hazır şablon yerine daha önce kullandığınız veya kendi hazırladığınız XSLT’yi seçin.
          Önizleme ve sonraki adımlar bu formatla ilerler.
        </p>
        <div class="xslt-upload-row">
          <label class="file-btn">
            <input type="file" id="xslt-upload" accept=".xsl,.xslt,.xml,application/xml,text/xml" hidden />
            XSLT dosyası seç (manuel)
          </label>
          ${state.customUploaded
    ? '<button type="button" class="ghost" id="btn-clear-custom-xslt">Hazır şablona dön</button>'
    : ''}
        </div>
      </div>
    `;
  }

  async function loadUploadedXslt(file, { openEditor = false } = {}) {
    if (!file) return;
    const text = await file.text();
    const trimmed = String(text || '').trim();
    if (!/<xsl:stylesheet[\s>]/i.test(trimmed) && !/<xsl:transform[\s>]/i.test(trimmed)) {
      throw new Error('Geçerli bir XSLT (.xsl / .xslt) dosyası seçin.');
    }
    const base = (file.name || 'yüklenen-tasarım').replace(/\.(xslt?|xml)$/i, '');

    if (!state.templates.length) await loadTemplates();
    const carrier = (!state.selected?.custom && state.selected)
      || state.templates[0]
      || null;
    if (!carrier?.id) {
      throw new Error('XSLT yüklendi ancak ücretlendirme için katalogda şablon yok. Filtreleri genişletip tekrar deneyin.');
    }

    state.workingXslt = trimmed;
    state.customUploaded = true;
    state.downloadApproved = false;
    state.purchased = false;
    state.selected = {
      ...carrier,
      name: `${base} (kendi formatınız)`,
      custom: true,
      sector_label: 'Manuel XSLT',
      description: 'Yüklediğiniz XSLT — kendi fatura formatınız.',
    };

    try {
      sessionStorage.setItem('edx_shopify_editor_work', JSON.stringify({
        xslt: trimmed,
        xml: state.workingXml || '',
        name: base,
        custom: true,
        savedAt: Date.now(),
      }));
    } catch {
      /* ignore */
    }

    showMsg(`“${base}” seçildi — önizleme kendi fatura formatınızla güncellendi.`, 'ok');
    await refreshEntitlement();

    if (openEditor) {
      setStep('customize');
      await openFullEditor();
      return;
    }

    if (state.step !== 'catalog') setStep('catalog');
    else render();
    await loadPreview(state.selected);
    refreshPreviewStage();
  }

  function renderDownload() {
    const t = state.selected;
    if (!t) {
      return `<section class="panel">
        <h2>Test → onay → indir</h2>
        <p class="lead">Önce Şablon adımından hazır tasarım veya kendi XSLT dosyanızı seçin.</p>
        <div class="footer-actions">
          <button type="button" id="btn-back-catalog3">Vitrine dön</button>
        </div>
      </section>`;
    }
    const free = state.bootstrap?.free_download;
    const billingOn = state.bootstrap?.billing_enabled;
    const approved = state.downloadApproved;
    return `
      <section class="panel">
        <h2>Test → onay → indir</h2>
        <p class="lead">
          <strong>${escapeHtml(t.name)}</strong> ·
          <span class="price">${priceLabel(t.price_cents)}</span>
          ${free ? ' · Geliştirme: indirme açık' : ''}
          ${billingOn ? ' · Shopify Billing' : ' · Stub / test satın alma'}
          ${state.purchased ? ' · <strong>Hak açık</strong>' : ''}
          ${state.workingXslt ? ' · <strong>Özel XSLT</strong>' : ''}
        </p>
        <div class="howto" style="margin-bottom:16px">
          <article>
            <div class="n">1</div>
            <h3>Test indir</h3>
            <p>Watermark’lı örnek XSLT. Satın alma gerekmez; üretimde kullanmayın.</p>
          </article>
          <article>
            <div class="n">2</div>
            <h3>Onayla</h3>
            <p>Önizleme ve test dosyasını kontrol ettikten sonra onay kutusunu işaretleyin.</p>
          </article>
          <article>
            <div class="n">3</div>
            <h3>Gerçek indir</h3>
            <p>${billingOn ? 'Shopify ile ödeyin ($49). Sonra son kaydettiğiniz XSLT’yi indirin — satın almadan gerçek dosya inmez.' : 'Satın alma sonrası son kaydettiğiniz XSLT’yi indirin.'}</p>
          </article>
        </div>
        <label class="approve-row">
          <input type="checkbox" id="approve-dl" ${approved ? 'checked' : ''} />
          Önizlemeyi ve test indirmeyi kontrol ettim; gerçek indirmeyi onaylıyorum.
        </label>
        <div class="footer-actions">
          <button type="button" class="ghost" id="btn-back-customize">Geri</button>
          <div class="right">
            <button type="button" class="ghost" id="btn-dl-test">Test indir (ücretsiz)</button>
            <button type="button" class="ghost" id="btn-purchase" ${state.purchased ? 'disabled' : (approved ? '' : 'disabled')} title="${state.purchased ? 'Bu şablon için hak zaten açık' : ''}">${state.purchased ? 'Hak açık' : (billingOn ? 'Satın al (Shopify $49)' : 'Satın al (test)')}</button>
            <button type="button" id="btn-dl-raw" ${state.purchased ? '' : 'disabled'} title="${state.purchased ? 'Son kaydedilen XSLT' : 'Önce satın alın'}">İndir</button>
          </div>
        </div>
      </section>
    `;
  }

  async function loadOrders() {
    if (!state.shop) {
      state.orders = [];
      return;
    }
    try {
      const data = await api('/api/shopify/ui/orders');
      state.orders = data.orders || [];
      state.ordersWarning = data.warning || '';
      if (state.orderId && !state.orders.some((o) => String(o.id) === String(state.orderId))) {
        state.orderId = '';
        sessionStorage.removeItem('edx_shopify_order');
      }
      // Varsayılan: en son sipariş — kullanıcı isterse "Örnek veri"ye döner
      if (!state.orderId && state.orders.length) {
        state.orderId = state.orders[0].id;
        try {
          sessionStorage.setItem('edx_shopify_order', state.orderId);
        } catch {
          /* ignore */
        }
      }
    } catch (e) {
      state.orders = [];
      state.ordersWarning = e.message || 'Siparişler alınamadı.';
    }
  }

  function transformPreview(xslt, xml) {
    const parser = new DOMParser();
    const xsltDoc = parser.parseFromString(xslt, 'text/xml');
    const xmlDoc = parser.parseFromString(xml || '<?xml version="1.0"?><Invoice/>', 'text/xml');
    if (xsltDoc.querySelector('parsererror')) throw new Error('XSLT ayrıştırılamadı');
    if (xmlDoc.querySelector('parsererror')) throw new Error('XML ayrıştırılamadı');
    if (!window.XSLTProcessor) throw new Error('Tarayıcı XSLT desteklemiyor');
    const proc = new XSLTProcessor();
    proc.importStylesheet(xsltDoc);
    const out = proc.transformToDocument(xmlDoc);
    let html = new XMLSerializer().serializeToString(out);
    if (!html.includes('<html')) {
      html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:12px;font-family:Segoe UI,sans-serif;background:#fff;color:#111}</style></head><body>${html}</body></html>`;
    }
    return html;
  }

  async function loadPreview(template) {
    if (!template) {
      state.previewHtml = '';
      state.previewXml = '';
      state.previewBusy = false;
      state.previewWarning = '';
      return;
    }
    state.previewBusy = true;
    state.previewWarning = '';
    try {
      readCustomizeForm();
      const data = await api(tplApi(template.id, `/preview-source${supplierQuery()}`));
      if (!data.xslt && !state.workingXslt) throw new Error('XSLT yok');
      if (data.order_warning) state.previewWarning = data.order_warning;
      if (data.shop_profile) applyShopProfile(data.shop_profile);
      if (data.order_name) {
        state.previewWarning = state.previewWarning
          || `Sipariş ${data.order_name} faturaya işlendi.`;
      }

      let xslt = state.workingXslt || data.xslt;
      // Sipariş seçiliyse API’den gelen UBL XML öncelikli (eski workingXml siparişi ezmesin)
      let xml = data.xml || '';
      if (!state.orderId && state.workingXml) {
        try {
          const patched = await api('/api/shopify/ui/patch-xml', {
            method: 'POST',
            body: JSON.stringify({ xml: state.workingXml, ...supplierPayload() }),
          });
          xml = patched.xml || state.workingXml;
        } catch {
          xml = state.workingXml;
        }
      }
      if (!state.workingXslt && xslt && (logoPayload() || state.form.accent || state.form.company_name)) {
        try {
          xslt = await applyBrandToXslt(xslt);
        } catch {
          /* entitlement / ağ — ham şablonla devam */
        }
      }
      state.previewXml = xml;
      state.previewHtml = transformPreview(xslt, xml);
    } catch (e) {
      state.previewHtml = `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:16px;color:#b91c1c">Önizleme alınamadı: ${escapeHtml(e.message)}</body></html>`;
    } finally {
      state.previewBusy = false;
    }
  }

  function refreshPreviewStage() {
    const stage = $('preview-stage');
    if (stage) stage.innerHTML = previewStageHtml();
  }

  function readCustomizeForm() {
    state.form.company_name = $('company')?.value?.trim() || state.form.company_name;
    state.form.phone = $('phone')?.value?.trim() || state.form.phone;
    state.form.email = $('email')?.value?.trim() || state.form.email;
    state.form.website = $('website')?.value?.trim() || state.form.website;
    state.form.address = $('address')?.value?.trim() || state.form.address;
    state.form.city = $('city')?.value?.trim() || state.form.city;
    state.form.zip = $('zip')?.value?.trim() || state.form.zip;
    state.form.accent = $('accent')?.value || state.form.accent;
    state.form.logo_url = $('logo_url')?.value?.trim() || state.form.logo_url;
    const banks = [];
    document.querySelectorAll('[data-bank-idx].bank-row, .bank-row[data-bank-idx]').forEach((row) => {
      const idx = Number(row.getAttribute('data-bank-idx'));
      const get = (field) => row.querySelector(`[data-bank-field="${field}"]`)?.value?.trim() || '';
      banks[idx] = {
        bank_name: get('bank_name'),
        account_name: get('account_name'),
        iban: get('iban'),
      };
    });
    if (banks.length) {
      state.form.banks = banks.filter(Boolean);
    }
    if (!state.form.banks?.length) {
      state.form.banks = [{ bank_name: '', account_name: '', iban: '' }];
    }
  }

  function applyShopProfile(profile, force = false) {
    if (!profile) return;
    state.shopProfile = profile;
    if (state.shopFilled && !force) return;
    // Boş alanları Shopify’dan doldur; kullanıcının yazdığını ezme
    const set = (key, val) => {
      if (!val) return;
      if (!String(state.form[key] || '').trim()) state.form[key] = val;
    };
    set('company_name', profile.name || profile.shop_name);
    set('phone', profile.phone);
    set('email', profile.email);
    set('website', profile.website);
    set('address', profile.address);
    set('city', profile.city);
    set('zip', profile.zip);
    state.shopFilled = true;
    try {
      sessionStorage.setItem('edx_shopify_profile', JSON.stringify(profile));
    } catch {
      /* ignore */
    }
  }

  function syncFormInputsFromState() {
    const sync = (id, val) => { const el = $(id); if (el && val != null) el.value = val; };
    sync('company', state.form.company_name);
    sync('phone', state.form.phone);
    sync('email', state.form.email);
    sync('website', state.form.website);
    sync('address', state.form.address);
    sync('city', state.form.city);
    sync('zip', state.form.zip);
  }

  function supplierPayload() {
    const f = state.form;
    const banks = (f.banks || []).filter((b) => b.bank_name || b.iban || b.account_name);
    return {
      company_name: f.company_name,
      phone: f.phone,
      email: f.email,
      website: f.website,
      address: f.address,
      city: f.city,
      zip: f.zip,
      banks,
      bank_name: banks[0]?.bank_name || '',
      account_name: banks[0]?.account_name || '',
      iban: banks[0]?.iban || '',
    };
  }

  function supplierQuery() {
    const p = new URLSearchParams();
    const payload = supplierPayload();
    for (const [k, v] of Object.entries(payload)) {
      if (k === 'banks') {
        if (Array.isArray(v) && v.length) p.set('banks', JSON.stringify(v));
        continue;
      }
      if (v) p.set(k, v);
    }
    if (state.orderId) p.set('order_id', state.orderId);
    const q = p.toString();
    return q ? `?${q}` : '';
  }

  async function loadShopProfile(force = false) {
    if (!state.shop) return null;
    if (state.shopProfile && state.shopFilled && !force) return state.shopProfile;
    try {
      const data = await api('/api/shopify/ui/shop');
      if (data.shop_profile) {
        applyShopProfile(data.shop_profile, force);
        state.shopWarning = '';
        return data.shop_profile;
      }
      state.shopWarning = data.warning || 'Mağaza bilgisi alınamadı.';
    } catch (e) {
      state.shopWarning = e.message || 'Mağaza bilgisi alınamadı.';
    }
    return null;
  }

  function schedulePreviewRefresh() {
    if (!state.selected || state.step !== 'customize' || state.fullEditor) return;
    if (state.previewTimer) clearTimeout(state.previewTimer);
    state.previewTimer = setTimeout(async () => {
      readCustomizeForm();
      await loadPreview(state.selected);
      refreshPreviewStage();
    }, 450);
  }

  function updateLogoPreview() {
    const box = $('logo-preview');
    if (!box) return;
    const src = state.form.logo_data || state.form.logo_url;
    if (!src) {
      box.innerHTML = 'Logo seçerseniz burada görünür.';
      return;
    }
    box.innerHTML = `Önizleme:<br/><img alt="logo" src="${escapeHtml(src)}" />`;
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(new Error('Dosya okunamadı'));
      fr.readAsDataURL(file);
    });
  }

  function logoPayload() {
    return state.form.logo_data || state.form.logo_url || '';
  }

  /** Ödeme dönüşünde şablon + son XSLT geri yüklensin */
  function persistCheckoutContext(galleryId) {
    try {
      sessionStorage.setItem('edx_shopify_checkout', JSON.stringify({
        galleryId: galleryId || state.selected?.id || null,
        selected: state.selected,
        workingXslt: state.workingXslt,
        workingXml: state.workingXml,
        customUploaded: state.customUploaded,
        form: state.form,
        shop: state.shop,
        downloadApproved: state.downloadApproved,
        at: Date.now(),
      }));
    } catch {
      /* quota */
    }
  }

  function restoreCheckoutContext() {
    try {
      const raw = sessionStorage.getItem('edx_shopify_checkout');
      if (!raw) return null;
      const ctx = JSON.parse(raw);
      if (!ctx || typeof ctx !== 'object') return null;
      if (ctx.selected) state.selected = ctx.selected;
      if (ctx.workingXslt) state.workingXslt = ctx.workingXslt;
      if (ctx.workingXml) state.workingXml = ctx.workingXml;
      if (ctx.customUploaded) state.customUploaded = true;
      if (ctx.form && typeof ctx.form === 'object') state.form = { ...state.form, ...ctx.form };
      if (ctx.shop && !state.shop) state.shop = ctx.shop;
      if (ctx.downloadApproved) state.downloadApproved = true;
      return ctx;
    } catch {
      return null;
    }
  }

  async function refreshEntitlement() {
    if (!state.selected?.id) return false;
    try {
      const r = await api(tplApi(state.selected.id, '/entitled'));
      if (r.entitled || r.free_download) {
        state.purchased = true;
        return true;
      }
    } catch {
      /* soft — ağ / oturum */
    }
    return Boolean(state.purchased);
  }

  async function purchaseFromEditor(galleryId) {
    const id = galleryId || state.selected?.id;
    if (!id) {
      showMsg('Şablon seçili değil.', 'err');
      return;
    }
    if (!state.shop) {
      showMsg('Mağaza bilgisi yok. Uygulamayı Shopify içinden açın.', 'err');
      return;
    }
    // Zaten haklıysa Billing’e gitme
    if (await refreshEntitlement()) {
      state.fullEditor = false;
      setStep('download');
      showMsg('Hak açık — gerçek XSLT’yi indirebilirsiniz.', 'ok');
      return;
    }
    persistCheckoutContext(id);
    showMsg('Shopify ödeme sayfasına yönlendiriliyorsunuz…');
    const r = await api(tplApi(id, '/purchase'), {
      method: 'POST',
      body: JSON.stringify({ shop: state.shop }),
    });
    if (r.confirmation_url) {
      const target = r.confirmation_url;
      // Billing onayı Shopify’da; bizim sayfa ile ilişki bu noktada biter
      if (window.top && window.top !== window) window.top.location.href = target;
      else location.href = target;
      return;
    }
    if (r.already_entitled || r.stub) {
      state.purchased = true;
      state.fullEditor = false;
      setStep('download');
      showMsg(r.already_entitled ? 'Hak açık — gerçek XSLT’yi indirebilirsiniz.' : 'Test hakkı açıldı; indirebilirsiniz.', 'ok');
      return;
    }
    state.purchased = true;
    showMsg('Satın alma tamam.', 'ok');
  }

  async function purchase() {
    if (!state.selected) return;
    if (state.purchased) {
      showMsg('Hak açık — gerçek XSLT’yi indirebilirsiniz.', 'ok');
      return;
    }
    if (!state.downloadApproved) {
      showMsg('Önce testi onaylayın.', 'err');
      return;
    }
    try {
      await purchaseFromEditor(state.selected.id);
    } catch (e) {
      showMsg(e.message, 'err');
    }
  }

  async function downloadFile(mode) {
    if (!state.selected) return;
    if (mode !== 'test' && !state.purchased) {
      showMsg('Gerçek XSLT için önce Shopify üzerinden satın alın.', 'err');
      return;
    }
    try {
      showMsg(mode === 'test' ? 'Test dosyası indiriliyor…' : 'İndiriliyor…');
      // Son kaydedilen / editör çıktısı varsa onu indir (yeniden markalama yok)
      if (state.workingXslt) {
        const auth = await idTokenHeader();
        const res = await fetch(tplApi(state.selected.id, '/export'), {
          method: 'POST',
          headers: {
            ...shopHeaders(),
            ...auth,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            xslt: state.workingXslt,
            mode: mode === 'test' ? 'test' : 'live',
          }),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          throw new Error(j.error || res.statusText);
        }
        const blob = await res.blob();
        const cd = res.headers.get('Content-Disposition') || '';
        const named = /filename="([^"]+)"/.exec(cd)?.[1]
          || /filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1];
        const suffix = mode === 'test' ? '-edited-test.xslt' : '-edited.xslt';
        const fileName = named ? decodeURIComponent(named) : `${state.selected.name || 'template'}${suffix}`;
        triggerDownload(blob, fileName);
        if (mode === 'test') {
          showMsg('Son kayıt test indirildi.', 'ok');
          return;
        }
        showMsg('İndirme tamam. Yeni tasarım için başa dönülüyor…', 'ok');
        setTimeout(() => {
          resetWizard('İndirme bitti — baştan başlayabilir veya mevcut XSLT yükleyebilirsiniz.');
        }, 900);
        return;
      }
      const url = new URL(tplApi(state.selected.id, '/download'), location.origin);
      if (state.shop) url.searchParams.set('shop', state.shop);
      if (mode === 'test') url.searchParams.set('mode', 'test');
      const auth = await idTokenHeader();
      const res = await fetch(url.toString(), { headers: { ...shopHeaders(), ...auth } });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || res.statusText);
      }
      const blob = await res.blob();
      const suffix = mode === 'test' ? '-test.xslt' : '.xslt';
      triggerDownload(blob, `${state.selected.name || 'template'}${suffix}`);
      if (mode === 'test') {
        showMsg('Test indirme başladı (watermark’lı).', 'ok');
        return;
      }
      showMsg('İndirme tamam. Yeni tasarım için başa dönülüyor…', 'ok');
      setTimeout(() => {
        resetWizard('İndirme bitti — baştan başlayabilir veya mevcut XSLT yükleyebilirsiniz.');
      }, 900);
    } catch (e) {
      showMsg(e.message, 'err');
    }
  }

  function triggerDownload(blob, name) {
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = String(name || 'template.xslt').replace(/[\\/:*?"<>|]+/g, '-');
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Hemen iptal edilirse tarayici dosyayi okuyamadan indirme sessizce dusebilir
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function loadTemplates() {
    try {
      showMsg('Şablonlar yükleniyor…');
      const params = new URLSearchParams();
      if (state.country) params.set('country', state.country);
      if (state.country === 'TR') {
        if (state.docType) params.set('doc_type', state.docType);
        if (state.sector) params.set('sector', state.sector);
      }
      const q = params.toString() ? `?${params}` : '';
      const data = await api(`/api/shopify/ui/templates${q}`);
      state.templates = data.templates || [];
      if (Array.isArray(data.doc_types) && data.doc_types.length) state.docTypes = data.doc_types;
      if (Array.isArray(data.sectors)) state.sectors = data.sectors;
      if (Array.isArray(data.countries) && data.countries.length) state.countries = data.countries;
      if (state.selected && !state.selected.custom && !state.customUploaded) {
        state.selected = state.templates.find((t) => String(t.id) === String(state.selected.id)) || null;
      } else if (state.selected?.custom && state.customUploaded) {
        // Manuel XSLT: ücretlendirme taşıyıcısı katalogda kalsın, isim/custom korunsun
        const carrier = state.templates.find((t) => String(t.id) === String(state.selected.id));
        if (carrier) {
          state.selected = {
            ...carrier,
            name: state.selected.name,
            custom: true,
            sector_label: state.selected.sector_label || 'Manuel XSLT',
            description: state.selected.description,
          };
        }
      }
      showMsg(state.templates.length ? `${state.templates.length} şablon` : 'Katalog boş.', state.templates.length ? '' : 'err');
      render();
      if ((state.step === 'catalog' || state.step === 'customize') && state.selected) {
        await loadPreview(state.selected);
        refreshPreviewStage();
      }
    } catch (e) {
      showMsg(e.message, 'err');
    }
  }

  async function confirmBillingReturn() {
    const billing = qs.get('billing');
    const chargeId = qs.get('charge_id') || qs.get('charge_gid');
    // Shopify onay sonrası returnUrl'e sayısal charge_id ekler; gallery_id kaybolabilir
    if (billing !== 'return' && !chargeId) return;

    const ctx = restoreCheckoutContext();
    // Editör çalışması da yedek
    if (!state.workingXslt) {
      try {
        const work = JSON.parse(sessionStorage.getItem('edx_shopify_editor_work') || 'null');
        if (work?.xslt) {
          state.workingXslt = work.xslt;
          if (work.xml) state.workingXml = work.xml;
        }
      } catch {
        /* ignore */
      }
    }

    let galleryId = qs.get('gallery_id') || (ctx?.galleryId != null ? String(ctx.galleryId) : '');
    if (!galleryId && state.selected?.id != null) galleryId = String(state.selected.id);

    // Katalog boş kalsa bile İndir adımına geç — son şablon ctx'ten gelir
    state.fullEditor = false;
    setStep('download');
    showMsg('Ödeme onaylanıyor…');

    try {
      const params = new URLSearchParams();
      if (galleryId) params.set('gallery_id', galleryId);
      if (chargeId) params.set('charge_id', chargeId);
      const r = await api(`/api/shopify/ui/billing/confirm?${params}`);
      if (r.ok) {
        state.purchased = true;
        state.downloadApproved = true;
        if (r.gallery_id && !state.selected) {
          state.selected = { id: r.gallery_id, name: ctx?.selected?.name || 'Şablon' };
        }
        if (r.gallery_id && state.selected && !state.selected.id) {
          state.selected.id = r.gallery_id;
        }
        showMsg('Ödeme onaylandı; son kaydınızı indirebilirsiniz.', 'ok');
        render();
      }
    } catch (e) {
      // Yine İndir’de kal; kullanıcı son XSLT’yi görsün / tekrar denesin
      showMsg(e.message, 'err');
      render();
    }
  }

  function bindCommon() {
    $('btn-start')?.addEventListener('click', async () => {
      setStep('catalog');
      await loadOrders();
      await loadTemplates();
    });
    $('btn-back-intro')?.addEventListener('click', () => setStep('intro'));
    $('btn-back-catalog')?.addEventListener('click', () => setStep('catalog'));
    $('btn-back-catalog2')?.addEventListener('click', () => {
      state.fullEditor = false;
      setStep('catalog');
    });
    $('btn-back-catalog3')?.addEventListener('click', () => setStep('catalog'));
    $('btn-back-customize')?.addEventListener('click', () => {
      state.fullEditor = false;
      setStep('customize');
    });
    $('btn-to-customize')?.addEventListener('click', async () => {
      if (!state.selected) return showMsg('Önce bir şablon seçin.', 'err');
      state.fullEditor = false;
      showMsg('Mağaza bilgileri yükleniyor…');
      await loadShopProfile(true);
      setStep('customize');
      syncFormInputsFromState();
      await loadPreview(state.selected);
      refreshPreviewStage();
      updateLogoPreview();
      if (state.form.company_name) showMsg(`Mağaza: ${state.form.company_name}`, 'ok');
      else if (state.shopWarning) showMsg(state.shopWarning, 'err');
      else showMsg('');
    });
    $('btn-open-editor')?.addEventListener('click', () => openFullEditor());
    $('btn-close-editor')?.addEventListener('click', () => closeEditorAndSync());
    $('btn-to-download')?.addEventListener('click', async () => {
      readCustomizeForm();
      state.fullEditor = false;
      await refreshEntitlement();
      setStep('download');
    });

    const country = $('country');
    if (country) {
      country.value = state.country || '';
      country.addEventListener('change', async () => {
        state.country = (country.value || '').toUpperCase();
        if (state.country) sessionStorage.setItem('edx_shopify_country', state.country);
        else sessionStorage.removeItem('edx_shopify_country');
        if (state.country !== 'TR') {
          state.sector = '';
          state.docType = '';
          sessionStorage.removeItem('edx_shopify_sector');
          sessionStorage.removeItem('edx_shopify_doc');
        }
        await loadTemplates();
      });
    }

    const sector = $('sector');
    if (sector) {
      sector.value = state.sector || '';
      sector.addEventListener('change', async () => {
        state.sector = (sector.value || '').toLowerCase();
        if (state.sector) sessionStorage.setItem('edx_shopify_sector', state.sector);
        else sessionStorage.removeItem('edx_shopify_sector');
        await loadTemplates();
      });
    }

    const orderPick = $('order-pick');
    if (orderPick) {
      orderPick.value = state.orderId || '';
      orderPick.addEventListener('change', async () => {
        state.orderId = orderPick.value || '';
        if (state.orderId) sessionStorage.setItem('edx_shopify_order', state.orderId);
        else sessionStorage.removeItem('edx_shopify_order');
        if (state.selected) {
          await loadPreview(state.selected);
          refreshPreviewStage();
        }
      });
    }

    $('btn-reload')?.addEventListener('click', async () => {
      await loadOrders();
      await loadTemplates();
      if (state.selected) {
        await loadPreview(state.selected);
        refreshPreviewStage();
      } else {
        render();
      }
    });

    document.querySelectorAll('[data-doc]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        state.docType = btn.getAttribute('data-doc') || '';
        if (state.docType) sessionStorage.setItem('edx_shopify_doc', state.docType);
        else sessionStorage.removeItem('edx_shopify_doc');
        await loadTemplates();
      });
    });

    document.querySelectorAll('[data-pick]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-pick');
        state.selected = state.templates.find((t) => String(t.id) === String(id)) || null;
        state.purchased = false;
        state.downloadApproved = false;
        state.workingXslt = null;
        state.workingXml = null;
        state.customUploaded = false;
        try {
          sessionStorage.removeItem('edx_shopify_editor_work');
        } catch {
          /* ignore */
        }
        if (state.selected?.accent && /^#/.test(state.selected.accent)) {
          state.form.accent = state.selected.accent;
        }
        await refreshEntitlement();
        render();
        if (state.selected) {
          await loadPreview(state.selected);
          refreshPreviewStage();
        }
      });
    });

    const bindField = (id, key, refresh) => {
      $(id)?.addEventListener('input', (e) => {
        state.form[key] = e.target.value;
        if (refresh) schedulePreviewRefresh();
      });
    };
    bindField('company', 'company_name', true);
    bindField('phone', 'phone', true);
    bindField('email', 'email', true);
    bindField('website', 'website', true);
    bindField('address', 'address', true);
    bindField('city', 'city', true);
    bindField('zip', 'zip', true);
    document.querySelectorAll('[data-bank-field]').forEach((inp) => {
      inp.addEventListener('input', () => {
        readCustomizeForm();
        schedulePreviewRefresh();
      });
    });
    $('btn-add-bank')?.addEventListener('click', () => {
      readCustomizeForm();
      state.form.banks.push({ bank_name: '', account_name: '', iban: '' });
      render();
      updateLogoPreview();
    });
    document.querySelectorAll('[data-bank-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        readCustomizeForm();
        const idx = Number(btn.getAttribute('data-bank-remove'));
        state.form.banks.splice(idx, 1);
        if (!state.form.banks.length) state.form.banks = [{ bank_name: '', account_name: '', iban: '' }];
        render();
        schedulePreviewRefresh();
      });
    });
    $('accent')?.addEventListener('input', (e) => { state.form.accent = e.target.value; });
    $('logo_url')?.addEventListener('input', (e) => {
      state.form.logo_url = e.target.value;
      state.form.logo_data = '';
      updateLogoPreview();
    });
    $('logo_file')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        state.form.logo_data = await readFileAsDataUrl(file);
        state.form.logo_url = '';
        updateLogoPreview();
      } catch (err) {
        showMsg(err.message, 'err');
      }
    });

    $('approve-dl')?.addEventListener('change', (e) => {
      state.downloadApproved = Boolean(e.target.checked);
      render();
    });
    $('btn-dl-test')?.addEventListener('click', () => downloadFile('test'));
    $('btn-purchase')?.addEventListener('click', () => purchase());
    $('btn-dl-raw')?.addEventListener('click', () => downloadFile('live'));
    $('xslt-upload')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        showMsg('XSLT yükleniyor…');
        await loadUploadedXslt(file);
      } catch (err) {
        showMsg(err.message || 'XSLT yüklenemedi.', 'err');
      }
    });
    $('btn-clear-custom-xslt')?.addEventListener('click', async () => {
      state.workingXslt = null;
      state.workingXml = null;
      state.customUploaded = false;
      state.downloadApproved = false;
      state.purchased = false;
      try {
        sessionStorage.removeItem('edx_shopify_editor_work');
      } catch {
        /* ignore */
      }
      if (state.selected?.custom) {
        const id = state.selected.id;
        state.selected = state.templates.find((t) => String(t.id) === String(id)) || state.templates[0] || null;
      }
      showMsg('Hazır şablon seçimine döndünüz.', 'ok');
      render();
      if (state.selected) {
        await loadPreview(state.selected);
        refreshPreviewStage();
      }
    });
  }

  function render() {
    $('steps').innerHTML = renderSteps();
    $('shop-pill').textContent = state.shop
      ? `Mağaza: ${state.shop}`
      : 'Mağaza: (Shopify içinden açın)';
    const body = {
      intro: renderIntro,
      catalog: renderCatalog,
      customize: renderCustomize,
      download: renderDownload,
    }[state.step]();
    $('main').innerHTML = body;
    bindCommon();
    if (state.step === 'customize') updateLogoPreview();
  }

  async function boot() {
    try {
      if (state.shop) sessionStorage.setItem('edx_shopify_shop', state.shop);
      const metaKey = document.querySelector('meta[name="shopify-api-key"]')?.content?.trim();
      if (metaKey) await ensureAppBridge(metaKey);

      // Partner “session tokens” check: açık Authorization: Bearer isteği
      try {
        const ok = await pingSessionToken();
        if (ok) console.info('[shopify] session-ping ok (Bearer)');
        else if (isEmbeddedAdmin()) console.warn('[shopify] session-ping: token yok');
      } catch (e) {
        console.warn('[shopify] session-ping', e?.message || e);
      }

      state.bootstrap = await api('/api/shopify/ui/bootstrap');
      if (!state.shop && state.bootstrap.shop) state.shop = state.bootstrap.shop;
      if (Array.isArray(state.bootstrap.countries) && state.bootstrap.countries.length) {
        state.countries = state.bootstrap.countries;
      }
      if (Array.isArray(state.bootstrap.sectors)) state.sectors = state.bootstrap.sectors;
      if (state.bootstrap.shop_profile) applyShopProfile(state.bootstrap.shop_profile);
      if (state.bootstrap.api_key && state.bootstrap.api_key !== metaKey) {
        await ensureAppBridge(state.bootstrap.api_key);
        try {
          state.bootstrap = await api('/api/shopify/ui/bootstrap');
          if (!state.shop && state.bootstrap.shop) state.shop = state.bootstrap.shop;
          if (Array.isArray(state.bootstrap.countries) && state.bootstrap.countries.length) {
            state.countries = state.bootstrap.countries;
          }
          if (Array.isArray(state.bootstrap.sectors)) state.sectors = state.bootstrap.sectors;
          if (state.bootstrap.shop_profile) applyShopProfile(state.bootstrap.shop_profile);
        } catch {
          /* soft */
        }
      }
      // App Bridge hazır olduktan sonra mağaza profilini yeniden çek (ilk bootstrap token’sız kalabilir)
      await loadShopProfile(true);
      if (!state.shopProfile) {
        try {
          const cached = JSON.parse(sessionStorage.getItem('edx_shopify_profile') || 'null');
          if (cached) applyShopProfile(cached, true);
        } catch {
          /* ignore */
        }
      }
      render();
      await confirmBillingReturn();
      // s-app-nav / ?step= deep link
      if (state.step === 'catalog' || state.step === 'customize' || state.step === 'download') {
        restoreCheckoutContext();
        await loadOrders();
        await loadTemplates();
        if ((state.step === 'customize' || state.step === 'download') && !state.selected && state.templates[0]) {
          state.selected = state.templates[0];
        }
        if (state.selected) await refreshEntitlement();
        render();
      }
    } catch (e) {
      $('main').innerHTML = `<section class="panel"><p class="lead">Başlatılamadı: ${escapeHtml(e.message)}</p>
        <p class="lead" style="font-size:14px;opacity:.8">Uygulamayı Shopify Admin içinden (Apps → EdXDocu) açın ve yenileyin.</p></section>`;
      showMsg(e.message, 'err');
    }
  }

  boot();
})();
