const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
// VITE_API_URL is injected at build time. Falls back to:
//   - localhost dev (Vite proxy or direct): http://localhost:3002/api
//   - prod static deploy (GitHub Pages):      /api  (assumes reverse proxy)
export const API_URL =
    (import.meta.env.VITE_API_URL as string | undefined)
    || (isLocal ? 'http://localhost:3002/api' : '/api');

/** API ile aynı sunucudaki WebSocket adresi (…/api → …/ws). */
export const wsUrl = (token: string) => {
    const base = new URL(API_URL, window.location.href);
    base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    base.pathname = base.pathname.replace(/\/api\/?$/, '') + '/ws';
    base.search = `?token=${encodeURIComponent(token)}`;
    return base.toString();
};

// Session storage is used instead of localStorage for auth tokens to limit
// the XSS attack surface: tokens are cleared when the browser tab closes.
const TOKEN_STORAGE = (() => {
    try {
        if (typeof window !== 'undefined' && window.sessionStorage) return window.sessionStorage;
    } catch { /* SSR safety */ }
    // Fallback for environments without sessionStorage (tests, sandboxed iframes)
    const mem: Record<string, string> = {};
    return {
        getItem: (k: string) => mem[k] ?? null,
        setItem: (k: string, v: string) => { mem[k] = v; },
        removeItem: (k: string) => { delete mem[k]; },
    } as Storage;
})();

const IS_DEV = import.meta.env.DEV;

export interface SavedDesign {
    id: number;
    name: string;
    module_id: string;
    xslt_content: string | null;
    xml_content: string | null;
    design_key: string | null;
    license_tax_id?: string | null;
    paid: boolean;
    paid_at: string | null;
    status: string;
    download_count: number;
    created_at: string;
    updated_at: string;
    /** Bu tarihten sonra tasarım hesaptan silinir (server/design-retention.js). */
    expires_at?: string | null;
}

/** server/index.js embedDesignKey ile aynı biçim. İki nokta sonrası boşluk da kabul edilir. */
export const DESIGN_KEY_RE = /edesign-key:\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
export const designKeyOf = (xslt: string | null | undefined) => xslt?.match(DESIGN_KEY_RE)?.[1] ?? null;
/** Dosyada onay anahtarı veya lisans kilidi yorumu var mı (boşluklu biçimler dahil). */
export const looksApprovedXslt = (xslt: string | null | undefined) =>
    !!xslt && (/edesign-key\s*:/i.test(xslt) || /Onaylanm[ıi][şs]\s+tasar[ıi]m/i.test(xslt));
/** Onay yorumunu kaldırır; dosya yeniden düzenlenebilir taslak olarak açılabilir. */
export const stripDesignKey = (xslt: string) =>
    xslt
        .replace(/^(?:\uFEFF|\u00EF\u00BB\u00BF)+/, '')
        .replace(/<!--\s*edesign-key:[^>]*?-->[ \t]*\r?\n?/gi, '')
        .replace(/<!--[^\n>]*Onaylanm[ıi][şs]\s+tasar[ıi]m[^\n>]*-->[ \t]*\r?\n?/gi, '');
const embedDesignKey = (xslt: string, key: string) => {
    const clean = stripDesignKey(xslt);
    const comment = `<!-- edesign-key:${key} | Onaylanmis tasarim. Tasarimcida tekrar duzenlenemez. Tasarimlar olusturulduktan 7 gun sonra hesaptan silinir; bu dosyayi saklayin. -->\n`;
    const decl = clean.match(/^\uFEFF?\s*<\?xml[^?]*\?>[ \t]*\r?\n?/);
    return decl ? clean.slice(0, decl[0].length) + comment + clean.slice(decl[0].length) : comment + clean;
};

// --- DEV-ONLY MOCK DATABASE ---
// Only seeded when running the Vite dev server. In production builds the
// mock layer is entirely disabled — the client only talks to the real API.
const INITIAL_USERS = IS_DEV ? [
    {
        username: 'sarp@yilmaz.com',
        password: '123456',
        full_name: 'Sarp Yılmaz',
        company_name: 'Super Admin (DEV)',
        role: 'admin',
        credits: 999999,
        token: 'admin-token-dev-only',
        phone: '555-000-0000'
    },
    {
        username: 'demo',
        password: '123',
        full_name: 'Demo Kullanıcı',
        company_name: 'Demo Ltd.',
        role: 'user',
        credits: 5,
        token: 'demo-token-dev-only',
        phone: '555-123-4567'
    }
] : [];

// Mock DB accessors — no-op when not in dev mode.
const getUsers = () => {
    if (!IS_DEV) return [];
    const stored = localStorage.getItem('mock_users_db');
    if (!stored) {
        localStorage.setItem('mock_users_db', JSON.stringify(INITIAL_USERS));
        return INITIAL_USERS;
    }
    return JSON.parse(stored);
};

const saveUsers = (users: any[]) => {
    if (!IS_DEV) return;
    localStorage.setItem('mock_users_db', JSON.stringify(users));
};

const findUserByToken = (token: string) => {
    const users = getUsers();
    return users.find((u: any) => u.token === token);
};

const findUserByCreds = (username: string, password: string) => {
    const users = getUsers();
    return users.find((u: any) => u.username === username && u.password === password);
};

export const api = {
    getToken: () => TOKEN_STORAGE.getItem('token'),
    setToken: (token: string) => TOKEN_STORAGE.setItem('token', token),
    logout: () => TOKEN_STORAGE.removeItem('token'),

    // Generic Request Handler with Mock Fallback
    async request(endpoint: string, options: RequestInit = {}) {
        const token = this.getToken();
        const headers = {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
            ...options.headers
        };

        let res: Response;
        try {
            // Dev'de backend yoksa mock'a hızlı düşmek için kısa zaman aşımı.
            const controller = new AbortController();
            const id = setTimeout(() => controller.abort(), IS_DEV ? 800 : 60000);
            res = await fetch(`${API_URL}${endpoint}`, {
                ...options,
                headers,
                signal: controller.signal
            });
            clearTimeout(id);
        } catch {
            res = null as unknown as Response;
        }

        if (res) {
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw Object.assign(new Error(data.error || `İstek başarısız (${res.status})`), {
                    status: res.status,
                    paymentRequired: !!data.paymentRequired,
                    verificationRequired: !!data.verificationRequired,
                    deployment: data.deployment,
                });
            }
            return data;
        }

        {
            // Production builds must never fall back to a local mock database.
            // The fallback below is only useful for offline dev work.
            if (!IS_DEV) {
                throw new Error(`Sunucuya ulaşılamadı (${endpoint}). Lütfen daha sonra tekrar deneyin.`);
            }

            console.warn(`⚠️ API Unreachable (${endpoint}). Using DEV-only mock logic.`);

            // Parse body if it exists
            const body = options.body ? JSON.parse(options.body as string) : {};

            // --- STRICT MOCK LOGIC (DEV ONLY) ---

            // 1. LOGIN
            if (endpoint === '/auth/login') {
                const user = findUserByCreds(body.username, body.password);
                if (user) {
                    return { token: user.token, role: user.role, full_name: user.full_name };
                }
                throw new Error('Kullanıcı adı veya şifre hatalı!');
            }

            // 2. REGISTER
            if (endpoint === '/auth/register') {
                const users = getUsers();
                if (users.find((u: any) => u.username === body.username)) {
                    throw new Error('Bu kullanıcı adı zaten alınmış.');
                }
                const newUser = {
                    username: body.username,
                    password: body.password,
                    full_name: body.full_name,
                    company_name: body.company_name,
                    role: 'user',
                    credits: 1, // Starter credits
                    token: 'token_' + Date.now(),
                    phone: body.phone_number
                };
                users.push(newUser);
                saveUsers(users);
                return { token: newUser.token, role: newUser.role, full_name: newUser.full_name };
            }

            // 3. GET ME (Validates Token)
            if (endpoint === '/me') {
                const user = findUserByToken(token || '');
                if (user) {
                    return {
                        full_name: user.full_name,
                        role: user.role,
                        credits: user.credits,
                        company_name: user.company_name,
                        username: user.username,
                        email: user.username,
                        phone_number: user.phone,
                        support_allowed: user.role === 'admin' || user.credits > 0
                    };
                }
                throw new Error('Oturum süresi doldu, lütfen tekrar giriş yapın.');
            }

            // 4. CONSUME CREDIT
            if (endpoint.includes('/design/consume-credit')) {
                const users = getUsers();
                const userIndex = users.findIndex((u: any) => u.token === token);

                if (userIndex === -1) throw new Error('Oturum geçersiz.');

                if (users[userIndex].credits > 0) {
                    users[userIndex].credits--;
                    saveUsers(users);
                    return { success: true, credits: users[userIndex].credits };
                } else {
                    throw new Error('Yetersiz kredi! Lütfen kredi yükleyin.');
                }
            }

            // 5. ADD CREDITS (Mock Payment)
            if (endpoint.includes('/payment/mock')) {
                const users = getUsers();
                const userIndex = users.findIndex((u: any) => u.token === token);
                if (userIndex > -1) {
                    const amount = typeof body.amount === 'number' ? body.amount : 100;
                    users[userIndex].credits += amount;
                    saveUsers(users);
                    return { success: true, credits: users[userIndex].credits };
                }
            }

            // Admin Add Credits
            if (endpoint === '/admin/add-credits') {
                const users = getUsers();
                // Only admin can do this realistically, but simplified here
                const admin = findUserByToken(token || '');
                if (admin && admin.role === 'admin') {
                    // Add to self for demo
                    const idx = users.findIndex((u: any) => u.username === admin.username);
                    users[idx].credits += 1000;
                    saveUsers(users);
                    return { success: true };
                }
            }

            return { success: true };
        }
    },

    // Convenience Wrappers
    login: (username: string, password: string, lang?: string) => {
        return api.request('/auth/login', {
            method: 'POST',
            body: JSON.stringify({ username, password, lang })
        });
    },

    /** Onay gerekiyorsa `{ verificationRequired, email }`, gerekmiyorsa `{ token }` döner. */
    register: (details: any) => api.request('/auth/register', {
        method: 'POST',
        body: JSON.stringify(details)
    }),

    verifyEmail: (username: string, code: string): Promise<{ token: string }> => api.request('/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ username, code }),
    }),

    resendVerificationCode: (username: string, lang?: string): Promise<{ sent: boolean; retryAfter?: number }> =>
        api.request('/auth/resend-code', {
            method: 'POST',
            body: JSON.stringify({ username, lang }),
        }),

    /** Şifre sıfırlama kodu ister; hesap yoksa da sunucu aynı yanıtı verir. */
    forgotPassword: (username: string, lang?: string): Promise<{ sent: boolean; retryAfter?: number }> =>
        api.request('/auth/forgot-password', {
            method: 'POST',
            body: JSON.stringify({ username, lang }),
        }),

    /** Sıfırlama koduyla yeni şifre belirler; başarılıysa `{ token }` döner. */
    resetPassword: (username: string, code: string, newPassword: string): Promise<{ token: string }> =>
        api.request('/auth/reset-password', {
            method: 'POST',
            body: JSON.stringify({ username, code, new_password: newPassword }),
        }),

    /** Sunucuda Google istemci kimliği tanımlıysa döner; değilse Google ile giriş kapalıdır. */
    googleClientId: async (): Promise<string | null> => {
        try {
            const r = await api.request('/auth/google/config');
            return typeof r?.clientId === 'string' && r.clientId ? r.clientId : null;
        } catch {
            return null;
        }
    },

    googleLogin: (credential: string): Promise<{ token: string; created: boolean }> => api.request('/auth/google', {
        method: 'POST',
        body: JSON.stringify({ credential }),
    }),

    getMe: async () => {
        return api.request('/me');
    },

    consumeCredit: () => api.request('/design/consume-credit', { method: 'POST' }),

    addCredits: (amount: number) => api.request('/payment/mock', {
        method: 'POST',
        body: JSON.stringify({ amount })
    }),

    makeMeRich: () => api.request('/admin/add-credits', { method: 'POST' }),

    // --- DESIGN PERSISTENCE (Sprint 1, 2026-10-02) ---
    // Kullanici tasarimlarini DB'de saklama. DesignerApp'ten cagrilir.
    // DEV modda localStorage fallback (mock), PROD modda backend.
    listDesigns: async () => {
        if (!IS_DEV) return api.request('/designs');
        // DEV mock — localStorage
        const designs = JSON.parse(localStorage.getItem('mock_designs') || '[]');
        return { designs };
    },

    getDesign: async (id: number) => {
        if (!IS_DEV) return api.request(`/designs/${id}`);
        const designs = JSON.parse(localStorage.getItem('mock_designs') || '[]');
        const found = designs.find((d: any) => d.id === id);
        if (!found) throw new Error('Tasarim bulunamadi.');
        return { design: found };
    },

    saveDesign: async (design: {
        name: string;
        module_id: string;
        xslt_content?: string;
        xml_content?: string;
        custom_content?: string;
        theme_color?: string;
        sections?: any;
        status?: string;
    }) => {
        if (!IS_DEV) return api.request('/designs', {
            method: 'POST',
            body: JSON.stringify(design),
        });
        // DEV mock
        const designs = JSON.parse(localStorage.getItem('mock_designs') || '[]');
        const user = await api.getMe().catch(() => ({ username: 'demo' }));
        const id = Date.now();
        const created = {
            id,
            user_id: user.id || 0,
            username: user.username,
            ...design,
            status: design.status || 'draft',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        };
        designs.unshift(created);
        localStorage.setItem('mock_designs', JSON.stringify(designs));
        return { success: true, design: created };
    },

    /**
     * Onay: 1 tasarım hakkı düşer, dönen xslt_content tasarım anahtarını içerir.
     * Onaylı tasarımda gönderilen içerik yok sayılır, saklanan dosya ücretsiz döner.
     */
    exportDesign: async (payload: {
        design_id?: number;
        design_key?: string;
        name: string;
        module_id: string;
        xslt_content: string;
        xml_content?: string;
        license_tax_id?: string;
    }): Promise<{ success: boolean; charged: boolean; credits: number; design: SavedDesign }> => {
        if (!IS_DEV) return api.request('/designs/export', { method: 'POST', body: JSON.stringify(payload) });
        const designs: SavedDesign[] = JSON.parse(localStorage.getItem('mock_designs') || '[]');
        const keyInFile = payload.xslt_content.match(DESIGN_KEY_RE)?.[1];
        const existing = designs.find(d => (payload.design_id && d.id === payload.design_id)
            || (payload.design_key && d.design_key === payload.design_key)
            || (keyInFile && d.design_key === keyInFile));
        const users = getUsers();
        const user = users.find((u: any) => u.token === api.getToken());
        if (!user) throw new Error('Oturum geçersiz.');
        if (existing?.paid) {
            const again = { ...existing, download_count: existing.download_count + 1, updated_at: new Date().toISOString() };
            localStorage.setItem('mock_designs', JSON.stringify([again, ...designs.filter(d => d.id !== again.id)]));
            return { success: true, charged: false, credits: user.credits, design: again };
        }
        const { applyLicenseLock, hasLicenseLock, isValidLicenseId, normalizeLicenseId, stripLicenseLock, withIssuerTaxId } = await import('../shared/license-lock.js');
        const taxId = normalizeLicenseId(payload.license_tax_id);
        if (!isValidLicenseId(taxId)) throw new Error('Tasarımın kullanılacağı geçerli bir VKN (10 hane), TCKN (11 hane), ülke önekli KDV numarası (ör. IE1234567T) ya da ulusal vergi numarası (ör. US123456789, RU7701234567, GSTIN, USCC, CNPJ) girin.');
        const unlocked = hasLicenseLock(payload.xslt_content) ? stripLicenseLock(payload.xslt_content) : payload.xslt_content;
        if (hasLicenseLock(unlocked)) throw new Error('Bu dosyadaki eski lisans kilidi temizlenemedi; destek ile iletişime geçin.');
        const locked = applyLicenseLock(unlocked, taxId);
        const baseXml = payload.xml_content ?? existing?.xml_content ?? null;
        let charged = false;
        if (user.role !== 'admin') {
            if (user.credits <= 0) {
                throw Object.assign(new Error('Tasarımı indirmek için tasarım hakkınız kalmadı.'), { status: 402, paymentRequired: true });
            }
            user.credits -= 1;
            saveUsers(users);
            charged = true;
        }
        const key = existing?.design_key || crypto.randomUUID();
        const now = new Date().toISOString();
        const design: SavedDesign = {
            ...(existing ?? { id: Date.now(), created_at: now, download_count: 0, expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString() }),
            name: payload.name,
            module_id: payload.module_id,
            xslt_content: embedDesignKey(locked, key),
            xml_content: baseXml ? withIssuerTaxId(baseXml, taxId) : null,
            design_key: key,
            license_tax_id: taxId,
            paid: true,
            paid_at: existing?.paid_at ?? now,
            status: 'downloaded',
            download_count: (existing?.download_count ?? 0) + 1,
            updated_at: now,
        } as SavedDesign;
        localStorage.setItem('mock_designs', JSON.stringify([design, ...designs.filter(d => d.id !== design.id)]));
        return { success: true, charged, credits: user.credits, design };
    },

    /** Yüklenen dosyadaki anahtarın kullanıcıya ait tasarımı; yoksa null. */
    getDesignByKey: async (key: string): Promise<SavedDesign | null> => {
        if (!IS_DEV) {
            try {
                return (await api.request(`/designs/by-key/${encodeURIComponent(key)}`)).design ?? null;
            } catch (e) {
                if ((e as { status?: number }).status === 404) return null;
                throw e;
            }
        }
        const designs: SavedDesign[] = JSON.parse(localStorage.getItem('mock_designs') || '[]');
        return designs.find(d => d.design_key === key) ?? null;
    },

    updateDesign: async (id: number, patch: Partial<{
        name: string;
        xml_content: string;
        xslt_content: string;
        custom_content: string;
        theme_color: string;
        sections: any;
        status: string;
    }>) => {
        if (!IS_DEV) return api.request(`/designs/${id}`, {
            method: 'PUT',
            body: JSON.stringify(patch),
        });
        // DEV mock
        const designs = JSON.parse(localStorage.getItem('mock_designs') || '[]');
        const idx = designs.findIndex((d: any) => d.id === id);
        if (idx === -1) throw new Error('Tasarim bulunamadi.');
        if (designs[idx].paid && (patch.xslt_content !== undefined || patch.xml_content !== undefined)) {
            throw Object.assign(new Error('Onaylanmış (satın alınmış) tasarım düzenlenemez; yalnızca indirilebilir.'), { status: 403 });
        }
        designs[idx] = { ...designs[idx], ...patch, updated_at: new Date().toISOString() };
        localStorage.setItem('mock_designs', JSON.stringify(designs));
        return { success: true, design: designs[idx] };
    },

    deleteDesign: async (id: number) => {
        if (!IS_DEV) return api.request(`/designs/${id}`, { method: 'DELETE' });
        // DEV mock
        const designs = JSON.parse(localStorage.getItem('mock_designs') || '[]');
        const filtered = designs.filter((d: any) => d.id !== id);
        localStorage.setItem('mock_designs', JSON.stringify(filtered));
        return { success: true, message: 'Tasarim silindi.' };
    },

    // --- PAYTR (iFrame API) ---
    /** Paket için PayTR ödeme jetonu alır; ödeme formu dönen iframeUrl ile açılır. */
    paymentBilling: (): Promise<{ billing: { partyType: 'company' | 'sole'; title: string; taxId: string; taxOffice: string; city: string; address: string } | null }> =>
        api.request('/payment/billing'),
    paytrCheckout: (
        plan: 'one' | 'basic' | 'pro',
        billing: { partyType: 'company' | 'sole'; title: string; taxId: string; taxOffice: string; city: string; address: string },
        currency: 'TRY' | 'EUR' | 'GBP' = 'TRY',
        discountCode?: string,
    ): Promise<{ merchantOid: string; iframeUrl: string; testMode: boolean }> =>
        api.request('/payment/paytr/checkout', {
            method: 'POST',
            body: JSON.stringify({
                plan, billing, currency,
                discountCode: discountCode || undefined,
                returnUrl: window.location.origin + window.location.pathname,
            }),
        }),
    discountCheck: (
        code: string,
        plan: 'one' | 'basic' | 'pro',
        currency: 'TRY' | 'EUR' | 'GBP' = 'TRY',
    ): Promise<{ code: string; percent: number; currency: string; originalAmount: number; amount: number }> =>
        api.request('/payment/discount/check', {
            method: 'POST',
            body: JSON.stringify({ code, plan, currency }),
        }),
    paytrStatus: (merchantOid: string): Promise<{ status: 'pending' | 'success' | 'failed'; credits: number | null }> =>
        api.request(`/payment/paytr/status/${encodeURIComponent(merchantOid)}`),

    // --- TEMPLATE MANAGEMENT (Mock DB) ---
    // NOTE: These mock storage helpers are only used in DEV builds.
    // In production the backend endpoints under /api/templates/* are required.
    saveTemplate: (template: any) => {
        return new Promise(async (resolve, reject) => {
            if (!IS_DEV) {
                return reject(new Error('saveTemplate backend endpoint not implemented yet.'));
            }
            try {
                const user = await api.getMe(); // Must be logged in
                const temps = JSON.parse(localStorage.getItem('mock_templates') || '[]');
                const newTemp = {
                    ...template,
                    id: 'temp_' + Date.now(),
                    status: 'pending', // Always pending initially
                    createdAt: new Date().toISOString(),
                    username: user.username,
                    docType: template.docType || 'Bilinmiyor'
                };
                temps.push(newTemp);
                localStorage.setItem('mock_templates', JSON.stringify(temps));
                setTimeout(() => resolve({ success: true, id: newTemp.id }), 500);
            } catch (e) {
                reject(e);
            }
        });
    },

    getTemplates: (status: 'pending' | 'approved' = 'approved') => {
        return new Promise((resolve, reject) => {
            if (!IS_DEV) {
                return reject(new Error('getTemplates backend endpoint not implemented yet.'));
            }
            const temps = JSON.parse(localStorage.getItem('mock_templates') || '[]');
            const filtered = temps.filter((t: any) => t.status === status);
            // Simulate network delay
            setTimeout(() => resolve(filtered), 300);
        });
    },

    approveTemplate: (id: string) => {
        return new Promise(async (resolve, reject) => {
            if (!IS_DEV) {
                return reject(new Error('approveTemplate backend endpoint not implemented yet.'));
            }
            // Verify admin
            const user = await api.getMe().catch(() => null);
            if (!user || user.role !== 'admin') {
                return reject('Yetkisiz işlem!');
            }

            const temps = JSON.parse(localStorage.getItem('mock_templates') || '[]');
            const updated = temps.map((t: any) => t.id === id ? { ...t, status: 'approved' } : t);
            localStorage.setItem('mock_templates', JSON.stringify(updated));
            resolve({ success: true });
        });
    },

    deleteTemplate: (id: string) => {
        return new Promise(async (resolve, reject) => {
            if (!IS_DEV) {
                return reject(new Error('deleteTemplate backend endpoint not implemented yet.'));
            }
            // Verify user or admin
            const user = await api.getMe().catch(() => null);
            if (!user) return reject('Oturum gerekli');

            const temps = JSON.parse(localStorage.getItem('mock_templates') || '[]');
            // Allow if admin OR if owner
            const template = temps.find((t: any) => t.id === id);

            if (!template) {
                // Already deleted?
                return resolve({ success: true });
            }

            if (user.role !== 'admin' && template.username !== user.username) {
                return reject('Bunu silmeye yetkiniz yok');
            }

            const updated = temps.filter((t: any) => t.id !== id);
            localStorage.setItem('mock_templates', JSON.stringify(updated));
            resolve({ success: true });
        });
    },

    /** Yol A — entegratöre XSLT şablon teslimi */
    integratorProviders: (): Promise<{ providers: IntegratorProvider[] }> =>
        api.request('/integrators/providers'),
    integratorAccounts: (): Promise<{ accounts: IntegratorAccount[] }> =>
        api.request('/integrators/accounts'),
    saveIntegratorAccount: (input: {
        provider: string;
        label?: string;
        environment?: 'test' | 'live';
        credentials: Record<string, string>;
    }): Promise<{ account: IntegratorAccount }> =>
        api.request('/integrators/accounts', {
            method: 'POST',
            body: JSON.stringify(input),
        }),
    deleteIntegratorAccount: (id: number): Promise<{ success: true }> =>
        api.request(`/integrators/accounts/${id}`, { method: 'DELETE' }),
    integratorDeployments: (designId?: number): Promise<{ deployments: TemplateDeployment[] }> =>
        api.request(`/integrators/deployments${designId ? `?designId=${designId}` : ''}`),
    deployDesignToIntegrator: (designId: number, accountId: number): Promise<{ deployment: TemplateDeployment }> =>
        api.request('/integrators/deploy', {
            method: 'POST',
            body: JSON.stringify({ designId, accountId }),
        }),
};

export interface IntegratorProviderField {
    key: string;
    label: string;
    type: 'text' | 'password' | 'url';
    required?: boolean;
}

export interface IntegratorProvider {
    id: string;
    name: string;
    summary: string;
    ready: boolean;
    modules: string[];
    fields: IntegratorProviderField[];
}

export interface IntegratorAccount {
    id: number;
    provider: string;
    label: string;
    environment: 'test' | 'live';
    meta: Record<string, string>;
    lastVerifiedAt: string | null;
    lastError: string | null;
    createdAt: string;
    updatedAt: string;
    providerReady: boolean;
}

export interface TemplateDeployment {
    id: number;
    designId: number;
    accountId: number;
    provider: string;
    moduleId: string;
    status: 'queued' | 'uploading' | 'uploaded' | 'rejected' | 'failed' | 'pending_provider';
    remoteId: string | null;
    fileName: string | null;
    error: string | null;
    attempt: number;
    createdAt: string;
    updatedAt: string;
}
