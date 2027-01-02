"use strict";

const fs = require("node:fs");
const path = require("node:path");

function readVariables(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const values = {};
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match) values[match[1]] = match[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return values;
}

const root = path.resolve(__dirname, "..");
const values = {
  ...readVariables(path.join(root, ".env")),
  ...readVariables(path.join(root, ".dev.vars"))
};

const commands = [{
  name: "stogra",
  description: "Status, bantuan, dan layanan komunitas StograStore.",
  type: 1,
  options: [
    { type: 1, name: "status", description: "Periksa status website StograStore." },
    { type: 1, name: "bantuan", description: "Lihat tautan pusat bantuan StograStore." },
    {
      type: 1,
      name: "lapor",
      description: "Kirim laporan kendala website.",
      options: [
        {
          type: 3, name: "kategori", description: "Pilih kategori kendala.", required: true,
          choices: [
            { name: "Website tidak menyala", value: "website-down" },
            { name: "Kode / tampilan rusak", value: "broken-code" },
            { name: "Kendala lainnya", value: "other" }
          ]
        },
        { type: 3, name: "uraian", description: "Jelaskan kendala tanpa data rahasia.", required: true, min_length: 10, max_length: 1000 }
      ]
    },
    {
      type: 2,
      name: "admin",
      description: "Perintah privat untuk admin yang telah diizinkan.",
      options: [
        { type: 1, name: "laporan", description: "Lihat ringkasan laporan terbaru." },
        { type: 1, name: "keamanan", description: "Tinjau aktivitas keamanan website." },
        {
          type: 1,
          name: "tindak-lanjut",
          description: "Perbarui status laporan.",
          options: [
            { type: 3, name: "id", description: "ID laporan.", required: true, max_length: 36 },
            {
              type: 3, name: "status", description: "Status penanganan.", required: true,
              choices: [
                { name: "Baru", value: "baru" },
                { name: "Ditangani", value: "ditangani" },
                { name: "Ditutup", value: "ditutup" }
              ]
            },
            { type: 3, name: "catatan", description: "Catatan tindak lanjut internal.", required: false, max_length: 1000 }
          ]
        },
        { type: 1, name: "pengguna", description: "Lihat sesi Discord website yang aktif." },
        {
          type: 1,
          name: "darurat",
          description: "Atur mode darurat website.",
          options: [{ type: 5, name: "aktif", description: "Aktifkan atau nonaktifkan.", required: true }]
        },
        {
          type: 1,
          name: "konten",
          description: "Perbarui teks website.",
          options: [
            {
              type: 3, name: "bagian", description: "Bagian yang akan diperbarui.", required: true,
              choices: [
                { name: "Deskripsi beranda", value: "heroDescription" },
                { name: "Judul tentang kami", value: "aboutTitle" },
                { name: "Deskripsi tentang kami", value: "aboutDescription" },
                { name: "Nama kolaborasi", value: "collaborationName" },
                { name: "Deskripsi kolaborasi", value: "collaborationDescription" }
              ]
            },
            { type: 3, name: "isi", description: "Teks baru.", required: true, max_length: 500 }
          ]
        }
      ]
    }
  ]
}];

async function main() {
  const token = values.DISCORD_BOT_TOKEN || "";
  const applicationId = values.DISCORD_APPLICATION_ID || "";
  const guildId = values.DISCORD_GUILD_ID || "";
  if (token.length < 30 || !/^\d{17,20}$/.test(applicationId) || !/^\d{17,20}$/.test(guildId)) {
    throw new Error("Isi DISCORD_BOT_TOKEN, DISCORD_APPLICATION_ID, dan DISCORD_GUILD_ID di .dev.vars atau .env terlebih dahulu.");
  }
  const response = await fetch(`https://discord.com/api/v10/applications/${applicationId}/guilds/${guildId}/commands`, {
    method: "PUT",
    headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands)
  });
  if (!response.ok) throw new Error(`Pendaftaran slash command gagal (HTTP ${response.status}). Periksa token dan ID aplikasi/server.`);
  process.stdout.write("Slash command StograStore berhasil didaftarkan ke server Discord.\n");
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
