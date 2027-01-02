"use strict";

const assert = require("node:assert/strict");
const { generateKeyPairSync, webcrypto } = require("node:crypto");
const test = require("node:test");

class D1Stub {
  constructor() {
    this.settings = new Map();
    this.reports = [];
    this.events = [];
    this.limits = new Map();
    this.sessions = new Map();
    this.challenges = new Map();
    this.adminAccounts = new Map();
  }

  prepare(sql) {
    const statement = {
      values: [],
      bind: (...values) => {
        statement.values = values;
        return statement;
      },
      first: async () => {
        if (sql.startsWith("SELECT value_json FROM settings")) {
          const value = this.settings.get(statement.values[0]);
          return value ? { value_json: value } : null;
        }
        if (sql.startsWith("INSERT INTO rate_limits")) {
          const [key] = statement.values;
          const count = (this.limits.get(key) || 0) + 1;
          this.limits.set(key, count);
          return { count };
        }
        if (sql.startsWith("SELECT data_json, csrf_token, created_at, expires_at FROM sessions WHERE id = ?")) {
          return this.sessions.get(statement.values[0]) || null;
        }
        if (sql.startsWith("SELECT data_json, attempts_remaining, expires_at FROM challenges")) {
          return this.challenges.get(statement.values[0]) || null;
        }
        if (sql.startsWith("SELECT auth_user_id FROM admin_accounts WHERE id = ?")) {
          const row = this.adminAccounts.get(statement.values[0]);
          return row ? { auth_user_id: row.auth_user_id } : null;
        }
        if (sql.startsWith("DELETE FROM challenges WHERE id = ? AND expires_at > ? RETURNING data_json")) {
          const row = this.challenges.get(statement.values[0]);
          if (!row || row.expires_at <= statement.values[1]) return null;
          this.challenges.delete(statement.values[0]);
          return { data_json: row.data_json };
        }
        if (sql.startsWith("SELECT id FROM security_events")) return null;
        return null;
      },
      all: async () => {
        if (sql.startsWith("SELECT id, username, auth_user_id, auth_email, discord_user_id, created_at FROM admin_accounts")) {
          return { results: [...this.adminAccounts.values()] };
        }
        return { results: [] };
      },
      run: async () => {
        if (sql.startsWith("INSERT INTO reports")) {
          this.reports.push(JSON.parse(statement.values[2]));
        }
        if (sql.startsWith("INSERT INTO admin_accounts")) {
          const [id, username, , auth_user_id, auth_email, discord_user_id, created_at] = statement.values;
          this.adminAccounts.set(id, { id, username, auth_user_id, auth_email, discord_user_id, created_at });
        }
        if (sql.startsWith("DELETE FROM admin_accounts")) this.adminAccounts.delete(statement.values[0]);
        if (sql.startsWith("INSERT INTO security_events")) {
          this.events.push({
            id: statement.values[0],
            created_at: statement.values[1],
            severity: statement.values[2],
            code: statement.values[3],
            title: statement.values[4]
          });
        }
        if (sql.startsWith("INSERT INTO challenges")) {
          this.challenges.set(statement.values[0], {
            data_json: statement.values[1],
            attempts_remaining: 5,
            expires_at: statement.values[2]
          });
        }
        if (sql.startsWith("UPDATE challenges")) {
          const row = this.challenges.get(statement.values[0]);
          if (row) row.attempts_remaining -= 1;
        }
        if (sql.startsWith("DELETE FROM challenges WHERE id = ?")) this.challenges.delete(statement.values[0]);
        if (sql.startsWith("INSERT INTO sessions")) {
          this.sessions.set(statement.values[0], {
            data_json: statement.values[1],
            csrf_token: statement.values[2],
            created_at: statement.values[3],
            expires_at: statement.values[4]
          });
        }
        if (sql.startsWith("UPDATE sessions SET expires_at")) {
          const row = this.sessions.get(statement.values[1]);
          if (row) row.expires_at = statement.values[0];
        }
        if (sql.startsWith("DELETE FROM sessions")) this.sessions.delete(statement.values[0]);
        if (sql.startsWith("INSERT INTO settings")) this.settings.set(statement.values[0], statement.values[1]);
        return { meta: { changes: 1 } };
      }
    };
    return statement;
  }
}

let onRequest;
test.before(async () => {
  ({ onRequest } = await import("../functions/[[path]].js"));
});

function invoke(path, options = {}, env = {}) {
  const request = new Request(`https://stogra.example${path}`, options);
  return onRequest({
    request,
    env: { DB: new D1Stub(), ...env },
    next: async () => new Response("static page", { status: 200 })
  });
}

function invokeWithDb(db, path, options = {}, env = {}) {
  return onRequest({
    request: new Request(`https://stogra.example${path}`, options),
    env: { DB: db, ...env },
    next: async () => new Response("static page", { status: 200 })
  });
}

test("Cloudflare public API serves content and health without exposing private routes", async () => {
  const db = new D1Stub();
  const health = await onRequest({
    request: new Request("https://stogra.example/api/health"),
    env: { DB: db },
    next: async () => new Response("static")
  });
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, "ok");
  assert.equal(health.headers.get("Content-Security-Policy")?.includes("default-src 'self'"), true);

  const content = await onRequest({
    request: new Request("https://stogra.example/api/content"),
    env: { DB: db },
    next: async () => new Response("static")
  });
  assert.equal((await content.json()).categories.length, 8);

  const privateReports = await onRequest({
    request: new Request("https://stogra.example/api/admin/reports"),
    env: { DB: db },
    next: async () => new Response("static")
  });
  assert.equal(privateReports.status, 401);
  assert.equal(db.events.length, 1);
});

test("Cloudflare reports validate origin and category before storing", async () => {
  const db = new D1Stub();
  const crossOrigin = await onRequest({
    request: new Request("https://stogra.example/api/reports", {
      method: "POST",
      headers: { Origin: "https://attacker.example", "Content-Type": "application/json" },
      body: JSON.stringify({ category: "other", message: "Laporan dari situs lain." })
    }),
    env: { DB: db },
    next: async () => new Response("static")
  });
  assert.equal(crossOrigin.status, 403);

  const invalidCategory = await onRequest({
    request: new Request("https://stogra.example/api/reports", {
      method: "POST",
      headers: { Origin: "https://stogra.example", "Content-Type": "application/json" },
      body: JSON.stringify({ category: "wifi", message: "Koneksi Wi-Fi tidak berfungsi." })
    }),
    env: { DB: db },
    next: async () => new Response("static")
  });
  assert.equal(invalidCategory.status, 400);
  assert.equal(db.reports.length, 0);

  const accepted = await onRequest({
    request: new Request("https://stogra.example/api/reports", {
      method: "POST",
      headers: { Origin: "https://stogra.example", "Content-Type": "application/json" },
      body: JSON.stringify({ category: "website-down", message: "Website tidak terbuka setelah dicoba kembali." })
    }),
    env: { DB: db },
    next: async () => new Response("static")
  });
  assert.equal(accepted.status, 201);
  assert.equal(db.reports.length, 1);
  assert.equal(db.reports[0].category, "website-down");
});

test("Cloudflare admin login requires a DM code and protects content changes with CSRF", async () => {
  const db = new D1Stub();
  const password = "test-cloudflare-password-long";
  const env = {
    ADMIN_USERNAME: "worker-admin",
    ADMIN_AUTH_EMAIL: "admin-worker-admin@stograstore.invalid",
    ADMIN_AUTH_USER_ID: "123e4567-e89b-42d3-a456-426614174000",
    ADMIN_DISCORD_USER_ID: "123456789012345678",
    DISCORD_BOT_TOKEN: "test-bot-token",
    SUPABASE_URL: "https://stogra-test.supabase.co",
    SUPABASE_ANON_KEY: "test-anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key"
  };
  const originalFetch = global.fetch;
  let verificationCode = "";
  const createdAuthUserId = "223e4567-e89b-42d3-a456-426614174000";
  const adminApiCalls = [];
  global.fetch = async (input, options) => {
    if (String(input) === "https://stogra-test.supabase.co/auth/v1/token?grant_type=password") {
      const credentials = JSON.parse(options.body);
      if (credentials.email === env.ADMIN_AUTH_EMAIL && credentials.password === password) {
        return new Response(JSON.stringify({ user: { id: env.ADMIN_AUTH_USER_ID } }), { status: 200 });
      }
      return new Response(JSON.stringify({ message: "Invalid login credentials" }), { status: 400 });
    }
    if (String(input).startsWith("https://stogra-test.supabase.co/auth/v1/admin/users")) {
      adminApiCalls.push({ url: String(input), method: options.method });
      if (options.method === "POST") return new Response(JSON.stringify({ id: createdAuthUserId }), { status: 201 });
      return new Response("{}", { status: 200 });
    }
    if (String(input) === "https://discord.com/api/v10/users/@me/channels") {
      return new Response(JSON.stringify({ id: "223456789012345678" }), { status: 200 });
    }
    if (String(input) === "https://discord.com/api/v10/channels/223456789012345678/messages") {
      const message = JSON.parse(options.body).content;
      verificationCode = message.match(/Kode: `(\d{6})`/)[1];
      return new Response("{}", { status: 200 });
    }
    throw new Error(`Unexpected request: ${input}`);
  };
  try {
    const invalidLogin = await invokeWithDb(db, "/api/admin/login", {
      method: "POST",
      headers: { Origin: "https://stogra.example", "Content-Type": "application/json" },
      body: JSON.stringify({ username: "WORKER-ADMIN", password: "wrong-password" })
    }, env);
    assert.equal(invalidLogin.status, 401);
    assert.equal(verificationCode, "");

    const login = await invokeWithDb(db, "/api/admin/login", {
      method: "POST",
      headers: { Origin: "https://stogra.example", "Content-Type": "application/json" },
      body: JSON.stringify({ username: "WORKER-ADMIN", password })
    }, env);
    assert.equal(login.status, 202);
    const challenge = await login.json();
    assert.equal(Object.hasOwn(challenge, "code"), false);
    assert.match(verificationCode, /^\d{6}$/);

    const verified = await invokeWithDb(db, "/api/admin/login/verify", {
      method: "POST",
      headers: { Origin: "https://stogra.example", "Content-Type": "application/json" },
      body: JSON.stringify({ challengeId: challenge.challengeId, code: verificationCode })
    }, env);
    assert.equal(verified.status, 200);
    const session = await verified.json();
    const cookie = verified.headers.get("Set-Cookie").split(";")[0];
    const contentResponse = await invokeWithDb(db, "/api/admin/content", {
      headers: { Cookie: cookie }
    }, env);
    assert.equal(contentResponse.status, 200);
    const content = await contentResponse.json();
    content.aboutTitle = "Diedit pada Cloudflare";

    const update = await invokeWithDb(db, "/api/admin/content", {
      method: "PUT",
      headers: {
        Origin: "https://stogra.example",
        Cookie: cookie,
        "Content-Type": "application/json",
        "X-CSRF-Token": session.csrfToken
      },
      body: JSON.stringify(content)
    }, env);
    assert.equal(update.status, 200);
    assert.equal((await (await invokeWithDb(db, "/api/content", {}, env)).json()).aboutTitle, "Diedit pada Cloudflare");

    const createAccount = await invokeWithDb(db, "/api/admin/accounts", {
      method: "POST",
      headers: {
        Origin: "https://stogra.example",
        Cookie: cookie,
        "Content-Type": "application/json",
        "X-CSRF-Token": session.csrfToken
      },
      body: JSON.stringify({
        username: "new-admin",
        password: "another-cloudflare-password",
        discordUserId: "223456789012345678"
      })
    }, env);
    assert.equal(createAccount.status, 202);
    assert.match(verificationCode, /^\d{6}$/);
    const accountChallenge = await createAccount.json();
    const verifyAccount = await invokeWithDb(db, "/api/admin/accounts/verify", {
      method: "POST",
      headers: {
        Origin: "https://stogra.example",
        Cookie: cookie,
        "Content-Type": "application/json",
        "X-CSRF-Token": session.csrfToken
      },
      body: JSON.stringify({ challengeId: accountChallenge.challengeId, code: verificationCode })
    }, env);
    assert.equal(verifyAccount.status, 201);
    const { account } = await verifyAccount.json();
    assert.equal(db.adminAccounts.get(account.id).auth_user_id, createdAuthUserId);

    const resetAccount = await invokeWithDb(db, `/api/admin/accounts/${account.id}`, {
      method: "PATCH",
      headers: {
        Origin: "https://stogra.example",
        Cookie: cookie,
        "Content-Type": "application/json",
        "X-CSRF-Token": session.csrfToken
      },
      body: JSON.stringify({ password: "reset-cloudflare-password-long" })
    }, env);
    assert.equal(resetAccount.status, 200);
    const deleteAccount = await invokeWithDb(db, `/api/admin/accounts/${account.id}`, {
      method: "DELETE",
      headers: {
        Origin: "https://stogra.example",
        Cookie: cookie,
        "X-CSRF-Token": session.csrfToken
      }
    }, env);
    assert.equal(deleteAccount.status, 200);
    assert.equal(db.adminAccounts.has(account.id), false);
    assert.deepEqual(adminApiCalls.map((call) => call.method), ["POST", "PUT", "DELETE"]);
  } finally {
    global.fetch = originalFetch;
  }
});

test("Discord interactions require a valid, fresh Ed25519 signature", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicBytes = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const publicKeyHex = [...publicBytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const privateBytes = privateKey.export({ format: "der", type: "pkcs8" });
  const signingKey = await webcrypto.subtle.importKey(
    "pkcs8", privateBytes, { name: "Ed25519" }, false, ["sign"]
  );
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ type: 1 });
  const signature = new Uint8Array(await webcrypto.subtle.sign(
    { name: "Ed25519" }, signingKey, new TextEncoder().encode(`${timestamp}${body}`)
  ));
  const signatureHex = [...signature].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const valid = await invoke("/api/discord/interactions", {
    method: "POST",
    headers: { "X-Signature-Ed25519": signatureHex, "X-Signature-Timestamp": timestamp },
    body
  }, { DISCORD_PUBLIC_KEY: publicKeyHex });
  assert.equal(valid.status, 200);
  assert.deepEqual(await valid.json(), { type: 1 });

  const invalid = await invoke("/api/discord/interactions", {
    method: "POST",
    headers: { "X-Signature-Ed25519": "0".repeat(128), "X-Signature-Timestamp": timestamp },
    body
  }, { DISCORD_PUBLIC_KEY: publicKeyHex });
  assert.equal(invalid.status, 401);

  const stale = await invoke("/api/discord/interactions", {
    method: "POST",
    headers: { "X-Signature-Ed25519": signatureHex, "X-Signature-Timestamp": "1" },
    body
  }, { DISCORD_PUBLIC_KEY: publicKeyHex });
  assert.equal(stale.status, 401);
});
