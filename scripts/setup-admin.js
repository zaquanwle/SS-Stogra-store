"use strict";

const crypto = require("node:crypto");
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
    return Promise.reject(new Error("Jalankan perintah ini dari terminal interaktif."));
  }

  return new Promise((resolve, reject) => {
    let value = "";
    const onData = (chunk) => {
      for (const character of chunk.toString("utf8")) {
        if (character === "\u0003") {
          input.setRawMode(false);
          input.off("data", onData);
          reject(new Error("Pengaturan admin dibatalkan."));
          return;
        }
        if (character === "\r" || character === "\n") {
          input.setRawMode(false);
          input.off("data", onData);
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (character === "\u007f" || character === "\b") {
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

async function main() {
  const username = await ask("Silakan masukkan nama akun Anda: ");
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
    throw new Error("Nama admin harus terdiri dari 3–40 karakter berupa huruf, angka, titik, garis bawah, atau tanda hubung.");
  }
  const discordUserId = await ask("Masukkan Discord ID akun Anda untuk menerima kode login: ");
  if (!/^\d{17,20}$/.test(discordUserId)) {
    throw new Error("Discord ID harus terdiri dari 17–20 angka. Aktifkan Developer Mode Discord untuk menyalin ID.");
  }

  const password = await askSecret("Silakan masukkan sandi akun Anda (minimal 14 karakter): ");
  const confirmation = await askSecret("Silakan ulangi sandi akun Anda: ");
  if (password.length < 14) throw new Error("Sandi harus terdiri dari minimal 14 karakter.");
  if (password.length > 256) throw new Error("Sandi tidak boleh melebihi 256 karakter.");
  if (password !== confirmation) throw new Error("Konfirmasi sandi belum cocok. Silakan ulangi pengaturan.");

  const salt = crypto.randomBytes(16).toString("base64url");
  const hash = crypto.scryptSync(password, salt, 64).toString("base64url");
  let contents = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  contents = updateEnv(contents, "ADMIN_USERNAME", username);
  contents = updateEnv(contents, "ADMIN_PASSWORD_HASH", `scrypt$${salt}$${hash}`);
  contents = updateEnv(contents, "ADMIN_DISCORD_USER_ID", discordUserId);
  fs.writeFileSync(envPath, contents, { encoding: "utf8", mode: 0o600 });
  process.stdout.write("Pengaturan akun admin berhasil disimpan. Jangan bagikan file konfigurasi. Jika server sedang berjalan, mulai ulang layanan sebelum masuk ke panel.\n");
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
