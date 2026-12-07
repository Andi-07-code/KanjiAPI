# KanjiAPI v2 — Kartu Belajar Kanji

Final Project **Rekayasa API** (Project Based 2) — Kelompok 9.
Pengembangan dari Project Based 1 (Evaluasi Sub-CPMK 4) menjadi API berstandar industri:
REST + GraphQL, keamanan (API key, login, token, role), versioning `/v1` + `/v2`,
dokumentasi OpenAPI, pengujian Postman, dan integrasi dua public API.

| | |
|---|---|
| Anggota | Andi Husni Mubarak (F5512520061), Moh. Fikram (F5512520066), Taufik Gandai (F5512520072) |
| Teknologi | Node.js (modul `http`, tanpa framework) · package tambahan hanya `graphql` |
| Penyimpanan | File JSON di folder `data/` |
| Public API | [kanjiapi.dev](https://kanjiapi.dev/) (detail kanji) · [MyMemory](https://mymemory.translated.net/doc/spec.php) (terjemahan Inggris → Indonesia) |

## Menjalankan proyek

Prasyarat: Node.js 18 atau lebih baru.

```bash
npm install                 # memasang paket graphql
cp .env.example .env        # Windows: copy .env.example .env
npm start                   # server di http://localhost:3000
npm run client              # client console (terminal lain)
npm test                    # pengujian otomatis
```

Setelah server berjalan: halaman web di `http://localhost:3000/app`.

Akun awal dibuat otomatis saat server pertama dijalankan (passwordnya dari `.env`,
disimpan sebagai hash scrypt di `data/users.json`):

| Username | Role | Hak akses | Password awal (`.env.example`) |
|---|---|---|---|
| `admin` | admin | Akses penuh | `Admin#12345` |
| `pelajar` | member | Membaca semua data; mengubah status/catatan/review kartu | `Pelajar#12345` |

Ganti seluruh nilai pada `.env` untuk pemakaian di luar demo lokal. **File `.env` tidak boleh di-commit.**

## Gambaran fitur

**Resource berelasi:** `kanji` (kartu) → `deck` (koleksi). Satu deck berisi banyak kartu (`kanji.deck_id`).

### Endpoint

Semua request wajib memakai header `X-API-Key`. Selain login, wajib juga `Authorization: Bearer <token>`.

| Metode | Path | Role | Keterangan |
|---|---|---|---|
| POST | `/v2/auth/login` | — | Login, menghasilkan token (berlaku 1 jam) |
| GET | `/v2/kanji` | admin, member | Daftar; filter `?status=` dan `?deck_id=` |
| POST | `/v2/kanji` | admin | Tambah kartu (memanggil kanjiapi.dev + MyMemory) |
| GET | `/v2/kanji/random` | admin, member | Satu kartu acak |
| GET | `/v2/kanji/{id}` | admin, member | Detail kartu |
| PUT | `/v2/kanji/{id}` | admin, member* | Ubah status/catatan/review (*`deck_id` hanya admin) |
| DELETE | `/v2/kanji/{id}` | admin | Hapus kartu |
| POST | `/v2/kanji/{id}/terjemahkan` | admin | Ulangi terjemahan MyMemory |
| GET/POST | `/v2/decks` | GET: semua · POST: admin | Daftar / buat deck |
| GET/PUT/DELETE | `/v2/decks/{id}` | GET: semua · lainnya: admin | Detail / ubah / hapus deck kosong |
| GET | `/v2/decks/{id}/kanji` | admin, member | Kartu di dalam deck |
| GET | `/v1/kanji`, `/v1/kanji/random`, `/v1/kanji/{id}` | admin, member | **Deprecated**, bentuk data lama, header `Sunset` |
| POST | `/graphql` | query: semua · mutation sesuai role | Query, relasi, mutation |

### GraphQL

```graphql
query { semuaKanji(status: "hafal") { kanji arti { id } deck { nama } } }
query { kanji(id: 1) { kanji deck { nama jumlah_kanji } } }
query { semuaDeck { nama kanji { kanji arti { id } } } }
mutation { tambahKanji(kanji: "山", deckId: 1) { id arti { en id } } }
mutation { ubahKanji(id: 1, status: "hafal") { status } }
mutation { hapusKanji(id: 9) { id } }
```

REST dan GraphQL memanggil fungsi yang sama di `src/services.js`, sehingga data, validasi,
dan aturan akses identik. Mutation oleh role yang tidak berhak menghasilkan **HTTP 403**
(tanpa token **401**), bukan 200 berisi error.

### Perubahan `/v1` → `/v2` (breaking change)

| Aspek | `/v1` (Project Based 1) | `/v2` |
|---|---|---|
| Arti | `meanings: ["flower"]` | `arti: { en: ["flower"], id: ["bunga"] }` |
| Bacaan | `kun_readings`, `on_readings` | `bacaan: { kun: [...], on: [...] }` |
| Respons | Array / objek polos | Amplop `{ data, meta }` (meta memuat sumber data) |
| Relasi | Tidak ada | `deck_id`, endpoint `/v2/decks` |
| Operasi | Hanya GET | GET, POST, PUT, DELETE |

`/v1` membawa header `Deprecation: true`, `Sunset: Wed, 30 Jun 2027 23:59:59 GMT`, dan
`Link: </v2/kanji>; rel="successor-version"`. Semua operasi `/v1` ditandai `deprecated` di `openapi.yaml`.

### Integrasi public API

| API | Dipakai untuk | Dipanggil | Jika gagal |
|---|---|---|---|
| kanjiapi.dev | Arti Inggris, bacaan, jumlah goresan, JLPT | `GET https://kanjiapi.dev/v1/kanji/{karakter}` | 404 jika kanji tidak ada; 502 jika error/tidak terjangkau; 504 jika melewati batas waktu. Server tetap hidup. |
| MyMemory | Terjemahkan arti Inggris → Indonesia | `GET https://api.mymemory.translated.net/get?q={teks}&langpair=en\|id` | Kartu **tetap tersimpan** dengan `terjemahan: "tidak_tersedia"`; admin dapat mengulang lewat `/terjemahkan`. Berlaku untuk timeout, error HTTP, dan kuota habis. |

Keduanya dipanggil dari server dengan batas waktu 5 detik (`PUBLIC_API_TIMEOUT_MS`).
Sesuai ketentuan pemakaian, sumber data dicantumkan pada `meta.sumber` di setiap respons kanji
dan di halaman web. Isi `MYMEMORY_EMAIL` pada `.env` untuk menaikkan kuota harian gratis MyMemory.

## Keamanan

- **API key:** header `X-API-Key` pada semua request (satu-satunya pengecualian: halaman statis `/app`, yang hanya HTML tanpa data). Tanpa/salah → **401**.
- **Login:** `POST /v2/auth/login` → token JWT HS256 bertanda tangan (`JWT_SECRET`), berlaku `TOKEN_TTL_SECONDS` (bawaan 3600). Token tanpa/rusak/kedaluwarsa → **401**.
- **Password:** hash `scrypt` dengan salt acak; tidak pernah disimpan sebagai teks asli.
- **Role:** `admin` (penuh) dan `member` (baca + ubah kemajuan belajar). Role tidak berhak → **403**.
- Pembatas login: 5 kali gagal per menit per akun/alamat → 429. Perbandingan kunci/token memakai `timingSafeEqual`. Body dibatasi 1 MB.

## Dokumentasi dan pengujian

- **`openapi.yaml`** — tempel ke <https://editor.swagger.io> (File → Import file). Memuat seluruh operasi `/v2`, login, `/v1` (deprecated), dan `/graphql`.
- **Postman** — impor `postman/KanjiAPI.postman_collection.json` dan `postman/KanjiAPI.postman_environment.json`, pilih environment *KanjiAPI Lokal*, lalu **Run collection**. 17 request dengan 23 pengecekan (9 request di antaranya skenario negatif). Token disimpan otomatis dari login; data uji dibersihkan sendiri sehingga dapat dijalankan berulang. Request 08 memerlukan internet (memanggil kanjiapi.dev dan MyMemory sungguhan).
- **`npm test`** — pengujian otomatis dengan server tiruan untuk kedua public API (tanpa internet).

## Struktur proyek

```
server.js            titik masuk server
client.js            client console (API key + login + token)
openapi.yaml         dokumentasi OpenAPI 3.0.3
src/
  config.js          pembaca .env dan konfigurasi
  http.js            error HTTP, kirim JSON, baca body
  security.js        API key, scrypt, JWT, role, pembatas login
  store.js           penyimpanan JSON, migrasi v1→v2, data awal
  publicApis.js      kanjiapi.dev dan MyMemory
  services.js        logika bersama REST dan GraphQL
  graphql.js         schema dan resolver GraphQL
  routes.js          router /v1, /v2, /graphql, /app
public/index.html    aplikasi web
data/                kanji.json, decks.json (users.json dibuat otomatis)
postman/             collection dan environment
test/api.test.js     pengujian otomatis
docs/                panduan Git dan skenario demo
```

## Git dan GitHub

Lihat [`docs/PANDUAN_GIT.md`](docs/PANDUAN_GIT.md) untuk alur branch per fitur, commit per anggota, dan tag rilis.
Skenario demo 15 menit ada di [`docs/SKENARIO_DEMO.md`](docs/SKENARIO_DEMO.md).

## Pemecahan masalah

| Gejala | Penyebab / solusi |
|---|---|
| `Konfigurasi tidak lengkap` saat `npm start` | `.env` belum dibuat. Salin dari `.env.example`. |
| `GraphQL` mengembalikan 503 | Paket belum terpasang. Jalankan `npm install`. |
| Semua request 401 | `X-API-Key` tidak sama dengan `API_KEY` di `.env`. |
| Login 429 | Terlalu banyak gagal; tunggu sesuai header `Retry-After`. |
| `terjemahan: "tidak_tersedia"` | MyMemory lambat/kuota habis. Coba `POST /v2/kanji/{id}/terjemahkan` nanti. |
| Lupa password akun | Hapus `data/users.json`, ubah password di `.env`, jalankan ulang server. |
