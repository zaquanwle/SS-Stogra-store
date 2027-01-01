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

## Konten dan keamanan

- Admin mengubah deskripsi, kolaborasi, delapan kategori forum, dan tautan sosial melalui panel, tanpa mengedit HTML. Data publik tersimpan di `data/site-content.json`.
- Laporan dukungan yang dapat dikirim hanya: website tidak menyala, tampilan rusak, dan kendala lainnya. Panduan Wi-Fi, keamanan perangkat, dan akses perangkat disediakan terpisah; website tidak dapat memindai perangkat.
- Laporan dukungan tersimpan di `data/support-reports.json` dan hanya dapat dibaca admin. Admin dapat memberi status, petugas, dan catatan tindak lanjut, lalu mengekspor laporan dan log keamanan.
- Mode darurat hanya dapat diaktifkan admin. Saat aktif, halaman utama dibatasi; status, bantuan, laporan, dan panel admin tetap tersedia. Mode ini tidak aktif otomatis karena deteksi perangkat pengunjung tidak tersedia bagi website.
- Akun admin tambahan dan status mode darurat disimpan secara privat di `data/admin-accounts.json` dan `data/system-state.json`. Akun utama tetap dikelola oleh pemilik server.
- Monitor membatasi sekitar 240 request per IP per menit, mencatat probe ke file privat, percobaan login admin gagal/berulang, CSRF/origin yang ditolak, dan spam laporan. Notifikasi admin berukuran kecil mengarah ke feed keamanan. Ini bukan jaminan anti-DDoS/WAF; gunakan firewall/CDN/WAF pada host untuk serangan jaringan besar.
- `.env` berisi konfigurasi lokal dan dikecualikan dari Git. Jangan mengirim atau menerbitkannya.
- Login admin memerlukan nama akun, sandi, lalu kode acak berumur 5 menit yang dikirim bot ke Discord ID yang terhubung. Akun tambahan menghubungkan Discord ID ketika dibuat; akun utama mengaturnya lewat `npm.cmd run admin:setup`. Sesi admin memakai cookie HttpOnly, CSRF token, pembatasan percobaan login, dan sandi yang di-hash dengan scrypt. Sesi/kode verifikasi sementara disimpan di memori; server satu-instance direkomendasikan untuk setup ini.
- Untuk hosting publik, wajib gunakan HTTPS. Di balik reverse proxy HTTPS yang dipercaya, atur `TRUST_PROXY=true`.
- Server lokal hanya bind ke `127.0.0.1`. Untuk deployment container/reverse proxy, atur `HOST=0.0.0.0` dan batasi akses melalui proxy/firewall.
- Halaman status mendeteksi gangguan server dan error JavaScript yang berjalan, tetapi bukan antivirus dan tidak dapat memindai/memperbaiki Wi-Fi atau perangkat pengunjung.

## Discord

- ID server, ikon, banner, dan undangan publik berada di `.env`.
- Widget anggota online hanya bekerja jika Server Widget diaktifkan pada pengaturan server Discord.
- Login OAuth membutuhkan Discord Application Client ID dan Client Secret di `.env`, serta callback `DISCORD_REDIRECT_URI` yang sama persis dengan URL callback di Discord Developer Portal. Rahasia hanya dibaca server; jangan pernah memasukkannya ke HTML/JavaScript browser.
- OAuth hanya meminta scope `identify` dan menampilkan identitas Discord. Widget server dan undangan publik tidak memerlukan bot token. Slash command menggunakan bot Discord terpisah; jangan pernah mengekspos bot token ke frontend.
- Halaman `/discord.html` menampilkan status website, widget komunitas, dan koneksi bot. Pemeriksaan hanya mencakup layanan web; halaman tidak dapat memindai perangkat, Wi-Fi, email, atau antivirus.
- Untuk mengaktifkan bot: undang aplikasi bot ke guild StograStore dengan scope `bot` dan `applications.commands`, izin minimum View Channels/Send Messages pada satu channel admin privat, lalu jalankan `npm.cmd run discord:setup` di PowerShell interaktif. Wizard meminta token tanpa menampilkannya serta ID guild/channel dan allowlist admin, lalu menyimpan semuanya ke `.env`. Mulai ulang server sesudah konfigurasi.
- Atur akses administrator melalui `DISCORD_ADMIN_USER_IDS` dan/atau `DISCORD_ADMIN_ROLE_IDS`. Perintah admin ditolak jika akun tidak ada di allowlist. Perintah tersedia: `/stogra status`, `/stogra bantuan`, `/stogra lapor`, `/stogra admin laporan`, `/stogra admin tindak-lanjut`, `/stogra admin pengguna`, `/stogra admin darurat`, dan `/stogra admin konten`.
- Kode verifikasi admin dibuat oleh website dan dikirim oleh bot melalui DM. Bot hanya mengirim kode tersebut—bukan sandi atau kode dari Gmail. Akun Discord penerima perlu mengizinkan DM dari bot.
- Laporan yang dikirim melalui website atau `/stogra lapor` disimpan di `data/support-reports.json`; jika bot dan channel privat tersedia, bot meneruskan pemberitahuan tanpa mention otomatis. Peringatan keamanan berisi ringkasan, bukan alamat IP/token. Batasi akses channel notifikasi kepada staf.
- Sesi Discord website bersifat sementara dan hilang saat server dimulai ulang. Daftar sesi hanya diberikan ke panel admin atau perintah Discord admin yang telah diizinkan.
- Jangan meneruskan kode Gmail, OTP, kata sandi, atau token melalui bot/Discord. StograStore tidak terhubung untuk menerima atau membaca kredensial Gmail.

## Pemeriksaan

Jalankan tes dengan `node --test`.
