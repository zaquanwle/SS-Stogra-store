"use strict";

const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");

const envPath = path.resolve(__dirname, "..", ".env");

function ask(question) {
  const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => terminal.question(question, (answer) => {
    terminal.close();
    resolve(answer.trim());
  }));
}

function askSecret(label) {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    return Promise.reject(new Error("Silakan jalankan pengaturan ini melalui terminal interaktif."));
  }
  return new Promise((resolve, reject) => {
    let value = "";
    const onData = (chunk) => {
      for (const character of chunk.toString("utf8")) {
        if (character === "\u0003") {
          input.setRawMode(false);
          input.off("data", onData);
          reject(new Error("Pengaturan koneksi Discord dibatalkan."));
          return;
        }
        if (character === "\r" || character === "\n") {
          input.setRawMode(false);
          input.off("data", onData);
          process.stdout.write("\n");
          resolve(value);
        } else if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
        } else if (character >= " ") {
          value += character;
        }
      }
    };
    process.stdout.write(label);
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
  });
}

function updateEnv(contents, key, value) {
  const pattern = new RegExp(`^${key}=.*$`, "m");
  const line = `${key}=${value}`;
  return pattern.test(contents) ? contents.replace(pattern, line) : `${contents.trimEnd()}\n${line}\n`;
}

function readEnvValue(contents, key) {
  const line = contents.split(/\r?\n/).find((entry) => entry.startsWith(`${key}=`));
  return line ? line.slice(key.length + 1).trim().replace(/^["']|["']$/g, "") : "";
}

function validIds(value) {
  if (!value) return true;
  return value.split(",").every((id) => /^\d{17,20}$/.test(id.trim()));
}

async function main() {
  let contents = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  const token = await askSecret("Masukkan token bot Discord (input tidak akan ditampilkan): ");
  if (token.length < 30 || /\s/.test(token)) {
    throw new Error("Token bot tidak valid. Periksa kembali token pada Discord Developer Portal.");
  }

  const configuredGuildId = readEnvValue(contents, "DISCORD_GUILD_ID");
  const guildInput = await ask(`ID server StograStore${configuredGuildId ? " (tekan Enter untuk memakai ID yang tersimpan)" : ""}: `);
  const guildId = guildInput || configuredGuildId;
  if (!/^\d{17,20}$/.test(guildId)) {
    throw new Error("ID server Discord belum valid. Periksa kembali ID server StograStore.");
  }
  const channelId = await ask("ID channel admin privat untuk laporan dan peringatan: ");
  const adminUserIds = await ask("Discord user ID admin yang diizinkan (pisahkan dengan koma): ");
  const adminRoleIds = await ask("Discord role ID admin yang diizinkan (pisahkan dengan koma, opsional): ");
  const configuredSiteUrl = readEnvValue(contents, "PUBLIC_SITE_URL") || "http://localhost:3000";
  const siteUrlInput = await ask(`Alamat website${configuredSiteUrl ? " (tekan Enter untuk memakai alamat yang tersimpan)" : ""}: `);
  const siteUrl = siteUrlInput || configuredSiteUrl;
  if (!/^\d{17,20}$/.test(channelId) || !validIds(adminUserIds) || !validIds(adminRoleIds)) {
    throw new Error("Periksa kembali ID channel, user, dan role Discord. ID berisi 17–20 digit.");
  }
  if (!adminUserIds.trim() && !adminRoleIds.trim()) {
    throw new Error("Tambahkan sekurangnya satu user ID atau role ID admin yang diizinkan.");
  }
  let siteUrlObject;
  try {
    siteUrlObject = new URL(siteUrl);
  } catch {
    throw new Error("Alamat website belum valid.");
  }
  if (siteUrlObject.protocol !== "https:" &&
      !(siteUrlObject.protocol === "http:" && ["localhost", "127.0.0.1"].includes(siteUrlObject.hostname))) {
    throw new Error("Alamat website publik harus menggunakan HTTPS.");
  }

  contents = updateEnv(contents, "DISCORD_GUILD_ID", guildId);
  contents = updateEnv(contents, "DISCORD_BOT_TOKEN", token);
  contents = updateEnv(contents, "DISCORD_ALERT_CHANNEL_ID", channelId);
  contents = updateEnv(contents, "DISCORD_ADMIN_USER_IDS", adminUserIds.replace(/\s/g, ""));
  contents = updateEnv(contents, "DISCORD_ADMIN_ROLE_IDS", adminRoleIds.replace(/\s/g, ""));
  contents = updateEnv(contents, "PUBLIC_SITE_URL", siteUrlObject.origin);
  fs.writeFileSync(envPath, contents, { encoding: "utf8", mode: 0o600 });
  process.stdout.write("Koneksi bot Discord telah disimpan dengan aman. Mulai ulang website untuk mengaktifkan koneksi dan perintah bot.\n");
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
