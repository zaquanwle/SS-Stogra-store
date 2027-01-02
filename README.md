# StograStore Community

Website komunitas ini memakai Node.js untuk menyimpan konten/laporan dan melindungi panel admin. Bot Discord opsional memakai discord.js; semua fitur tetap berjalan sebagai website jika bot belum dikonfigurasi.

## Menjalankan lokal

1. Pastikan Node.js 20 atau lebih baru terpasang.
2. Buka terminal di folder proyek.
3. Siapkan atau pulihkan nama akun, sandi, dan Discord ID admin dengan `npm.cmd run admin:setup` (PowerShell Windows) atau `npm run admin:setup`. Sandi diminta tanpa ditampilkan dan disimpan sebagai hash scrypt ke `.env`.
4. Jalankan `node server.js` atau `npm.cmd start`.
5. Buka `http://localhost:3000`, panel admin di `/admin.html`, dan pusat bantuan di `/bantuan.html`.

Jika pengaturan sandi diubah saat server masih berjalan, mulai ulang server agar konfigurasi baru dimuat. Gunakan alamat dan port yang sama saat membuka website dan panel admin.

Jangan membuka `index.html` langsung dengan `file://`; website menggunakan API lokal dari server Node.js.

## Publikasikan halaman statis di GitHub Pages

Repository ini menyertakan workflow `.github/workflows/deploy-pages.yml`. Setelah project di-push ke repository GitHub:

1. Buka **Settings → Pages** pada repository.
2. Di **Build and deployment**, pilih **GitHub Actions** sebagai source.
3. Pastikan workflow berjalan pada branch `main` atau `master`. Setelah sukses, buka URL Pages yang tercantum pada Settings atau hasil deployment.

Workflow hanya memublikasikan HTML, CSS, JavaScript, dan konten publik `data/site-content.json`; file backend, `.env`, token, laporan privat, serta akun admin tidak ikut dipublikasikan. Halaman statis tetap menampilkan forum dan tautan komunitas. GitHub Pages tidak menjalankan API/backend, jadi gunakan alamat Cloudflare Pages di bawah untuk fitur login, laporan, bio tersimpan, panel admin, dan bot Discord.

## Hosting website dan backend gratis di Cloudflare

Cloudflare Pages menyajikan website sekaligus menjalankan Pages Functions sebagai API. D1 menyimpan profil, laporan, pengaturan, akun admin tambahan, sesi, dan log secara persisten. Supabase Auth memverifikasi sandi admin agar Worker Free tidak perlu menjalankan hash sandi yang mahal. GitHub Pages tetap dapat dipakai sebagai versi statis; fitur backend hanya aktif pada alamat Cloudflare Pages.

### Persiapan database dan deployment pertama

1. Buat akun Cloudflare dan autentikasi Wrangler:
   ```powershell
   npx wrangler login
   ```
2. Buat project Pages bernama `stograstore`:
   ```powershell
   npx wrangler pages project create stograstore --production-branch main
   ```
3. Buat D1 database:
   ```powershell
   npx wrangler d1 create stograstore
   ```
   Salin `database_id` yang ditampilkan. Ganti ID contoh pada `wrangler.toml` untuk deployment manual.
4. Terapkan skema database:
   ```powershell
   npx wrangler d1 migrations apply stograstore --remote
   ```
5. Buat project Supabase gratis dan salin Project URL, publishable/anon key, serta secret/service_role key dari pengaturan API project. Kunci service role hanya digunakan server; jangan pernah masukkan ke HTML, JavaScript frontend, atau repository.
6. Siapkan akun admin awal secara lokal:
   ```powershell
   npm.cmd run cloudflare:admin:setup
   ```
   Wizard interaktif meminta konfigurasi Supabase, nama akun, sandi, dan Discord ID. Wizard membuat user Supabase dengan email sintetis berakhiran `@stograstore.invalid` (tidak menerima email); sandi tidak disimpan di D1 atau `.dev.vars`. Konfigurasi server disimpan ke `.dev.vars`, bukan ke Git. Jalankan ulang wizard untuk mengganti sandi akun awal.
7. Tambahkan konfigurasi Discord yang dijelaskan di bagian berikutnya ke `.dev.vars`, lalu unggah variabel rahasia ke Pages:
   ```powershell
   npx wrangler pages secret bulk .dev.vars --project-name stograstore
   ```
   Alternatifnya, masukkan setiap variabel di **Cloudflare Dashboard → Workers & Pages → stograstore → Settings → Variables and Secrets**.
8. Build dan deploy:
   ```powershell
   npm.cmd run cloudflare:build
   npm.cmd run cloudflare:deploy
   ```
   Buka URL `*.pages.dev` yang diberikan Cloudflare. Uji fitur backend pada alamat itu, bukan alamat GitHub Pages.

`wrangler.toml` mengikat database sebagai `DB`. Jangan mengganti nama binding tanpa mengubah fungsi di `functions/[[path]].js`.

### Hubungkan Discord

Tambahkan variabel berikut ke `.dev.vars` sebelum mengunggah secrets. Gunakan nilai dari Discord Developer Portal; jangan masukkan token ke HTML, JavaScript frontend, atau repository.

```text
DISCORD_APPLICATION_ID=
DISCORD_PUBLIC_KEY=
DISCORD_BOT_TOKEN=
DISCORD_GUILD_ID=
DISCORD_ALERT_CHANNEL_ID=
DISCORD_ADMIN_USER_IDS=
DISCORD_ADMIN_ROLE_IDS=
DISCORD_CLIENT_ID=
DISCORD_CLIENT_SECRET=
DISCORD_REDIRECT_URI=https://stograstore.pages.dev/auth/discord/callback
DISCORD_INVITE_URL=https://discord.gg/S9HUCpU5T6
PUBLIC_SITE_URL=https://stograstore.pages.dev
```

Ganti `stograstore.pages.dev` sesuai alamat project. Di Discord Developer Portal, atur:

- OAuth2 redirect URL ke nilai `DISCORD_REDIRECT_URI`.
- **Interactions Endpoint URL** ke `https://<alamat-pages>/api/discord/interactions`.
- Bot sudah diundang ke server dengan izin minimum yang dibutuhkan; akun penerima kode harus mengizinkan DM dari bot.

Daftarkan slash command setelah `.dev.vars` berisi `DISCORD_BOT_TOKEN`, `DISCORD_APPLICATION_ID`, dan `DISCORD_GUILD_ID`:

```powershell
npm.cmd run cloudflare:discord:register
```

Untuk deployment otomatis dari GitHub Actions, buat repository secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, dan `CLOUDFLARE_D1_DATABASE_ID` (ID database yang keluar dari `wrangler d1 create`). Token Cloudflare memerlukan izin mengelola Pages dan D1. Workflow akan mengisi binding D1 sementara pada runner, menerapkan migrasi yang belum dijalankan, menerbitkan website dan Pages Functions, lalu memeriksa endpoint kesehatan backend. Project Pages bernama `stograstore` dan database D1 harus dibuat sekali terlebih dahulu. Workflow GitHub Pages yang terpisah tetap menerbitkan versi statis tanpa backend.

### Pindahkan data dari server lokal

Jika ingin memindahkan laporan, profil, pengaturan, dan log lokal:

```powershell
npm.cmd run cloudflare:data:export
npx wrangler d1 execute stograstore --remote --file data/cloudflare-import-private.sql
```

File SQL hasil ekspor berisi data privat dan diabaikan Git. Jangan membagikan atau mengunggahnya ke repository. Akun admin tambahan lokal tidak diekspor karena hash sandi lokal memakai format berbeda; buat ulang akun tersebut melalui panel setelah admin awal Cloudflare aktif.

### Batas versi gratis

- Supabase Auth Free menangani verifikasi sandi; D1 hanya menyimpan ID user Supabase dan email sintetis, bukan sandi atau hash sandi. Project Supabase Free dapat dijeda setelah tidak aktif; login admin akan menunggu sampai project aktif kembali. Periksa [harga Supabase](https://supabase.com/pricing) dan status project.
- Simpan `SUPABASE_SERVICE_ROLE_KEY` sebagai secret server-only. Jangan menambahkannya ke konfigurasi `PUBLIC_*`, HTML, JavaScript browser, atau GitHub Pages.
- API berjalan saat diminta; tidak ada proses bot Gateway yang terus tersambung. Bot memproses slash command melalui endpoint Discord Interactions dan mengirim DM/notifikasi melalui Discord REST API.
- Bot tidak melakukan pemantauan real-time tanpa henti. Monitor hanya dapat menilai permintaan dan status API; website tidak dapat memindai perangkat atau Wi-Fi pengunjung.
- Paket Workers Free dan D1 memiliki kuota. Periksa [batas Workers](https://developers.cloudflare.com/workers/platform/limits/), [harga Workers](https://developers.cloudflare.com/workers/platform/pricing/), dan [harga D1](https://developers.cloudflare.com/d1/platform/pricing/) sebelum penggunaan meningkat.
- File `.dev.vars`, `.env`, token, hash sandi, dan SQL privat jangan pernah dimasukkan ke Git. GitHub Pages statis tidak boleh digunakan untuk memasukkan atau menyimpan sandi.

## Konten dan keamanan

- Admin mengubah deskripsi, kolaborasi, delapan kategori forum, dan tautan sosial melalui panel, tanpa mengedit HTML. Data publik tersimpan di `data/site-content.json`.
- Laporan dukungan yang dapat dikirim hanya: website tidak menyala, tampilan rusak, dan kendala lainnya. Panduan Wi-Fi, keamanan perangkat, dan akses perangkat disediakan terpisah; website tidak dapat memindai perangkat.
- Laporan dukungan tersimpan di `data/support-reports.json` dan hanya dapat dibaca admin. Admin dapat memberi status, petugas, dan catatan tindak lanjut, lalu mengekspor laporan dan log keamanan.
- Mode darurat hanya dapat diaktifkan admin. Saat aktif, halaman utama dibatasi; status, bantuan, laporan, dan panel admin tetap tersedia. Mode ini tidak aktif otomatis karena deteksi perangkat pengunjung tidak tersedia bagi website.
- Pada deployment Node.js, akun admin tambahan dan status mode darurat disimpan secara privat di `data/admin-accounts.json` dan `data/system-state.json`. Akun utama tetap dikelola oleh pemilik server.
- Profil komunitas Discord memakai halaman `/profil.html`. Bio StograStore disimpan per ID Discord di `data/user-profiles.json`; izin OAuth yang dipakai tidak memberikan akses ke bio asli Discord.
- Monitor membatasi sekitar 240 request per IP per menit, mencatat probe ke file privat, percobaan login admin gagal/berulang, CSRF/origin yang ditolak, dan spam laporan. Notifikasi admin berukuran kecil mengarah ke feed keamanan. Ini bukan jaminan anti-DDoS/WAF; gunakan firewall/CDN/WAF pada host untuk serangan jaringan besar.
- `.env` berisi konfigurasi lokal dan dikecualikan dari Git. Jangan mengirim atau menerbitkannya.
- Login admin Cloudflare memerlukan nama akun, sandi Supabase Auth, lalu kode acak berumur 5 menit yang dikirim bot ke Discord ID yang terhubung. Akun tambahan menghubungkan Discord ID ketika dibuat; akun utama disiapkan lewat `npm.cmd run cloudflare:admin:setup`. Supabase memverifikasi sandi; D1 tidak menyimpan sandi atau hash-nya. Sesi admin memakai cookie HttpOnly, CSRF token, dan pembatasan percobaan login. Server Node.js lokal tetap memakai setup terpisah `npm.cmd run admin:setup` dan hash scrypt di `.env`.
- Untuk hosting publik, wajib gunakan HTTPS. Di balik reverse proxy HTTPS yang dipercaya, atur `TRUST_PROXY=true`.
- Server lokal hanya bind ke `127.0.0.1`. Untuk deployment container/reverse proxy, atur `HOST=0.0.0.0` dan batasi akses melalui proxy/firewall.
- Halaman status mendeteksi gangguan server dan error JavaScript yang berjalan, tetapi bukan antivirus dan tidak dapat memindai/memperbaiki Wi-Fi atau perangkat pengunjung.

## Discord

- ID server, ikon, banner, dan undangan publik berada di `.env`.
- Widget anggota online hanya bekerja jika Server Widget diaktifkan pada pengaturan server Discord.
- Login OAuth membutuhkan Discord Application Client ID dan Client Secret di `.env`, serta callback `DISCORD_REDIRECT_URI` yang sama persis dengan URL callback di Discord Developer Portal. Rahasia hanya dibaca server; jangan pernah memasukkannya ke HTML/JavaScript browser. Login profil hanya meminta scope `identify`; tombol profil tersedia di header.
- OAuth hanya meminta scope `identify` dan menampilkan identitas Discord. Widget server dan undangan publik tidak memerlukan bot token. Slash command menggunakan bot Discord terpisah; jangan pernah mengekspos bot token ke frontend.
- Halaman `/discord.html` menampilkan status website, widget komunitas, dan koneksi bot. Pemeriksaan hanya mencakup layanan web; halaman tidak dapat memindai perangkat, Wi-Fi, email, atau antivirus.
- Untuk mengaktifkan bot: undang aplikasi bot ke guild StograStore dengan scope `bot` dan `applications.commands`, izin minimum View Channels/Send Messages pada satu channel admin privat, lalu jalankan `npm.cmd run discord:setup` di PowerShell interaktif. Wizard meminta token tanpa menampilkannya serta ID guild/channel dan allowlist admin, lalu menyimpan semuanya ke `.env`. Mulai ulang server sesudah konfigurasi. Untuk menerima kode, akun Discord perlu membuka izin DM dari anggota server.
- Atur akses administrator melalui `DISCORD_ADMIN_USER_IDS` dan/atau `DISCORD_ADMIN_ROLE_IDS`. Perintah admin ditolak jika akun tidak ada di allowlist. Perintah tersedia: `/stogra status`, `/stogra bantuan`, `/stogra lapor`, `/stogra admin laporan`, `/stogra admin tindak-lanjut`, `/stogra admin pengguna`, `/stogra admin darurat`, dan `/stogra admin konten`.
- Kode verifikasi admin dibuat oleh website dan dikirim oleh bot melalui DM. Bot hanya mengirim kode tersebut—bukan sandi atau kode dari Gmail. Akun Discord penerima perlu mengizinkan DM dari bot.
- Laporan yang dikirim melalui website atau `/stogra lapor` disimpan di `data/support-reports.json`; jika bot dan channel privat tersedia, bot meneruskan pemberitahuan tanpa mention otomatis. Peringatan keamanan berisi ringkasan, bukan alamat IP/token. Batasi akses channel notifikasi kepada staf.
- Sesi Discord website bersifat sementara dan hilang saat server dimulai ulang. Daftar sesi hanya diberikan ke panel admin atau perintah Discord admin yang telah diizinkan.
- Jangan pernah mengirim sandi, token, atau kode verifikasi Gmail/layanan lain melalui bot. Kode admin yang dikirim bot dibuat khusus oleh website, hanya untuk menyelesaikan login StograStore, dan tidak boleh dibagikan.

## Pemeriksaan

Jalankan tes dengan `node --test`.
