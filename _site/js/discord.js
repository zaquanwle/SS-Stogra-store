"use strict";

const title = document.getElementById("discordStatusTitle");
const summary = document.getElementById("discordStatusMessage");
const websiteStatus = document.getElementById("websiteStatus");
const websiteMessage = document.getElementById("websiteStatusMessage");
const botStatus = document.getElementById("botStatus");
const botMessage = document.getElementById("botStatusMessage");
const commandsStatus = document.getElementById("commandsStatus");
const commandsMessage = document.getElementById("commandsStatusMessage");
const securityMessage = document.getElementById("securityMonitorMessage");
const inviteLink = document.querySelector("[data-discord-invite]");

function setState(element, label, isWarning = false) {
  element.textContent = label;
  element.classList.toggle("status-warning", isWarning);
}

async function refreshDiscordStatus() {
  title.textContent = "Memeriksa layanan…";
  if (!await window.stograSite.backendAvailable()) {
    const inviteUrl = window.stograSite.discordInviteUrl;
    if (inviteLink) {
      inviteLink.href = inviteUrl;
      inviteLink.target = "_blank";
      inviteLink.rel = "noopener noreferrer";
    }
    title.textContent = "Versi statis GitHub Pages";
    summary.textContent = "Halaman komunitas tersedia, tetapi status server, monitor keamanan, dan bot Discord tidak berjalan pada hosting statis.";
    setState(websiteStatus, "HALAMAN STATIS");
    websiteMessage.textContent = "Website hanya menayangkan konten. API backend belum dipasang.";
    setState(botStatus, "TIDAK BERJALAN", true);
    botMessage.textContent = "Bot Discord memerlukan proses server yang selalu aktif.";
    setState(commandsStatus, "TIDAK TERSEDIA", true);
    commandsMessage.textContent = "Perintah bot tidak dapat dijalankan melalui GitHub Pages.";
    securityMessage.textContent = "Tidak ada monitor server pada versi statis ini.";
    document.getElementById("discordCommandsDescription").textContent =
      "Daftar di bawah hanya dokumentasi. Perintah Discord belum aktif karena GitHub Pages tidak menjalankan backend atau bot.";
    const securityItems = document.querySelectorAll("#securityScopeList li");
    securityItems[0].textContent = "Status server tidak dipantau pada versi GitHub Pages statis.";
    securityItems[1].textContent = "Pembatasan akses dan percobaan login tidak berjalan pada versi ini.";
    securityItems[2].textContent = "Notifikasi Discord membutuhkan backend dan bot yang aktif.";
    return;
  }
  try {
    const [response, configResponse, widgetResponse] = await Promise.all([
      fetch(window.stograSite.url("api/discord/status"), { cache: "no-store" }),
      fetch(window.stograSite.url("api/public-config"), { cache: "no-store" }),
      fetch(window.stograSite.url("api/discord/widget"), { cache: "no-store" })
    ]);
    if (!response.ok || !configResponse.ok || !widgetResponse.ok) {
      throw new Error("Status layanan belum dapat dibaca.");
    }
    const result = await response.json();
    const config = await configResponse.json();
    const widget = await widgetResponse.json();
    const serverHealthy = result.website.status === "ok";
    const modeEnabled = result.website.maintenanceMode === true;
    const bot = result.bot;
    const interactionsMode = bot.mode === "interactions";
    const inviteUrl = config.discord?.inviteUrl || widget.inviteUrl;
    if (inviteUrl) inviteLink.href = inviteUrl;
    else inviteLink.hidden = true;

    setState(websiteStatus, modeEnabled ? "MODE DARURAT" : serverHealthy ? "AKTIF" : "GANGGUAN", !serverHealthy || modeEnabled);
    websiteMessage.textContent = modeEnabled
      ? "Admin membatasi fitur publik sementara; bantuan dan laporan tetap tersedia."
      : serverHealthy ? "Server merespons permintaan status." : "Server perlu diperiksa melalui pusat bantuan.";

    setState(botStatus, interactionsMode && bot.configured
      ? "INTERAKSI AKTIF"
      : bot.connected ? "TERHUBUNG" : bot.configured ? "BELUM TERHUBUNG" : "BELUM DIATUR",
    interactionsMode ? !bot.configured : !bot.connected);
    botMessage.textContent = interactionsMode
      ? bot.configured
        ? `Bot menggunakan Discord Interactions berbasis HTTP; bot tidak memerlukan koneksi Gateway yang selalu aktif. Notifikasi privat ${bot.alertsConfigured ? "sudah disiapkan" : "belum memiliki channel"}.`
        : "Atur endpoint interaksi Discord, token bot, dan ID aplikasi pada layanan Cloudflare."
      : bot.connected
      ? `Bot aktif${bot.readyAt ? ` sejak ${new Date(bot.readyAt).toLocaleString("id-ID")}` : ""}. Notifikasi privat ${bot.alertsConfigured ? "sudah disiapkan" : "belum memiliki channel"}.`
      : bot.lastError === "login-failed"
        ? "Koneksi bot gagal. Pengelola perlu memeriksa token dan izin aplikasi pada server."
        : "Bot aktif setelah pengelola mengatur koneksi aplikasi Discord pada server.";

    setState(commandsStatus, bot.commandsRegistered ? "TERSEDIA" : "BELUM AKTIF", !bot.commandsRegistered);
    commandsMessage.textContent = interactionsMode && bot.commandsRegistered
      ? "Perintah bot didaftarkan dan diproses melalui endpoint Discord Interactions."
      : bot.commandsRegistered
      ? "Perintah bot berhasil didaftarkan pada server StograStore."
      : bot.adminAllowlistConfigured
        ? "Perintah akan tersedia setelah bot terhubung dan terdaftar."
        : "Perintah admin menunggu allowlist user/role Discord yang aman.";

    securityMessage.textContent = result.website.securityStatus === "attention"
      ? "Monitor mencatat aktivitas yang perlu ditinjau admin. Rincian hanya tersedia di panel admin."
      : "Monitor server aktif. Sistem ini memeriksa layanan web, bukan perangkat pengunjung.";
    title.textContent = modeEnabled
      ? "Mode darurat website sedang aktif"
      : !serverHealthy
        ? "Website memerlukan pemeriksaan"
        : interactionsMode && bot.configured
          ? "Website aktif; bot Discord menerima interaksi melalui endpoint serverless"
          : bot.connected
          ? "Website dan bot Discord terhubung"
          : "Website aktif; bot Discord belum tersambung";
    summary.textContent = widget.enabled
      ? `${widget.name || "Server StograStore"} tersedia${Number.isInteger(widget.presenceCount) ? ` dengan ${widget.presenceCount} anggota online` : ""}.`
      : widget.message || "Tautan undangan Discord tetap dapat digunakan.";
  } catch {
    title.textContent = "Status layanan belum tersedia";
    summary.textContent = "Periksa koneksi Anda atau coba lagi beberapa saat.";
    setState(websiteStatus, "TIDAK DIKETAHUI", true);
    websiteMessage.textContent = "Layanan status tidak dapat dijangkau.";
    setState(botStatus, "TIDAK DIKETAHUI", true);
    botMessage.textContent = "Koneksi bot belum dapat diperiksa.";
    setState(commandsStatus, "TIDAK DIKETAHUI", true);
    commandsMessage.textContent = "Coba periksa lagi setelah website tersambung.";
    securityMessage.textContent = "Pemeriksaan keamanan tidak tersedia saat server tidak dapat dihubungi.";
  }
}

document.getElementById("refreshDiscordStatus").addEventListener("click", refreshDiscordStatus);
document.getElementById("copyrightYear").textContent = String(new Date().getFullYear());
refreshDiscordStatus();
window.setInterval(refreshDiscordStatus, 30000);

document.querySelector("[data-security-status]")?.addEventListener("click", (event) => {
  event.preventDefault();
  window.location.assign(window.stograSite.url("bantuan.html"));
});

window.addEventListener("error", (event) => {
  if (event instanceof ErrorEvent && !window.stograSite.isStatusPage()) {
    window.location.assign(window.stograSite.url("status.html?issue=web-error"));
  }
});
