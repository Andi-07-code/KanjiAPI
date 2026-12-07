// Client console KanjiAPI v2: mengirim API key, login, dan menyertakan token.
const readline = require("readline/promises");
const { loadEnvFile } = require("./src/config");

loadEnvFile();

const BASE_URL = process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`;
const API_KEY = process.env.CLIENT_API_KEY || process.env.API_KEY;

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const tanya = (teks) => rl.question(teks);

let token = null;
let sesi = null; // { username, role }

/* ---------- Permintaan HTTP ---------- */

async function kirim(method, jalur, body) {
    const headers = { "X-API-Key": API_KEY || "" };

    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";

    try {
        const response = await fetch(BASE_URL + jalur, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body)
        });

        let data = null;
        try { data = await response.json(); } catch { /* tanpa body */ }

        return { status: response.status, data };
    } catch (error) {
        if (error.cause && error.cause.code === "ECONNREFUSED") {
            console.log("Server belum berjalan. Jalankan: npm start");
        } else {
            console.log("Gagal menghubungi server.");
        }

        return null;
    }
}

// Menampilkan pesan yang sesuai dengan status; mengembalikan true jika sukses.
async function periksa(hasil, aksi) {
    if (!hasil) return false;
    if (hasil.status < 400) return true;

    const pesan = hasil.data && hasil.data.error ? hasil.data.error : "Terjadi kesalahan.";

    if (hasil.status === 401 && token) {
        console.log(`Gagal ${aksi}: ${pesan}`);
        console.log("Sesi berakhir. Silakan login ulang (menu 9).");
        token = null;
        sesi = null;
    } else if (hasil.status === 401) {
        console.log(`Gagal ${aksi}: ${pesan}`);
    } else if (hasil.status === 403) {
        console.log(`Gagal ${aksi}: AKSES DITOLAK (403). ${pesan}`);
    } else {
        console.log(`Gagal ${aksi}: ${pesan}`);
    }

    return false;
}

/* ---------- Tampilan ---------- */

function tampilKartu(k, rinci = false) {
    console.log(`ID: ${k.id}   Kanji: ${k.kanji}`);
    console.log(`Arti (Indonesia): ${k.arti.id.join(", ") || `(belum tersedia - ${k.terjemahan})`}`);
    console.log(`Arti (Inggris)  : ${k.arti.en.join(", ")}`);
    console.log(`Status: ${k.status}   Deck: ${k.deck_id ?? "-"}`);

    if (rinci) {
        console.log(`Kunyomi: ${k.bacaan.kun.join(", ") || "-"}`);
        console.log(`Onyomi : ${k.bacaan.on.join(", ") || "-"}`);
        console.log(`Goresan: ${k.stroke_count ?? "-"}   JLPT: ${k.jlpt ?? "Tidak tersedia"}`);
        console.log(`Review : ${k.review_count}   Catatan: ${k.catatan || "-"}`);
    }

    console.log("-------------------------");
}

/* ---------- Aksi ---------- */

async function login() {
    const username = (await tanya("Username: ")).trim();
    const password = await tanya("Password: ");
    const hasil = await kirim("POST", "/v2/auth/login", { username, password });

    if (await periksa(hasil, "login")) {
        token = hasil.data.token;
        sesi = { username: hasil.data.username, role: hasil.data.role };
        console.log(`Login berhasil sebagai ${sesi.username} (role: ${sesi.role}).`);
    }
}

async function lihatSemua() {
    const hasil = await kirim("GET", "/v2/kanji");

    if (!(await periksa(hasil, "mengambil kartu"))) return;
    if (hasil.data.data.length === 0) return console.log("Belum ada kartu kanji.");

    console.log("\n=== DAFTAR KARTU KANJI ===");
    hasil.data.data.forEach((k) => tampilKartu(k));
    console.log(hasil.data.meta.sumber);
}

async function tambah() {
    const kanji = (await tanya("Masukkan karakter kanji: ")).trim();
    const deck = (await tanya("ID deck (kosongkan jika tanpa deck): ")).trim();
    const body = { kanji };

    if (deck) body.deck_id = Number(deck);

    console.log("Mengambil data dari kanjiapi.dev dan menerjemahkan lewat MyMemory...");

    const hasil = await kirim("POST", "/v2/kanji", body);

    if (await periksa(hasil, "menambahkan kartu")) {
        console.log("Kartu berhasil ditambahkan!");
        tampilKartu(hasil.data.data, true);

        if (hasil.data.data.terjemahan !== "lengkap") {
            console.log("Catatan: terjemahan Indonesia belum lengkap. Admin dapat memakai menu 10.");
        }
    }
}

async function detail() {
    const id = (await tanya("Masukkan ID kartu: ")).trim();
    const hasil = await kirim("GET", `/v2/kanji/${encodeURIComponent(id)}`);

    if (await periksa(hasil, "mengambil detail")) {
        console.log("\n=== DETAIL KARTU KANJI ===");
        tampilKartu(hasil.data.data, true);
    }
}

async function ubahStatus() {
    const id = (await tanya("Masukkan ID kartu: ")).trim();
    const status = (await tanya("Status baru (belum_hafal / sedang_dipelajari / hafal): ")).trim();
    const hasil = await kirim("PUT", `/v2/kanji/${encodeURIComponent(id)}`, { status });

    if (await periksa(hasil, "mengubah status")) {
        console.log(`Status ${hasil.data.data.kanji} sekarang: ${hasil.data.data.status}`);
    }
}

async function hapus() {
    const id = (await tanya("Masukkan ID kartu yang ingin dihapus: ")).trim();
    const hasil = await kirim("DELETE", `/v2/kanji/${encodeURIComponent(id)}`);

    if (await periksa(hasil, "menghapus kartu")) {
        console.log(hasil.data.meta.pesan, `(${hasil.data.data.kanji})`);
    }
}

async function filter() {
    const status = (await tanya("Pilih status (belum_hafal / sedang_dipelajari / hafal): ")).trim();
    const hasil = await kirim("GET", `/v2/kanji?status=${encodeURIComponent(status)}`);

    if (!(await periksa(hasil, "memfilter kartu"))) return;
    if (hasil.data.data.length === 0) return console.log("Tidak ada kartu dengan status tersebut.");

    console.log(`\n=== KARTU DENGAN STATUS: ${status} ===`);
    hasil.data.data.forEach((k) => tampilKartu(k));
}

async function acak() {
    const hasil = await kirim("GET", "/v2/kanji/random");

    if (await periksa(hasil, "mengambil kanji acak")) {
        console.log("\n=== KARTU KANJI ACAK ===");
        tampilKartu(hasil.data.data, true);
    }
}

async function lihatDeck() {
    const hasil = await kirim("GET", "/v2/decks");

    if (!(await periksa(hasil, "mengambil deck"))) return;

    console.log("\n=== DAFTAR DECK ===");
    hasil.data.data.forEach((d) => {
        console.log(`ID: ${d.id}   ${d.nama} (${d.jumlah_kanji} kartu) - ${d.deskripsi}`);
    });
}

async function terjemahUlang() {
    const id = (await tanya("Masukkan ID kartu: ")).trim();
    const hasil = await kirim("POST", `/v2/kanji/${encodeURIComponent(id)}/terjemahkan`);

    if (await periksa(hasil, "menerjemahkan ulang")) {
        console.log("Terjemahan diperbarui.");
        tampilKartu(hasil.data.data);
    }
}

/* ---------- Menu ---------- */

async function menu() {
    while (true) {
        console.log("\n=== KARTU BELAJAR KANJI (v2) ===");
        console.log(sesi ? `Masuk sebagai: ${sesi.username} (${sesi.role})` : "Belum login");
        console.log("1. Lihat semua kartu");
        console.log("2. Tambah kartu kanji (admin)");
        console.log("3. Lihat detail kartu");
        console.log("4. Ubah status hafalan");
        console.log("5. Hapus kartu (admin)");
        console.log("6. Filter kartu");
        console.log("7. Kanji acak");
        console.log("8. Lihat deck");
        console.log("9. Login / ganti akun");
        console.log("10. Terjemahkan ulang arti (admin)");
        console.log("0. Keluar");

        const pilihan = (await tanya("\nPilih menu: ")).trim();
        const aksi = {
            1: lihatSemua, 2: tambah, 3: detail, 4: ubahStatus, 5: hapus,
            6: filter, 7: acak, 8: lihatDeck, 9: login, 10: terjemahUlang
        }[pilihan];

        if (pilihan === "0") {
            console.log("Program selesai.");
            rl.close();
            return;
        }

        if (aksi) await aksi();
        else console.log("Menu tidak dikenal.");
    }
}

(async () => {
    if (!API_KEY) {
        console.log("API key belum ada. Isi API_KEY pada file .env (salin dari .env.example).");
        rl.close();
        return;
    }

    console.log("Silakan login terlebih dahulu.");
    await login();
    await menu();
})();
