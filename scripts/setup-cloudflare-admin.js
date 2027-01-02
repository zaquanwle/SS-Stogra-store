"use strict";

const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");

const varsPath = path.resolve(__dirname, "..", ".dev.vars");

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

function updateValue(contents, key, value) {
  const pattern = new RegExp(`^${key}=.*$`, "m");
  const line = `${key}=${value}`;
  return pattern.test(contents) ? contents.replace(pattern, line) : `${contents.trimEnd()}\n${line}\n`;
}

function removeValue(contents, key) {
  return contents.replace(new RegExp(`^${key}=.*(?:\\r?\\n|$)`, "m"), "");
}

async function main() {
  const supabaseUrl = await ask("Masukkan URL project Supabase (https://....supabase.co): ");
  let parsedUrl;
  try {
    parsedUrl = new URL(supabaseUrl);
  } catch {
    throw new Error("URL Supabase tidak valid.");
  }
  if (parsedUrl.protocol !== "https:" || parsedUrl.username || parsedUrl.password) {
    throw new Error("URL Supabase harus menggunakan HTTPS.");
  }
  const anonKey = await ask("Masukkan Supabase publishable/anon key: ");
  const serviceRoleKey = await askSecret("Masukkan Supabase service_role/secret key: ");
  if (!anonKey || !serviceRoleKey) throw new Error("Kedua kunci Supabase wajib diisi.");
  const username = await ask("Silakan masukkan nama akun admin: ");
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
    throw new Error("Nama admin harus terdiri dari 3–40 karakter berupa huruf, angka, titik, garis bawah, atau tanda hubung.");
  }
  const discordUserId = await ask("Masukkan Discord ID akun admin untuk menerima kode login: ");
  if (!/^\d{17,20}$/.test(discordUserId)) throw new Error("Discord ID harus terdiri dari 17–20 angka.");
  const password = await askSecret("Masukkan sandi admin (minimal 14 karakter): ");
  const confirmation = await askSecret("Ulangi sandi admin: ");
  if (password.length < 14 || password.length > 256) throw new Error("Sandi harus terdiri dari 14–256 karakter.");
  if (password !== confirmation) throw new Error("Konfirmasi sandi belum cocok.");

  let contents = fs.existsSync(varsPath) ? fs.readFileSync(varsPath, "utf8") : "";
  const email = `admin-${username.toLowerCase()}@stograstore.invalid`;
  const currentEmail = /^ADMIN_AUTH_EMAIL=(.*)$/m.exec(contents)?.[1] || "";
  const currentUserId = /^ADMIN_AUTH_USER_ID=(.*)$/m.exec(contents)?.[1] || "";
  let authUserId;
  const endpoint = `${parsedUrl.origin}/auth/v1/admin/users`;
  const headers = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    "Content-Type": "application/json"
  };
  const userPayload = {
    email,
    password,
    email_confirm: true,
    user_metadata: { stogra_admin_username: username }
  };
  let response;
  if (currentEmail === email && /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(currentUserId)) {
    response = await fetch(`${endpoint}/${encodeURIComponent(currentUserId)}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ password, user_metadata: userPayload.user_metadata }),
      signal: AbortSignal.timeout(10000)
    });
    authUserId = currentUserId;
  } else {
    response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(userPayload),
      signal: AbortSignal.timeout(10000)
    });
  }
  if (!response.ok) {
    const reason = response.status === 422 || response.status === 409
      ? "Email admin sudah terdaftar di Supabase, tetapi tidak cocok dengan akun yang tersimpan di .dev.vars."
      : `Supabase menolak pengaturan akun (HTTP ${response.status}). Periksa URL dan kunci Supabase.`;
    throw new Error(reason);
  }
  const result = await response.json();
  authUserId = authUserId || result.id;
  if (!/^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(authUserId || "")) {
    throw new Error("Supabase tidak memberikan ID akun yang valid.");
  }
  contents = removeValue(contents, "ADMIN_PASSWORD_HASH");
  contents = updateValue(contents, "SUPABASE_URL", parsedUrl.origin);
  contents = updateValue(contents, "SUPABASE_ANON_KEY", anonKey);
  contents = updateValue(contents, "SUPABASE_SERVICE_ROLE_KEY", serviceRoleKey);
  contents = updateValue(contents, "ADMIN_USERNAME", username);
  contents = updateValue(contents, "ADMIN_AUTH_EMAIL", email);
  contents = updateValue(contents, "ADMIN_AUTH_USER_ID", authUserId);
  contents = updateValue(contents, "ADMIN_DISCORD_USER_ID", discordUserId);
  fs.writeFileSync(varsPath, contents, { encoding: "utf8", mode: 0o600 });
  process.stdout.write("Akun admin Supabase dan konfigurasi tersimpan di .dev.vars (tidak ikut Git). Unggah secrets sesuai petunjuk README sebelum login publik.\n");
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
