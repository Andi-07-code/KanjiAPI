// Membaca file .env tanpa package tambahan (dotenv tidak diperbolehkan).
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");

function loadEnvFile(file = path.join(ROOT, ".env")) {
    let text;

    try {
        text = fs.readFileSync(file, "utf8");
    } catch {
        return; // .env tidak ada: nilai dibaca dari environment saja.
    }

    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();

        if (!line || line.startsWith("#")) continue;

        const eq = line.indexOf("=");
        if (eq === -1) continue;

        const key = line.slice(0, eq).trim();
        let value = line.slice(eq + 1).trim();

        if (
            (value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))
        ) {
            value = value.slice(1, -1);
        }

        // Variabel yang sudah ada di environment tidak ditimpa.
        if (process.env[key] === undefined) {
            process.env[key] = value;
        }
    }
}

function getConfig() {
    const env = process.env;

    return {
        port: Number(env.PORT) || 3000,
        apiKey: env.API_KEY,
        jwtSecret: env.JWT_SECRET,
        tokenTtlSeconds: Number(env.TOKEN_TTL_SECONDS) || 3600,
        dataDir: env.DATA_DIR || path.join(ROOT, "data"),
        seedAdminPassword: env.SEED_ADMIN_PASSWORD,
        seedMemberPassword: env.SEED_MEMBER_PASSWORD,
        kanjiApiBase: env.KANJIAPI_BASE || "https://kanjiapi.dev/v1",
        myMemoryBase: env.MYMEMORY_BASE || "https://api.mymemory.translated.net",
        myMemoryEmail: env.MYMEMORY_EMAIL || "",
        publicApiTimeoutMs: Number(env.PUBLIC_API_TIMEOUT_MS) || 5000,
        // Tanggal penghentian /v1 (format HTTP-date, dipakai pada header Sunset).
        v1Sunset: env.V1_SUNSET || "Wed, 30 Jun 2027 23:59:59 GMT"
    };
}

function validateConfig(cfg) {
    const masalah = [];

    if (!cfg.apiKey || cfg.apiKey.length < 12) {
        masalah.push("API_KEY belum diisi (minimal 12 karakter).");
    }

    if (!cfg.jwtSecret || cfg.jwtSecret.length < 24) {
        masalah.push("JWT_SECRET belum diisi (minimal 24 karakter).");
    }

    if (masalah.length > 0) {
        throw new Error(
            "Konfigurasi tidak lengkap:\n- " + masalah.join("\n- ") +
            "\nSalin .env.example menjadi .env lalu isi nilainya."
        );
    }
}

module.exports = { ROOT, loadEnvFile, getConfig, validateConfig };
