SISMI - Sistem Inventarisasi Stasiun Geofisika Saumlaki (v35)
=============================================================

1. CARA MENJALANKAN APLIKASI
----------------------------
A. Mode Lokal (1 PC Saja)
   - Klik dua kali `run.bat`.
   - Aplikasi akan otomatis menyiapkan environment Python (venv), memasang library,
     dan membuka jendela aplikasi SISMI di komputer tersebut (`http://127.0.0.1:5055`).

B. Mode Server Jaringan / Wi-Fi (Multi-PC & HP)
   - Pertama kali saja: Klik kanan `run_another.bat` -> pilih "Run as administrator"
     agar izin port 5055 di Windows Firewall terbuka otomatis.
   - Server akan berjalan di background (jendela CMD menampilkan tautan IP akses
     seperti `http://192.168.x.x:5055` dan jendela CMD boleh ditutup).
   - Auto-Start aktif otomatis: jika PC Server mati atau direstart, server SISMI
     otomatis menyala kembali di background saat Windows masuk desktop.
   - Cara mematikan server: Klik dua kali `run_another.bat` sekali lagi. Server
     dan Auto-Start akan dinonaktifkan hingga Anda menyalakannya kembali.


2. STRUKTUR DATA & PEMINDAHAN FOLDER
------------------------------------
- Seluruh database (`kepegawaian.db`), foto profil, berkas surat, dan arsip log
  tersimpan di dalam folder `data/` menggunakan path relatif.
- Anda bebas memindahkan atau mengganti nama folder utama proyek (misal `BERKAS`)
  ke PC Server mana pun tanpa merusak tautan data.
- Logo instansi otomatis dimuat dari `templates/smi-logo.png`.


3. FITUR KEAMANAN & SESI TUNGGAL
--------------------------------
- Single Active Login (Seperti SAKTI / WhatsApp Web / Game Online):
  1 akun hanya dapat aktif pada 1 perangkat dan 1 tab browser dalam satu waktu.
  Jika akun yang sama login atau dibuka di PC/HP lain maupun di tab browser baru,
  sesi di tempat lama otomatis keluar disertai pop-up peringatan:
  "Sesi Anda berakhir, login baru terdeteksi."
- Seluruh password akun di database wajib terenkripsi hash (`pbkdf2:sha256`) dan
  dijaga dengan trigger SQLite.
- Akun dengan password acak bawaan (`BMKG-...`) otomatis mendapat pengingat ganti
  password saat login.
- Mendukung autentikasi dua langkah (2FA Google Authenticator) dan auto-logout
  setelah 2 jam tanpa aktivitas.


4. PEMULIHAN PASSWORD ADMIN DARURAT
-----------------------------------
- Dari dalam aplikasi: Buka menu Pengaturan -> Akun Saya -> klik "Lupa password?".
- Dari PC Server (jika terkunci penuh): Buka folder `env/` lalu jalankan
  `reset_pass.bat` (otomatis mengarah ke folder induk proyek untuk mereset akun
  Admin ke password awal dan menonaktifkan 2FA sementara).
