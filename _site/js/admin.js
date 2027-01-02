"use strict";

const loginPanel = document.getElementById("adminLoginPanel");
const dashboard = document.getElementById("adminDashboard");
const loginForm = document.getElementById("adminLoginForm");
const loginVerificationForm = document.getElementById("adminLoginVerificationForm");
const loginMessage = document.getElementById("loginMessage");
const saveMessage = document.getElementById("saveMessage");
const contentForm = document.getElementById("contentForm");
const categoryEditor = document.getElementById("categoryEditor");
const reportsList = document.getElementById("reportsList");
const accountsList = document.getElementById("accountsList");
let csrfToken = "";
let loginChallengeId = "";
let accountChallengeId = "";
let securityAttentionShown = false;
let toastTimer;
let reportRecords = [];
let securityEventRecords = [];
let currentSystemState = { maintenanceMode: false };

const reportLabels = {
  "broken-code": "Kode / tampilan rusak",
  "website-down": "Website tidak menyala",
  other: "Kendala lainnya"
};

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body) headers.set("Content-Type", "application/json");
  if (csrfToken && options.method && options.method !== "GET") headers.set("X-CSRF-Token", csrfToken);
  let response;
  try {
    response = await fetch(window.stograSite.url(path), { ...options, headers, credentials: "same-origin" });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error("Layanan admin tidak dapat dihubungi. Periksa koneksi dan coba kembali, atau hubungi pengelola situs.");
    }
    throw error;
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Permintaan gagal (${response.status}).`);
  return payload;
}

function setMessage(element, message, isError = false) {
  element.textContent = message;
  element.classList.toggle("is-error", isError);
}

function showSecurityToast(message) {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 5000);
}

function makeField(labelText, name, value, options = {}) {
  const label = document.createElement("label");
  label.textContent = labelText;
  const input = document.createElement(options.multiline ? "textarea" : "input");
  input.name = name;
  input.value = value;
  input.maxLength = options.maxLength;
  if (options.multiline) input.rows = 3;
  label.append(input);
  return label;
}

function displayContent(content) {
  contentForm.elements.namedItem("heroDescription").value = content.heroDescription;
  contentForm.elements.namedItem("aboutTitle").value = content.aboutTitle;
  contentForm.elements.namedItem("aboutDescription").value = content.aboutDescription;
  contentForm.elements.namedItem("collaborationName").value = content.collaborationName;
  contentForm.elements.namedItem("collaborationDescription").value = content.collaborationDescription;
  contentForm.elements.namedItem("discord").value = content.socialLinks.discord;
  contentForm.elements.namedItem("tiktok").value = content.socialLinks.tiktok;
  contentForm.elements.namedItem("roblox").value = content.socialLinks.roblox;
  categoryEditor.replaceChildren();

  content.categories.forEach((category, index) => {
    const fieldset = document.createElement("fieldset");
    fieldset.className = "category-fieldset";
    const legend = document.createElement("legend");
    legend.textContent = `KATEGORI ${String(index + 1).padStart(2, "0")}`;
    fieldset.append(legend);
    fieldset.dataset.categoryIndex = String(index);
    fieldset.append(
      makeField("Nama kategori", "name", category.name, { maxLength: 35 }),
      makeField("Deskripsi", "description", category.description, { maxLength: 240, multiline: true }),
      makeField("Label kecil", "footer", category.footer, { maxLength: 45 })
    );
    categoryEditor.append(fieldset);
  });
}

function contentFromForm() {
  const categories = [...categoryEditor.querySelectorAll("fieldset")].map((fieldset) => ({
    name: fieldset.elements.namedItem("name").value,
    description: fieldset.elements.namedItem("description").value,
    footer: fieldset.elements.namedItem("footer").value
  }));
  return {
    heroDescription: contentForm.elements.namedItem("heroDescription").value,
    aboutTitle: contentForm.elements.namedItem("aboutTitle").value,
    aboutDescription: contentForm.elements.namedItem("aboutDescription").value,
    collaborationName: contentForm.elements.namedItem("collaborationName").value,
    collaborationDescription: contentForm.elements.namedItem("collaborationDescription").value,
    categories,
    socialLinks: {
      discord: contentForm.elements.namedItem("discord").value,
      tiktok: contentForm.elements.namedItem("tiktok").value,
      roblox: contentForm.elements.namedItem("roblox").value
    }
  };
}

function makeStatusButton(report, status, label) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "report-status-button";
  button.textContent = label;
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await api(`/api/admin/reports/${encodeURIComponent(report.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status })
      });
      await loadReports();
    } catch (error) {
      setMessage(saveMessage, error.message, true);
      button.disabled = false;
    }
  });
  return button;
}

function renderReports() {
  reportsList.replaceChildren();
  const statusFilter = document.getElementById("reportStatusFilter").value;
  const categoryFilter = document.getElementById("reportCategoryFilter").value;
  const visibleReports = reportRecords.filter((report) =>
    (statusFilter === "all" || report.status === statusFilter) &&
    (categoryFilter === "all" || report.category === categoryFilter)
  );
  if (visibleReports.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = reportRecords.length === 0
      ? "Belum ada laporan kendala."
      : "Tidak ada laporan yang sesuai dengan filter ini.";
    reportsList.append(empty);
    return;
  }

  visibleReports.forEach((report) => {
    const article = document.createElement("article");
    article.className = "report-item";
    const heading = document.createElement("h3");
    heading.textContent = `${reportLabels[report.category] || report.category} · ${report.status}`;
    const date = document.createElement("time");
    date.dateTime = report.createdAt;
    date.textContent = new Date(report.createdAt).toLocaleString("id-ID");
    const message = document.createElement("p");
    message.textContent = report.message;
    const actions = document.createElement("div");
    actions.className = "report-actions";
    actions.append(
      makeStatusButton(report, "ditangani", "DITANGANI"),
      makeStatusButton(report, "ditutup", "TUTUP"),
      makeStatusButton(report, "baru", "KEMBALIKAN")
    );
    const workflow = document.createElement("div");
    workflow.className = "report-admin-fields";
    const assigneeLabel = document.createElement("label");
    assigneeLabel.textContent = "Petugas";
    const assignee = document.createElement("input");
    assignee.maxLength = 40;
    assignee.value = report.assignee || "";
    assignee.placeholder = "Nama petugas";
    assigneeLabel.append(assignee);
    const noteLabel = document.createElement("label");
    noteLabel.textContent = "Catatan tindak lanjut";
    const note = document.createElement("textarea");
    note.maxLength = 1000;
    note.rows = 2;
    note.value = report.note || "";
    note.placeholder = "Catatan internal untuk tim admin";
    noteLabel.append(note);
    const saveWorkflow = document.createElement("button");
    saveWorkflow.type = "button";
    saveWorkflow.className = "report-status-button";
    saveWorkflow.textContent = "SIMPAN CATATAN";
    saveWorkflow.addEventListener("click", async () => {
      saveWorkflow.disabled = true;
      try {
        await api(`/api/admin/reports/${encodeURIComponent(report.id)}`, {
          method: "PATCH",
          body: JSON.stringify({ assignee: assignee.value, note: note.value })
        });
        await loadReports();
      } catch (error) {
        setMessage(saveMessage, error.message, true);
        saveWorkflow.disabled = false;
      }
    });
    workflow.append(assigneeLabel, noteLabel, saveWorkflow);
    article.append(heading, date, message, actions, workflow);
    if (report.updatedAt) {
      const updated = document.createElement("p");
      updated.className = "report-updated";
      updated.textContent = `Diperbarui oleh ${report.updatedBy || "admin"} · ${new Date(report.updatedAt).toLocaleString("id-ID")}`;
      article.append(updated);
    }
    reportsList.append(article);
  });
}

async function loadReports() {
  reportRecords = await api("/api/admin/reports");
  renderReports();
}

async function loadSecurityEvents() {
  const state = document.getElementById("securityMonitorState");
  const list = document.getElementById("securityEventsList");
  const [status, events] = await Promise.all([
    api("/api/security/status"),
    api("/api/admin/security-events")
  ]);
  securityEventRecords = events;
  state.textContent = status.maintenanceMode
    ? "Mode darurat aktif — akses publik dibatasi"
    : status.status === "attention" ? "Perlu perhatian — aktivitas mencurigakan tercatat" : "Monitoring aktif — tidak ada peringatan terbaru";
  list.replaceChildren();
  if (events.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "Belum ada aktivitas keamanan yang perlu ditinjau.";
    list.append(empty);
    return;
  }
  events.forEach((event) => {
    const item = document.createElement("article");
    item.className = "report-item";
    const heading = document.createElement("h3");
    heading.textContent = `${event.severity.toUpperCase()} · ${event.title}`;
    const time = document.createElement("time");
    time.dateTime = event.createdAt;
    time.textContent = new Date(event.createdAt).toLocaleString("id-ID");
    item.append(heading, time);
    list.append(item);
  });
}

async function loadAdminHealth() {
  const health = await api("/api/health");
  const indicator = document.getElementById("adminHealthIndicator");
  const title = document.getElementById("adminHealthTitle");
  const message = document.getElementById("adminHealthMessage");
  const healthy = health.status === "ok" && health.secureContext;
  title.textContent = health.maintenanceMode
    ? "Mode darurat aktif — fitur publik dibatasi"
    : healthy ? "Server aktif dan koneksi aman" : "Server aktif, tetapi koneksi perlu diperiksa";
  message.textContent = health.secureContext
    ? "Pemeriksaan ini hanya mencakup server dan koneksi browser."
    : "Koneksi HTTPS tidak terdeteksi. Gunakan HTTPS sebelum membuka akses publik.";
  indicator.classList.toggle("health-warning", !healthy || health.maintenanceMode);
}

async function loadSystemState() {
  currentSystemState = await api("/api/admin/system-state");
  const button = document.getElementById("toggleMaintenance");
  const message = document.getElementById("maintenanceMessage");
  button.disabled = false;
  button.classList.toggle("button-red", !currentSystemState.maintenanceMode);
  button.classList.toggle("button-outline", currentSystemState.maintenanceMode);
  button.textContent = currentSystemState.maintenanceMode ? "MATIKAN MODE DARURAT" : "AKTIFKAN MODE DARURAT";
  message.textContent = currentSystemState.maintenanceMode
    ? `Mode darurat aktif${currentSystemState.changedAt ? ` sejak ${new Date(currentSystemState.changedAt).toLocaleString("id-ID")}` : ""}. Pengunjung hanya dapat membuka status, pusat bantuan, dan laporan.`
    : "Website beroperasi normal. Mengaktifkan mode darurat akan membatasi pengunjung ke status, pusat bantuan, dan laporan.";
}

async function loadAdminAccounts() {
  const accounts = await api("/api/admin/accounts");
  accountsList.replaceChildren();
  if (accounts.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "Belum ada akun admin. Hubungi pemilik server untuk mengaktifkan akses awal.";
    accountsList.append(empty);
    return;
  }

  accounts.forEach((account) => {
    const article = document.createElement("article");
    article.className = "report-item admin-account-item";
    const details = document.createElement("div");
    const name = document.createElement("h3");
    name.textContent = account.username;
    const description = document.createElement("p");
    description.textContent = account.managed
      ? `Akun panel${account.discordHint ? ` · Discord ${account.discordHint}` : " · Discord belum terhubung"}${account.createdAt ? ` · dibuat ${new Date(account.createdAt).toLocaleDateString("id-ID")}` : ""}`
      : `Akun utama pemilik server${account.discordHint ? ` · Discord ${account.discordHint}` : " · Discord belum terhubung"}`;
    details.append(name, description);
    article.append(details);

    if (account.managed) {
      const actions = document.createElement("div");
      actions.className = "admin-account-actions";
      const resetForm = document.createElement("form");
      resetForm.className = "stack-form";
      const passwordLabel = document.createElement("label");
      passwordLabel.textContent = "Sandi baru (minimal 14 karakter)";
      const passwordInput = document.createElement("input");
      passwordInput.type = "password";
      passwordInput.autocomplete = "new-password";
      passwordInput.minLength = 14;
      passwordInput.maxLength = 256;
      passwordInput.required = true;
      passwordLabel.append(passwordInput);
      const resetButton = document.createElement("button");
      resetButton.type = "submit";
      resetButton.className = "report-status-button";
      resetButton.textContent = "GANTI SANDI";
      resetForm.append(passwordLabel, resetButton);
      resetForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        resetButton.disabled = true;
        try {
          await api(`/api/admin/accounts/${encodeURIComponent(account.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ password: passwordInput.value })
          });
          resetForm.reset();
          showSecurityToast(`Sandi untuk ${account.username} berhasil diperbarui.`);
        } catch (error) {
          setMessage(document.getElementById("accountMessage"), error.message, true);
        } finally {
          resetButton.disabled = false;
        }
      });
      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.className = "report-status-button";
      removeButton.textContent = "HAPUS AKUN";
      removeButton.addEventListener("click", async () => {
        if (!window.confirm(`Hapus akses admin ${account.username}?`)) return;
        removeButton.disabled = true;
        try {
          await api(`/api/admin/accounts/${encodeURIComponent(account.id)}`, { method: "DELETE" });
          await loadAdminAccounts();
        } catch (error) {
          setMessage(document.getElementById("accountMessage"), error.message, true);
          removeButton.disabled = false;
        }
      });
      actions.append(resetForm, removeButton);
      article.append(actions);
    }
    accountsList.append(article);
  });
}

async function loadDiscordConnection() {
  const [config, widget, session] = await Promise.all([
    api("/api/public-config"),
    api("/api/discord/widget"),
    api("/api/session")
  ]);
  const invite = config.discord?.inviteUrl || widget.inviteUrl;
  const inviteLink = document.getElementById("discordInviteLink");
  if (invite) inviteLink.href = invite;
  else inviteLink.hidden = true;

  const state = document.getElementById("discordConnectionState");
  const message = document.getElementById("discordConnectionMessage");
  state.textContent = widget.enabled ? "WIDGET SERVER AKTIF" : "WIDGET BELUM TERSEDIA";
  const serverText = widget.enabled
    ? `${widget.name || "Server StograStore"}${Number.isInteger(widget.presenceCount) ? ` · ${widget.presenceCount} anggota online` : ""}.`
    : widget.message || "Status widget Discord belum tersedia.";
  message.textContent = session.discordUser?.username
    ? `${serverText} Identitas Discord terhubung: ${session.discordUser.username}.`
    : `${serverText} Login identitas Discord ${config.discord?.oauthConfigured ? "siap digunakan." : "belum dikonfigurasi."}`;
  document.getElementById("discordOAuthLink").hidden =
    !config.discord?.oauthConfigured || currentSystemState.maintenanceMode === true;
}

async function loadActiveDiscordUsers() {
  const list = document.getElementById("activeDiscordUsersList");
  const users = await api("/api/admin/discord/users");
  list.replaceChildren();
  if (users.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "Belum ada sesi Login Discord website yang aktif.";
    list.append(empty);
    return;
  }
  users.forEach((user) => {
    const item = document.createElement("article");
    item.className = "report-item admin-account-item";
    const details = document.createElement("div");
    const username = document.createElement("h3");
    username.textContent = user.username;
    const identifier = document.createElement("p");
    identifier.textContent = `ID Discord ${user.id} · masuk ${new Date(user.createdAt).toLocaleString("id-ID")}`;
    details.append(username, identifier);
    const expiry = document.createElement("time");
    expiry.dateTime = user.expiresAt;
    expiry.textContent = `Sesi berakhir ${new Date(user.expiresAt).toLocaleTimeString("id-ID")}`;
    item.append(details, expiry);
    list.append(item);
  });
}

function downloadJson(filename, value) {
  const blob = new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function showDashboard(username = "") {
  window.stograLoading?.show("MEMUAT PENGATURAN WEBSITE");
  const content = await api("/api/admin/content");
  displayContent(content);
  const stateResult = await Promise.allSettled([loadSystemState()]);
  window.stograLoading?.show("MENYIAPKAN LAPORAN DAN MONITOR");
  const tasks = [
    loadAdminHealth(),
    loadSecurityEvents(),
    loadReports(),
    loadAdminAccounts(),
    loadDiscordConnection(),
    loadActiveDiscordUsers()
  ];
  const results = await Promise.allSettled(tasks);
  if (stateResult.some((result) => result.status === "rejected") ||
      results.some((result) => result.status === "rejected")) {
    showSecurityToast("Sebagian informasi panel belum dapat dimuat. Gunakan tombol Periksa Lagi.");
  }
  window.stograLoading?.show("MEMBUKA DASHBOARD ADMIN");
  document.getElementById("adminWelcome").textContent = username ? `Login sebagai ${username}` : "Sesi admin aktif";
  loginPanel.hidden = true;
  dashboard.hidden = false;
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setMessage(loginMessage, "Memeriksa akun…");
  const submitButton = loginForm.querySelector('button[type="submit"]');
  const originalButtonText = submitButton.textContent;
  const startedAt = performance.now();
  submitButton.disabled = true;
  submitButton.textContent = "MEMERIKSA AKUN…";
  loginForm.setAttribute("aria-busy", "true");
  window.stograLoading?.show("MEMERIKSA AKUN ADMIN");
  const formData = new FormData(loginForm);
  try {
    const result = await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({
        username: formData.get("username"),
        password: formData.get("password")
      })
    });
    if (result.verificationRequired) {
      loginChallengeId = result.challengeId;
      loginForm.reset();
      loginForm.hidden = true;
      loginVerificationForm.hidden = false;
      document.getElementById("loginVerificationHint").textContent =
        `Kode login telah dikirim bot ke Discord ${result.discordHint}. Masukkan kode sebelum 5 menit.`;
      setMessage(loginMessage, "Periksa DM Discord yang terhubung dengan akun Anda.");
      loginVerificationForm.elements.code.focus();
    } else {
      csrfToken = result.csrfToken;
      loginForm.reset();
      window.stograLoading?.show("MEMUAT DATA PANEL ADMIN");
      await showDashboard(formData.get("username"));
    }
  } catch (error) {
    setMessage(loginMessage, error.message, true);
  } finally {
    await new Promise((resolve) => window.setTimeout(resolve, Math.max(0, 600 - (performance.now() - startedAt))));
    window.stograLoading?.hide();
    submitButton.disabled = false;
    submitButton.textContent = originalButtonText;
    loginForm.removeAttribute("aria-busy");
  }
});

loginVerificationForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = loginVerificationForm.querySelector('button[type="submit"]');
  const values = new FormData(loginVerificationForm);
  button.disabled = true;
  setMessage(loginMessage, "Memeriksa kode dari Discord…");
  window.stograLoading?.show("MEMERIKSA KODE DISCORD");
  try {
    const result = await api("/api/admin/login/verify", {
      method: "POST",
      body: JSON.stringify({ challengeId: loginChallengeId, code: values.get("code") })
    });
    csrfToken = result.csrfToken;
    loginChallengeId = "";
    loginVerificationForm.reset();
    loginVerificationForm.hidden = true;
    window.stograLoading?.show("MEMUAT DATA PANEL ADMIN");
    await showDashboard();
  } catch (error) {
    setMessage(loginMessage, error.message, true);
  } finally {
    window.stograLoading?.hide();
    button.disabled = false;
  }
});

document.getElementById("cancelLoginVerification").addEventListener("click", async () => {
  let cancellationError = "";
  try {
    await api("/api/admin/login/cancel", {
      method: "POST",
      body: JSON.stringify({ challengeId: loginChallengeId })
    });
  } catch (error) {
    cancellationError = error.message;
  }
  loginChallengeId = "";
  loginVerificationForm.reset();
  loginVerificationForm.hidden = true;
  loginForm.hidden = false;
  setMessage(loginMessage, cancellationError || "Proses login dibatalkan.", Boolean(cancellationError));
});

contentForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setMessage(saveMessage, "Menyimpan perubahan…");
  try {
    const result = await api("/api/admin/content", {
      method: "PUT",
      body: JSON.stringify(contentFromForm())
    });
    displayContent(result.content);
    setMessage(saveMessage, "Perubahan tersimpan dan langsung tampil di website.");
  } catch (error) {
    setMessage(saveMessage, error.message, true);
  }
});

document.getElementById("adminLogout").addEventListener("click", async () => {
  try {
    if (accountChallengeId) {
      try {
        await api("/api/admin/accounts/cancel", {
          method: "POST",
          body: JSON.stringify({ challengeId: accountChallengeId })
        });
      } catch (error) {
        setMessage(document.getElementById("accountMessage"), error.message, true);
      }
    }
    await api("/api/admin/logout", { method: "POST", body: "{}" });
    csrfToken = "";
    dashboard.hidden = true;
    loginPanel.hidden = false;
    loginForm.hidden = false;
    loginVerificationForm.hidden = true;
    loginForm.reset();
    loginVerificationForm.reset();
    loginChallengeId = "";
    accountChallengeId = "";
    const accountVerificationForm = document.getElementById("adminAccountVerificationForm");
    accountVerificationForm.reset();
    accountVerificationForm.hidden = true;
    setMessage(loginMessage, "Anda sudah keluar.");
  } catch (error) {
    setMessage(saveMessage, error.message, true);
  }
});

document.getElementById("refreshReports").addEventListener("click", async () => {
  try {
    await loadReports();
  } catch (error) {
    setMessage(saveMessage, error.message, true);
  }
});

document.getElementById("refreshSecurityEvents").addEventListener("click", async () => {
  try {
    await loadSecurityEvents();
  } catch (error) {
    setMessage(saveMessage, error.message, true);
  }
});

document.getElementById("refreshHealth").addEventListener("click", async () => {
  try {
    await loadAdminHealth();
  } catch (error) {
    setMessage(saveMessage, error.message, true);
  }
});

document.getElementById("refreshDiscordUsers").addEventListener("click", async () => {
  try {
    await loadActiveDiscordUsers();
  } catch (error) {
    setMessage(saveMessage, error.message, true);
  }
});

document.getElementById("toggleMaintenance").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const nextState = !currentSystemState.maintenanceMode;
  if (nextState && !window.confirm("Aktifkan mode darurat? Pengunjung hanya dapat membuka status, pusat bantuan, dan laporan.")) return;
  button.disabled = true;
  try {
    await api("/api/admin/system-state", {
      method: "PUT",
      body: JSON.stringify({ maintenanceMode: nextState })
    });
    await Promise.all([loadSystemState(), loadAdminHealth(), loadSecurityEvents()]);
    showSecurityToast(nextState ? "Mode darurat aktif. Panel admin dan laporan tetap tersedia." : "Mode darurat dinonaktifkan.");
  } catch (error) {
    setMessage(saveMessage, error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.getElementById("reportStatusFilter").addEventListener("change", renderReports);
document.getElementById("reportCategoryFilter").addEventListener("change", renderReports);

document.getElementById("adminAccountForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const values = new FormData(form);
  button.disabled = true;
  setMessage(document.getElementById("accountMessage"), "Mengirim kode verifikasi ke Discord…");
  try {
    const result = await api("/api/admin/accounts", {
      method: "POST",
      body: JSON.stringify({
        username: values.get("username"),
        password: values.get("password"),
        discordUserId: values.get("discordUserId")
      })
    });
    form.reset();
    accountChallengeId = result.challengeId;
    const verificationForm = document.getElementById("adminAccountVerificationForm");
    verificationForm.hidden = false;
    document.getElementById("accountVerificationHint").textContent =
      `Kode dikirim ke Discord ${result.discordHint}. Kode berlaku selama 5 menit. Akun dibuat setelah kode benar.`;
    verificationForm.elements.code.focus();
    setMessage(document.getElementById("accountMessage"), "Masukkan kode dari DM Discord untuk menyelesaikan pembuatan akun.");
  } catch (error) {
    setMessage(document.getElementById("accountMessage"), error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.getElementById("adminAccountVerificationForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const values = new FormData(form);
  button.disabled = true;
  try {
    const result = await api("/api/admin/accounts/verify", {
      method: "POST",
      body: JSON.stringify({ challengeId: accountChallengeId, code: values.get("code") })
    });
    accountChallengeId = "";
    form.reset();
    form.hidden = true;
    setMessage(document.getElementById("accountMessage"), `Akun ${result.account.username} berhasil dibuat.`);
    await loadAdminAccounts();
  } catch (error) {
    setMessage(document.getElementById("accountMessage"), error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.getElementById("cancelAccountVerification").addEventListener("click", async () => {
  let cancellationError = "";
  try {
    await api("/api/admin/accounts/cancel", {
      method: "POST",
      body: JSON.stringify({ challengeId: accountChallengeId })
    });
  } catch (error) {
    cancellationError = error.message;
  }
  accountChallengeId = "";
  const form = document.getElementById("adminAccountVerificationForm");
  form.reset();
  form.hidden = true;
  setMessage(document.getElementById("accountMessage"), cancellationError || "Pembuatan akun dibatalkan.", Boolean(cancellationError));
});

document.getElementById("exportReports").addEventListener("click", async () => {
  try {
    await loadReports();
    downloadJson(`stograstore-laporan-${new Date().toISOString().slice(0, 10)}.json`, reportRecords);
  } catch (error) {
    setMessage(saveMessage, error.message, true);
  }
});

document.getElementById("exportSecurityEvents").addEventListener("click", async () => {
  try {
    await loadSecurityEvents();
    downloadJson(`stograstore-log-keamanan-${new Date().toISOString().slice(0, 10)}.json`, securityEventRecords);
  } catch (error) {
    setMessage(saveMessage, error.message, true);
  }
});

document.getElementById("copyrightYear").textContent = String(new Date().getFullYear());

async function initializeAdmin() {
  if (!await window.stograSite.backendAvailable()) {
    loginForm.hidden = true;
    loginVerificationForm.hidden = true;
    document.getElementById("adminBackendNotice").hidden = false;
    document.querySelector(".setup-hint").hidden = true;
    document.querySelector(".admin-main > .utility-lead").textContent =
      "Panel admin memerlukan server Node.js. Versi GitHub Pages ini hanya menampilkan halaman publik.";
    return;
  }
  const session = await api("/api/admin/session");
  if (!session.authenticated) return;
  csrfToken = session.csrfToken;
  await showDashboard(session.adminUsername || session.discordUser?.username || "");
}

initializeAdmin().catch((error) => {
  setMessage(loginMessage, error.message, true);
});
if (new URLSearchParams(window.location.search).get("discord") === "connected") {
  showSecurityToast("Identitas Discord berhasil dihubungkan ke sesi admin.");
}

document.querySelectorAll("[data-security-status]").forEach((pill) => {
  const update = async () => {
    if (!await window.stograSite.backendAvailable()) {
      pill.classList.remove("security-alert");
      pill.querySelector("b").textContent = "STATIC";
      pill.title = "Halaman statis tidak menjalankan monitor server.";
      return;
    }
    try {
      const status = await api("/api/security/status");
      const insecure = !window.isSecureContext;
      const maintenance = status.maintenanceMode === true;
      const attention = status.status === "attention" || maintenance || insecure;
      pill.classList.toggle("security-alert", attention);
      pill.querySelector("b").textContent = insecure ? "UNSECURE" : maintenance ? "MAINTENANCE" : attention ? "ATTENTION" : "ACTIVE";
      pill.title = insecure ? "Koneksi tidak menggunakan HTTPS aman." : status.message;
      if (status.status === "attention" && !securityAttentionShown) {
        securityAttentionShown = true;
        showSecurityToast("Monitor mencatat aktivitas yang perlu diperiksa. Tinjau panel Security Monitor.");
      }
      if (status.status !== "attention") securityAttentionShown = false;
      if (!dashboard.hidden) {
        const results = await Promise.allSettled([loadAdminHealth(), loadSecurityEvents(), loadActiveDiscordUsers()]);
        if (results.some((result) => result.status === "rejected")) {
          showSecurityToast("Sebagian pemeriksaan admin belum tersedia. Periksa kembali koneksi server.");
        }
      }
    } catch {
      pill.classList.add("security-alert");
      pill.querySelector("b").textContent = "OFFLINE";
    }
  };
  update();
  window.setInterval(update, 60000);
});

window.addEventListener("error", (event) => {
  if (event instanceof ErrorEvent && !window.stograSite.isStatusPage()) {
    window.location.assign(window.stograSite.url("status.html?issue=web-error"));
  }
});
window.addEventListener("unhandledrejection", () => {
  if (!window.stograSite.isStatusPage()) window.location.assign(window.stograSite.url("status.html?issue=web-error"));
});
