/**
 * Shopify kanalı — hazır XSLT şablon katalog / yayın / indirme / hafif markalama.
 *
 * Auth:
 *   - Kanal (app backend): Authorization: Bearer <SHOPIFY_APP_SECRET>
 *   - Admin yayın: mevcut requireAdmin
 *
 * Mağaza kimliği (ileride OAuth): X-Shopify-Shop: store.myshopify.com
 *
 * Tasarım:
 *   - Hafif: POST .../brand → logo / renk / unvan uygulanmış XSLT
 *   - Tam: design_url → edxdocu editör (shopify_gallery query)
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import jwt from 'jsonwebtoken';
import { cleanText, optionalText, parseId } from './util.js';
import {
    createOneTimePurchase,
    exchangeOfflineToken,
    migrateToExpiringOfflineToken,
    refreshOfflineToken,
    getOneTimePurchaseStatus,
    normalizeAppPurchaseGid,
} from './shopify-billing.js';
import {
    ensureReadyShopifyCatalog,
    SHOPIFY_COUNTRY_OPTIONS,
} from './shopify-ready-catalog.js';
import {
    findHazirEntry,
    findShopifyHazirEntry,
    getShopifyHazirIndex,
    listShopifyCatalogSectors,
    loadHazirFiles,
    materializeHazirTemplate,
    serializeHazirItem,
} from './shopify-hazir-catalog.js';
import {
    applySupplierToUblXml,
    applyTestWatermark,
    getShopifyOrder,
    getShopifyShop,
    listShopifyOrders,
    orderToUblInvoiceXml,
} from './shopify-order-ubl.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.join(__dirname, '..', 'shopify-app');

const DEFAULT_PRICE_CENTS = Number(process.env.SHOPIFY_TEMPLATE_PRICE_CENTS || 4900);
const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** Node/undici Content-Disposition'da non-ASCII reddeder; ASCII + RFC 5987 filename*. */
function attachmentDisposition(filename) {
    const raw = String(filename || 'download').replace(/[/\\?%*:|"<>]+/g, '_').trim() || 'download';
    const ascii = raw.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '_') || 'download';
    return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(raw)}`;
}

function downloadFilename(name, id, suffix = '.xslt') {
    const base = `${cleanText(name, 80) || 'template'}-${id}`.replace(/[^\w.\-]+/gi, '_');
    return `${base}${suffix}`;
}

/** Partner client ID (tarayıcıya verilebilir) + secret (yalnız sunucu). */
function shopifyClientCreds() {
    const apiKey = (process.env.SHOPIFY_API_KEY || process.env.SHOPIFY_CLIENT_ID || '').trim();
    const apiSecret = (process.env.SHOPIFY_API_SECRET || process.env.SHOPIFY_CLIENT_SECRET || '').trim();
    return { apiKey, apiSecret };
}

export async function createShopifySchema(client) {
    await client.query(`
        CREATE TABLE IF NOT EXISTS shopify_listings (
            gallery_id     INTEGER PRIMARY KEY REFERENCES gallery_designs(id) ON DELETE CASCADE,
            price_cents    INTEGER NOT NULL DEFAULT 4900 CHECK (price_cents >= 0),
            countries      TEXT[] NOT NULL DEFAULT ARRAY['TR']::text[],
            active         BOOLEAN NOT NULL DEFAULT TRUE,
            created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    `);
    await client.query(`
        CREATE TABLE IF NOT EXISTS shopify_shops (
            id             SERIAL PRIMARY KEY,
            shop_domain    TEXT NOT NULL UNIQUE,
            edx_user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
            access_token   TEXT,
            refresh_token  TEXT,
            token_expires_at TIMESTAMPTZ,
            scope          TEXT,
            installed_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    `);
    await client.query(`ALTER TABLE shopify_shops ADD COLUMN IF NOT EXISTS access_token TEXT`);
    await client.query(`ALTER TABLE shopify_shops ADD COLUMN IF NOT EXISTS refresh_token TEXT`);
    await client.query(`ALTER TABLE shopify_shops ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ`);
    await client.query(`ALTER TABLE shopify_shops ADD COLUMN IF NOT EXISTS scope TEXT`);
    await client.query(`ALTER TABLE shopify_listings ALTER COLUMN price_cents SET DEFAULT 4900`);
    // Eski varsayılan (14.99) → 49 USD
    await client.query(`UPDATE shopify_listings SET price_cents = 4900, updated_at = NOW() WHERE price_cents = 1499`);
    await client.query(`
        CREATE TABLE IF NOT EXISTS shopify_entitlements (
            id             SERIAL PRIMARY KEY,
            shop_domain    TEXT NOT NULL,
            gallery_id     INTEGER NOT NULL REFERENCES gallery_designs(id) ON DELETE CASCADE,
            charge_id      TEXT NOT NULL DEFAULT '',
            created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (shop_domain, gallery_id)
        )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_shopify_entitlements_shop ON shopify_entitlements (shop_domain)`);
    await client.query(`
        CREATE TABLE IF NOT EXISTS shopify_pending_charges (
            id             SERIAL PRIMARY KEY,
            shop_domain    TEXT NOT NULL,
            gallery_id     INTEGER NOT NULL REFERENCES gallery_designs(id) ON DELETE CASCADE,
            charge_gid     TEXT NOT NULL UNIQUE,
            status         TEXT NOT NULL DEFAULT 'PENDING',
            created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_shopify_pending_charges_shop ON shopify_pending_charges (shop_domain)`);
    await client.query(`
        CREATE TABLE IF NOT EXISTS shopify_compliance_webhooks (
            id             SERIAL PRIMARY KEY,
            topic          TEXT NOT NULL,
            shop_domain    TEXT,
            payload        JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    `);
}

function verifyShopifyWebhookHmac(rawBody, hmacHeader, secret) {
    if (!secret || !hmacHeader || !rawBody) return false;
    const digest = createHmac('sha256', secret).update(rawBody).digest('base64');
    const a = Buffer.from(digest);
    const b = Buffer.from(String(hmacHeader));
    if (a.length !== b.length) return false;
    try {
        return timingSafeEqual(a, b);
    } catch {
        return false;
    }
}

const catalogSelect = `
    SELECT g.id, g.name, g.description, g.doc_type_id, g.module_id, g.sector, g.category,
           g.accent, g.tags, g.source, g.updated_at, g.created_at,
           l.price_cents, l.countries, l.active AS shopify_active
      FROM shopify_listings l
      JOIN gallery_designs g ON g.id = l.gallery_id
     WHERE l.active = TRUE AND g.published = TRUE
`;

const serializeCatalogItem = (row, { website }) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    doc_type_id: row.doc_type_id,
    module_id: row.module_id,
    sector: row.sector,
    category: row.category,
    accent: row.accent,
    tags: row.tags ?? [],
    source: row.source,
    price_cents: row.price_cents,
    currency: 'USD',
    countries: row.countries ?? ['TR'],
    updated_at: row.updated_at,
    created_at: row.created_at,
    design_url: designUrl(website, row.id, row.module_id),
    download_url: `/api/shopify/templates/${row.id}/download`,
    brand_url: `/api/shopify/templates/${row.id}/brand`,
});

function designUrl(website, galleryId, moduleId) {
    const base = String(website || 'https://www.edxdocu.com').replace(/\/$/, '');
    const u = new URL(base + '/');
    u.searchParams.set('shopify_embed', '1');
    if (galleryId) u.searchParams.set('shopify_gallery', String(galleryId));
    if (moduleId) u.searchParams.set('module', moduleId);
    return u.toString();
}

function normalizeShop(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return null;
    if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(s) && !/^[a-z0-9][a-z0-9.-]+$/.test(s)) return null;
    return s.slice(0, 128);
}

function requireShopifyChannel(secret) {
    return (req, res, next) => {
        if (!secret) {
            return res.status(503).json({ error: 'SHOPIFY_APP_SECRET tanımlı değil.' });
        }
        const hdr = String(req.headers.authorization || '');
        const token = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : String(req.headers['x-shopify-app-secret'] || '').trim();
        if (!token || token.length !== secret.length) {
            return res.status(401).json({ error: 'Shopify kanal yetkisi gerekli.' });
        }
        try {
            const a = Buffer.from(token);
            const b = Buffer.from(secret);
            if (!timingSafeEqual(a, b)) return res.status(401).json({ error: 'Shopify kanal yetkisi geçersiz.' });
        } catch {
            return res.status(401).json({ error: 'Shopify kanal yetkisi geçersiz.' });
        }
        req.shopDomain = normalizeShop(req.headers['x-shopify-shop'] || req.query.shop);
        next();
    };
}

function isUsableLogoSrc(src) {
    if (!src || typeof src !== 'string') return false;
    if (/^https?:\/\//i.test(src) && src.length < 2000) return true;
    // Wizard yüklemeleri: data:image/...;base64,...
    if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(src) && src.length < 600_000) return true;
    return false;
}

function brandEsc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Alt bant (footer) öğelerini akışa çevirir (ana sitedeki finalizeDelivery
 * ile aynı davranış): absolute + sabit top, gerçek belgede satır sayısı
 * artınca satırların üstüne biner; akıştaki obje her zaman belgenin
 * sonunda kalır. Sınıflama dosyanın kendi yapısından yapılır: işaretli
 * objeler ve `top` değeri 130 mm üstündeki objeler / blok literal'ler
 * (hücre içindekiler asla). `left` margin-left olarak korunur.
 */
export function flowFooterAnchored(xslt) {
    const src = String(xslt || '');
    const TAG_RE = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
    const FLOWABLE = new Set(['table', 'div', 'fieldset', 'p', 'section', 'article', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
    const VOID = new Set(['img', 'br', 'hr', 'input', 'meta', 'link', 'col', 'area', 'base', 'wbr']);
    const topToMm = (style) => {
        const raw = style.match(/(?:^|;)\s*top\s*:\s*([^;]+)/i)?.[1]?.trim().toLowerCase();
        const m = raw && raw.match(/^(-?\d*\.?\d+)(mm|cm|in|pt|pc|px|%)?$/);
        if (!m) return null;
        const v = parseFloat(m[1]);
        switch (m[2] || 'px') {
            case 'mm': return v;
            case 'cm': return v * 10;
            case 'in': return v * 25.4;
            case 'pt': return v * (25.4 / 72);
            case 'pc': return v * (25.4 / 6);
            case '%': return v * 2.97;
            default: return v * (25.4 / 96);
        }
    };
    const targets = [];
    const stack = [];
    let m;
    while ((m = TAG_RE.exec(src)) !== null) {
        const name = (m[2] || '').toLowerCase();
        if (!name) continue;
        if (m[1] === '/') {
            for (let i = stack.length - 1; i >= 0; i--) {
                if (stack[i] === name) { stack.length = i; break; }
            }
            continue;
        }
        const attrs = m[3] || '';
        const isObj = /\bdata-xslt-obj\s*=/.test(attrs);
        const style = attrs.match(/\sstyle\s*=\s*(["'])([\s\S]*?)\1/)?.[2] || '';
        if (/position\s*:\s*(absolute|fixed)/i.test(style) && !stack.includes('td') && !stack.includes('th')) {
            const marked = /\bdata-edesign-anchor\s*=\s*(["'])footer\1/.test(attrs);
            const topMm = topToMm(style);
            if (marked || (topMm !== null && topMm >= 130 && (isObj || FLOWABLE.has(name)))) {
                targets.push({ name, start: m.index, end: m.index + m[0].length });
            }
        }
        if (m[4] !== '/' && !VOID.has(name)) stack.push(name);
    }
    const usable = (v) => !!v && v !== 'auto' && v !== '0' && v !== '0px';
    let out = src;
    for (let i = targets.length - 1; i >= 0; i--) {
        const t = targets[i];
        const tagText = out.slice(t.start, t.end);
        const sm = tagText.match(/(\sstyle\s*=\s*)(["'])([\s\S]*?)\2/);
        if (!sm) continue;
        const parts = sm[3].split(';').map((p) => p.trim()).filter(Boolean);
        const get = (prop) => parts.find((p) => p.toLowerCase().startsWith(`${prop}:`))?.slice(prop.length + 1).trim();
        const kept = parts.filter((p) => !/^(position|top|bottom|left|right)\s*:/i.test(p));
        if (usable(get('left'))) kept.push(`margin-left:${get('left')}`);
        else if (usable(get('right'))) kept.push('margin-left:auto');
        if (/^(img|input)$/i.test(t.name) && !kept.some((p) => /^display\s*:/i.test(p))) kept.push('display:block');
        const newTag = kept.length
            ? tagText.replace(sm[0], `${sm[1]}${sm[2]}${kept.join(';')}${sm[2]}`)
            : tagText.replace(sm[0], '');
        out = out.slice(0, t.start) + newTag + out.slice(t.end);
    }
    return out;
}

/** Logo / renk / unvan / iletişim / banka — hazır şablona hafif marka (tam editör değil). */
export function applyBrand(xslt, {
    logoUrl, companyName, accent, previousAccent,
    phone, email, website, address, bankName, iban, accountName,
}) {
    let out = String(xslt || '');
    if (previousAccent && accent && previousAccent !== accent && HEX_RE.test(previousAccent) && HEX_RE.test(accent)) {
        const esc = previousAccent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        out = out.replace(new RegExp(esc, 'gi'), accent);
    } else if (accent && HEX_RE.test(accent)) {
        // Yaygın varsayılan lacivert tonlarını değiştir (şablonda accent yoksa).
        out = out.replace(/#1e3a8a/gi, accent).replace(/#1e40af/gi, accent);
    }
    if (isUsableLogoSrc(logoUrl)) {
        const safe = logoUrl.replace(/"/g, '&quot;');
        if (/\{\{EDX_LOGO_URL\}\}/.test(out)) {
            out = out.replace(/\{\{EDX_LOGO_URL\}\}/g, safe);
        } else if (/data-edx-logo|data-shopify-logo/i.test(out)) {
            out = out.replace(
                /(<img\b[^>]*(?:data-edx-logo|data-shopify-logo)[^>]*\bsrc=")[^"]*(")/i,
                `$1${safe}$2`
            );
        } else {
            const tag = `<div data-edx-brand-logo="1" style="margin:8px 0"><img src="${safe}" alt="" style="max-height:64px;max-width:220px"/></div>`;
            if (/<body\b[^>]*>/i.test(out)) out = out.replace(/<body\b[^>]*>/i, (m) => `${m}${tag}`);
            else out = tag + out;
        }
    }
    if (companyName) {
        const name = companyName.slice(0, 200);
        if (/\{\{EDX_COMPANY\}\}/.test(out)) out = out.replace(/\{\{EDX_COMPANY\}\}/g, name);
        else if (/data-edx-company/i.test(out)) {
            out = out.replace(
                /(<[^>]*data-edx-company[^>]*>)([^<]*)(<\/)/i,
                `$1${name.replace(/</g, '')}$3`
            );
        }
    }
    const placeholders = {
        '{{EDX_PHONE}}': phone,
        '{{EDX_EMAIL}}': email,
        '{{EDX_WEBSITE}}': website,
        '{{EDX_ADDRESS}}': address,
        '{{EDX_BANK}}': bankName,
        '{{EDX_IBAN}}': iban,
        '{{EDX_ACCOUNT}}': accountName,
    };
    for (const [token, val] of Object.entries(placeholders)) {
        if (val && out.includes(token)) out = out.split(token).join(String(val).slice(0, 300));
    }
    if (iban || bankName || accountName) {
        const lines = [
            bankName ? `Banka: ${brandEsc(bankName)}` : '',
            accountName ? `Hesap: ${brandEsc(accountName)}` : '',
            iban ? `IBAN: ${brandEsc(iban)}` : '',
        ].filter(Boolean).join('<br/>');
        if (lines && !/data-edx-bank/i.test(out)) {
            const tag = `<div data-edx-bank="1" style="margin:10px 0;padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px;font:12px/1.45 Segoe UI,sans-serif;color:#0f172a">${lines}</div>`;
            if (/<\/body>/i.test(out)) out = out.replace(/<\/body>/i, `${tag}</body>`);
            else out += tag;
        }
    }
    const stamp = `<!-- edxdocu-shopify-brand:${new Date().toISOString()} -->\n`;
    if (!out.includes('edxdocu-shopify-brand:')) {
        const decl = out.match(/^\uFEFF?\s*<\?xml[^?]*\?>[ \t]*\r?\n?/);
        out = decl ? out.slice(0, decl[0].length) + stamp + out.slice(decl[0].length) : stamp + out;
    }
    return out;
}

function parseBanksParam(raw) {
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string' && raw.trim()) {
        try {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }
    return [];
}

function supplierFromRequest(req, shopProfile = null) {
    const q = req.query || {};
    const b = req.body || {};
    const pick = (key, max) => optionalText(b[key] ?? q[key], max);
    const base = shopProfile || {};
    const banks = parseBanksParam(b.banks ?? q.banks);
    const bankName = pick('bank_name', 120) || '';
    const iban = pick('iban', 34) || '';
    const accountName = pick('account_name', 200) || '';
    if (!banks.length && (bankName || iban || accountName)) {
        banks.push({ bank_name: bankName, iban, account_name: accountName });
    }
    return {
        name: pick('company_name', 200) || base.name || '',
        email: pick('email', 200) || base.email || '',
        phone: pick('phone', 64) || base.phone || '',
        website: pick('website', 300) || base.website || '',
        address: pick('address', 300) || base.address || '',
        city: pick('city', 120) || base.city || '',
        province: pick('province', 120) || base.province || '',
        zip: pick('zip', 32) || base.zip || '',
        country: pick('country_name', 80) || base.country || 'Türkiye',
        country_code: pick('country_code', 8) || base.country_code || 'TR',
        bank_name: banks[0]?.bank_name || bankName || '',
        iban: banks[0]?.iban || iban || '',
        account_name: banks[0]?.account_name || accountName || '',
        banks,
    };
}

export function registerShopifyRoutes(app, { db, requireAdmin, website }) {
    const secret = process.env.SHOPIFY_APP_SECRET
        || (process.env.NODE_ENV !== 'production' ? 'dev-shopify-secret' : '');
    const freeDownload = process.env.SHOPIFY_FREE_DOWNLOAD === '1'
        || process.env.NODE_ENV !== 'production';
    /**
     * Gerçek Shopify Billing: yalnız SHOPIFY_BILLING_ENABLED=1 (Public app).
     * Custom distribution Billing API kullanamaz — varsayılan stub/test hakkı.
     */
    const billingEnabled = process.env.SHOPIFY_BILLING_ENABLED === '1';
    const billingStub = !billingEnabled || process.env.SHOPIFY_BILLING_STUB === '1';
    const billingTest = process.env.SHOPIFY_BILLING_TEST === '1'
        || process.env.NODE_ENV !== 'production';
    const channel = requireShopifyChannel(secret);
    const site = (website || process.env.FRONTEND_URL || 'https://www.edxdocu.com').replace(/\/?$/, '/');
    const siteOrigin = site.replace(/\/$/, '');
    const { apiKey: shopifyApiKey, apiSecret: shopifyApiSecret } = shopifyClientCreds();
    /**
     * Production + API key/secret varken session token zorunlu (App Store embedded checks).
     * SHOPIFY_REQUIRE_SESSION=0 ile gevşetilebilir.
     */
    const sessionReady = Boolean(shopifyApiKey && shopifyApiSecret);
    const requireSession = process.env.SHOPIFY_REQUIRE_SESSION === '1'
        || (process.env.SHOPIFY_REQUIRE_SESSION !== '0' && sessionReady && process.env.NODE_ENV === 'production');

    /** Hazır ülke şablonlarını bir kez (veya arada) vitrine yazar. */
    let catalogReady = null;
    const ensureCatalog = () => {
        if (!catalogReady) {
            catalogReady = ensureReadyShopifyCatalog(db, { priceCents: DEFAULT_PRICE_CENTS })
                .then((r) => {
                    console.log(`[shopify] ready catalog: ${r.upserted} listing`);
                    return r;
                })
                .catch((e) => {
                    catalogReady = null;
                    console.error('[shopify] ready catalog seed failed:', e.message || e);
                    throw e;
                });
        }
        return catalogReady;
    };
    // Arka planda doldur; ilk katalog isteği de await eder.
    ensureCatalog().catch(() => {});

    async function upsertShopToken(shop, accessToken, scope, { refreshToken, expiresIn } = {}) {
        const expiresAt = expiresIn
            ? new Date(Date.now() + Math.max(60, Number(expiresIn) - 120) * 1000).toISOString()
            : null;
        await db.run(
            `INSERT INTO shopify_shops (shop_domain, access_token, refresh_token, token_expires_at, scope, updated_at)
             VALUES (?, ?, ?, ?, ?, NOW())
             ON CONFLICT (shop_domain) DO UPDATE SET
               access_token = COALESCE(EXCLUDED.access_token, shopify_shops.access_token),
               refresh_token = COALESCE(EXCLUDED.refresh_token, shopify_shops.refresh_token),
               token_expires_at = COALESCE(EXCLUDED.token_expires_at, shopify_shops.token_expires_at),
               scope = COALESCE(EXCLUDED.scope, shopify_shops.scope),
               updated_at = NOW()`,
            [shop, accessToken || null, refreshToken || null, expiresAt, scope || null]
        );
    }

    async function getShopTokenRow(shop) {
        return db.get(
            'SELECT access_token, refresh_token, token_expires_at, scope FROM shopify_shops WHERE shop_domain = ?',
            [shop]
        );
    }

    async function getShopAccessToken(shop) {
        const row = await getShopTokenRow(shop);
        return row?.access_token || null;
    }

    async function clearShopAccessToken(shop) {
        if (!shop) return;
        await db.run(
            `UPDATE shopify_shops SET access_token = NULL, refresh_token = NULL, token_expires_at = NULL, scope = NULL, updated_at = NOW() WHERE shop_domain = ?`,
            [shop]
        );
    }

    function tokenStillValid(row) {
        if (!row?.access_token) return false;
        if (!row.token_expires_at) return false; // non-expiring — Admin API artık kabul etmiyor
        return new Date(row.token_expires_at).getTime() > Date.now();
    }

    function shopInstallUrl(_shop) {
        // İmzasız install_custom_app linki Shopify’da “geçersiz” olur.
        // Geçerli link yalnız Dev Dashboard → Distribution → Generate link ile üretilir.
        return null;
    }

    function humanizeShopifyAuthError(msg, shop) {
        const raw = String(msg || '');
        if (/not installed/i.test(raw)) {
            return 'Uygulama bu Client ID ile mağazaya kurulu değil. Client ID değiştiyse eski EdXDocu’yu kaldırıp Partner’daki güncel uygulamayı yeniden yükleyin.';
        }
        if (/invalid.*session|session token/i.test(raw)) {
            return 'Shopify oturumu geçersiz. Uygulamayı Admin → Apps → EdXDocu üzerinden yeniden açın.';
        }
        return raw || 'Shopify kimlik doğrulama hatası.';
    }

    async function persistExchanged(shop, exchanged) {
        await upsertShopToken(shop, exchanged.accessToken, exchanged.scope, {
            refreshToken: exchanged.refreshToken,
            expiresIn: exchanged.expiresIn,
        });
        return exchanged.accessToken;
    }

    async function ensureOfflineToken(req, shop, { refresh = false } = {}) {
        const hdr = String(req.headers.authorization || '');
        const sessionToken = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : '';
        const row = refresh ? null : await getShopTokenRow(shop);

        if (!refresh && tokenStillValid(row)) {
            return row.access_token;
        }

        // Süresi dolmuş ama refresh_token varsa yenile (oturum gerekmez)
        if (!refresh && row?.refresh_token && shopifyApiKey && shopifyApiSecret) {
            try {
                const renewed = await refreshOfflineToken({
                    shop,
                    refreshToken: row.refresh_token,
                    apiKey: shopifyApiKey,
                    apiSecret: shopifyApiSecret,
                });
                return persistExchanged(shop, renewed);
            } catch (e) {
                console.warn('[shopify] refresh_token başarısız:', e.message || e);
            }
        }

        // Eski non-expiring token → expiring’e migrate
        if (!refresh && row?.access_token && !row.refresh_token && shopifyApiKey && shopifyApiSecret) {
            try {
                const migrated = await migrateToExpiringOfflineToken({
                    shop,
                    offlineToken: row.access_token,
                    apiKey: shopifyApiKey,
                    apiSecret: shopifyApiSecret,
                });
                return persistExchanged(shop, migrated);
            } catch (e) {
                console.warn('[shopify] non-expiring migrate başarısız:', e.message || e);
            }
        }

        // Oturum id_token ile yeni expiring offline token
        if (sessionToken && shopifyApiKey && shopifyApiSecret) {
            try {
                const exchanged = await exchangeOfflineToken({
                    shop,
                    sessionToken,
                    apiKey: shopifyApiKey,
                    apiSecret: shopifyApiSecret,
                });
                return persistExchanged(shop, exchanged);
            } catch (e) {
                const msg = String(e.message || e);
                if (/not installed/i.test(msg)) {
                    await clearShopAccessToken(shop);
                }
                if (row?.access_token && tokenStillValid(row) && !/not installed/i.test(msg)) {
                    return row.access_token;
                }
                throw new Error(humanizeShopifyAuthError(msg, shop));
            }
        }

        if (row?.access_token && tokenStillValid(row)) return row.access_token;
        if (!shopifyApiKey || !shopifyApiSecret) {
            throw new Error('SHOPIFY_API_KEY / SHOPIFY_API_SECRET tanımlı değil.');
        }
        throw new Error('Shopify oturum token gerekli (uygulamayı admin içinden açın).');
    }

    async function grantEntitlement(shop, galleryId, chargeId) {
        await db.run(
            `INSERT INTO shopify_shops (shop_domain, updated_at) VALUES (?, NOW())
             ON CONFLICT (shop_domain) DO UPDATE SET updated_at = NOW()`,
            [shop]
        );
        await db.run(
            `INSERT INTO shopify_entitlements (shop_domain, gallery_id, charge_id)
             VALUES (?, ?, ?)
             ON CONFLICT (shop_domain, gallery_id) DO UPDATE SET charge_id = EXCLUDED.charge_id`,
            [shop, galleryId, chargeId]
        );
    }

    // Gömülü app UI — index.html içine API key enjekte + App Bridge CDN.
    const indexPath = path.join(APP_DIR, 'index.html');
    const serveShopifyIndex = (_req, res) => {
        let html = fs.readFileSync(indexPath, 'utf8');
        html = html.replace(/%%SHOPIFY_API_KEY%%/g, shopifyApiKey || '');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Content-Security-Policy', "frame-ancestors https://*.myshopify.com https://admin.shopify.com;");
        res.send(html);
    };
    // Mutlak /shopify/styles.css + /shopify/app.js kullanıldığı için slash yönlendirmesi gerekmez
    // (Express non-strict routing /shopify ile /shopify/’yi aynı route’ta birleştirir → redirect döngüsü olur).
    app.get(['/shopify', '/shopify/'], serveShopifyIndex);
    // Gömülü XsltEditor (vite → shopify-app/editor); index:false olduğu için açıkça servis et
    const editorIndex = path.join(APP_DIR, 'editor', 'index.html');
    // Editör iç iframe: App Bridge burada olmamalı (iç içe admin iframe bozar).
    // Oturum token üst /shopify/ çerçevesinde kalır.
    app.get(['/shopify/editor', '/shopify/editor/'], (_req, res) => {
        if (!fs.existsSync(editorIndex)) {
            return res.status(503).send('Shopify editör build yok. npm run build:shopify-editor');
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Content-Security-Policy', "frame-ancestors https://*.myshopify.com https://admin.shopify.com https://www.edxdocu.com 'self';");
        res.sendFile(editorIndex);
    });
    app.use('/shopify', express.static(APP_DIR, { index: false }));

    /** Mandatory compliance webhooks (App Store). Partner’da bu URL’yi kaydet. */
    // GET: tarayıcı / sağlık kontrolü (Shopify teslimatı POST’tur).
    app.get('/api/shopify/webhooks/compliance', (_req, res) => {
        res.status(200).json({
            ok: true,
            method: 'POST',
            topics: ['customers/data_request', 'customers/redact', 'shop/redact'],
            note: 'Shopify compliance webhooks bu URI’ye POST + HMAC ile gelir.',
        });
    });
    /**
     * Mandatory compliance webhooks (App Store otomatik kontrol).
     * Donal-Shopify / privacy docs: geçersiz HMAC → 401; geçerli → 200.
     */
    const handleComplianceWebhook = async (req, res) => {
        const hmac = req.get('X-Shopify-Hmac-Sha256') || req.get('X-Shopify-Hmac-SHA256') || '';
        const raw = req.rawBody;
        const secretForHmac = shopifyApiSecret;
        const topicHdr = String(req.get('X-Shopify-Topic') || '').toLowerCase();
        const ok = Boolean(secretForHmac) && verifyShopifyWebhookHmac(raw, hmac, secretForHmac);
        console.log('[shopify] compliance hit', {
            path: req.originalUrl,
            topic: topicHdr,
            hasHmac: Boolean(hmac),
            rawLen: raw?.length ?? 0,
            origin: req.get('Origin') || '',
            ua: String(req.get('user-agent') || '').slice(0, 80),
            ok,
        });
        if (!ok) {
            return res.status(401).send('Unauthorized');
        }
        // HMAC OK — hemen 200; DB işi checker timeout'una düşmesin.
        res.status(200).send();
        const topic = topicHdr || String(req.query.topic || '').toLowerCase();
        let payload = req.body;
        if (Buffer.isBuffer(payload)) {
            try { payload = JSON.parse(payload.toString('utf8')); } catch { payload = {}; }
        }
        const shopDomain = normalizeShop(payload?.shop_domain) || normalizeShop(req.get('X-Shopify-Shop-Domain'));
        try {
            await db.run(
                `INSERT INTO shopify_compliance_webhooks (topic, shop_domain, payload)
                 VALUES (?, ?, ?::jsonb)`,
                [topic || 'unknown', shopDomain, JSON.stringify(payload || {})]
            );
            if (topic === 'shop/redact' && shopDomain) {
                await db.run('DELETE FROM shopify_entitlements WHERE shop_domain = ?', [shopDomain]);
                await db.run('DELETE FROM shopify_pending_charges WHERE shop_domain = ?', [shopDomain]);
                await db.run('DELETE FROM shopify_shops WHERE shop_domain = ?', [shopDomain]);
            }
        } catch (e) {
            console.error('[shopify] compliance webhook persist error:', e);
        }
    };
    app.post('/api/shopify/webhooks/compliance', handleComplianceWebhook);
    app.post('/api/shopify/webhooks/customers/data_request', handleComplianceWebhook);
    app.post('/api/shopify/webhooks/customers/redact', handleComplianceWebhook);
    app.post('/api/shopify/webhooks/shop/redact', handleComplianceWebhook);
    // Relative URI + application_url=/shopify birleşince oluşan yanlış path (404 önleme)
    app.post('/shopify/api/shopify/webhooks/compliance', handleComplianceWebhook);
    app.post('/shopify/api/shopify/webhooks/customers/data_request', handleComplianceWebhook);
    app.post('/shopify/api/shopify/webhooks/customers/redact', handleComplianceWebhook);
    app.post('/shopify/api/shopify/webhooks/shop/redact', handleComplianceWebhook);
    app.post('/webhooks', handleComplianceWebhook);
    app.post('/webhooks/compliance', handleComplianceWebhook);

    app.get('/api/shopify/health', (_req, res) => {
        res.json({
            ok: true,
            channel_configured: Boolean(secret),
            free_download: freeDownload,
            billing_stub: billingStub,
            billing_test: billingTest,
            billing_enabled: billingEnabled && !billingStub,
            default_price_cents: DEFAULT_PRICE_CENTS,
            design: { light_brand: true, full_editor: true },
            app_bridge: { api_key_configured: Boolean(shopifyApiKey), session_ready: sessionReady, require_session: requireSession },
            compliance_webhooks: {
                uri: `${siteOrigin}/api/shopify/webhooks/compliance`,
                topics: ['customers/data_request', 'customers/redact', 'shop/redact'],
            },
        });
    });

    /**
     * Gömülü Shopify app UI — tarayıcı secret görmez.
     * Same-origin /api/shopify/ui/* ; opsiyonel App Bridge ID token (JWT) doğrulama.
     */
    const uiShop = (req) => normalizeShop(
        req.shopDomain
        || req.headers['x-shopify-shop']
        || req.query.shop
        || req.body?.shop
    );

    function verifyIdToken(token) {
        const payload = jwt.verify(token, shopifyApiSecret, {
            algorithms: ['HS256'],
            audience: shopifyApiKey,
            // App Bridge bazen nbf’yi birkaç sn geleceğe koyar
            clockTolerance: 60,
        });
        const iss = String(payload.iss || '');
        const dest = String(payload.dest || '');
        const issuerHost = new URL(iss).hostname;
        const destHost = new URL(dest).hostname;
        if (!issuerHost || !destHost || issuerHost !== destHost) {
            const err = new Error('iss/dest uyuşmuyor');
            err.code = 'ISS_DEST';
            throw err;
        }
        return { payload, destHost };
    }

    /**
     * @param {{ required?: boolean }} [opts]
     * required=false: token yok/geçersizse UI yine açılsın (bootstrap / katalog).
     * required=true: satın alma / indirme için zorunlu.
     */
    function shopifyIdToken(opts = {}) {
        const required = opts.required === true || (opts.required !== false && requireSession);
        return (req, res, next) => {
            if (!sessionReady) return next();
            const hdr = String(req.headers.authorization || '');
            const token = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : '';
            if (!token) {
                if (required) {
                    res.setHeader('X-Shopify-Retry-Invalid-Session-Request', '1');
                    return res.status(401).json({ error: 'Shopify oturum token gerekli.' });
                }
                return next();
            }
            try {
                const { payload, destHost } = verifyIdToken(token);
                req.shopifySession = payload;
                req.shopDomain = normalizeShop(destHost) || req.shopDomain;
                return next();
            } catch (e) {
                console.warn('[shopify] idToken verify failed:', e?.name || '', e?.message || e);
                if (required) {
                    res.setHeader('X-Shopify-Retry-Invalid-Session-Request', '1');
                    return res.status(401).json({ error: 'Geçersiz Shopify oturum token.' });
                }
                // Soft: bozuk/eski token bootstrap’ı düşürmesin
                return next();
            }
        };
    }

    // Geriye dönük alias
    const optionalShopifyIdToken = shopifyIdToken({ required: false });

    // Embedded check probe: istemci açılışta Bearer ile buraya vurur (token-exchange yetmez)
    app.get('/api/shopify/ui/session-ping', shopifyIdToken({ required: true }), (req, res) => {
        res.json({
            ok: true,
            shop: uiShop(req) || null,
            session: Boolean(req.shopifySession),
            dest: req.shopifySession?.dest || null,
        });
    });

    // Embedded checks: bootstrap dahil UI isteklerinde session token doğrulansın
    app.get('/api/shopify/ui/bootstrap', shopifyIdToken({ required: requireSession }), async (req, res) => {
        try {
            await ensureCatalog();
        } catch {
            /* katalog seed hata verse de UI açılsın */
        }
        const shop = uiShop(req);
        let shopProfile = null;
        let shopWarning = null;
        if (shop) {
            try {
                const token = await ensureOfflineToken(req, shop);
                shopProfile = await getShopifyShop({ shop, accessToken: token });
            } catch (e) {
                shopWarning = e.message || 'Mağaza bilgisi alınamadı.';
                console.warn('[shopify] shop profile:', shopWarning);
            }
        }
        const needsReinstall = /kurulu değil|not installed/i.test(String(shopWarning || ''));
        res.json({
            ok: true,
            shop,
            shop_profile: shopProfile,
            shop_warning: shopWarning,
            needs_reinstall: needsReinstall,
            install_url: shop ? shopInstallUrl(shop) : null,
            free_download: freeDownload,
            billing_stub: billingStub,
            billing_test: billingTest,
            billing_enabled: billingEnabled && !billingStub,
            default_price_cents: DEFAULT_PRICE_CENTS,
            currency: 'USD',
            website: site,
            api_key: shopifyApiKey || null,
            session_ready: sessionReady,
            require_session: requireSession,
            countries: SHOPIFY_COUNTRY_OPTIONS,
            sectors: listShopifyCatalogSectors(),
            steps: ['intro', 'catalog', 'customize', 'download'],
            how_to: [
                {
                    title: 'Şablon seçin',
                    body: 'Hazır e-fatura / irsaliye tasarımını seçin.',
                },
                {
                    title: 'Siparişle önizleyin',
                    body: 'Mağazanızdaki gerçek sipariş numarasını seçin; fatura o siparişin kalemleri ve tutarlarıyla sağda görünür. Sipariş yoksa örnek veri kullanılır.',
                },
                {
                    title: 'Markanızı uygulayın',
                    body: 'Ünvan, logo, renk ve banka bilgilerinizi ekleyin; isterseniz tam editörde ince ayar yapın.',
                },
                {
                    title: 'XSLT indirin',
                    body: 'Onay / satın alma sonrası dosyayı indirip e-fatura entegratörünüze yükleyin.',
                },
            ],
        });
    });

    app.get('/api/shopify/ui/shop', shopifyIdToken({ required: requireSession }), async (req, res) => {
        const shop = uiShop(req);
        if (!shop) return res.status(400).json({ error: 'shop gerekli.', shop_profile: null });
        try {
            let shopProfile = null;
            try {
                const token = await ensureOfflineToken(req, shop);
                shopProfile = await getShopifyShop({ shop, accessToken: token });
            } catch {
                const token = await ensureOfflineToken(req, shop, { refresh: true });
                shopProfile = await getShopifyShop({ shop, accessToken: token });
            }
            res.json({ shop, shop_profile: shopProfile });
        } catch (e) {
            const warning = humanizeShopifyAuthError(e.message || e, shop);
            res.json({
                shop,
                shop_profile: null,
                warning,
                needs_reinstall: /kurulu değil|not installed/i.test(warning),
                install_url: shopInstallUrl(shop),
            });
        }
    });

    app.post('/api/shopify/ui/patch-xml', shopifyIdToken({ required: requireSession }), async (req, res) => {
        try {
            const shopProfile = await resolveShopProfile(req);
            const supplier = supplierFromRequest(req, shopProfile);
            const xmlIn = String(req.body?.xml || '');
            if (!xmlIn) return res.status(400).json({ error: 'xml gerekli.' });
            const xml = applySupplierToUblXml(xmlIn, supplier);
            res.json({ xml, supplier, shop_profile: shopProfile });
        } catch (e) {
            res.status(500).json({ error: e.message || 'XML güncellenemedi.' });
        }
    });

    async function resolveGalleryId(idParam) {
        const raw = decodeURIComponent(String(idParam || ''));
        if (raw.startsWith('hazir:')) {
            const entry = findShopifyHazirEntry(raw) || findHazirEntry(raw);
            if (!entry) return null;
            return materializeHazirTemplate(db, entry, { priceCents: DEFAULT_PRICE_CENTS });
        }
        return parseId(raw);
    }

    async function listTemplates({ country, moduleId, docType, sector }) {
        await ensureCatalog();
        let sql = catalogSelect;
        const params = [];
        if (country) {
            params.push(country);
            sql += ` AND $${params.length} = ANY (l.countries)`;
        }
        if (moduleId) {
            params.push(moduleId);
            sql += ` AND g.module_id = $${params.length}`;
        }
        if (docType) {
            params.push(docType);
            sql += ` AND g.doc_type_id = $${params.length}`;
        }
        if (sector && (!country || country === 'TR')) {
            params.push(sector);
            sql += ` AND g.sector = $${params.length}`;
        }
        sql += ' ORDER BY g.updated_at DESC';
        const { rows } = await db.pool.query(sql, params);
        let dbItems = rows.map((r) => serializeCatalogItem(r, { website: site }));

        // TR: dosya tabanlı e-Fatura / e-Arşiv / e-İrsaliye — Shopify’da e-ticaret seti
        const wantHazir = !country || country === 'TR';
        if (!wantHazir) return dbItems;

        const ecomSet = new Set(listShopifyCatalogSectors().map((s) => s.id));
        dbItems = dbItems.filter((d) => !d.sector || ecomSet.has(d.sector));

        let hazir = getShopifyHazirIndex();
        if (docType) hazir = hazir.filter((h) => h.doc_type_id === docType);
        if (moduleId) hazir = hazir.filter((h) => h.module_id === moduleId);
        if (sector) hazir = hazir.filter((h) => h.sector === sector);
        const hazirItems = hazir.map((h) => serializeHazirItem(h, {
            website: site,
            priceCents: DEFAULT_PRICE_CENTS,
        }));

        // DB’deki TR listing’leri hazir ile birleştir; aynı isim+modül tekrarını at
        const seen = new Set(hazirItems.map((h) => `${h.module_id}::${h.name}`.toLowerCase()));
        const extra = dbItems.filter((d) => {
            if (country === 'TR' || !country) {
                const key = `${d.module_id}::${d.name}`.toLowerCase();
                if (seen.has(key)) return false;
                seen.add(key);
            }
            return true;
        });
        return [...hazirItems, ...extra];
    }

    const requireUiSession = shopifyIdToken({ required: requireSession });

    app.get('/api/shopify/ui/templates', shopifyIdToken({ required: requireSession }), async (req, res) => {
        try {
            const country = optionalText(req.query.country, 8)?.toUpperCase();
            const moduleId = optionalText(req.query.module_id, 64);
            const docType = optionalText(req.query.doc_type, 32)?.toLowerCase();
            const sector = optionalText(req.query.sector, 64)?.toLowerCase();
            const templates = await listTemplates({ country, moduleId, docType, sector });
            res.json({
                templates,
                shop: uiShop(req),
                country: country || null,
                doc_type: docType || null,
                sector: sector || null,
                countries: SHOPIFY_COUNTRY_OPTIONS,
                sectors: (!country || country === 'TR') ? listShopifyCatalogSectors() : [],
                doc_types: [
                    { id: '', label: 'Tümü' },
                    { id: 'fatura', label: 'e-Fatura' },
                    { id: 'arsiv', label: 'e-Arşiv' },
                    { id: 'irsaliye', label: 'e-İrsaliye' },
                ],
            });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Katalog alınamadı.' });
        }
    });

    app.get('/api/shopify/ui/orders', shopifyIdToken({ required: requireSession }), async (req, res) => {
        const shop = uiShop(req);
        if (!shop) return res.status(400).json({ error: 'shop gerekli.', orders: [] });
        try {
            const token = await ensureOfflineToken(req, shop);
            const orders = await listShopifyOrders({ shop, accessToken: token, first: 50 });
            res.json({
                orders,
                shop,
                default_order_id: orders[0]?.id || null,
                hint: orders.length
                    ? 'Listeden sipariş seçerek faturanın gerçek veriyle nasıl duracağını önizleyin.'
                    : 'Henüz sipariş yok; örnek XML kullanılır.',
            });
        } catch (e) {
            console.warn('[shopify] orders list:', e.message || e);
            res.json({
                orders: [],
                shop,
                warning: e.message || 'Siparişler alınamadı. read_orders yetkisi ve yeniden kurulum gerekebilir.',
            });
        }
    });

    async function resolveShopProfile(req) {
        const shop = uiShop(req);
        if (!shop) return null;
        const tryOnce = async (refresh) => {
            const token = await ensureOfflineToken(req, shop, { refresh });
            return getShopifyShop({ shop, accessToken: token });
        };
        try {
            return await tryOnce(false);
        } catch (e1) {
            try {
                return await tryOnce(true);
            } catch (e2) {
                console.warn('[shopify] shop profile:', e2.message || e1.message || e2);
                return null;
            }
        }
    }

    async function resolvePreviewPayload(req) {
        const raw = decodeURIComponent(String(req.params.id || ''));
        let xslt = '';
        let xml = '';
        let meta = {};
        if (raw.startsWith('hazir:')) {
            const entry = findShopifyHazirEntry(raw) || findHazirEntry(raw);
            const files = loadHazirFiles(entry);
            if (!files?.xslt) return null;
            xslt = files.xslt;
            xml = files.xml || '';
            meta = {
                id: entry.id,
                name: entry.name,
                module_id: entry.module_id,
                doc_type_id: entry.doc_type_id,
            };
        } else {
            const id = parseId(raw);
            if (!id) return null;
            const full = await db.get(
                'SELECT id, name, module_id, doc_type_id, xslt, xml FROM gallery_designs WHERE id = ?',
                [id]
            );
            if (!full?.xslt) return null;
            xslt = full.xslt;
            xml = full.xml || '';
            meta = {
                id: full.id,
                name: full.name,
                module_id: full.module_id,
                doc_type_id: full.doc_type_id,
            };
        }

        const shopProfile = await resolveShopProfile(req);
        const supplier = supplierFromRequest(req, shopProfile);
        meta.shop_profile = shopProfile;

        const orderId = optionalText(req.query.order_id, 200);
        let orderWarning = null;
        if (orderId) {
            const shop = uiShop(req);
            try {
                if (!shop) throw new Error('shop gerekli');
                const token = await ensureOfflineToken(req, shop);
                const order = await getShopifyOrder({ shop, accessToken: token, orderId });
                if (!order) throw new Error('Sipariş bulunamadı');
                xml = orderToUblInvoiceXml(order, supplier);
                meta.order_id = order.id;
                meta.order_name = order.name;
            } catch (e) {
                orderWarning = e.message || 'Sipariş XML üretilemedi; örnek XML kullanıldı.';
                xml = applySupplierToUblXml(xml, supplier);
            }
        } else {
            xml = applySupplierToUblXml(xml, supplier);
        }
        if (!String(xml || '').trim()) {
            // Editör önizlemesi için boş XML olmasın
            xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:ID>SAMPLE-001</cbc:ID>
  <cbc:IssueDate>2024-01-15</cbc:IssueDate>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyName><cbc:Name>ÖRNEK SATICI</cbc:Name></cac:PartyName></cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyName><cbc:Name>ÖRNEK ALICI</cbc:Name></cac:PartyName></cac:Party></cac:AccountingCustomerParty>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="TRY">100.00</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="TRY">100.00</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="TRY">118.00</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="TRY">118.00</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
</Invoice>`;
            xml = applySupplierToUblXml(xml, supplier);
        }
        return { ...meta, xslt, xml, order_warning: orderWarning, supplier };
    }

    app.get('/api/shopify/ui/templates/:id/preview-source', shopifyIdToken({ required: requireSession }), async (req, res) => {
        try {
            const payload = await resolvePreviewPayload(req);
            if (!payload?.xslt) return res.status(404).json({ error: 'Önizleme kaynağı bulunamadı.' });
            return res.json(payload);
        } catch (e) {
            res.status(500).json({ error: e.message || 'Önizleme alınamadı.' });
        }
    });

    /** Tam editör iframe URL’si (hazir şablonları galeriye materialize eder). */
    app.get('/api/shopify/ui/templates/:id/editor-src', shopifyIdToken({ required: requireSession }), async (req, res) => {
        try {
            const raw = decodeURIComponent(String(req.params.id || ''));
            let galleryId = null;
            let moduleId = null;
            if (raw.startsWith('hazir:')) {
                const entry = findShopifyHazirEntry(raw) || findHazirEntry(raw);
                if (!entry) return res.status(404).json({ error: 'Şablon bulunamadı.' });
                galleryId = await materializeHazirTemplate(db, entry, { priceCents: DEFAULT_PRICE_CENTS });
                moduleId = entry.module_id;
            } else {
                galleryId = parseId(raw);
                if (!galleryId) return res.status(400).json({ error: 'Geçersiz şablon id.' });
                const row = await db.get('SELECT module_id FROM gallery_designs WHERE id = ?', [galleryId]);
                moduleId = row?.module_id || null;
            }
            const url = designUrl(site, galleryId, moduleId);
            res.json({ ok: true, url, gallery_id: galleryId });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Editör URL alınamadı.' });
        }
    });

    app.get('/api/shopify/ui/templates/:id', shopifyIdToken({ required: requireSession }), async (req, res) => {
        const raw = decodeURIComponent(String(req.params.id || ''));
        if (raw.startsWith('hazir:')) {
            const entry = findShopifyHazirEntry(raw) || findHazirEntry(raw);
            if (!entry) return res.status(404).json({ error: 'Şablon bulunamadı.' });
            return res.json(serializeHazirItem(entry, { website: site, priceCents: DEFAULT_PRICE_CENTS }));
        }
        const id = parseId(raw);
        if (!id) return res.status(400).json({ error: 'Geçersiz şablon id.' });
        const { rows } = await db.pool.query(`${catalogSelect} AND g.id = $1`, [id]);
        if (!rows[0]) return res.status(404).json({ error: 'Şablon bulunamadı veya yayınlı değil.' });
        res.json(serializeCatalogItem(rows[0], { website: site }));
    });

    app.post('/api/shopify/ui/templates/:id/purchase', requireUiSession, async (req, res) => {
        const id = await resolveGalleryId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Geçersiz şablon id.' });
        const shop = uiShop(req);
        if (!shop) return res.status(400).json({ error: 'Mağaza (shop) gerekli. Shopify içinden açın veya ?shop= ekleyin.' });

        const { rows } = await db.pool.query(`${catalogSelect} AND g.id = $1`, [id]);
        if (!rows[0]) return res.status(404).json({ error: 'Şablon bulunamadı veya yayınlı değil.' });

        const already = await assertEntitledUi(shop, id);
        if (already) {
            return res.json({
                ok: true,
                already_entitled: true,
                shop,
                gallery_id: id,
                download_url: `/api/shopify/ui/templates/${id}/download`,
                design_url: designUrl(site, id, rows[0].module_id),
            });
        }

        // Geliştirme / stub: charge oluşturmadan hak aç
        if (billingStub || freeDownload) {
            const chargeId = cleanText(req.body?.charge_id, 128) || `stub-${Date.now()}`;
            await grantEntitlement(shop, id, chargeId);
            return res.json({
                ok: true,
                stub: true,
                shop,
                gallery_id: id,
                charge_id: chargeId,
                download_url: `/api/shopify/ui/templates/${id}/download`,
                design_url: designUrl(site, id, rows[0].module_id),
            });
        }

        try {
            const accessToken = await ensureOfflineToken(req, shop);
            const amount = ((rows[0].price_cents || DEFAULT_PRICE_CENTS) / 100).toFixed(2);
            const returnUrl = new URL(`${siteOrigin}/shopify/`);
            returnUrl.searchParams.set('shop', shop);
            returnUrl.searchParams.set('billing', 'return');
            returnUrl.searchParams.set('gallery_id', String(id));

            const purchase = await createOneTimePurchase({
                shop,
                accessToken,
                name: `edXdocu: ${rows[0].name || `template-${id}`}`,
                amount,
                currencyCode: 'USD',
                returnUrl: returnUrl.toString(),
                test: billingTest,
            });

            await db.run(
                `INSERT INTO shopify_pending_charges (shop_domain, gallery_id, charge_gid, status, updated_at)
                 VALUES (?, ?, ?, ?, NOW())
                 ON CONFLICT (charge_gid) DO UPDATE SET
                   status = EXCLUDED.status,
                   updated_at = NOW()`,
                [shop, id, purchase.chargeGid, purchase.status || 'PENDING']
            );

            res.json({
                ok: true,
                shop,
                gallery_id: id,
                charge_gid: purchase.chargeGid,
                confirmation_url: purchase.confirmationUrl,
                test: billingTest,
            });
        } catch (e) {
            const msg = e.message || 'Billing başlatılamadı';
            let hint = '';
            if (/App Pricing|Managed Pricing|Shopify App Pricing/i.test(msg)) {
                hint = ' Partner Dashboard → App → Distribution / Pricing → Manual Pricing seçin. Shopify App Pricing tek seferlik ($49/XSLT) charge desteklemez; Manual Pricing + Billing API gerekir.';
            } else if (/custom distribution|distribution/i.test(msg)) {
                hint = ' Custom distribution Billing desteklemez; Public app + App Store listing gerekir.';
            } else if (/billing|charge/i.test(msg)) {
                hint = ' Public app + Manual Pricing (Billing API) gerekir; App Pricing kapalı olmalı.';
            }
            res.status(502).json({ error: msg + hint, billing_required: true });
        }
    });

    function queryParam(req, key) {
        const v = req.query[key];
        if (Array.isArray(v)) return String(v[0] ?? '').trim();
        if (v == null) return '';
        return String(v).trim();
    }

    /** Merchant charge onayından dönüş — ACTIVE ise entitlement */
    app.get('/api/shopify/ui/billing/confirm', requireUiSession, async (req, res) => {
        const shop = uiShop(req);
        // Shopify returnUrl'e sayısal charge_id ekler (GID değil); cleanText kullanma
        const chargeRaw = queryParam(req, 'charge_gid') || queryParam(req, 'charge_id');
        let galleryId = parseId(queryParam(req, 'gallery_id'));
        if (!shop) {
            return res.status(400).json({ error: 'shop gerekli.' });
        }

        try {
            const digits = chargeRaw.replace(/\D/g, '');
            let pending = null;
            if (galleryId) {
                pending = await db.get(
                    `SELECT charge_gid, gallery_id FROM shopify_pending_charges
                      WHERE shop_domain = ? AND gallery_id = ?
                      ORDER BY created_at DESC LIMIT 1`,
                    [shop, galleryId]
                );
            }
            if (!pending && digits) {
                pending = await db.get(
                    `SELECT charge_gid, gallery_id FROM shopify_pending_charges
                      WHERE shop_domain = ? AND (charge_gid = ? OR charge_gid LIKE ?)
                      ORDER BY created_at DESC LIMIT 1`,
                    [shop, normalizeAppPurchaseGid(digits), `%/${digits}`]
                );
                if (pending?.gallery_id) galleryId = parseId(pending.gallery_id) || galleryId;
            }
            if (!galleryId) {
                return res.status(400).json({ error: 'gallery_id gerekli (veya bilinen charge bulunamadı).' });
            }

            let gid = normalizeAppPurchaseGid(pending?.charge_gid || chargeRaw);
            if (!gid) return res.status(404).json({ error: 'Bekleyen charge bulunamadı.' });

            let token = null;
            try {
                token = await ensureOfflineToken(req, shop);
            } catch {
                token = await getShopAccessToken(shop);
            }
            if (!token) return res.status(401).json({ error: 'Mağaza access token yok; uygulamayı yeniden açın.' });

            const status = await getOneTimePurchaseStatus({
                shop,
                accessToken: token,
                chargeGid: chargeRaw || gid,
            });
            const finalGid = status.chargeGid || gid;
            await db.run(
                `UPDATE shopify_pending_charges SET status = ?, updated_at = NOW()
                  WHERE shop_domain = ? AND gallery_id = ?`,
                [status.status, shop, galleryId]
            );

            if (status.status !== 'ACTIVE') {
                return res.status(402).json({
                    error: `Ödeme henüz aktif değil (status=${status.status}).`,
                    status: status.status,
                    charge_gid: finalGid,
                });
            }

            await grantEntitlement(shop, galleryId, finalGid);
            res.json({
                ok: true,
                shop,
                gallery_id: galleryId,
                charge_gid: finalGid,
                status: status.status,
                download_url: `/api/shopify/ui/templates/${galleryId}/download`,
            });
        } catch (e) {
            res.status(502).json({ error: e.message || 'Charge doğrulanamadı.' });
        }
    });

    app.get('/api/shopify/ui/templates/:id/entitled', requireUiSession, async (req, res) => {
        const id = await resolveGalleryId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Geçersiz şablon id.' });
        const shop = uiShop(req);
        const ok = shop ? await assertEntitledUi(shop, id) : false;
        res.json({ entitled: ok, shop, gallery_id: id, free_download: freeDownload });
    });

    app.get('/api/shopify/ui/templates/:id/download', (req, res, next) => {
        const testMode = String(req.query.mode || '').toLowerCase() === 'test';
        return (testMode ? optionalShopifyIdToken : requireUiSession)(req, res, next);
    }, async (req, res) => {
        const testMode = String(req.query.mode || '').toLowerCase() === 'test';
        const id = await resolveGalleryId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Geçersiz şablon id.' });
        req.shopDomain = uiShop(req);
        const { rows } = await db.pool.query(`${catalogSelect} AND g.id = $1`, [id]);
        const row = rows[0];
        if (!row) return res.status(404).json({ error: 'Şablon bulunamadı veya yayınlı değil.' });
        const full = await db.get('SELECT xslt, name FROM gallery_designs WHERE id = ?', [id]);
        if (!full?.xslt) return res.status(404).json({ error: 'XSLT yok.' });
        if (!testMode) {
            const ok = await assertEntitledUi(req.shopDomain, id);
            if (!ok) {
                return res.status(402).json({
                    error: 'Bu şablon için önce testi onaylayıp satın alma adımını tamamlayın.',
                    price_cents: row.price_cents,
                    currency: 'USD',
                });
            }
        }
        let body = flowFooterAnchored(full.xslt);
        if (testMode) body = applyTestWatermark(body);
        const filename = downloadFilename(full.name, id, testMode ? '-test.xslt' : '.xslt');
        res.setHeader('Content-Type', 'application/xslt+xml; charset=utf-8');
        res.setHeader('Content-Disposition', attachmentDisposition(filename));
        res.setHeader('X-Edxdocu-Download-Mode', testMode ? 'test' : 'live');
        res.send(body);
    });

    // Marka önizleme / editör boot: oturum yeterli. Dosya indirme: entitlement şart.
    app.post('/api/shopify/ui/templates/:id/brand', optionalShopifyIdToken, async (req, res) => {
        const id = await resolveGalleryId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Geçersiz şablon id.' });
        req.shopDomain = uiShop(req);
        const { rows } = await db.pool.query(`${catalogSelect} AND g.id = $1`, [id]);
        if (!rows[0]) return res.status(404).json({ error: 'Şablon bulunamadı veya yayınlı değil.' });
        const wantDownload = req.query.download === '1' || !!req.body?.download;
        if (wantDownload) {
            const ok = await assertEntitledUi(req.shopDomain, id);
            if (!ok) return res.status(402).json({ error: 'Bu şablon için önce satın alma adımını tamamlayın.' });
        }

        const full = await db.get('SELECT xslt, name, accent FROM gallery_designs WHERE id = ?', [id]);
        if (!full?.xslt) return res.status(404).json({ error: 'XSLT yok.' });

        const logoUrl = optionalText(req.body?.logo_url, 600_000);
        const companyName = optionalText(req.body?.company_name, 200);
        const accent = optionalText(req.body?.accent, 32);
        const phone = optionalText(req.body?.phone, 64);
        const email = optionalText(req.body?.email, 200);
        const website = optionalText(req.body?.website, 300);
        const address = optionalText(req.body?.address, 300);
        const bankName = optionalText(req.body?.bank_name, 120);
        const iban = optionalText(req.body?.iban, 34);
        const accountName = optionalText(req.body?.account_name, 200);
        if (accent && !HEX_RE.test(accent)) return res.status(400).json({ error: 'accent #RGB veya #RRGGBB olmalı.' });
        if (logoUrl && !isUsableLogoSrc(logoUrl)) {
            return res.status(400).json({ error: 'logo_url http(s) veya data:image/... olmalı.' });
        }

        // Tam editörden gelen XSLT varsa onun üzerine marka uygula (galeri kopyasını ezme)
        const baseXslt = (typeof req.body?.xslt === 'string' && req.body.xslt.trim())
            ? req.body.xslt
            : full.xslt;
        const xslt = applyBrand(baseXslt, {
            logoUrl,
            companyName,
            accent,
            previousAccent: full.accent || '',
            phone,
            email,
            website,
            address,
            bankName,
            iban,
            accountName,
        });
        const filename = downloadFilename(full.name, id, '-branded.xslt');
        if (wantDownload) {
            res.setHeader('Content-Type', 'application/xslt+xml; charset=utf-8');
            res.setHeader('Content-Disposition', attachmentDisposition(filename));
            return res.send(xslt);
        }
        // Önizleme/editör: hak yoksa TEST filigranı — JSON ile ücretsiz temiz indirme engeli
        const entitled = await assertEntitledUi(req.shopDomain, id);
        const outXslt = entitled ? xslt : applyTestWatermark(xslt);
        res.json({
            id,
            name: full.name,
            filename,
            xslt: outXslt,
            watermarked: !entitled,
            design_url: designUrl(site, id, rows[0].module_id),
        });
    });

    /**
     * Tam editör / özelleştirme çıktısını indir.
     * Body: { xslt, mode?: 'test'|'live', brand?: { logo_url, accent, ... } }
     */
    app.post('/api/shopify/ui/templates/:id/export', (req, res, next) => {
        const testMode = String(req.body?.mode || req.query.mode || '').toLowerCase() === 'test';
        return (testMode ? optionalShopifyIdToken : requireUiSession)(req, res, next);
    }, async (req, res) => {
        try {
            const testMode = String(req.body?.mode || req.query.mode || '').toLowerCase() === 'test';
            const id = await resolveGalleryId(req.params.id);
            if (!id) return res.status(400).json({ error: 'Geçersiz şablon id.' });
            req.shopDomain = uiShop(req);
            const { rows } = await db.pool.query(`${catalogSelect} AND g.id = $1`, [id]);
            const row = rows[0];
            if (!row) return res.status(404).json({ error: 'Şablon bulunamadı veya yayınlı değil.' });
            if (!testMode) {
                const ok = await assertEntitledUi(req.shopDomain, id);
                if (!ok) {
                    return res.status(402).json({
                        error: 'Bu şablon için önce testi onaylayıp satın alma adımını tamamlayın.',
                        price_cents: row.price_cents,
                        currency: 'USD',
                    });
                }
            }
            let xslt = typeof req.body?.xslt === 'string' ? req.body.xslt : '';
            if (!xslt.trim()) {
                const full = await db.get('SELECT xslt FROM gallery_designs WHERE id = ?', [id]);
                xslt = full?.xslt || '';
            }
            if (!xslt.trim()) return res.status(400).json({ error: 'XSLT boş.' });

            const brand = req.body?.brand && typeof req.body.brand === 'object' ? req.body.brand : null;
            if (brand) {
                const accent = optionalText(brand.accent, 32);
                const logoUrl = optionalText(brand.logo_url, 600_000);
                if (accent && !HEX_RE.test(accent)) {
                    return res.status(400).json({ error: 'accent #RGB veya #RRGGBB olmalı.' });
                }
                if (logoUrl && !isUsableLogoSrc(logoUrl)) {
                    return res.status(400).json({ error: 'logo_url http(s) veya data:image/... olmalı.' });
                }
                const meta = await db.get('SELECT accent FROM gallery_designs WHERE id = ?', [id]);
                xslt = applyBrand(xslt, {
                    logoUrl,
                    companyName: optionalText(brand.company_name, 200),
                    accent,
                    previousAccent: meta?.accent || '',
                    phone: optionalText(brand.phone, 64),
                    email: optionalText(brand.email, 200),
                    website: optionalText(brand.website, 300),
                    address: optionalText(brand.address, 300),
                    bankName: optionalText(brand.bank_name, 120),
                    iban: optionalText(brand.iban, 34),
                    accountName: optionalText(brand.account_name, 200),
                });
            }
            xslt = flowFooterAnchored(xslt);
            if (testMode) xslt = applyTestWatermark(xslt);
            const filename = downloadFilename(row.name, id, testMode ? '-edited-test.xslt' : '-edited.xslt');
            if (req.body?.download === false) {
                return res.json({ ok: true, filename, xslt, mode: testMode ? 'test' : 'live' });
            }
            res.setHeader('Content-Type', 'application/xslt+xml; charset=utf-8');
            res.setHeader('Content-Disposition', attachmentDisposition(filename));
            res.setHeader('X-Edxdocu-Download-Mode', testMode ? 'test' : 'live');
            res.send(xslt);
        } catch (e) {
            res.status(500).json({ error: e.message || 'Dışa aktarma başarısız.' });
        }
    });

    async function assertEntitledUi(shopDomain, galleryId) {
        if (freeDownload) return true;
        if (!shopDomain) return false;
        const row = await db.get(
            'SELECT id FROM shopify_entitlements WHERE shop_domain = ? AND gallery_id = ?',
            [shopDomain, galleryId]
        );
        return Boolean(row);
    }

    /** Katalog — yayınlanmış Shopify listing'ler */
    app.get('/api/shopify/templates', channel, async (req, res) => {
        const country = optionalText(req.query.country, 8)?.toUpperCase();
        const moduleId = optionalText(req.query.module_id, 64);
        let sql = catalogSelect;
        const params = [];
        if (country) {
            params.push(country);
            sql += ` AND $${params.length} = ANY (l.countries)`;
        }
        if (moduleId) {
            params.push(moduleId);
            sql += ` AND g.module_id = $${params.length}`;
        }
        sql += ' ORDER BY g.updated_at DESC';
        const { rows } = await db.pool.query(sql, params);
        res.json({
            templates: rows.map((r) => serializeCatalogItem(r, { website: site })),
            shop: req.shopDomain || null,
        });
    });

    app.get('/api/shopify/templates/:id', channel, async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Geçersiz şablon id.' });
        const { rows } = await db.pool.query(`${catalogSelect} AND g.id = $1`, [id]);
        const row = rows[0];
        if (!row) return res.status(404).json({ error: 'Şablon bulunamadı veya yayınlı değil.' });
        res.json(serializeCatalogItem(row, { website: site }));
    });

    async function assertEntitled(shopDomain, galleryId) {
        if (freeDownload) return true;
        if (!shopDomain) return false;
        const row = await db.get(
            'SELECT id FROM shopify_entitlements WHERE shop_domain = ? AND gallery_id = ?',
            [shopDomain, galleryId]
        );
        return Boolean(row);
    }

    /** Ham XSLT indir */
    app.get('/api/shopify/templates/:id/download', channel, async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Geçersiz şablon id.' });
        const { rows } = await db.pool.query(
            `${catalogSelect} AND g.id = $1`,
            [id]
        );
        const row = rows[0];
        if (!row) return res.status(404).json({ error: 'Şablon bulunamadı veya yayınlı değil.' });

        const full = await db.get('SELECT xslt, name FROM gallery_designs WHERE id = ?', [id]);
        if (!full?.xslt) return res.status(404).json({ error: 'XSLT yok.' });

        const ok = await assertEntitled(req.shopDomain, id);
        if (!ok) {
            return res.status(402).json({
                error: 'Bu şablon için satın alma gerekli.',
                price_cents: row.price_cents,
                currency: 'USD',
                purchase_hint: 'POST /api/shopify/templates/:id/purchase (Shopify Billing charge_id ile)',
            });
        }

        const filename = downloadFilename(full.name, id, '.xslt');
        res.setHeader('Content-Type', 'application/xslt+xml; charset=utf-8');
        res.setHeader('Content-Disposition', attachmentDisposition(filename));
        res.send(flowFooterAnchored(full.xslt));
    });

    /** Hafif marka → XSLT (Shopify admin içinde logo/renk) */
    app.post('/api/shopify/templates/:id/brand', channel, async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Geçersiz şablon id.' });
        const { rows } = await db.pool.query(`${catalogSelect} AND g.id = $1`, [id]);
        if (!rows[0]) return res.status(404).json({ error: 'Şablon bulunamadı veya yayınlı değil.' });

        const ok = await assertEntitled(req.shopDomain, id);
        if (!ok) return res.status(402).json({ error: 'Bu şablon için satın alma gerekli.' });

        const full = await db.get('SELECT xslt, name, accent FROM gallery_designs WHERE id = ?', [id]);
        if (!full?.xslt) return res.status(404).json({ error: 'XSLT yok.' });

        const logoUrl = optionalText(req.body?.logo_url, 600_000);
        const companyName = optionalText(req.body?.company_name, 200);
        const accent = optionalText(req.body?.accent, 32);
        if (accent && !HEX_RE.test(accent)) return res.status(400).json({ error: 'accent #RGB veya #RRGGBB olmalı.' });
        if (logoUrl && !isUsableLogoSrc(logoUrl)) {
            return res.status(400).json({ error: 'logo_url http(s) veya data:image/... olmalı.' });
        }

        const xslt = applyBrand(full.xslt, {
            logoUrl,
            companyName,
            accent,
            previousAccent: full.accent || '',
            phone: optionalText(req.body?.phone, 64),
            email: optionalText(req.body?.email, 200),
            website: optionalText(req.body?.website, 300),
            address: optionalText(req.body?.address, 300),
            bankName: optionalText(req.body?.bank_name, 120),
            iban: optionalText(req.body?.iban, 34),
            accountName: optionalText(req.body?.account_name, 200),
        });
        const filename = downloadFilename(full.name, id, '-branded.xslt');
        if (req.query.download === '1' || req.body?.download) {
            res.setHeader('Content-Type', 'application/xslt+xml; charset=utf-8');
            res.setHeader('Content-Disposition', attachmentDisposition(filename));
            return res.send(xslt);
        }
        res.json({
            id,
            name: full.name,
            filename,
            xslt,
            design_url: designUrl(site, id, rows[0].module_id),
        });
    });

    /**
     * Satın alma kaydı (Shopify Billing charge onayından sonra app backend çağırır).
     * Gerçek Billing API Shopify app tarafında; burada entitlement açılır.
     */
    app.post('/api/shopify/templates/:id/purchase', channel, async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Geçersiz şablon id.' });
        const shop = req.shopDomain || normalizeShop(req.body?.shop);
        if (!shop) return res.status(400).json({ error: 'X-Shopify-Shop veya body.shop gerekli.' });

        const { rows } = await db.pool.query(`${catalogSelect} AND g.id = $1`, [id]);
        if (!rows[0]) return res.status(404).json({ error: 'Şablon bulunamadı veya yayınlı değil.' });

        const chargeId = cleanText(req.body?.charge_id, 128) || `manual-${Date.now()}`;
        await db.run(
            `INSERT INTO shopify_shops (shop_domain, updated_at) VALUES (?, NOW())
             ON CONFLICT (shop_domain) DO UPDATE SET updated_at = NOW()`,
            [shop]
        );
        await db.run(
            `INSERT INTO shopify_entitlements (shop_domain, gallery_id, charge_id)
             VALUES (?, ?, ?)
             ON CONFLICT (shop_domain, gallery_id) DO UPDATE SET charge_id = EXCLUDED.charge_id`,
            [shop, id, chargeId]
        );
        res.json({
            ok: true,
            shop,
            gallery_id: id,
            charge_id: chargeId,
            download_url: `/api/shopify/templates/${id}/download`,
            design_url: designUrl(site, id, rows[0].module_id),
        });
    });

    /** Admin: galeri tasarımını Shopify kataloğuna yayınla */
    app.post('/api/admin/shopify/templates/:id/publish', requireAdmin, async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Geçersiz id.' });
        const g = await db.get('SELECT id, published FROM gallery_designs WHERE id = ?', [id]);
        if (!g) return res.status(404).json({ error: 'Galeri tasarımı yok.' });

        const price = Number(req.body?.price_cents);
        const priceCents = Number.isFinite(price) && price >= 0 ? Math.round(price) : DEFAULT_PRICE_CENTS;
        let countries = req.body?.countries;
        if (!Array.isArray(countries) || !countries.length) countries = ['TR'];
        countries = countries.map((c) => String(c).toUpperCase().slice(0, 8)).filter(Boolean);

        if (!g.published) {
            await db.run('UPDATE gallery_designs SET published = TRUE, updated_at = NOW() WHERE id = ?', [id]);
        }
        const row = await db.get(
            `INSERT INTO shopify_listings (gallery_id, price_cents, countries, active, updated_at)
             VALUES (?, ?, ?::text[], TRUE, NOW())
             ON CONFLICT (gallery_id) DO UPDATE
               SET price_cents = EXCLUDED.price_cents,
                   countries = EXCLUDED.countries,
                   active = TRUE,
                   updated_at = NOW()
             RETURNING *`,
            [id, priceCents, countries]
        );
        res.json({
            ok: true,
            listing: {
                gallery_id: row.gallery_id,
                price_cents: row.price_cents,
                countries: row.countries,
                active: row.active,
                design_url: designUrl(site, id, null),
            },
        });
    });

    app.post('/api/admin/shopify/templates/:id/unpublish', requireAdmin, async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Geçersiz id.' });
        const result = await db.run(
            'UPDATE shopify_listings SET active = FALSE, updated_at = NOW() WHERE gallery_id = ?',
            [id]
        );
        if (!result?.changes) return res.status(404).json({ error: 'Listing yok.' });
        res.json({ ok: true });
    });

    app.get('/api/admin/shopify/templates', requireAdmin, async (_req, res) => {
        const { rows } = await db.pool.query(`
            SELECT g.id, g.name, g.published, g.module_id, g.doc_type_id,
                   l.price_cents, l.countries, l.active, l.updated_at
              FROM shopify_listings l
              JOIN gallery_designs g ON g.id = l.gallery_id
             ORDER BY l.updated_at DESC
        `);
        res.json(rows);
    });

    /** HMAC doğrulama yardımcı (ileride OAuth callback) */
    app.post('/api/shopify/verify-hmac', channel, (req, res) => {
        const message = String(req.body?.message || '');
        const digest = String(req.body?.digest || '');
        if (!message || !digest || !secret) return res.status(400).json({ ok: false });
        const calc = createHmac('sha256', secret).update(message).digest('hex');
        const ok = calc.length === digest.length && timingSafeEqual(Buffer.from(calc), Buffer.from(digest));
        res.json({ ok });
    });
}
