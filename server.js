// Kelompok 9 - KanjiAPI (Project Based 2)
console.log("Kelompok 9 - KanjiAPI v2");
console.log("Andi Husni Mubarak F5512520061");
console.log("Moh. Fikram F5512520066");
console.log("Taufik Gandai F5512520072");

const { loadEnvFile, getConfig } = require("./src/config");

loadEnvFile();

const { createApp } = require("./src/app");
const cfg = getConfig();

createApp(cfg)
    .then((server) => {
        server.listen(cfg.port, () => {
            console.log(`Server berjalan di http://localhost:${cfg.port}`);
            console.log(`Halaman web : http://localhost:${cfg.port}/app`);
            console.log(`REST v2     : http://localhost:${cfg.port}/v2/kanji`);
            console.log(`GraphQL     : POST http://localhost:${cfg.port}/graphql`);
        });
    })
    .catch((error) => {
        console.error(error.message);
        process.exit(1);
    });
