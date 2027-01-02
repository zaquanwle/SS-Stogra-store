"use strict";

const loginPanel = document.getElementById("profileLoginPanel");
const loginButton = document.getElementById("profileDiscordLogin");
const loginMessage = document.getElementById("profileLoginMessage");
const dashboard = document.getElementById("profileDashboard");
const bioForm = document.getElementById("profileBioForm");
const bioInput = document.getElementById("profileBio");
const profileMessage = document.getElementById("profileMessage");
let csrfToken = "";

function setMessage(element, message, isError = false) {
  element.textContent = message;
  element.classList.toggle("is-error", isError);
}

function setCharacterCount() {
  document.getElementById("profileCharacterCount").textContent = `${bioInput.value.length} / 280`;
}

async function loadProfile() {
  if (!await window.stograSite.backendAvailable()) {
    loginPanel.hidden = false;
    loginButton.hidden = true;
    setMessage(loginMessage, "Profil, Login Discord, dan penyimpanan bio membutuhkan server backend. GitHub Pages hanya menampilkan versi statis.", true);
    return;
  }
  let response;
  try {
    response = await fetch(window.stograSite.url("api/profile"), { cache: "no-store", credentials: "same-origin" });
  } catch {
    setMessage(loginMessage, "Layanan profil tidak dapat dihubungi. Periksa koneksi lalu coba kembali.", true);
    return;
  }

  const result = await response.json().catch(() => ({}));
  if (response.status === 401) {
    loginPanel.hidden = false;
    return;
  }
  if (!response.ok) {
    setMessage(loginMessage, result.error || "Profil belum dapat dimuat. Coba kembali nanti.", true);
    return;
  }

  csrfToken = result.csrfToken;
  document.getElementById("profileUsername").textContent = result.user.username;
  document.getElementById("profileDiscordId").textContent = result.user.id;
  document.getElementById("profileAvatarFallback").textContent =
    Array.from(result.user.username.trim())[0]?.toLocaleUpperCase("id-ID") || "S";
  const avatar = document.getElementById("profileAvatar");
  try {
    const avatarUrl = new URL(result.user.avatarUrl);
    if (avatarUrl.protocol === "https:" && avatarUrl.hostname === "cdn.discordapp.com") {
      avatar.src = avatarUrl.toString();
      avatar.hidden = false;
      document.getElementById("profileAvatarFallback").hidden = true;
      avatar.addEventListener("error", () => {
        avatar.hidden = true;
        document.getElementById("profileAvatarFallback").hidden = false;
      }, { once: true });
    }
  } catch {
    avatar.hidden = true;
  }
  bioInput.value = result.bio;
  setCharacterCount();
  loginPanel.hidden = true;
  dashboard.hidden = false;
  if (new URLSearchParams(window.location.search).get("discord") === "connected") {
    setMessage(profileMessage, "Login Discord berhasil. Profil Anda siap digunakan.");
    history.replaceState(null, "", window.location.pathname);
  }
}

loginButton.addEventListener("click", async () => {
  loginButton.disabled = true;
  try {
    if (!await window.stograSite.backendAvailable()) {
      setMessage(loginMessage, "Login Discord membutuhkan server backend; fitur ini tidak berjalan di GitHub Pages statis.", true);
      return;
    }
    const response = await fetch(window.stograSite.url("api/public-config"), { cache: "no-store" });
    const config = await response.json();
    if (!response.ok || !config.discord?.oauthConfigured) {
      setMessage(loginMessage, "Login Discord belum diaktifkan oleh pengelola StograStore.", true);
      return;
    }
    window.location.assign(window.stograSite.url("auth/discord"));
  } catch {
    setMessage(loginMessage, "Pengaturan Login Discord tidak dapat diperiksa. Coba kembali nanti.", true);
  } finally {
    loginButton.disabled = false;
  }
});

bioInput.addEventListener("input", setCharacterCount);
bioForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = bioForm.querySelector('button[type="submit"]');
  button.disabled = true;
  setMessage(profileMessage, "Menyimpan bio…");
  try {
    const response = await fetch(window.stograSite.url("api/profile"), {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
      body: JSON.stringify({ bio: bioInput.value })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Bio belum dapat disimpan. Coba kembali.");
    bioInput.value = result.bio;
    setCharacterCount();
    setMessage(profileMessage, "Bio profil berhasil disimpan.");
  } catch (error) {
    setMessage(profileMessage, error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.getElementById("profileLogout").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const response = await fetch(window.stograSite.url("api/session/logout"), {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
      body: "{}"
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Akun belum dapat dikeluarkan.");
    window.location.replace(window.stograSite.url("profil.html"));
  } catch (error) {
    setMessage(profileMessage, error.message, true);
    button.disabled = false;
  }
});

loadProfile();
