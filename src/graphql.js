// Endpoint POST /graphql. Memakai paket resmi `graphql` (satu-satunya package tambahan).
// Aturan akses dan validasi berasal dari services.js yang sama dengan REST.
const { HttpError } = require("./http");

const SDL = `
  type Arti {
    en: [String!]!
    id: [String!]!
  }

  type Bacaan {
    kun: [String!]!
    on: [String!]!
  }

  type Deck {
    id: Int!
    nama: String!
    deskripsi: String!
    jumlah_kanji: Int!
    dibuat: String!
    kanji: [Kanji!]!
  }

  type Kanji {
    id: Int!
    kanji: String!
    arti: Arti!
    bacaan: Bacaan!
    stroke_count: Int
    grade: Int
    jlpt: Int
    status: String!
    review_count: Int!
    catatan: String!
    deck_id: Int
    terjemahan: String!
    ditambahkan: String!
    diperbarui: String
    deck: Deck
  }

  type Query {
    semuaKanji(status: String, deckId: Int): [Kanji!]!
    kanji(id: Int!): Kanji
    kanjiAcak: Kanji
    semuaDeck: [Deck!]!
    deck(id: Int!): Deck
  }

  type Mutation {
    tambahKanji(kanji: String!, deckId: Int): Kanji!
    ubahKanji(
      id: Int!
      status: String
      catatan: String
      reviewCount: Int
      deckId: Int
    ): Kanji!
    hapusKanji(id: Int!): Kanji!
  }
`;

let gql = null;
let schema = null;

function muat() {
    if (!gql) {
        try {
            gql = require("graphql");
        } catch {
            throw new HttpError(
                503,
                "Paket 'graphql' belum terpasang di server. Jalankan: npm install"
            );
        }

        schema = gql.buildSchema(SDL);
    }
}

// Membuat resolver akar. Relasi (Kanji.deck dan Deck.kanji) berupa fungsi
// yang baru dijalankan jika field tersebut diminta oleh query.
function buildRoot(services, user) {
    const bungkusKanji = (k) =>
        k && {
            ...k,
            deck: async () =>
                k.deck_id == null ? null : bungkusDeck(await services.getDeck(k.deck_id, user))
        };

    const bungkusDeck = (d) =>
        d && {
            ...d,
            kanji: async () => (await services.listKanjiDalamDeck(d.id, user)).map(bungkusKanji)
        };

    const adaKey = (args, key) => Object.prototype.hasOwnProperty.call(args, key);

    return {
        semuaKanji: async (args) =>
            (await services.listKanji({ status: args.status, deckId: args.deckId }, user)).map(bungkusKanji),

        kanji: async (args) => bungkusKanji(await services.getKanji(args.id, user)),

        kanjiAcak: async () => bungkusKanji(await services.randomKanji(user)),

        semuaDeck: async () => (await services.listDecks(user)).map(bungkusDeck),

        deck: async (args) => bungkusDeck(await services.getDeck(args.id, user)),

        tambahKanji: async (args) => {
            const input = { kanji: args.kanji };
            if (adaKey(args, "deckId")) input.deck_id = args.deckId;

            return bungkusKanji(await services.createKanji(input, user));
        },

        ubahKanji: async (args) => {
            const input = {};
            if (adaKey(args, "status")) input.status = args.status;
            if (adaKey(args, "catatan")) input.catatan = args.catatan;
            if (adaKey(args, "reviewCount")) input.review_count = args.reviewCount;
            if (adaKey(args, "deckId")) input.deck_id = args.deckId;

            return bungkusKanji(await services.updateKanji(args.id, input, user));
        },

        hapusKanji: async (args) => bungkusKanji(await services.deleteKanji(args.id, user))
    };
}

/**
 * Menjalankan satu permintaan GraphQL dan menentukan status HTTP-nya.
 * Kesalahan akses/validasi dari services dipetakan ke status HTTP yang sama
 * dengan REST (401, 403, 404, 409, ...), bukan selalu 200.
 */
async function executeGraphql(body, user, services) {
    muat();

    if (!body || typeof body.query !== "string" || !body.query.trim()) {
        throw new HttpError(400, "Field 'query' wajib berupa teks GraphQL.");
    }

    if (
        body.variables !== undefined &&
        body.variables !== null &&
        (typeof body.variables !== "object" || Array.isArray(body.variables))
    ) {
        throw new HttpError(400, "Field 'variables' harus berupa objek.");
    }

    const result = await gql.graphql({
        schema,
        source: body.query,
        rootValue: buildRoot(services, user),
        contextValue: { user },
        variableValues: body.variables || undefined,
        operationName: body.operationName || undefined
    });

    let status = 200;
    const errors = (result.errors || []).map((e) => {
        const asli = e.originalError;

        if (asli instanceof HttpError) {
            if (status === 200) status = asli.statusCode;
            return { message: e.message, path: e.path };
        }

        if (asli) {
            console.error("Kesalahan GraphQL:", asli.message);
            if (status === 200) status = 500;
            return { message: "Terjadi kesalahan internal server.", path: e.path };
        }

        // Kesalahan sintaks atau validasi query.
        if (status === 200 && result.data === undefined) status = 400;
        return { message: e.message, locations: e.locations };
    });

    const payload = {};
    if (result.data !== undefined) payload.data = result.data;
    if (errors.length > 0) payload.errors = errors;

    return { status, body: payload };
}

module.exports = { executeGraphql, SDL };
