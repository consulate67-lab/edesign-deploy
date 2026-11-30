/**
 * Shopify one-time Billing + offline token exchange (expiring offline tokens).
 * Public app + Admin access token gerekir; Custom distribution Billing API kullanamaz.
 */
export const SHOPIFY_API_VERSION = process.env.SHOPIFY_API_VERSION || '2025-01';
const API_VERSION = SHOPIFY_API_VERSION;

export function shopifyHost(shopDomain) {
    const s = String(shopDomain || '').toLowerCase().replace(/^https?:\/\//, '');
    if (s.includes('.myshopify.com')) return s.split('/')[0];
    return `${s.replace(/\/$/, '')}.myshopify.com`;
}

function parseTokenResponse(data, res) {
    if (!res.ok || !data.access_token) {
        const msg = data.error_description || data.error || res.statusText || 'Token exchange başarısız';
        throw new Error(msg);
    }
    const expiresIn = Number(data.expires_in) || 0;
    return {
        accessToken: data.access_token,
        scope: data.scope || '',
        refreshToken: data.refresh_token || '',
        expiresIn,
        refreshTokenExpiresIn: Number(data.refresh_token_expires_in) || 0,
    };
}

/** Session (id_token) → expiring offline access token. */
export async function exchangeOfflineToken({ shop, sessionToken, apiKey, apiSecret }) {
    const host = shopifyHost(shop);
    const body = new URLSearchParams({
        client_id: apiKey,
        client_secret: apiSecret,
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        subject_token: sessionToken,
        subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
        requested_token_type: 'urn:shopify:params:oauth:token-type:offline-access-token',
        expiring: '1',
    });
    const res = await fetch(`https://${host}/admin/oauth/access_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body,
    });
    const data = await res.json().catch(() => ({}));
    return parseTokenResponse(data, res);
}

/** Mevcut non-expiring offline token → expiring pair (kalıcı migrasyon). */
export async function migrateToExpiringOfflineToken({ shop, offlineToken, apiKey, apiSecret }) {
    const host = shopifyHost(shop);
    const body = new URLSearchParams({
        client_id: apiKey,
        client_secret: apiSecret,
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        subject_token: offlineToken,
        subject_token_type: 'urn:shopify:params:oauth:token-type:offline-access-token',
        requested_token_type: 'urn:shopify:params:oauth:token-type:offline-access-token',
        expiring: '1',
    });
    const res = await fetch(`https://${host}/admin/oauth/access_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body,
    });
    const data = await res.json().catch(() => ({}));
    return parseTokenResponse(data, res);
}

/** Refresh token ile yeni expiring offline access token. */
export async function refreshOfflineToken({ shop, refreshToken, apiKey, apiSecret }) {
    const host = shopifyHost(shop);
    const body = new URLSearchParams({
        client_id: apiKey,
        client_secret: apiSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
    });
    const res = await fetch(`https://${host}/admin/oauth/access_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body,
    });
    const data = await res.json().catch(() => ({}));
    return parseTokenResponse(data, res);
}

export async function adminGraphql({ shop, accessToken, query, variables }) {
    const host = shopifyHost(shop);
    const res = await fetch(`https://${host}/admin/api/${API_VERSION}/graphql.json`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Shopify-Access-Token': accessToken,
        },
        body: JSON.stringify({ query, variables }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
        const msg = json?.errors?.[0]?.message || `Admin GraphQL HTTP ${res.status}`;
        throw new Error(msg);
    }
    if (json.errors?.length) {
        throw new Error(json.errors.map((e) => e.message).join('; '));
    }
    return json.data;
}

const CREATE_CHARGE = `
mutation AppPurchaseOneTimeCreate($name: String!, $price: MoneyInput!, $returnUrl: URL!, $test: Boolean) {
  appPurchaseOneTimeCreate(name: $name, returnUrl: $returnUrl, price: $price, test: $test) {
    userErrors { field message }
    confirmationUrl
    appPurchaseOneTime { id createdAt status }
  }
}`;

const CHARGE_STATUS = `
query AppPurchaseOneTime($id: ID!) {
  node(id: $id) {
    ... on AppPurchaseOneTime {
      id
      name
      status
      test
    }
  }
}`;

export async function createOneTimePurchase({
    shop,
    accessToken,
    name,
    amount,
    currencyCode = 'USD',
    returnUrl,
    test = false,
}) {
    const data = await adminGraphql({
        shop,
        accessToken,
        query: CREATE_CHARGE,
        variables: {
            name: String(name).slice(0, 120),
            price: { amount: Number(amount), currencyCode },
            returnUrl,
            test: Boolean(test),
        },
    });
    const payload = data?.appPurchaseOneTimeCreate;
    if (!payload) throw new Error('appPurchaseOneTimeCreate yanıtı boş.');
    if (payload.userErrors?.length) {
        throw new Error(payload.userErrors.map((e) => e.message).join('; '));
    }
    if (!payload.confirmationUrl || !payload.appPurchaseOneTime?.id) {
        throw new Error('confirmationUrl veya charge id yok (Custom distribution Billing desteklemez).');
    }
    return {
        confirmationUrl: payload.confirmationUrl,
        chargeGid: payload.appPurchaseOneTime.id,
        status: payload.appPurchaseOneTime.status || 'PENDING',
    };
}

/** returnUrl'deki sayısal charge_id → GraphQL GID. */
export function normalizeAppPurchaseGid(chargeIdOrGid) {
    const raw = String(chargeIdOrGid || '').trim();
    if (!raw || raw === 'undefined' || raw === 'null') return '';
    if (/^gid:\/\/shopify\/AppPurchaseOneTime\//i.test(raw)) return raw;
    const digits = raw.replace(/\D/g, '');
    if (digits) return `gid://shopify/AppPurchaseOneTime/${digits}`;
    return '';
}

const LIST_PURCHASES = `
query RecentOneTimePurchases {
  currentAppInstallation {
    oneTimePurchases(first: 25, reverse: true) {
      edges {
        node {
          id
          name
          status
          test
        }
      }
    }
  }
}`;

export async function getOneTimePurchaseStatus({ shop, accessToken, chargeGid }) {
    const id = normalizeAppPurchaseGid(chargeGid);
    const digits = String(chargeGid || '').replace(/\D/g, '');

    if (id) {
        try {
            const data = await adminGraphql({
                shop,
                accessToken,
                query: CHARGE_STATUS,
                variables: { id },
            });
            const node = data?.node;
            if (node?.id) {
                return {
                    chargeGid: node.id,
                    status: String(node.status || '').toUpperCase(),
                    name: node.name,
                    test: Boolean(node.test),
                };
            }
        } catch (e) {
            // Sayısal/yanlış tip id → liste ile yedekle
            console.warn('[shopify-billing] node(id) başarısız, liste deneniyor:', e.message || e);
        }
    }

    const listed = await adminGraphql({
        shop,
        accessToken,
        query: LIST_PURCHASES,
    });
    const edges = listed?.currentAppInstallation?.oneTimePurchases?.edges || [];
    const match = edges
        .map((e) => e?.node)
        .filter(Boolean)
        .find((n) => {
            if (id && n.id === id) return true;
            if (digits && String(n.id).endsWith(`/${digits}`)) return true;
            return false;
        }) || (digits ? null : edges[0]?.node);

    if (!match?.id) {
        return { status: 'MISSING', chargeGid: id || '' };
    }
    return {
        chargeGid: match.id,
        status: String(match.status || '').toUpperCase(),
        name: match.name,
        test: Boolean(match.test),
    };
}
