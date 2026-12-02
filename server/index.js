import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomBytes, randomUUID } from 'node:crypto';
import { initDb } from './db.js';
import { DESIGN_RETENTION_DAYS, PURGE_PAID_DESIGN_SQL, startDesignRetention } from './design-retention.js';
import { applyLicenseLock, hasLicenseLock, isValidLicenseId, isValidTaxId, normalizeLicenseId, stripLicenseLock, withIssuerTaxId } from '../shared/license-lock.js';
import { TEST_WATERMARK_PNG } from '../shared/test-watermark-png.js';
import { createRequireAdmin, registerAdminAuthRoutes } from './admin-auth.js';
import { registerAdminRoutes } from './admin.js';
import { EMAIL_PATTERN, needsEmailVerification, needsLoginCode, pickLang, registerEmailVerifyRoutes, sendVerificationCode } from './email-verify.js';
import { registerAssistantRoutes } from './assistant.js';
import { registerCampaignRoutes } from './campaigns.js';
import { registerDesignAiRoutes } from './design-ai.js';
import { registerGalleryRoutes } from './gallery.js';
import { registerGibRevisionRoutes, startGibRevisionChecker } from './gib-revisions.js';
import { registerPaytrRoutes } from './paytr.js';
import { registerSiteConfigRoutes } from './site-config.js';
import { registerSocialRoutes } from './social.js';
import { registerWebmailRoutes } from './webmail.js';
import { registerIntegratorRoutes } from './integrators/routes.js';
import { registerShopifyRoutes } from './shopify.js';
import { attachRealtime, touchLastSeen } from './realtime.js';
import { mountWebApp, resolveWebRoot } from './serve-web.js';
import { startUptimeWatch } from './uptime-watch.js';
import { registerTrafficRoutes } from './traffic.js';
import { isSupportAllowed, registerSupportRoutes } from './support.js';
import { createBotHandler } from './telegram-bot.js';
import { startPolling } from './telegram.js';

const app = express();
const PORT = process.env.PORT || 3002;
const NODE_ENV = process.env.NODE_ENV || 'development';

// JWT secret must be supplied via env in production.
const SECRET_KEY = process.env.JWT_SECRET;
if (!SECRET_KEY && NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable must be set in production.');
}
if (!SECRET_KEY) {
    console.warn('[SECURITY] JWT_SECRET not set — using insecure development fallback. DO NOT use in production.');
}
const EFFECTIVE_SECRET = SECRET_KEY || 'dev-only-insecure-fallback-do-not-use-in-production';

// Allowed CORS origins. Comma-separated. Defaults to local dev hosts.
// Sprint 1.4 (2026-10-02): production domain'ler eklendi (api.edesign-deploy.com, edesign-deploy.com).
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS
    || 'http://localhost:5173,http://localhost:3002,http://127.0.0.1:5173,http://127.0.0.1:3002,https://www.edxdocu.com,https://edxdocu.com,https://edesign-deploy-production.up.railway.app,https://edesign-deploy.com,https://www.edesign-deploy.com,https://api.edesign-deploy.com,https://consulate67-lab.github.io')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

// Railway önünde tek proxy katmanı var; req.ip gerçek istemci adresi olur (giriş sınırlaması için).
app.set('trust proxy', 1);

// Çevrimiçi lisans mührü (shared/license-lock.js → buildSeal). Yeni onaylara eklenmez
// (e-belge dosyası dış bağlantı içermemeli); daha önce indirilmiş dosyalar için açık
// kalır. XSLT'nin açıldığı her yerden arka plan resmi olarak çağrılır; bu yüzden CORS
// denetiminden önce tanımlıdır. Geçerli lisansta saydam, değilse TEST resmi döner.
// Sunucu hatasında saydam döner: karar XSLT'deki çevrimdışı kilide kalır.
const TRANSPARENT_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const SEAL_TEST_PNG = Buffer.from(TEST_WATERMARK_PNG.slice(TEST_WATERMARK_PNG.indexOf(',') + 1), 'base64');

app.get('/api/designs/seal/:token/:file', async (req, res) => {
    res.set({
        'Content-Type': 'image/png',
        'Cache-Control': 'no-store, max-age=0',
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    const token = String(req.params.token || '').toLowerCase();
    const taxId = String(req.params.file || '').match(/^t(\d{0,11})\.png$/)?.[1] ?? '';
    try {
        if (!db?.pool) return res.send(TRANSPARENT_PNG);
        const row = /^[0-9a-f]{32}$/.test(token)
            ? (await db.pool.query('SELECT id, license_tax_id FROM designs WHERE license_token = $1', [token])).rows[0]
            : null;
        if (!row) return res.send(SEAL_TEST_PNG);
        let licensed = row.license_tax_id;
        if (!licensed && isValidTaxId(taxId)) {
            // Lisansı VKN'siz kalmış tasarım: ilk açıldığı VKN/TCKN'ye bağlanır.
            licensed = (await db.pool.query(
                'UPDATE designs SET license_tax_id = COALESCE(license_tax_id, $1) WHERE id = $2 RETURNING license_tax_id', [taxId, row.id]
            )).rows[0]?.license_tax_id;
        }
        const ok = !!taxId && taxId === licensed;
        const header = (name, fallback) => String(req.get(name) || fallback || '').slice(0, 300) || null;
        await db.pool.query(
            `INSERT INTO license_checks (design_id, tax_id, ok, last_ip, last_agent, last_referer)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (design_id, tax_id) DO UPDATE SET ok = EXCLUDED.ok, hits = license_checks.hits + 1, last_seen = NOW(),
                 last_ip = EXCLUDED.last_ip, last_agent = EXCLUDED.last_agent, last_referer = EXCLUDED.last_referer`,
            [row.id, taxId || '-', ok, header('x-seal-client', req.ip), header('x-seal-agent', req.get('user-agent')), header('x-seal-referer', req.get('referer'))]
        ).catch(e => console.warn('[seal] log error:', e.message));
        if (!ok) console.log(`[seal] design #${row.id} opened with tax id ${taxId || '(yok)'} — TEST`);
        res.send(ok ? TRANSPARENT_PNG : SEAL_TEST_PNG);
    } catch (e) {
        console.warn('[seal] error:', e.message);
        res.send(TRANSPARENT_PNG);
    }
});

// Middleware
// Shopify webhook/otomasyon Origin gönderebilir; webhook yollarını CORS’tan muaf tut.
const isShopifyWebhookPath = (path) =>
    path.startsWith('/api/shopify/webhooks')
    || path.startsWith('/shopify/api/shopify/webhooks')
    || path === '/webhooks'
    || path.startsWith('/webhooks/');

app.use((req, res, next) => {
    const path = String(req.originalUrl || req.url || '').split('?')[0];
    if (isShopifyWebhookPath(path)) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        if (req.method === 'OPTIONS') return res.sendStatus(204);
        return next();
    }
    return cors({
        origin: (origin, callback) => {
            if (!origin) return callback(null, true);
            if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
            return callback(Object.assign(new Error(`CORS policy violation: origin ${origin} not allowed`), { status: 403 }));
        },
        credentials: true,
    })(req, res, next);
});
// Tasarımlar gömülü resimlerle (base64) birkaç MB olabilir.
// Shopify webhook HMAC: ham gövdeyi her content-type için yakala.
const captureShopifyWebhookBody = (req, _res, next) => {
    if (Buffer.isBuffer(req.body)) {
        req.rawBody = req.body;
        const raw = req.body;
        try {
            req.body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
        } catch {
            req.body = {};
        }
    }
    next();
};
app.use('/api/shopify/webhooks', express.raw({ type: '*/*', limit: '1mb' }), captureShopifyWebhookBody);
app.use('/shopify/api/shopify/webhooks', express.raw({ type: '*/*', limit: '1mb' }), captureShopifyWebhookBody);
app.use('/webhooks', express.raw({ type: '*/*', limit: '1mb' }), captureShopifyWebhookBody);
app.use(express.json({
    limit: '15mb',
    verify: (req, _res, buf) => {
        const path = String(req.originalUrl || req.url || '').split('?')[0];
        if (isShopifyWebhookPath(path) && !req.rawBody) {
            req.rawBody = Buffer.from(buf);
        }
    },
}));
app.use(express.urlencoded({ extended: false })); // PayTR bildirimi form-encoded POST eder

let db;

// Auth Middleware
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) return res.sendStatus(401);

    jwt.verify(token, EFFECTIVE_SECRET, (err, user) => {
        // Süresiz (e-posta kodundan önceki) oturumlar kabul edilmez.
        if (err || !user?.exp) return res.sendStatus(403);
        req.user = user;
        next();
    });
};

// Start Server
initDb().then(async _db => {
    db = _db;
    const requireAdmin = createRequireAdmin({ db, secret: EFFECTIVE_SECRET });
    registerAdminAuthRoutes(app, { db, secret: EFFECTIVE_SECRET, requireAdmin });
    registerEmailVerifyRoutes(app, { db, secret: EFFECTIVE_SECRET, issueSession, bcrypt });
    registerAdminRoutes(app, { db, requireAdmin, packages: PACKAGE_PRICES, website: new URL(FRONTEND_URL).origin });
    registerGalleryRoutes(app, { db, requireAdmin });
    registerGibRevisionRoutes(app, { db, requireAdmin });
    registerSiteConfigRoutes(app, { db, requireAdmin });
    registerSocialRoutes(app, { db, requireAdmin, packages: PACKAGE_PRICES });
    registerWebmailRoutes(app, { db, requireAdmin, secret: EFFECTIVE_SECRET });
    registerCampaignRoutes(app, { db, requireAdmin, secret: EFFECTIVE_SECRET, website: new URL(FRONTEND_URL).origin });
    registerTrafficRoutes(app, { db, requireAdmin, website: new URL(FRONTEND_URL).origin });
    startDesignRetention(db);
    startGibRevisionChecker(db);
    registerSupportRoutes(app, { db, authenticateToken });
    registerAssistantRoutes(app, { db, requireAdmin, packages: PACKAGE_PRICES });
    registerDesignAiRoutes(app, { db, authenticateToken });
    registerPaytrRoutes(app, {
        db,
        authenticateToken,
        packages: PACKAGE_PRICES,
        frontendUrl: FRONTEND_URL,
        isAllowedOrigin: (origin) => ALLOWED_ORIGINS.includes(origin),
    });
    registerIntegratorRoutes(app, {
        db,
        authenticateToken,
        requireAdmin,
        secret: EFFECTIVE_SECRET,
    });
    registerShopifyRoutes(app, {
        db,
        requireAdmin,
        website: new URL(FRONTEND_URL).origin,
    });
    // İsimtescil/FTP düşse bile arayüz Railway üzerinden ayakta kalsın.
    mountWebApp(app);
    app.use((err, _req, res, _next) => {
        const status = err.status || err.statusCode || 500;
        if (status >= 500) console.error('[server] error:', err);
        res.status(status).json({ error: status >= 500 ? 'Sunucu hatası.' : err.message });
    });

    const server = app.listen(PORT, () => {
        const host = process.env.HOST || '0.0.0.0';
        if (process.env.NODE_ENV !== 'production') {
            console.log(`Server running on http://localhost:${PORT}`);
        } else {
            console.log(`[server] Listening on ${host}:${PORT} (env=${NODE_ENV})`);
        }
    });
    await attachRealtime(server, { db, secret: EFFECTIVE_SECRET });
    startPolling(createBotHandler(db));
    startUptimeWatch();
});

// Health endpoint used by Railway's healthcheck (and uptime monitors).
app.get('/api/health', (_req, res) => {
    res.json({
        status: 'ok',
        env: NODE_ENV,
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
        web: !!resolveWebRoot(),
    });
});

// Routes

const SESSION_TTL = '24h';
const issueSession = (user) => ({
    token: jwt.sign({ id: user.id, username: user.username, role: user.role }, EFFECTIVE_SECRET, { expiresIn: SESSION_TTL }),
    user: { id: user.id, username: user.username, role: user.role, credits: user.credits },
});

// Register
app.post('/api/auth/register', async (req, res) => {
    const { password, full_name, company_name, phone_number } = req.body;
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';

    if (!username || !password || !full_name || !company_name) {
        return res.status(400).json({ error: 'Lütfen tüm zorunlu alanları doldurunuz (E-posta, Şifre, Ad Soyad, Firma)' });
    }
    if (!EMAIL_PATTERN.test(username) || username.length > 254) {
        return res.status(400).json({ error: 'Lütfen geçerli bir e-posta adresi girin.' });
    }

    try {
        const hashedPassword = await bcrypt.hash(password, 10);
        const existing = await db.get(
            `SELECT u.*, EXISTS (SELECT 1 FROM designs d WHERE d.user_id = u.id) AS has_designs
               FROM users u WHERE lower(u.username) = lower(?)`,
            [username]
        );
        let user;
        if (existing) {
            // Onaylanmamış ve hiç kullanılmamış kayıt (ör. yanlış yazılmış ya da başkasının
            // adresiyle açılmış) gerçek sahibinin yeniden kaydolmasını engellemez.
            const unused = needsEmailVerification(existing) && !existing.has_designs && existing.credits === 0;
            if (!unused) return res.status(400).json({ error: 'Bu e-posta adresi zaten kayıtlı.' });
            user = await db.get(
                `UPDATE users SET password = ?, full_name = ?, company_name = ?, phone_number = ?, updated_at = NOW()
                  WHERE id = ? RETURNING *`,
                [hashedPassword, full_name, company_name, phone_number, existing.id]
            );
        } else {
            user = (await db.run(
                `INSERT INTO users (username, password, full_name, company_name, phone_number)
                 VALUES (?, ?, ?, ?, ?) RETURNING *`,
                [username, hashedPassword, full_name, company_name, phone_number]
            )).rows[0];
        }

        if (!needsEmailVerification(user)) return res.json(issueSession(user));
        await sendVerificationCode(db, EFFECTIVE_SECRET, user, pickLang(req.body));
        res.json({ verificationRequired: true, email: user.username });
    } catch (e) {
        if (e.status) return res.status(e.status).json({ error: e.message });
        console.error("Kayıt Hatası:", e);
        if (e.message.includes('UNIQUE constraint') || e.message.includes('already exists')) {
            return res.status(400).json({ error: 'Bu e-posta adresi zaten kayıtlı.' });
        }
        res.status(500).json({ error: e.message });
    }
});

// Login
// E-posta ya da şifreden hangisinin yanlış olduğu sızdırılmaz; tek ortak mesaj döner.
const INVALID_CREDENTIALS = 'Kullanıcı bilgilerinde hata var.';
app.post('/api/auth/login', async (req, res) => {
    const { username, password } = req.body;

    try {
        const user = await db.get('SELECT * FROM users WHERE username = ?', [username]);
        if (!user || typeof password !== 'string' || !password) {
            return res.status(400).json({ error: INVALID_CREDENTIALS });
        }

        const validPassword = await bcrypt.compare(password, user.password);
        if (!validPassword) return res.status(400).json({ error: INVALID_CREDENTIALS });

        if (needsLoginCode()) {
            const unverified = needsEmailVerification(user);
            await sendVerificationCode(db, EFFECTIVE_SECRET, user, pickLang(req.body), unverified ? 'verify' : 'login');
            return res.status(403).json({
                error: unverified
                    ? 'E-posta adresiniz henüz onaylanmadı. Adresinize gönderilen onay kodunu girin.'
                    : 'Giriş için e-posta adresinize gönderilen kodu girin.',
                verificationRequired: true,
                email: user.username,
            });
        }
        res.json(issueSession(user));
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message });
    }
});

// Google ile giriş / üyelik. İstemci kimliği tanımlı değilse özellik kapalıdır
// (arayüz düğmeyi göstermez). Google'ın imzaladığı kimlik belirteci tokeninfo
// ile doğrulanır; doğrulanmış e-posta mevcut hesaba bağlanır, yoksa hesap açılır.
const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || '').trim();
const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

app.get('/api/auth/google/config', (_req, res) => {
    res.json({ clientId: GOOGLE_CLIENT_ID || null });
});

app.post('/api/auth/google', async (req, res) => {
    if (!GOOGLE_CLIENT_ID) return res.status(404).json({ error: 'Google ile giriş etkin değil.' });
    const credential = typeof req.body?.credential === 'string' ? req.body.credential : '';
    if (!credential || credential.length > 4096) return res.status(400).json({ error: 'Google kimlik bilgisi eksik.' });

    let claims;
    try {
        const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
        claims = r.ok ? await r.json() : null;
    } catch (e) {
        console.warn('[google] tokeninfo error:', e.message);
        return res.status(502).json({ error: 'Google doğrulaması şu an yapılamadı, lütfen tekrar deneyin.' });
    }
    const email = String(claims?.email || '').trim().toLowerCase();
    const valid = claims
        && claims.aud === GOOGLE_CLIENT_ID
        && GOOGLE_ISSUERS.has(claims.iss)
        && (claims.email_verified === true || claims.email_verified === 'true')
        && Number(claims.exp) * 1000 > Date.now()
        && email;
    if (!valid) return res.status(401).json({ error: 'Google hesabı doğrulanamadı.' });

    try {
        let user = await db.get('SELECT * FROM users WHERE lower(username) = ?', [email]);
        let created = false;
        if (!user) {
            // Şifreyle giriş yapılamayan rastgele şifre; kullanıcı Google ile girer.
            const unusable = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
            const fullName = String(claims.name || '').trim().slice(0, 200) || null;
            await db.run(
                'INSERT INTO users (username, password, full_name) VALUES (?, ?, ?)',
                [email, unusable, fullName]
            );
            user = await db.get('SELECT * FROM users WHERE username = ?', [email]);
            created = true;
            console.log(`[google] new user #${user.id}`);
        }
        if (!user.email_verified_at) {
            await db.run('UPDATE users SET email_verified_at = NOW() WHERE id = ?', [user.id]);
            await db.run('DELETE FROM email_verifications WHERE user_id = ?', [user.id]);
        }
        res.json({ created, ...issueSession(user) });
    } catch (e) {
        console.error('[google] login error:', e);
        res.status(500).json({ error: 'Sunucu hatası.' });
    }
});

// Get User Info (Credits)
app.get('/api/me', authenticateToken, async (req, res) => {
    try {
        const user = await db.get('SELECT id, username, role, credits, free_design_used, full_name, company_name, phone_number FROM users WHERE id = ?', [req.user.id]);
        touchLastSeen(db, req.user.id);
        res.json(user && { ...user, support_allowed: await isSupportAllowed(db, req.user.id) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Mock Payment (Add Credits) - Commission based logic placeholder
// Plan prices MUST stay in sync with the Landing page (Landing.tsx → PACKAGES_PLANS)
// and the in-app PaymentModal.tsx → PACKAGES_PLANS.
const PLAN_AMOUNT_TO_CREDITS = {
    3000: 1,      // One
    10000: 10,    // Basic
    15000: 25,    // Pro
};

app.post('/api/payment/mock', authenticateToken, async (req, res) => {
    // Odemesiz kredi ekler — canli ortamda kapali.
    if (process.env.NODE_ENV === 'production') return res.sendStatus(404);
    const { amount } = req.body;
    let creditsToAdd = 0;

    if (typeof amount === 'number' && PLAN_AMOUNT_TO_CREDITS[amount] !== undefined) {
        creditsToAdd = PLAN_AMOUNT_TO_CREDITS[amount];
    } else {
        // Fallback: keep a sensible per-credit floor so legacy / wrong amounts
        // still produce some credits instead of zero. Should never happen
        // when the modal is the only entry point.
        creditsToAdd = Math.floor((amount || 0) / 400);
    }

    try {
        await db.run('UPDATE users SET credits = credits + ? WHERE id = ?', [creditsToAdd, req.user.id]);
        const updatedUser = await db.get('SELECT credits FROM users WHERE id = ?', [req.user.id]);
        res.json({ success: true, credits: updatedUser.credits });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Consume Credit (Design Save/Export)
app.post('/api/design/consume-credit', authenticateToken, async (req, res) => {
    try {
        const user = await db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);

        if (user.role === 'admin') {
            return res.json({ success: true, message: 'Admin bypass', credits: user.credits });
        }

        if (user.credits > 0) {
            await db.run('UPDATE users SET credits = credits - 1 WHERE id = ?', [req.user.id]);
            const updated = await db.get('SELECT credits FROM users WHERE id = ?', [req.user.id]);
            return res.json({ success: true, message: 'Credit consumed', credits: updated.credits });
        }

        res.status(403).json({ error: 'İşlem için yeterli krediniz bulunmamaktadır.', paymentRequired: true });

    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Admin: Make me rich
app.post('/api/admin/add-credits', authenticateToken, async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.sendStatus(403);
    }
    try {
        await db.run('UPDATE users SET credits = credits + 1000 WHERE id = ?', [req.user.id]);
        res.json({ success: true, message: 'Dev credits added' });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Admin: One-time password reset (recover access for an existing account).
// Protected by ADMIN_KEY env var (NOT JWT_SECRET). Caller must pass
//   { admin_key, username, new_password }
// Disable / delete this endpoint once the recovery is done by setting
// ADMIN_KEY to an empty string in Railway env — the endpoint will refuse
// to operate.
app.post('/api/_dev/reset-password', async (req, res) => {
    const { admin_key, username, new_password } = req.body || {};

    const expected = process.env.ADMIN_KEY;
    if (!expected) {
        return res.status(503).json({ error: 'ADMIN_KEY env is not configured on server.' });
    }
    if (admin_key !== expected) {
        return res.status(403).json({ error: 'Invalid admin key.' });
    }
    if (!username || !new_password) {
        return res.status(400).json({ error: 'username and new_password are required.' });
    }
    if (new_password.length < 6) {
        return res.status(400).json({ error: 'new_password must be at least 6 characters.' });
    }

    try {
        const existing = await db.get('SELECT id FROM users WHERE username = ?', [username]);
        if (!existing) {
            return res.status(404).json({ error: `User '${username}' not found.` });
        }
        const hashed = await bcrypt.hash(new_password, 10);
        await db.run(
            'UPDATE users SET password = ?, updated_at = NOW() WHERE username = ?',
            [hashed, username]
        );
        // Do NOT log the password, only the username.
        console.log(`[admin] password reset for user '${username}' at ${new Date().toISOString()}`);
        res.json({ success: true, message: `Password reset for '${username}'.` });

    } catch (e) {
        console.error('[admin] reset-password error:', e);
        res.status(500).json({ error: e.message });
    }
});

// 2026-09-26: Kontör tanımlama endpoint'i — admin tarafından kullanıcıya kredi ekler.
// Aynı ADMIN_KEY gate ile korunuyor. Production'da ADMIN_KEY bos ise calismaz.
app.post('/api/_dev/add-credits', async (req, res) => {
    const { admin_key, username, credits } = req.body || {};

    const expected = process.env.ADMIN_KEY;
    if (!expected) {
        return res.status(503).json({ error: 'ADMIN_KEY env is not configured on server.' });
    }
    if (admin_key !== expected) {
        return res.status(403).json({ error: 'Invalid admin key.' });
    }
    if (!username || typeof credits !== 'number' || credits <= 0) {
        return res.status(400).json({ error: 'username and positive credits number are required.' });
    }

    try {
        const user = await db.get('SELECT id, credits FROM users WHERE username = ?', [username]);
        if (!user) {
            return res.status(404).json({ error: `User '${username}' not found.` });
        }
        await db.run(
            'UPDATE users SET credits = credits + ?, updated_at = NOW() WHERE id = ?',
            [credits, user.id]
        );
        const updated = await db.get('SELECT credits FROM users WHERE id = ?', [user.id]);
        console.log(`[admin] ${credits} credits added to '${username}' (total=${updated.credits}) at ${new Date().toISOString()}`);
        res.json({
            success: true,
            message: `${credits} credits added to '${username}'.`,
            previousCredits: user.credits,
            newCredits: updated.credits,
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ============================================================================
// Sprint 1 (2026-10-02) — Designs CRUD API
// Kullanici tasarimlarini DB'de saklama, listeleme, guncelleme, silme.
// user_id JWT'den gelir — kullanicilar sadece kendi tasarimlarini gormeli/persist.
// ============================================================================

const serializeDesign = (row) => row ? ({
    id: row.id,
    user_id: row.user_id,
    name: row.name,
    module_id: row.module_id,
    xslt_content: row.xslt_content,
    custom_content: row.custom_content,
    base_xslt: row.base_xslt || null,
    theme_color: row.theme_color,
    sections: row.sections_json || null,   // JSONB -> otomatik parse
    status: row.status,
    design_key: row.design_key || null,
    license_tax_id: row.license_tax_id || null,
    xml_content: row.xml_content || null,
    paid: !!row.paid_at,
    paid_at: row.paid_at || null,
    download_count: row.download_count || 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
    expires_at: row.expires_at || null,
    purged: !!row.purged_at,
}) : null;

const EXPIRED_MESSAGE = `Bu tasarimin ${DESIGN_RETENTION_DAYS} gunluk saklama suresi doldu ve dosyasi silindi. Onayli tasarimsa elinizdeki XSLT dosyasi calismaya devam eder.`;

// POST /api/designs — Yeni tasarim olustur
app.post('/api/designs', authenticateToken, async (req, res) => {
    const { name, module_id, xslt_content, custom_content, theme_color, sections, xml_content } = req.body || {};

    if (!name || !module_id) {
        return res.status(400).json({ error: 'name ve module_id zorunludur.' });
    }
    if (name.length > 200) {
        return res.status(400).json({ error: 'Tasarim adi 200 karakteri asmamali.' });
    }

    try {
        const sectionsJson = sections ? JSON.stringify(sections) : null;
        const baseXslt = xslt_content || custom_content || null;
        const result = await db.run(
            `INSERT INTO designs (user_id, name, module_id, xslt_content, custom_content, base_xslt, theme_color, sections_json, xml_content)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?)`,
            [req.user.id, name, module_id, xslt_content || null, custom_content || null, baseXslt, theme_color || null, sectionsJson, xml_content || null]
        );
        const created = await db.get('SELECT * FROM designs WHERE id = ?', [result.lastID]);
        // eslint-disable-next-line no-console
        console.log(`[designs] user=${req.user.id} created design #${result.lastID} (${name})`);
        res.json({ success: true, design: serializeDesign(created) });
    } catch (e) {
        console.error('[designs] create error:', e);
        res.status(500).json({ error: e.message });
    }
});

// GET /api/designs — Kullanicinin tum tasarimlari (en yeni ustte)
app.get('/api/designs', authenticateToken, async (req, res) => {
    try {
        const rows = await db.all(
            `SELECT * FROM designs WHERE user_id = ? AND purged_at IS NULL AND expires_at > NOW() ORDER BY updated_at DESC LIMIT 200`,
            [req.user.id]
        );
        res.json({ designs: rows.map(serializeDesign) });
    } catch (e) {
        console.error('[designs] list error:', e);
        res.status(500).json({ error: e.message });
    }
});

// GET /api/designs/:id — Tek tasarim (sadece sahibi)
app.get('/api/designs/:id', authenticateToken, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Gecersiz tasarim id.' });
    }
    try {
        const row = await db.get('SELECT * FROM designs WHERE id = ?', [id]);
        if (!row) return res.status(404).json({ error: 'Tasarim bulunamadi.' });
        if (row.user_id !== req.user.id) return res.status(403).json({ error: 'Bu tasarima erisim yetkiniz yok.' });
        if (row.purged_at) return res.status(410).json({ error: EXPIRED_MESSAGE });
        res.json({ design: serializeDesign(row) });
    } catch (e) {
        console.error('[designs] get error:', e);
        res.status(500).json({ error: e.message });
    }
});

// PUT /api/designs/:id — Guncelle (sadece sahibi)
app.put('/api/designs/:id', authenticateToken, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Gecersiz tasarim id.' });
    }
    const { name, xslt_content, custom_content, theme_color, sections, status, xml_content } = req.body || {};
    try {
        const existing = await db.get('SELECT * FROM designs WHERE id = ?', [id]);
        if (!existing) return res.status(404).json({ error: 'Tasarim bulunamadi.' });
        if (existing.user_id !== req.user.id) return res.status(403).json({ error: 'Bu tasarimi guncelleme yetkiniz yok.' });
        if (existing.paid_at && (xslt_content !== undefined || xml_content !== undefined || custom_content !== undefined || sections !== undefined)) {
            return res.status(403).json({ error: 'Onaylanmis (satin alinmis) tasarim duzenlenemez; yalnizca indirilebilir.' });
        }

        const updates = [];
        const params = [];
        if (name !== undefined) { updates.push('name = ?'); params.push(name); }
        if (xslt_content !== undefined) { updates.push('xslt_content = ?'); params.push(xslt_content); }
        if (custom_content !== undefined) { updates.push('custom_content = ?'); params.push(custom_content); }
        if (!existing.base_xslt) {
            const nextBase = (typeof xslt_content === 'string' && xslt_content)
                || (typeof custom_content === 'string' && custom_content)
                || existing.xslt_content
                || existing.custom_content
                || null;
            if (nextBase) { updates.push('base_xslt = COALESCE(base_xslt, ?)'); params.push(nextBase); }
        }
        if (theme_color !== undefined) { updates.push('theme_color = ?'); params.push(theme_color); }
        if (sections !== undefined) { updates.push('sections_json = ?::jsonb'); params.push(JSON.stringify(sections)); }
        if (status !== undefined) { updates.push('status = ?'); params.push(status); }
        if (xml_content !== undefined) { updates.push('xml_content = ?'); params.push(xml_content); }
        if (updates.length === 0) {
            return res.status(400).json({ error: 'Guncellenecek alan belirtilmedi.' });
        }
        updates.push('updated_at = NOW()');
        params.push(id);

        await db.run(`UPDATE designs SET ${updates.join(', ')} WHERE id = ?`, params);
        const updated = await db.get('SELECT * FROM designs WHERE id = ?', [id]);
        // eslint-disable-next-line no-console
        console.log(`[designs] user=${req.user.id} updated design #${id}`);
        res.json({ success: true, design: serializeDesign(updated) });
    } catch (e) {
        console.error('[designs] update error:', e);
        res.status(500).json({ error: e.message });
    }
});

// DELETE /api/designs/:id — Sil (sadece sahibi)
app.delete('/api/designs/:id', authenticateToken, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Gecersiz tasarim id.' });
    }
    try {
        const existing = await db.get('SELECT * FROM designs WHERE id = ?', [id]);
        if (!existing) return res.status(404).json({ error: 'Tasarim bulunamadi.' });
        if (existing.user_id !== req.user.id) return res.status(403).json({ error: 'Bu tasarimi silme yetkiniz yok.' });

        // Onaylı tasarımın satırı lisans mührü için kalır (server/design-retention.js).
        if (existing.paid_at) await db.run(PURGE_PAID_DESIGN_SQL, [id]);
        else await db.run('DELETE FROM designs WHERE id = ?', [id]);
        // eslint-disable-next-line no-console
        console.log(`[designs] user=${req.user.id} deleted design #${id} (${existing.name})`);
        res.json({ success: true, message: 'Tasarim silindi.' });
    } catch (e) {
        console.error('[designs] delete error:', e);
        res.status(500).json({ error: e.message });
    }
});

// Onaylanan XSLT'ye yazılan tasarım anahtarı. Onaylı tasarım kilitlidir:
// anahtarlı dosya editöre alınmaz, yalnızca saklanan hali tekrar indirilir.
const DESIGN_KEY_RE = /edesign-key:\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const DESIGN_KEY_COMMENT_RE = /<!--\s*edesign-key:[^>]*?-->[ \t]*\r?\n?/gi;
const embedDesignKey = (xslt, key) => {
    const clean = xslt.replace(/^(?:\uFEFF|\u00EF\u00BB\u00BF)+/, '').replace(DESIGN_KEY_COMMENT_RE, '');
    const comment = `<!-- edesign-key:${key} | Onaylanmis tasarim. Tasarimcida tekrar duzenlenemez. Tasarimlar olusturulduktan ${DESIGN_RETENTION_DAYS} gun sonra hesaptan silinir; bu dosyayi saklayin. -->\n`;
    const decl = clean.match(/^\uFEFF?\s*<\?xml[^?]*\?>[ \t]*\r?\n?/);
    return decl ? clean.slice(0, decl[0].length) + comment + clean.slice(decl[0].length) : comment + clean;
};

// GET /api/designs/by-key/:key — Yüklenen dosyadaki anahtarın tasarımı (sadece sahibi)
app.get('/api/designs/by-key/:key', authenticateToken, async (req, res) => {
    const key = String(req.params.key || '');
    if (!DESIGN_KEY_RE.test(`edesign-key:${key}`)) return res.status(400).json({ error: 'Gecersiz tasarim anahtari.' });
    try {
        const row = await db.get('SELECT * FROM designs WHERE design_key = ? AND user_id = ?', [key, req.user.id]);
        if (!row) return res.status(404).json({ error: 'Bu anahtara ait tasariminiz bulunamadi.' });
        res.json({ design: serializeDesign(row) });
    } catch (e) {
        console.error('[designs] by-key error:', e);
        res.status(500).json({ error: e.message });
    }
});

// POST /api/designs/export — Onay: 1 tasarım hakkı düşer, XSLT lisans
// VKN/TCKN'sine kilitlenir, içerik ve önizleme XML'i saklanır, anahtar XSLT'ye
// yazılıp geri döner. Onaylı tasarımda (paid_at dolu) gönderilen içerik yok
// sayılır, saklanan dosya ücretsiz döner.
app.post('/api/designs/export', authenticateToken, async (req, res) => {
    const { design_id, design_key, name, module_id, xslt_content, xml_content, license_tax_id } = req.body || {};
    if (typeof xslt_content !== 'string' || !xslt_content.trim()) {
        return res.status(400).json({ error: 'xslt_content zorunludur.' });
    }
    if (!module_id) return res.status(400).json({ error: 'module_id zorunludur.' });
    const designName = String(name || 'Tasarim').slice(0, 200);
    const xml = typeof xml_content === 'string' ? xml_content : null;

    const client = await db.pool.connect();
    try {
        await client.query('BEGIN');
        const user = (await client.query('SELECT id, role, credits FROM users WHERE id = $1 FOR UPDATE', [req.user.id])).rows[0];
        if (!user) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Kullanici bulunamadi.' });
        }

        const findBy = async (column, value) => (await client.query(
            `SELECT * FROM designs WHERE ${column} = $1 AND user_id = $2 FOR UPDATE`, [value, user.id]
        )).rows[0] || null;
        let existing = null;
        const id = Number(design_id);
        if (Number.isInteger(id) && id > 0) existing = await findBy('id', id);
        const keyInFile = xslt_content.match(DESIGN_KEY_RE)?.[1];
        for (const k of [design_key, keyInFile]) {
            if (!existing && typeof k === 'string' && k) existing = await findBy('design_key', k);
        }

        let credits = user.credits;
        if (existing?.paid_at && existing.purged_at) {
            await client.query('ROLLBACK');
            return res.status(410).json({ error: EXPIRED_MESSAGE });
        }
        if (existing?.paid_at) {
            // Onaylı tasarım kilitli: gönderilen içerik yok sayılır, saklanan dosya verilir.
            const row = (await client.query(
                `UPDATE designs SET download_count = download_count + 1, updated_at = NOW() WHERE id = $1 RETURNING *`,
                [existing.id]
            )).rows[0];
            await client.query('COMMIT');
            console.log(`[designs] user=${user.id} re-download design #${row.id}`);
            return res.json({ success: true, charged: false, credits, design: serializeDesign(row) });
        }

        const taxId = normalizeLicenseId(license_tax_id);
        if (!isValidLicenseId(taxId)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Tasarimin kullanilacagi gecerli bir VKN (10 hane), TCKN (11 hane), ulke onekli KDV numarasi (or. IE1234567T) ya da ulusal vergi numarasi (or. US123456789, RU7701234567, GSTIN, USCC, CNPJ) girin.' });
        }
        // Önceki onaydan kalan kilit varsa temizle — düzenlenmiş taslak yeniden onaylanabilir (1 hak).
        const unlocked = hasLicenseLock(xslt_content) ? stripLicenseLock(xslt_content) : xslt_content;
        if (hasLicenseLock(unlocked)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Bu dosyadaki eski lisans kilidi temizlenemedi; destek ile iletisime gecin.' });
        }
        const licenseToken = existing?.license_token || randomBytes(16).toString('hex');
        let lockedXslt;
        try {
            lockedXslt = applyLicenseLock(unlocked, taxId);
        } catch (e) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Lisans kilidi eklenemedi: ${e.message}` });
        }

        let charged = false;
        if (user.role !== 'admin') {
            if (user.credits <= 0) {
                await client.query('ROLLBACK');
                return res.status(402).json({ error: 'Tasarimi indirmek icin tasarim hakkiniz kalmadi.', paymentRequired: true });
            }
            credits = (await client.query('UPDATE users SET credits = credits - 1 WHERE id = $1 RETURNING credits', [user.id])).rows[0].credits;
            charged = true;
        }

        const key = existing?.design_key || randomUUID();
        const content = embedDesignKey(lockedXslt, key);
        const baseXml = xml ?? existing?.xml_content ?? null;
        const previewXml = baseXml ? withIssuerTaxId(baseXml, taxId) : null;
        const row = existing
            ? (await client.query(
                `UPDATE designs SET name = $1, module_id = $2, xslt_content = $3, xml_content = COALESCE($4, xml_content),
                        design_key = $5, paid_at = COALESCE(paid_at, NOW()), status = 'downloaded',
                        download_count = download_count + 1, license_tax_id = $7, license_token = $8, updated_at = NOW()
                  WHERE id = $6 RETURNING *`,
                [designName, module_id, content, previewXml, key, existing.id, taxId, licenseToken]
            )).rows[0]
            : (await client.query(
                `INSERT INTO designs (user_id, name, module_id, xslt_content, xml_content, base_xslt, design_key, paid_at, status, download_count, license_tax_id, license_token)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), 'downloaded', 1, $8, $9) RETURNING *`,
                [user.id, designName, module_id, content, previewXml, xslt_content, key, taxId, licenseToken]
            )).rows[0];
        await client.query('COMMIT');
        console.log(`[designs] user=${user.id} export design #${row.id} charged=${charged}`);
        res.json({ success: true, charged, credits, design: serializeDesign(row) });
    } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[designs] export error:', e);
        res.status(500).json({ error: e.message });
    } finally {
        client.release();
    }
});

// ============================================================================
// Paket satın alma — PayTR iFrame API (server/paytr.js)
// ============================================================================

// Tek seferlik paket; src/pricing.ts → PACKAGES_PLANS ile aynı tutulmalı.
// price: TL fiyatı (asistan / yönetim ekranı); prices: para birimine göre KDV dahil satış fiyatı.
const PACKAGE_PRICES = {
    one: { name: 'One', price: '3000', prices: { TRY: '3000', EUR: '59', GBP: '51' }, credits: 1 },
    basic: { name: 'Basic', price: '10000', prices: { TRY: '10000', EUR: '199', GBP: '169' }, credits: 10 },
    pro: { name: 'Pro', price: '15000', prices: { TRY: '15000', EUR: '399', GBP: '339' }, credits: 25 },
};

// Ödeme dönüş adresi izinli bir ön yüz değilse kullanılacak varsayılan (GitHub Pages).
const FRONTEND_URL = (process.env.FRONTEND_URL || 'https://consulate67-lab.github.io/edesign-deploy/').replace(/\/?$/, '/');

// GET /api/payment/packages — Paketler (frontend testable).
app.get('/api/payment/packages', (_req, res) => {
    res.json({ packages: Object.entries(PACKAGE_PRICES).map(([id, p]) => ({
        id,
        name: p.name,
        price: p.price,
        prices: p.prices,
        credits: p.credits,
    })) });
});
