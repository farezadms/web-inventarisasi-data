# SISMI — Sistem Inventarisasi Stasiun Geofisika Saumlaki

Aplikasi web & desktop lokal untuk manajemen struktur organisasi, Daftar Riwayat Hidup (DRH) pegawai, pengarsipan surat/dokumen digital, buku tamu terintegrasi Google Form/Sheets, log aktivitas, dan tema kustom **Liquid Glass** (Light & Dark Mode + 11 palet warna).

## Fitur Utama
- **Struktur Organisasi & DRH Pegawai:** Bagan organisasi interaktif, galeri foto profil (crop, unduh, shuffle, hapus dengan fitur *Urungkan*), status mutasi, dan perhitungan masa kerja otomatis.
- **Arsip Surat & Kategori:** Unggah PDF/DOCX/Gambar dengan deteksi otomatis nomor & tanggal surat, preview tab baru, arsip umum (*Lain-lain*), dan pemindahan berkas antar pegawai/kategori.
- **Buku Tamu Digital:** Generator QR Code Google Form, sinkronisasi otomatis Google Sheets, dan tautan WhatsApp langsung.
- **Tema & Tampilan:** Mode Terang / Gelap, gaya **Default** & **Liquid Glass** (slider opasitas 1%–90%), 11 palet warna termasuk **Monochrome**, serta watermark supergrafis dinamis.
- **Keamanan Berlapis:** Hash password `pbkdf2:sha256` (dijaga trigger SQLite), 2FA (TOTP Google Authenticator), *Single Active Session* (1 perangkat & 1 tab), *rate-limiter* login, proteksi CSRF, XSS, SQL Injection, SSRF, Path Traversal, dan HTTP Security Headers.

## Struktur Folder
```text
SISMI-BMKG/
├── app.py                     # Server backend Flask + Waitress
├── desktop_app.py             # Launcher jendela aplikasi desktop
├── requirements.txt           # Daftar dependensi Python
├── run.bat / run.sh           # Jalankan aplikasi & server (Windows / Linux & macOS)
├── templates/                 # Template HTML
├── static/                    # CSS, JS, dan aset supergrafis
├── data/                      # Database & upload lokal (otomatis di-ignore oleh Git)
├── tools/                     # Skrip utilitas & reset darurat password Admin
├── GITHUB/                    # Skrip developer untuk push update versi ke GitHub
└── GITHUB GET UPDATE/         # Skrip server/pengguna untuk tarik update (Git atau ZIP)
```

## Cara Menjalankan

### Windows
1. Pastikan **Python 3.10+** sudah terpasang (centang *Add Python to PATH*).
2. Klik dua kali **`run.bat`** (pertama kali di PC baru: klik kanan → *Run as administrator* agar port `5055` di Windows Firewall otomatis terbuka).
3. Jendela aplikasi terbuka otomatis, dan CMD menampilkan tautan akses untuk PC/HP lain di jaringan Wi-Fi yang sama (`http://192.168.x.x:5055`).

### Linux / macOS
```bash
chmod +x run.sh
./run.sh
```

> **Akun Awal (Default):**
> - Admin: `superadmin` / `bmkg2026`
> - Pegawai: `pegawai` / `pegawai123`
>
> Sistem otomatis meminta ganti password saat login pertama. Untuk pemulihan darurat di PC Server, jalankan `tools/reset_pass.bat` (Windows) atau `tools/reset_pass.sh` (Linux/macOS).

## Alur Update via GitHub (Cross-OS)
- **Untuk Developer (Push Update):** Jalankan `GITHUB/update_version.bat` (Windows) atau `GITHUB/update_version.sh` (Linux/macOS). Folder `data/`, `venv/`, dan `config.local` otomatis dilindungi `.gitignore` sehingga tidak pernah ikut terunggah.
- **Untuk PC Server / Pengguna (Tarik Update):** Jalankan `GITHUB GET UPDATE/get_git_update.bat` (Windows) atau `GITHUB GET UPDATE/get_git_update.sh` (Linux/macOS). Bekerja otomatis baik menggunakan `git pull` maupun unduh arsip `.zip` langsung (tanpa perlu memasang Git), serta **tidak menimpa** folder `data/`, `venv/`, maupun `config.local`.
