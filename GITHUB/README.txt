FOLDER GITHUB (KHUSUS PC DEVELOPER)
===================================
- Windows     : Klik dua kali `update_version.bat`
- Linux/macOS : Jalankan `chmod +x update_version.sh && ./update_version.sh`

Fungsi:
1. Pertama kali dijalankan, akan meminta URL repo GitHub Anda lalu menyimpannya
   otomatis ke Git remote dan ke `GITHUB GET UPDATE/github_repo.conf`.
2. Otomatis memastikan folder `data/`, `venv/`, dan `config.local` TIDAK ikut terunggah.
3. Melakukan `git add`, `git commit`, dan `git push` ke branch `main`.
