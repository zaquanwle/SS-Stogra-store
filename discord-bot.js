"use strict";

const {
  Client,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder
} = require("discord.js");

const issueChoices = [
  { name: "Website tidak menyala", value: "website-down" },
  { name: "Kode / tampilan rusak", value: "broken-code" },
  { name: "Kendala lainnya", value: "other" }
];

const reportStatusChoices = [
  { name: "Baru", value: "baru" },
  { name: "Ditangani", value: "ditangani" },
  { name: "Ditutup", value: "ditutup" }
];

const contentFieldChoices = [
  { name: "Deskripsi beranda", value: "heroDescription" },
  { name: "Judul tentang kami", value: "aboutTitle" },
  { name: "Deskripsi tentang kami", value: "aboutDescription" },
  { name: "Nama kolaborasi", value: "collaborationName" },
  { name: "Deskripsi kolaborasi", value: "collaborationDescription" }
];

const commands = [
  new SlashCommandBuilder()
    .setName("stogra")
    .setDescription("Status, bantuan, dan layanan komunitas StograStore.")
    .addSubcommand((command) => command
      .setName("status")
      .setDescription("Periksa status website dan bot StograStore."))
    .addSubcommand((command) => command
      .setName("bantuan")
      .setDescription("Lihat tautan pusat bantuan StograStore."))
    .addSubcommand((command) => command
      .setName("lapor")
      .setDescription("Kirim laporan ke tim; laporan juga tersimpan di website.")
      .addStringOption((option) => option
        .setName("kategori")
        .setDescription("Pilih kategori kendala website.")
        .setRequired(true)
        .addChoices(...issueChoices))
      .addStringOption((option) => option
        .setName("uraian")
        .setDescription("Jelaskan kendala tanpa sandi, token, atau kode verifikasi.")
        .setRequired(true)
        .setMinLength(10)
        .setMaxLength(1000)))
    .addSubcommandGroup((group) => group
      .setName("admin")
      .setDescription("Perintah privat untuk admin yang telah diizinkan.")
      .addSubcommand((command) => command
        .setName("laporan")
        .setDescription("Lihat ringkasan dan laporan kendala terbaru."))
      .addSubcommand((command) => command
        .setName("keamanan")
        .setDescription("Tinjau peringatan keamanan website terbaru."))
      .addSubcommand((command) => command
        .setName("tindak-lanjut")
        .setDescription("Ubah status, petugas, dan catatan sebuah laporan.")
        .addStringOption((option) => option
          .setName("id")
          .setDescription("ID laporan yang terlihat pada daftar laporan.")
          .setRequired(true)
          .setMaxLength(36))
        .addStringOption((option) => option
          .setName("status")
          .setDescription("Status penanganan terbaru.")
          .setRequired(true)
          .addChoices(...reportStatusChoices))
        .addStringOption((option) => option
          .setName("catatan")
          .setDescription("Catatan tindak lanjut internal.")
          .setRequired(false)
          .setMaxLength(1000)))
      .addSubcommand((command) => command
        .setName("pengguna")
        .setDescription("Lihat sesi Discord yang saat ini masuk ke website."))
      .addSubcommand((command) => command
        .setName("darurat")
        .setDescription("Atur mode darurat website.")
        .addBooleanOption((option) => option
          .setName("aktif")
          .setDescription("Aktifkan atau nonaktifkan mode darurat.")
          .setRequired(true)))
      .addSubcommand((command) => command
        .setName("konten")
        .setDescription("Perbarui teks website yang tersedia.")
        .addStringOption((option) => option
          .setName("bagian")
          .setDescription("Pilih bagian website yang akan diperbarui.")
          .setRequired(true)
          .addChoices(...contentFieldChoices))
        .addStringOption((option) => option
          .setName("isi")
          .setDescription("Teks baru yang akan ditampilkan.")
          .setRequired(true)
          .setMaxLength(500))))
    .toJSON()
];

const state = {
  configured: false,
  connected: false,
  commandsRegistered: false,
  readyAt: null,
  lastError: ""
};

let client;
let callbacks;
let configuration;
let alertChannel;

function configuredIds(value) {
  return (value || "").split(",").map((id) => id.trim()).filter(Boolean);
}

function getDiscordBotStatus() {
  return {
    configured: state.configured,
    connected: state.connected,
    commandsRegistered: state.commandsRegistered,
    readyAt: state.readyAt,
    lastError: state.lastError,
    alertsConfigured: Boolean(configuration?.alertChannelId),
    adminAllowlistConfigured: Boolean(
      configuration?.adminUserIds.length || configuration?.adminRoleIds.length
    )
  };
}

function escapeMessage(value, maxLength = 500) {
  return String(value || "")
    .replace(/@/g, "@\u200b")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

async function getAlertChannel() {
  if (!client || !configuration?.alertChannelId) return null;
  const channel = alertChannel?.id === configuration.alertChannelId && alertChannel.isTextBased()
    ? alertChannel
    : await client.channels.fetch(configuration.alertChannelId);
  if (!channel?.isTextBased() || typeof channel.send !== "function" || channel.guildId !== configuration.guildId) {
    throw new Error("Channel not found or does not accept messages.");
  }
  const everyone = channel.guild.roles.everyone;
  const everyonePermissions = channel.permissionsFor(everyone);
  if (!everyonePermissions || everyonePermissions.has(PermissionFlagsBits.ViewChannel)) {
    throw new Error("The configured notification channel must be private.");
  }
  alertChannel = channel;
  return channel;
}

async function notifyReport(report) {
  const channel = await getAlertChannel();
  if (!channel) return false;
  const message = [
    "📨 **Laporan bantuan baru — StograStore**",
    `Kategori: ${escapeMessage(report.category, 50)}`,
    `ID: \`${escapeMessage(report.id, 36)}\``,
    `Asal: ${report.source === "discord" ? "perintah Discord" : "formulir website"}`,
    escapeMessage(report.message, 1200)
  ].join("\n");
  await channel.send({ content: message, allowedMentions: { parse: [] } });
  return true;
}

async function notifySecurityEvent(event) {
  if (!["warning", "high"].includes(event.severity)) return false;
  const channel = await getAlertChannel();
  if (!channel) return false;
  await channel.send({
    content: [
      `🛡️ **Peringatan keamanan website — ${escapeMessage(event.severity.toUpperCase(), 16)}**`,
      escapeMessage(event.title, 300),
      new Date(event.createdAt).toLocaleString("id-ID")
    ].join("\n"),
    allowedMentions: { parse: [] }
  });
  return true;
}

async function sendVerificationCode(discordUserId, code) {
  if (!client || !state.connected || !/^\d{17,20}$/.test(discordUserId)) return false;
  const user = await client.users.fetch(discordUserId);
  await user.send({
    content: [
      "**Kode verifikasi akun admin StograStore**",
      `Kode: \`${code}\``,
      "Masukkan kode ini hanya pada panel admin StograStore. Kode berlaku selama 5 menit. Jangan bagikan kepada siapa pun."
    ].join("\n"),
    allowedMentions: { parse: [] }
  });
  return true;
}

function isAllowedAdmin(interaction) {
  if (configuration.adminUserIds.includes(interaction.user.id)) return true;
  const roles = interaction.member?.roles;
  const roleIds = roles?.cache
    ? [...roles.cache.keys()]
    : Array.isArray(roles) ? roles : [];
  return roleIds.some((id) => configuration.adminRoleIds.includes(id));
}

async function reply(interaction, content) {
  const response = { content: escapeMessage(content, 1900), ephemeral: true, allowedMentions: { parse: [] } };
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply(response);
  } else {
    await interaction.reply(response);
  }
}

async function handlePublicCommand(interaction, command) {
  if (command === "status") {
    const status = callbacks.getStatus();
    const online = status.status === "ok";
    const bot = getDiscordBotStatus();
    await reply(interaction, [
      `${online ? "🟢" : "🟠"} Website: ${status.maintenanceMode ? "mode darurat aktif" : online ? "merespons normal" : "perlu diperiksa"}`,
      `Monitor web: ${status.securityStatus === "attention" ? "perlu ditinjau admin" : "aktif"}`,
      `Bot Discord: ${bot.connected ? "terhubung" : bot.configured ? "sedang menghubungkan" : "belum diaktifkan"}`
    ].join("\n"));
    return;
  }
  if (command === "bantuan") {
    await reply(interaction, `Pusat bantuan: ${configuration.publicSiteUrl}/bantuan.html\nStatus layanan: ${configuration.publicSiteUrl}/discord.html\nGunakan \`/stogra lapor\` untuk mengirim laporan; laporan juga masuk ke website.`);
    return;
  }
  if (command === "lapor") {
    if (!callbacks.allowDiscordReport(interaction.user.id)) {
      await reply(interaction, "Batas laporan melalui Discord tercapai. Silakan tunggu sebelum mengirim laporan lagi.");
      return;
    }
    const category = interaction.options.getString("kategori", true);
    const message = interaction.options.getString("uraian", true);
    const report = await callbacks.createReport(category, message, "discord");
    let notified = false;
    try {
      notified = await notifyReport(report);
    } catch {
      callbacks.recordSecurityEvent("discord_report_notification_failed", "warning", "Bot tidak berhasil meneruskan laporan baru ke channel privat.");
    }
    await reply(interaction, `Laporan **${report.id}** tersimpan di website.${notified ? " Tim juga telah diberi tahu di Discord." : " Notifikasi Discord belum terkirim; laporan tetap tersedia di panel admin website."}`);
    return;
  }
  await reply(interaction, "Perintah tidak dikenal. Gunakan `/stogra bantuan`.");
}

async function handleAdminCommand(interaction, command) {
  if (!isAllowedAdmin(interaction)) {
    callbacks.recordSecurityEvent("discord_admin_command_denied", "warning", "Perintah admin Discord ditolak karena akun tidak ada di allowlist.");
    await reply(interaction, "Perintah ini hanya tersedia bagi admin Discord yang diizinkan.");
    return;
  }
  if (!callbacks.allowAdminCommand(interaction.user.id)) {
    await reply(interaction, "Perintah admin sedang dibatasi. Silakan tunggu sebentar lalu coba lagi.");
    return;
  }

  if (command === "laporan") {
    const reports = callbacks.getReports();
    const counts = { baru: 0, ditangani: 0, ditutup: 0 };
    reports.forEach((report) => { counts[report.status] = (counts[report.status] || 0) + 1; });
    const latest = reports.slice(0, 5).map((report) =>
      `• ${report.id} · ${report.category} · ${report.status} · ${escapeMessage(report.message, 150)}`
    );
    await reply(interaction, [
      `Laporan: ${reports.length} total · ${counts.baru} baru · ${counts.ditangani} ditangani · ${counts.ditutup} ditutup.`,
      ...latest,
      `Kelola laporan lengkap: ${configuration.publicSiteUrl}/admin.html`
    ].join("\n"));
    callbacks.recordSecurityEvent("discord_admin_reports_viewed", "info", "Admin melihat ringkasan laporan melalui Discord.");
    return;
  }

  if (command === "keamanan") {
    const events = callbacks.getSecurityEvents();
    const entries = events.slice(0, 8).map((event) =>
      `• ${escapeMessage(event.severity.toUpperCase(), 12)} · ${escapeMessage(event.title, 180)} · ${new Date(event.createdAt).toLocaleString("id-ID")}`
    );
    await reply(interaction, [
      `Peringatan keamanan tersimpan: ${events.length}.`,
      ...entries,
      "Monitor hanya memeriksa server website; rincian sesi/perangkat pengunjung tidak dipindai."
    ].join("\n"));
    callbacks.recordSecurityEvent("discord_admin_security_viewed", "info", "Admin meninjau log keamanan melalui Discord.");
    return;
  }

  if (command === "tindak-lanjut") {
    const id = interaction.options.getString("id", true);
    const status = interaction.options.getString("status", true);
    const note = interaction.options.getString("catatan") || "";
    const report = await callbacks.updateReport(id, { status, note, assignee: interaction.user.username }, `discord:${interaction.user.id}`);
    callbacks.recordSecurityEvent("discord_report_updated", "info", "Admin memperbarui tindak lanjut laporan melalui Discord.");
    await reply(interaction, `Laporan ${report.id} diperbarui: **${report.status}**. ${configuration.publicSiteUrl}/admin.html`);
    return;
  }

  if (command === "pengguna") {
    const users = callbacks.getActiveDiscordUsers();
    const entries = users.slice(0, 12).map((user) =>
      `• ${escapeMessage(user.username, 80)} · ID ${escapeMessage(user.id, 24)} · sesi sampai ${new Date(user.expiresAt).toLocaleTimeString("id-ID")}`
    );
    await reply(interaction, [
      `Sesi login Discord aktif di website: ${users.length}.`,
      ...entries,
      users.length > entries.length ? `Dan ${users.length - entries.length} sesi lain.` : "",
      "Daftar ini hanya tersedia untuk admin yang diizinkan; sesi hilang saat server dimulai ulang."
    ].filter(Boolean).join("\n"));
    callbacks.recordSecurityEvent("discord_admin_sessions_viewed", "info", "Admin melihat sesi Discord aktif melalui Discord.");
    return;
  }

  if (command === "darurat") {
    const enabled = interaction.options.getBoolean("aktif", true);
    const systemState = await callbacks.setMaintenanceMode(enabled, `Discord ${interaction.user.username}`);
    callbacks.recordSecurityEvent(
      "discord_maintenance_changed",
      "warning",
      `Admin Discord ${enabled ? "mengaktifkan" : "menonaktifkan"} mode darurat website.`
    );
    await reply(interaction, `Mode darurat ${systemState.maintenanceMode ? "diaktifkan" : "dinonaktifkan"}. Status website diperbarui.`);
    return;
  }

  if (command === "konten") {
    const field = interaction.options.getString("bagian", true);
    const value = interaction.options.getString("isi", true);
    await callbacks.updateContent(field, value);
    callbacks.recordSecurityEvent("discord_content_updated", "warning", "Admin memperbarui konten website melalui Discord.");
    await reply(interaction, `Konten website berhasil diperbarui. ${configuration.publicSiteUrl}/`);
  }
}

async function handleInteraction(interaction) {
  if (!interaction.isChatInputCommand() || interaction.commandName !== "stogra") return;
  if (interaction.guildId !== configuration.guildId) {
    await reply(interaction, "Perintah ini hanya tersedia di server Discord resmi StograStore.");
    return;
  }
  const group = interaction.options.getSubcommandGroup(false);
  if (group === "admin") {
    await handleAdminCommand(interaction, interaction.options.getSubcommand());
    return;
  }
  await handlePublicCommand(interaction, interaction.options.getSubcommand());
}

async function startDiscordBot(options, serviceCallbacks) {
  configuration = {
    token: options.token || "",
    guildId: options.guildId || "",
    alertChannelId: options.alertChannelId || "",
    adminUserIds: configuredIds(options.adminUserIds),
    adminRoleIds: configuredIds(options.adminRoleIds),
    publicSiteUrl: (options.publicSiteUrl || "http://localhost:3000").replace(/\/+$/, "")
  };
  callbacks = serviceCallbacks;
  state.configured = Boolean(configuration.token && configuration.guildId);
  state.connected = false;
  state.commandsRegistered = false;
  state.lastError = "";
  if (!state.configured) return getDiscordBotStatus();

  client = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.once(Events.ClientReady, async (readyClient) => {
    state.connected = true;
    state.readyAt = new Date().toISOString();
    state.lastError = "";
    try {
      const rest = new REST({ version: "10" }).setToken(configuration.token);
      await rest.put(Routes.applicationGuildCommands(readyClient.user.id, configuration.guildId), { body: commands });
      state.commandsRegistered = true;
    } catch (error) {
      state.lastError = "command-registration-failed";
      process.stderr.write(`Discord bot: perintah tidak berhasil didaftarkan (${error.code || error.status || "unknown"}).\n`);
    }
  });
  client.on(Events.ShardDisconnect, () => {
    state.connected = false;
    state.commandsRegistered = false;
  });
  client.on(Events.ShardReady, () => {
    state.connected = true;
  });
  client.on(Events.InteractionCreate, (interaction) => {
    handleInteraction(interaction).catch(async (error) => {
      callbacks.recordSecurityEvent("discord_command_failed", "warning", "Perintah Discord tidak berhasil diproses.");
      process.stderr.write(`Discord bot: perintah gagal (${error.code || error.status || "unknown"}).\n`);
      try {
        await reply(interaction, "Perintah belum dapat diproses. Silakan periksa koneksi layanan atau lanjutkan melalui panel admin website.");
      } catch {
        return;
      }
    });
  });
  client.on(Events.Error, (error) => {
    state.lastError = "gateway-error";
    process.stderr.write(`Discord bot: koneksi mengalami gangguan (${error.code || "unknown"}).\n`);
  });

  try {
    await client.login(configuration.token);
  } catch (error) {
    state.connected = false;
    state.lastError = "login-failed";
    process.stderr.write(`Discord bot: login gagal (${error.code || error.status || "unknown"}). Periksa token dan izin aplikasi.\n`);
  }
  return getDiscordBotStatus();
}

async function stopDiscordBot() {
  if (client) {
    client.destroy();
    client = null;
  }
  state.connected = false;
  state.commandsRegistered = false;
}

module.exports = {
  getDiscordBotStatus,
  notifyReport,
  notifySecurityEvent,
  sendVerificationCode,
  startDiscordBot,
  stopDiscordBot
};
