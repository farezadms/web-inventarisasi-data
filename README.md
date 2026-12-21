# SISMI - Sistem Inventarisasi Stasiun Geofisika Saumlaki

Aplikasi web dan desktop lokal untuk manajemen struktur organisasi, Daftar Riwayat Hidup (DRH) pegawai, pengarsipan surat/dokumen digital, buku tamu terintegrasi Google Form/Sheets, log aktivitas, dan tema kustom **Liquid Glass** (Light & Dark Mode + 11 palet warna).

## Fitur Utama
- **Struktur Organisasi & DRH Pegawai:** Bagan organisasi interaktif, galeri foto profil (crop, unduh, shuffle, hapus dengan fitur *Urungkan*), status mutasi, dan perhitungan masa kerja otomatis.
- **Arsip Surat & Kategori:** Unggah PDF/DOCX/Gambar dengan deteksi otomatis nomor & tanggal surat, preview tab baru, arsip umum (*Lain-lain*), dan pemindahan berkas antar pegawai/kategori.
- **Buku Tamu Digital:** Generator QR Code Google Form, sinkronisasi otomatis Google Sheets, dan tautan WhatsApp langsung.
- **Tema & Tampilan:** Mode Terang / Gelap, gaya **Default** & **Liquid Glass** (slider opasitas 1%-90%), 11 palet warna termasuk **Monochrome**, serta watermark supergrafis dinamis.
- **Keamanan Berlapis:** Hash password `pbkdf2:sha256` (dijaga trigger SQLite), 2FA (TOTP Google Authenticator), *Single Active Session* (1 perangkat & 1 tab), *rate-limiter* login, proteksi CSRF, XSS, SQL Injection, SSRF, Path Traversal, dan HTTP Security Headers.

## Instalasi Cepat via Terminal

### 1. Menggunakan Git (Windows / Linux / macOS)
Salin dan jalankan perintah berikut di Terminal / PowerShell / CMD:

```bash
git clone https://github.com/farezadms/web-inventarisasi-data.git SISMI
cd SISMI
```

Lalu jalankan aplikasi:
- **Windows:** klik dua kali `run.bat` (atau ketik `run.bat` di CMD/PowerShell)
- **Linux / macOS:**
```bash
chmod +x run.sh
./run.sh
```

### 2. Tanpa Git - Auto Download via Terminal (Windows PowerShell)
Buka **PowerShell**, lalu tempel perintah satu baris ini untuk mengunduh dan mengekstrak langsung dari GitHub:

```powershell
Invoke-WebRequest -Uri "https://github.com/farezadms/web-inventarisasi-data/archive/refs/heads/main.zip" -OutFile "SISMI.zip"; Expand-Archive -Path "SISMI.zip" -DestinationPath "." -Force; Rename-Item -Path "web-inventarisasi-data-main" -NewName "SISMI"; Remove-Item "SISMI.zip"; cd SISMI
```

Setelah selesai, jalankan `run.bat` (pertama kali di PC baru: klik kanan -> *Run as administrator* agar port `5055` di Windows Firewall otomatis terbuka).

### 3. Tanpa Git - Auto Download via Terminal (Linux / macOS)
```bash
curl -fsSL https://github.com/farezadms/web-inventarisasi-data/archive/refs/heads/main.zip -o SISMI.zip && unzip -q SISMI.zip && mv web-inventarisasi-data-main SISMI && rm SISMI.zip && cd SISMI && chmod +x run.sh && ./run.sh
```

## Akun Awal (Default)
- **Admin:** `superadmin` / `admin123`
- **Pegawai:** `pegawai` / `pegawai123`

Sistem otomatis meminta ganti password saat login pertama. Untuk pemulihan darurat di PC Server, jalankan `tools/reset_pass.bat` (Windows) atau `tools/reset_pass.sh` (Linux/macOS).

## Struktur Folder
```text
SISMI/
├── app.py                     # Server backend Flask + Waitress
├── desktop_app.py             # Launcher jendela aplikasi desktop
├── requirements.txt           # Daftar dependensi Python
├── run.bat / run.sh           # Jalankan aplikasi & server (Windows / Linux & macOS)
├── config.example             # Contoh konfigurasi opsional (salin ke config.local)
├── templates/                 # Template HTML
├── static/                    # CSS, JS, dan aset supergrafis
├── data/                      # Database & upload lokal (otomatis di-ignore oleh Git)
├── tools/                     # Skrip utilitas & reset darurat password Admin
├── GITHUB/                    # Skrip developer untuk push update versi ke GitHub
└── GITHUB GET UPDATE/         # Skrip server/pengguna untuk tarik update (Git atau ZIP)
```

## Alur Update via GitHub (Cross-OS)
- **Untuk Developer (Push Update):** Jalankan `GITHUB/update_version.bat` (Windows) atau `GITHUB/update_version.sh` (Linux/macOS). Folder `data/`, `venv/`, dan `config.local` otomatis dilindungi `.gitignore` sehingga tidak pernah ikut terunggah.
- **Untuk PC Server / Pengguna (Tarik Update):** Jalankan `GITHUB GET UPDATE/get_git_update.bat` (Windows) atau `GITHUB GET UPDATE/get_git_update.sh` (Linux/macOS). Bekerja otomatis baik menggunakan `git pull` maupun unduh arsip `.zip` langsung (tanpa perlu memasang Git), serta **tidak menimpa** folder `data/`, `venv/`, maupun `config.local`.

## Kustomisasi Nama Sistem & Instansi (Rebranding)
Proyek ini dapat digunakan ulang oleh instansi atau tim lain dengan nama aplikasi sendiri (misalnya `DocuStaff`, `ArsipKu`, dan sebagainya). Berikut daftar bagian yang perlu disesuaikan:

1. **Nama Aplikasi & Judul Halaman (`templates/index.html`):**
   - Ubah teks `SISMI` dan `Sistem Inventarisasi Stasiun Geofisika Saumlaki` pada tag `<title>`, halaman login, topbar, dan sidebar.
2. **Logo / Ikon Aplikasi (`templates/icon.png`):**
   - Letakkan file logo instansi Anda di folder `templates/` dengan nama `icon.png` (mendukung juga `icon.jpg`, `icon.jpeg`, `icon.webp`, `icon.svg`, serta tetap kompatibel dengan nama lama `smi-logo.png`). Disarankan ukuran persegi seperti 512x512 px.
3. **Judul Jendela Desktop (`desktop_app.py`):**
   - Ubah teks `title="SISMI - ..."` pada fungsi `main()`.
4. **Nama Instansi Default & Issuer 2FA (`app.py`):**
   - Ubah `issuer="SISMI BMKG"` pada fungsi `build_otpauth_uri` jika ingin nama aplikasi di Google Authenticator ikut berubah.
   - Ubah nilai default UPT `Stasiun Geofisika Saumlaki` pada `templates/index.html` dan `static/js/app.js`.
   - (Opsional) Kosongkan daftar `TANIMBAR_EXTRA_EMPS` di bagian atas `app.py` sebelum menjalankan pertama kali agar database pegawai dimulai dari kondisi kosong.

## Panduan Teknis, Keamanan & Prompting GitHub
Detail lengkap mengenai arsitektur sistem, standar keamanan, alur deploy, serta pedoman prompting untuk pengembangan lanjutan tersedia di file [`GITHUB_GUIDE.md`](GITHUB_GUIDE.md).
