const http = require("http");
const { validateConfig } = require("./config");
const { HttpError, sendJson } = require("./http");
const { createStore, initStore } = require("./store");
const { createServices } = require("./services");
const publicApis = require("./publicApis");
const { createRouter } = require("./routes");

async function createApp(cfg, overrides = {}) {
    validateConfig(cfg);

    const store = createStore(cfg.dataDir);
    await initStore(store, cfg);

    const services = createServices({
        store,
        cfg,
        publicApis: overrides.publicApis || publicApis
    });

    const router = createRouter({ cfg, services });

    return http.createServer((req, res) => {
        router(req, res).catch((error) => {
            if (res.headersSent) {
                res.destroy();
                return;
            }

            if (error instanceof HttpError) {
                sendJson(res, error.statusCode, { error: error.message }, error.headers);
                return;
            }

            console.error("Kesalahan server:", error.message);
            sendJson(res, 500, { error: "Terjadi kesalahan internal server." });
        });
    });
}

module.exports = { createApp };
