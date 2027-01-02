"use strict";

const siteRoot = new URL(".", window.location.href);
let backendAvailability;

function siteUrl(path) {
  return new URL(String(path).replace(/^\/+/, ""), siteRoot).toString();
}

async function backendAvailable() {
  if (window.STOGRA_STATIC_MODE === true) return false;
  if (!backendAvailability) {
    backendAvailability = fetch(siteUrl("api/health"), {
      cache: "no-store",
      headers: { Accept: "application/json" }
    }).then((response) => response.ok &&
      (response.headers.get("content-type") || "").includes("application/json")
    ).catch(() => false);
  }
  return backendAvailability;
}

window.stograSite = Object.freeze({
  url: siteUrl,
  backendAvailable,
  discordInviteUrl: "https://discord.gg/S9HUCpU5T6",
  isStatusPage: () => window.location.pathname.endsWith("/status.html")
});
