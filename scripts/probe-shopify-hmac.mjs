import crypto from 'crypto';
import https from 'https';
import { execSync } from 'child_process';

function getSecret() {
    const out = execSync('railway variables --service edesign-deploy --json', {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    const j = JSON.parse(out);
    if (typeof j.SHOPIFY_API_SECRET === 'string') return j.SHOPIFY_API_SECRET;
    if (Array.isArray(j)) {
        const row = j.find((x) => x?.name === 'SHOPIFY_API_SECRET' || x?.key === 'SHOPIFY_API_SECRET');
        if (row?.value) return row.value;
    }
    if (j?.variables?.SHOPIFY_API_SECRET) return j.variables.SHOPIFY_API_SECRET;
    return '';
}

function post(path, headers, bodyBuf) {
    return new Promise((resolve) => {
        const req = https.request(
            {
                hostname: 'www.edxdocu.com',
                path,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': bodyBuf.length,
                    ...headers,
                },
            },
            (res) => {
                let d = '';
                res.on('data', (c) => (d += c));
                res.on('end', () => resolve({ status: res.statusCode, body: d.slice(0, 120) }));
            }
        );
        req.on('error', (e) => resolve({ error: e.message }));
        req.write(bodyBuf);
        req.end();
    });
}

const secret = getSecret();
console.log(JSON.stringify({ secret_ok: Boolean(secret), len: secret.length, prefix: secret.slice(0, 6) }));
const body = Buffer.from(JSON.stringify({ shop_id: 1, shop_domain: 'test.myshopify.com' }));
const hmac = crypto.createHmac('sha256', secret).update(body).digest('base64');

const cases = [
    ['valid', { 'X-Shopify-Hmac-Sha256': hmac, 'X-Shopify-Topic': 'shop/redact' }],
    ['bad', { 'X-Shopify-Hmac-Sha256': 'bad', 'X-Shopify-Topic': 'shop/redact' }],
    ['origin+valid', { 'X-Shopify-Hmac-Sha256': hmac, Origin: 'https://admin.shopify.com', 'X-Shopify-Topic': 'shop/redact' }],
    ['origin+bad', { 'X-Shopify-Hmac-Sha256': 'bad', Origin: 'https://admin.shopify.com', 'X-Shopify-Topic': 'shop/redact' }],
];

for (const [name, headers] of cases) {
    // eslint-disable-next-line no-await-in-loop
    const r = await post('/api/shopify/webhooks/shop/redact', headers, body);
    console.log(name, r);
}
