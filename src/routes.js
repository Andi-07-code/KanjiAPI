// Router: /v1 (deprecated), /v2, /v2/auth/login, /graphql, dan halaman web /app.
const fs = require("fs/promises");
const path = require("path");
const { HttpError, sendJson, readJsonBody } = require("./http");
const { requireApiKey, authenticate, cekBatasLogin, catatLoginGagal, catatLoginBerhasil } = require("./security");
const { executeGraphql } = require("./graphql");
const { SUMBER } = require("./publicApis");
const { ROOT } = require("./config");

/* ---------- Bentuk data v1 (sama persis dengan Project Based 1) ---------- */

function keBentukV1(k) {
    return {
        id: k.id,
        kanji: k.kanji,
        meanings: k.arti.en,
        kun_readings: k.bacaan.kun,
        on_readings: k.bacaan.on,
        stroke_count: k.stroke_count,
        grade: k.grade,
        jlpt: k.jlpt,
        status: k.status,
        review_count: k.review_count,
        catatan: k.catatan,
        ditambahkan: k.ditambahkan
    };
}

/* ---------- Pembantu respons v2 ---------- */

const ok = (data, meta = {}, status = 200, headers = {}) => ({
    status,
    body: { data, meta },
    headers
});

const metaKanji = (extra = {}) => ({ ...extra, sumber: SUMBER });

function createRouter({ cfg, services }) {
    /* ---------- Daftar rute ---------- */

    const routes = [];
    const route = (method, pattern, handler) =>
        routes.push({ method, parts: pattern.split("/").filter(Boolean), handler });

    // ----- v1: hanya GET, bentuk data lama -----
    route("GET", "/v1/kanji", async ({ user, query }) => {
        const data = await services.listKanji({ status: query.get("status") ?? undefined }, user);

        return { status: 200, body: data.map(keBentukV1) };
    });

    route("GET", "/v1/kanji/random", async ({ user }) => ({
        status: 200,
        body: keBentukV1(await services.randomKanji(user))
    }));

    route("GET", "/v1/kanji/:id", async ({ user, params }) => ({
        status: 200,
        body: keBentukV1(await services.getKanji(params.id, user))
    }));

    // ----- v2: kanji -----
    route("GET", "/v2/kanji", async ({ user, query }) => {
        const data = await services.listKanji(
            {
                status: query.get("status") ?? undefined,
                deckId: query.get("deck_id") ?? undefined
            },
            user
        );

        return ok(data, metaKanji({ total: data.length }));
    });

    route("POST", "/v2/kanji", async ({ user, body }) => {
        const kartu = await services.createKanji(body, user);

        return ok(kartu, metaKanji(), 201, { Location: `/v2/kanji/${kartu.id}` });
    });

    route("GET", "/v2/kanji/random", async ({ user }) =>
        ok(await services.randomKanji(user), metaKanji())
    );

    route("GET", "/v2/kanji/:id", async ({ user, params }) =>
        ok(await services.getKanji(params.id, user), metaKanji())
    );

    route("PUT", "/v2/kanji/:id", async ({ user, params, body }) =>
        ok(await services.updateKanji(params.id, body, user), metaKanji())
    );

    route("DELETE", "/v2/kanji/:id", async ({ user, params }) =>
        ok(await services.deleteKanji(params.id, user), { pesan: "Kartu kanji berhasil dihapus." })
    );

    route("POST", "/v2/kanji/:id/terjemahkan", async ({ user, params }) =>
        ok(await services.retranslateKanji(params.id, user), metaKanji())
    );

    // ----- v2: deck -----
    route("GET", "/v2/decks", async ({ user }) => {
        const data = await services.listDecks(user);

        return ok(data, { total: data.length });
    });

    route("POST", "/v2/decks", async ({ user, body }) => {
        const deck = await services.createDeck(body, user);

        return ok(deck, {}, 201, { Location: `/v2/decks/${deck.id}` });
    });

    route("GET", "/v2/decks/:id", async ({ user, params }) =>
        ok(await services.getDeck(params.id, user))
    );

    route("PUT", "/v2/decks/:id", async ({ user, params, body }) =>
        ok(await services.updateDeck(params.id, body, user))
    );

    route("DELETE", "/v2/decks/:id", async ({ user, params }) =>
        ok(await services.deleteDeck(params.id, user), { pesan: "Deck berhasil dihapus." })
    );

    route("GET", "/v2/decks/:id/kanji", async ({ user, params }) => {
        const data = await services.listKanjiDalamDeck(params.id, user);

        return ok(data, metaKanji({ total: data.length }));
    });

    /* ---------- Pencocokan rute ---------- */

    function cocokkan(segments, method) {
        const kandidat = [];

        for (const r of routes) {
            if (r.parts.length !== segments.length) continue;

            const params = {};
            let cocok = true;

            r.parts.forEach((bagian, i) => {
                if (bagian.startsWith(":")) params[bagian.slice(1)] = segments[i];
                else if (bagian !== segments[i]) cocok = false;
            });

            if (cocok) {
                kandidat.push({ r, params, statis: r.parts.filter((b) => !b.startsWith(":")).length });
            }
        }

        if (kandidat.length === 0) return { status: 404 };

        // Rute yang lebih spesifik (mis. /kanji/random) menang atas /kanji/:id.
        const terbaik = Math.max(...kandidat.map((k) => k.statis));
        const sesuai = kandidat.filter((k) => k.statis === terbaik);
        const dipilih = sesuai.find((k) => k.r.method === method);

        if (dipilih) return { status: 200, ...dipilih };

        return { status: 405, allow: [...new Set(sesuai.map((k) => k.r.method))] };
    }

    /* ---------- Penanganan permintaan ---------- */

    async function kirimHalamanWeb(res) {
        const html = await fs.readFile(path.join(ROOT, "public", "index.html"));

        res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "X-Content-Type-Options": "nosniff"
        });
        res.end(html);
    }

    async function tangani(req, res) {
        let url;

        try {
            url = new URL(req.url, "http://localhost");
        } catch {
            throw new HttpError(400, "URL tidak valid.");
        }

        const pathname = url.pathname;

        // Halaman web statis: satu-satunya jalur tanpa API key (isinya hanya HTML;
        // seluruh data tetap diambil lewat API yang wajib memakai API key dan token).
        if (req.method === "GET" && (pathname === "/" || pathname === "/app")) {
            if (pathname === "/") {
                res.writeHead(302, { Location: "/app" });
                res.end();
                return;
            }

            await kirimHalamanWeb(res);
            return;
        }

        // Semua request lain wajib membawa API key.
        requireApiKey(req, cfg);

        const segments = pathname.split("/").filter(Boolean);
        const isV1 = segments[0] === "v1";

        const tambahan = isV1
            ? {
                  Deprecation: "true",
                  Sunset: cfg.v1Sunset,
                  Link: '</v2/kanji>; rel="successor-version"'
              }
            : {};

        try {
            // Login: butuh API key, belum butuh token.
            if (pathname.replace(/\/$/, "") === "/v2/auth/login") {
                if (req.method !== "POST") {
                    throw new HttpError(405, "Metode HTTP tidak diizinkan.", { Allow: "POST" });
                }

                const body = await readJsonBody(req);
                const kunci = `${req.socket.remoteAddress}|${body && body.username}`;

                cekBatasLogin(kunci);

                try {
                    const hasil = await services.login(body);

                    catatLoginBerhasil(kunci);
                    sendJson(res, 200, hasil);
                } catch (error) {
                    if (error.statusCode === 401) catatLoginGagal(kunci);
                    throw error;
                }

                return;
            }

            // GraphQL: butuh API key dan token.
            if (pathname.replace(/\/$/, "") === "/graphql") {
                if (req.method !== "POST") {
                    throw new HttpError(405, "Metode HTTP tidak diizinkan.", { Allow: "POST" });
                }

                const user = authenticate(req, cfg);
                const body = await readJsonBody(req);
                const hasil = await executeGraphql(body, user, services);

                sendJson(res, hasil.status, hasil.body);
                return;
            }

            if (segments[0] !== "v1" && segments[0] !== "v2") {
                throw new HttpError(404, "Endpoint tidak ditemukan.");
            }

            // /v1 dan /v2 butuh token.
            const user = authenticate(req, cfg);
            const cocok = cocokkan(segments, req.method);

            if (cocok.status === 404) throw new HttpError(404, "Endpoint tidak ditemukan.");

            if (cocok.status === 405) {
                throw new HttpError(405, "Metode HTTP tidak diizinkan.", { Allow: cocok.allow.join(", ") });
            }

            let body = null;

            if (req.method === "POST" || req.method === "PUT") {
                body = await readJsonBody(req);

                // POST /v2/kanji/:id/terjemahkan tidak memerlukan body.
                const tanpaBody = cocok.r.parts[cocok.r.parts.length - 1] === "terjemahkan";

                if (!tanpaBody && (body === null || typeof body !== "object" || Array.isArray(body))) {
                    throw new HttpError(400, "Body harus berupa objek JSON.");
                }
            }

            const hasil = await cocok.r.handler({
                user,
                params: cocok.params,
                query: url.searchParams,
                body: body || {}
            });

            sendJson(res, hasil.status, hasil.body, { ...tambahan, ...(hasil.headers || {}) });
        } catch (error) {
            // Header deprecation tetap dibawa pada respons error /v1.
            if (error instanceof HttpError) {
                error.headers = { ...tambahan, ...error.headers };
            }

            throw error;
        }
    }

    return tangani;
}

module.exports = { createRouter };
