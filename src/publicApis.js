// Integrasi dua public API dari sisi server:
//   1. kanjiapi.dev                      -> detail kanji (arti Inggris, bacaan, goresan, JLPT)
//   2. MyMemory (translated.net)         -> terjemahan arti Inggris ke Indonesia
const { HttpError } = require("./http");

// Ketentuan pemakaian kedua layanan meminta sumber data dicantumkan.
const SUMBER =
    "Data kanji: kanjiapi.dev; terjemahan Indonesia: MyMemory (mymemory.translated.net)";

const MAKS_TERJEMAHAN = 5;

async function fetchJson(url, cfg, label) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.publicApiTimeoutMs);

    try {
        let response;

        try {
            response = await fetch(url, {
                signal: controller.signal,
                headers: {
                    Accept: "application/json",
                    "User-Agent": "KanjiAPI-Kelompok9/2.0 (tugas kuliah Rekayasa API)"
                }
            });
        } catch (error) {
            if (error.name === "AbortError") {
                throw new HttpError(504, `${label} tidak merespons tepat waktu.`);
            }

            throw new HttpError(502, `${label} tidak dapat dihubungi.`);
        }

        if (response.status === 404) {
            return { notFound: true };
        }

        if (!response.ok) {
            throw new HttpError(502, `${label} mengalami kesalahan (HTTP ${response.status}).`);
        }

        try {
            return { data: await response.json() };
        } catch (error) {
            if (error.name === "AbortError") {
                throw new HttpError(504, `${label} tidak merespons tepat waktu.`);
            }

            throw new HttpError(502, `Respons ${label} tidak dapat dibaca.`);
        }
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Public API 1: detail kanji dari kanjiapi.dev.
 * Wajib berhasil untuk membuat kartu baru, tetapi kegagalannya hanya menjadi
 * respons 404/502/504 -- server tetap hidup.
 */
async function fetchKanjiDetail(kanji, cfg) {
    const url = `${cfg.kanjiApiBase}/kanji/${encodeURIComponent(kanji)}`;
    const hasil = await fetchJson(url, cfg, "kanjiapi.dev");

    if (hasil.notFound) {
        throw new HttpError(404, "Kanji tidak ditemukan di kanjiapi.dev.");
    }

    return hasil.data;
}

/** Menerjemahkan satu teks Inggris -> Indonesia lewat MyMemory. */
async function translateOne(text, cfg) {
    let url =
        `${cfg.myMemoryBase}/get?q=${encodeURIComponent(text)}` +
        `&langpair=${encodeURIComponent("en|id")}`;

    // Email opsional menaikkan kuota harian gratis MyMemory.
    if (cfg.myMemoryEmail) {
        url += `&de=${encodeURIComponent(cfg.myMemoryEmail)}`;
    }

    const hasil = await fetchJson(url, cfg, "MyMemory");

    if (hasil.notFound) throw new Error("MyMemory 404");

    const body = hasil.data || {};
    const terjemahan = body.responseData && body.responseData.translatedText;

    // MyMemory membalas HTTP 200 meski kuota habis: periksa responseStatus dan isi teks.
    if (
        Number(body.responseStatus) !== 200 ||
        typeof terjemahan !== "string" ||
        /^MYMEMORY WARNING/i.test(terjemahan) ||
        !terjemahan.trim()
    ) {
        throw new Error("MyMemory menolak permintaan");
    }

    let hasilAkhir = terjemahan.trim();

    // Jaga huruf kecil agar seragam dengan arti Inggris dari kanjiapi.dev.
    if (text === text.toLowerCase()) hasilAkhir = hasilAkhir.toLowerCase();

    return hasilAkhir;
}

/**
 * Public API 2: terjemahan arti. TIDAK PERNAH melempar error.
 * Jika MyMemory lambat, kuota habis, atau mati, hasilnya kosong dan status
 * "tidak_tersedia" -- kartu tetap dapat disimpan dan dapat diterjemahkan ulang.
 */
async function translateMeanings(meaningsEn, cfg) {
    const daftar = meaningsEn.slice(0, MAKS_TERJEMAHAN);

    const hasil = await Promise.allSettled(daftar.map((m) => translateOne(m, cfg)));

    const id = [];

    for (const item of hasil) {
        if (item.status === "fulfilled" && !id.includes(item.value)) {
            id.push(item.value);
        }
    }

    let status = "tidak_tersedia";

    if (daftar.length > 0) {
        const berhasil = hasil.filter((h) => h.status === "fulfilled").length;

        if (berhasil === daftar.length) status = "lengkap";
        else if (berhasil > 0) status = "sebagian";
    }

    return { id, status };
}

module.exports = { fetchKanjiDetail, translateMeanings, SUMBER };
