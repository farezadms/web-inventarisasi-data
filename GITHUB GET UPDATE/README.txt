FOLDER GITHUB GET UPDATE (UNTUK PC DEPLOY / SERVER / PENGGUNA)
==============================================================
- Windows     : Klik dua kali `get_git_update.bat`
- Linux/macOS : Jalankan `chmod +x get_git_update.sh && ./get_git_update.sh`

Cara Kerja:
1. Jika folder ini hasil `git clone` dan Git terpasang -> otomatis `git pull`.
2. Jika folder ini hasil ekstrak `.zip` biasa (TANPA Git sekalipun) -> otomatis
   mengunduh `.zip` terbaru dari GitHub, mengekstrak, lalu menimpa file aplikasi
   sambil 100% mempertahankan `data/`, `venv/`, `config.local`, dan `github_repo.conf`.
3. URL repository cukup diatur 1 kali di `github_repo.conf` (atau akan ditanyakan
   otomatis saat pertama kali dijalankan).
