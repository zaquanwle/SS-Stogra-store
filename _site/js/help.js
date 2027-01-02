"use strict";

const reportForm = document.getElementById("reportForm");
const reportMessage = document.getElementById("reportMessage");
const diagnosticTitle = document.getElementById("diagnosticTitle");
const diagnosticDescription = document.getElementById("diagnosticDescription");
const diagnosticSteps = document.getElementById("diagnosticSteps");

function renderDiagnostics(steps) {
  diagnosticSteps.replaceChildren();
  steps.forEach((step) => {
    const item = document.createElement("li");
    item.textContent = step;
    diagnosticSteps.append(item);
  });
}

async function checkHealth() {
  const indicator = document.getElementById("healthIndicator");
  const title = document.getElementById("healthTitle");
  const message = document.getElementById("healthMessage");
  title.textContent = "Memeriksa status website…";
  indicator.classList.remove("health-warning");
  diagnosticTitle.textContent = "Diagnosis otomatis sedang berjalan";
  diagnosticDescription.textContent = "Pemeriksaan hanya menggunakan informasi yang browser bagikan dan respons layanan website.";
  renderDiagnostics([
    `Koneksi browser: ${navigator.onLine ? "terdeteksi online" : "terdeteksi offline"}.`,
    `Koneksi aman: ${window.isSecureContext ? "ya" : "tidak terdeteksi"}.`,
    "Status server: sedang diperiksa."
  ]);
  const steps = [
    `Koneksi browser: ${navigator.onLine ? "terdeteksi online" : "terdeteksi offline"}.`,
    `Koneksi aman: ${window.isSecureContext ? "ya" : "tidak terdeteksi"}.`
  ];
  const inviteLink = document.querySelector("[data-support-invite]");
  if (!await window.stograSite.backendAvailable()) {
    title.textContent = "Halaman statis aktif; server bantuan tidak terpasang";
    message.textContent = "GitHub Pages hanya menayangkan halaman. Pemeriksaan server dan pengiriman laporan memerlukan backend.";
    indicator.classList.add("health-warning");
    diagnosticTitle.textContent = "Fitur bantuan server belum tersedia";
    diagnosticDescription.textContent = "Gunakan tautan Discord untuk menghubungi komunitas. Tidak ada pemindaian perangkat atau jaringan.";
    steps.push("Backend website: tidak tersedia pada hosting statis.");
    renderDiagnostics(steps);
    reportForm.querySelectorAll("input, select, textarea, button").forEach((control) => {
      control.disabled = true;
    });
    document.getElementById("reportDescription").textContent =
      "Formulir laporan hanya berfungsi jika website dijalankan dengan server backend. Gunakan tautan Discord untuk menghubungi komunitas.";
    reportMessage.textContent = "Formulir laporan memerlukan server backend. Silakan hubungi komunitas melalui Discord.";
    if (inviteLink) inviteLink.href = window.stograSite.discordInviteUrl;
    return;
  }
  try {
    const response = await fetch(window.stograSite.url("api/health"), { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error("Server memberikan respons gangguan.");
    const health = await response.json();
    const maintenance = health.maintenanceMode === true;
    const healthy = health.status === "ok" && navigator.onLine && window.isSecureContext;
    title.textContent = maintenance
      ? "Mode darurat sedang diaktifkan oleh admin"
      : health.status === "ok" ? "Layanan website merespons" : "Layanan website mengalami gangguan";
    message.textContent = window.isSecureContext
      ? "Koneksi menggunakan konteks aman. Pemeriksaan ini tidak memindai perangkat atau jaringan Wi-Fi Anda."
      : "Koneksi aman tidak terdeteksi. Hindari mengirim informasi sensitif.";
    indicator.classList.toggle("health-warning", !healthy || maintenance);
    steps.push(`Status server: ${maintenance ? "mode darurat aktif" : "merespons normal"}.`);
    diagnosticTitle.textContent = maintenance ? "Mode darurat aktif" : healthy ? "Tidak ditemukan kendala pada pemeriksaan dasar" : "Ada hal yang perlu diperiksa";
    diagnosticDescription.textContent = maintenance
      ? "Beberapa fitur situs dibatasi sementara oleh admin. Bantuan dan laporan tetap tersedia."
      : "Situs tidak dapat memindai antivirus, file, akses perangkat, atau kondisi Wi-Fi.";
  } catch {
    title.textContent = "Status server tidak dapat diperiksa";
    message.textContent = navigator.onLine
      ? "Server tidak merespons. Masalah dapat berasal dari layanan website atau jalur jaringan."
      : "Browser melaporkan tidak ada koneksi. Periksa jaringan perangkat secara manual.";
    indicator.classList.add("health-warning");
    diagnosticTitle.textContent = navigator.onLine ? "Server tidak merespons" : "Koneksi browser terdeteksi offline";
    diagnosticDescription.textContent = "Pemeriksaan tidak dapat memastikan penyebab pada perangkat atau router.";
    steps.push("Status server: tidak dapat dijangkau.");
  }
  renderDiagnostics(steps);
}

document.getElementById("checkHealth").addEventListener("click", checkHealth);
async function updateSecurityStatus() {
  const pill = document.querySelector("[data-security-status]");
  if (!pill) return;
  if (!await window.stograSite.backendAvailable()) {
    pill.classList.remove("security-alert");
    pill.querySelector("b").textContent = "STATIC";
    pill.title = "Halaman statis tidak menjalankan monitor server.";
    return;
  }
  try {
    const response = await fetch(window.stograSite.url("api/security/status"), { cache: "no-store" });
    if (!response.ok) throw new Error("Status monitor tidak tersedia.");
    const status = await response.json();
    const insecure = !window.isSecureContext;
    const maintenance = status.maintenanceMode === true;
    const attention = status.status === "attention" || maintenance || insecure;
    pill.classList.toggle("security-alert", attention);
    pill.querySelector("b").textContent = insecure ? "UNSECURE" : maintenance ? "MAINTENANCE" : attention ? "ATTENTION" : "ACTIVE";
    pill.title = insecure ? "Koneksi tidak menggunakan HTTPS aman." : status.message;
  } catch {
    pill.classList.add("security-alert");
    pill.querySelector("b").textContent = "OFFLINE";
    pill.title = "Status keamanan server belum dapat diperiksa.";
  }
}
document.getElementById("copyrightYear").textContent = String(new Date().getFullYear());
checkHealth();
updateSecurityStatus();
window.setInterval(updateSecurityStatus, 60000);
window.addEventListener("online", checkHealth);
window.addEventListener("offline", checkHealth);
window.addEventListener("error", (event) => {
  if (event instanceof ErrorEvent && !window.stograSite.isStatusPage()) {
    window.location.assign(window.stograSite.url("status.html?issue=web-error"));
  }
});
window.addEventListener("unhandledrejection", () => {
  if (!window.stograSite.isStatusPage()) window.location.assign(window.stograSite.url("status.html?issue=web-error"));
});

window.stograSite.backendAvailable().then((hasBackend) => {
  const inviteLink = document.querySelector("[data-support-invite]");
  if (!hasBackend) {
    if (inviteLink) inviteLink.href = window.stograSite.discordInviteUrl;
    return;
  }
  return fetch(window.stograSite.url("api/public-config"), { cache: "no-store" })
    .then((response) => response.json())
    .then((config) => {
      const invite = config.discord?.inviteUrl;
      if (invite && inviteLink) inviteLink.href = invite;
    })
    .catch(() => {
      if (inviteLink) inviteLink.href = window.stograSite.discordInviteUrl;
    });
});

reportForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!await window.stograSite.backendAvailable()) {
    reportMessage.textContent = "Formulir laporan memerlukan server backend. Silakan hubungi komunitas melalui Discord.";
    reportMessage.classList.add("is-error");
    return;
  }
  reportMessage.textContent = "Mengirim laporan…";
  reportMessage.classList.remove("is-error");
  const submitButton = reportForm.querySelector('button[type="submit"]');
  const originalButtonText = submitButton.textContent;
  submitButton.disabled = true;
  submitButton.textContent = "MENGIRIM LAPORAN…";
  reportForm.setAttribute("aria-busy", "true");
  const formData = new FormData(reportForm);
  try {
    const response = await fetch(window.stograSite.url("api/reports"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: formData.get("category"), message: formData.get("message") })
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("Server mengirim respons yang tidak dapat dibaca. Coba lagi nanti.");
    }
    if (!response.ok) throw new Error(result.error || "Laporan tidak dapat dikirim.");
    reportForm.reset();
    reportMessage.textContent = result.message;
  } catch (error) {
    reportMessage.textContent = error instanceof TypeError
      ? "Server belum tersambung. Pastikan layanan website aktif, lalu coba kembali atau hubungi pengelola StograStore."
      : error.message || "Server tidak dapat dijangkau. Coba lagi nanti.";
    reportMessage.classList.add("is-error");
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = originalButtonText;
    reportForm.removeAttribute("aria-busy");
  }
});
