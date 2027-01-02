"use strict";

const issue = new URLSearchParams(window.location.search).get("issue");
const message = document.getElementById("errorMessage");
const title = document.getElementById("statusTitle");
const detail = document.getElementById("statusDetail");

const notices = {
  "discord-setup": ["Login Discord belum tersedia", "Silakan hubungi pengelola StograStore jika memerlukan bantuan untuk menghubungkan Discord."],
  "discord-auth": ["Login Discord gagal", "Otorisasi tidak selesai. Coba ulangi dari situs dan pastikan URL callback terdaftar pada Discord Developer Portal."],
  "web-error": ["Website mengalami gangguan", "Bot bantuan tidak bisa memastikan penyebab setiap error. Periksa status server atau kirim laporan kendala."]
};

if (message.textContent.includes("{{STATUS_MESSAGE}}")) {
  message.textContent = "Halaman ini disiapkan untuk memberi informasi saat layanan mengalami gangguan. Periksa status layanan atau kirim laporan melalui pusat bantuan.";
}
if (message.textContent.includes("Mode darurat diaktifkan oleh admin")) {
  title.textContent = "Mode darurat aktif";
  detail.textContent = "Admin membatasi sementara fitur publik. Pusat bantuan, laporan kendala, dan panel admin tetap tersedia.";
} else if (notices[issue]) {
  title.textContent = notices[issue][0];
  detail.textContent = notices[issue][1];
}
