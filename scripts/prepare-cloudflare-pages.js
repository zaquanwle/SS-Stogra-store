"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const output = path.join(root, "_site");

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(path.join(output, "css"), { recursive: true });
fs.mkdirSync(path.join(output, "js"), { recursive: true });
fs.mkdirSync(path.join(output, "data"), { recursive: true });

for (const name of fs.readdirSync(root).filter((entry) => entry.endsWith(".html"))) {
  fs.copyFileSync(path.join(root, name), path.join(output, name));
}
for (const name of fs.readdirSync(path.join(root, "js")).filter((entry) => entry.endsWith(".js"))) {
  fs.copyFileSync(path.join(root, "js", name), path.join(output, "js", name));
}
fs.copyFileSync(path.join(root, "css", "style.css"), path.join(output, "css", "style.css"));
fs.copyFileSync(path.join(root, "data", "site-content.json"), path.join(output, "data", "site-content.json"));
fs.writeFileSync(path.join(output, "js", "site-mode.js"), '"use strict";\nwindow.STOGRA_STATIC_MODE = false;\n');
fs.writeFileSync(path.join(output, ".nojekyll"), "");
process.stdout.write("Cloudflare Pages files prepared in _site. Private data and server files were excluded.\n");
