/** Pozitif tam sayı id (Postgres INTEGER aralığında) ya da null. */
export const parseId = (value) => {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 && n <= 2_147_483_647 ? n : null;
};

/** Kırpılmış, boş olmayan ve `max` karakteri aşmayan metin ya da null. */
export const cleanText = (value, max) => {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    return text && text.length <= max ? text : null;
};

/** Boş bırakılabilen metin alanı: geçerliyse kırpılmış metin (veya ''), değilse null. */
export const optionalText = (value, max) => {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') {
        // Express query bazen sayı / dizi gelebilir (Shopify order id)
        if (typeof value === 'number' || typeof value === 'bigint') {
            const text = String(value);
            return text.length <= max ? text : null;
        }
        if (Array.isArray(value) && value[0] != null) {
            const text = String(value[0]).trim();
            return text.length <= max ? text : null;
        }
        return null;
    }
    const text = value.trim();
    return text.length <= max ? text : null;
};

export const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

/** Sunucunun dışarıdan erişilen adresi (e-posta bağlantıları, Meta'nın çektiği görseller); bilinmiyorsa null. */
export const publicApiBase = () => {
    const explicit = (process.env.PUBLIC_API_URL || '').trim().replace(/\/+$/, '');
    if (explicit) return explicit;
    const domain = (process.env.RAILWAY_PUBLIC_DOMAIN || '').trim();
    return domain ? `https://${domain}` : null;
};

/** users tablosuyla birleştirilmiş satırdan (user_id + kullanıcı kolonları) TicketUser. */
export const toTicketUser = (row) => ({
    id: row.user_id,
    username: row.username,
    full_name: row.full_name ?? null,
    company_name: row.company_name ?? null,
    phone_number: row.phone_number ?? null,
});
