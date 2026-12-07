// Utilitas HTTP kecil: error terstruktur, kirim JSON, baca body.
class HttpError extends Error {
    constructor(statusCode, message, headers = {}) {
        super(message);
        this.name = "HttpError";
        this.statusCode = statusCode;
        this.headers = headers;
    }
}

function sendJson(res, statusCode, data, headers = {}) {
    res.writeHead(statusCode, {
        "Content-Type": "application/json; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
        ...headers
    });

    res.end(JSON.stringify(data));
}

function readJsonBody(req, limitBytes = 1_000_000) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        let tooLarge = false;

        req.on("data", (chunk) => {
            size += chunk.length;

            if (size > limitBytes) {
                tooLarge = true;
                return; // sisa data dibuang, tidak disimpan.
            }

            chunks.push(chunk);
        });

        req.on("end", () => {
            if (tooLarge) {
                reject(new HttpError(413, "Body terlalu besar."));
                return;
            }

            const body = Buffer.concat(chunks).toString("utf8");

            if (!body.trim()) {
                resolve(null);
                return;
            }

            try {
                resolve(JSON.parse(body));
            } catch {
                reject(new HttpError(400, "Format JSON tidak valid."));
            }
        });

        req.on("error", reject);
    });
}

module.exports = { HttpError, sendJson, readJsonBody };
