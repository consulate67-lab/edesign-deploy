import { API_URL } from '../api';
import type { SiteConfig } from '../analytics/config';
import type {
    AdminIdentity, AdminInvoice, AdminInvoiceList, AdminLoginResponse, AdminSettingsStatus, AdminStats, AdminUptimeStatus, AdminUserDetail, AdminUserRow,
    AdminVerifyResponse, AiMemoryEntry, AiMemoryInput, AssistantBuiltinEntry, AssistantKbEntry, AssistantKbInput, AssistantLog,
    AssistantLogFilter, AssistantOverview, GalleryDesign, GalleryDesignInput, InvoiceScope, InvoiceUpdateInput, MailBannedEntry,
    OfficialCheckResult, OfficialRevision, OfficialSource,
    TrafficOverview, TrafficSourceDetail,
    MailBannedList, MailBannedScanResult, MailCampaign,
    MailAccount, MailAccountInput, MailAction, MailCampaignDetail, MailCampaignInput, MailCampaignList, MailContent, MailFolder, MailListItem,
    MailMessage, MailSendInput, AdminDesignWork, RemoteSession, SocialGenerateInput, SocialMetaConnectInput,
    SocialMetaConnectResult, SocialMetaStatus, SocialPlatform, SocialPost, SocialPostInput, SocialStatus, SupportMessage, SupportTicket,
    TicketStatus,
} from './contracts';

/** Yönetici oturumu kullanıcı oturumundan ayrıdır; aynı sekmede ikisi birlikte açık kalabilir. */
const TOKEN_KEY = 'admin_token';
const IDENTITY_KEY = 'admin_identity';

export type AdminRealtime = import('../support/realtime').Realtime;

export class AdminApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
        super(message);
        this.status = status;
    }
}

let unauthorizedHandler: (() => void) | null = null;

export const adminSession = {
    getToken: () => sessionStorage.getItem(TOKEN_KEY),
    getIdentity: (): AdminIdentity | null => {
        try { return JSON.parse(sessionStorage.getItem(IDENTITY_KEY) || 'null'); } catch { return null; }
    },
    set: (token: string, user: AdminIdentity) => {
        sessionStorage.setItem(TOKEN_KEY, token);
        sessionStorage.setItem(IDENTITY_KEY, JSON.stringify(user));
    },
    clear: () => {
        sessionStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(IDENTITY_KEY);
    },
    /** Oturum düştüğünde (401/403) çağrılır; AdminApp giriş ekranına döner. */
    onUnauthorized: (fn: (() => void) | null) => { unauthorizedHandler = fn; },
};

interface RequestOpts {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    /** Giriş uçlarında 401 "hatalı şifre" demektir, oturumu kapatmaz. */
    auth?: boolean;
    timeoutMs?: number;
}

async function request<T>(endpoint: string, { method = 'GET', body, auth = true, timeoutMs = 30000 }: RequestOpts = {}): Promise<T> {
    const token = adminSession.getToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (auth && token) headers.Authorization = `Bearer ${token}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
        res = await fetch(`${API_URL}${endpoint}`, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: controller.signal,
        });
    } catch {
        throw new AdminApiError('Sunucuya ulaşılamadı. Bağlantınızı kontrol edip tekrar deneyin.', 0);
    } finally {
        clearTimeout(timer);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        if (auth && (res.status === 401 || res.status === 403)) {
            adminSession.clear();
            unauthorizedHandler?.();
            throw new AdminApiError(data.error || 'Oturumunuzun süresi doldu, lütfen tekrar giriş yapın.', res.status);
        }
        throw new AdminApiError(data.error || `İstek başarısız (${res.status})`, res.status);
    }
    return data as T;
}

const qs = (params: Record<string, string | number | undefined | null>) => {
    const s = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
    const str = s.toString();
    return str ? `?${str}` : '';
};

export const adminApi = {
    login: (username: string, password: string) =>
        request<AdminLoginResponse>('/admin/auth/login', { method: 'POST', body: { username, password }, auth: false }),
    verify: (challengeId: string, code: string) =>
        request<AdminVerifyResponse>('/admin/auth/verify', { method: 'POST', body: { challengeId, code }, auth: false }),
    me: () => request<AdminIdentity>('/admin/auth/me'),

    stats: () => request<AdminStats>('/admin/stats'),

    users: (q?: string) => request<AdminUserRow[]>(`/admin/users${qs({ q })}`),
    user: (id: number) => request<AdminUserDetail>(`/admin/users/${id}`),
    changeCredits: (id: number, delta: number) =>
        request<AdminUserRow>(`/admin/users/${id}`, { method: 'PATCH', body: { credits_delta: delta } }),

    invoices: (status: InvoiceScope = 'ready') => request<AdminInvoiceList>(`/admin/invoices${qs({ status })}`),
    updateInvoice: (id: number, input: InvoiceUpdateInput) =>
        request<AdminInvoice>(`/admin/invoices/${id}`, { method: 'PATCH', body: input }),
    setInvoiceStatus: (id: number, status: 'issued' | 'ready', number?: string) =>
        request<AdminInvoice>(`/admin/invoices/${id}/status`, { method: 'POST', body: { status, number } }),

    tickets: (status?: TicketStatus) => request<SupportTicket[]>(`/admin/tickets${qs({ status })}`),
    ticket: (id: number) => request<SupportTicket>(`/admin/tickets/${id}`),
    reply: (id: number, body: string) =>
        request<SupportMessage>(`/admin/tickets/${id}/messages`, { method: 'POST', body: { body } }),
    setTicketStatus: (id: number, status: TicketStatus) =>
        request<SupportTicket>(`/admin/tickets/${id}`, { method: 'PATCH', body: { status } }),

    remoteSessions: () => request<RemoteSession[]>('/admin/remote'),
    inviteRemote: (userId: number) => request<RemoteSession>('/admin/remote', { method: 'POST', body: { userId } }),
    designWork: (query: { designId?: number; userId?: number }) =>
        request<AdminDesignWork>(`/admin/design-work${qs({ designId: query.designId, userId: query.userId })}`),

    gallery: () => request<GalleryDesign[]>('/admin/gallery'),
    createGallery: (input: GalleryDesignInput) => request<GalleryDesign>('/admin/gallery', { method: 'POST', body: input }),
    updateGallery: (id: number, input: GalleryDesignInput) =>
        request<GalleryDesign>(`/admin/gallery/${id}`, { method: 'PUT', body: input }),
    deleteGallery: (id: number) => request<{ success: true }>(`/admin/gallery/${id}`, { method: 'DELETE' }),

    shopifyListings: () =>
        request<Array<{
            id: number;
            name: string;
            published: boolean;
            module_id: string;
            doc_type_id: string;
            price_cents: number;
            countries: string[];
            active: boolean;
            updated_at: string;
        }>>('/admin/shopify/templates'),
    publishShopifyTemplate: (id: number, body: { price_cents: number; countries?: string[] }) =>
        request<{
            ok: true;
            listing: {
                gallery_id: number;
                price_cents: number;
                countries: string[];
                active: boolean;
                design_url: string;
            };
        }>(`/admin/shopify/templates/${id}/publish`, { method: 'POST', body }),
    unpublishShopifyTemplate: (id: number) =>
        request<{ ok: true }>(`/admin/shopify/templates/${id}/unpublish`, { method: 'POST' }),

    aiMemory: (docTypeId?: string, limit?: number) =>
        request<AiMemoryEntry[]>(`/admin/ai/memory${qs({ doc_type_id: docTypeId, limit })}`),
    saveAiMemory: (input: AiMemoryInput) => request<AiMemoryEntry>('/admin/ai/memory', { method: 'POST', body: input }),
    updateAiMemory: (id: number, patch: { rating?: -1 | 0 | 1; published?: boolean; gallery_id?: number | null }) =>
        request<AiMemoryEntry>(`/admin/ai/memory/${id}`, { method: 'PATCH', body: patch }),

    assistantOverview: () => request<AssistantOverview>('/admin/assistant/overview'),
    assistantKb: () => request<{ entries: AssistantKbEntry[]; builtin: AssistantBuiltinEntry[] }>('/admin/assistant/kb'),
    createAssistantKb: (input: AssistantKbInput) => request<AssistantKbEntry>('/admin/assistant/kb', { method: 'POST', body: input }),
    updateAssistantKb: (id: number, input: AssistantKbInput) =>
        request<AssistantKbEntry>(`/admin/assistant/kb/${id}`, { method: 'PUT', body: input }),
    deleteAssistantKb: (id: number) => request<{ success: true }>(`/admin/assistant/kb/${id}`, { method: 'DELETE' }),
    assistantLogs: (filter: AssistantLogFilter) => request<AssistantLog[]>(`/admin/assistant/logs${qs({ filter })}`),
    resolveAssistantLog: (id: number, resolved: boolean) =>
        request<AssistantLog>(`/admin/assistant/logs/${id}`, { method: 'PATCH', body: { resolved } }),

    siteConfig: () => request<SiteConfig>('/admin/site-config'),
    saveSiteConfig: (input: SiteConfig) => request<SiteConfig>('/admin/site-config', { method: 'PUT', body: input }),

    settingsStatus: () => request<AdminSettingsStatus>('/admin/settings/status'),
    telegramTest: () => request<{ success: true }>('/admin/settings/telegram-test', { method: 'POST' }),
    uptimeCheck: () => request<AdminUptimeStatus>('/admin/settings/uptime-check', { method: 'POST' }),

    campaigns: () => request<MailCampaignList>('/admin/campaigns'),
    campaign: (id: number) => request<MailCampaignDetail>(`/admin/campaigns/${id}`),
    createCampaign: (input: MailCampaignInput) => request<MailCampaign>('/admin/campaigns', { method: 'POST', body: input }),
    previousRecipients: (emails: string[]) =>
        request<{ emails: string[] }>('/admin/campaigns/previous', { method: 'POST', body: { emails } }),
    bannedEmails: (q = '') =>
        request<MailBannedList>(`/admin/campaigns/banned${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    banEmail: (email: string, note = '') =>
        request<MailBannedEntry>('/admin/campaigns/banned', { method: 'POST', body: { email, note } }),
    unbanEmail: (email: string) =>
        request<{ success: true }>(`/admin/campaigns/banned/${encodeURIComponent(email)}`, { method: 'DELETE' }),
    scanBannedFromInbox: () =>
        request<MailBannedScanResult>('/admin/campaigns/banned/scan', { method: 'POST', timeoutMs: 90000 }),
    testCampaign: (content: MailContent, to: string, opts?: { discountPercent?: number }) =>
        request<{ sent: true; discountCode?: string }>('/admin/campaigns/test', {
            method: 'POST',
            body: { ...content, to, discountPercent: opts?.discountPercent },
        }),
    startCampaign: (id: number) =>
        request<MailCampaign>(`/admin/campaigns/${id}/start`, { method: 'POST', body: { consentConfirmed: true } }),
    pauseCampaign: (id: number) => request<MailCampaign>(`/admin/campaigns/${id}/pause`, { method: 'POST' }),
    cancelCampaign: (id: number) => request<MailCampaign>(`/admin/campaigns/${id}/cancel`, { method: 'POST' }),
    retryCampaignFailures: (id: number) => request<MailCampaign>(`/admin/campaigns/${id}/retry-failed`, { method: 'POST' }),
    deleteCampaign: (id: number) => request<{ success: true }>(`/admin/campaigns/${id}`, { method: 'DELETE' }),
    downloadCampaignDiscountCodes: async (id: number) => {
        const token = adminSession.getToken();
        const res = await fetch(`${API_URL}/admin/campaigns/${id}/discount-codes`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new AdminApiError((data as { error?: string }).error || 'İndirim kodları indirilemedi.', res.status);
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `kampanya-${id}-indirim-kodlari.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        // Hemen iptal edilirse tarayıcı dosyayı okuyamadan indirme düşebilir
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    },

    socialStatus: () => request<SocialStatus>('/admin/social/status'),
    connectMeta: (input: SocialMetaConnectInput) =>
        request<SocialMetaConnectResult>('/admin/social/meta', { method: 'POST', body: input }),
    disconnectMeta: () => request<{ meta: SocialMetaStatus }>('/admin/social/meta', { method: 'DELETE' }),
    uploadSocialImage: (data: string) =>
        request<{ id: number; url: string | null }>('/admin/social/images', { method: 'POST', body: { data }, timeoutMs: 90000 }),
    socialPosts: () => request<SocialPost[]>('/admin/social/posts'),
    generateSocialPost: (input: SocialGenerateInput) =>
        request<SocialPost>('/admin/social/generate', { method: 'POST', body: input, timeoutMs: 60000 }),
    createSocialPost: (input: SocialPostInput) => request<SocialPost>('/admin/social/posts', { method: 'POST', body: input }),
    updateSocialPost: (id: number, input: SocialPostInput) =>
        request<SocialPost>(`/admin/social/posts/${id}`, { method: 'PUT', body: input }),
    deleteSocialPost: (id: number) => request<{ success: true }>(`/admin/social/posts/${id}`, { method: 'DELETE' }),
    publishSocialPost: (id: number, platform: 'facebook' | 'instagram') =>
        request<SocialPost>(`/admin/social/posts/${id}/publish`, { method: 'POST', body: { platform }, timeoutMs: 120000 }),
    markSocialPost: (id: number, platform: SocialPlatform, done: boolean) =>
        request<SocialPost>(`/admin/social/posts/${id}/mark`, { method: 'POST', body: { platform, done } }),

    mailAccounts: () => request<{ configured: boolean; accounts: MailAccount[] }>('/admin/mail/accounts'),
    addMailAccount: (input: MailAccountInput) =>
        request<MailAccount>('/admin/mail/accounts', { method: 'POST', body: input, timeoutMs: 60000 }),
    updateMailAccount: (id: number, input: MailAccountInput) =>
        request<MailAccount>(`/admin/mail/accounts/${id}`, { method: 'PUT', body: input, timeoutMs: 60000 }),
    deleteMailAccount: (id: number) => request<{ success: true }>(`/admin/mail/accounts/${id}`, { method: 'DELETE' }),
    syncMailAccount: (id: number) =>
        request<{ fetched: number; remaining: number; account: MailAccount }>(`/admin/mail/accounts/${id}/sync`, { method: 'POST', timeoutMs: 90000 }),
    mailMessages: (params: { account?: number | 'all'; folder: MailFolder; q?: string; offset?: number; limit?: number }) =>
        request<{ messages: MailListItem[]; total: number }>(`/admin/mail/messages${qs(params)}`),
    mailMessage: (id: number) => request<MailMessage>(`/admin/mail/messages/${id}`),
    mailAction: (ids: number[], action: MailAction, server?: boolean) =>
        request<{ updated?: number; deleted?: number; warning?: string }>('/admin/mail/messages/actions', { method: 'POST', body: { ids, action, server }, timeoutMs: 60000 }),
    sendMail: (input: MailSendInput) =>
        request<{ id: number | null; warning?: string }>('/admin/mail/send', { method: 'POST', body: input, timeoutMs: 90000 }),
    mailAttachment: async (id: number, index: number): Promise<Blob> => {
        const res = await fetch(`${API_URL}/admin/mail/messages/${id}/attachments/${index}`, {
            headers: { Authorization: `Bearer ${adminSession.getToken() ?? ''}` },
        }).catch(() => null);
        if (!res) throw new AdminApiError('Sunucuya ulaşılamadı.', 0);
        if (!res.ok) throw new AdminApiError((await res.json().catch(() => ({}))).error || `Ek indirilemedi (${res.status})`, res.status);
        return res.blob();
    },

    officialSources: () => request<OfficialSource[]>('/admin/official-revisions/sources'),
    officialRevisions: (status?: OfficialRevision['status']) =>
        request<OfficialRevision[]>(`/admin/official-revisions${qs({ status })}`),
    checkOfficialRevisions: () =>
        request<OfficialCheckResult>('/admin/official-revisions/check', { method: 'POST', timeoutMs: 90000 }),
    approveOfficialRevision: (id: number) =>
        request<OfficialRevision>(`/admin/official-revisions/${id}/approve`, { method: 'POST', timeoutMs: 120000 }),
    rejectOfficialRevision: (id: number) =>
        request<OfficialRevision>(`/admin/official-revisions/${id}/reject`, { method: 'POST' }),
    uploadOfficialRevision: (id: number, data: string, filename: string) =>
        request<OfficialRevision>(`/admin/official-revisions/${id}/upload`, {
            method: 'POST', body: { data, filename }, timeoutMs: 120000,
        }),

    trafficOverview: (days = 7) =>
        request<TrafficOverview>(`/admin/traffic/overview${qs({ days })}`),
    trafficSourceDetail: (source: string, days = 7) =>
        request<TrafficSourceDetail>(`/admin/traffic/sources/${encodeURIComponent(source)}${qs({ days })}`),
};

/** Yönetici WebSocket bağlantısı (presence, online destek, talep bildirimleri). */
export async function createAdminRealtime(): Promise<AdminRealtime> {
    const { createRealtime } = await import('../support/realtime');
    return createRealtime(() => sessionStorage.getItem(TOKEN_KEY));
}
