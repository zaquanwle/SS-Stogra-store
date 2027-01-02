"use strict";

const menuToggle = document.getElementById("menuToggle");
const mainNav = document.getElementById("mainNav");
const searchInput = document.getElementById("productSearch");
const forumCards = [...document.querySelectorAll(".forum-card")];
const resultCount = document.getElementById("resultCount");
const emptyState = document.getElementById("emptyState");
const loginModal = document.getElementById("loginModal");
const toast = document.getElementById("toast");
let toastTimer;

const staticDiscordConfig = {
  serverIcon: "https://cdn.discordapp.com/icons/1523758164418498570/eea2f50222392d9df522440635e127ef.webp?size=1024",
  serverBanner: "https://cdn.discordapp.com/banners/1523758164418498570/7099663f1383e1309dc26b95531932b1.webp?size=300",
  inviteUrl: window.stograSite.discordInviteUrl,
  oauthConfigured: false
};

function showToast(message) {
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 3500);
}

function closeMobileMenu() {
  if (!mainNav || !menuToggle) return;
  mainNav.classList.remove("open");
  menuToggle.classList.remove("open");
  menuToggle.setAttribute("aria-expanded", "false");
}

menuToggle?.addEventListener("click", () => {
  const isOpen = mainNav.classList.toggle("open");
  menuToggle.classList.toggle("open", isOpen);
  menuToggle.setAttribute("aria-expanded", String(isOpen));
});

mainNav?.querySelectorAll("a").forEach((link) => {
  link.addEventListener("click", closeMobileMenu);
});

function filterForum() {
  if (!searchInput || !resultCount || !emptyState) return;
  const query = searchInput.value.trim().toLocaleLowerCase("id");
  let visibleCount = 0;
  forumCards.forEach((card) => {
    const matches = !query || card.textContent.toLocaleLowerCase("id").includes(query);
    card.hidden = !matches;
    if (matches) visibleCount += 1;
  });
  resultCount.textContent = `${String(visibleCount).padStart(2, "0")} KATEGORI`;
  emptyState.hidden = visibleCount > 0;
}

searchInput?.addEventListener("input", filterForum);
document.addEventListener("keydown", (event) => {
  if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || !searchInput) return;
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
  event.preventDefault();
  searchInput.focus();
  document.getElementById("produk")?.scrollIntoView({ behavior: "smooth" });
});

function openLoginModal(message) {
  const modalMessage = document.getElementById("loginMessage");
  if (modalMessage) modalMessage.textContent = message;
  if (loginModal) loginModal.hidden = false;
  loginModal?.querySelector("button")?.focus();
}

function closeLoginModal() {
  if (loginModal) loginModal.hidden = true;
}

document.querySelectorAll("[data-close-login]").forEach((button) => {
  button.addEventListener("click", closeLoginModal);
});
loginModal?.addEventListener("click", (event) => {
  if (event.target === loginModal) closeLoginModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && loginModal && !loginModal.hidden) closeLoginModal();
});

function setExternalLink(link, href) {
  try {
    const url = new URL(href);
    if (url.protocol !== "https:") return false;
    link.href = url.toString();
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return true;
  } catch {
    return false;
  }
}

function applyContent(content, publicConfig) {
  const discordConfig = publicConfig.discord || {};
  publicConfig.discord = {
    ...staticDiscordConfig,
    ...discordConfig,
    serverIcon: discordConfig.serverIcon || staticDiscordConfig.serverIcon,
    serverBanner: discordConfig.serverBanner || staticDiscordConfig.serverBanner,
    inviteUrl: discordConfig.inviteUrl || staticDiscordConfig.inviteUrl,
    oauthConfigured: discordConfig.oauthConfigured === true
  };
  document.querySelectorAll("[data-content-field]").forEach((element) => {
    const value = content[element.dataset.contentField];
    if (typeof value === "string") element.textContent = value;
  });
  content.categories.forEach((category, index) => {
    const card = document.querySelector(`[data-category-index="${index}"]`);
    if (!card) return;
    card.querySelector("[data-category-name]").textContent = category.name;
    card.querySelector("[data-category-description]").textContent = category.description;
    card.querySelector("[data-category-footer]").textContent = category.footer;
  });

  document.querySelectorAll("[data-discord-icon]").forEach((image) => {
    image.src = publicConfig.discord.serverIcon;
  });
  document.querySelectorAll("[data-discord-banner]").forEach((image) => {
    image.src = publicConfig.discord.serverBanner;
  });

  document.querySelectorAll("[data-social-key]").forEach((link) => {
    const value = content.socialLinks[link.dataset.socialKey] ||
      (link.dataset.socialKey === "discord" ? publicConfig.discord.inviteUrl : "");
    if (value) {
      if (!setExternalLink(link, value)) {
        link.href = "#";
        link.addEventListener("click", (event) => {
          event.preventDefault();
          showToast("Tautan sosial tidak valid. Hubungi admin StograStore.");
        });
      }
      return;
    }
    link.addEventListener("click", (event) => {
      event.preventDefault();
      showToast(`Tautan ${link.dataset.socialKey} belum diatur oleh admin.`);
    });
  });

  const discordButton = document.getElementById("discordLogin");
  discordButton?.addEventListener("click", () => {
    if (publicConfig.discord.oauthConfigured) {
      window.location.assign(window.stograSite.url("auth/discord"));
      return;
    }
    openLoginModal(publicConfig.staticMode
      ? "Login Discord, profil, dan fitur akun membutuhkan server Node.js; GitHub Pages hanya menampilkan halaman statis."
      : "Login Discord belum diaktifkan. Silakan hubungi pengelola StograStore untuk informasi lebih lanjut.");
  });

  const widgetText = document.getElementById("discordWidgetText");
  if (widgetText && publicConfig.staticMode) {
    widgetText.textContent = "Halaman statis aktif. Jumlah anggota online dan status bot membutuhkan server.";
  } else if (widgetText) {
    loadDiscordWidget(publicConfig.discord.inviteUrl);
  }
  if (searchInput) filterForum();
}

async function loadDiscordWidget(inviteUrl) {
  const text = document.getElementById("discordWidgetText");
  try {
    const response = await fetch(window.stograSite.url("api/discord/widget"));
    const result = await response.json();
    if (!response.ok || !result.enabled) {
      text.textContent = "Widget aktivitas Discord tidak tersedia. Tautan undangan server tetap aktif.";
      return;
    }
    text.textContent = `${result.presenceCount ?? "—"} anggota sedang online di ${result.name}.`;
    const joinLink = document.querySelector("#discordWidget [data-social-key='discord']");
    if (joinLink && inviteUrl) setExternalLink(joinLink, inviteUrl);
  } catch {
    text.textContent = "Widget aktivitas Discord tidak tersedia. Tautan undangan server tetap aktif.";
  }
}

async function loadSite() {
  const hasBackend = await window.stograSite.backendAvailable();
  const contentPath = hasBackend ? "api/content" : "data/site-content.json";
  const contentResponse = await fetch(window.stograSite.url(contentPath), { cache: "no-store" });
  if (!contentResponse.ok) throw new Error("Konten website tidak dapat dimuat.");
  const content = await contentResponse.json();
  let config = { discord: staticDiscordConfig, staticMode: true };
  if (hasBackend) {
    const configResponse = await fetch(window.stograSite.url("api/public-config"), { cache: "no-store" });
    if (!configResponse.ok) throw new Error("Pengaturan website tidak dapat dimuat.");
    config = { ...await configResponse.json(), staticMode: false };
  }
  applyContent(content, config);

  if (!hasBackend) return;
  const sessionResponse = await fetch(window.stograSite.url("api/session"), { cache: "no-store" });
  if (sessionResponse.ok) {
    const session = await sessionResponse.json();
    if (session.discordUser) {
      const button = document.getElementById("discordLogin");
      const profileLink = document.getElementById("profileLink");
      if (button) button.hidden = true;
      if (profileLink) {
        profileLink.hidden = false;
        profileLink.title = `Profil Discord ${session.discordUser.username}`;
      }
    }
  }
  if (new URLSearchParams(window.location.search).get("discord") === "connected") {
    showToast("Login Discord berhasil.");
    history.replaceState(null, "", window.location.pathname + window.location.hash);
  }
}

async function updateSecurityStatus() {
  const pill = document.querySelector("[data-security-status]");
  if (!pill) return;
  if (!await window.stograSite.backendAvailable()) {
    pill.classList.remove("security-alert");
    pill.querySelector("b").textContent = "STATIC";
    pill.title = "Halaman statis GitHub Pages tidak menjalankan monitor server.";
    return;
  }
  try {
    const response = await fetch(window.stograSite.url("api/security/status"), { cache: "no-store" });
    if (!response.ok) throw new Error("Status monitor tidak tersedia.");
    const status = await response.json();
    const insecure = !window.isSecureContext;
    const attention = status.status === "attention" || insecure;
    pill.classList.toggle("security-alert", attention);
    pill.querySelector("b").textContent = insecure ? "UNSECURE" : attention ? "ATTENTION" : "ACTIVE";
    pill.title = insecure ? "Koneksi tidak menggunakan HTTPS aman." : status.message;
  } catch {
    pill.classList.add("security-alert");
    pill.querySelector("b").textContent = "OFFLINE";
    pill.title = "Status keamanan server belum dapat diperiksa.";
  }
}

window.addEventListener("error", (event) => {
  if (event instanceof ErrorEvent && !window.stograSite.isStatusPage()) {
    window.location.assign(window.stograSite.url("status.html?issue=web-error"));
  }
});
window.addEventListener("unhandledrejection", () => {
  if (!window.stograSite.isStatusPage()) {
    window.location.assign(window.stograSite.url("status.html?issue=web-error"));
  }
});

document.querySelectorAll("#copyrightYear").forEach((year) => {
  year.textContent = String(new Date().getFullYear());
});

loadSite().catch(() => {
  if (!window.stograSite.isStatusPage()) {
    window.location.assign(window.stograSite.url("status.html?issue=web-error"));
  }
});
updateSecurityStatus();
window.setInterval(updateSecurityStatus, 60000);
