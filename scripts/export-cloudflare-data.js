"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const dataDir = path.join(root, "data");
const output = path.join(dataDir, "cloudflare-import-private.sql");

function readJson(name, fallback) {
  const file = path.join(dataDir, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback;
}

function sqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function jsonString(value) {
  return sqlString(JSON.stringify(value));
}

function main() {
  const statements = [];
  const content = readJson("site-content.json", null);
  const state = readJson("system-state.json", null);
  const reports = readJson("support-reports.json", []);
  const events = readJson("security-events.json", []);
  const profiles = readJson("user-profiles.json", {});

  if (content) {
    statements.push(`INSERT INTO settings (key, value_json) VALUES ('site_content', ${jsonString(content)}) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json;`);
  }
  if (state) {
    statements.push(`INSERT INTO settings (key, value_json) VALUES ('system_state', ${jsonString(state)}) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json;`);
  }
  for (const report of reports) {
    if (!report?.id || !report?.createdAt) continue;
    statements.push(`INSERT OR REPLACE INTO reports (id, created_at, record_json) VALUES (${sqlString(report.id)}, ${sqlString(report.createdAt)}, ${jsonString(report)});`);
  }
  for (const event of events) {
    if (!event?.id || !event?.createdAt || !event?.severity || !event?.code || !event?.title) continue;
    statements.push(`INSERT OR REPLACE INTO security_events (id, created_at, severity, code, title, dedupe_key, dedupe_until) VALUES (${sqlString(event.id)}, ${sqlString(event.createdAt)}, ${sqlString(event.severity)}, ${sqlString(event.code)}, ${sqlString(event.title)}, '', 0);`);
  }
  for (const [discordUserId, profile] of Object.entries(profiles)) {
    if (!/^\d{17,20}$/.test(discordUserId) || typeof profile?.bio !== "string") continue;
    statements.push(`INSERT OR REPLACE INTO profiles (discord_user_id, bio, updated_at) VALUES (${sqlString(discordUserId)}, ${sqlString(profile.bio.slice(0, 280))}, ${sqlString(profile.updatedAt || new Date().toISOString())});`);
  }

  fs.writeFileSync(output, `${statements.join("\n")}\n`, { encoding: "utf8", mode: 0o600 });
  process.stdout.write(`Prepared a private D1 import file with ${statements.length} statements at data/cloudflare-import-private.sql.\n`);
  process.stdout.write("Managed admin accounts are intentionally not imported because their local password hashes use scrypt; recreate them after configuring the bootstrap admin.\n");
}

try {
  main();
} catch (error) {
  process.stderr.write(`Cloudflare data export failed: ${error.message}\n`);
  process.exitCode = 1;
}
