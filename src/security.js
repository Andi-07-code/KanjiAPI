// Keamanan: API key, hash password (scrypt), token bertanda tangan (JWT HS256), role.
const crypto = require("crypto");
const { HttpError } = require("./http");

/* ---------- Hash password ---------- */

function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const key = crypto.scryptSync(password, salt, 64);

    return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

function verifyPassword(password, stored) {
    const [skema, saltHex, keyHex] = String(stored).split("$");

    if (skema !== "scrypt" || !saltHex || !keyHex) return false;

    const expected = Buffer.from(keyHex, "hex");
    const actual = crypto.scryptSync(
        password,
        Buffer.from(saltHex, "hex"),
        expected.length
    );

    return crypto.timingSafeEqual(actual, expected);
}

/* ---------- API key ---------- */

function safeEqual(a, b) {
    // Hash dahulu agar panjang sama dan perbandingan konstan waktu.
    const ha = crypto.createHash("sha256").update(String(a)).digest();
    const hb = crypto.createHash("sha256").update(String(b)).digest();

    return crypto.timingSafeEqual(ha, hb);
}

function requireApiKey(req, cfg) {
    const key = req.headers["x-api-key"];

    if (!key || !safeEqual(key, cfg.apiKey)) {
        throw new HttpError(401, "API key tidak ada atau tidak valid.");
    }
}

/* ---------- Token (JWT HS256) ---------- */

const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");

function sign(data, secret) {
    return crypto.createHmac("sha256", secret).update(data).digest("base64url");
}

function signToken(payload, secret, ttlSeconds) {
    const now = Math.floor(Date.now() / 1000);
    const header = b64({ alg: "HS256", typ: "JWT" });
    const body = b64({ ...payload, iat: now, exp: now + ttlSeconds });
    const data = `${header}.${body}`;

    return `${data}.${sign(data, secret)}`;
}

function verifyToken(token, secret) {
    const tidakValid = new HttpError(
        401,
        "Token tidak valid atau sudah kedaluwarsa.",
        { "WWW-Authenticate": "Bearer" }
    );

    const parts = String(token).split(".");
    if (parts.length !== 3) throw tidakValid;

    const [header, body, signature] = parts;

    let head;
    let payload;

    try {
        head = JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
        payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    } catch {
        throw tidakValid;
    }

    // Hanya HS256 yang diterima (menolak alg "none").
    if (head.alg !== "HS256") throw tidakValid;

    if (!safeEqual(signature, sign(`${header}.${body}`, secret))) {
        throw tidakValid;
    }

    if (typeof payload.exp !== "number" || payload.exp < Date.now() / 1000) {
        throw tidakValid;
    }

    return payload;
}

function authenticate(req, cfg) {
    const header = req.headers.authorization || "";
    const match = header.match(/^Bearer\s+(.+)$/i);

    if (!match) {
        throw new HttpError(
            401,
            "Token tidak ada. Login dahulu lalu kirim header Authorization: Bearer <token>.",
            { "WWW-Authenticate": "Bearer" }
        );
    }

    const payload = verifyToken(match[1], cfg.jwtSecret);

    return { id: payload.sub, username: payload.username, role: payload.role };
}

/* ---------- Role dan hak akses ---------- */

const ROLE_ADMIN = "admin";
const ROLE_MEMBER = "member";

// Satu tabel aturan akses yang dipakai REST maupun GraphQL.
const POLICY = {
    "kanji:read": [ROLE_ADMIN, ROLE_MEMBER],
    "kanji:create": [ROLE_ADMIN],
    "kanji:update": [ROLE_ADMIN, ROLE_MEMBER],
    "kanji:delete": [ROLE_ADMIN],
    "kanji:retranslate": [ROLE_ADMIN],
    "deck:read": [ROLE_ADMIN, ROLE_MEMBER],
    "deck:write": [ROLE_ADMIN]
};

function authorize(user, action) {
    if (!user) {
        throw new HttpError(401, "Login diperlukan.");
    }

    const allowed = POLICY[action] || [];

    if (!allowed.includes(user.role)) {
        throw new HttpError(
            403,
            `Role '${user.role}' tidak berhak menjalankan aksi ini.`
        );
    }
}

/* ---------- Pembatas percobaan login ---------- */

const MAX_GAGAL = 5;
const JENDELA_MS = 60_000;
const percobaan = new Map();

function cekBatasLogin(key) {
    const item = percobaan.get(key);

    if (item && item.resetAt > Date.now() && item.count >= MAX_GAGAL) {
        const detik = Math.ceil((item.resetAt - Date.now()) / 1000);

        throw new HttpError(
            429,
            "Terlalu banyak percobaan login gagal. Coba lagi nanti.",
            { "Retry-After": String(detik) }
        );
    }
}

function catatLoginGagal(key) {
    const sekarang = Date.now();
    const item = percobaan.get(key);

    if (!item || item.resetAt <= sekarang) {
        percobaan.set(key, { count: 1, resetAt: sekarang + JENDELA_MS });
    } else {
        item.count += 1;
    }
}

function catatLoginBerhasil(key) {
    percobaan.delete(key);
}

module.exports = {
    hashPassword,
    verifyPassword,
    requireApiKey,
    signToken,
    verifyToken,
    authenticate,
    authorize,
    cekBatasLogin,
    catatLoginGagal,
    catatLoginBerhasil,
    ROLE_ADMIN,
    ROLE_MEMBER
};
