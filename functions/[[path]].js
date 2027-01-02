const SESSION_COOKIE = "stogra_session";
const SESSION_TTL = 30 * 60 * 1000;
const CHALLENGE_TTL = 5 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;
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
  socialLinks: { discord: "https://discord.gg/S9HUCpU5T6", tiktok: "", roblox: "" }
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function responseJson(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers
    }
  });
}

function redirect(location) {
  return new Response(null, {
    status: 302,
    headers: { Location: location, "Cache-Control": "no-store" }
  });
}

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  headers.set("Content-Security-Policy", "default-src 'self'; img-src 'self' https://cdn.discordapp.com; connect-src 'self'; style-src 'self'; script-src 'self'; base-uri 'self'; form-action 'self' https://discord.com; frame-ancestors 'none'");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

function newId() {
  return crypto.randomUUID();
}

function randomToken(bytes = 32) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...data)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function hexToBytes(value) {
  if (!/^(?:[a-f\d]{2})+$/i.test(value)) throw new HttpError(400, "Tanda tangan Discord tidak valid.");
  return Uint8Array.from(value.match(/.{2}/g), (part) => Number.parseInt(part, 16));
}

function bytesToHex(data) {
  return [...new Uint8Array(data)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function sha256(value) {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
}

async function sha256Hex(value) {
  return bytesToHex(await sha256(value));
}

function safeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

function parseCookies(request) {
  const cookies = {};
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const separator = part.indexOf("=");
    if (separator > 0) {
      try {
        cookies[part.slice(0, separator).trim()] = decodeURIComponent(part.slice(separator + 1).trim());
      } catch {
        continue;
      }
    }
  }
  return cookies;
}

function cookieHeader(id, maxAge) {
  return `${SESSION_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${maxAge}`;
}

function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  return Boolean(origin && origin === new URL(request.url).origin);
}

function clientAddress(request) {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

async function enforceRateLimit(env, request, key, limit, durationMs) {
  const now = Date.now();
  const digest = await sha256Hex(`${clientAddress(request)}:${key}`);
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN reset_at <= ? THEN 1 ELSE count + 1 END,
       reset_at = CASE WHEN reset_at <= ? THEN ? ELSE reset_at END
     RETURNING count`
  ).bind(digest, now + durationMs, now, now, now + durationMs).first();
  return Number(row?.count || 0) <= limit;
}

async function readBody(request) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_BODY_BYTES) throw new HttpError(413, "Permintaan terlalu besar.");
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) throw new HttpError(413, "Permintaan terlalu besar.");
  try {
    return JSON.parse(text || "{}");
  } catch {
    throw new HttpError(400, "Format JSON tidak valid.");
  }
}

function isObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function normalizeText(value, maxLength) {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/\u0000/g, "").trim();
  return normalized.length > 0 && normalized.length <= maxLength ? normalized : null;
}

function cleanText(value) {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim();
}

function validateContent(input) {
  if (!isObject(input)) return null;
  const heroDescription = normalizeText(input.heroDescription, 300);
  const aboutTitle = normalizeText(input.aboutTitle, 100);
  const aboutDescription = normalizeText(input.aboutDescription, 500);
  const collaborationName = normalizeText(input.collaborationName, 100);
  const collaborationDescription = normalizeText(input.collaborationDescription, 500);
  if (!heroDescription || !aboutTitle || !aboutDescription || !collaborationName || !collaborationDescription ||
      !Array.isArray(input.categories) || input.categories.length !== DEFAULT_CONTENT.categories.length) return null;
  const categories = input.categories.map((category) => {
    const name = normalizeText(category?.name, 35);
    const description = normalizeText(category?.description, 240);
    const footer = normalizeText(category?.footer, 45);
    if (!name || !description || !footer || !/^[\p{L}\p{N} _-]+$/u.test(name)) return null;
    return { name, description, footer };
  });
  if (categories.some((category) => category === null)) return null;
  const links = {
    discord: normalizeText(input.socialLinks?.discord ?? "", 200) ?? "",
    tiktok: normalizeText(input.socialLinks?.tiktok ?? "", 200) ?? "",
    roblox: normalizeText(input.socialLinks?.roblox ?? "", 200) ?? ""
  };
  const validUrl = (value, hosts) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return url.protocol === "https:" && hosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
    } catch {
      return false;
    }
  };
  if (!validUrl(links.discord, ["discord.gg", "discord.com"]) ||
      !validUrl(links.tiktok, ["tiktok.com"]) ||
      !validUrl(links.roblox, ["roblox.com"])) return null;
  return { heroDescription, aboutTitle, aboutDescription, collaborationName, collaborationDescription, categories, socialLinks: links };
}

async function getSetting(env, key, fallback) {
  const row = await env.DB.prepare("SELECT value_json FROM settings WHERE key = ?").bind(key).first();
  return row ? JSON.parse(row.value_json) : fallback;
}

async function putSetting(env, key, value) {
  await env.DB.prepare(
    "INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json"
  ).bind(key, JSON.stringify(value)).run();
}

async function getSystemState(env) {
  return getSetting(env, "system_state", { maintenanceMode: false, changedAt: null, changedBy: null });
}

async function getContent(env) {
  return getSetting(env, "site_content", DEFAULT_CONTENT);
}

async function recordEvent(env, code, severity, title, dedupeKey = "") {
  const now = Date.now();
  if (dedupeKey) {
    const duplicate = await env.DB.prepare(
      "SELECT id FROM security_events WHERE dedupe_key = ? AND dedupe_until > ? LIMIT 1"
    ).bind(dedupeKey, now).first();
    if (duplicate) return;
  }
  const event = { id: newId(), createdAt: new Date(now).toISOString(), code, severity, title };
  await env.DB.prepare(
    "INSERT INTO security_events (id, created_at, severity, code, title, dedupe_key, dedupe_until) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(event.id, event.createdAt, severity, code, title, dedupeKey, dedupeKey ? now + 5 * 60 * 1000 : 0).run();
  await env.DB.prepare(
    "DELETE FROM security_events WHERE id IN (SELECT id FROM security_events ORDER BY created_at DESC LIMIT -1 OFFSET 500)"
  ).run();
}

async function securityStatus(env) {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const result = await env.DB.prepare(
    "SELECT COUNT(*) AS recent, SUM(CASE WHEN severity = 'high' THEN 1 ELSE 0 END) AS severe, SUM(CASE WHEN code = 'admin_login_failed' THEN 1 ELSE 0 END) AS failed FROM security_events WHERE created_at >= ?"
  ).bind(since).first();
  const state = await getSystemState(env);
  const attention = Number(result?.severe || 0) > 0 || Number(result?.failed || 0) >= 3;
  return {
    status: attention ? "attention" : "active",
    maintenanceMode: state.maintenanceMode === true,
    message: state.maintenanceMode
      ? "Mode darurat diaktifkan admin; akses situs publik dibatasi sementara."
      : attention
        ? "Monitor mencatat aktivitas yang perlu ditinjau admin."
        : "Pembatasan login dan pencatatan aktivitas mencurigakan sedang aktif.",
    recentEvents: Number(result?.recent || 0)
  };
}

async function checkRate(env, request, key, limit, periodMs) {
  return enforceRateLimit(env, request, key, limit, periodMs);
}

async function sessionFor(request, env) {
  const id = parseCookies(request)[SESSION_COOKIE];
  if (!id) return null;
  const row = await env.DB.prepare("SELECT data_json, csrf_token, created_at, expires_at FROM sessions WHERE id = ?").bind(id).first();
  const now = Date.now();
  if (!row || row.expires_at <= now) {
    if (row) await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(id).run();
    return null;
  }
  const expiresAt = now + SESSION_TTL;
  await env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE id = ?").bind(expiresAt, id).run();
  return {
    id,
    csrfToken: row.csrf_token,
    createdAt: row.created_at,
    expiresAt,
    data: JSON.parse(row.data_json)
  };
}

async function createSession(env, data) {
  const id = randomToken();
  const csrfToken = randomToken(24);
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO sessions (id, data_json, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(id, JSON.stringify(data), csrfToken, now, now + SESSION_TTL).run();
  return { id, csrfToken, createdAt: now, expiresAt: now + SESSION_TTL, data };
}

async function saveSession(request, env, data) {
  const previous = await sessionFor(request, env);
  if (previous) await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(previous.id).run();
  return createSession(env, data);
}

function withSessionCookie(response, session, maxAge = SESSION_TTL / 1000) {
  const headers = new Headers(response.headers);
  headers.append("Set-Cookie", cookieHeader(session.id, maxAge));
  return new Response(response.body, { status: response.status, headers });
}

async function clearSession(env, id) {
  await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(id).run();
}

async function requireAdmin(request, env, csrf = false) {
  const session = await sessionFor(request, env);
  if (!session?.data.admin) {
    await recordEvent(env, "unauthorized_admin_access", "warning", "Percobaan membuka panel admin tanpa sesi.");
    throw new HttpError(401, "Silakan login sebagai admin.");
  }
  if (csrf && (!sameOrigin(request) || request.headers.get("X-CSRF-Token") !== session.csrfToken)) {
    await recordEvent(env, "csrf_origin_rejected", "high", "Permintaan perubahan data gagal pemeriksaan CSRF/origin.");
    throw new HttpError(403, "Permintaan tidak lolos pemeriksaan keamanan.");
  }
  return session;
}

async function requireDiscordUser(request, env, csrf = false) {
  const session = await sessionFor(request, env);
  if (!session?.data.discordUser) throw new HttpError(401, "Silakan masuk menggunakan Discord untuk membuka profil.");
  if (csrf && (!sameOrigin(request) || request.headers.get("X-CSRF-Token") !== session.csrfToken)) {
    await recordEvent(env, "csrf_origin_rejected", "high", "Permintaan perubahan profil gagal pemeriksaan CSRF/origin.");
    throw new HttpError(403, "Permintaan tidak lolos pemeriksaan keamanan.");
  }
  return session;
}

function configuredBootstrap(env) {
  const username = env.ADMIN_USERNAME || "";
  const authEmail = env.ADMIN_AUTH_EMAIL || "";
  const authUserId = env.ADMIN_AUTH_USER_ID || "";
  const discordUserId = env.ADMIN_DISCORD_USER_ID || "";
  const validAuthUserId = /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(authUserId);
  return username && /^[^\s@]+@stograstore\.invalid$/i.test(authEmail) && validAuthUserId &&
      /^\d{17,20}$/.test(discordUserId)
    ? { id: "bootstrap", username, authEmail, authUserId, discordUserId, source: "server-setup", createdAt: null, managed: false }
    : null;
}

function supabaseBaseUrl(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  try {
    const url = new URL(env.SUPABASE_URL);
    return url.protocol === "https:" && !url.username && !url.password ? url.origin : null;
  } catch {
    return null;
  }
}

async function supabaseRequest(env, endpoint, options = {}, admin = false) {
  const baseUrl = supabaseBaseUrl(env);
  if (!baseUrl) throw new HttpError(503, "Autentikasi admin belum dikonfigurasi. Periksa pengaturan Supabase.");
  const key = admin ? env.SUPABASE_SERVICE_ROLE_KEY : env.SUPABASE_ANON_KEY;
  return fetch(`${baseUrl}${endpoint}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(8000)
  });
}

async function verifySupabasePassword(env, account, password) {
  let response;
  try {
    response = await supabaseRequest(env, "/auth/v1/token?grant_type=password", {
      method: "POST",
      body: JSON.stringify({ email: account.authEmail, password })
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.error("Supabase sign-in request failed:", error instanceof Error ? error.message : "unknown error");
    throw new HttpError(503, "Layanan autentikasi belum dapat dihubungi. Coba kembali nanti.");
  }
  if ([400, 401, 422].includes(response.status)) return false;
  if (!response.ok) {
    console.error("Supabase sign-in returned HTTP", response.status);
    throw new HttpError(503, "Layanan autentikasi sedang mengalami gangguan.");
  }
  const result = await response.json();
  return result.user?.id === account.authUserId;
}

async function createSupabaseUser(env, email, password, username) {
  let response;
  try {
    response = await supabaseRequest(env, "/auth/v1/admin/users", {
      method: "POST",
      body: JSON.stringify({
        email,
        password,
        email_confirm: true,
        user_metadata: { stogra_admin_username: username }
      })
    }, true);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.error("Supabase user creation failed:", error instanceof Error ? error.message : "unknown error");
    throw new HttpError(503, "Akun belum dapat dibuat pada layanan autentikasi.");
  }
  if (response.status === 422 || response.status === 409) throw new HttpError(409, "Akun autentikasi tersebut sudah ada. Hubungi pemilik situs.");
  if (!response.ok) {
    console.error("Supabase user creation returned HTTP", response.status);
    throw new HttpError(503, "Akun belum dapat dibuat pada layanan autentikasi.");
  }
  const result = await response.json();
  if (!/^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(result.id || "")) {
    throw new HttpError(503, "Layanan autentikasi memberikan respons akun yang tidak valid.");
  }
  return result.id;
}

async function updateSupabasePassword(env, authUserId, password) {
  let response;
  try {
    response = await supabaseRequest(env, `/auth/v1/admin/users/${encodeURIComponent(authUserId)}`, {
      method: "PUT",
      body: JSON.stringify({ password })
    }, true);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.error("Supabase password update failed:", error instanceof Error ? error.message : "unknown error");
    throw new HttpError(503, "Sandi belum dapat diperbarui pada layanan autentikasi.");
  }
  if (!response.ok) {
    console.error("Supabase password update returned HTTP", response.status);
    throw new HttpError(503, "Sandi belum dapat diperbarui pada layanan autentikasi.");
  }
}

async function deleteSupabaseUser(env, authUserId) {
  let response;
  try {
    response = await supabaseRequest(env, `/auth/v1/admin/users/${encodeURIComponent(authUserId)}`, {
      method: "DELETE"
    }, true);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.error("Supabase user deletion failed:", error instanceof Error ? error.message : "unknown error");
    throw new HttpError(503, "Akun belum dapat dihapus dari layanan autentikasi.");
  }
  if (!response.ok && response.status !== 404) {
    console.error("Supabase user deletion returned HTTP", response.status);
    throw new HttpError(503, "Akun belum dapat dihapus dari layanan autentikasi.");
  }
}

async function listAdminAccounts(env) {
  const bootstrap = configuredBootstrap(env);
  const result = await env.DB.prepare(
    "SELECT id, username, auth_user_id, auth_email, discord_user_id, created_at FROM admin_accounts WHERE disabled = 0 ORDER BY created_at"
  ).all();
  const managed = (result.results || []).map((row) => ({
    id: row.id, username: row.username, authUserId: row.auth_user_id, authEmail: row.auth_email, discordUserId: row.discord_user_id,
    createdAt: row.created_at, source: "panel", managed: true
  }));
  return [...(bootstrap ? [bootstrap] : []), ...managed];
}

async function findAdminAccount(env, username) {
  const bootstrap = configuredBootstrap(env);
  if (bootstrap && username.toLowerCase() === bootstrap.username.toLowerCase()) return bootstrap;
  const row = await env.DB.prepare(
    "SELECT id, username, auth_user_id, auth_email, discord_user_id, created_at FROM admin_accounts WHERE username_key = ? AND disabled = 0"
  ).bind(username.toLowerCase()).first();
  if (!row) return null;
  return {
    id: row.id, username: row.username, authUserId: row.auth_user_id, authEmail: row.auth_email,
    discordUserId: row.discord_user_id, createdAt: row.created_at, managed: true
  };
}

function apiConfig(env) {
  return {
    discord: {
      guildId: env.DISCORD_GUILD_ID || "",
      serverIcon: env.DISCORD_SERVER_ICON_URL || "",
      serverBanner: env.DISCORD_SERVER_BANNER_URL || "",
      inviteUrl: env.DISCORD_INVITE_URL || "",
      oauthConfigured: Boolean(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET && env.DISCORD_REDIRECT_URI)
    },
    auth: { passwordProvider: "supabase", configured: Boolean(supabaseBaseUrl(env)) }
  };
}

async function notifyDiscord(env, channelId, content) {
  if (!env.DISCORD_BOT_TOKEN || !channelId) return false;
  const response = await fetch(`https://discord.com/api/v10/channels/${encodeURIComponent(channelId)}/messages`, {
    method: "POST",
    headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ content, allowed_mentions: { parse: [] } })
  });
  if (!response.ok) throw new Error(`Discord API merespons ${response.status}.`);
  return true;
}

async function sendVerificationCode(env, discordUserId, code) {
  if (!env.DISCORD_BOT_TOKEN || !/^\d{17,20}$/.test(discordUserId)) return false;
  const channelResponse = await fetch("https://discord.com/api/v10/users/@me/channels", {
    method: "POST",
    headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ recipient_id: discordUserId })
  });
  if (!channelResponse.ok) throw new Error(`Discord DM channel returned ${channelResponse.status}.`);
  const channel = await channelResponse.json();
  const messageResponse = await fetch(`https://discord.com/api/v10/channels/${encodeURIComponent(channel.id)}/messages`, {
    method: "POST",
    headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      content: `**Kode verifikasi akun admin StograStore**\nKode: \`${code}\`\nMasukkan kode ini hanya pada panel admin StograStore. Kode berlaku 5 menit. Jangan bagikan kepada siapa pun.`,
      allowed_mentions: { parse: [] }
    })
  });
  if (!messageResponse.ok) throw new Error(`Discord DM returned ${messageResponse.status}.`);
  return true;
}

async function makeChallenge(env, id, data) {
  const expiresAt = Date.now() + CHALLENGE_TTL;
  await env.DB.prepare(
    "INSERT INTO challenges (id, data_json, attempts_remaining, expires_at) VALUES (?, ?, 5, ?)"
  ).bind(id, JSON.stringify(data), expiresAt).run();
}

async function challengeFrom(env, id) {
  return env.DB.prepare(
    "SELECT data_json, attempts_remaining, expires_at FROM challenges WHERE id = ?"
  ).bind(id).first();
}

async function verifyChallengeCode(env, request, challengeId, code, mode, ownerSessionId = "") {
  const row = await challengeFrom(env, challengeId);
  if (!row || row.expires_at <= Date.now()) {
    await env.DB.prepare("DELETE FROM challenges WHERE id = ?").bind(challengeId).run();
    throw new HttpError(410, "Kode verifikasi sudah kedaluwarsa. Silakan mulai kembali.");
  }
  const data = JSON.parse(row.data_json);
  if (data.mode !== mode || (ownerSessionId && data.creatorSessionId !== ownerSessionId)) {
    throw new HttpError(410, "Kode verifikasi sudah kedaluwarsa atau sesi pembuat akun telah berakhir.");
  }
  const submitted = await sha256Hex(`${challengeId}:${code}`);
  if (!safeEqual(submitted, data.codeHash)) {
    await env.DB.prepare("UPDATE challenges SET attempts_remaining = attempts_remaining - 1 WHERE id = ?").bind(challengeId).run();
    if (row.attempts_remaining <= 1) await env.DB.prepare("DELETE FROM challenges WHERE id = ?").bind(challengeId).run();
    throw new HttpError(400, row.attempts_remaining <= 1
      ? "Batas percobaan kode tercapai. Silakan mulai kembali."
      : `Kode verifikasi salah. Sisa percobaan: ${row.attempts_remaining - 1}.`);
  }
  const claimed = await env.DB.prepare(
    "DELETE FROM challenges WHERE id = ? AND expires_at > ? RETURNING data_json"
  ).bind(challengeId, Date.now()).first();
  if (!claimed) throw new HttpError(409, "Kode verifikasi sedang diproses. Silakan coba kembali.");
  return JSON.parse(claimed.data_json);
}

async function createReport(env, category, rawMessage, source = "web") {
  const allowed = new Set(["broken-code", "website-down", "other"]);
  const message = typeof rawMessage === "string" ? cleanText(rawMessage).slice(0, 2000) : "";
  if (!allowed.has(category) || message.length < 10) {
    throw new HttpError(400, "Pilih kategori dan jelaskan kendala minimal 10 karakter.");
  }
  const report = {
    id: newId(), createdAt: new Date().toISOString(), category, message,
    source: source === "discord" ? "discord" : "web", status: "baru"
  };
  await env.DB.prepare("INSERT INTO reports (id, created_at, record_json) VALUES (?, ?, ?)")
    .bind(report.id, report.createdAt, JSON.stringify(report)).run();
  return report;
}

async function getReports(env, limit = 500) {
  const result = await env.DB.prepare(
    "SELECT record_json FROM reports ORDER BY created_at DESC LIMIT ?"
  ).bind(limit).all();
  return (result.results || []).map((row) => JSON.parse(row.record_json));
}

async function updateReport(env, id, changes, updatedBy) {
  const row = await env.DB.prepare("SELECT record_json FROM reports WHERE id = ?").bind(id).first();
  if (!row) throw new HttpError(404, "Laporan tidak ditemukan.");
  const report = JSON.parse(row.record_json);
  if (changes.status !== undefined) {
    if (!["baru", "ditangani", "ditutup"].includes(changes.status)) throw new HttpError(400, "Status laporan tidak valid.");
    report.status = changes.status;
  }
  if (changes.assignee !== undefined) {
    if (changes.assignee !== "" && !normalizeText(changes.assignee, 40)) throw new HttpError(400, "Nama petugas laporan tidak valid.");
    report.assignee = changes.assignee === "" ? "" : normalizeText(changes.assignee, 40);
  }
  if (changes.note !== undefined) {
    if (typeof changes.note !== "string" || changes.note.length > 1000) throw new HttpError(400, "Catatan laporan maksimal 1000 karakter.");
    report.note = cleanText(changes.note);
  }
  if (changes.status === undefined && changes.assignee === undefined && changes.note === undefined) {
    throw new HttpError(400, "Tidak ada perubahan laporan yang dikirim.");
  }
  report.updatedAt = new Date().toISOString();
  report.updatedBy = updatedBy || "admin";
  await env.DB.prepare("UPDATE reports SET record_json = ? WHERE id = ?").bind(JSON.stringify(report), id).run();
  return report;
}

async function setMaintenance(env, enabled, changedBy) {
  if (typeof enabled !== "boolean") throw new HttpError(400, "Status mode darurat tidak valid.");
  const state = { maintenanceMode: enabled, changedAt: new Date().toISOString(), changedBy: changedBy || "admin" };
  await putSetting(env, "system_state", state);
  await recordEvent(env, enabled ? "maintenance_enabled" : "maintenance_disabled", enabled ? "warning" : "info",
    enabled ? "Mode darurat diaktifkan admin." : "Mode darurat dinonaktifkan admin.");
  return state;
}

async function widgetData(env) {
  if (!env.DISCORD_GUILD_ID) return { enabled: false, message: "ID server Discord belum dikonfigurasi." };
  let response;
  try {
    response = await fetch(`https://discord.com/api/guilds/${encodeURIComponent(env.DISCORD_GUILD_ID)}/widget.json`, {
      signal: AbortSignal.timeout(4000)
    });
  } catch (error) {
    console.error("Discord widget request failed:", error instanceof Error ? error.message : "unknown error");
    return { enabled: false, message: "Widget server Discord tidak tersedia.", inviteUrl: env.DISCORD_INVITE_URL || "" };
  }
  if (!response.ok) return { enabled: false, message: "Widget server Discord tidak tersedia.", inviteUrl: env.DISCORD_INVITE_URL || "" };
  const widget = await response.json();
  return {
    enabled: true,
    name: widget.name,
    presenceCount: Number.isInteger(widget.presence_count) ? widget.presence_count : null,
    inviteUrl: env.DISCORD_INVITE_URL || widget.instant_invite || "",
    channels: Array.isArray(widget.channels) ? widget.channels.slice(0, 5).map((channel) => channel.name) : []
  };
}

function bootstrapAccountProblem(env) {
  if (env.ADMIN_USERNAME || env.ADMIN_AUTH_USER_ID || env.ADMIN_DISCORD_USER_ID) {
    return "Pengaturan akses admin perlu diperbarui. Jalankan petunjuk setup Cloudflare.";
  }
  return "Akses panel admin belum diaktifkan. Silakan hubungi pengelola StograStore.";
}

function securityHeadersForDiscordResponse(payload) {
  return new Response(JSON.stringify(payload), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

function errorResponse(error) {
  if (error instanceof HttpError) return responseJson({ error: error.message }, error.status);
  console.error("Cloudflare request failed:", error instanceof Error ? error.message : "unknown error");
  return responseJson({ error: "Terjadi gangguan layanan. Silakan coba kembali nanti." }, 500);
}

async function getActiveDiscordUsers(env) {
  const now = Date.now();
  const result = await env.DB.prepare(
    "SELECT data_json, created_at, expires_at FROM sessions WHERE expires_at > ?"
  ).bind(now).all();
  return (result.results || []).flatMap((row) => {
    const data = JSON.parse(row.data_json);
    if (!data.discordUser) return [];
    return [{
      id: data.discordUser.id,
      username: data.discordUser.username,
      createdAt: new Date(row.created_at).toISOString(),
      expiresAt: new Date(row.expires_at).toISOString()
    }];
  }).sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
}

async function saveContent(env, rawContent) {
  const content = validateContent(rawContent);
  if (!content) throw new HttpError(400, "Data tidak valid. Periksa isian, jumlah kategori, dan URL HTTPS.");
  await putSetting(env, "site_content", content);
  return content;
}

async function updateContentField(env, field, value) {
  const allowed = new Set(["heroDescription", "aboutTitle", "aboutDescription", "collaborationName", "collaborationDescription"]);
  const current = await getContent(env);
  const maxLength = field === "heroDescription" ? 300 :
    field === "aboutTitle" || field === "collaborationName" ? 100 : 500;
  if (!allowed.has(field) || !normalizeText(value, maxLength)) throw new HttpError(400, "Bagian atau isi konten tidak valid.");
  const validated = validateContent({ ...current, [field]: value });
  if (!validated) throw new HttpError(400, "Konten tidak lolos pemeriksaan. Periksa isian sebelum mencoba lagi.");
  await putSetting(env, "site_content", validated);
  return validated;
}

async function startOAuth(request, env) {
  if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET || !env.DISCORD_REDIRECT_URI) {
    return redirect("/status.html?issue=discord-setup");
  }
  const state = randomToken();
  const current = await sessionFor(request, env);
  const adminContext = current?.data.admin ? {
    admin: true,
    adminUserId: current.data.adminUserId,
    adminUsername: current.data.adminUsername
  } : {};
  await env.DB.prepare("INSERT INTO oauth_states (state, expires_at, data_json) VALUES (?, ?, ?)")
    .bind(state, Date.now() + 10 * 60 * 1000, JSON.stringify(adminContext)).run();
  const authorize = new URL("https://discord.com/oauth2/authorize");
  authorize.search = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID,
    redirect_uri: env.DISCORD_REDIRECT_URI,
    response_type: "code",
    scope: "identify",
    state
  }).toString();
  return redirect(authorize.toString());
}

async function finishOAuth(request, env, url) {
  const state = url.searchParams.get("state") || "";
  const stateRow = await env.DB.prepare("DELETE FROM oauth_states WHERE state = ? AND expires_at > ? RETURNING data_json")
    .bind(state, Date.now()).first();
  const code = url.searchParams.get("code") || "";
  if (!stateRow || !code) return redirect("/status.html?issue=discord-auth");
  try {
    const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.DISCORD_CLIENT_ID,
        client_secret: env.DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: env.DISCORD_REDIRECT_URI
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
    if (typeof user.id !== "string" || !/^\d{17,20}$/.test(user.id)) throw new Error("Discord profile ID invalid.");
    const avatarHash = typeof user.avatar === "string" && /^(?:a_)?[a-f\d]{32}$/i.test(user.avatar) ? user.avatar : "";
    const avatarUrl = avatarHash
      ? `https://cdn.discordapp.com/avatars/${user.id}/${avatarHash}.${avatarHash.startsWith("a_") ? "gif" : "png"}?size=256`
      : "";
    const context = JSON.parse(stateRow.data_json);
    const session = await saveSession(request, env, {
      ...context,
      discordUser: {
        id: user.id,
        username: String(user.global_name || user.username || "Discord User").slice(0, 100),
        avatarUrl
      }
    });
    return withSessionCookie(redirect(context.admin ? "/admin.html?discord=connected" : "/profil.html?discord=connected"), session);
  } catch (error) {
    console.error("Discord OAuth failed:", error instanceof Error ? error.message : "unknown error");
    return redirect("/status.html?issue=discord-auth");
  }
}

async function handleAdminAccountRoutes(request, env, url, method) {
  const accountMatch = url.pathname.match(/^\/api\/admin\/accounts\/([0-9a-f-]+)$/i);
  if (method === "GET" && url.pathname === "/api/admin/accounts") {
    await requireAdmin(request, env);
    const accounts = await listAdminAccounts(env);
    return responseJson(accounts.map(({ id, username, discordUserId, createdAt, source, managed }) => ({
      id, username, discordHint: discordUserId ? `••••${discordUserId.slice(-4)}` : "",
      createdAt, source, managed
    })));
  }
  if (method === "POST" && url.pathname === "/api/admin/accounts") {
    const current = await requireAdmin(request, env, true);
    const body = await readBody(request);
    if (!isObject(body)) throw new HttpError(400, "Data akun admin tidak valid.");
    const username = normalizeText(body.username, 40);
    const password = typeof body.password === "string" ? body.password : "";
    const discordUserId = typeof body.discordUserId === "string" ? body.discordUserId.trim() : "";
    if (!username || !/^[a-zA-Z0-9._-]{3,40}$/.test(username) || password.length < 14 ||
        password.length > 256 || !/^\d{17,20}$/.test(discordUserId)) {
      throw new HttpError(400, "Nama akun, sandi minimal 14 karakter, atau Discord ID tidak valid.");
    }
    if (!await checkRate(env, request, `account-create:${current.id}`, 3, 60 * 60 * 1000)) {
      throw new HttpError(429, "Batas pembuatan akun tercapai. Coba lagi nanti.");
    }
    const accounts = await listAdminAccounts(env);
    if (accounts.some((account) => account.username.toLowerCase() === username.toLowerCase() ||
        account.discordUserId === discordUserId)) throw new HttpError(409, "Nama admin atau Discord ID tersebut sudah digunakan.");
    if (!supabaseBaseUrl(env)) throw new HttpError(503, "Autentikasi belum dikonfigurasi. Periksa pengaturan Supabase.");
    const authEmail = `admin-${newId()}@stograstore.invalid`;
    const authUserId = await createSupabaseUser(env, authEmail, password, username);
    const challengeId = newId();
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 900000 + 100000);
    try {
      await makeChallenge(env, challengeId, {
        mode: "create", username, authUserId, authEmail, creatorSessionId: current.id, discordUserId,
        codeHash: await sha256Hex(`${challengeId}:${code}`)
      });
      if (!await sendVerificationCode(env, discordUserId, code)) throw new Error("Bot Discord belum dikonfigurasi.");
    } catch (error) {
      await env.DB.prepare("DELETE FROM challenges WHERE id = ?").bind(challengeId).run();
      try {
        await deleteSupabaseUser(env, authUserId);
      } catch (cleanupError) {
        console.error("Pending Supabase admin cleanup failed:", cleanupError instanceof Error ? cleanupError.message : "unknown error");
      }
      console.error("Discord verification DM failed:", error instanceof Error ? error.message : "unknown error");
      throw new HttpError(503, "DM Discord tidak berhasil dikirim. Pastikan ID benar dan penerima mengizinkan DM.");
    }
    return responseJson({ challengeId, expiresInSeconds: 300, discordHint: `••••${discordUserId.slice(-4)}` }, 202);
  }
  if (method === "POST" && url.pathname === "/api/admin/accounts/verify") {
    const current = await requireAdmin(request, env, true);
    const body = await readBody(request);
    if (!isObject(body) || typeof body.challengeId !== "string" || typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) {
      throw new HttpError(400, "Kode verifikasi tidak valid.");
    }
    const challenge = await verifyChallengeCode(env, request, body.challengeId, body.code, "create", current.id);
    const id = newId();
    const createdAt = new Date().toISOString();
    try {
      await env.DB.prepare(
        "INSERT INTO admin_accounts (id, username, username_key, auth_user_id, auth_email, discord_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      ).bind(id, challenge.username, challenge.username.toLowerCase(), challenge.authUserId, challenge.authEmail, challenge.discordUserId, createdAt).run();
    } catch (error) {
      try {
        await deleteSupabaseUser(env, challenge.authUserId);
      } catch (cleanupError) {
        console.error("Unlinked Supabase admin cleanup failed:", cleanupError instanceof Error ? cleanupError.message : "unknown error");
      }
      if (String(error).includes("UNIQUE")) throw new HttpError(409, "Nama akun sudah digunakan. Mulai kembali dengan nama lain.");
      throw error;
    }
    await recordEvent(env, "admin_account_created", "warning", "Akun admin baru ditambahkan setelah verifikasi Discord.");
    return responseJson({ account: { id, username: challenge.username, createdAt, managed: true } }, 201);
  }
  if (method === "POST" && url.pathname === "/api/admin/accounts/cancel") {
    const current = await requireAdmin(request, env, true);
    const body = await readBody(request);
    if (isObject(body) && typeof body.challengeId === "string") {
      const row = await challengeFrom(env, body.challengeId);
      if (row && JSON.parse(row.data_json).creatorSessionId === current.id) {
        const challenge = JSON.parse(row.data_json);
        await env.DB.prepare("DELETE FROM challenges WHERE id = ?").bind(body.challengeId).run();
        if (challenge.authUserId) await deleteSupabaseUser(env, challenge.authUserId);
      }
    }
    return responseJson({ cancelled: true });
  }
  if (accountMatch && method === "PATCH") {
    const current = await requireAdmin(request, env, true);
    const body = await readBody(request);
    const password = typeof body?.password === "string" ? body.password : "";
    if (!isObject(body) || password.length < 14 || password.length > 256) {
      throw new HttpError(400, "Sandi baru harus terdiri dari 14–256 karakter.");
    }
    const account = await env.DB.prepare(
      "SELECT auth_user_id FROM admin_accounts WHERE id = ? AND disabled = 0"
    ).bind(accountMatch[1]).first();
    if (!account) throw new HttpError(404, "Akun admin yang dipilih tidak ditemukan atau dikelola dari konfigurasi server.");
    await updateSupabasePassword(env, account.auth_user_id, password);
    const sessions = await env.DB.prepare("SELECT id, data_json FROM sessions").all();
    for (const session of sessions.results || []) {
      const data = JSON.parse(session.data_json);
      if (data.adminUserId === accountMatch[1] && session.id !== current.id) {
        await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(session.id).run();
      }
    }
    await recordEvent(env, "admin_password_reset", "warning", "Sandi akun admin diperbarui.");
    return responseJson({ updated: true });
  }
  if (accountMatch && method === "DELETE") {
    const current = await requireAdmin(request, env, true);
    if (current.data.adminUserId === accountMatch[1]) throw new HttpError(400, "Anda tidak dapat menghapus akun yang sedang digunakan.");
    const accounts = await listAdminAccounts(env);
    if (!accounts.some((account) => account.managed && account.id === accountMatch[1])) {
      throw new HttpError(404, "Akun admin yang dipilih tidak ditemukan atau dikelola dari konfigurasi server.");
    }
    if (accounts.length <= 1) throw new HttpError(400, "Akun admin terakhir tidak dapat dihapus.");
    const account = await env.DB.prepare("SELECT auth_user_id FROM admin_accounts WHERE id = ?").bind(accountMatch[1]).first();
    if (!account) throw new HttpError(404, "Akun admin yang dipilih tidak ditemukan.");
    await deleteSupabaseUser(env, account.auth_user_id);
    await env.DB.prepare("DELETE FROM admin_accounts WHERE id = ?").bind(accountMatch[1]).run();
    const sessions = await env.DB.prepare("SELECT id, data_json FROM sessions").all();
    for (const session of sessions.results || []) {
      if (JSON.parse(session.data_json).adminUserId === accountMatch[1]) {
        await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(session.id).run();
      }
    }
    await recordEvent(env, "admin_account_removed", "warning", "Akun admin dihapus.");
    return responseJson({ deleted: true });
  }
  return null;
}

async function handleApi(request, env, url, method) {
  const state = await getSystemState(env);
  if (state.maintenanceMode && !url.pathname.startsWith("/api/admin/") &&
      !(method === "POST" && url.pathname === "/api/reports") &&
      !["/api/health", "/api/security/status", "/api/public-config", "/api/session",
        "/api/discord/widget", "/api/discord/status", "/api/discord/interactions"].includes(url.pathname)) {
    throw new HttpError(503, "Mode darurat aktif. Fitur ini sementara tidak tersedia.");
  }

  if (method === "GET" && url.pathname === "/api/health") {
    return responseJson({
      status: state.maintenanceMode ? "maintenance" : "ok",
      maintenanceMode: state.maintenanceMode === true,
      secureContext: url.protocol === "https:" || ["localhost", "127.0.0.1"].includes(url.hostname)
    });
  }
  if (method === "GET" && url.pathname === "/api/discord/status") {
    const configured = Boolean(env.DISCORD_APPLICATION_ID && env.DISCORD_PUBLIC_KEY && env.DISCORD_BOT_TOKEN);
    return responseJson({
      bot: {
        configured,
        connected: false,
        commandsRegistered: Boolean(configured && env.DISCORD_GUILD_ID),
        readyAt: null,
        alertsConfigured: Boolean(env.DISCORD_ALERT_CHANNEL_ID),
        adminAllowlistConfigured: Boolean(env.DISCORD_ADMIN_USER_IDS || env.DISCORD_ADMIN_ROLE_IDS),
        lastError: "",
        mode: "interactions"
      },
      website: {
        status: state.maintenanceMode ? "maintenance" : "ok",
        maintenanceMode: state.maintenanceMode === true,
        securityStatus: (await securityStatus(env)).status
      }
    });
  }
  if (method === "GET" && url.pathname === "/api/security/status") return responseJson(await securityStatus(env));
  if (method === "GET" && url.pathname === "/api/content") return responseJson(await getContent(env));
  if (method === "GET" && url.pathname === "/api/public-config") return responseJson(apiConfig(env));
  if (method === "GET" && url.pathname === "/api/session") {
    const session = await sessionFor(request, env);
    return responseJson({ discordUser: session?.data.discordUser || null });
  }
  if (method === "GET" && url.pathname === "/api/profile") {
    const session = await requireDiscordUser(request, env);
    const user = session.data.discordUser;
    const row = await env.DB.prepare("SELECT bio FROM profiles WHERE discord_user_id = ?").bind(user.id).first();
    return responseJson({
      user: { id: user.id, username: user.username, avatarUrl: user.avatarUrl || "" },
      bio: row?.bio || "",
      csrfToken: session.csrfToken
    });
  }
  if (method === "PUT" && url.pathname === "/api/profile") {
    const session = await requireDiscordUser(request, env, true);
    const body = await readBody(request);
    if (!isObject(body) || typeof body.bio !== "string") throw new HttpError(400, "Isi bio profil tidak valid.");
    const bio = body.bio.replace(/[\u0000-\u001f\u007f]/g, "").trim();
    if (bio.length > 280) throw new HttpError(400, "Bio maksimal 280 karakter.");
    await env.DB.prepare(
      "INSERT INTO profiles (discord_user_id, bio, updated_at) VALUES (?, ?, ?) ON CONFLICT(discord_user_id) DO UPDATE SET bio = excluded.bio, updated_at = excluded.updated_at"
    ).bind(session.data.discordUser.id, bio, new Date().toISOString()).run();
    return responseJson({ saved: true, bio });
  }
  if (method === "POST" && url.pathname === "/api/session/logout") {
    const session = await requireDiscordUser(request, env, true);
    await clearSession(env, session.id);
    return responseJson({ authenticated: false }, 200, { "Set-Cookie": cookieHeader("", 0) });
  }
  if (method === "GET" && url.pathname === "/api/discord/widget") {
    return responseJson(await widgetData(env));
  }
  if (method === "POST" && url.pathname === "/api/reports") {
    if (!sameOrigin(request)) throw new HttpError(403, "Asal permintaan tidak valid.");
    if (!await checkRate(env, request, "reports", 4, 60 * 60 * 1000)) {
      await recordEvent(env, "report_rate_limited", "warning", "Pembatasan kiriman laporan dipicu.");
      throw new HttpError(429, "Batas laporan tercapai. Coba lagi nanti.");
    }
    const body = await readBody(request);
    if (!isObject(body)) throw new HttpError(400, "Format laporan tidak valid.");
    const report = await createReport(env, body.category, body.message);
    let notified = false;
    try {
      notified = await notifyDiscord(env, env.DISCORD_ALERT_CHANNEL_ID, [
        "📨 **Laporan bantuan baru — StograStore**",
        `Kategori: ${report.category}`,
        `ID: \`${report.id}\``,
        "Asal: formulir website",
        report.message.slice(0, 1200)
      ].join("\n"));
    } catch (error) {
      await recordEvent(env, "discord_report_notification_failed", "warning", "Bot tidak berhasil meneruskan laporan baru ke channel privat.");
      console.error("Discord report notification failed:", error instanceof Error ? error.message : "unknown error");
    }
    return responseJson({
      accepted: true,
      message: notified
        ? "Laporan tersimpan di website dan tim admin sudah diberi tahu melalui Discord."
        : "Laporan terkirim dan tersimpan untuk ditinjau admin. Jangan sertakan sandi, token, atau kode verifikasi."
    }, 201);
  }
  if (method === "POST" && url.pathname === "/api/admin/login") {
    if (!sameOrigin(request)) throw new HttpError(403, "Asal permintaan tidak valid.");
    if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
      throw new HttpError(426, "Login admin hanya diizinkan melalui koneksi HTTPS.");
    }
    if (!await checkRate(env, request, "admin-login", 5, 15 * 60 * 1000)) {
      await recordEvent(env, "admin_login_throttled", "high", "Percobaan login admin berulang dibatasi.");
      throw new HttpError(429, "Terlalu banyak percobaan login. Tunggu 15 menit.");
    }
    const accounts = await listAdminAccounts(env);
    if (accounts.length === 0) throw new HttpError(503, bootstrapAccountProblem(env));
    const body = await readBody(request);
    if (!isObject(body)) throw new HttpError(400, "Data login tidak valid.");
    const username = typeof body.username === "string" ? body.username : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!password || password.length > 256) throw new HttpError(400, "Sandi belum diisi atau melebihi batas yang diizinkan.");
    const account = await findAdminAccount(env, username);
    if (!account) {
      await recordEvent(env, "admin_login_failed", "warning", "Satu percobaan login admin gagal.");
      throw new HttpError(401, "Nama admin atau sandi salah.");
    }
    if (!await verifySupabasePassword(env, account, password)) {
      await recordEvent(env, "admin_login_failed", "warning", "Satu percobaan login admin gagal.");
      throw new HttpError(401, "Nama admin atau sandi salah.");
    }
    if (!/^\d{17,20}$/.test(account.discordUserId || "")) {
      throw new HttpError(503, "Akun ini belum terhubung ke ID Discord untuk verifikasi. Hubungi pemilik server.");
    }
    if (!await checkRate(env, request, "admin-login-code", 3, 15 * 60 * 1000)) {
      throw new HttpError(429, "Batas pengiriman kode login tercapai. Coba kembali nanti.");
    }
    const challengeId = newId();
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 900000 + 100000);
    await makeChallenge(env, challengeId, {
      mode: "login", username: account.username, adminUserId: account.id,
      discordUserId: account.discordUserId, codeHash: await sha256Hex(`${challengeId}:${code}`)
    });
    try {
      if (!await sendVerificationCode(env, account.discordUserId, code)) throw new Error("Bot Discord belum dikonfigurasi.");
    } catch (error) {
      await env.DB.prepare("DELETE FROM challenges WHERE id = ?").bind(challengeId).run();
      console.error("Discord login verification DM failed:", error instanceof Error ? error.message : "unknown error");
      throw new HttpError(503, "Kode login tidak berhasil dikirim melalui DM Discord. Periksa pengaturan DM akun Anda.");
    }
    return responseJson({
      verificationRequired: true, challengeId, expiresInSeconds: 300,
      discordHint: `••••${account.discordUserId.slice(-4)}`
    }, 202);
  }
  if (method === "POST" && url.pathname === "/api/admin/login/verify") {
    if (!sameOrigin(request)) throw new HttpError(403, "Asal permintaan tidak valid.");
    const body = await readBody(request);
    if (!isObject(body) || typeof body.challengeId !== "string" || typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) {
      throw new HttpError(400, "Kode verifikasi tidak valid.");
    }
    if (!await checkRate(env, request, "admin-login-verify", 10, 15 * 60 * 1000)) {
      throw new HttpError(429, "Terlalu banyak percobaan kode. Coba kembali nanti.");
    }
    const challenge = await verifyChallengeCode(env, request, body.challengeId, body.code, "login");
    const session = await createSession(env, {
      admin: true, adminUserId: challenge.adminUserId, adminUsername: challenge.username
    });
    return withSessionCookie(responseJson({ authenticated: true, csrfToken: session.csrfToken }), session);
  }
  if (method === "POST" && url.pathname === "/api/admin/login/cancel") {
    if (!sameOrigin(request)) throw new HttpError(403, "Asal permintaan tidak valid.");
    const body = await readBody(request);
    if (isObject(body) && typeof body.challengeId === "string") {
      const row = await challengeFrom(env, body.challengeId);
      if (row && JSON.parse(row.data_json).mode === "login") {
        await env.DB.prepare("DELETE FROM challenges WHERE id = ?").bind(body.challengeId).run();
      }
    }
    return responseJson({ cancelled: true });
  }
  if (method === "GET" && url.pathname === "/api/admin/session") {
    const session = await sessionFor(request, env);
    return responseJson({
      authenticated: Boolean(session?.data.admin),
      csrfToken: session?.data.admin ? session.csrfToken : "",
      adminUsername: session?.data.admin ? session.data.adminUsername : "",
      discordUser: session?.data.discordUser || null
    });
  }
  if (method === "POST" && url.pathname === "/api/admin/logout") {
    const session = await requireAdmin(request, env, true);
    await clearSession(env, session.id);
    return responseJson({ authenticated: false }, 200, { "Set-Cookie": cookieHeader("", 0) });
  }
  if (method === "GET" && url.pathname === "/api/admin/system-state") {
    await requireAdmin(request, env);
    return responseJson(state);
  }
  if (method === "PUT" && url.pathname === "/api/admin/system-state") {
    const session = await requireAdmin(request, env, true);
    const body = await readBody(request);
    if (!isObject(body)) throw new HttpError(400, "Status mode darurat tidak valid.");
    return responseJson(await setMaintenance(env, body.maintenanceMode, session.data.adminUsername || "admin"));
  }
  if (method === "GET" && url.pathname === "/api/admin/discord/users") {
    await requireAdmin(request, env);
    return responseJson(await getActiveDiscordUsers(env));
  }
  const accountResponse = await handleAdminAccountRoutes(request, env, url, method);
  if (accountResponse) return accountResponse;
  if (method === "GET" && url.pathname === "/api/admin/content") {
    await requireAdmin(request, env);
    return responseJson(await getContent(env));
  }
  if (method === "PUT" && url.pathname === "/api/admin/content") {
    await requireAdmin(request, env, true);
    return responseJson({ saved: true, content: await saveContent(env, await readBody(request)) });
  }
  if (method === "GET" && url.pathname === "/api/admin/reports") {
    await requireAdmin(request, env);
    return responseJson(await getReports(env));
  }
  if (method === "GET" && url.pathname === "/api/admin/security-events") {
    await requireAdmin(request, env);
    const result = await env.DB.prepare(
      "SELECT id, created_at, severity, code, title FROM security_events ORDER BY created_at DESC LIMIT 100"
    ).all();
    return responseJson((result.results || []).map((row) => ({
      id: row.id, createdAt: row.created_at, severity: row.severity, code: row.code, title: row.title
    })));
  }
  const reportMatch = url.pathname.match(/^\/api\/admin\/reports\/([0-9a-f-]+)$/i);
  if (method === "PATCH" && reportMatch) {
    const session = await requireAdmin(request, env, true);
    const body = await readBody(request);
    if (!isObject(body)) throw new HttpError(400, "Data pembaruan laporan tidak valid.");
    const report = await updateReport(env, reportMatch[1], body, session.data.adminUsername || "admin");
    return responseJson({ updated: true, report });
  }
  if (url.pathname.startsWith("/api/")) throw new HttpError(404, "Endpoint tidak ditemukan.");
  return null;
}

function discordText(value, maxLength = 1500) {
  return String(value || "").replace(/@/g, "@\u200b").replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function interactionOptions(data) {
  const options = data.options || [];
  const group = options.find((option) => option.type === 2);
  const subcommand = group
    ? (group.options || []).find((option) => option.type === 1)
    : options.find((option) => option.type === 1);
  const values = {};
  for (const option of subcommand?.options || []) values[option.name] = option.value;
  return { group: group?.name || "", subcommand: subcommand?.name || "", values };
}

function interactionResponse(content) {
  return securityHeadersForDiscordResponse({
    type: 4,
    data: { content: discordText(content), flags: 64, allowed_mentions: { parse: [] } }
  });
}

function allowedDiscordAdmin(env, interaction) {
  const userId = interaction.member?.user?.id || interaction.user?.id || "";
  const allowedUsers = (env.DISCORD_ADMIN_USER_IDS || "").split(",").map((id) => id.trim()).filter(Boolean);
  const allowedRoles = (env.DISCORD_ADMIN_ROLE_IDS || "").split(",").map((id) => id.trim()).filter(Boolean);
  const roles = Array.isArray(interaction.member?.roles) ? interaction.member.roles : [];
  return allowedUsers.includes(userId) || roles.some((role) => allowedRoles.includes(role));
}

async function handleDiscordCommand(env, request, interaction) {
  const guildId = env.DISCORD_GUILD_ID || "";
  if (!guildId || interaction.guild_id !== guildId) return interactionResponse("Perintah ini hanya tersedia di server Discord resmi StograStore.");
  const { group, subcommand, values } = interactionOptions(interaction.data || {});
  const userId = interaction.member?.user?.id || interaction.user?.id || "";
  const username = interaction.member?.user?.global_name || interaction.member?.user?.username || "admin";

  if (group !== "admin" && subcommand === "status") {
    const state = await getSystemState(env);
    const security = await securityStatus(env);
    return interactionResponse([
      `${state.maintenanceMode ? "🟠" : "🟢"} Website: ${state.maintenanceMode ? "mode darurat aktif" : "merespons normal"}`,
      `Monitor web: ${security.status === "attention" ? "perlu ditinjau admin" : "aktif"}`,
      "Bot Discord: menerima perintah melalui endpoint aman (tanpa koneksi Gateway terus-menerus)."
    ].join("\n"));
  }
  if (group !== "admin" && subcommand === "bantuan") {
    const siteUrl = (env.PUBLIC_SITE_URL || "https://stograstore.pages.dev").replace(/\/+$/, "");
    return interactionResponse(`Pusat bantuan: ${siteUrl}/bantuan.html\nStatus layanan: ${siteUrl}/discord.html\nGunakan \`/stogra lapor\` untuk mengirim laporan.`);
  }
  if (group !== "admin" && subcommand === "lapor") {
    if (!await checkRate(env, request, `discord-report:${userId}`, 3, 60 * 60 * 1000)) {
      return interactionResponse("Batas laporan melalui Discord tercapai. Silakan tunggu sebelum mengirim laporan lagi.");
    }
    const report = await createReport(env, values.kategori, values.uraian, "discord");
    let notified = false;
    try {
      notified = await notifyDiscord(env, env.DISCORD_ALERT_CHANNEL_ID, [
        "📨 **Laporan bantuan baru — StograStore**",
        `Kategori: ${report.category}`,
        `ID: \`${report.id}\``,
        "Asal: perintah Discord",
        discordText(report.message, 1200)
      ].join("\n"));
    } catch (error) {
      await recordEvent(env, "discord_report_notification_failed", "warning", "Bot tidak berhasil meneruskan laporan baru ke channel privat.");
      console.error("Discord report notification failed:", error instanceof Error ? error.message : "unknown error");
    }
    return interactionResponse(`Laporan **${report.id}** tersimpan di website.${notified ? " Tim juga telah diberi tahu di Discord." : " Notifikasi Discord belum terkirim; laporan tersedia di panel admin."}`);
  }

  if (group !== "admin") return interactionResponse("Perintah tidak dikenal. Gunakan `/stogra bantuan`.");
  if (!allowedDiscordAdmin(env, interaction)) {
    await recordEvent(env, "discord_admin_command_denied", "warning", "Perintah admin Discord ditolak karena akun tidak ada di allowlist.");
    return interactionResponse("Perintah ini hanya tersedia bagi admin Discord yang diizinkan.");
  }
  if (!await checkRate(env, request, `discord-admin:${userId}`, 30, 60 * 1000)) {
    return interactionResponse("Perintah admin sedang dibatasi. Silakan tunggu sebentar lalu coba lagi.");
  }

  const siteUrl = (env.PUBLIC_SITE_URL || "https://stograstore.pages.dev").replace(/\/+$/, "");
  if (subcommand === "laporan") {
    const reports = await getReports(env, 5);
    const counts = { baru: 0, ditangani: 0, ditutup: 0 };
    for (const report of await getReports(env)) counts[report.status] = (counts[report.status] || 0) + 1;
    const lines = reports.map((report) =>
      `• ${report.id} · ${report.category} · ${report.status} · ${discordText(report.message, 150)}`
    );
    await recordEvent(env, "discord_admin_reports_viewed", "info", "Admin melihat ringkasan laporan melalui Discord.");
    return interactionResponse([
      `Laporan: ${counts.baru + counts.ditangani + counts.ditutup} total · ${counts.baru} baru · ${counts.ditangani} ditangani · ${counts.ditutup} ditutup.`,
      ...lines,
      `Kelola laporan: ${siteUrl}/admin.html`
    ].join("\n"));
  }
  if (subcommand === "keamanan") {
    const result = await env.DB.prepare(
      "SELECT severity, title, created_at FROM security_events ORDER BY created_at DESC LIMIT 8"
    ).all();
    const events = result.results || [];
    await recordEvent(env, "discord_admin_security_viewed", "info", "Admin meninjau log keamanan melalui Discord.");
    return interactionResponse([
      `Peringatan keamanan tersimpan: ${events.length}.`,
      ...events.map((event) => `• ${discordText(event.severity.toUpperCase(), 12)} · ${discordText(event.title, 180)} · ${new Date(event.created_at).toLocaleString("id-ID")}`),
      "Monitor hanya memeriksa permintaan ke layanan website; perangkat pengunjung tidak dipindai."
    ].join("\n"));
  }
  if (subcommand === "tindak-lanjut") {
    const report = await updateReport(env, values.id, {
      status: values.status,
      ...(values.catatan ? { note: values.catatan } : {})
    }, `discord:${userId}`);
    await recordEvent(env, "discord_report_updated", "info", "Admin memperbarui tindak lanjut laporan melalui Discord.");
    return interactionResponse(`Laporan ${report.id} diperbarui: **${report.status}**. ${siteUrl}/admin.html`);
  }
  if (subcommand === "pengguna") {
    const users = await getActiveDiscordUsers(env);
    const lines = users.slice(0, 12).map((user) =>
      `• ${discordText(user.username, 80)} · ID ${user.id} · sesi sampai ${new Date(user.expiresAt).toLocaleTimeString("id-ID")}`
    );
    await recordEvent(env, "discord_admin_sessions_viewed", "info", "Admin melihat sesi Discord aktif melalui Discord.");
    return interactionResponse([
      `Sesi Login Discord aktif di website: ${users.length}.`,
      ...lines,
      users.length > lines.length ? `Dan ${users.length - lines.length} sesi lain.` : "",
      "Sesi tersimpan di D1 dan berakhir otomatis setelah 30 menit tidak aktif."
    ].filter(Boolean).join("\n"));
  }
  if (subcommand === "darurat") {
    const state = await setMaintenance(env, values.aktif, `Discord ${username}`);
    return interactionResponse(`Mode darurat ${state.maintenanceMode ? "diaktifkan" : "dinonaktifkan"}. Status website diperbarui.`);
  }
  if (subcommand === "konten") {
    await updateContentField(env, values.bagian, values.isi);
    await recordEvent(env, "discord_content_updated", "warning", "Admin memperbarui konten website melalui Discord.");
    return interactionResponse(`Konten website berhasil diperbarui. ${siteUrl}/`);
  }
  return interactionResponse("Perintah admin tidak dikenal.");
}

async function handleDiscordInteraction(request, env) {
  const publicKey = env.DISCORD_PUBLIC_KEY || "";
  if (!/^[a-f\d]{64}$/i.test(publicKey)) throw new HttpError(503, "Endpoint interaksi Discord belum dikonfigurasi.");
  const signature = request.headers.get("X-Signature-Ed25519") || "";
  const timestamp = request.headers.get("X-Signature-Timestamp") || "";
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) throw new HttpError(413, "Permintaan terlalu besar.");
  if (!/^[a-f\d]{128}$/i.test(signature) || !/^\d{1,20}$/.test(timestamp)) {
    throw new HttpError(401, "Tanda tangan Discord tidak valid.");
  }
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) throw new HttpError(401, "Interaksi Discord sudah kedaluwarsa.");
  const key = await crypto.subtle.importKey("raw", hexToBytes(publicKey), { name: "Ed25519" }, false, ["verify"]);
  const verified = await crypto.subtle.verify(
    { name: "Ed25519" },
    key,
    hexToBytes(signature),
    new TextEncoder().encode(`${timestamp}${rawBody}`)
  );
  if (!verified) throw new HttpError(401, "Tanda tangan Discord tidak valid.");
  let interaction;
  try {
    interaction = JSON.parse(rawBody);
  } catch {
    throw new HttpError(400, "Format interaksi Discord tidak valid.");
  }
  if (interaction.type === 1) return securityHeadersForDiscordResponse({ type: 1 });
  if (interaction.type !== 2) return interactionResponse("Jenis interaksi belum didukung.");
  if (typeof interaction.id !== "string" || !/^\d{17,20}$/.test(interaction.id)) {
    throw new HttpError(400, "ID interaksi Discord tidak valid.");
  }
  const inserted = await env.DB.prepare(
    "INSERT INTO discord_interactions (id, created_at) VALUES (?, ?) ON CONFLICT(id) DO NOTHING RETURNING id"
  ).bind(interaction.id, Date.now()).first();
  if (!inserted) throw new HttpError(409, "Interaksi Discord sudah diproses.");
  await env.DB.prepare("DELETE FROM discord_interactions WHERE created_at < ?").bind(Date.now() - 10 * 60 * 1000).run();
  try {
    return await handleDiscordCommand(env, request, interaction);
  } catch (error) {
    console.error("Discord interaction failed:", error instanceof Error ? error.message : "unknown error");
    return interactionResponse(error instanceof HttpError ? error.message : "Perintah belum dapat diproses. Silakan coba kembali.");
  }
}

function maintenanceAllowsPath(pathname) {
  return ["/admin.html", "/bantuan.html", "/status.html", "/discord.html",
    "/api/health", "/api/security/status", "/api/public-config", "/api/session",
    "/api/discord/widget", "/api/discord/status"].includes(pathname) ||
    pathname.startsWith("/api/admin/") || pathname.startsWith("/js/") || pathname.startsWith("/css/") ||
    pathname === "/data/site-content.json" || pathname === "/api/reports" || pathname === "/api/discord/interactions";
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  try {
    if (!env.DB && (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/"))) {
      throw new HttpError(503, "Database layanan belum dikonfigurasi. Periksa binding D1.");
    }
    if (env.DB && url.pathname.startsWith("/auth/discord")) {
      const state = await getSystemState(env);
      if (state.maintenanceMode) throw new HttpError(503, "Mode darurat aktif. Login Discord sementara tidak tersedia.");
    }
    let response = null;
    const pageAliases = new Map([
      ["/admin", "/admin.html"],
      ["/bantuan", "/bantuan.html"],
      ["/status", "/status.html"],
      ["/discord", "/discord.html"],
      ["/profil", "/profil.html"],
      ["/kolaborasi", "/kolaborasi.html"]
    ]);
    if (method === "GET" && pageAliases.has(url.pathname)) {
      response = redirect(`${pageAliases.get(url.pathname)}${url.search}`);
    } else if (url.pathname === "/auth/discord" && method === "GET") {
      response = await startOAuth(request, env);
    } else if (url.pathname === "/auth/discord/callback" && method === "GET") {
      response = await finishOAuth(request, env, url);
    } else if (url.pathname === "/api/discord/interactions" && method === "POST") {
      response = await handleDiscordInteraction(request, env);
    } else if (url.pathname.startsWith("/api/")) {
      response = await handleApi(request, env, url, method);
    }

    if (!response && method === "GET") {
      const pagePath = url.pathname === "/" ? "/index.html" : url.pathname;
      if (env.DB && !maintenanceAllowsPath(pagePath)) {
        const state = await getSystemState(env);
        if (state.maintenanceMode) {
          return withSecurityHeaders(new Response(
            '<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Mode darurat | StograStore</title><body><main><h1>Website sedang dalam mode darurat</h1><p>Akses publik dibatasi sementara oleh admin.</p><a href="/bantuan.html">Buka pusat bantuan</a></main></body></html>',
            { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
          ));
        }
      }
      response = await context.next();
    }
    if (!response) response = responseJson({ error: "Endpoint tidak ditemukan." }, 404);
    return withSecurityHeaders(response);
  } catch (error) {
    return withSecurityHeaders(errorResponse(error));
  }
}
