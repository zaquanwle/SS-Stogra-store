"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const temporaryData = fs.mkdtempSync(path.join(os.tmpdir(), "stogra-test-"));
const salt = crypto.randomBytes(16).toString("base64url");
const password = "test-password-that-is-long-enough";
const passwordHash = crypto.scryptSync(password, salt, 64).toString("base64url");
process.env.DATA_DIR = temporaryData;
process.env.ADMIN_USERNAME = "test-admin";
process.env.ADMIN_PASSWORD_HASH = `scrypt$${salt}$${passwordHash}`;
process.env.ADMIN_DISCORD_USER_ID = "123456789012345678";

const discordBot = require("../discord-bot");
const sentVerificationCodes = [];
discordBot.sendVerificationCode = async (discordUserId, code) => {
  sentVerificationCodes.push({ discordUserId, code });
  return true;
};

const { createServer } = require("../server");
const server = createServer();
let baseUrl;
let cookie;
let csrfToken;

test.before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  fs.rmSync(temporaryData, { recursive: true, force: true });
});

test("public API serves site content but blocks environment files", async () => {
  const contentResponse = await fetch(`${baseUrl}/api/content`);
  assert.equal(contentResponse.status, 200);
  assert.equal((await contentResponse.json()).categories.length, 8);
  const envResponse = await fetch(`${baseUrl}/.env`);
  assert.equal(envResponse.status, 404);
  assert.match(await envResponse.text(), /SYSTEM NOTICE/);
  assert.equal((await fetch(`${baseUrl}/bantuan`, { redirect: "manual" })).status, 302);
  assert.equal((await (await fetch(`${baseUrl}/api/security/status`)).json()).status, "attention");
  const discordStatusResponse = await fetch(`${baseUrl}/api/discord/status`);
  assert.equal(discordStatusResponse.status, 200);
  const discordStatus = await discordStatusResponse.json();
  assert.equal(typeof discordStatus.bot.connected, "boolean");
  assert.equal(Object.hasOwn(discordStatus.bot, "token"), false);
  assert.equal((await fetch(`${baseUrl}/discord.html`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/js/discord.js`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/js/site.js`)).status, 200);
  const siteModeResponse = await fetch(`${baseUrl}/js/site-mode.js`);
  assert.equal(siteModeResponse.status, 200);
  assert.match(await siteModeResponse.text(), /STOGRA_STATIC_MODE = false/);
  assert.equal((await fetch(`${baseUrl}/profil.html`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/js/profile.js`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/api/profile`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/session/logout`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: "{}"
  })).status, 401);
});

test("invalid bootstrap password hash is reported as a setup problem", async () => {
  const validHash = process.env.ADMIN_PASSWORD_HASH;
  process.env.ADMIN_PASSWORD_HASH = "plain-password-is-not-a-valid-hash";
  try {
    const response = await fetch(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: { Origin: baseUrl, "Content-Type": "application/json" },
      body: JSON.stringify({ username: "test-admin", password })
    });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /Pengaturan akses admin/);
  } finally {
    process.env.ADMIN_PASSWORD_HASH = validHash;
  }
});

test("admin login and CSRF-protected content edits work", async () => {
  const verificationCount = sentVerificationCodes.length;
  const wrongPassword = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: JSON.stringify({ username: "test-admin", password: "not-the-admin-password" })
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(sentVerificationCodes.length, verificationCount);

  const loginResponse = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: JSON.stringify({ username: "TEST-ADMIN", password })
  });
  assert.equal(loginResponse.status, 202);
  assert.equal(loginResponse.headers.get("set-cookie"), null);
  const loginChallenge = await loginResponse.json();
  assert.equal(loginChallenge.verificationRequired, true);
  assert.equal(loginChallenge.discordHint, "••••5678");
  const loginCode = sentVerificationCodes.at(-1);
  assert.equal(loginCode.discordUserId, process.env.ADMIN_DISCORD_USER_ID);
  const wrongCode = String((Number(loginCode.code) + 1) % 1000000).padStart(6, "0");
  const rejectedCode = await fetch(`${baseUrl}/api/admin/login/verify`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: JSON.stringify({ challengeId: loginChallenge.challengeId, code: wrongCode })
  });
  assert.equal(rejectedCode.status, 400);
  assert.equal(rejectedCode.headers.get("set-cookie"), null);
  const loginVerification = await fetch(`${baseUrl}/api/admin/login/verify`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: JSON.stringify({ challengeId: loginChallenge.challengeId, code: loginCode.code })
  });
  assert.equal(loginVerification.status, 200);
  cookie = loginVerification.headers.get("set-cookie").split(";")[0];
  csrfToken = (await loginVerification.json()).csrfToken;

  const invalidJsonResponse = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: "{"
  });
  assert.equal(invalidJsonResponse.status, 400);

  const protectedResponse = await fetch(`${baseUrl}/api/admin/content`, { headers: { Cookie: cookie } });
  assert.equal(protectedResponse.status, 200);
  const discordUsersResponse = await fetch(`${baseUrl}/api/admin/discord/users`, { headers: { Cookie: cookie } });
  assert.equal(discordUsersResponse.status, 200);
  assert.deepEqual(await discordUsersResponse.json(), []);
  const eventsResponse = await fetch(`${baseUrl}/api/admin/security-events`, { headers: { Cookie: cookie } });
  assert.equal(eventsResponse.status, 200);
  assert.ok((await eventsResponse.json()).some((event) => event.code === "sensitive_file_probe"));
  const content = await protectedResponse.json();
  content.aboutTitle = "Konten diperbarui oleh admin";

  const saveResponse = await fetch(`${baseUrl}/api/admin/content`, {
    method: "PUT",
    headers: {
      Origin: baseUrl,
      Cookie: cookie,
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken
    },
    body: JSON.stringify(content)
  });
  assert.equal(saveResponse.status, 200);
  assert.equal((await (await fetch(`${baseUrl}/api/content`)).json()).aboutTitle, content.aboutTitle);

  const noCsrfResponse = await fetch(`${baseUrl}/api/admin/content`, {
    method: "PUT",
    headers: { Origin: baseUrl, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify(content)
  });
  assert.equal(noCsrfResponse.status, 403);

});

test("admin accounts can be added, reset, and revoked without exposing password hashes", async () => {
  const accountsResponse = await fetch(`${baseUrl}/api/admin/accounts`, { headers: { Cookie: cookie } });
  assert.equal(accountsResponse.status, 200);
  assert.equal((await accountsResponse.json())[0].managed, false);

  const createResponse = await fetch(`${baseUrl}/api/admin/accounts`, {
    method: "POST",
    headers: { Origin: baseUrl, Cookie: cookie, "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify({
      username: "second-admin",
      password: "another-test-admin-password",
      discordUserId: "223456789012345678"
    })
  });
  assert.equal(createResponse.status, 202);
  const accountChallenge = await createResponse.json();
  assert.equal(Object.hasOwn(accountChallenge, "code"), false);
  assert.equal(sentVerificationCodes.at(-1).discordUserId, "223456789012345678");
  const accountVerification = await fetch(`${baseUrl}/api/admin/accounts/verify`, {
    method: "POST",
    headers: { Origin: baseUrl, Cookie: cookie, "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify({
      challengeId: accountChallenge.challengeId,
      code: sentVerificationCodes.at(-1).code
    })
  });
  assert.equal(accountVerification.status, 201);
  const created = (await accountVerification.json()).account;
  assert.equal(created.username, "second-admin");
  assert.equal(Object.hasOwn(created, "passwordHash"), false);

  const duplicateResponse = await fetch(`${baseUrl}/api/admin/accounts`, {
    method: "POST",
    headers: { Origin: baseUrl, Cookie: cookie, "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify({
      username: "SECOND-ADMIN",
      password: "another-test-admin-password",
      discordUserId: "223456789012345678"
    })
  });
  assert.equal(duplicateResponse.status, 409);

  const resetResponse = await fetch(`${baseUrl}/api/admin/accounts/${created.id}`, {
    method: "PATCH",
    headers: { Origin: baseUrl, Cookie: cookie, "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify({ password: "replacement-admin-password" })
  });
  assert.equal(resetResponse.status, 200);

  const secondLogin = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: JSON.stringify({ username: "second-admin", password: "replacement-admin-password" })
  });
  assert.equal(secondLogin.status, 202);
  const secondLoginChallenge = await secondLogin.json();
  const secondLoginVerification = await fetch(`${baseUrl}/api/admin/login/verify`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: JSON.stringify({
      challengeId: secondLoginChallenge.challengeId,
      code: sentVerificationCodes.at(-1).code
    })
  });
  assert.equal(secondLoginVerification.status, 200);
  const secondCookie = secondLoginVerification.headers.get("set-cookie").split(";")[0];
  const secondCsrf = (await secondLoginVerification.json()).csrfToken;

  const selfDelete = await fetch(`${baseUrl}/api/admin/accounts/${created.id}`, {
    method: "DELETE",
    headers: { Origin: baseUrl, Cookie: secondCookie, "X-CSRF-Token": secondCsrf }
  });
  assert.equal(selfDelete.status, 400);

  const deleteResponse = await fetch(`${baseUrl}/api/admin/accounts/${created.id}`, {
    method: "DELETE",
    headers: { Origin: baseUrl, Cookie: cookie, "X-CSRF-Token": csrfToken }
  });
  assert.equal(deleteResponse.status, 200);
  assert.equal((await fetch(`${baseUrl}/api/admin/content`, { headers: { Cookie: secondCookie } })).status, 401);
});

test("Discord profile login, private bio updates, and account switching are protected", async () => {
  const previousConfig = {
    clientId: process.env.DISCORD_CLIENT_ID,
    clientSecret: process.env.DISCORD_CLIENT_SECRET,
    redirectUri: process.env.DISCORD_REDIRECT_URI
  };
  process.env.DISCORD_CLIENT_ID = "test-client";
  process.env.DISCORD_CLIENT_SECRET = "test-secret";
  process.env.DISCORD_REDIRECT_URI = `${baseUrl}/auth/discord/callback`;
  const nativeFetch = global.fetch;
  try {
    const authorization = await nativeFetch(`${baseUrl}/auth/discord`, { redirect: "manual" });
    assert.equal(authorization.status, 302);
    const state = new URL(authorization.headers.get("location")).searchParams.get("state");
    global.fetch = async (input) => {
      const endpoint = String(input);
      if (endpoint === "https://discord.com/api/oauth2/token") {
        return new Response(JSON.stringify({ access_token: "test-access-token" }), { status: 200 });
      }
      if (endpoint === "https://discord.com/api/users/@me") {
        return new Response(JSON.stringify({
          id: "323456789012345678",
          username: "stogra-member",
          global_name: "Stogra Member",
          avatar: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        }), { status: 200 });
      }
      throw new Error("Unexpected network request in OAuth test.");
    };
    const callback = await nativeFetch(
      `${baseUrl}/auth/discord/callback?state=${encodeURIComponent(state)}&code=test-code`,
      { redirect: "manual" }
    );
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get("location"), "/profil.html?discord=connected");
    const profileCookie = callback.headers.get("set-cookie").split(";")[0];

    const profileResponse = await nativeFetch(`${baseUrl}/api/profile`, {
      headers: { Cookie: profileCookie }
    });
    assert.equal(profileResponse.status, 200);
    const profile = await profileResponse.json();
    assert.equal(profile.user.username, "Stogra Member");
    assert.equal(profile.user.avatarUrl, "https://cdn.discordapp.com/avatars/323456789012345678/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png?size=256");
    assert.equal(Object.hasOwn(profile.user, "email"), false);
    assert.equal(Object.hasOwn(profile, "access_token"), false);

    const rejectedUpdate = await nativeFetch(`${baseUrl}/api/profile`, {
      method: "PUT",
      headers: { Origin: baseUrl, Cookie: profileCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ bio: "No CSRF token" })
    });
    assert.equal(rejectedUpdate.status, 403);

    const savedBio = await nativeFetch(`${baseUrl}/api/profile`, {
      method: "PUT",
      headers: {
        Origin: baseUrl,
        Cookie: profileCookie,
        "Content-Type": "application/json",
        "X-CSRF-Token": profile.csrfToken
      },
      body: JSON.stringify({ bio: "Kreator aset Roblox." })
    });
    assert.equal(savedBio.status, 200);
    assert.equal((await savedBio.json()).bio, "Kreator aset Roblox.");
    const reloadedProfile = await nativeFetch(`${baseUrl}/api/profile`, {
      headers: { Cookie: profileCookie }
    });
    assert.equal((await reloadedProfile.json()).bio, "Kreator aset Roblox.");

    const tooLongBio = await nativeFetch(`${baseUrl}/api/profile`, {
      method: "PUT",
      headers: {
        Origin: baseUrl,
        Cookie: profileCookie,
        "Content-Type": "application/json",
        "X-CSRF-Token": profile.csrfToken
      },
      body: JSON.stringify({ bio: "x".repeat(281) })
    });
    assert.equal(tooLongBio.status, 400);

    const logout = await nativeFetch(`${baseUrl}/api/session/logout`, {
      method: "POST",
      headers: {
        Origin: baseUrl,
        Cookie: profileCookie,
        "Content-Type": "application/json",
        "X-CSRF-Token": profile.csrfToken
      },
      body: "{}"
    });
    assert.equal(logout.status, 200);
    assert.equal((await nativeFetch(`${baseUrl}/api/profile`, {
      headers: { Cookie: profileCookie }
    })).status, 401);
  } finally {
    global.fetch = nativeFetch;
    if (previousConfig.clientId === undefined) delete process.env.DISCORD_CLIENT_ID;
    else process.env.DISCORD_CLIENT_ID = previousConfig.clientId;
    if (previousConfig.clientSecret === undefined) delete process.env.DISCORD_CLIENT_SECRET;
    else process.env.DISCORD_CLIENT_SECRET = previousConfig.clientSecret;
    if (previousConfig.redirectUri === undefined) delete process.env.DISCORD_REDIRECT_URI;
    else process.env.DISCORD_REDIRECT_URI = previousConfig.redirectUri;
  }
});

test("admin-controlled maintenance mode keeps support and admin available", async () => {
  const enabled = await fetch(`${baseUrl}/api/admin/system-state`, {
    method: "PUT",
    headers: { Origin: baseUrl, Cookie: cookie, "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify({ maintenanceMode: true })
  });
  assert.equal(enabled.status, 200);
  assert.equal((await (await fetch(`${baseUrl}/api/health`)).json()).maintenanceMode, true);
  assert.equal((await fetch(`${baseUrl}/`)).status, 503);
  assert.equal((await fetch(`${baseUrl}/bantuan.html`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/status.html`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/admin.html`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/discord.html`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/js/discord.js`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/kolaborasi.html`)).status, 503);
  assert.equal((await fetch(`${baseUrl}/api/admin/reports`, { headers: { Cookie: cookie } })).status, 200);
  const reportResponse = await fetch(`${baseUrl}/api/reports`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: JSON.stringify({ category: "other", message: "Form laporan tetap dapat digunakan saat darurat." })
  });
  assert.equal(reportResponse.status, 201);

  const disabled = await fetch(`${baseUrl}/api/admin/system-state`, {
    method: "PUT",
    headers: { Origin: baseUrl, Cookie: cookie, "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify({ maintenanceMode: false })
  });
  assert.equal(disabled.status, 200);
  assert.equal((await fetch(`${baseUrl}/`)).status, 200);
});

test("support reports reject invalid categories and keep valid reports admin-only", async () => {
  const invalidResponse = await fetch(`${baseUrl}/api/reports`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: JSON.stringify({ category: "unknown", message: "Ini laporan yang cukup panjang." })
  });
  assert.equal(invalidResponse.status, 400);
  const deviceIssueResponse = await fetch(`${baseUrl}/api/reports`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: JSON.stringify({ category: "wifi", message: "Koneksi Wi-Fi saya tidak berhasil." })
  });
  assert.equal(deviceIssueResponse.status, 400);

  const accepted = await fetch(`${baseUrl}/api/reports`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: JSON.stringify({ category: "website-down", message: "Website gagal dibuka setelah koneksi diperiksa." })
  });
  assert.equal(accepted.status, 201);
  const reports = await fetch(`${baseUrl}/api/admin/reports`, { headers: { Cookie: cookie } });
  const report = (await reports.json())[0];
  const triageResponse = await fetch(`${baseUrl}/api/admin/reports/${report.id}`, {
    method: "PATCH",
    headers: { Origin: baseUrl, Cookie: cookie, "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify({ status: "ditangani", assignee: "test-admin", note: "Pemeriksaan sedang dilakukan." })
  });
  assert.equal(triageResponse.status, 200);
  const triaged = (await triageResponse.json()).report;
  assert.equal(triaged.status, "ditangani");
  assert.equal(triaged.assignee, "test-admin");
  assert.equal(triaged.note, "Pemeriksaan sedang dilakukan.");
  assert.equal((await fetch(`${baseUrl}/api/admin/reports`)).status, 401);
});

test("admin logout revokes the active session", async () => {
  const logoutResponse = await fetch(`${baseUrl}/api/admin/logout`, {
    method: "POST",
    headers: { Origin: baseUrl, Cookie: cookie, "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: "{}"
  });
  assert.equal(logoutResponse.status, 200);
  const afterLogout = await fetch(`${baseUrl}/api/admin/content`, { headers: { Cookie: cookie } });
  assert.equal(afterLogout.status, 401);
});
