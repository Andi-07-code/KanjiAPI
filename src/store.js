// Penyimpanan data pada file JSON (data tetap ada setelah server dijalankan ulang).
const fs = require("fs/promises");
const path = require("path");
const { hashPassword, ROLE_ADMIN, ROLE_MEMBER } = require("./security");

function createStore(dataDir) {
    let chain = Promise.resolve();

    const fileOf = (name) => path.join(dataDir, `${name}.json`);

    async function read(name, fallback) {
        try {
            return JSON.parse(await fs.readFile(fileOf(name), "utf8"));
        } catch (error) {
            if (error.code === "ENOENT") return fallback;
            throw error;
        }
    }

    async function write(name, data) {
        await fs.mkdir(dataDir, { recursive: true });

        // Tulis ke file sementara lalu ganti nama: file tidak rusak jika proses mati.
        const tmp = `${fileOf(name)}.tmp`;

        await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
        await fs.rename(tmp, fileOf(name));
    }

    // Satu antrean untuk semua operasi baca-ubah-tulis agar tidak saling menimpa.
    function withLock(fn) {
        const run = chain.then(() => fn());
        chain = run.catch(() => {});
        return run;
    }

    return { read, write, withLock };
}

/* ---------- Migrasi bentuk data Project Based 1 -> 2 ---------- */

const TERJEMAHAN_BAWAAN = {
    firefly: "kunang-kunang",
    flower: "bunga",
    what: "apa",
    fire: "api",
    water: "air",
    love: "cinta",
    affection: "kasih sayang",
    favourite: "favorit",
    rain: "hujan",
    craft: "kerajinan",
    construction: "konstruksi"
};

function isBentukLama(item) {
    return Array.isArray(item.meanings) && item.arti === undefined;
}

function migrasiKartu(item) {
    const en = item.meanings || [];
    const id = en
        .map((m) => TERJEMAHAN_BAWAAN[m.toLowerCase()])
        .filter(Boolean);

    let terjemahan = "tidak_tersedia";
    if (en.length > 0 && id.length === en.length) terjemahan = "lengkap";
    else if (id.length > 0) terjemahan = "sebagian";

    return {
        id: item.id,
        kanji: item.kanji,
        arti: { en, id },
        bacaan: { kun: item.kun_readings || [], on: item.on_readings || [] },
        stroke_count: item.stroke_count ?? null,
        grade: item.grade ?? null,
        jlpt: item.jlpt ?? null,
        status: item.status || "belum_hafal",
        review_count: item.review_count || 0,
        catatan: item.catatan || "",
        deck_id: null,
        terjemahan,
        ditambahkan: item.ditambahkan || new Date().toISOString(),
        diperbarui: null
    };
}

/* ---------- Inisialisasi data awal ---------- */

async function initStore(store, cfg) {
    // Deck
    const decks = await store.read("decks", null);

    if (decks === null) {
        const sekarang = new Date().toISOString();

        await store.write("decks", [
            { id: 1, nama: "Alam", deskripsi: "Kanji bertema alam", dibuat: sekarang },
            { id: 2, nama: "Umum", deskripsi: "Kanji pemakaian umum", dibuat: sekarang }
        ]);
    }

    // Kanji (migrasi otomatis jika masih berbentuk Project Based 1)
    const kanji = await store.read("kanji", []);

    if (kanji.some(isBentukLama)) {
        await store.write("kanji", kanji.map((k) => (isBentukLama(k) ? migrasiKartu(k) : k)));
    }

    // Pengguna (password disimpan sebagai hash, bukan teks asli)
    const users = await store.read("users", null);

    if (users === null) {
        if (!cfg.seedAdminPassword || !cfg.seedMemberPassword) {
            throw new Error(
                "data/users.json belum ada. Isi SEED_ADMIN_PASSWORD dan " +
                "SEED_MEMBER_PASSWORD pada .env agar akun awal dapat dibuat."
            );
        }

        const sekarang = new Date().toISOString();

        await store.write("users", [
            {
                id: 1,
                username: "admin",
                password_hash: hashPassword(cfg.seedAdminPassword),
                role: ROLE_ADMIN,
                dibuat: sekarang
            },
            {
                id: 2,
                username: "pelajar",
                password_hash: hashPassword(cfg.seedMemberPassword),
                role: ROLE_MEMBER,
                dibuat: sekarang
            }
        ]);
    }
}

module.exports = { createStore, initStore };
