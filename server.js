"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const discordBot = require("./discord-bot");

const ROOT = __dirname;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, "data"));
const CONTENT_FILE = path.join(DATA_DIR, "site-content.json");
const REPORTS_FILE = path.join(DATA_DIR, "support-reports.json");
const SECURITY_EVENTS_FILE = path.join(DATA_DIR, "security-events.json");
const SYSTEM_STATE_FILE = path.join(DATA_DIR, "system-state.json");
const ADMIN_ACCOUNTS_FILE = path.join(DATA_DIR, "admin-accounts.json");
const PROFILES_FILE = path.join(DATA_DIR, "user-profiles.json");
const SESSION_COOKIE = "stogra_session";
const MAX_BODY_BYTES = 64 * 1024;
const sessions = new Map();
const oauthStates = new Map();
const pendingAdminChallenges = new Map();
const rateLimits = new Map();
const securityEventDedupe = new Map();
const widgetCache = { expiresAt: 0, body: null };
let securityWriteQueue = Promise.resolve();

function loadEnvFile() {
  const filePath = path.join(ROOT, ".env");
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || Object.hasOwn(process.env, match[1])) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[match[1]] = value;
  }
}

loadEnvFile();

const DEFAULT_CONTENT = {
  heroDescription: "Ruang komunitas untuk mengenal aset StograStore, berbagi ide, dan menemukan kolaborasi di dunia Roblox.",
  aboutTitle: "Ruang untuk ide dan aset Roblox.",
  aboutDescription: "StograStore berfokus pada aset Roblox Studio seperti map, system, model, seragam, kendaraan, dan GFX. Komunitas ini menjadi tempat berbagi informasi, ide, karya, serta perkembangan proyek.",
  collaborationName: "Abdi Negara Simulator",
  collaborationDescription: "Kolaborasi StograStore bersama Abdi Negara Simulator, termasuk pengembangan dan pembahasan seragam khusus untuk kebutuhan komunitas roleplay.",
  categories: [
    ["maps-product", "Diskusi map roleplay, area club, dan lingkungan pemerintahan.", "MAPS / ENVIRONMENT"],
    ["system-product", "Topik system overhead, JJS, HJS, GJS, dan fitur pendukung server.", "SYSTEMS / SCRIPTING"],
    ["model-product", "Ruang diskusi model 3D dan objek pendukung pengalaman Roblox.", "MODEL / PROPS"],
    ["uniforms", "Diskusi seragam TNI-POLRI dan karya seragam dari kolaborasi komunitas.", "UNIFORMS / COMMUNITY"],
    ["vehicle", "Topik kendaraan Roblox, termasuk car dan tank untuk kebutuhan roleplay.", "CAR / TANK"],
    ["discord-product", "Diskusi aset, struktur server, dan kebutuhan komunitas Discord.", "DISCORD / COMMUNITY"],
    ["jasa-dev-komunitas", "Ruang informasi pengembangan teknis dan dukungan komunitas.", "DEV / COMMUNITY"],
    ["gfx", "Inspirasi dan diskusi visual, thumbnail, banner, serta render.", "GFX / DESIGN"]
  ].map(([name, description, footer]) => ({ name, description, footer })),
  socialLinks: {
    discord: "https://discord.gg/S9HUCpU5T6",
    tiktok: "",
    roblox: ""
  }
};

const STATIC_FILES = new Set([
  "index.html", "kolaborasi.html", "admin.html", "bantuan.html", "status.html", "discord.html", "profil.html",
  "css/style.css", "js/site-mode.js", "js/site.js", "js/script.js", "js/admin.js", "js/help.js", "js/status.js", "js/loading.js", "js/discord.js", "js/profile.js"
]);
const PAGE_ALIASES = new Map([
  ["/admin", "/admin.html"],
  ["/bantuan", "/bantuan.html"],
  ["/status", "/status.html"],
  ["/discord", "/discord.html"],
  ["/profil", "/profil.html"],
  ["/kolaborasi", "/kolaborasi.html"]
]);

function ensureDataFiles() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(CONTENT_FILE)) {
    fs.writeFileSync(CONTENT_FILE, `${JSON.stringify(DEFAULT_CONTENT, null, 2)}\n`, { flag: "wx" });
  }
  if (!fs.existsSync(REPORTS_FILE)) {
    fs.writeFileSync(REPORTS_FILE, "[]\n", { flag: "wx" });
  }
  if (!fs.existsSync(SECURITY_EVENTS_FILE)) {
    fs.writeFileSync(SECURITY_EVENTS_FILE, "[]\n", { flag: "wx" });
  }
  if (!fs.existsSync(SYSTEM_STATE_FILE)) {
    fs.writeFileSync(SYSTEM_STATE_FILE, `${JSON.stringify({ maintenanceMode: false, changedAt: null, changedBy: null }, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  }
  if (!fs.existsSync(ADMIN_ACCOUNTS_FILE)) {
    fs.writeFileSync(ADMIN_ACCOUNTS_FILE, "[]\n", { flag: "wx", mode: 0o600 });
  }
  if (!fs.existsSync(PROFILES_FILE)) {
    fs.writeFileSync(PROFILES_FILE, "{}\n", { flag: "wx", mode: 0o600 });
  }
}

ensureDataFiles();
let systemState = readJsonFile(SYSTEM_STATE_FILE);

function json(res, status, body, extraHeaders = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders
  });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    let bytes = 0;
    let tooLarge = false;
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      if (tooLarge) return;
      bytes += Buffer.byteLength(chunk);
      if (bytes > MAX_BODY_BYTES) {
        tooLarge = true;
        reject(Object.assign(new Error("Permintaan terlalu besar."), { statusCode: 413 }));
        return;
      }
      body += chunk;
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(Object.assign(new Error("Format JSON tidak valid."), { statusCode: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function readJsonFile(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

async function writeJsonFile(filePath, value) {
  const temporaryPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  await fs.promises.writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await fs.promises.rename(temporaryPath, filePath);
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function sendStatusPage(res, status, message) {
  const filePath = path.join(ROOT, "status.html");
  const body = fs.readFileSync(filePath, "utf8").replaceAll("{{STATUS_MESSAGE}}", escapeHtml(message));
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function requestUsesHttps(req) {
  if (req.socket.encrypted) return true;
  return process.env.TRUST_PROXY === "true" && req.headers["x-forwarded-proto"] === "https";
}

function requestIsSecure(req) {
  if (requestUsesHttps(req)) return true;
  if (["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress)) return true;
  return false;
}

function setSecurityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' https://cdn.discordapp.com; connect-src 'self'; style-src 'self'; script-src 'self'; base-uri 'self'; form-action 'self' https://discord.com; frame-ancestors 'none'");
}

function parseCookies(req) {
  const cookies = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    try {
      cookies[part.slice(0, separator).trim()] = decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      continue;
    }
  }
  return cookies;
}

function saveSession(res, req, values = {}) {
  const id = crypto.randomBytes(32).toString("base64url");
  const csrfToken = crypto.randomBytes(24).toString("base64url");
  const now = Date.now();
  sessions.set(id, { ...values, csrfToken, createdAt: now, expiresAt: now + 30 * 60 * 1000 });
  const secure = requestUsesHttps(req) ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=1800${secure}`);
  return sessions.get(id);
}

function currentSession(req) {
  const id = parseCookies(req)[SESSION_COOKIE];
  if (!id) return null;
  const session = sessions.get(id);
  if (!session || session.expiresAt < Date.now()) {
    sessions.delete(id);
    return null;
  }
  session.expiresAt = Date.now() + 30 * 60 * 1000;
  return { id, session };
}

function clearSession(res, req, id) {
  sessions.delete(id);
  const secure = requestUsesHttps(req) ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin || !req.headers.host) return false;
  try {
    const originUrl = new URL(origin);
    return originUrl.host === req.headers.host &&
      originUrl.protocol === (requestUsesHttps(req) ? "https:" : "http:");
  } catch {
    return false;
  }
}

function adminSession(req, res, requireCsrf = false) {
  const current = currentSession(req);
  if (!current || current.session.admin !== true) {
    recordSecurityEventSafe("unauthorized_admin_access", "warning", "Percobaan membuka panel admin tanpa sesi.", `unauthorized:${getClientKey(req)}`);
    json(res, 401, { error: "Silakan login sebagai admin." });
    return null;
  }
  if (requireCsrf && (!sameOrigin(req) || req.headers["x-csrf-token"] !== current.session.csrfToken)) {
    recordSecurityEventSafe("csrf_origin_rejected", "high", "Permintaan perubahan data gagal pemeriksaan CSRF/origin.", `csrf:${getClientKey(req)}`);
    json(res, 403, { error: "Permintaan tidak lolos pemeriksaan keamanan." });
    return null;
  }
  return current;
}

function discordSession(req, res, requireCsrf = false) {
  const current = currentSession(req);
  if (!current?.session.discordUser) {
    json(res, 401, { error: "Silakan masuk menggunakan Discord untuk membuka profil." });
    return null;
  }
  if (requireCsrf && (!sameOrigin(req) || req.headers["x-csrf-token"] !== current.session.csrfToken)) {
    recordSecurityEventSafe("csrf_origin_rejected", "high", "Permintaan perubahan profil gagal pemeriksaan CSRF/origin.", `profile-csrf:${getClientKey(req)}`);
    json(res, 403, { error: "Permintaan tidak lolos pemeriksaan keamanan." });
    return null;
  }
  return current;
}

function normalizeText(value, maxLength) {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/\u0000/g, "").trim();
  return normalized.length > 0 && normalized.length <= maxLength ? normalized : null;
}

function isJsonObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function validHttpsUrl(value, allowedHosts) {
  if (value === "") return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && allowedHosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

function validateContent(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const heroDescription = normalizeText(input.heroDescription, 300);
  const aboutTitle = normalizeText(input.aboutTitle, 100);
  const aboutDescription = normalizeText(input.aboutDescription, 500);
  const collaborationName = normalizeText(input.collaborationName, 100);
  const collaborationDescription = normalizeText(input.collaborationDescription, 500);
  if (!heroDescription || !aboutTitle || !aboutDescription || !collaborationName || !collaborationDescription) return null;
  if (!Array.isArray(input.categories) || input.categories.length !== DEFAULT_CONTENT.categories.length) return null;

  const categories = input.categories.map((category) => {
    const name = normalizeText(category?.name, 35);
    const description = normalizeText(category?.description, 240);
    const footer = normalizeText(category?.footer, 45);
    if (!name || !description || !footer || !/^[\p{L}\p{N} _-]+$/u.test(name)) return null;
    return { name, description, footer };
  });
  if (categories.some((category) => category === null)) return null;

  const socialLinks = input.socialLinks;
  const links = {
    discord: normalizeText(socialLinks?.discord ?? "", 200) ?? "",
    tiktok: normalizeText(socialLinks?.tiktok ?? "", 200) ?? "",
    roblox: normalizeText(socialLinks?.roblox ?? "", 200) ?? ""
  };
  if (!validHttpsUrl(links.discord, ["discord.gg", "discord.com"]) ||
      !validHttpsUrl(links.tiktok, ["tiktok.com"]) ||
      !validHttpsUrl(links.roblox, ["roblox.com"])) return null;
  return { heroDescription, aboutTitle, aboutDescription, collaborationName, collaborationDescription, categories, socialLinks: links };
}

function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const record = rateLimits.get(key);
  if (!record || record.resetAt <= now) {
    rateLimits.set(key, { count: 1, resetAt: now + windowMs, firstExceeded: false });
    return true;
  }
  if (record.count < limit) {
    record.count += 1;
    return true;
  }
  if (!record.firstExceeded) {
    record.firstExceeded = true;
    return false;
  }
  return false;
}

function recordSecurityEvent(code, severity, title, dedupeKey = "") {
  const now = Date.now();
  if (dedupeKey && (securityEventDedupe.get(dedupeKey) || 0) > now) return Promise.resolve();
  if (dedupeKey) securityEventDedupe.set(dedupeKey, now + 5 * 60 * 1000);
  const event = { id: crypto.randomUUID(), createdAt: new Date(now).toISOString(), code, severity, title };
  const write = securityWriteQueue.catch(() => {}).then(async () => {
    const events = readJsonFile(SECURITY_EVENTS_FILE);
    events.unshift(event);
    await writeJsonFile(SECURITY_EVENTS_FILE, events.slice(0, 500));
  });
  if (severity === "warning" || severity === "high") {
    write.then(() => discordBot.notifySecurityEvent(event)).catch((error) => {
      process.stderr.write(`Discord alert: peringatan tidak berhasil dikirim (${error.code || error.status || "unknown"}).\n`);
    });
  }
  securityWriteQueue = write;
  return write;
}

function recordSecurityEventSafe(...details) {
  recordSecurityEvent(...details).catch((error) => {
    process.stderr.write(`Security event could not be saved: ${error.message}\n`);
  });
}

function getSecurityStatus() {
  const now = Date.now();
  const recent = readJsonFile(SECURITY_EVENTS_FILE).filter((event) => now - Date.parse(event.createdAt) <= 60 * 60 * 1000);
  const failedLogins = recent.filter((event) => event.code === "admin_login_failed");
  const severe = recent.some((event) => event.severity === "high");
  const attention = severe || failedLogins.length >= 3;
  return {
    status: attention ? "attention" : "active",
    maintenanceMode: systemState.maintenanceMode === true,
    message: systemState.maintenanceMode
      ? "Mode darurat diaktifkan admin; akses situs publik dibatasi sementara."
      : attention
      ? "Monitor mencatat aktivitas yang perlu ditinjau admin."
      : "Pembatasan login dan pencatatan aktivitas mencurigakan sedang aktif.",
    recentEvents: recent.length
  };
}

function getActiveDiscordUsers() {
  const now = Date.now();
  return [...sessions.values()]
    .filter((session) => session.discordUser && session.expiresAt > now)
    .map((session) => ({
      id: session.discordUser.id,
      username: session.discordUser.username,
      createdAt: new Date(session.createdAt).toISOString(),
      expiresAt: new Date(session.expiresAt).toISOString()
    }))
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
}

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(id);
  }
  for (const [state, expiresAt] of oauthStates) {
    if (expiresAt <= now) oauthStates.delete(state);
  }
  for (const [id, challenge] of pendingAdminChallenges) {
    if (challenge.expiresAt <= now) pendingAdminChallenges.delete(id);
  }
  for (const [key, entry] of rateLimits) {
    if (entry.resetAt <= now) rateLimits.delete(key);
  }
  for (const [key, expiresAt] of securityEventDedupe) {
    if (expiresAt <= now) securityEventDedupe.delete(key);
  }
}, 5 * 60 * 1000);
cleanupTimer.unref();

function getClientKey(req) {
  return req.socket.remoteAddress || "unknown";
}

function configuredAdmin() {
  if (!process.env.ADMIN_USERNAME || !process.env.ADMIN_PASSWORD_HASH) return false;
  const [algorithm, salt, encodedHash] = process.env.ADMIN_PASSWORD_HASH.split("$");
  if (algorithm !== "scrypt" || !/^[A-Za-z0-9_-]{16,64}$/.test(salt || "") ||
      !/^[A-Za-z0-9_-]{86}$/.test(encodedHash || "")) return false;
  try {
    return Buffer.from(encodedHash, "base64url").length === 64;
  } catch {
    return false;
  }
}

function verifyPassword(password, encodedHash) {
  const [algorithm, salt, expectedText] = (encodedHash || "").split("$");
  if (algorithm !== "scrypt" || !salt || !expectedText || password.length > 256) return false;
  let expected;
  try {
    expected = Buffer.from(expectedText, "base64url");
    if (expected.length !== 64) return false;
    const actual = crypto.scryptSync(password, salt, expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("base64url");
  const hash = crypto.scryptSync(password, salt, 64).toString("base64url");
  return `scrypt$${salt}$${hash}`;
}

function usernameMatches(left, right) {
  return crypto.timingSafeEqual(
    crypto.createHash("sha256").update(left.toLowerCase()).digest(),
    crypto.createHash("sha256").update(right.toLowerCase()).digest()
  );
}

function getManagedAdminAccounts() {
  return readJsonFile(ADMIN_ACCOUNTS_FILE);
}

function listAdminAccounts() {
  const bootstrap = configuredAdmin()
    ? [{
        id: "bootstrap",
        username: process.env.ADMIN_USERNAME,
        discordUserId: process.env.ADMIN_DISCORD_USER_ID || "",
        createdAt: null,
        source: "server-setup",
        managed: false
      }]
    : [];
  return [...bootstrap, ...getManagedAdminAccounts().map((account) => ({ ...account, managed: true }))];
}

function findAdminAccount(username, password) {
  if (configuredAdmin()) {
    const usernameMatch = usernameMatches(username, process.env.ADMIN_USERNAME);
    const passwordMatch = verifyPassword(password, process.env.ADMIN_PASSWORD_HASH);
    if (usernameMatch && passwordMatch) {
      return {
        id: "bootstrap",
        username: process.env.ADMIN_USERNAME,
        discordUserId: process.env.ADMIN_DISCORD_USER_ID || "",
        source: "server-setup"
      };
    }
  }
  const account = getManagedAdminAccounts().find((entry) =>
    entry.disabled !== true && usernameMatches(username, entry.username)
  );
  return account && verifyPassword(password, account.passwordHash) ? account : null;
}

function apiConfig() {
  return {
    discord: {
      guildId: process.env.DISCORD_GUILD_ID || "",
      serverIcon: process.env.DISCORD_SERVER_ICON_URL || "",
      serverBanner: process.env.DISCORD_SERVER_BANNER_URL || "",
      inviteUrl: process.env.DISCORD_INVITE_URL || "",
      oauthConfigured: Boolean(process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET && process.env.DISCORD_REDIRECT_URI)
    }
  };
}

function allowedDuringMaintenance(method, pathname) {
  if (pathname.startsWith("/api/admin/")) return true;
  if (method === "POST" && pathname === "/api/reports") return true;
  if (method === "GET" && [
    "/api/health", "/api/security/status", "/api/public-config", "/api/session",
    "/api/discord/widget", "/api/discord/status"
  ].includes(pathname)) return true;
  return method === "GET" && [
    "/admin.html", "/bantuan.html", "/status.html", "/discord.html",
    "/css/style.css", "/js/admin.js", "/js/help.js", "/js/status.js", "/js/discord.js", "/js/loading.js"
  ].includes(pathname);
}

async function discordWidget() {
  if (!process.env.DISCORD_GUILD_ID) return { enabled: false, message: "ID server Discord belum dikonfigurasi." };
  if (widgetCache.body && widgetCache.expiresAt > Date.now()) return widgetCache.body;
  const response = await fetch(`https://discord.com/api/guilds/${encodeURIComponent(process.env.DISCORD_GUILD_ID)}/widget.json`, {
    signal: AbortSignal.timeout(4000)
  });
  if (!response.ok) throw new Error("Widget server Discord belum aktif atau tidak dapat dijangkau.");
  const widget = await response.json();
  const body = {
    enabled: true,
    name: widget.name,
    presenceCount: Number.isInteger(widget.presence_count) ? widget.presence_count : null,
    inviteUrl: process.env.DISCORD_INVITE_URL || widget.instant_invite || "",
    channels: Array.isArray(widget.channels) ? widget.channels.slice(0, 5).map((channel) => channel.name) : []
  };
  widgetCache.body = body;
  widgetCache.expiresAt = Date.now() + 2 * 60 * 1000;
  return body;
}

function readReports() {
  return readJsonFile(REPORTS_FILE);
}

function cleanReportText(value) {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim();
}

async function createSupportReport(category, rawMessage, source = "web") {
  const allowedCategories = new Set(["broken-code", "website-down", "other"]);
  const message = typeof rawMessage === "string" ? cleanReportText(rawMessage).slice(0, 2000) : "";
  if (!allowedCategories.has(category) || message.length < 10) {
    throw Object.assign(new Error("Pilih kategori dan jelaskan kendala minimal 10 karakter."), { statusCode: 400 });
  }
  const report = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    category,
    message,
    source: source === "discord" ? "discord" : "web",
    status: "baru"
  };
  const reports = readReports();
  reports.unshift(report);
  await writeJsonFile(REPORTS_FILE, reports.slice(0, 500));
  return report;
}

async function updateSupportReport(id, changes, updatedBy) {
  const reports = readReports();
  const report = reports.find((entry) => entry.id === id);
  if (!report) throw Object.assign(new Error("Laporan tidak ditemukan."), { statusCode: 404 });
  if (changes.status !== undefined) {
    if (!["baru", "ditangani", "ditutup"].includes(changes.status)) {
      throw Object.assign(new Error("Status laporan tidak valid."), { statusCode: 400 });
    }
    report.status = changes.status;
  }
  if (changes.assignee !== undefined) {
    if (changes.assignee !== "" && !normalizeText(changes.assignee, 40)) {
      throw Object.assign(new Error("Nama petugas laporan tidak valid."), { statusCode: 400 });
    }
    report.assignee = changes.assignee === "" ? "" : normalizeText(changes.assignee, 40);
  }
  if (changes.note !== undefined) {
    if (typeof changes.note !== "string" || changes.note.length > 1000) {
      throw Object.assign(new Error("Catatan laporan maksimal 1000 karakter."), { statusCode: 400 });
    }
    report.note = cleanReportText(changes.note);
  }
  if (changes.status === undefined && changes.assignee === undefined && changes.note === undefined) {
    throw Object.assign(new Error("Tidak ada perubahan laporan yang dikirim."), { statusCode: 400 });
  }
  report.updatedAt = new Date().toISOString();
  report.updatedBy = updatedBy || "admin";
  await writeJsonFile(REPORTS_FILE, reports);
  return report;
}

async function setMaintenanceMode(enabled, changedBy) {
  if (typeof enabled !== "boolean") {
    throw Object.assign(new Error("Status mode darurat tidak valid."), { statusCode: 400 });
  }
  systemState = {
    maintenanceMode: enabled,
    changedAt: new Date().toISOString(),
    changedBy: changedBy || "admin"
  };
  await writeJsonFile(SYSTEM_STATE_FILE, systemState);
  recordSecurityEventSafe(
    enabled ? "maintenance_enabled" : "maintenance_disabled",
    enabled ? "warning" : "info",
    enabled ? "Mode darurat diaktifkan admin." : "Mode darurat dinonaktifkan admin."
  );
  return systemState;
}

async function updateContentField(field, value) {
  const allowedFields = new Set([
    "heroDescription", "aboutTitle", "aboutDescription", "collaborationName", "collaborationDescription"
  ]);
  const current = readJsonFile(CONTENT_FILE);
  const maxLength = field === "heroDescription" ? 300 :
    field === "aboutTitle" || field === "collaborationName" ? 100 : 500;
  if (!allowedFields.has(field) || !normalizeText(value, maxLength)) {
    throw Object.assign(new Error("Bagian atau isi konten tidak valid."), { statusCode: 400 });
  }
  const validated = validateContent({ ...current, [field]: value });
  if (!validated) {
    throw Object.assign(new Error("Konten tidak lolos pemeriksaan. Periksa isian sebelum mencoba lagi."), { statusCode: 400 });
  }
  await writeJsonFile(CONTENT_FILE, validated);
  return validated;
}

function discordBotServices() {
  return {
    getStatus: () => ({
      status: systemState.maintenanceMode ? "maintenance" : "ok",
      maintenanceMode: systemState.maintenanceMode === true,
      securityStatus: getSecurityStatus().status
    }),
    getReports: readReports,
    getSecurityEvents: () => readJsonFile(SECURITY_EVENTS_FILE).slice(0, 100),
    getActiveDiscordUsers,
    createReport: createSupportReport,
    updateReport: updateSupportReport,
    setMaintenanceMode,
    updateContent: updateContentField,
    recordSecurityEvent: recordSecurityEventSafe,
    allowDiscordReport: (userId) => rateLimit(`discord-report:${userId}`, 3, 60 * 60 * 1000),
    allowAdminCommand: (userId) => rateLimit(`discord-admin:${userId}`, 30, 60 * 1000)
  };
}

async function serveStatic(pathname, res) {
  const relativePath = pathname === "/" ? "index.html" : pathname.slice(1);
  if (!STATIC_FILES.has(relativePath)) return false;
  const filePath = path.resolve(ROOT, relativePath);
  if (!filePath.startsWith(`${ROOT}${path.sep}`)) return false;
  const body = await fs.promises.readFile(filePath);
  const extension = path.extname(filePath);
  const contentType = extension === ".css" ? "text/css; charset=utf-8" :
    extension === ".js" ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8";
  res.writeHead(200, { "Content-Type": contentType, "Cache-Control": "no-cache" });
  res.end(relativePath === "status.html"
    ? body.toString("utf8").replaceAll("{{STATUS_MESSAGE}}", "Pusat status StograStore aktif. Pilih bantuan jika mengalami kendala.")
    : body);
  return true;
}

async function handleRequest(req, res) {
  setSecurityHeaders(res);
  const address = getClientKey(req);
  const requestLimitKey = `requests:${address}`;
  if (!rateLimit(requestLimitKey, 240, 60 * 1000)) {
    const limitState = rateLimits.get(requestLimitKey);
    if (limitState?.firstExceeded && !limitState.eventRecorded) {
      limitState.eventRecorded = true;
      await recordSecurityEvent("request_rate_limited", "high", "Laju permintaan tinggi dibatasi oleh monitor server.", `request-limit:${address}`);
    }
    if ((req.url || "").startsWith("/api/")) {
      json(res, 429, { error: "Laju permintaan dibatasi. Tunggu sebentar lalu coba lagi." });
    } else {
      sendStatusPage(res, 429, "Permintaan terlalu cepat dan dibatasi sementara. Tunggu sebentar, lalu coba kembali.");
    }
    return;
  }
  if (/%2e|%00|\\|(?:^|\/)\.\.(?:\/|$)/i.test(req.url || "")) {
    await recordSecurityEvent("suspicious_path", "high", "Permintaan dengan pola path mencurigakan terblokir.", `path:${getClientKey(req)}`);
    sendStatusPage(res, 400, "Permintaan tidak dapat diproses. Pusat bantuan tetap tersedia.");
    return;
  }
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const method = req.method || "GET";

  if (method === "GET" && PAGE_ALIASES.has(url.pathname)) {
    res.writeHead(302, { Location: `${PAGE_ALIASES.get(url.pathname)}${url.search}`, "Cache-Control": "no-store" });
    res.end();
    return;
  }

  if (systemState.maintenanceMode && !allowedDuringMaintenance(method, url.pathname)) {
    if (method === "GET") {
      sendStatusPage(res, 503, "Mode darurat diaktifkan oleh admin. Pusat bantuan dan formulir laporan tetap tersedia.");
    } else {
      json(res, 503, { error: "Mode darurat aktif. Fitur ini sementara tidak tersedia." });
    }
    return;
  }

  if (method === "GET" && url.pathname === "/api/health") {
    json(res, 200, {
      status: systemState.maintenanceMode ? "maintenance" : "ok",
      maintenanceMode: systemState.maintenanceMode === true,
      secureContext: requestIsSecure(req)
    });
    return;
  }
  if (method === "GET" && url.pathname === "/api/discord/status") {
    const bot = discordBot.getDiscordBotStatus();
    json(res, 200, {
      bot: {
        configured: bot.configured,
        connected: bot.connected,
        commandsRegistered: bot.commandsRegistered,
        readyAt: bot.readyAt,
        alertsConfigured: bot.alertsConfigured,
        adminAllowlistConfigured: bot.adminAllowlistConfigured,
        lastError: bot.lastError
      },
      website: {
        status: systemState.maintenanceMode ? "maintenance" : "ok",
        maintenanceMode: systemState.maintenanceMode === true,
        securityStatus: getSecurityStatus().status
      }
    });
    return;
  }
  if (method === "GET" && url.pathname === "/api/security/status") {
    json(res, 200, getSecurityStatus());
    return;
  }
  if (method === "GET" && url.pathname === "/api/content") {
    json(res, 200, readJsonFile(CONTENT_FILE));
    return;
  }
  if (method === "GET" && url.pathname === "/api/public-config") {
    json(res, 200, apiConfig());
    return;
  }
  if (method === "GET" && url.pathname === "/api/session") {
    const current = currentSession(req);
    json(res, 200, { discordUser: current?.session.discordUser || null });
    return;
  }
  if (method === "GET" && url.pathname === "/api/profile") {
    const current = discordSession(req, res);
    if (!current) return;
    const user = current.session.discordUser;
    const profiles = readJsonFile(PROFILES_FILE);
    json(res, 200, {
      user: { id: user.id, username: user.username, avatarUrl: user.avatarUrl || "" },
      bio: profiles[user.id]?.bio || "",
      csrfToken: current.session.csrfToken
    });
    return;
  }
  if (method === "PUT" && url.pathname === "/api/profile") {
    const current = discordSession(req, res, true);
    if (!current) return;
    const body = await readBody(req);
    if (!isJsonObject(body) || typeof body.bio !== "string") {
      json(res, 400, { error: "Isi bio profil tidak valid." });
      return;
    }
    const bio = body.bio.replace(/[\u0000-\u001f\u007f]/g, "").trim();
    if (bio.length > 280) {
      json(res, 400, { error: "Bio maksimal 280 karakter." });
      return;
    }
    const profiles = readJsonFile(PROFILES_FILE);
    profiles[current.session.discordUser.id] = { bio, updatedAt: new Date().toISOString() };
    await writeJsonFile(PROFILES_FILE, profiles);
    json(res, 200, { saved: true, bio });
    return;
  }
  if (method === "POST" && url.pathname === "/api/session/logout") {
    const current = discordSession(req, res, true);
    if (!current) return;
    clearSession(res, req, current.id);
    json(res, 200, { authenticated: false });
    return;
  }
  if (method === "GET" && url.pathname === "/api/discord/widget") {
    try {
      json(res, 200, await discordWidget());
    } catch {
      json(res, 200, {
        enabled: false,
        message: "Widget server Discord tidak tersedia. Bot dan link undangan tetap dapat digunakan.",
        inviteUrl: process.env.DISCORD_INVITE_URL || ""
      });
    }
    return;
  }

  if (method === "POST" && url.pathname === "/api/reports") {
    if (!sameOrigin(req)) {
      json(res, 403, { error: "Asal permintaan tidak valid." });
      return;
    }
    if (!rateLimit(`report:${address}`, 4, 60 * 60 * 1000)) {
      recordSecurityEventSafe("report_rate_limited", "warning", "Pembatasan kiriman laporan dipicu.", `reports:${address}`);
      json(res, 429, { error: "Batas laporan tercapai. Coba lagi nanti." });
      return;
    }
    const body = await readBody(req);
    if (!isJsonObject(body)) {
      json(res, 400, { error: "Format laporan tidak valid." });
      return;
    }
    const report = await createSupportReport(body.category, body.message);
    let notified = false;
    try {
      notified = await discordBot.notifyReport(report);
    } catch (error) {
      recordSecurityEventSafe("discord_report_notification_failed", "warning", "Bot tidak berhasil meneruskan laporan baru ke channel privat.");
      process.stderr.write(`Discord alert: laporan tersimpan tetapi notifikasi gagal (${error.code || error.status || "unknown"}).\n`);
    }
    json(res, 201, {
      accepted: true,
      message: notified
        ? "Laporan tersimpan di website dan tim admin sudah diberi tahu melalui Discord."
        : "Laporan terkirim dan tersimpan untuk ditinjau admin. Jangan sertakan sandi, token, atau kode verifikasi."
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/admin/login") {
    if (!sameOrigin(req)) {
      json(res, 403, { error: "Asal permintaan tidak valid." });
      return;
    }
    const isLoopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
    if (process.env.NODE_ENV === "production" && !requestUsesHttps(req) && !isLoopback) {
      json(res, 426, { error: "Login admin hanya diizinkan melalui koneksi HTTPS." });
      return;
    }
    if (!rateLimit(`admin-login:${address}`, 5, 15 * 60 * 1000)) {
      recordSecurityEventSafe("admin_login_throttled", "high", "Percobaan login admin berulang dibatasi.", `login-throttle:${address}`);
      json(res, 429, { error: "Terlalu banyak percobaan login. Tunggu 15 menit." });
      return;
    }
    if (!configuredAdmin() && getManagedAdminAccounts().length === 0) {
      json(res, 503, {
        error: process.env.ADMIN_USERNAME || process.env.ADMIN_PASSWORD_HASH
          ? "Pengaturan akses admin perlu diperbarui. Silakan hubungi pengelola StograStore."
          : "Akses panel admin belum diaktifkan. Silakan hubungi pengelola StograStore."
      });
      return;
    }
    const body = await readBody(req);
    if (!isJsonObject(body)) {
      json(res, 400, { error: "Data login tidak valid." });
      return;
    }
    const username = typeof body.username === "string" ? body.username : "";
    const password = typeof body.password === "string" ? body.password : "";
    const account = findAdminAccount(username, password);
    if (!account) {
      recordSecurityEventSafe("admin_login_failed", "warning", "Satu percobaan login admin gagal.");
      json(res, 401, { error: "Nama admin atau sandi salah." });
      return;
    }
    if (!/^\d{17,20}$/.test(account.discordUserId || "")) {
      json(res, 503, { error: "Akun ini belum terhubung ke ID Discord untuk verifikasi. Hubungi pemilik server." });
      return;
    }
    if (!rateLimit(`admin-login-code:${address}`, 3, 15 * 60 * 1000)) {
      json(res, 429, { error: "Batas pengiriman kode login tercapai. Coba kembali nanti." });
      return;
    }
    const challengeId = crypto.randomUUID();
    const verificationCode = String(crypto.randomInt(100000, 1000000));
    pendingAdminChallenges.set(challengeId, {
      mode: "login",
      username: account.username,
      adminUserId: account.id,
      discordUserId: account.discordUserId,
      codeHash: crypto.createHash("sha256").update(`${challengeId}:${verificationCode}`).digest("hex"),
      attemptsRemaining: 5,
      expiresAt: Date.now() + 5 * 60 * 1000,
      verifying: false
    });
    try {
      const sent = await discordBot.sendVerificationCode(account.discordUserId, verificationCode);
      if (!sent) {
        pendingAdminChallenges.delete(challengeId);
        json(res, 503, { error: "Bot verifikasi Discord belum terhubung. Login belum dapat dilanjutkan." });
        return;
      }
    } catch (error) {
      pendingAdminChallenges.delete(challengeId);
      process.stderr.write(`Discord login verification DM failed (${error.code || error.status || "unknown"}).\n`);
      json(res, 503, { error: "Kode login tidak berhasil dikirim melalui DM Discord. Periksa pengaturan DM akun Anda." });
      return;
    }
    json(res, 202, {
      verificationRequired: true,
      challengeId,
      expiresInSeconds: 300,
      discordHint: `••••${account.discordUserId.slice(-4)}`
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/admin/login/verify") {
    if (!sameOrigin(req)) {
      json(res, 403, { error: "Asal permintaan tidak valid." });
      return;
    }
    const body = await readBody(req);
    if (!isJsonObject(body) || typeof body.challengeId !== "string" ||
        typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) {
      json(res, 400, { error: "Kode verifikasi tidak valid." });
      return;
    }
    const challenge = pendingAdminChallenges.get(body.challengeId);
    if (!challenge || challenge.mode !== "login" || challenge.expiresAt <= Date.now()) {
      pendingAdminChallenges.delete(body.challengeId);
      json(res, 410, { error: "Kode verifikasi sudah kedaluwarsa. Silakan mulai login kembali." });
      return;
    }
    if (!rateLimit(`admin-login-verify:${address}`, 10, 15 * 60 * 1000)) {
      json(res, 429, { error: "Terlalu banyak percobaan kode. Coba kembali nanti." });
      return;
    }
    if (challenge.verifying) {
      json(res, 409, { error: "Verifikasi sedang diproses. Tunggu sebentar." });
      return;
    }
    const submittedHash = crypto.createHash("sha256").update(`${body.challengeId}:${body.code}`).digest();
    const expectedHash = Buffer.from(challenge.codeHash, "hex");
    if (!crypto.timingSafeEqual(submittedHash, expectedHash)) {
      challenge.attemptsRemaining -= 1;
      if (challenge.attemptsRemaining <= 0) pendingAdminChallenges.delete(body.challengeId);
      json(res, 400, {
        error: challenge.attemptsRemaining <= 0
          ? "Batas percobaan kode tercapai. Silakan login kembali."
          : `Kode verifikasi salah. Sisa percobaan: ${challenge.attemptsRemaining}.`
      });
      return;
    }
    challenge.verifying = true;
    const session = saveSession(res, req, {
      admin: true,
      adminUserId: challenge.adminUserId,
      adminUsername: challenge.username
    });
    pendingAdminChallenges.delete(body.challengeId);
    json(res, 200, { authenticated: true, csrfToken: session.csrfToken });
    return;
  }

  if (method === "POST" && url.pathname === "/api/admin/login/cancel") {
    if (!sameOrigin(req)) {
      json(res, 403, { error: "Asal permintaan tidak valid." });
      return;
    }
    const body = await readBody(req);
    if (isJsonObject(body) && typeof body.challengeId === "string") {
      const challenge = pendingAdminChallenges.get(body.challengeId);
      if (challenge?.mode === "login") pendingAdminChallenges.delete(body.challengeId);
    }
    json(res, 200, { cancelled: true });
    return;
  }

  if (method === "GET" && url.pathname === "/api/admin/session") {
    const current = currentSession(req);
    json(res, 200, {
      authenticated: Boolean(current?.session.admin),
      csrfToken: current?.session.admin ? current.session.csrfToken : "",
      adminUsername: current?.session.admin ? current.session.adminUsername : "",
      discordUser: current?.session.discordUser || null
    });
    return;
  }
  if (method === "POST" && url.pathname === "/api/admin/logout") {
    const current = adminSession(req, res, true);
    if (!current) return;
    clearSession(res, req, current.id);
    json(res, 200, { authenticated: false });
    return;
  }
  if (method === "GET" && url.pathname === "/api/admin/system-state") {
    if (!adminSession(req, res)) return;
    json(res, 200, systemState);
    return;
  }
  if (method === "PUT" && url.pathname === "/api/admin/system-state") {
    const current = adminSession(req, res, true);
    if (!current) return;
    const body = await readBody(req);
    if (!isJsonObject(body)) {
      json(res, 400, { error: "Status mode darurat tidak valid." });
      return;
    }
    const updated = await setMaintenanceMode(body.maintenanceMode, current.session.adminUsername || "admin");
    json(res, 200, updated);
    return;
  }
  if (method === "GET" && url.pathname === "/api/admin/accounts") {
    if (!adminSession(req, res)) return;
    json(res, 200, listAdminAccounts().map(({ id, username, discordUserId, createdAt, source, managed }) => ({
      id, username, discordHint: discordUserId ? `••••${discordUserId.slice(-4)}` : "",
      createdAt, source, managed
    })));
    return;
  }
  if (method === "POST" && url.pathname === "/api/admin/accounts") {
    const current = adminSession(req, res, true);
    if (!current) return;
    const body = await readBody(req);
    if (!isJsonObject(body)) {
      json(res, 400, { error: "Data akun admin tidak valid." });
      return;
    }
    const username = normalizeText(body.username, 40);
    const password = typeof body.password === "string" ? body.password : "";
    const discordUserId = typeof body.discordUserId === "string" ? body.discordUserId.trim() : "";
    if (!username || !/^[a-zA-Z0-9._-]{3,40}$/.test(username) || password.length < 14 || password.length > 256 ||
        !/^\d{17,20}$/.test(discordUserId)) {
      json(res, 400, { error: "Nama akun, sandi minimal 14 karakter, atau Discord ID tidak valid." });
      return;
    }
    if (!rateLimit(`admin-account-create:${current.id}`, 3, 60 * 60 * 1000)) {
      json(res, 429, { error: "Batas pembuatan akun tercapai. Coba lagi nanti." });
      return;
    }
    if (listAdminAccounts().some((account) =>
      account.username.toLowerCase() === username.toLowerCase() || account.discordUserId === discordUserId
    ) ||
        [...pendingAdminChallenges.values()].some((challenge) => challenge.username.toLowerCase() === username.toLowerCase())) {
      json(res, 409, { error: "Nama admin tersebut sudah digunakan." });
      return;
    }
    const challengeId = crypto.randomUUID();
    const verificationCode = String(crypto.randomInt(100000, 1000000));
    const challenge = {
      mode: "create",
      username,
      passwordHash: hashPassword(password),
      creatorSessionId: current.id,
      discordUserId,
      codeHash: crypto.createHash("sha256").update(`${challengeId}:${verificationCode}`).digest("hex"),
      attemptsRemaining: 5,
      expiresAt: Date.now() + 5 * 60 * 1000,
      verifying: false
    };
    pendingAdminChallenges.set(challengeId, challenge);
    try {
      const sent = await discordBot.sendVerificationCode(discordUserId, verificationCode);
      if (!sent) {
        pendingAdminChallenges.delete(challengeId);
        json(res, 503, { error: "Bot Discord belum terhubung. Akun belum dibuat; periksa pengaturan bot lalu coba kembali." });
        return;
      }
    } catch (error) {
      pendingAdminChallenges.delete(challengeId);
      process.stderr.write(`Discord verification DM failed (${error.code || error.status || "unknown"}).\n`);
      json(res, 503, { error: "DM Discord tidak berhasil dikirim. Pastikan ID benar dan penerima mengizinkan DM, lalu coba kembali." });
      return;
    }
    json(res, 202, {
      challengeId,
      expiresInSeconds: 300,
      discordHint: `••••${discordUserId.slice(-4)}`
    });
    return;
  }
  if (method === "POST" && url.pathname === "/api/admin/accounts/verify") {
    const current = adminSession(req, res, true);
    if (!current) return;
    const body = await readBody(req);
    if (!isJsonObject(body) || typeof body.challengeId !== "string" ||
        typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) {
      json(res, 400, { error: "Kode verifikasi tidak valid." });
      return;
    }
    if (method === "POST" && url.pathname === "/api/admin/accounts/cancel") {
      const current = adminSession(req, res, true);
      if (!current) return;
      const body = await readBody(req);
      if (isJsonObject(body) && typeof body.challengeId === "string") {
        const challenge = pendingAdminChallenges.get(body.challengeId);
        if (challenge?.mode === "create" && challenge.creatorSessionId === current.id) {
          pendingAdminChallenges.delete(body.challengeId);
        }
      }
      json(res, 200, { cancelled: true });
      return;
    }
    const challenge = pendingAdminChallenges.get(body.challengeId);
    if (!challenge || challenge.mode !== "create" || challenge.expiresAt <= Date.now() ||
        challenge.creatorSessionId !== current.id) {
      pendingAdminChallenges.delete(body.challengeId);
      json(res, 410, { error: "Kode verifikasi sudah kedaluwarsa atau sesi pembuat akun telah berakhir." });
      return;
    }
    if (challenge.verifying) {
      json(res, 409, { error: "Pembuatan akun sedang diproses. Tunggu sebentar." });
      return;
    }
    const submittedHash = crypto.createHash("sha256").update(`${body.challengeId}:${body.code}`).digest();
    const expectedHash = Buffer.from(challenge.codeHash, "hex");
    if (!crypto.timingSafeEqual(submittedHash, expectedHash)) {
      challenge.attemptsRemaining -= 1;
      if (challenge.attemptsRemaining <= 0) pendingAdminChallenges.delete(body.challengeId);
      json(res, 400, {
        error: challenge.attemptsRemaining <= 0
          ? "Batas percobaan kode tercapai. Mulai kembali proses pembuatan akun."
          : `Kode verifikasi salah. Sisa percobaan: ${challenge.attemptsRemaining}.`
      });
      return;
    }
    if (listAdminAccounts().some((account) => account.username.toLowerCase() === challenge.username.toLowerCase())) {
      pendingAdminChallenges.delete(body.challengeId);
      json(res, 409, { error: "Nama akun sudah digunakan. Mulai kembali dengan nama lain." });
      return;
    }
    challenge.verifying = true;
    const account = {
      id: crypto.randomUUID(),
      username: challenge.username,
      passwordHash: challenge.passwordHash,
      discordUserId: challenge.discordUserId,
      createdAt: new Date().toISOString()
    };
    const accounts = getManagedAdminAccounts();
    accounts.push(account);
    try {
      await writeJsonFile(ADMIN_ACCOUNTS_FILE, accounts);
    } catch (error) {
      challenge.verifying = false;
      throw error;
    }
    pendingAdminChallenges.delete(body.challengeId);
    recordSecurityEventSafe("admin_account_created", "warning", "Akun admin baru ditambahkan setelah verifikasi Discord.");
    json(res, 201, {
      account: { id: account.id, username: account.username, createdAt: account.createdAt, managed: true }
    });
    return;
  }
  if (method === "GET" && url.pathname === "/api/admin/discord/users") {
    if (!adminSession(req, res)) return;
    json(res, 200, getActiveDiscordUsers());
    return;
  }
  const adminAccount = url.pathname.match(/^\/api\/admin\/accounts\/([0-9a-f-]+)$/i);
  if (adminAccount && method === "PATCH") {
    const current = adminSession(req, res, true);
    if (!current) return;
    const body = await readBody(req);
    if (!isJsonObject(body)) {
      json(res, 400, { error: "Data pembaruan akun tidak valid." });
      return;
    }
    const password = typeof body.password === "string" ? body.password : "";
    if (password.length < 14 || password.length > 256) {
      json(res, 400, { error: "Sandi baru harus terdiri dari 14–256 karakter." });
      return;
    }
    const accounts = getManagedAdminAccounts();
    const account = accounts.find((entry) => entry.id === adminAccount[1]);
    if (!account) {
      json(res, 404, { error: "Akun admin yang dipilih tidak ditemukan atau dikelola dari konfigurasi server." });
      return;
    }
    account.passwordHash = hashPassword(password);
    await writeJsonFile(ADMIN_ACCOUNTS_FILE, accounts);
    for (const [challengeId, challenge] of pendingAdminChallenges) {
      if (challenge.mode === "login" && challenge.adminUserId === account.id) {
        pendingAdminChallenges.delete(challengeId);
      }
    }
    for (const [sessionId, session] of sessions) {
      if (session.adminUserId === account.id && sessionId !== current.id) sessions.delete(sessionId);
    }
    recordSecurityEventSafe("admin_password_reset", "warning", "Sandi akun admin diperbarui.");
    json(res, 200, { updated: true });
    return;
  }
  if (adminAccount && method === "DELETE") {
    const current = adminSession(req, res, true);
    if (!current) return;
    const accounts = getManagedAdminAccounts();
    const accountIndex = accounts.findIndex((entry) => entry.id === adminAccount[1]);
    if (accountIndex === -1) {
      json(res, 404, { error: "Akun admin yang dipilih tidak ditemukan atau dikelola dari konfigurasi server." });
      return;
    }
    if (current.session.adminUserId === accounts[accountIndex].id) {
      json(res, 400, { error: "Anda tidak dapat menghapus akun yang sedang digunakan." });
      return;
    }
    if (accounts.length + (configuredAdmin() ? 1 : 0) <= 1) {
      json(res, 400, { error: "Akun admin terakhir tidak dapat dihapus." });
      return;
    }
    accounts.splice(accountIndex, 1);
    await writeJsonFile(ADMIN_ACCOUNTS_FILE, accounts);
    for (const [challengeId, challenge] of pendingAdminChallenges) {
      if (challenge.mode === "login" && challenge.adminUserId === adminAccount[1]) {
        pendingAdminChallenges.delete(challengeId);
      }
    }
    for (const [sessionId, session] of sessions) {
      if (session.adminUserId === adminAccount[1]) sessions.delete(sessionId);
    }
    recordSecurityEventSafe("admin_account_removed", "warning", "Akun admin dihapus.");
    json(res, 200, { deleted: true });
    return;
  }
  if (url.pathname === "/api/admin/content" && method === "GET") {
    if (!adminSession(req, res)) return;
    json(res, 200, readJsonFile(CONTENT_FILE));
    return;
  }
  if (url.pathname === "/api/admin/content" && method === "PUT") {
    if (!adminSession(req, res, true)) return;
    const validated = validateContent(await readBody(req));
    if (!validated) {
      json(res, 400, { error: "Data tidak valid. Periksa isian, jumlah kategori, dan URL HTTPS." });
      return;
    }
    await writeJsonFile(CONTENT_FILE, validated);
    json(res, 200, { saved: true, content: validated });
    return;
  }
  if (method === "GET" && url.pathname === "/api/admin/reports") {
    if (!adminSession(req, res)) return;
    json(res, 200, readReports());
    return;
  }
  if (method === "GET" && url.pathname === "/api/admin/security-events") {
    if (!adminSession(req, res)) return;
    json(res, 200, readJsonFile(SECURITY_EVENTS_FILE).slice(0, 100));
    return;
  }
  const reportStatus = url.pathname.match(/^\/api\/admin\/reports\/([0-9a-f-]+)$/i);
  if (method === "PATCH" && reportStatus) {
    const current = adminSession(req, res, true);
    if (!current) return;
    const body = await readBody(req);
    if (!isJsonObject(body)) {
      json(res, 400, { error: "Data pembaruan laporan tidak valid." });
      return;
    }
    const report = await updateSupportReport(
      reportStatus[1],
      body,
      current.session.adminUsername || "admin"
    );
    json(res, 200, { updated: true, report });
    return;
  }

  if (method === "GET" && url.pathname === "/auth/discord") {
    const clientId = process.env.DISCORD_CLIENT_ID;
    const redirectUri = process.env.DISCORD_REDIRECT_URI;
    if (!clientId || !process.env.DISCORD_CLIENT_SECRET || !redirectUri) {
      res.writeHead(302, { Location: "/status.html?issue=discord-setup" });
      res.end();
      return;
    }
    const state = crypto.randomBytes(32).toString("base64url");
    oauthStates.set(state, Date.now() + 10 * 60 * 1000);
    const authorize = new URL("https://discord.com/oauth2/authorize");
    authorize.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "identify",
      state
    }).toString();
    res.writeHead(302, { Location: authorize.toString(), "Cache-Control": "no-store" });
    res.end();
    return;
  }
  if (method === "GET" && url.pathname === "/auth/discord/callback") {
    const state = url.searchParams.get("state");
    const expiry = state ? oauthStates.get(state) : null;
    oauthStates.delete(state);
    if (!expiry || expiry < Date.now() || !url.searchParams.get("code")) {
      res.writeHead(302, { Location: "/status.html?issue=discord-auth" });
      res.end();
      return;
    }
    try {
      const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: process.env.DISCORD_CLIENT_ID,
          client_secret: process.env.DISCORD_CLIENT_SECRET,
          grant_type: "authorization_code",
          code: url.searchParams.get("code"),
          redirect_uri: process.env.DISCORD_REDIRECT_URI
        }),
        signal: AbortSignal.timeout(8000)
      });
      if (!tokenResponse.ok) throw new Error("Discord token exchange failed.");
      const token = await tokenResponse.json();
      const userResponse = await fetch("https://discord.com/api/users/@me", {
        headers: { Authorization: `Bearer ${token.access_token}` },
        signal: AbortSignal.timeout(8000)
      });
      if (!userResponse.ok) throw new Error("Discord profile request failed.");
      const user = await userResponse.json();
      const discordId = typeof user.id === "string" && /^\d{17,20}$/.test(user.id) ? user.id : "";
      if (!discordId) throw new Error("Discord profile identifier is invalid.");
      const avatarHash = typeof user.avatar === "string" && /^(?:a_)?[a-f\d]{32}$/i.test(user.avatar)
        ? user.avatar
        : "";
      const avatarUrl = avatarHash
        ? `https://cdn.discordapp.com/avatars/${discordId}/${avatarHash}.${avatarHash.startsWith("a_") ? "gif" : "png"}?size=256`
        : "";
      const username = String(user.global_name || user.username || "Discord User").slice(0, 100);
      const existing = currentSession(req);
      const adminContext = existing?.session.admin
        ? {
            admin: true,
            adminUserId: existing.session.adminUserId,
            adminUsername: existing.session.adminUsername
          }
        : {};
      saveSession(res, req, {
        ...adminContext,
        discordUser: {
          id: discordId,
          username,
          avatarUrl
        }
      });
      res.writeHead(302, {
        Location: adminContext.admin ? "/admin.html?discord=connected" : "/profil.html?discord=connected",
        "Cache-Control": "no-store"
      });
      res.end();
    } catch {
      res.writeHead(302, { Location: "/status.html?issue=discord-auth" });
      res.end();
    }
    return;
  }

  if (method === "GET") {
    if (/^\/(?:\.env(?:\..*)?|server\.js|data(?:\/|$)|scripts(?:\/|$)|\.git(?:\/|$))/i.test(url.pathname)) {
      await recordSecurityEvent("sensitive_file_probe", "high", "Permintaan terhadap jalur file privat diblokir.", `private-path:${address}`);
      sendStatusPage(res, 404, "File yang diminta tidak tersedia. Pusat bantuan tetap dapat dibuka.");
      return;
    }
    try {
      if (await serveStatic(url.pathname, res)) return;
      sendStatusPage(res, 404, "Halaman yang dicari tidak tersedia. Coba kembali ke beranda atau buka pusat bantuan.");
      return;
    } catch (error) {
      process.stderr.write(`Static file error: ${error.message}\n`);
      sendStatusPage(res, 500, "Situs sedang mengalami gangguan. Pusat bantuan tetap tersedia untuk melaporkan kendala.");
      return;
    }
  }
  json(res, 404, { error: "Endpoint tidak ditemukan." });
}

function createServer() {
  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      if (!error.statusCode || error.statusCode >= 500) {
        process.stderr.write(`Request error: ${error.message}\n`);
      }
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if ((req.url || "").startsWith("/api/")) {
        json(res, error.statusCode || 500, { error: error.statusCode ? error.message : "Terjadi gangguan server." });
        return;
      }
      sendStatusPage(res, 500, "Situs sedang mengalami gangguan. Pusat bantuan tetap tersedia untuk melaporkan kendala.");
    });
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return server;
}

if (require.main === module) {
  const port = Number.parseInt(process.env.PORT || "3000", 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT harus bernilai 1–65535.");
  const host = process.env.HOST || "127.0.0.1";
  const server = createServer();
  server.on("close", () => {
    discordBot.stopDiscordBot().catch((error) => {
      process.stderr.write(`Discord bot: proses penutupan mengalami gangguan (${error.code || "unknown"}).\n`);
    });
  });
  server.listen(port, host, () => {
    process.stdout.write(`StograStore aktif di http://localhost:${port}\n`);
    discordBot.startDiscordBot({
      token: process.env.DISCORD_BOT_TOKEN,
      guildId: process.env.DISCORD_GUILD_ID,
      alertChannelId: process.env.DISCORD_ALERT_CHANNEL_ID,
      adminUserIds: process.env.DISCORD_ADMIN_USER_IDS,
      adminRoleIds: process.env.DISCORD_ADMIN_ROLE_IDS,
      publicSiteUrl: process.env.PUBLIC_SITE_URL || `http://localhost:${port}`
    }, discordBotServices()).catch((error) => {
      process.stderr.write(`Discord bot: layanan tidak berhasil dimulai (${error.code || error.status || "unknown"}).\n`);
    });
  });
}

module.exports = { createServer };
