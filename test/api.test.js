// Pengujian otomatis (node --test). Dua public API diganti server tiruan lokal,
// sehingga pengujian berjalan tanpa internet dan tanpa menghabiskan kuota MyMemory.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { createApp } = require("../src/app");
const { getConfig } = require("../src/config");
const { signToken } = require("../src/security");

const API_KEY = "kunci-uji-12345";
const SECRET = "rahasia-uji-minimal-24-karakter-xx";

let gqlTersedia = true;
try { require("graphql"); } catch { gqlTersedia = false; }

/* ---------- Server tiruan public API ---------- */

let modeMyMemory = "ok"; // ok | gagal | kuota | lambat
const KANJI_TIRUAN = {
    "山": { kanji: "山", meanings: ["mountain"], kun_readings: ["やま"], on_readings: ["サン", "セン"], stroke_count: 3, grade: 1, jlpt: 5 },
    "犬": { kanji: "犬", meanings: ["dog"], kun_readings: ["いぬ"], on_readings: ["ケン"], stroke_count: 4, grade: 1, jlpt: 5 },
    "川": { kanji: "川", meanings: ["river"], kun_readings: ["かわ"], on_readings: ["セン"], stroke_count: 3, grade: 1, jlpt: 5 },
    "月": { kanji: "月", meanings: ["moon"], kun_readings: ["つき"], on_readings: ["ゲツ"], stroke_count: 4, grade: 1, jlpt: 5 }
};
const KAMUS = { mountain: "Gunung", dog: "Anjing", river: "Sungai", moon: "Bulan" };

function mulaiTiruan() {
    return new Promise((resolve) => {
        const server = http.createServer((req, res) => {
            const url = new URL(req.url, "http://x");

            if (url.pathname.startsWith("/kanji/")) {
                const k = decodeURIComponent(url.pathname.slice(7));
                const data = KANJI_TIRUAN[k];

                res.writeHead(data ? 200 : 404, { "Content-Type": "application/json" });
                res.end(JSON.stringify(data || { error: "tidak ada" }));
                return;
            }

            if (url.pathname === "/get") {
                const kirim = (status, body) => {
                    res.writeHead(status, { "Content-Type": "application/json" });
                    res.end(JSON.stringify(body));
                };

                if (modeMyMemory === "gagal") return kirim(500, { error: "rusak" });
                if (modeMyMemory === "kuota") {
                    return kirim(200, {
                        responseData: { translatedText: "MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY." },
                        responseStatus: 429
                    });
                }
                if (modeMyMemory === "lambat") return setTimeout(() => kirim(200, {}), 1500);

                const q = url.searchParams.get("q");
                return kirim(200, { responseData: { translatedText: KAMUS[q] || q }, responseStatus: 200 });
            }

            res.writeHead(404);
            res.end();
        });

        server.listen(0, "127.0.0.1", () => resolve(server));
    });
}

/* ---------- Penyiapan ---------- */

let tiruan, server, base, dataDir, cfg;
let tokenAdmin, tokenMember;

async function nyalakan(overrides = {}) {
    const s = await createApp({ ...cfg, ...overrides });

    await new Promise((r) => s.listen(0, "127.0.0.1", r));

    return s;
}

const alamat = (s) => `http://127.0.0.1:${s.address().port}`;

async function panggil(method, jalur, { key = API_KEY, token, body, basis } = {}) {
    const headers = {};

    if (key) headers["X-API-Key"] = key;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const res = await fetch((basis || base) + jalur, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body)
    });

    let json = null;
    try { json = await res.json(); } catch { /* tanpa body */ }

    return { status: res.status, headers: res.headers, json };
}

async function login(username, password) {
    const r = await panggil("POST", "/v2/auth/login", { body: { username, password } });

    assert.equal(r.status, 200);

    return r.json.token;
}

before(async () => {
    tiruan = await mulaiTiruan();
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kanjiapi-"));

    for (const f of ["kanji.json", "decks.json"]) {
        fs.copyFileSync(path.join(__dirname, "..", "data", f), path.join(dataDir, f));
    }

    const port = tiruan.address().port;

    cfg = {
        ...getConfig(),
        apiKey: API_KEY,
        jwtSecret: SECRET,
        dataDir,
        seedAdminPassword: "Admin#Uji1",
        seedMemberPassword: "Pelajar#Uji1",
        kanjiApiBase: `http://127.0.0.1:${port}`,
        myMemoryBase: `http://127.0.0.1:${port}`,
        publicApiTimeoutMs: 400,
        tokenTtlSeconds: 3600
    };

    server = await nyalakan();
    base = alamat(server);
    tokenAdmin = await login("admin", "Admin#Uji1");
    tokenMember = await login("pelajar", "Pelajar#Uji1");
});

after(() => {
    server.close();
    tiruan.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
});

/* ---------- Keamanan ---------- */

test("request tanpa API key ditolak 401 (juga untuk login dan GraphQL)", async () => {
    assert.equal((await panggil("GET", "/v2/kanji", { key: null, token: tokenAdmin })).status, 401);
    assert.equal((await panggil("POST", "/v2/auth/login", { key: null, body: { username: "admin", password: "x" } })).status, 401);
    assert.equal((await panggil("POST", "/graphql", { key: null, token: tokenAdmin, body: { query: "{ semuaDeck { id } }" } })).status, 401);
    assert.equal((await panggil("GET", "/v2/kanji", { key: "salah", token: tokenAdmin })).status, 401);
});

test("login: password salah 401, body kosong 400, hasil memuat role", async () => {
    assert.equal((await panggil("POST", "/v2/auth/login", { body: { username: "admin", password: "salah" } })).status, 401);
    assert.equal((await panggil("POST", "/v2/auth/login", { body: { username: "admin" } })).status, 400);

    const r = await panggil("POST", "/v2/auth/login", { body: { username: "pelajar", password: "Pelajar#Uji1" } });

    assert.equal(r.json.role, "member");
    assert.equal(r.json.token_type, "Bearer");
    assert.equal(r.json.expires_in, 3600);
});

test("password tersimpan sebagai hash scrypt", () => {
    const teks = fs.readFileSync(path.join(dataDir, "users.json"), "utf8");

    assert.match(teks, /scrypt\$/);
    assert.ok(!teks.includes("Admin#Uji1"));
    assert.ok(!teks.includes("Pelajar#Uji1"));
});

test("tanpa token, token rusak, dan token kedaluwarsa menghasilkan 401", async () => {
    assert.equal((await panggil("GET", "/v2/kanji")).status, 401);
    assert.equal((await panggil("GET", "/v2/kanji", { token: "abc.def.ghi" })).status, 401);
    assert.equal((await panggil("GET", "/v2/kanji", { token: tokenAdmin.slice(0, -3) + "xyz" })).status, 401);

    const kedaluwarsa = signToken({ sub: 1, username: "admin", role: "admin" }, SECRET, -10);
    assert.equal((await panggil("GET", "/v2/kanji", { token: kedaluwarsa })).status, 401);

    const rahasiaLain = signToken({ sub: 1, username: "admin", role: "admin" }, "rahasia-lain-yang-panjang-sekali-1", 60);
    assert.equal((await panggil("GET", "/v1/kanji", { token: rahasiaLain })).status, 401);
});

test("pembatas login: percobaan gagal berulang menghasilkan 429", async () => {
    let terakhir;

    for (let i = 0; i < 6; i++) {
        terakhir = await panggil("POST", "/v2/auth/login", { body: { username: "penyerang", password: "salah" } });
    }

    assert.equal(terakhir.status, 429);
    assert.ok(terakhir.headers.get("retry-after"));
});

test("role member: 403 untuk POST dan DELETE, boleh GET dan PUT status", async () => {
    assert.equal((await panggil("POST", "/v2/kanji", { token: tokenMember, body: { kanji: "山" } })).status, 403);
    assert.equal((await panggil("DELETE", "/v2/kanji/1", { token: tokenMember })).status, 403);
    assert.equal((await panggil("POST", "/v2/decks", { token: tokenMember, body: { nama: "X" } })).status, 403);
    assert.equal((await panggil("GET", "/v2/kanji", { token: tokenMember })).status, 200);

    const ubah = await panggil("PUT", "/v2/kanji/1", { token: tokenMember, body: { status: "sedang_dipelajari" } });
    assert.equal(ubah.status, 200);
    assert.equal(ubah.json.data.status, "sedang_dipelajari");

    assert.equal((await panggil("PUT", "/v2/kanji/1", { token: tokenMember, body: { deck_id: 2 } })).status, 403);
});

/* ---------- REST v2 ---------- */

test("GET /v2/kanji memakai amplop data/meta dan mencantumkan sumber", async () => {
    const r = await panggil("GET", "/v2/kanji", { token: tokenAdmin });

    assert.equal(r.status, 200);
    assert.equal(r.json.meta.total, 8);
    assert.match(r.json.meta.sumber, /kanjiapi\.dev/);
    assert.match(r.json.meta.sumber, /MyMemory/);
    assert.deepEqual(r.json.data[1].arti, { en: ["flower"], id: ["bunga"] });

    assert.equal((await panggil("GET", "/v2/kanji?status=hafal", { token: tokenAdmin })).json.data.length, 2);
    assert.equal((await panggil("GET", "/v2/kanji?status=ngawur", { token: tokenAdmin })).status, 400);
    assert.equal((await panggil("GET", "/v2/kanji?deck_id=1", { token: tokenAdmin })).json.data.length, 5);
});

test("POST /v2/kanji memakai dua public API: arti Indonesia dari MyMemory", async () => {
    modeMyMemory = "ok";

    const r = await panggil("POST", "/v2/kanji", { token: tokenAdmin, body: { kanji: "山", deck_id: 1 } });

    assert.equal(r.status, 201);
    assert.equal(r.headers.get("location"), `/v2/kanji/${r.json.data.id}`);
    assert.deepEqual(r.json.data.arti, { en: ["mountain"], id: ["gunung"] });
    assert.deepEqual(r.json.data.bacaan, { kun: ["やま"], on: ["サン", "セン"] });
    assert.equal(r.json.data.terjemahan, "lengkap");
    assert.equal(r.json.data.deck_id, 1);
});

test("POST validasi: duplikat 409, bukan satu karakter 400, deck tidak ada 400, kanjiapi 404", async () => {
    assert.equal((await panggil("POST", "/v2/kanji", { token: tokenAdmin, body: { kanji: "山" } })).status, 409);
    assert.equal((await panggil("POST", "/v2/kanji", { token: tokenAdmin, body: { kanji: "山山" } })).status, 400);
    assert.equal((await panggil("POST", "/v2/kanji", { token: tokenAdmin, body: { kanji: "A", deck_id: 1 } })).status, 404);
    assert.equal((await panggil("POST", "/v2/kanji", { token: tokenAdmin, body: { kanji: "犬", deck_id: 999 } })).status, 400);
});

test("MyMemory gagal / kuota habis / lambat: server tetap hidup, kartu tetap tersimpan", async () => {
    for (const [mode, kanji] of [["gagal", "犬"], ["kuota", "川"], ["lambat", "月"]]) {
        modeMyMemory = mode;

        const mulai = Date.now();
        const r = await panggil("POST", "/v2/kanji", { token: tokenAdmin, body: { kanji } });

        assert.equal(r.status, 201, `mode ${mode}`);
        assert.equal(r.json.data.terjemahan, "tidak_tersedia", `mode ${mode}`);
        assert.deepEqual(r.json.data.arti.id, [], `mode ${mode}`);
        assert.ok(r.json.data.arti.en.length > 0, `mode ${mode}`);
        assert.ok(Date.now() - mulai < 1400, "harus berhenti oleh batas waktu, bukan menunggu");
    }

    // Server masih melayani request lain.
    assert.equal((await panggil("GET", "/v2/kanji", { token: tokenAdmin })).status, 200);
});

test("terjemahkan ulang: 502 saat MyMemory masih mati, 200 setelah pulih", async () => {
    const daftar = (await panggil("GET", "/v2/kanji", { token: tokenAdmin })).json.data;
    const anjing = daftar.find((k) => k.kanji === "犬");

    modeMyMemory = "gagal";
    assert.equal((await panggil("POST", `/v2/kanji/${anjing.id}/terjemahkan`, { token: tokenAdmin })).status, 502);
    assert.equal((await panggil("POST", `/v2/kanji/${anjing.id}/terjemahkan`, { token: tokenMember })).status, 403);

    modeMyMemory = "ok";
    const r = await panggil("POST", `/v2/kanji/${anjing.id}/terjemahkan`, { token: tokenAdmin });

    assert.equal(r.status, 200);
    assert.deepEqual(r.json.data.arti.id, ["anjing"]);
    assert.equal(r.json.data.terjemahan, "lengkap");
});

test("kanjiapi.dev tidak dapat dihubungi: 502, server tetap hidup", async () => {
    const s2 = await nyalakan({ kanjiApiBase: "http://127.0.0.1:1" });
    const b2 = alamat(s2);

    try {
        const token = await (async () => {
            const r = await panggil("POST", "/v2/auth/login", { basis: b2, body: { username: "admin", password: "Admin#Uji1" } });
            return r.json.token;
        })();

        const r = await panggil("POST", "/v2/kanji", { basis: b2, token, body: { kanji: "山" } });
        assert.ok([409, 502].includes(r.status)); // 409 jika 山 sudah ada, dicek sebelum memanggil API

        const baru = await panggil("POST", "/v2/kanji", { basis: b2, token, body: { kanji: "日" } });
        assert.equal(baru.status, 502);
        assert.equal((await panggil("GET", "/v2/kanji", { basis: b2, token })).status, 200);
    } finally {
        s2.close();
    }
});

test("GET detail, random, PUT, DELETE, dan rute tidak dikenal", async () => {
    assert.equal((await panggil("GET", "/v2/kanji/2", { token: tokenAdmin })).json.data.kanji, "花");
    assert.equal((await panggil("GET", "/v2/kanji/9999", { token: tokenAdmin })).status, 404);
    assert.equal((await panggil("GET", "/v2/kanji/abc", { token: tokenAdmin })).status, 400);
    assert.equal((await panggil("GET", "/v2/kanji/random", { token: tokenAdmin })).status, 200);
    assert.equal((await panggil("DELETE", "/v2/kanji/random", { token: tokenAdmin })).status, 405);
    assert.equal((await panggil("GET", "/v2/tidak-ada", { token: tokenAdmin })).status, 404);
    assert.equal((await panggil("GET", "/tidak-ada", { token: tokenAdmin })).status, 404);

    const put = await panggil("PUT", "/v2/kanji/2", { token: tokenAdmin, body: { status: "hafal", catatan: "bunga", review_count: 3, deck_id: 2 } });
    assert.equal(put.status, 200);
    assert.equal(put.json.data.deck_id, 2);
    assert.equal(put.json.data.review_count, 3);

    assert.equal((await panggil("PUT", "/v2/kanji/2", { token: tokenAdmin, body: { status: "ngawur" } })).status, 400);
    assert.equal((await panggil("PUT", "/v2/kanji/2", { token: tokenAdmin, body: {} })).status, 400);
    assert.equal((await panggil("PUT", "/v2/kanji/2", { token: tokenAdmin, body: { deck_id: 999 } })).status, 400);

    const daftar = (await panggil("GET", "/v2/kanji", { token: tokenAdmin })).json.data;
    const gunung = daftar.find((k) => k.kanji === "山");

    assert.equal((await panggil("DELETE", `/v2/kanji/${gunung.id}`, { token: tokenAdmin })).status, 200);
    assert.equal((await panggil("GET", `/v2/kanji/${gunung.id}`, { token: tokenAdmin })).status, 404);
});

test("deck: relasi, duplikat 409, hapus deck berisi kartu 409", async () => {
    const dibuat = await panggil("POST", "/v2/decks", { token: tokenAdmin, body: { nama: "Hewan", deskripsi: "Kanji hewan" } });

    assert.equal(dibuat.status, 201);
    assert.equal(dibuat.json.data.jumlah_kanji, 0);
    assert.equal((await panggil("POST", "/v2/decks", { token: tokenAdmin, body: { nama: "hewan" } })).status, 409);
    assert.equal((await panggil("POST", "/v2/decks", { token: tokenAdmin, body: { nama: "" } })).status, 400);

    const isi = await panggil("GET", "/v2/decks/2/kanji", { token: tokenAdmin });
    assert.equal(isi.status, 200);
    assert.ok(isi.json.data.every((k) => k.deck_id === 2));

    assert.equal((await panggil("DELETE", "/v2/decks/2", { token: tokenAdmin })).status, 409);
    assert.equal((await panggil("PUT", `/v2/decks/${dibuat.json.data.id}`, { token: tokenAdmin, body: { deskripsi: "Baru" } })).json.data.deskripsi, "Baru");
    assert.equal((await panggil("DELETE", `/v2/decks/${dibuat.json.data.id}`, { token: tokenAdmin })).status, 200);
    assert.equal((await panggil("GET", "/v2/decks/999", { token: tokenAdmin })).status, 404);
});

/* ---------- Versioning ---------- */

test("/v1: bentuk data lama, header Sunset/Deprecation, hanya GET", async () => {
    const r = await panggil("GET", "/v1/kanji/2", { token: tokenAdmin });

    assert.equal(r.status, 200);
    assert.equal(r.headers.get("deprecation"), "true");
    assert.match(r.headers.get("sunset"), /GMT$/);
    assert.match(r.headers.get("link"), /successor-version/);

    assert.deepEqual(Object.keys(r.json), [
        "id", "kanji", "meanings", "kun_readings", "on_readings",
        "stroke_count", "grade", "jlpt", "status", "review_count", "catatan", "ditambahkan"
    ]);
    assert.deepEqual(r.json.meanings, ["flower"]);

    const daftar = await panggil("GET", "/v1/kanji", { token: tokenAdmin });
    assert.ok(Array.isArray(daftar.json));
    assert.ok(daftar.headers.get("sunset"));

    const post = await panggil("POST", "/v1/kanji", { token: tokenAdmin, body: { kanji: "山" } });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get("allow"), "GET");
    assert.ok(post.headers.get("sunset"));

    // /v2 tidak membawa header Sunset.
    assert.equal((await panggil("GET", "/v2/kanji/2", { token: tokenAdmin })).headers.get("sunset"), null);
});

/* ---------- Penyimpanan ---------- */

test("data tetap ada setelah server dijalankan ulang", async () => {
    const b = await panggil("POST", "/v2/decks", { token: tokenAdmin, body: { nama: "Bertahan" } });
    assert.equal(b.status, 201);

    const s2 = await nyalakan();
    const b2 = alamat(s2);

    try {
        const token = (await panggil("POST", "/v2/auth/login", { basis: b2, body: { username: "admin", password: "Admin#Uji1" } })).json.token;
        const r = await panggil("GET", "/v2/decks", { basis: b2, token });

        assert.ok(r.json.data.some((d) => d.nama === "Bertahan"));
    } finally {
        s2.close();
    }
});

/* ---------- GraphQL (dilewati bila paket graphql belum terpasang) ---------- */

const gql = (query, token, variables) =>
    panggil("POST", "/graphql", { token, body: { query, variables } });

test("GraphQL: tanpa token 401", { skip: !gqlTersedia && "paket graphql belum terpasang" }, async () => {
    assert.equal((await gql("{ semuaDeck { id } }")).status, 401);
});

test("GraphQL: query dengan argument dan relasi kanji -> deck", { skip: !gqlTersedia && "paket graphql belum terpasang" }, async () => {
    const r = await gql(
        "query($id: Int!) { kanji(id: $id) { kanji arti { en id } deck { nama jumlah_kanji } } }",
        tokenMember,
        { id: 1 }
    );

    assert.equal(r.status, 200);
    assert.equal(r.json.data.kanji.kanji, "蛍");
    assert.deepEqual(r.json.data.kanji.arti.id, ["kunang-kunang"]);
    assert.equal(r.json.data.kanji.deck.nama, "Alam");

    const d = await gql("{ semuaDeck { nama kanji { kanji } } }", tokenAdmin);

    assert.equal(d.status, 200);
    assert.ok(d.json.data.semuaDeck.find((x) => x.nama === "Alam").kanji.length >= 4);
    assert.equal((await gql("{ kanji(id: 9999) { id } }", tokenAdmin)).status, 404);
    assert.equal((await gql("{ ngawur }", tokenAdmin)).status, 400);
});

test("GraphQL: mutation oleh member 403, oleh admin berhasil, aturan sama dengan REST", { skip: !gqlTersedia && "paket graphql belum terpasang" }, async () => {
    modeMyMemory = "ok";

    const tolak = await gql('mutation { tambahKanji(kanji: "山") { id } }', tokenMember);
    assert.equal(tolak.status, 403);

    const tolakHapus = await gql("mutation { hapusKanji(id: 1) { id } }", tokenMember);
    assert.equal(tolakHapus.status, 403);

    const tambah = await gql('mutation { tambahKanji(kanji: "山", deckId: 1) { id kanji arti { id } deck { nama } } }', tokenAdmin);
    assert.equal(tambah.status, 200);
    assert.deepEqual(tambah.json.data.tambahKanji.arti.id, ["gunung"]);

    const dobel = await gql('mutation { tambahKanji(kanji: "山") { id } }', tokenAdmin);
    assert.equal(dobel.status, 409);

    const ubah = await gql(`mutation { ubahKanji(id: ${tambah.json.data.tambahKanji.id}, status: "hafal") { status } }`, tokenMember);
    assert.equal(ubah.json.data.ubahKanji.status, "hafal");

    const ubahDeck = await gql(`mutation { ubahKanji(id: ${tambah.json.data.tambahKanji.id}, deckId: 2) { id } }`, tokenMember);
    assert.equal(ubahDeck.status, 403);

    const hapus = await gql(`mutation { hapusKanji(id: ${tambah.json.data.tambahKanji.id}) { id } }`, tokenAdmin);
    assert.equal(hapus.status, 200);
});
