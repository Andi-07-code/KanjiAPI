// Logika bisnis bersama. REST dan GraphQL memanggil fungsi yang sama,
// sehingga data, validasi, dan aturan akses selalu seragam.
const { HttpError } = require("./http");
const {
    authorize,
    verifyPassword,
    signToken,
    hashPassword,
    ROLE_ADMIN
} = require("./security");

const STATUS_VALID = ["belum_hafal", "sedang_dipelajari", "hafal"];

/* ---------- Validasi ---------- */

function parseId(value, label = "ID") {
    const angka = typeof value === "number" ? value : /^\d+$/.test(String(value)) ? Number(value) : NaN;

    if (!Number.isSafeInteger(angka) || angka < 1) {
        throw new HttpError(400, `${label} harus berupa bilangan bulat positif.`);
    }

    return angka;
}

function validasiStatus(status) {
    if (typeof status !== "string" || !STATUS_VALID.includes(status)) {
        throw new HttpError(400, "Status hafalan tidak valid.");
    }
}

function validasiNamaDeck(nama) {
    if (typeof nama !== "string" || nama.trim().length < 1 || nama.trim().length > 50) {
        throw new HttpError(400, "Nama deck harus berupa teks 1-50 karakter.");
    }

    return nama.trim();
}

function validasiDeskripsi(deskripsi) {
    if (typeof deskripsi !== "string" || deskripsi.length > 200) {
        throw new HttpError(400, "Deskripsi harus berupa teks maksimal 200 karakter.");
    }

    return deskripsi.trim();
}

function createServices({ store, cfg, publicApis }) {
    /* ---------- Deck ---------- */

    const bacaDeck = () => store.read("decks", []);
    const bacaKanji = () => store.read("kanji", []);

    function dengan_jumlah(deck, kanji) {
        return { ...deck, jumlah_kanji: kanji.filter((k) => k.deck_id === deck.id).length };
    }

    async function pastikanDeckAda(deckId) {
        const decks = await bacaDeck();

        if (!decks.some((d) => d.id === deckId)) {
            throw new HttpError(400, `Deck dengan ID ${deckId} tidak ditemukan.`);
        }
    }

    async function validasiDeckId(value) {
        if (value === null) return null;

        const id = parseId(value, "deck_id");
        await pastikanDeckAda(id);

        return id;
    }

    async function listDecks(user) {
        authorize(user, "deck:read");

        const [decks, kanji] = await Promise.all([bacaDeck(), bacaKanji()]);

        return decks.map((d) => dengan_jumlah(d, kanji));
    }

    async function getDeck(id, user) {
        authorize(user, "deck:read");

        const deckId = parseId(id);
        const [decks, kanji] = await Promise.all([bacaDeck(), bacaKanji()]);
        const deck = decks.find((d) => d.id === deckId);

        if (!deck) throw new HttpError(404, "Deck tidak ditemukan.");

        return dengan_jumlah(deck, kanji);
    }

    async function listKanjiDalamDeck(id, user) {
        authorize(user, "kanji:read");

        const deck = await getDeck(id, user);
        const kanji = await bacaKanji();

        return kanji.filter((k) => k.deck_id === deck.id);
    }

    async function createDeck(input, user) {
        authorize(user, "deck:write");

        const nama = validasiNamaDeck(input.nama);
        const deskripsi = input.deskripsi === undefined ? "" : validasiDeskripsi(input.deskripsi);

        return store.withLock(async () => {
            const decks = await bacaDeck();

            if (decks.some((d) => d.nama.toLowerCase() === nama.toLowerCase())) {
                throw new HttpError(409, "Nama deck sudah dipakai.");
            }

            const baru = {
                id: decks.length > 0 ? Math.max(...decks.map((d) => d.id)) + 1 : 1,
                nama,
                deskripsi,
                dibuat: new Date().toISOString()
            };

            decks.push(baru);
            await store.write("decks", decks);

            return { ...baru, jumlah_kanji: 0 };
        });
    }

    async function updateDeck(id, input, user) {
        authorize(user, "deck:write");

        const deckId = parseId(id);

        if (input.nama === undefined && input.deskripsi === undefined) {
            throw new HttpError(400, "Kirim minimal satu field: nama atau deskripsi.");
        }

        return store.withLock(async () => {
            const decks = await bacaDeck();
            const deck = decks.find((d) => d.id === deckId);

            if (!deck) throw new HttpError(404, "Deck tidak ditemukan.");

            if (input.nama !== undefined) {
                const nama = validasiNamaDeck(input.nama);

                if (decks.some((d) => d.id !== deckId && d.nama.toLowerCase() === nama.toLowerCase())) {
                    throw new HttpError(409, "Nama deck sudah dipakai.");
                }

                deck.nama = nama;
            }

            if (input.deskripsi !== undefined) {
                deck.deskripsi = validasiDeskripsi(input.deskripsi);
            }

            await store.write("decks", decks);

            return dengan_jumlah(deck, await bacaKanji());
        });
    }

    async function deleteDeck(id, user) {
        authorize(user, "deck:write");

        const deckId = parseId(id);

        return store.withLock(async () => {
            const [decks, kanji] = await Promise.all([bacaDeck(), bacaKanji()]);
            const index = decks.findIndex((d) => d.id === deckId);

            if (index === -1) throw new HttpError(404, "Deck tidak ditemukan.");

            if (kanji.some((k) => k.deck_id === deckId)) {
                throw new HttpError(409, "Deck masih berisi kartu kanji. Pindahkan atau hapus kartunya dahulu.");
            }

            const [dihapus] = decks.splice(index, 1);
            await store.write("decks", decks);

            return { ...dihapus, jumlah_kanji: 0 };
        });
    }

    /* ---------- Kanji ---------- */

    async function listKanji({ status, deckId } = {}, user) {
        authorize(user, "kanji:read");

        if (status !== undefined && status !== null) validasiStatus(status);

        let filterDeck;
        if (deckId !== undefined && deckId !== null) filterDeck = parseId(deckId, "deck_id");

        let data = await bacaKanji();

        if (status) data = data.filter((k) => k.status === status);
        if (filterDeck !== undefined) data = data.filter((k) => k.deck_id === filterDeck);

        return data;
    }

    async function getKanji(id, user) {
        authorize(user, "kanji:read");

        const kanjiId = parseId(id);
        const kartu = (await bacaKanji()).find((k) => k.id === kanjiId);

        if (!kartu) throw new HttpError(404, "Kartu kanji tidak ditemukan.");

        return kartu;
    }

    async function randomKanji(user) {
        authorize(user, "kanji:read");

        const data = await bacaKanji();

        if (data.length === 0) throw new HttpError(404, "Belum ada kartu kanji.");

        return data[Math.floor(Math.random() * data.length)];
    }

    async function createKanji(input, user) {
        authorize(user, "kanji:create");

        if (typeof input.kanji !== "string" || [...input.kanji].length !== 1) {
            throw new HttpError(400, "Kanji harus berupa satu karakter.");
        }

        let deckId = null;
        if (input.deck_id !== undefined) deckId = await validasiDeckId(input.deck_id);

        const sudahAda = (await bacaKanji()).some((k) => k.kanji === input.kanji);
        if (sudahAda) throw new HttpError(409, "Kanji sudah tersimpan.");

        // Dua public API dipanggil dari server, di luar kunci agar penyimpanan tidak tertahan.
        const detail = await publicApis.fetchKanjiDetail(input.kanji, cfg);
        const meaningsEn = detail.meanings || [];
        const terjemah = await publicApis.translateMeanings(meaningsEn, cfg);

        return store.withLock(async () => {
            const data = await bacaKanji();

            if (data.some((k) => k.kanji === input.kanji)) {
                throw new HttpError(409, "Kanji sudah tersimpan.");
            }

            const kartuBaru = {
                id: data.length > 0 ? Math.max(...data.map((k) => k.id)) + 1 : 1,
                kanji: input.kanji,
                arti: { en: meaningsEn, id: terjemah.id },
                bacaan: {
                    kun: detail.kun_readings || [],
                    on: detail.on_readings || []
                },
                stroke_count: detail.stroke_count ?? null,
                grade: detail.grade ?? null,
                jlpt: detail.jlpt ?? null,
                status: "belum_hafal",
                review_count: 0,
                catatan: "",
                deck_id: deckId,
                terjemahan: terjemah.status,
                ditambahkan: new Date().toISOString(),
                diperbarui: null
            };

            data.push(kartuBaru);
            await store.write("kanji", data);

            return kartuBaru;
        });
    }

    async function updateKanji(id, input, user) {
        authorize(user, "kanji:update");

        const kanjiId = parseId(id);
        const bolehDiubah = ["status", "catatan", "review_count", "deck_id"];

        if (!bolehDiubah.some((f) => input[f] !== undefined)) {
            throw new HttpError(
                400,
                "Kirim minimal satu field: status, catatan, review_count, atau deck_id."
            );
        }

        // Role member hanya boleh mengubah kemajuan belajar, bukan penempatan deck.
        if (input.deck_id !== undefined && user.role !== ROLE_ADMIN) {
            throw new HttpError(403, `Role '${user.role}' tidak berhak mengubah deck kartu.`);
        }

        if (input.status !== undefined) validasiStatus(input.status);

        if (input.catatan !== undefined && typeof input.catatan !== "string") {
            throw new HttpError(400, "Catatan harus berupa teks.");
        }

        if (
            input.review_count !== undefined &&
            (!Number.isInteger(input.review_count) || input.review_count < 0)
        ) {
            throw new HttpError(400, "Jumlah review harus berupa bilangan bulat nonnegatif.");
        }

        let deckId;
        if (input.deck_id !== undefined) deckId = await validasiDeckId(input.deck_id);

        return store.withLock(async () => {
            const data = await bacaKanji();
            const kartu = data.find((k) => k.id === kanjiId);

            if (!kartu) throw new HttpError(404, "Kartu kanji tidak ditemukan.");

            if (input.status !== undefined) kartu.status = input.status;
            if (input.catatan !== undefined) kartu.catatan = input.catatan;
            if (input.review_count !== undefined) kartu.review_count = input.review_count;
            if (input.deck_id !== undefined) kartu.deck_id = deckId;

            kartu.diperbarui = new Date().toISOString();

            await store.write("kanji", data);

            return kartu;
        });
    }

    async function deleteKanji(id, user) {
        authorize(user, "kanji:delete");

        const kanjiId = parseId(id);

        return store.withLock(async () => {
            const data = await bacaKanji();
            const index = data.findIndex((k) => k.id === kanjiId);

            if (index === -1) throw new HttpError(404, "Kartu kanji tidak ditemukan.");

            const [dihapus] = data.splice(index, 1);
            await store.write("kanji", data);

            return dihapus;
        });
    }

    /** Mengulang terjemahan Indonesia untuk kartu yang terjemahannya gagal. */
    async function retranslateKanji(id, user) {
        authorize(user, "kanji:retranslate");

        const kartu = await getKanji(id, user);
        const terjemah = await publicApis.translateMeanings(kartu.arti.en, cfg);

        if (terjemah.status === "tidak_tersedia" && kartu.arti.en.length > 0) {
            throw new HttpError(502, "MyMemory belum dapat dipakai. Coba lagi nanti.");
        }

        return store.withLock(async () => {
            const data = await bacaKanji();
            const target = data.find((k) => k.id === kartu.id);

            if (!target) throw new HttpError(404, "Kartu kanji tidak ditemukan.");

            target.arti.id = terjemah.id;
            target.terjemahan = terjemah.status;
            target.diperbarui = new Date().toISOString();

            await store.write("kanji", data);

            return target;
        });
    }

    /* ---------- Login ---------- */

    // Hash pembanding agar waktu proses sama baik username ada maupun tidak.
    const hashPalsu = hashPassword("pembanding-waktu-tetap");

    async function login(input) {
        if (
            !input ||
            typeof input.username !== "string" ||
            typeof input.password !== "string" ||
            !input.username ||
            !input.password
        ) {
            throw new HttpError(400, "username dan password wajib berupa teks.");
        }

        const users = await store.read("users", []);
        const user = users.find((u) => u.username === input.username);
        const cocok = verifyPassword(input.password, user ? user.password_hash : hashPalsu);

        if (!user || !cocok) {
            throw new HttpError(401, "Username atau password salah.");
        }

        const token = signToken(
            { sub: user.id, username: user.username, role: user.role },
            cfg.jwtSecret,
            cfg.tokenTtlSeconds
        );

        return {
            token,
            token_type: "Bearer",
            expires_in: cfg.tokenTtlSeconds,
            username: user.username,
            role: user.role
        };
    }

    return {
        listDecks,
        getDeck,
        listKanjiDalamDeck,
        createDeck,
        updateDeck,
        deleteDeck,
        listKanji,
        getKanji,
        randomKanji,
        createKanji,
        updateKanji,
        deleteKanji,
        retranslateKanji,
        login
    };
}

module.exports = { createServices, STATUS_VALID };
