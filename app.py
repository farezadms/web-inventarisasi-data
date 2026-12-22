import os
import io
import re
import calendar
import difflib
import hmac
import time
import uuid
import base64
import struct
import hashlib
import secrets
import sqlite3
import mimetypes
import csv
import json
import threading
import urllib.request
from urllib.parse import quote
from functools import wraps
from datetime import datetime, timezone, timedelta
from flask import (
    Flask, render_template, request, jsonify,
    session, send_file, abort
)
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.utils import secure_filename

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
DB_PATH = os.path.join(DATA_DIR, "kepegawaian.db")
UPLOAD_PHOTOS_DIR = os.path.join(DATA_DIR, "uploads", "photos")
UPLOAD_DOCS_DIR = os.path.join(DATA_DIR, "uploads", "documents")
LOG_ARCHIVES_DIR = os.path.join(DATA_DIR, "log_archives")

os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(UPLOAD_PHOTOS_DIR, exist_ok=True)
os.makedirs(UPLOAD_DOCS_DIR, exist_ok=True)
os.makedirs(LOG_ARCHIVES_DIR, exist_ok=True)

WIT_TZ = timezone(timedelta(hours=9))
ALLOWED_PHOTO_EXT = {".jpg", ".jpeg", ".png", ".webp"}
ALLOWED_DOC_EXT = {".pdf", ".jpg", ".jpeg", ".png", ".webp", ".doc", ".docx", ".xls", ".xlsx"}
FALLBACK_CATEGORY_NAME = "Lain-lain"
PLACEHOLDER_NIP = "000000000000000000"

TANIMBAR_EXTRA_EMPS = [
    ("Pegawai 1", PLACEHOLDER_NIP, "-", "Jabatan 1", "Unit Kerja", "", 1),
    ("Pegawai 2", PLACEHOLDER_NIP, "-", "Jabatan 2", "Unit Kerja", "", 2),
    ("Pegawai 3", PLACEHOLDER_NIP, "-", "Jabatan 3", "Unit Kerja", "", 3),
    ("Pegawai 4", PLACEHOLDER_NIP, "-", "Jabatan 4", "Unit Kerja", "", 4),
    ("Pegawai 5", PLACEHOLDER_NIP, "-", "Jabatan 5", "Unit Kerja", "", 5),
]

def _load_dotenv_file():
    env_path = os.path.join(BASE_DIR, "config.local")
    if not os.path.isfile(env_path):
        env_path = os.path.join(BASE_DIR, ".env")
    if not os.path.isfile(env_path):
        return
    try:
        with open(env_path, "r", encoding="utf-8") as ef:
            for raw in ef:
                line = raw.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                k = k.strip()
                v = v.strip().strip('"').strip("'")
                if k and k not in os.environ:
                    os.environ[k] = v
    except Exception:
        pass


def _load_or_create_secret_key():
    env_key = (os.environ.get("SISMI_SECRET") or "").strip()
    if len(env_key) >= 16:
        return env_key
    key_file = os.path.join(DATA_DIR, ".secret_key")
    if os.path.isfile(key_file):
        try:
            with open(key_file, "r", encoding="utf-8") as kf:
                stored = kf.read().strip()
                if len(stored) >= 32:
                    return stored
        except Exception:
            pass
    fresh = secrets.token_hex(32)
    try:
        with open(key_file, "w", encoding="utf-8") as kf:
            kf.write(fresh)
        try:
            os.chmod(key_file, 0o600)
        except Exception:
            pass
    except Exception:
        pass
    return fresh


_load_dotenv_file()

app = Flask(__name__)
app.secret_key = _load_or_create_secret_key()
SERVER_BOOT_ID = secrets.token_hex(16)
app.config["MAX_CONTENT_LENGTH"] = 50 * 1024 * 1024
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
if os.environ.get("SISMI_HTTPS", "0") == "1":
    app.config["SESSION_COOKIE_SECURE"] = True


# ---- Security Helpers (XSS/CSS Color Sanitization, Path Traversal & SSRF Guards) ----
HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")


def sanitize_hex_color(raw, default="#1A499A"):
    val = (raw or "").strip()
    return val if HEX_COLOR_RE.match(val) else default


def safe_path_in_dir(base_dir, filename):
    safe_name = secure_filename(os.path.basename(str(filename or "")))
    if not safe_name:
        return None
    base_real = os.path.realpath(base_dir)
    target_real = os.path.realpath(os.path.join(base_real, safe_name))
    if os.path.commonpath([base_real, target_real]) != base_real:
        return None
    return target_real


def is_safe_google_url(url, allowed_hosts=("docs.google.com", "script.google.com", "forms.gle")):
    u = (url or "").strip()
    if not u:
        return True
    try:
        from urllib.parse import urlparse
        parsed = urlparse(u)
        if parsed.scheme != "https":
            return False
        host = (parsed.hostname or "").lower()
        return host in allowed_hosts
    except Exception:
        return False


@app.before_request
def _csrf_origin_guard():
    if request.method not in ("POST", "PUT", "PATCH", "DELETE"):
        return None
    if request.path == "/api/guestbook/webhook":
        return None
    if not request.path.startswith("/api/"):
        return None
    origin = request.headers.get("Origin")
    if origin:
        from urllib.parse import urlparse
        req_host = (request.host or "").lower()
        orig_netloc = (urlparse(origin).netloc or "").lower()
        if orig_netloc and req_host and orig_netloc != req_host:
            return jsonify({"error": "Permintaan lintas situs ditolak (CSRF protection)."}), 403
    if not (request.headers.get("X-Tab-Token") or "").strip():
        return jsonify({"error": "Header keamanan sesi tidak valid."}), 403
    return None


@app.after_request
def _apply_security_headers(resp):
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    resp.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    resp.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; "
        "script-src 'self' 'unsafe-inline'; "
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        "font-src 'self' https://fonts.gstatic.com data:; "
        "img-src 'self' data: blob:; "
        "frame-src 'self' blob:; "
        "connect-src 'self'; "
        "object-src 'none'; "
        "base-uri 'self'; "
        "frame-ancestors 'self'"
    )
    if request.path.startswith("/api/") and not request.path.startswith("/api/uploads/"):
        resp.headers.setdefault("Cache-Control", "no-store")
    return resp

@app.errorhandler(413)
def handle_file_too_large(_err):
    return jsonify({"error": "Ukuran berkas terlalu besar (maksimal 50 MB)."}), 413

# ---- Simple In-Memory Login Rate Limiter (5 failed attempts / 5 minutes) ----
LOGIN_FAIL_TRACKER = {}
LOGIN_LOCK = threading.Lock()
LOGIN_MAX_ATTEMPTS = 5
LOGIN_WINDOW_SEC = 300

def _login_rate_key(username):
    ip = request.remote_addr or "local"
    return f"{ip}:{(username or '').strip().lower()}"

def is_login_rate_limited(username):
    key = _login_rate_key(username)
    now_ts = time.time()
    with LOGIN_LOCK:
        attempts = [t for t in LOGIN_FAIL_TRACKER.get(key, []) if now_ts - t < LOGIN_WINDOW_SEC]
        LOGIN_FAIL_TRACKER[key] = attempts
        return len(attempts) >= LOGIN_MAX_ATTEMPTS

def record_login_failure(username):
    key = _login_rate_key(username)
    now_ts = time.time()
    with LOGIN_LOCK:
        attempts = [t for t in LOGIN_FAIL_TRACKER.get(key, []) if now_ts - t < LOGIN_WINDOW_SEC]
        attempts.append(now_ts)
        LOGIN_FAIL_TRACKER[key] = attempts

def clear_login_failures(username):
    with LOGIN_LOCK:
        LOGIN_FAIL_TRACKER.pop(_login_rate_key(username), None)


def hash_password(pw):
    return generate_password_hash(pw, method="pbkdf2:sha256")


def generate_random_password(length=8):
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789"
    token = "".join(secrets.choice(alphabet) for _ in range(length))
    return f"BMKG-{token}"


def now_wit():
    return datetime.now(WIT_TZ)


def now_wit_str():
    return now_wit().strftime("%Y-%m-%d %H:%M:%S")


def compute_masa_kerja(tmt_str):
    if not tmt_str:
        return "-"
    try:
        tmt = datetime.strptime(tmt_str.strip(), "%Y-%m-%d").date()
    except ValueError:
        return "-"
    today = now_wit().date()
    if tmt > today:
        return "0 Tahun 0 Bulan 0 Hari"
    years = today.year - tmt.year
    months = today.month - tmt.month
    days = today.day - tmt.day
    if days < 0:
        months -= 1
        prev_month = today.month - 1 if today.month > 1 else 12
        prev_year = today.year if today.month > 1 else today.year - 1
        days += calendar.monthrange(prev_year, prev_month)[1]
    if months < 0:
        years -= 1
        months += 12
    return f"{max(0, years)} Tahun {max(0, months)} Bulan {max(0, days)} Hari"


# ---- Pure-Stdlib RFC 6238 TOTP (2FA) ----
def generate_totp_secret():
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")


def totp_at(secret_b32, for_time=None, step=30, digits=6):
    if for_time is None:
        for_time = int(time.time())
    padded = secret_b32.strip().upper().replace(" ", "")
    padded += "=" * ((8 - len(padded) % 8) % 8)
    key = base64.b32decode(padded, casefold=True)
    counter = int(for_time) // step
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF
    return str(code_int % (10 ** digits)).zfill(digits)


def verify_totp(secret_b32, code, window=1):
    cleaned = re.sub(r"\s+", "", str(code or ""))
    if not cleaned.isdigit() or len(cleaned) != 6:
        return False
    now_ts = int(time.time())
    for delta in range(-window, window + 1):
        expected = totp_at(secret_b32, for_time=now_ts + delta * 30)
        if hmac.compare_digest(expected, cleaned):
            return True
    return False


def build_otpauth_uri(username, secret_b32, issuer="SISMI BMKG"):
    label = quote(f"{issuer}:{username}")
    return f"otpauth://totp/{label}?secret={secret_b32}&issuer={quote(issuer)}&digits=6&period=30"


def generate_qr_svg(data_str):
    try:
        import qrcode
        import qrcode.image.svg
        qr = qrcode.QRCode(
            version=None,
            error_correction=qrcode.constants.ERROR_CORRECT_M,
            box_size=6,
            border=2,
        )
        qr.add_data(data_str)
        qr.make(fit=True)
        img = qr.make_image(image_factory=qrcode.image.svg.SvgPathImage)
        buf = io.BytesIO()
        img.save(buf)
        return buf.getvalue().decode("utf-8")
    except Exception:
        return ""


def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 30000")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    return conn



# ---- Smart Person Name Normalization & Ownership Disambiguation ----
PREFIX_TITLES = {
    "prof", "dr", "drs", "dra", "ir", "h", "hj", "kh", "ust", "ustadz", "ustadzah",
    "apt", "ns", "bd", "drg", "drh", "letda", "lettu", "kapten", "mayor", "letkol", "kol"
}
SUFFIX_TITLES = {
    "st", "mt", "se", "mm", "sh", "mh", "ss", "ms", "si", "mi", "sp", "mp", "skm", "mkm",
    "str", "ssi", "msi", "skom", "mkom", "ssos", "msos", "spd", "mpd", "sak", "mak",
    "amd", "amdkep", "amdkeb", "geof", "inst", "met", "klim", "phd", "msc", "bsc",
    "mba", "eng", "meng", "beng", "stat", "kom", "ak", "ca", "psi", "mpsi", "ip", "mip",
    "tr", "s", "m", "a", "md"
}


def normalize_person_name(raw_name):
    """Strip front/back academic & honorific titles so core names can be compared cleanly."""
    if not raw_name:
        return ""
    # Take part before first comma (suffix degrees usually follow the first comma)
    text = str(raw_name).split(",", 1)[0].strip()
    # Replace dots/punctuation with spaces so "S.Tr. Geof." splits into clean tokens
    cleaned = re.sub(r"[^a-zA-Z0-9\s]", " ", text).lower()
    tokens = [t for t in cleaned.split() if t]

    # Strip leading honorific/academic prefixes
    while len(tokens) > 1 and tokens[0] in PREFIX_TITLES:
        tokens.pop(0)

    # Strip trailing degree tokens even if written without a comma
    while len(tokens) > 1 and tokens[-1] in SUFFIX_TITLES:
        tokens.pop()

    return " ".join(tokens)


def match_employees_by_name(conn, full_name):
    """Find matching employees ignoring titles/degrees. Detects ambiguity for similar/twin names."""
    target = normalize_person_name(full_name)
    if not target or len(target) < 3:
        return {"status": "unmatched", "employee": None, "candidates": []}

    target_tokens = target.split()
    target_set = set(target_tokens)
    rows = conn.execute("SELECT id, nama, nip, jabatan FROM employees ORDER BY LOWER(nama) ASC").fetchall()

    candidates = []
    for r in rows:
        emp_norm = normalize_person_name(r["nama"])
        if not emp_norm:
            continue
        emp_tokens = emp_norm.split()
        emp_set = set(emp_tokens)

        score = 0.0
        if emp_norm == target:
            score = 1.0
        elif len(target_tokens) >= 2 and (target_set.issubset(emp_set) or emp_set.issubset(target_set)):
            overlap = len(target_set & emp_set) / max(len(target_set), len(emp_set))
            score = 0.88 + 0.11 * overlap
        elif len(target) >= 6 and (target in emp_norm or emp_norm in target):
            score = 0.88
        else:
            ratio = difflib.SequenceMatcher(None, target, emp_norm).ratio()
            # Also check first+last token similarity to catch minor typos or abbreviated middle names
            if ratio >= 0.82:
                score = ratio

        if score >= 0.82:
            candidates.append({
                "id": r["id"],
                "nama": r["nama"],
                "nip": r["nip"],
                "jabatan": r["jabatan"],
                "core_name": emp_norm,
                "score": round(score, 3),
            })

    candidates.sort(key=lambda x: (-x["score"], x["nama"].lower()))

    if not candidates:
        return {"status": "unmatched", "employee": None, "candidates": []}

    # Exact unique match wins over weaker fuzzy matches ONLY if there is strictly one exact match
    exact_matches = [c for c in candidates if c["score"] >= 0.99]
    if len(exact_matches) == 1 and not any(c["score"] >= 0.90 for c in candidates if c["id"] != exact_matches[0]["id"]):
        return {"status": "auto", "employee": exact_matches[0], "candidates": candidates}

    if len(candidates) == 1 and candidates[0]["score"] >= 0.85:
        return {"status": "auto", "employee": candidates[0], "candidates": candidates}

    # Multiple close matches (twin/similar names) -> fail-closed & ask Admin to pick by NIP
    return {"status": "ambiguous", "employee": None, "candidates": candidates}


def resolve_user_employee_link(conn, user_row):
    """Resolve effective employee ownership link for a user account."""
    if not user_row:
        return {"linked_employee_id": None, "linked_employee_name": "", "linked_employee_nip": "", "link_status": "none", "candidates": []}

    ud = dict(user_row)
    if ud.get("role") == "super_admin":
        return {"linked_employee_id": None, "linked_employee_name": "", "linked_employee_nip": "", "link_status": "super_admin", "candidates": []}

    explicit_id = ud.get("linked_employee_id")
    if explicit_id:
        emp = conn.execute("SELECT id, nama, nip, jabatan FROM employees WHERE id = ?", (explicit_id,)).fetchone()
        if emp:
            return {
                "linked_employee_id": emp["id"],
                "linked_employee_name": emp["nama"],
                "linked_employee_nip": emp["nip"],
                "link_status": "manual",
                "candidates": [],
            }

    match = match_employees_by_name(conn, ud.get("full_name", ""))
    if match["status"] == "auto" and match["employee"]:
        emp = match["employee"]
        return {
            "linked_employee_id": emp["id"],
            "linked_employee_name": emp["nama"],
            "linked_employee_nip": emp["nip"],
            "link_status": "auto",
            "candidates": match["candidates"],
        }
    return {
        "linked_employee_id": None,
        "linked_employee_name": "",
        "linked_employee_nip": "",
        "link_status": match["status"],
        "candidates": match["candidates"],
    }


def serialize_user_session(conn, user_row):
    ud = dict(user_row)
    link = resolve_user_employee_link(conn, user_row)
    is_mutasi = False
    mutasi_tanggal = ""
    mutasi_upt = ""
    if link["linked_employee_id"] is not None:
        m_row = conn.execute(
            "SELECT is_mutasi, mutasi_tanggal, mutasi_upt FROM employees WHERE id = ?",
            (link["linked_employee_id"],)
        ).fetchone()
        if m_row:
            is_mutasi = bool(m_row["is_mutasi"])
            mutasi_tanggal = m_row["mutasi_tanggal"] or ""
            mutasi_upt = m_row["mutasi_upt"] or ""
    return {
        "id": ud["id"],
        "username": ud["username"],
        "full_name": ud["full_name"],
        "role": ud["role"],
        "totp_enabled": bool(ud.get("totp_enabled", 0)),
        "must_change_password": bool(ud.get("must_change_password", 0)),
        "linked_employee_id": link["linked_employee_id"],
        "linked_employee_name": link["linked_employee_name"],
        "linked_employee_nip": link["linked_employee_nip"],
        "link_status": link["link_status"],
        "linked_employee_mutasi": is_mutasi,
        "linked_employee_mutasi_tanggal": mutasi_tanggal,
        "linked_employee_mutasi_upt": mutasi_upt,
    }


def can_manage_employee(conn, emp_id):
    if "user_id" not in session:
        return False
    if session.get("role") == "super_admin":
        return True
    user = conn.execute("SELECT * FROM users WHERE id = ?", (session["user_id"],)).fetchone()
    if not user:
        return False
    link = resolve_user_employee_link(conn, user)
    if link["linked_employee_id"] is None or int(link["linked_employee_id"]) != int(emp_id):
        return False
    emp = conn.execute("SELECT is_mutasi FROM employees WHERE id = ?", (emp_id,)).fetchone()
    if emp and emp["is_mutasi"]:
        return False
    return True


def log_activity(action, description, category="data", user_override=None):
    try:
        if user_override is not None:
            uid = user_override.get("id")
            uname = user_override.get("username") or "-"
            fname = user_override.get("full_name") or uname
            role = user_override.get("role") or "-"
        elif "user_id" in session:
            uid = session.get("user_id")
            uname = session.get("username") or "-"
            fname = session.get("full_name") or uname
            role = session.get("role") or "-"
        else:
            uid, uname, fname, role = None, "-", "Sistem", "-"

        conn = get_db()
        conn.execute(
            """INSERT INTO activity_logs
               (user_id, username, full_name, role, action, category, description, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (uid, uname, fname, role, action, category, description, now_wit_str())
        )
        conn.commit()
        conn.close()
    except Exception:
        pass


def ensure_fallback_category(conn):
    row = conn.execute(
        "SELECT id FROM categories WHERE LOWER(name) = LOWER(?)",
        (FALLBACK_CATEGORY_NAME,)
    ).fetchone()
    if row:
        return row["id"]
    cur = conn.execute(
        "INSERT INTO categories (name, color, created_at) VALUES (?, ?, ?)",
        (FALLBACK_CATEGORY_NAME, "#64748B", now_wit_str())
    )
    return cur.lastrowid


def create_sample_pdf(filepath, title, nomor, tanggal, pegawai_nama, nip, kategori):
    def esc_pdf(s):
        return str(s).replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    lines = [
        ("BMKG - STASIUN GEOFISIKA SAUMLAKI", 14, 72, 760),
        ("SISMI - SISTEM INVENTARISASI STASIUN GEOFISIKA SAUMLAKI", 10, 72, 742),
        ("-" * 70, 10, 72, 726),
        (f"Judul     : {title}", 11, 72, 695),
        (f"Nomor     : {nomor}", 11, 72, 675),
        (f"Tanggal   : {tanggal}", 11, 72, 655),
        (f"Kategori  : {kategori}", 11, 72, 635),
        (f"Pegawai   : {pegawai_nama}", 11, 72, 605),
        (f"NIP       : {nip}", 11, 72, 585),
        ("-" * 70, 10, 72, 555),
        ("Dokumen contoh ini dibuat otomatis oleh sistem SISMI - Sistem Inventarisasi Stasiun Geofisika Saumlaki.", 10, 72, 530),
        ("Ganti dengan berkas asli melalui menu Unggah Surat.", 10, 72, 514),
    ]

    stream_cmds = ["BT"]
    for text, size, x, y in lines:
        stream_cmds.append(f"/F1 {size} Tf")
        stream_cmds.append(f"1 0 0 1 {x} {y} Tm")
        stream_cmds.append(f"({esc_pdf(text)}) Tj")
    stream_cmds.append("ET")
    stream_bytes = "\n".join(stream_cmds).encode("latin-1", errors="replace")

    objs = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        f"5 0 obj\n<< /Length {len(stream_bytes)} >>\nstream\n".encode("latin-1") + stream_bytes + b"\nendstream\nendobj\n",
    ]

    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objs:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objs)+1}\n".encode("latin-1"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("latin-1"))
    out.extend(
        f"trailer\n<< /Size {len(objs)+1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("latin-1")
    )
    with open(filepath, "wb") as f:
        f.write(out)


def init_db():
    conn = get_db()
    cur = conn.cursor()

    cur.executescript("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            full_name TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('super_admin', 'pegawai')),
            totp_secret TEXT DEFAULT '',
            totp_enabled INTEGER NOT NULL DEFAULT 0,
            linked_employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS divisions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            level INTEGER NOT NULL DEFAULT 1,
            sort_order INTEGER NOT NULL DEFAULT 0,
            accent_color TEXT NOT NULL DEFAULT '#1A499A',
            max_members INTEGER DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS app_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS employees (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            division_id INTEGER REFERENCES divisions(id) ON DELETE SET NULL,
            nama TEXT NOT NULL,
            nip TEXT NOT NULL DEFAULT '000000000000000000',
            pangkat_golongan TEXT NOT NULL,
            jabatan TEXT NOT NULL,
            upt TEXT NOT NULL,
            tmt_cpns TEXT NOT NULL DEFAULT '',
            photo_path TEXT DEFAULT '',
            photo_original_path TEXT DEFAULT '',
            sort_order INTEGER NOT NULL DEFAULT 0,
            is_mutasi INTEGER NOT NULL DEFAULT 0,
            mutasi_tanggal TEXT DEFAULT '',
            mutasi_upt TEXT DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_nip_unique
            ON employees(nip)
            WHERE nip != '' AND nip != '000000000000000000';

        CREATE TABLE IF NOT EXISTS categories (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE NOT NULL,
            color TEXT NOT NULL DEFAULT '#1A499A',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS documents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            employee_id INTEGER REFERENCES employees(id) ON DELETE CASCADE,
            category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
            title TEXT NOT NULL,
            nomor_surat TEXT DEFAULT '',
            tanggal_surat TEXT NOT NULL,
            file_path TEXT NOT NULL,
            original_filename TEXT NOT NULL,
            file_ext TEXT NOT NULL,
            catatan TEXT DEFAULT '',
            uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS activity_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            username TEXT NOT NULL,
            full_name TEXT NOT NULL,
            role TEXT NOT NULL,
            action TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'data',
            description TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_activity_logs_created
            ON activity_logs(created_at DESC, id DESC);

        CREATE TABLE IF NOT EXISTS employee_photos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
            photo_path TEXT NOT NULL,
            photo_original_path TEXT DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_employee_photos_emp
            ON employee_photos(employee_id, is_active DESC, id DESC);

        CREATE TABLE IF NOT EXISTS guestbook_entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nama_lengkap TEXT NOT NULL,
            asal TEXT NOT NULL DEFAULT '',
            keperluan TEXT NOT NULL DEFAULT '',
            nomor_hp TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT 'gform',
            external_id TEXT DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_guestbook_created
            ON guestbook_entries(created_at DESC, id DESC);

        CREATE TABLE IF NOT EXISTS guestbook_deleted_ids (
            external_id TEXT PRIMARY KEY,
            deleted_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS log_archives (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            filename TEXT NOT NULL,
            file_path TEXT NOT NULL,
            row_count INTEGER NOT NULL DEFAULT 0,
            date_from TEXT DEFAULT '',
            date_to TEXT DEFAULT '',
            created_at TEXT NOT NULL
        );
    """)

    # Auto-migrate existing v1-v11 database schemas safely
    migrations = [
        ("users", "totp_secret", "TEXT DEFAULT ''"),
        ("users", "totp_enabled", "INTEGER NOT NULL DEFAULT 0"),
        ("users", "linked_employee_id", "INTEGER"),
        ("users", "must_change_password", "INTEGER NOT NULL DEFAULT 0"),
        ("users", "active_session_token", "TEXT NOT NULL DEFAULT ''"),
        ("users", "active_tab_token", "TEXT NOT NULL DEFAULT ''"),
        ("divisions", "max_members", "INTEGER DEFAULT 0"),
        ("employees", "tmt_cpns", "TEXT NOT NULL DEFAULT ''"),
        ("employees", "photo_original_path", "TEXT DEFAULT ''"),
        ("employees", "is_mutasi", "INTEGER NOT NULL DEFAULT 0"),
        ("employees", "mutasi_tanggal", "TEXT DEFAULT ''"),
        ("employees", "mutasi_upt", "TEXT DEFAULT ''"),
        ("documents", "catatan", "TEXT DEFAULT ''"),
    ]
    for tbl, col, col_def in migrations:
        existing_cols = {r["name"] for r in cur.execute(f"PRAGMA table_info({tbl})").fetchall()}
        if col not in existing_cols:
            cur.execute(f"ALTER TABLE {tbl} ADD COLUMN {col} {col_def}")

    # Migrate legacy employees table (drop masa_kerja/is_head & inline UNIQUE on nip so placeholder NIP 000000000000000000 works)
    emp_cols_info = {r["name"]: r for r in cur.execute("PRAGMA table_info(employees)").fetchall()}
    emp_sql_row = cur.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='employees'"
    ).fetchone()
    has_inline_nip_unique = bool(emp_sql_row and "UNIQUE" in (emp_sql_row["sql"] or "").upper())
    if "masa_kerja" in emp_cols_info or "is_head" in emp_cols_info or has_inline_nip_unique:
        conn.commit()
        conn.execute("PRAGMA foreign_keys = OFF")
        cur.executescript("""
            CREATE TABLE employees_v13 (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                division_id INTEGER REFERENCES divisions(id) ON DELETE SET NULL,
                nama TEXT NOT NULL,
                nip TEXT NOT NULL DEFAULT '000000000000000000',
                pangkat_golongan TEXT NOT NULL,
                jabatan TEXT NOT NULL,
                upt TEXT NOT NULL,
                tmt_cpns TEXT NOT NULL DEFAULT '',
                photo_path TEXT DEFAULT '',
                photo_original_path TEXT DEFAULT '',
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            INSERT INTO employees_v13
                (id, division_id, nama, nip, pangkat_golongan, jabatan, upt,
                 tmt_cpns, photo_path, photo_original_path, sort_order, created_at)
            SELECT id, division_id, nama, nip, pangkat_golongan, jabatan, upt,
                   COALESCE(tmt_cpns, ''), COALESCE(photo_path, ''),
                   COALESCE(photo_original_path, ''), COALESCE(sort_order, 0), created_at
            FROM employees;
            DROP TABLE employees;
            ALTER TABLE employees_v13 RENAME TO employees;
            CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_nip_unique
                ON employees(nip)
                WHERE nip != '' AND nip != '000000000000000000';
        """)
        conn.execute("PRAGMA foreign_keys = ON")
        cur = conn.cursor()
    else:
        cur.execute("""
            CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_nip_unique
                ON employees(nip)
                WHERE nip != '' AND nip != '000000000000000000'
        """)

    # Migrate documents.employee_id from NOT NULL to nullable (for Berkas Tanpa Pemilik)
    doc_cols_info = {r["name"]: r for r in cur.execute("PRAGMA table_info(documents)").fetchall()}
    if "employee_id" in doc_cols_info and doc_cols_info["employee_id"]["notnull"] == 1:
        conn.commit()
        conn.execute("PRAGMA foreign_keys = OFF")
        cur.executescript("""
            CREATE TABLE documents_v9 (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                employee_id INTEGER REFERENCES employees(id) ON DELETE CASCADE,
                category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
                title TEXT NOT NULL,
                nomor_surat TEXT DEFAULT '',
                tanggal_surat TEXT NOT NULL,
                file_path TEXT NOT NULL,
                original_filename TEXT NOT NULL,
                file_ext TEXT NOT NULL,
                catatan TEXT DEFAULT '',
                uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL
            );
            INSERT INTO documents_v9
                (id, employee_id, category_id, title, nomor_surat, tanggal_surat,
                 file_path, original_filename, file_ext, catatan, uploaded_by, created_at)
            SELECT id, employee_id, category_id, title, nomor_surat, tanggal_surat,
                   file_path, original_filename, file_ext, COALESCE(catatan, ''), uploaded_by, created_at
            FROM documents;
            DROP TABLE documents;
            ALTER TABLE documents_v9 RENAME TO documents;
        """)
        conn.execute("PRAGMA foreign_keys = ON")
        cur = conn.cursor()

    # Migrate legacy 'admin' role -> 'pegawai' and update CHECK constraint (preserving linked_employee_id)
    users_sql_row = cur.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='users'"
    ).fetchone()
    if users_sql_row and "'admin'" in (users_sql_row["sql"] or ""):
        conn.commit()
        conn.execute("PRAGMA foreign_keys = OFF")
        cur.executescript("""
            CREATE TABLE users_v12 (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                full_name TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('super_admin', 'pegawai')),
                totp_secret TEXT DEFAULT '',
                totp_enabled INTEGER NOT NULL DEFAULT 0,
                linked_employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL
            );
            INSERT INTO users_v12
                (id, username, password_hash, full_name, role, totp_secret, totp_enabled, linked_employee_id, created_at)
            SELECT id, username, password_hash, full_name,
                   CASE WHEN role = 'super_admin' THEN 'super_admin' ELSE 'pegawai' END,
                   COALESCE(totp_secret, ''), COALESCE(totp_enabled, 0), linked_employee_id, created_at
            FROM users;
            DROP TABLE users;
            ALTER TABLE users_v12 RENAME TO users;
        """)
        conn.execute("PRAGMA foreign_keys = ON")
        cur = conn.cursor()
    else:
        cur.execute("UPDATE users SET role = 'pegawai' WHERE role NOT IN ('super_admin', 'pegawai')")

    cur.execute("UPDATE users SET full_name = 'Admin' WHERE LOWER(full_name) IN ('super admin bmkg', 'super admin')")

    if cur.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0:
        now = now_wit_str()
        seed_users = [
            ("superadmin", hash_password("admin123"), "Admin", "super_admin", "", 0, now),
            ("pegawai", hash_password("pegawai123"), "Pegawai Internal", "pegawai", "", 0, now),
        ]
        cur.executemany(
            "INSERT INTO users (username, password_hash, full_name, role, totp_secret, totp_enabled, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
            seed_users
        )

    if cur.execute("SELECT COUNT(*) FROM divisions").fetchone()[0] == 0:
        now = now_wit_str()
        seed_divs = [
            ("Kepala UPT", 0, 1, "#182168", 1, now),
            ("Fungsional", 1, 2, "#1A499A", 0, now),
        ]
        cur.executemany(
            "INSERT INTO divisions (name, level, sort_order, accent_color, max_members, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            seed_divs
        )
        divs = {row["name"]: row["id"] for row in cur.execute("SELECT id, name FROM divisions").fetchall()}
        cur.execute(
            """INSERT INTO employees
               (division_id, nama, nip, pangkat_golongan, jabatan, upt, tmt_cpns, photo_path, photo_original_path, sort_order, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, '', '', 1, ?)""",
            (divs["Kepala UPT"], "Atasan 1", PLACEHOLDER_NIP, "-", "Pimpinan", "Unit Kerja", "", now)
        )

        seed_cats = [
            ("SK Jabatan", "#182168", now),
            ("Surat Tugas", "#1A499A", now),
            ("SK Kenaikan Pangkat", "#60A945", now),
            ("Sertifikat Diklat", "#4D99D3", now),
            ("Surat Cuti", "#FF6700", now),
            (FALLBACK_CATEGORY_NAME, "#64748B", now),
        ]
        cur.executemany(
            "INSERT INTO categories (name, color, created_at) VALUES (?, ?, ?)",
            seed_cats
        )
        cats = {row["name"]: row["id"] for row in cur.execute("SELECT id, name FROM categories").fetchall()}

        # Seed 6 Fungsional staff (excluding Netty & Fareza)
        seed_emps = [
            (divs["Fungsional"], nama, nip, pangkat, jab, upt, tmt, "", "", order, now)
            for (nama, nip, pangkat, jab, upt, tmt, order) in TANIMBAR_EXTRA_EMPS
        ]
        cur.executemany(
            """INSERT INTO employees
               (division_id, nama, nip, pangkat_golongan, jabatan, upt, tmt_cpns, photo_path, photo_original_path, sort_order, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            seed_emps
        )
        cur.execute("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('seeded_generic_v48', '1')")

    # One-time sync for existing databases: add the 6 Fungsional staff (excluding Netty & Fareza)
    if not cur.execute("SELECT 1 FROM app_meta WHERE key = 'seeded_generic_v48'").fetchone():
        now = now_wit_str()
        fung_row = cur.execute(
            """SELECT id FROM divisions
               WHERE LOWER(name) = 'fungsional' OR level >= 1
               ORDER BY CASE WHEN LOWER(name) = 'fungsional' THEN 0 ELSE 1 END, level ASC, sort_order ASC, id ASC
               LIMIT 1"""
        ).fetchone()
        if fung_row:
            fung_id = fung_row["id"]
        else:
            fung_id = cur.execute(
                "INSERT INTO divisions (name, level, sort_order, accent_color, max_members, created_at) VALUES (?, 1, 2, '#1A499A', 0, ?)",
                ("Fungsional", now)
            ).lastrowid

        existing_norms = {
            normalize_person_name(r["nama"])
            for r in cur.execute("SELECT nama FROM employees").fetchall()
        }
        for (nama, nip, pangkat, jab, upt, tmt, order) in TANIMBAR_EXTRA_EMPS:
            core = normalize_person_name(nama)
            if core and core not in existing_norms:
                cur.execute(
                    """INSERT INTO employees
                       (division_id, nama, nip, pangkat_golongan, jabatan, upt, tmt_cpns, photo_path, photo_original_path, sort_order, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, '', '', ?, ?)""",
                    (fung_id, nama, nip, pangkat, jab, upt, tmt, order, now)
                )
                existing_norms.add(core)
        cur.execute("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('seeded_generic_v48', '1')")

    ensure_fallback_category(conn)

    # Backfill existing employee photos into employee_photos gallery table
    emps_with_photo = cur.execute(
        "SELECT id, photo_path, photo_original_path, created_at FROM employees WHERE photo_path != ''"
    ).fetchall()
    for er in emps_with_photo:
        has_gal = cur.execute(
            "SELECT 1 FROM employee_photos WHERE employee_id = ? LIMIT 1", (er["id"],)
        ).fetchone()
        if not has_gal:
            cur.execute(
                """INSERT INTO employee_photos (employee_id, photo_path, photo_original_path, is_active, created_at)
                   VALUES (?, ?, ?, 1, ?)""",
                (er["id"], er["photo_path"], er["photo_original_path"] or er["photo_path"], er["created_at"] or now_wit_str())
            )


    # Enforce hashed passwords on existing rows & via SQLite triggers
    existing_users = cur.execute("SELECT id, password_hash FROM users").fetchall()
    for urow in existing_users:
        ph = urow["password_hash"] or ""
        if not (ph.startswith("pbkdf2:sha256:") or ph.startswith("scrypt:")):
            cur.execute(
                "UPDATE users SET password_hash = ? WHERE id = ?",
                (hash_password(ph), urow["id"])
            )

    cur.executescript("""
        CREATE TRIGGER IF NOT EXISTS trg_users_password_hash_insert
        BEFORE INSERT ON users
        WHEN NEW.password_hash NOT LIKE 'pbkdf2:sha256:%'
         AND NEW.password_hash NOT LIKE 'scrypt:%'
        BEGIN
            SELECT RAISE(ABORT, 'Password wajib di-hash (pbkdf2:sha256 / scrypt)');
        END;

        CREATE TRIGGER IF NOT EXISTS trg_users_password_hash_update
        BEFORE UPDATE OF password_hash ON users
        WHEN NEW.password_hash NOT LIKE 'pbkdf2:sha256:%'
         AND NEW.password_hash NOT LIKE 'scrypt:%'
        BEGIN
            SELECT RAISE(ABORT, 'Password wajib di-hash (pbkdf2:sha256 / scrypt)');
        END;
    """)

    if not cur.execute("SELECT 1 FROM app_meta WHERE key = 'guestbook_webhook_token'").fetchone():
        cur.execute(
            "INSERT INTO app_meta (key, value) VALUES ('guestbook_webhook_token', ?)",
            (secrets.token_hex(16),)
        )

    conn.commit()
    conn.close()


SESSION_REPLACED_MSG = "Sesi Anda berakhir, login baru terdeteksi."
TAB_REPLACED_MSG = "Sesi Anda berakhir, akun ini dibuka di tab atau perangkat lain."
SERVER_RESTARTED_MSG = "Server telah dimuat ulang. Silakan login kembali."


def clear_all_active_sessions():
    """Force-logout all users on server startup/restart."""
    try:
        conn = get_db()
        conn.execute("UPDATE users SET active_session_token = '', active_tab_token = ''")
        conn.commit()
        conn.close()
    except Exception:
        pass


def validate_session_token(check_tab=True):
    """Return (is_valid, reason_code, error_message).
    Enforces strictly ONE active login AND ONE active browser tab (like WA Web / SAKTI / Game Online),
    and invalidates all sessions whenever the server restarts.
    """
    uid = session.get("user_id")
    if not uid:
        return False, "unauthenticated", "Sesi habis. Silakan login kembali."
    if session.get("boot_id") != SERVER_BOOT_ID:
        session.clear()
        return False, "server_restarted", SERVER_RESTARTED_MSG
    sess_tok = session.get("session_token") or ""
    conn = get_db()
    row = conn.execute(
        "SELECT active_session_token, active_tab_token FROM users WHERE id = ?",
        (uid,)
    ).fetchone()
    conn.close()
    if not row:
        session.clear()
        return False, "deleted", "Sesi habis. Silakan login kembali."
    db_tok = row["active_session_token"] or ""
    # Strict: if db_tok is empty (logged out elsewhere) or doesn't match -> kicked!
    if not db_tok or sess_tok != db_tok:
        session.clear()
        return False, "session_replaced", SESSION_REPLACED_MSG

    # Single-tab check (only when client sends X-Tab-Token header; direct file downloads skip header)
    if check_tab:
        req_tab = (request.headers.get("X-Tab-Token") or "").strip()
        db_tab = row["active_tab_token"] or ""
        if req_tab and db_tab and req_tab != db_tab:
            # Do NOT session.clear() here because another tab in the SAME browser shares the cookie!
            return False, "tab_replaced", SESSION_REPLACED_MSG
    return True, "ok", ""


def issue_new_session_token(uid, tab_token=""):
    tok = secrets.token_hex(16)
    tab_tok = tab_token or secrets.token_hex(12)
    conn = get_db()
    conn.execute(
        "UPDATE users SET active_session_token = ?, active_tab_token = ? WHERE id = ?",
        (tok, tab_tok, uid)
    )
    conn.commit()
    conn.close()
    return tok, tab_tok


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        ok, code, msg = validate_session_token()
        if not ok:
            return jsonify({"error": msg, "code": code}), 401
        return fn(*args, **kwargs)
    return wrapper


def roles_required(*allowed_roles):
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            ok, code, msg = validate_session_token()
            if not ok:
                return jsonify({"error": msg, "code": code}), 401
            if session.get("role") not in allowed_roles:
                log_activity(
                    "AKSES_DITOLAK",
                    f"Percobaan akses ditolak pada {request.method} {request.path}",
                    "keamanan"
                )
                return jsonify({"error": "Akses khusus Admin."}), 403
            return fn(*args, **kwargs)
        return wrapper
    return decorator


def serialize_employee(row):
    ed = dict(row)
    ed["is_mutasi"] = bool(ed.get("is_mutasi", 0))
    ed["mutasi_tanggal"] = ed.get("mutasi_tanggal") or ""
    ed["mutasi_upt"] = ed.get("mutasi_upt") or ""
    ed["masa_kerja"] = compute_masa_kerja(ed.get("tmt_cpns", ""))
    ed["photo_url"] = f"/api/uploads/photos/{ed['photo_path']}" if ed.get("photo_path") else ""
    orig = ed.get("photo_original_path") or ed.get("photo_path") or ""
    ed["photo_original_url"] = f"/api/uploads/photos/{orig}" if orig else ""
    return ed




# ---- Smart Document Metadata Extraction (Nomor Surat & Tanggal Surat) ----
INDO_MONTH_MAP = {
    "januari": 1, "jan": 1,
    "februari": 2, "feb": 2, "pebruari": 2,
    "maret": 3, "mar": 3,
    "april": 4, "apr": 4,
    "mei": 5, "may": 5,
    "juni": 6, "jun": 6,
    "juli": 7, "jul": 7,
    "agustus": 8, "agu": 8, "ags": 8, "agt": 8,
    "september": 9, "sep": 9, "sept": 9,
    "oktober": 10, "okt": 10, "oct": 10,
    "november": 11, "nov": 11, "nopember": 11, "nop": 11,
    "desember": 12, "des": 12, "dec": 12,
}


def extract_text_from_upload(file_bytes, ext):
    text_parts = []
    if ext == ".pdf":
        try:
            from pypdf import PdfReader
            reader = PdfReader(io.BytesIO(file_bytes))
            for page in reader.pages[:2]:
                t = page.extract_text() or ""
                if t.strip():
                    text_parts.append(t)
        except Exception:
            pass
    elif ext == ".docx":
        try:
            import zipfile
            import xml.etree.ElementTree as ET
            with zipfile.ZipFile(io.BytesIO(file_bytes)) as zf:
                xml_data = zf.read("word/document.xml")
                root = ET.fromstring(xml_data)
                paras = []
                for p in root.iter():
                    if p.tag.endswith("}p"):
                        line = "".join(t.text for t in p.iter() if t.tag.endswith("}t") and t.text)
                        if line.strip():
                            paras.append(line.strip())
                text_parts.append("\n".join(paras[:80]))
        except Exception:
            pass
    return "\n".join(text_parts)


def parse_letter_metadata(text):
    if not text or len(text.strip()) < 10:
        return {"nomor_surat": "", "tanggal_surat": "", "status": "unreadable"}

    # Clean whitespace while preserving newlines across all extracted lines
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in text.splitlines() if ln.strip()]
    joined_head = "\n".join(lines[:80])

    # 1. Extract Nomor Surat
    nomor_surat = ""
    nomor_patterns = [
        r"(?:Nomor|No\.?\s*Surat|No\.?)\s*[:\-]\s*([A-Za-z0-9][A-Za-z0-9./\-_ ]{2,55})",
        r"(?:Nomor|No\.?)\s+([A-Z]{1,5}[./\-][A-Za-z0-9./\-]{3,45})",
    ]
    for pat in nomor_patterns:
        m = re.search(pat, joined_head, flags=re.IGNORECASE)
        if m:
            cand = m.group(1).strip()
            cand = re.split(
                r"\s+(?:Lampiran|Lamp|Hal|Perihal|Sifat|Tanggal|Tgl)\b",
                cand, maxsplit=1, flags=re.IGNORECASE
            )[0].strip(" .,:;-")
            if 4 <= len(cand) <= 60 and any(ch.isdigit() for ch in cand):
                nomor_surat = cand
                break

    # 2. Extract Tanggal Surat (accurate for header/signature, safe on double dates)
    month_names = "|".join(sorted(INDO_MONTH_MAP.keys(), key=len, reverse=True))
    re_indo = re.compile(rf"\b(\d{{1,2}})\s+({month_names})\s+(20\d{{2}}|19\d{{2}})\b", flags=re.IGNORECASE)
    re_num = re.compile(r"\b(\d{1,2})[\-/.](\d{1,2})[\-/.](20\d{2}|19\d{2})\b")
    re_iso = re.compile(r"\b(20\d{2}|19\d{2})[\-/](\d{1,2})[\-/](\d{1,2})\b")

    def to_iso(day_s, month_val, year_s):
        try:
            d, m, y = int(day_s), int(month_val), int(year_s)
            if 1 <= m <= 12 and 1 <= d <= 31 and 1980 <= y <= 2100:
                datetime(y, m, d)
                return f"{y:04d}-{m:02d}-{d:02d}"
        except ValueError:
            pass
        return ""

    def find_dates_in_line(ln):
        out = []
        for m in re_indo.finditer(ln):
            iso = to_iso(m.group(1), INDO_MONTH_MAP[m.group(2).lower()], m.group(3))
            if iso and iso not in out:
                out.append(iso)
        for m in re_num.finditer(ln):
            iso = to_iso(m.group(1), m.group(2), m.group(3))
            if iso and iso not in out:
                out.append(iso)
        for m in re_iso.finditer(ln):
            iso = to_iso(m.group(3), m.group(2), m.group(1))
            if iso and iso not in out:
                out.append(iso)
        return out

    # Strong anchors: explicit letter date labels or city-comma-date (e.g. "Saumlaki, 21 Desember 2026")
    re_explicit_label = re.compile(r"^\s*(?:tanggal|tgl\.?|pada\s+tanggal)\s*[:\-]?\s*", flags=re.IGNORECASE)
    re_city_date = re.compile(rf"\b[A-Za-z][A-Za-z\s]{{2,24}},\s*\d{{1,2}}\s+(?:{month_names})\s+(?:20\d{{2}}|19\d{{2}})\b", flags=re.IGNORECASE)
    re_ditetapkan = re.compile(r"\b(?:ditetapkan|dikeluarkan)\s+(?:di|pada)\b", flags=re.IGNORECASE)

    strong_dates = []
    all_dates = []

    for i, ln in enumerate(lines[:180]):
        found = find_dates_in_line(ln)
        if not found:
            continue
        prev_ln = lines[i - 1] if i > 0 else ""
        is_strong = (
            bool(re_explicit_label.search(ln))
            or bool(re_city_date.search(ln))
            or bool(re_ditetapkan.search(ln))
            or bool(re_ditetapkan.search(prev_ln))
        )
        for iso in found:
            if iso not in all_dates:
                all_dates.append(iso)
            if is_strong and iso not in strong_dates:
                strong_dates.append(iso)

    tanggal_surat = ""
    if len(strong_dates) == 1:
        tanggal_surat = strong_dates[0]
    elif len(strong_dates) == 0 and len(all_dates) == 1:
        tanggal_surat = all_dates[0]
    # If multiple conflicting strong dates or multiple unanchored dates exist, leave empty ("")

    return {
        "nomor_surat": nomor_surat,
        "tanggal_surat": tanggal_surat,
        "status": "ok" if (nomor_surat or tanggal_surat) else "not_found",
    }


@app.route("/api/documents/extract-meta", methods=["POST"])
@login_required
def api_documents_extract_meta():
    if "file" not in request.files or not request.files["file"].filename:
        return jsonify({"nomor_surat": "", "tanggal_surat": "", "status": "no_file"})
    f = request.files["file"]
    ext = os.path.splitext(f.filename)[1].lower()
    if ext not in (".pdf", ".docx"):
        return jsonify({"nomor_surat": "", "tanggal_surat": "", "status": "unsupported"})
    try:
        raw_bytes = f.read()
        text = extract_text_from_upload(raw_bytes, ext)
        return jsonify(parse_letter_metadata(text))
    except Exception:
        return jsonify({"nomor_surat": "", "tanggal_surat": "", "status": "error"})


@app.route("/health")
def health():
    return jsonify({"ok": True})


@app.route("/api/server-time")
def api_server_time():
    now_utc = datetime.now(timezone.utc)
    return jsonify({
        "epoch_ms": int(now_utc.timestamp() * 1000),
        "iso_utc": now_utc.isoformat(),
    })


@app.route("/brand/icon.png")
@app.route("/brand/icon")
@app.route("/brand/smi-logo.png")
def brand_logo():
    candidates = [
        "icon.png",
        "icon.jpg",
        "icon.jpeg",
        "icon.webp",
        "icon.svg",
        "smi-logo.png",
        "smi-logo.jpg",
        "smi-logo.webp",
    ]
    mime_map = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
    }
    tpl_dir = os.path.join(BASE_DIR, "templates")
    for name in candidates:
        logo_path = os.path.join(tpl_dir, name)
        if os.path.isfile(logo_path):
            ext = os.path.splitext(name)[1].lower()
            return send_file(logo_path, mimetype=mime_map.get(ext, "image/png"))
    abort(404)


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/session-check")
def api_session_check():
    if "user_id" not in session:
        return jsonify({"active": False, "code": "unauthenticated"}), 401
    ok, code, msg = validate_session_token(check_tab=True)
    if not ok:
        return jsonify({"active": False, "code": code, "error": msg}), 401
    return jsonify({"active": True, "code": "ok"})


@app.route("/api/me")
def api_me():
    if "user_id" not in session:
        return jsonify({"authenticated": False})
    # Validate cookie session token first (ignore tab mismatch during initial boot so new tab can take over & kick old tab)
    ok, code, msg = validate_session_token(check_tab=False)
    if not ok:
        return jsonify({"authenticated": False, "code": code, "error": msg})
    req_tab = (request.headers.get("X-Tab-Token") or "").strip()
    conn = get_db()
    user = conn.execute("SELECT * FROM users WHERE id = ?", (session["user_id"],)).fetchone()
    if not user:
        conn.close()
        session.clear()
        return jsonify({"authenticated": False})
    if req_tab and (user["active_tab_token"] or "") != req_tab:
        conn.execute("UPDATE users SET active_tab_token = ? WHERE id = ?", (req_tab, user["id"]))
        conn.commit()
    ud = serialize_user_session(conn, user)
    conn.close()
    return jsonify({"authenticated": True, "user": ud, "tab_token": req_tab})


@app.route("/api/me/account", methods=["PUT"])
@login_required
def api_me_update_account():
    data = request.get_json(silent=True) or {}
    current_password = data.get("current_password") or ""
    new_username = (data.get("username") or "").strip().lower()
    new_full_name = (data.get("full_name") or "").strip()
    new_password = data.get("new_password") or ""

    if not current_password:
        return jsonify({"error": "Password saat ini wajib diisi."}), 400
    if not new_username or not new_full_name:
        return jsonify({"error": "Username dan nama lengkap wajib diisi."}), 400
    if not re.match(r"^[a-z0-9._-]{3,32}$", new_username):
        return jsonify({"error": "Username 3-32 karakter (huruf kecil, angka, titik, garis bawah)."}), 400
    if new_password and len(new_password) < 6:
        return jsonify({"error": "Password baru minimal 6 karakter."}), 400

    conn = get_db()
    user = conn.execute("SELECT * FROM users WHERE id = ?", (session["user_id"],)).fetchone()
    if not user or not check_password_hash(user["password_hash"], current_password):
        conn.close()
        return jsonify({"error": "Password saat ini salah."}), 401

    try:
        if new_password:
            conn.execute(
                "UPDATE users SET username = ?, full_name = ?, password_hash = ?, must_change_password = 0 WHERE id = ?",
                (new_username, new_full_name, hash_password(new_password), session["user_id"])
            )
        else:
            conn.execute(
                "UPDATE users SET username = ?, full_name = ? WHERE id = ?",
                (new_username, new_full_name, session["user_id"])
            )
        conn.commit()
    except sqlite3.IntegrityError:
        conn.close()
        return jsonify({"error": "Username sudah digunakan akun lain."}), 409

    session["username"] = new_username
    session["full_name"] = new_full_name
    updated = conn.execute("SELECT * FROM users WHERE id = ?", (session["user_id"],)).fetchone()
    ud = serialize_user_session(conn, updated)
    conn.close()
    changes = ["profil"]
    if new_password:
        changes.append("password")
    log_activity("EDIT_AKUN_SAYA", f"Memperbarui {' & '.join(changes)} akun sendiri ({new_username})", "akun", ud)
    return jsonify({"ok": True, "user": ud})


@app.route("/api/me/onboarding-profile", methods=["POST"])
@roles_required("pegawai")
def api_me_onboarding_profile():
    conn = get_db()
    user = conn.execute("SELECT * FROM users WHERE id = ?", (session["user_id"],)).fetchone()
    if not user:
        conn.close()
        return jsonify({"error": "Akun tidak ditemukan."}), 404

    link = resolve_user_employee_link(conn, user)
    if link["linked_employee_id"] is not None:
        conn.close()
        return jsonify({"error": "Akun Anda sudah tertaut ke profil pegawai."}), 400
    if link["link_status"] == "ambiguous":
        conn.close()
        return jsonify({
            "error": "Ditemukan beberapa profil pegawai dengan nama mirip. Hubungi Admin untuk menautkan akun berdasarkan NIP."
        }), 409

    form = request.form
    nama = (form.get("nama") or "").strip()
    nip = (form.get("nip") or "").strip()
    pangkat_golongan = (form.get("pangkat_golongan") or "").strip()
    jabatan = (form.get("jabatan") or "").strip()
    upt = (form.get("upt") or "").strip()
    tmt_cpns = (form.get("tmt_cpns") or "").strip()
    raw_div = (form.get("division_id") or "").strip()

    if not nama or not nip or not pangkat_golongan or not jabatan or not upt or not tmt_cpns:
        conn.close()
        return jsonify({"error": "Seluruh data DRH wajib diisi."}), 400

    # Duplicate NIP safeguard (allow shared placeholder 000000000000000000)
    if nip != PLACEHOLDER_NIP:
        dup_emp = conn.execute("SELECT id, nama FROM employees WHERE nip = ?", (nip,)).fetchone()
        if dup_emp:
            conn.close()
            return jsonify({
                "error": f'NIP {nip} sudah terdaftar di struktur organisasi atas nama "{dup_emp["nama"]}". Hubungi Admin untuk menautkan akun Anda.'
            }), 409

    # Division safeguard: block level 0 (Kepala UPT); default to Fungsional / first level >= 1
    division_id = None
    if raw_div and raw_div.isdigit():
        div_row = conn.execute("SELECT id, name, level FROM divisions WHERE id = ?", (int(raw_div),)).fetchone()
        if not div_row:
            conn.close()
            return jsonify({"error": "Divisi tidak ditemukan."}), 404
        if int(div_row["level"]) <= 0:
            conn.close()
            log_activity("AKSES_DITOLAK", f'Mencoba mendaftar mandiri ke divisi pimpinan "{div_row["name"]}"', "keamanan")
            return jsonify({"error": "Divisi pimpinan (Kepala UPT) hanya dapat diatur oleh Admin."}), 403
        division_id = div_row["id"]
    elif raw_div != "none":
        default_div = conn.execute(
            """SELECT id FROM divisions
               WHERE level >= 1
               ORDER BY CASE WHEN LOWER(name) = 'fungsional' THEN 0 ELSE 1 END, level ASC, sort_order ASC, id ASC
               LIMIT 1"""
        ).fetchone()
        if default_div:
            division_id = default_div["id"]

    cap_err = check_division_capacity(conn, division_id)
    if cap_err:
        conn.close()
        return jsonify({"error": cap_err}), 400

    photo_path = ""
    photo_original_path = ""
    if "photo_cropped" in request.files and request.files["photo_cropped"].filename:
        photo_path = save_photo_file(request.files["photo_cropped"], "crop")
    if "photo_original" in request.files and request.files["photo_original"].filename:
        photo_original_path = save_photo_file(request.files["photo_original"], "orig")
    if not photo_path and photo_original_path:
        photo_path = photo_original_path
    if not photo_original_path and photo_path:
        photo_original_path = photo_path

    try:
        cur = conn.execute(
            """INSERT INTO employees
               (division_id, nama, nip, pangkat_golongan, jabatan, upt, tmt_cpns, photo_path, photo_original_path, sort_order, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)""",
            (division_id, nama, nip, pangkat_golongan, jabatan, upt, tmt_cpns, photo_path, photo_original_path, now_wit_str())
        )
        eid = cur.lastrowid
        if photo_path:
            conn.execute(
                """INSERT INTO employee_photos (employee_id, photo_path, photo_original_path, is_active, created_at)
                   VALUES (?, ?, ?, 1, ?)""",
                (eid, photo_path, photo_original_path or photo_path, now_wit_str())
            )
        conn.execute("UPDATE users SET linked_employee_id = ? WHERE id = ?", (eid, session["user_id"]))
        conn.commit()
    except sqlite3.IntegrityError as exc:
        conn.close()
        msg = str(exc)
        if "employees.nip" in msg or "UNIQUE" in msg:
            return jsonify({"error": "NIP sudah terdaftar di sistem."}), 409
        return jsonify({"error": f"Gagal menyimpan data pegawai ({msg})."}), 400

    div_info = conn.execute("SELECT name FROM divisions WHERE id = ?", (division_id,)).fetchone() if division_id else None
    updated_user = conn.execute("SELECT * FROM users WHERE id = ?", (session["user_id"],)).fetchone()
    user_payload = serialize_user_session(conn, updated_user)
    conn.close()

    div_name = div_info["name"] if div_info else "Lainnya"
    log_activity(
        "LENGKAPI_PROFIL_DRH",
        f'Melengkapi DRH mandiri sebagai "{nama}" (NIP {nip}) ke {div_name}',
        "pegawai"
    )
    return jsonify({"ok": True, "employee_id": eid, "user": user_payload}), 201


@app.route("/api/login", methods=["POST"])
def api_login():
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or "").strip()
    password = data.get("password") or ""
    if not username or not password:
        return jsonify({"error": "Username dan password wajib diisi."}), 400
    if is_login_rate_limited(username):
        return jsonify({"error": "Terlalu banyak percobaan login gagal. Coba lagi dalam 5 menit."}), 429

    conn = get_db()
    user = conn.execute("SELECT * FROM users WHERE LOWER(username) = LOWER(?)", (username,)).fetchone()
    conn.close()
    if not user or not check_password_hash(user["password_hash"], password):
        log_activity(
            "LOGIN_GAGAL",
            f'Percobaan login gagal untuk username "{username}"',
            "auth",
            {"id": user["id"] if user else None, "username": username, "full_name": user["full_name"] if user else "Tidak Dikenal", "role": user["role"] if user else "-"}
        )
        record_login_failure(username)
        return jsonify({"error": "Username atau password salah."}), 401

    user_dict = dict(user)
    if user_dict.get("totp_enabled") and user_dict.get("totp_secret"):
        session.clear()
        session["pending_2fa_user_id"] = user["id"]
        return jsonify({"ok": True, "requires_2fa": True, "username": user["username"]})

    req_tab = (request.headers.get("X-Tab-Token") or "").strip()
    new_tok, new_tab = issue_new_session_token(user["id"], req_tab)
    session.clear()
    session["user_id"] = user["id"]
    session["username"] = user["username"]
    session["role"] = user["role"]
    session["full_name"] = user["full_name"]
    session["session_token"] = new_tok
    session["boot_id"] = SERVER_BOOT_ID
    conn2 = get_db()
    user_payload = serialize_user_session(conn2, user)
    if password.strip().upper().startswith("BMKG-"):
        user_payload["must_change_password"] = True
    conn2.close()
    clear_login_failures(username)
    log_activity("LOGIN", "Berhasil login ke sistem", "auth")
    return jsonify({"ok": True, "requires_2fa": False, "user": user_payload})


@app.route("/api/login/2fa", methods=["POST"])
def api_login_2fa():
    pending_uid = session.get("pending_2fa_user_id")
    if not pending_uid:
        return jsonify({"error": "Sesi verifikasi tidak ditemukan."}), 400
    data = request.get_json(silent=True) or {}
    code = (data.get("code") or "").strip()

    conn = get_db()
    user = conn.execute("SELECT * FROM users WHERE id = ?", (pending_uid,)).fetchone()
    conn.close()
    if not user or not user["totp_secret"]:
        session.clear()
        return jsonify({"error": "Konfigurasi 2FA tidak valid."}), 400

    if not verify_totp(user["totp_secret"], code):
        log_activity("LOGIN_GAGAL", f'Kode 2FA salah untuk username "{user["username"]}"', "auth", dict(user))
        return jsonify({"error": "Kode 2FA tidak valid."}), 401

    req_tab = (request.headers.get("X-Tab-Token") or "").strip()
    new_tok, new_tab = issue_new_session_token(user["id"], req_tab)
    session.clear()
    session["user_id"] = user["id"]
    session["username"] = user["username"]
    session["role"] = user["role"]
    session["full_name"] = user["full_name"]
    session["session_token"] = new_tok
    session["boot_id"] = SERVER_BOOT_ID
    conn2 = get_db()
    user_payload = serialize_user_session(conn2, user)
    conn2.close()
    log_activity("LOGIN_2FA", "Berhasil login dengan verifikasi 2FA", "auth")
    return jsonify({"ok": True, "user": user_payload})


@app.route("/api/logout", methods=["POST"])
def api_logout():
    if "user_id" in session:
        uid = session.get("user_id")
        sess_tok = session.get("session_token") or ""
        req_tab = (request.headers.get("X-Tab-Token") or "").strip()
        try:
            conn = get_db()
            row = conn.execute(
                "SELECT active_session_token, active_tab_token FROM users WHERE id = ?",
                (uid,)
            ).fetchone()
            if row and (row["active_session_token"] or "") == sess_tok:
                db_tab = row["active_tab_token"] or ""
                if not req_tab or not db_tab or req_tab == db_tab:
                    log_activity("LOGOUT", "Keluar dari sistem", "auth")
                    conn.execute(
                        "UPDATE users SET active_session_token = '', active_tab_token = '' WHERE id = ?",
                        (uid,)
                    )
                    conn.commit()
                    session.clear()
            conn.close()
        except Exception:
            session.clear()
    else:
        session.clear()
    return jsonify({"ok": True})


@app.route("/api/2fa/setup", methods=["POST"])
@login_required
def api_2fa_setup():
    secret = generate_totp_secret()
    session["pending_totp_secret"] = secret
    uri = build_otpauth_uri(session["username"], secret)
    qr_svg = generate_qr_svg(uri)
    return jsonify({"ok": True, "secret": secret, "otpauth_uri": uri, "qr_svg": qr_svg})


@app.route("/api/2fa/enable", methods=["POST"])
@login_required
def api_2fa_enable():
    secret = session.get("pending_totp_secret")
    if not secret:
        return jsonify({"error": "Mulai pengaturan 2FA terlebih dahulu."}), 400
    data = request.get_json(silent=True) or {}
    code = (data.get("code") or "").strip()
    if not verify_totp(secret, code):
        return jsonify({"error": "Kode verifikasi salah. Coba lagi."}), 400

    conn = get_db()
    conn.execute(
        "UPDATE users SET totp_secret = ?, totp_enabled = 1 WHERE id = ?",
        (secret, session["user_id"])
    )
    conn.commit()
    conn.close()
    session.pop("pending_totp_secret", None)
    log_activity("AKTIFKAN_2FA", "Mengaktifkan autentikasi 2FA", "keamanan")
    return jsonify({"ok": True})


@app.route("/api/2fa/disable", methods=["POST"])
@login_required
def api_2fa_disable():
    data = request.get_json(silent=True) or {}
    password = data.get("password") or ""
    conn = get_db()
    user = conn.execute("SELECT password_hash FROM users WHERE id = ?", (session["user_id"],)).fetchone()
    if not user or not check_password_hash(user["password_hash"], password):
        conn.close()
        return jsonify({"error": "Password salah."}), 401
    conn.execute("UPDATE users SET totp_secret = '', totp_enabled = 0 WHERE id = ?", (session["user_id"],))
    conn.commit()
    conn.close()
    log_activity("NONAKTIFKAN_2FA", "Menonaktifkan autentikasi 2FA", "keamanan")
    return jsonify({"ok": True})


@app.route("/api/users/match-preview", methods=["GET"])
@roles_required("super_admin")
def api_users_match_preview():
    name = (request.args.get("name") or "").strip()
    conn = get_db()
    res = match_employees_by_name(conn, name)
    conn.close()
    return jsonify({
        "core_name": normalize_person_name(name),
        "status": res["status"],
        "employee": res["employee"],
        "candidates": res["candidates"][:5],
    })


@app.route("/api/users", methods=["GET"])
@roles_required("super_admin")
def api_users_list():
    conn = get_db()
    rows = conn.execute(
        """SELECT * FROM users
           ORDER BY CASE role WHEN 'super_admin' THEN 0 ELSE 1 END, username"""
    ).fetchall()
    out = []
    for r in rows:
        link = resolve_user_employee_link(conn, r)
        out.append({
            "id": r["id"],
            "username": r["username"],
            "full_name": r["full_name"],
            "role": r["role"],
            "totp_enabled": bool(r["totp_enabled"]),
            "created_at": r["created_at"],
            "explicit_employee_id": r["linked_employee_id"],
            "linked_employee_id": link["linked_employee_id"],
            "linked_employee_name": link["linked_employee_name"],
            "linked_employee_nip": link["linked_employee_nip"],
            "link_status": link["link_status"],
            "link_candidates_count": len(link["candidates"]),
        })
    conn.close()
    return jsonify(out)


@app.route("/api/users", methods=["POST"])
@roles_required("super_admin")
def api_users_create():
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or "").strip().lower()
    full_name = (data.get("full_name") or "").strip()
    role = data.get("role") or "pegawai"
    raw_emp_id = data.get("linked_employee_id")
    linked_employee_id = int(raw_emp_id) if raw_emp_id is not None and str(raw_emp_id).isdigit() else None

    if not username or not full_name:
        return jsonify({"error": "Username dan nama lengkap wajib diisi."}), 400
    if not re.match(r"^[a-z0-9._-]{3,32}$", username):
        return jsonify({"error": "Username 3-32 karakter (huruf kecil, angka, titik, garis bawah)."}), 400
    if role not in ("super_admin", "pegawai"):
        return jsonify({"error": "Role tidak valid."}), 400

    temp_password = generate_random_password()
    conn = get_db()
    match_note = ""
    if role == "super_admin":
        linked_employee_id = None
    elif linked_employee_id is None:
        m = match_employees_by_name(conn, full_name)
        if m["status"] == "auto" and m["employee"]:
            linked_employee_id = m["employee"]["id"]
            match_note = f' (otomatis tertaut ke {m["employee"]["nama"]})'
        elif m["status"] == "ambiguous":
            match_note = " (nama mirip ditemukan - perlu pilih NIP manual)"

    try:
        cur = conn.execute(
            """INSERT INTO users
               (username, password_hash, full_name, role, totp_secret, totp_enabled, linked_employee_id, must_change_password, created_at)
               VALUES (?, ?, ?, ?, '', 0, ?, 1, ?)""",
            (username, hash_password(temp_password), full_name, role, linked_employee_id, now_wit_str())
        )
        conn.commit()
        uid = cur.lastrowid
    except sqlite3.IntegrityError:
        conn.close()
        return jsonify({"error": "Username sudah digunakan."}), 409
    conn.close()
    role_lbl = "Admin" if role == "super_admin" else "Pegawai"
    log_activity("TAMBAH_AKUN", f'Menambahkan akun "{username}" ({full_name} - {role_lbl}){match_note}', "akun")
    return jsonify({
        "ok": True,
        "id": uid,
        "username": username,
        "temp_password": temp_password,
        "linked_employee_id": linked_employee_id,
    }), 201


@app.route("/api/users/<int:uid>", methods=["PUT"])
@roles_required("super_admin")
def api_users_update(uid):
    data = request.get_json(silent=True) or {}
    full_name = (data.get("full_name") or "").strip()
    role = data.get("role") or ""
    raw_emp_id = data.get("linked_employee_id")
    linked_employee_id = int(raw_emp_id) if raw_emp_id is not None and str(raw_emp_id).isdigit() else None

    if not full_name or role not in ("super_admin", "pegawai"):
        return jsonify({"error": "Data akun tidak valid."}), 400

    conn = get_db()
    if uid == session["user_id"] and role != "super_admin":
        conn.close()
        return jsonify({"error": "Tidak dapat menurunkan role akun sendiri."}), 400

    target = conn.execute("SELECT username, role FROM users WHERE id = ?", (uid,)).fetchone()
    if not target:
        conn.close()
        return jsonify({"error": "Akun tidak ditemukan."}), 404
    if target["role"] == "super_admin" and role != "super_admin":
        sa_cnt = conn.execute("SELECT COUNT(*) FROM users WHERE role = 'super_admin'").fetchone()[0]
        if sa_cnt <= 1:
            conn.close()
            return jsonify({"error": "Minimal harus ada 1 akun Admin aktif."}), 400

    if role == "super_admin":
        linked_employee_id = None

    conn.execute(
        "UPDATE users SET full_name = ?, role = ?, linked_employee_id = ? WHERE id = ?",
        (full_name, role, linked_employee_id, uid)
    )
    conn.commit()
    conn.close()
    role_lbl = "Admin" if role == "super_admin" else "Pegawai"
    uname = target["username"] if target else f"#{uid}"
    log_activity("EDIT_AKUN", f'Mengubah akun "{uname}" menjadi {full_name} ({role_lbl})', "akun")
    return jsonify({"ok": True})


@app.route("/api/users/<int:uid>/reset-password", methods=["POST"])
@roles_required("super_admin")
def api_users_reset_password(uid):
    if uid == session["user_id"]:
        return jsonify({"error": "Gunakan menu Akun Saya untuk mengubah password sendiri."}), 400
    conn = get_db()
    target = conn.execute("SELECT username, full_name FROM users WHERE id = ?", (uid,)).fetchone()
    if not target:
        conn.close()
        return jsonify({"error": "Akun tidak ditemukan."}), 404
    temp_password = generate_random_password()
    conn.execute("UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?", (hash_password(temp_password), uid))
    conn.commit()
    conn.close()
    log_activity("RESET_PASSWORD", f'Mereset password akun "{target["username"]}" ({target["full_name"]})', "keamanan")
    return jsonify({
        "ok": True,
        "username": target["username"],
        "full_name": target["full_name"],
        "temp_password": temp_password,
    })


@app.route("/api/users/<int:uid>/reset-2fa", methods=["POST"])
@roles_required("super_admin")
def api_users_reset_2fa(uid):
    conn = get_db()
    target = conn.execute("SELECT username, full_name FROM users WHERE id = ?", (uid,)).fetchone()
    conn.execute("UPDATE users SET totp_secret = '', totp_enabled = 0 WHERE id = ?", (uid,))
    conn.commit()
    conn.close()
    uname = target["username"] if target else f"#{uid}"
    log_activity("RESET_2FA", f'Mereset 2FA akun "{uname}"', "keamanan")
    return jsonify({"ok": True})


@app.route("/api/users/<int:uid>", methods=["DELETE"])
@roles_required("super_admin")
def api_users_delete(uid):
    if uid == session["user_id"]:
        return jsonify({"error": "Tidak dapat menghapus akun sendiri."}), 400
    conn = get_db()
    target = conn.execute("SELECT username, full_name, role FROM users WHERE id = ?", (uid,)).fetchone()
    if target and target["role"] == "super_admin":
        sa_cnt = conn.execute("SELECT COUNT(*) FROM users WHERE role = 'super_admin'").fetchone()[0]
        if sa_cnt <= 1:
            conn.close()
            return jsonify({"error": "Minimal harus ada 1 akun Admin aktif."}), 400
    conn.execute("DELETE FROM users WHERE id = ?", (uid,))
    conn.commit()
    conn.close()
    if target:
        log_activity("HAPUS_AKUN", f'Menghapus akun "{target["username"]}" ({target["full_name"]})', "akun")
    return jsonify({"ok": True})


@app.route("/api/divisions", methods=["GET"])
@login_required
def api_divisions_list():
    conn = get_db()
    rows = conn.execute(
        """SELECT d.*, COUNT(e.id) AS employee_count
           FROM divisions d
           LEFT JOIN employees e ON e.division_id = d.id
           GROUP BY d.id
           ORDER BY d.level ASC, d.sort_order ASC, d.id ASC"""
    ).fetchall()
    conn.close()
    return jsonify([dict(r) for r in rows])


@app.route("/api/divisions", methods=["POST"])
@roles_required("super_admin")
def api_divisions_create():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    level = int(data.get("level", 1))
    sort_order = int(data.get("sort_order", 10))
    accent_color = sanitize_hex_color(data.get("accent_color"), "#1A499A")
    max_members = 1 if level == 0 else int(data.get("max_members", 0))

    if not name:
        return jsonify({"error": "Nama divisi wajib diisi."}), 400

    conn = get_db()
    cur = conn.execute(
        "INSERT INTO divisions (name, level, sort_order, accent_color, max_members, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        (name, level, sort_order, accent_color, max_members, now_wit_str())
    )
    conn.commit()
    did = cur.lastrowid
    conn.close()
    log_activity("TAMBAH_DIVISI", f'Menambahkan divisi "{name}"', "pegawai")
    return jsonify({"ok": True, "id": did}), 201


@app.route("/api/divisions/<int:did>", methods=["PUT"])
@roles_required("super_admin")
def api_divisions_update(did):
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    level = int(data.get("level", 1))
    sort_order = int(data.get("sort_order", 0))
    accent_color = sanitize_hex_color(data.get("accent_color"), "#1A499A")
    max_members = 1 if level == 0 else int(data.get("max_members", 0))

    if not name:
        return jsonify({"error": "Nama divisi wajib diisi."}), 400

    conn = get_db()
    conn.execute(
        "UPDATE divisions SET name = ?, level = ?, sort_order = ?, accent_color = ?, max_members = ? WHERE id = ?",
        (name, level, sort_order, accent_color, max_members, did)
    )
    conn.commit()
    conn.close()
    log_activity("EDIT_DIVISI", f'Mengubah divisi "{name}"', "pegawai")
    return jsonify({"ok": True})


@app.route("/api/divisions/<int:did>", methods=["DELETE"])
@roles_required("super_admin")
def api_divisions_delete(did):
    conn = get_db()
    target = conn.execute("SELECT name FROM divisions WHERE id = ?", (did,)).fetchone()
    conn.execute("UPDATE employees SET division_id = NULL WHERE division_id = ?", (did,))
    conn.execute("DELETE FROM divisions WHERE id = ?", (did,))
    conn.commit()
    conn.close()
    dname = target["name"] if target else f"#{did}"
    log_activity("HAPUS_DIVISI", f'Menghapus divisi "{dname}"', "pegawai")
    return jsonify({"ok": True})


@app.route("/api/org-tree", methods=["GET"])
@login_required
def api_org_tree():
    conn = get_db()
    divs = conn.execute(
        "SELECT * FROM divisions ORDER BY level ASC, sort_order ASC, id ASC"
    ).fetchall()
    emps = conn.execute(
        """SELECT e.*,
                  d.name AS division_name,
                  (SELECT COUNT(*) FROM documents doc WHERE doc.employee_id = e.id) AS doc_count
           FROM employees e
           LEFT JOIN divisions d ON d.id = e.division_id
           ORDER BY e.sort_order ASC, LOWER(e.nama) ASC"""
    ).fetchall()
    conn.close()

    emp_by_div = {}
    unassigned = []
    for e in emps:
        ed = serialize_employee(e)
        if ed["division_id"] is None:
            unassigned.append(ed)
        else:
            emp_by_div.setdefault(ed["division_id"], []).append(ed)

    tree = []
    for d in divs:
        dd = dict(d)
        dd["employees"] = emp_by_div.get(dd["id"], [])
        tree.append(dd)

    return jsonify({"divisions": tree, "unassigned": unassigned})


@app.route("/api/employees/<int:emp_id>", methods=["GET"])
@login_required
def api_employee_detail(emp_id):
    conn = get_db()
    emp = conn.execute(
        """SELECT e.*, d.name AS division_name, d.accent_color AS division_color
           FROM employees e
           LEFT JOIN divisions d ON d.id = e.division_id
           WHERE e.id = ?""",
        (emp_id,)
    ).fetchone()
    if not emp:
        conn.close()
        return jsonify({"error": "Pegawai tidak ditemukan."}), 404

    docs = conn.execute(
        """SELECT doc.*, c.name AS category_name, c.color AS category_color
           FROM documents doc
           JOIN categories c ON c.id = doc.category_id
           WHERE doc.employee_id = ?
           ORDER BY doc.tanggal_surat DESC, doc.id DESC""",
        (emp_id,)
    ).fetchall()

    cats = conn.execute(
        "SELECT * FROM categories ORDER BY CASE WHEN LOWER(name) = LOWER(?) THEN 1 ELSE 0 END, name ASC",
        (FALLBACK_CATEGORY_NAME,)
    ).fetchall()

    photo_rows = conn.execute(
        """SELECT id, employee_id, photo_path, photo_original_path, is_active, created_at
           FROM employee_photos
           WHERE employee_id = ?
           ORDER BY is_active DESC, id DESC""",
        (emp_id,)
    ).fetchall()
    conn.close()

    ed = serialize_employee(emp)

    photos_list = []
    for pr in photo_rows:
        orig_p = pr["photo_original_path"] or pr["photo_path"]
        photos_list.append({
            "id": pr["id"],
            "photo_url": f"/api/uploads/photos/{pr['photo_path']}" if pr["photo_path"] else "",
            "photo_original_url": f"/api/uploads/photos/{orig_p}" if orig_p else "",
            "is_active": bool(pr["is_active"]),
            "created_at": pr["created_at"],
        })

    doc_list = []
    for d in docs:
        dd = dict(d)
        dd["file_url"] = f"/api/documents/{dd['id']}/file"
        doc_list.append(dd)

    return jsonify({
        "employee": ed,
        "photos": photos_list,
        "latest_documents": doc_list[:2],
        "all_documents": doc_list,
        "categories": [dict(c) for c in cats],
    })


def save_photo_file(file_storage, prefix="emp"):
    if not file_storage or not file_storage.filename:
        return ""
    ext = os.path.splitext(file_storage.filename)[1].lower()
    if ext not in ALLOWED_PHOTO_EXT:
        ext = ".jpg"
    fname = f"{prefix}_{uuid.uuid4().hex[:12]}{ext}"
    file_storage.save(os.path.join(UPLOAD_PHOTOS_DIR, fname))
    return fname


def check_division_capacity(conn, division_id, exclude_emp_id=None):
    if not division_id:
        return None
    div = conn.execute("SELECT name, max_members FROM divisions WHERE id = ?", (division_id,)).fetchone()
    if not div or not div["max_members"] or div["max_members"] <= 0:
        return None
    if exclude_emp_id:
        cnt = conn.execute(
            "SELECT COUNT(*) FROM employees WHERE division_id = ? AND id != ?",
            (division_id, exclude_emp_id)
        ).fetchone()[0]
    else:
        cnt = conn.execute(
            "SELECT COUNT(*) FROM employees WHERE division_id = ?",
            (division_id,)
        ).fetchone()[0]
    if cnt >= div["max_members"]:
        return f"Divisi {div['name']} hanya dapat diisi {div['max_members']} pegawai."
    return None


@app.route("/api/employees", methods=["POST"])
@roles_required("super_admin")
def api_employees_create():
    form = request.form
    nama = (form.get("nama") or "").strip()
    nip = (form.get("nip") or "").strip()
    pangkat_golongan = (form.get("pangkat_golongan") or "").strip()
    jabatan = (form.get("jabatan") or "").strip()
    upt = (form.get("upt") or "").strip()
    tmt_cpns = (form.get("tmt_cpns") or "").strip()
    division_id = form.get("division_id")
    division_id = int(division_id) if division_id and division_id.isdigit() else None
    sort_order = int(form.get("sort_order") or 0)

    if not nama or not nip or not jabatan or not tmt_cpns:
        return jsonify({"error": "Nama, NIP, Jabatan, dan TMT Pegawai wajib diisi."}), 400

    conn = get_db()
    cap_err = check_division_capacity(conn, division_id)
    if cap_err:
        conn.close()
        return jsonify({"error": cap_err}), 400

    photo_path = ""
    photo_original_path = ""
    if "photo_cropped" in request.files and request.files["photo_cropped"].filename:
        photo_path = save_photo_file(request.files["photo_cropped"], "crop")
    if "photo_original" in request.files and request.files["photo_original"].filename:
        photo_original_path = save_photo_file(request.files["photo_original"], "orig")
    if not photo_path and photo_original_path:
        photo_path = photo_original_path
    if not photo_original_path and photo_path:
        photo_original_path = photo_path

    try:
        cur = conn.execute(
            """INSERT INTO employees
               (division_id, nama, nip, pangkat_golongan, jabatan, upt, tmt_cpns, photo_path, photo_original_path, sort_order, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (division_id, nama, nip, pangkat_golongan, jabatan, upt, tmt_cpns, photo_path, photo_original_path, sort_order, now_wit_str())
        )
        eid = cur.lastrowid
        if photo_path:
            conn.execute(
                """INSERT INTO employee_photos (employee_id, photo_path, photo_original_path, is_active, created_at)
                   VALUES (?, ?, ?, 1, ?)""",
                (eid, photo_path, photo_original_path or photo_path, now_wit_str())
            )
        conn.commit()
    except sqlite3.IntegrityError as exc:
        conn.close()
        msg = str(exc)
        if "employees.nip" in msg or "UNIQUE" in msg:
            return jsonify({"error": "NIP sudah terdaftar."}), 409
        return jsonify({"error": f"Gagal menyimpan pegawai ({msg})."}), 400
    div_row = conn.execute("SELECT name FROM divisions WHERE id = ?", (division_id,)).fetchone() if division_id else None
    conn.close()
    div_name = div_row["name"] if div_row else "Tanpa Divisi"
    log_activity("TAMBAH_PEGAWAI", f'Menambahkan pegawai "{nama}" (NIP {nip}) ke {div_name}', "pegawai")
    return jsonify({"ok": True, "id": eid}), 201


@app.route("/api/employees/<int:emp_id>", methods=["PUT"])
@roles_required("super_admin", "pegawai")
def api_employees_update(emp_id):
    form = request.form
    nama = (form.get("nama") or "").strip()
    nip = (form.get("nip") or "").strip()
    pangkat_golongan = (form.get("pangkat_golongan") or "").strip()
    jabatan = (form.get("jabatan") or "").strip()
    upt = (form.get("upt") or "").strip()
    tmt_cpns = (form.get("tmt_cpns") or "").strip()
    division_id = form.get("division_id")
    division_id = int(division_id) if division_id and division_id.isdigit() else None
    sort_order = int(form.get("sort_order") or 0)

    if not nama or not nip or not jabatan or not tmt_cpns:
        return jsonify({"error": "Nama, NIP, Jabatan, dan TMT Pegawai wajib diisi."}), 400

    conn = get_db()
    if not can_manage_employee(conn, emp_id):
        conn.close()
        log_activity("AKSES_DITOLAK", f"Mencoba mengedit DRH pegawai #{emp_id} yang bukan miliknya", "keamanan")
        return jsonify({"error": "Anda hanya dapat mengedit profil milik Anda sendiri."}), 403
    existing = conn.execute(
        "SELECT division_id, sort_order, photo_path, photo_original_path FROM employees WHERE id = ?",
        (emp_id,)
    ).fetchone()
    if not existing:
        conn.close()
        return jsonify({"error": "Pegawai tidak ditemukan."}), 404

    if session.get("role") != "super_admin":
        division_id = existing["division_id"]
        sort_order = existing["sort_order"]

    cap_err = check_division_capacity(conn, division_id, exclude_emp_id=emp_id)
    if cap_err:
        conn.close()
        return jsonify({"error": cap_err}), 400

    photo_path = existing["photo_path"]
    photo_original_path = existing["photo_original_path"]

    has_new_crop = "photo_cropped" in request.files and request.files["photo_cropped"].filename
    has_new_orig = "photo_original" in request.files and request.files["photo_original"].filename

    uploaded_new_photo = False
    if has_new_crop or has_new_orig:
        new_crop = save_photo_file(request.files["photo_cropped"], "crop") if has_new_crop else ""
        new_orig = save_photo_file(request.files["photo_original"], "orig") if has_new_orig else ""
        if not new_crop and new_orig:
            new_crop = new_orig
        if not new_orig and new_crop:
            new_orig = new_crop
        if new_crop:
            photo_path = new_crop
            photo_original_path = new_orig
            uploaded_new_photo = True

    if not photo_original_path and photo_path:
        photo_original_path = photo_path

    try:
        conn.execute(
            """UPDATE employees
               SET division_id = ?, nama = ?, nip = ?, pangkat_golongan = ?,
                   jabatan = ?, upt = ?, tmt_cpns = ?, photo_path = ?, photo_original_path = ?, sort_order = ?
               WHERE id = ?""",
            (division_id, nama, nip, pangkat_golongan, jabatan, upt, tmt_cpns, photo_path, photo_original_path, sort_order, emp_id)
        )
        if uploaded_new_photo and photo_path:
            conn.execute("UPDATE employee_photos SET is_active = 0 WHERE employee_id = ?", (emp_id,))
            conn.execute(
                """INSERT INTO employee_photos (employee_id, photo_path, photo_original_path, is_active, created_at)
                   VALUES (?, ?, ?, 1, ?)""",
                (emp_id, photo_path, photo_original_path or photo_path, now_wit_str())
            )
        conn.commit()
    except sqlite3.IntegrityError as exc:
        conn.close()
        msg = str(exc)
        if "employees.nip" in msg or "UNIQUE" in msg:
            return jsonify({"error": "NIP sudah digunakan pegawai lain."}), 409
        return jsonify({"error": f"Gagal memperbarui pegawai ({msg})."}), 400
    conn.close()
    log_activity("EDIT_PEGAWAI", f'Memperbarui DRH pegawai "{nama}" (NIP {nip})', "pegawai")
    return jsonify({"ok": True})


@app.route("/api/employees/<int:emp_id>", methods=["DELETE"])
@roles_required("super_admin")
def api_employees_delete(emp_id):
    conn = get_db()
    emp = conn.execute("SELECT nama, nip, photo_path, photo_original_path FROM employees WHERE id = ?", (emp_id,)).fetchone()
    gal_photos = conn.execute("SELECT photo_path, photo_original_path FROM employee_photos WHERE employee_id = ?", (emp_id,)).fetchall()
    docs = conn.execute("SELECT file_path FROM documents WHERE employee_id = ?", (emp_id,)).fetchall()
    conn.execute("DELETE FROM employees WHERE id = ?", (emp_id,))
    conn.commit()
    conn.close()

    photo_files = set()
    if emp:
        for pkey in ("photo_path", "photo_original_path"):
            if emp[pkey]:
                photo_files.add(emp[pkey])
    for gp in gal_photos:
        for pkey in ("photo_path", "photo_original_path"):
            if gp[pkey]:
                photo_files.add(gp[pkey])
    for pf in photo_files:
        fp = os.path.join(UPLOAD_PHOTOS_DIR, pf)
        if os.path.isfile(fp):
            os.remove(fp)
    for d in docs:
        dp = os.path.join(UPLOAD_DOCS_DIR, d["file_path"])
        if os.path.isfile(dp):
            os.remove(dp)
    if emp:
        log_activity("HAPUS_PEGAWAI", f'Menghapus pegawai "{emp["nama"]}" (NIP {emp["nip"]}) beserta {len(docs)} berkas', "pegawai")
    return jsonify({"ok": True})


@app.route("/api/uploads/photos/<path:filename>")
@login_required
def api_serve_photo(filename):
    full = safe_path_in_dir(UPLOAD_PHOTOS_DIR, filename)
    if not full or not os.path.isfile(full):
        abort(404)
    return send_file(full)


@app.route("/api/categories", methods=["GET"])
@login_required
def api_categories_list():
    conn = get_db()
    ensure_fallback_category(conn)
    conn.commit()
    rows = conn.execute(
        """SELECT c.*, COUNT(d.id) AS doc_count
           FROM categories c
           LEFT JOIN documents d ON d.category_id = c.id
           GROUP BY c.id
           ORDER BY CASE WHEN LOWER(c.name) = LOWER(?) THEN 1 ELSE 0 END, c.name ASC""",
        (FALLBACK_CATEGORY_NAME,)
    ).fetchall()
    conn.close()
    out = []
    for r in rows:
        d = dict(r)
        d["is_protected"] = d["name"].lower() == FALLBACK_CATEGORY_NAME.lower()
        out.append(d)
    return jsonify(out)


@app.route("/api/categories", methods=["POST"])
@roles_required("super_admin", "pegawai")
def api_categories_create():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    color = sanitize_hex_color(data.get("color"), "#1A499A")
    if not name:
        return jsonify({"error": "Nama kategori wajib diisi."}), 400

    conn = get_db()
    try:
        cur = conn.execute(
            "INSERT INTO categories (name, color, created_at) VALUES (?, ?, ?)",
            (name, color, now_wit_str())
        )
        conn.commit()
        cid = cur.lastrowid
    except sqlite3.IntegrityError:
        conn.close()
        return jsonify({"error": "Kategori sudah ada."}), 409
    conn.close()
    log_activity("TAMBAH_KATEGORI", f'Menambahkan kategori surat "{name}"', "surat")
    return jsonify({"ok": True, "id": cid, "name": name, "color": color}), 201


@app.route("/api/categories/<int:cid>", methods=["PUT"])
@roles_required("super_admin")
def api_categories_update(cid):
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    color = sanitize_hex_color(data.get("color"), "#1A499A")
    if not name:
        return jsonify({"error": "Nama kategori wajib diisi."}), 400
    conn = get_db()
    existing = conn.execute("SELECT name FROM categories WHERE id = ?", (cid,)).fetchone()
    if not existing:
        conn.close()
        return jsonify({"error": "Kategori tidak ditemukan."}), 404
    if existing["name"].lower() == FALLBACK_CATEGORY_NAME.lower():
        conn.close()
        return jsonify({"error": "Kategori Lain-lain tidak dapat diubah."}), 400
    try:
        conn.execute("UPDATE categories SET name = ?, color = ? WHERE id = ?", (name, color, cid))
        conn.commit()
    except sqlite3.IntegrityError:
        conn.close()
        return jsonify({"error": "Nama kategori sudah digunakan."}), 409
    conn.close()
    log_activity("EDIT_KATEGORI", f'Mengubah kategori "{existing["name"]}" menjadi "{name}"', "surat")
    return jsonify({"ok": True})


@app.route("/api/categories/<int:cid>", methods=["DELETE"])
@roles_required("super_admin")
def api_categories_delete(cid):
    conn = get_db()
    target = conn.execute("SELECT id, name FROM categories WHERE id = ?", (cid,)).fetchone()
    if not target:
        conn.close()
        return jsonify({"error": "Kategori tidak ditemukan."}), 404
    if target["name"].lower() == FALLBACK_CATEGORY_NAME.lower():
        conn.close()
        return jsonify({"error": "Kategori Lain-lain tidak dapat dihapus."}), 400

    fallback_id = ensure_fallback_category(conn)
    moved = conn.execute(
        "UPDATE documents SET category_id = ? WHERE category_id = ?",
        (fallback_id, cid)
    ).rowcount
    conn.execute("DELETE FROM categories WHERE id = ?", (cid,))
    conn.commit()
    conn.close()
    extra = f" ({moved} surat dipindah ke Lain-lain)" if moved else ""
    log_activity("HAPUS_KATEGORI", f'Menghapus kategori "{target["name"]}"{extra}', "surat")
    return jsonify({"ok": True, "moved_count": moved})


@app.route("/api/employees/<int:emp_id>/documents", methods=["POST"])
@roles_required("super_admin", "pegawai")
def api_documents_upload(emp_id):
    form = request.form
    title = (form.get("title") or "").strip()
    nomor_surat = (form.get("nomor_surat") or "").strip()
    tanggal_surat = (form.get("tanggal_surat") or "").strip()
    catatan = (form.get("catatan") or "").strip()
    category_id = form.get("category_id")
    new_category_name = (form.get("new_category_name") or "").strip()

    if not title:
        return jsonify({"error": "Judul surat wajib diisi."}), 400
    if "file" not in request.files or not request.files["file"].filename:
        return jsonify({"error": "Berkas surat wajib dipilih."}), 400

    f = request.files["file"]
    orig_name = f.filename
    ext = os.path.splitext(orig_name)[1].lower()
    if ext not in ALLOWED_DOC_EXT:
        return jsonify({"error": "Format berkas tidak didukung."}), 400

    conn = get_db()
    if not can_manage_employee(conn, emp_id):
        conn.close()
        log_activity("AKSES_DITOLAK", f"Mencoba mengunggah surat ke profil pegawai #{emp_id}", "keamanan")
        return jsonify({"error": "Anda hanya dapat mengunggah surat pada profil Anda sendiri."}), 403
    emp = conn.execute("SELECT id, nama FROM employees WHERE id = ?", (emp_id,)).fetchone()
    if not emp:
        conn.close()
        return jsonify({"error": "Pegawai tidak ditemukan."}), 404

    if new_category_name:
        existing_cat = conn.execute("SELECT id FROM categories WHERE LOWER(name) = LOWER(?)", (new_category_name,)).fetchone()
        if existing_cat:
            cat_id = existing_cat["id"]
        else:
            cur = conn.execute(
                "INSERT INTO categories (name, color, created_at) VALUES (?, ?, ?)",
                (new_category_name, "#1A499A", now_wit_str())
            )
            cat_id = cur.lastrowid
    elif category_id and str(category_id).isdigit():
        cat_id = int(category_id)
    else:
        cat_id = ensure_fallback_category(conn)

    saved_name = f"doc_{uuid.uuid4().hex[:12]}{ext}"
    f.save(os.path.join(UPLOAD_DOCS_DIR, saved_name))

    cur = conn.execute(
        """INSERT INTO documents
           (employee_id, category_id, title, nomor_surat, tanggal_surat, file_path, original_filename, file_ext, catatan, uploaded_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (emp_id, cat_id, title, nomor_surat, tanggal_surat, saved_name, orig_name, ext, catatan, session["user_id"], now_wit_str())
    )
    cat_row = conn.execute("SELECT name FROM categories WHERE id = ?", (cat_id,)).fetchone()
    conn.commit()
    doc_id = cur.lastrowid
    conn.close()
    cname = cat_row["name"] if cat_row else "Lain-lain"
    log_activity("UNGGAH_SURAT", f'Mengunggah "{title}" ke {cname} milik {emp["nama"]}', "surat")
    return jsonify({"ok": True, "id": doc_id}), 201


@app.route("/api/documents/<int:doc_id>", methods=["DELETE"])
@roles_required("super_admin", "pegawai")
def api_documents_delete(doc_id):
    conn = get_db()
    doc = conn.execute(
        """SELECT d.employee_id, d.uploaded_by, d.file_path, d.title, e.nama AS employee_nama
           FROM documents d LEFT JOIN employees e ON e.id = d.employee_id
           WHERE d.id = ?""",
        (doc_id,)
    ).fetchone()
    if not doc:
        conn.close()
        return jsonify({"error": "Berkas tidak ditemukan."}), 404

    if doc["employee_id"] is None:
        allowed = (session.get("role") == "super_admin") or (doc["uploaded_by"] == session.get("user_id"))
        if not allowed:
            conn.close()
            log_activity("AKSES_DITOLAK", f'Mencoba menghapus berkas tanpa pemilik "{doc["title"]}"', "keamanan")
            return jsonify({"error": "Hanya pengunggah atau Admin yang dapat menghapus berkas ini."}), 403
    elif not can_manage_employee(conn, doc["employee_id"]):
        conn.close()
        log_activity("AKSES_DITOLAK", f'Mencoba menghapus surat "{doc["title"]}" milik {doc["employee_nama"] or "-"}', "keamanan")
        return jsonify({"error": "Anda hanya dapat menghapus berkas milik Anda sendiri."}), 403

    conn.execute("DELETE FROM documents WHERE id = ?", (doc_id,))
    conn.commit()
    conn.close()

    fp = os.path.join(UPLOAD_DOCS_DIR, doc["file_path"])
    if os.path.isfile(fp):
        os.remove(fp)
    owner_label = doc["employee_nama"] if doc["employee_id"] is not None else "Arsip Umum"
    log_activity("HAPUS_SURAT", f'Menghapus surat "{doc["title"]}" ({owner_label})', "surat")
    return jsonify({"ok": True})


@app.route("/api/documents/<int:doc_id>/file", methods=["GET"])
@login_required
def api_documents_file(doc_id):
    conn = get_db()
    doc = conn.execute("SELECT * FROM documents WHERE id = ?", (doc_id,)).fetchone()
    conn.close()
    if not doc:
        abort(404)
    fp = safe_path_in_dir(UPLOAD_DOCS_DIR, doc["file_path"])
    if not fp or not os.path.isfile(fp):
        abort(404)

    download = request.args.get("download") == "1"
    mime = mimetypes.guess_type(fp)[0] or "application/octet-stream"
    return send_file(
        fp,
        mimetype=mime,
        as_attachment=download,
        download_name=doc["original_filename"]
    )


# ---- Universal Search API (Pegawai + Surat + Kategori) ----
@app.route("/api/search", methods=["GET"])
@login_required
def api_universal_search():
    q = (request.args.get("q") or "").strip()
    if not q:
        return jsonify({"employees": [], "documents": []})
    like = f"%{q}%"
    conn = get_db()
    emps = conn.execute(
        """SELECT e.*, d.name AS division_name,
                  (SELECT COUNT(*) FROM documents doc WHERE doc.employee_id = e.id) AS doc_count
           FROM employees e
           LEFT JOIN divisions d ON d.id = e.division_id
           WHERE e.nama LIKE ? OR e.nip LIKE ? OR e.jabatan LIKE ?
              OR e.pangkat_golongan LIKE ? OR e.upt LIKE ? OR IFNULL(d.name, '') LIKE ?
           ORDER BY e.nama ASC
           LIMIT 12""",
        (like, like, like, like, like, like)
    ).fetchall()

    docs = conn.execute(
        """SELECT doc.*, c.name AS category_name, c.color AS category_color,
                  COALESCE(e.nama, 'Arsip Umum') AS employee_nama,
                  COALESCE(e.nip, '') AS employee_nip
           FROM documents doc
           JOIN categories c ON c.id = doc.category_id
           LEFT JOIN employees e ON e.id = doc.employee_id
           WHERE doc.title LIKE ? OR doc.nomor_surat LIKE ? OR doc.original_filename LIKE ?
              OR c.name LIKE ? OR IFNULL(e.nama, 'Arsip Umum') LIKE ? OR IFNULL(e.nip, '') LIKE ?
           ORDER BY doc.tanggal_surat DESC, doc.id DESC
           LIMIT 18""",
        (like, like, like, like, like, like)
    ).fetchall()
    conn.close()

    emp_list = [serialize_employee(e) for e in emps]
    doc_list = []
    for d in docs:
        dd = dict(d)
        dd["file_url"] = f"/api/documents/{dd['id']}/file"
        doc_list.append(dd)
    return jsonify({"employees": emp_list, "documents": doc_list})


# ---- Category Documents API (Click category -> show employees & docs) ----
@app.route("/api/categories/<int:cid>/documents", methods=["GET"])
@login_required
def api_category_documents(cid):
    conn = get_db()
    cat = conn.execute("SELECT * FROM categories WHERE id = ?", (cid,)).fetchone()
    if not cat:
        conn.close()
        return jsonify({"error": "Kategori tidak ditemukan."}), 404
    docs = conn.execute(
        """SELECT doc.*, c.name AS category_name, c.color AS category_color,
                  COALESCE(e.nama, 'Arsip Umum') AS employee_nama,
                  COALESCE(e.nip, '') AS employee_nip,
                  COALESCE(e.jabatan, '') AS employee_jabatan,
                  COALESCE(e.photo_path, '') AS employee_photo,
                  u.full_name AS uploader_name
           FROM documents doc
           JOIN categories c ON c.id = doc.category_id
           LEFT JOIN employees e ON e.id = doc.employee_id
           LEFT JOIN users u ON u.id = doc.uploaded_by
           WHERE doc.category_id = ?
           ORDER BY doc.tanggal_surat DESC, doc.id DESC""",
        (cid,)
    ).fetchall()
    conn.close()

    doc_list = []
    for d in docs:
        dd = dict(d)
        dd["file_url"] = f"/api/documents/{dd['id']}/file"
        dd["employee_photo_url"] = f"/api/uploads/photos/{dd['employee_photo']}" if dd.get("employee_photo") else ""
        doc_list.append(dd)
    return jsonify({"category": dict(cat), "documents": doc_list})


# ---- Quick Reassign Document Category ----
@app.route("/api/documents/<int:doc_id>", methods=["PATCH"])
@roles_required("super_admin", "pegawai")
def api_documents_patch(doc_id):
    data = request.get_json(silent=True) or {}
    category_id = data.get("category_id")
    if not category_id or not str(category_id).isdigit():
        return jsonify({"error": "Kategori tidak valid."}), 400
    cid = int(category_id)
    conn = get_db()
    cat = conn.execute("SELECT id, name FROM categories WHERE id = ?", (cid,)).fetchone()
    if not cat:
        conn.close()
        return jsonify({"error": "Kategori tidak ditemukan."}), 404
    doc_info = conn.execute(
        """SELECT d.employee_id, d.title, c.name AS old_cat, COALESCE(e.nama, 'Arsip Umum') AS employee_nama
           FROM documents d
           JOIN categories c ON c.id = d.category_id
           LEFT JOIN employees e ON e.id = d.employee_id
           WHERE d.id = ?""",
        (doc_id,)
    ).fetchone()
    if not doc_info:
        conn.close()
        return jsonify({"error": "Berkas tidak ditemukan."}), 404
    if doc_info["employee_id"] is None:
        conn.close()
        return jsonify({"error": "Berkas tanpa pemilik khusus berada di kategori Lain-lain. Tautkan ke pegawai terlebih dahulu."}), 400
    if not can_manage_employee(conn, doc_info["employee_id"]):
        conn.close()
        log_activity("AKSES_DITOLAK", f'Mencoba memindah kategori surat "{doc_info["title"]}" milik {doc_info["employee_nama"]}', "keamanan")
        return jsonify({"error": "Anda hanya dapat memindahkan berkas milik Anda sendiri."}), 403
    conn.execute("UPDATE documents SET category_id = ? WHERE id = ?", (cid, doc_id))
    conn.commit()
    conn.close()
    if doc_info["old_cat"] != cat["name"]:
        log_activity(
            "PINDAH_KATEGORI",
            f'Memindahkan "{doc_info["title"]}" ({doc_info["employee_nama"]}) dari {doc_info["old_cat"]} ke {cat["name"]}',
            "surat"
        )
    return jsonify({"ok": True, "category_id": cid, "category_name": cat["name"]})


# ---- Quick Move Employee Division ----
@app.route("/api/employees/<int:emp_id>/division", methods=["PATCH"])
@roles_required("super_admin")
def api_employee_move_division(emp_id):
    data = request.get_json(silent=True) or {}
    raw_div = data.get("division_id")
    division_id = int(raw_div) if raw_div is not None and str(raw_div).isdigit() else None
    conn = get_db()
    cap_err = check_division_capacity(conn, division_id, exclude_emp_id=emp_id)
    if cap_err:
        conn.close()
        return jsonify({"error": cap_err}), 400
    emp_row = conn.execute("SELECT nama, division_id FROM employees WHERE id = ?", (emp_id,)).fetchone()
    if not emp_row:
        conn.close()
        return jsonify({"error": "Pegawai tidak ditemukan."}), 404
    old_div = conn.execute("SELECT name FROM divisions WHERE id = ?", (emp_row["division_id"],)).fetchone() if emp_row["division_id"] else None
    new_div = conn.execute("SELECT name FROM divisions WHERE id = ?", (division_id,)).fetchone() if division_id else None
    conn.execute("UPDATE employees SET division_id = ? WHERE id = ?", (division_id, emp_id))
    conn.commit()
    conn.close()
    old_n = old_div["name"] if old_div else "Tanpa Divisi"
    new_n = new_div["name"] if new_div else "Tanpa Divisi"
    log_activity("PINDAH_DIVISI", f'Memindahkan "{emp_row["nama"]}" dari {old_n} ke {new_n}', "pegawai")
    return jsonify({"ok": True})



# ---- Toggle Mutasi Pegawai (Admin Only) ----
@app.route("/api/employees/<int:emp_id>/mutasi", methods=["PATCH"])
@roles_required("super_admin")
def api_employee_mutasi(emp_id):
    data = request.get_json(silent=True) or {}
    is_mutasi = bool(data.get("is_mutasi"))
    mutasi_tanggal = (data.get("mutasi_tanggal") or "").strip()
    mutasi_upt = (data.get("mutasi_upt") or "").strip()

    conn = get_db()
    emp = conn.execute("SELECT id, nama, nip FROM employees WHERE id = ?", (emp_id,)).fetchone()
    if not emp:
        conn.close()
        return jsonify({"error": "Pegawai tidak ditemukan."}), 404

    if is_mutasi:
        if not mutasi_tanggal or not mutasi_upt:
            conn.close()
            return jsonify({"error": "Tanggal mutasi dan UPT tujuan wajib diisi."}), 400
        conn.execute(
            "UPDATE employees SET is_mutasi = 1, mutasi_tanggal = ?, mutasi_upt = ? WHERE id = ?",
            (mutasi_tanggal, mutasi_upt, emp_id)
        )
        conn.commit()
        conn.close()
        log_activity(
            "MUTASI_PEGAWAI",
            f'Menandai mutasi "{emp["nama"]}" (NIP {emp["nip"]}) ke {mutasi_upt} per {mutasi_tanggal}',
            "pegawai"
        )
        return jsonify({"ok": True, "is_mutasi": True, "mutasi_tanggal": mutasi_tanggal, "mutasi_upt": mutasi_upt})

    conn.execute(
        "UPDATE employees SET is_mutasi = 0, mutasi_tanggal = '', mutasi_upt = '' WHERE id = ?",
        (emp_id,)
    )
    conn.commit()
    conn.close()
    log_activity("BATAL_MUTASI", f'Membatalkan status mutasi "{emp["nama"]}" (NIP {emp["nip"]})', "pegawai")
    return jsonify({"ok": True, "is_mutasi": False, "mutasi_tanggal": "", "mutasi_upt": ""})


# ---- Unassigned / Orphan Documents API (Berkas Tanpa Pemilik -> Khusus Lain-lain) ----
@app.route("/api/unassigned-documents", methods=["GET"])
@login_required
def api_unassigned_documents_list():
    q = (request.args.get("q") or "").strip()
    date_filter = (request.args.get("date") or "").strip()
    try:
        page = max(1, int(request.args.get("page", 1)))
    except ValueError:
        page = 1
    try:
        per_page = max(5, min(50, int(request.args.get("per_page", 10))))
    except ValueError:
        per_page = 10

    where = ["doc.employee_id IS NULL"]
    params = []
    if date_filter:
        where.append("(doc.tanggal_surat = ? OR doc.created_at LIKE ?)")
        params.extend([date_filter, f"{date_filter}%"])
    if q:
        like = f"%{q}%"
        where.append("(doc.title LIKE ? OR doc.nomor_surat LIKE ? OR doc.original_filename LIKE ? OR IFNULL(u.full_name, '') LIKE ?)")
        params.extend([like, like, like, like])

    where_sql = " AND ".join(where)
    conn = get_db()
    total_filtered = conn.execute(
        f"""SELECT COUNT(*)
            FROM documents doc
            LEFT JOIN users u ON u.id = doc.uploaded_by
            WHERE {where_sql}""",
        params
    ).fetchone()[0]
    total_pages = max(1, (total_filtered + per_page - 1) // per_page)
    if page > total_pages:
        page = total_pages
    offset = (page - 1) * per_page

    rows = conn.execute(
        f"""SELECT doc.*, c.name AS category_name, c.color AS category_color,
                   COALESCE(u.full_name, 'Sistem') AS uploader_name,
                   COALESCE(u.username, '-') AS uploader_username
            FROM documents doc
            JOIN categories c ON c.id = doc.category_id
            LEFT JOIN users u ON u.id = doc.uploaded_by
            WHERE {where_sql}
            ORDER BY doc.created_at DESC, doc.id DESC
            LIMIT ? OFFSET ?""",
        (*params, per_page, offset)
    ).fetchall()
    total_count = conn.execute("SELECT COUNT(*) FROM documents WHERE employee_id IS NULL").fetchone()[0]
    conn.close()

    uid = session.get("user_id")
    is_sa = session.get("role") == "super_admin"
    docs = []
    for r in rows:
        d = dict(r)
        d["employee_nama"] = "Arsip Umum"
        d["file_url"] = f"/api/documents/{d['id']}/file"
        d["can_delete"] = is_sa or (d.get("uploaded_by") == uid)
        docs.append(d)

    return jsonify({
        "documents": docs,
        "total_count": total_count,
        "pagination": {
            "page": page,
            "per_page": per_page,
            "total_filtered": total_filtered,
            "total_pages": total_pages,
        },
    })


@app.route("/api/unassigned-documents", methods=["POST"])
@roles_required("super_admin", "pegawai")
def api_unassigned_documents_upload():
    form = request.form
    title = (form.get("title") or "").strip()
    nomor_surat = (form.get("nomor_surat") or "").strip()
    tanggal_surat = (form.get("tanggal_surat") or "").strip()

    if not title:
        return jsonify({"error": "Judul surat wajib diisi."}), 400
    if "file" not in request.files or not request.files["file"].filename:
        return jsonify({"error": "Berkas surat wajib dipilih."}), 400

    f = request.files["file"]
    orig_name = f.filename
    ext = os.path.splitext(orig_name)[1].lower()
    if ext not in ALLOWED_DOC_EXT:
        return jsonify({"error": "Format berkas tidak didukung."}), 400

    conn = get_db()
    fallback_cat_id = ensure_fallback_category(conn)

    saved_name = f"doc_{uuid.uuid4().hex[:12]}{ext}"
    f.save(os.path.join(UPLOAD_DOCS_DIR, saved_name))

    cur = conn.execute(
        """INSERT INTO documents
           (employee_id, category_id, title, nomor_surat, tanggal_surat, file_path, original_filename, file_ext, catatan, uploaded_by, created_at)
           VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)""",
        (fallback_cat_id, title, nomor_surat, tanggal_surat, saved_name, orig_name, ext, session["user_id"], now_wit_str())
    )
    conn.commit()
    doc_id = cur.lastrowid
    conn.close()

    log_activity("UNGGAH_BERKAS_UMUM", f'Mengunggah berkas tanpa pemilik "{title}" ke kategori {FALLBACK_CATEGORY_NAME}', "surat")
    return jsonify({"ok": True, "id": doc_id}), 201


@app.route("/api/documents/<int:doc_id>/assign", methods=["PATCH"])
@roles_required("super_admin", "pegawai")
def api_documents_assign_owner(doc_id):
    data = request.get_json(silent=True) or {}
    raw_emp_id = data.get("employee_id")
    raw_cat_id = data.get("category_id")

    if not raw_emp_id or not str(raw_emp_id).isdigit():
        return jsonify({"error": "Pilih pegawai tujuan terlebih dahulu."}), 400
    target_emp_id = int(raw_emp_id)

    conn = get_db()
    if not can_manage_employee(conn, target_emp_id):
        conn.close()
        log_activity("AKSES_DITOLAK", f"Mencoba menautkan berkas #{doc_id} ke pegawai #{target_emp_id}", "keamanan")
        return jsonify({"error": "Anda hanya dapat memindahkan berkas ke profil Anda sendiri."}), 403

    doc = conn.execute("SELECT id, title, employee_id, category_id FROM documents WHERE id = ?", (doc_id,)).fetchone()
    if not doc:
        conn.close()
        return jsonify({"error": "Berkas tidak ditemukan."}), 404
    if doc["employee_id"] is not None and session.get("role") != "super_admin":
        conn.close()
        return jsonify({"error": "Berkas ini sudah memiliki pemilik."}), 400

    emp = conn.execute("SELECT id, nama FROM employees WHERE id = ?", (target_emp_id,)).fetchone()
    if not emp:
        conn.close()
        return jsonify({"error": "Pegawai tidak ditemukan."}), 404

    target_cat_id = doc["category_id"]
    if raw_cat_id and str(raw_cat_id).isdigit():
        cat_chk = conn.execute("SELECT id, name FROM categories WHERE id = ?", (int(raw_cat_id),)).fetchone()
        if cat_chk:
            target_cat_id = cat_chk["id"]

    cat_row = conn.execute("SELECT name FROM categories WHERE id = ?", (target_cat_id,)).fetchone()
    conn.execute(
        "UPDATE documents SET employee_id = ?, category_id = ? WHERE id = ?",
        (target_emp_id, target_cat_id, doc_id)
    )
    conn.commit()
    conn.close()

    cname = cat_row["name"] if cat_row else FALLBACK_CATEGORY_NAME
    log_activity("TAUTKAN_BERKAS", f'Menautkan berkas "{doc["title"]}" ke {emp["nama"]} ({cname})', "surat")
    return jsonify({"ok": True, "employee_id": target_emp_id, "employee_nama": emp["nama"], "category_name": cname})


@app.route("/api/documents/<int:doc_id>/unassign", methods=["PATCH"])
@roles_required("super_admin", "pegawai")
def api_documents_unassign_owner(doc_id):
    conn = get_db()
    doc = conn.execute(
        """SELECT d.id, d.title, d.employee_id, e.nama AS employee_nama
           FROM documents d
           LEFT JOIN employees e ON e.id = d.employee_id
           WHERE d.id = ?""",
        (doc_id,)
    ).fetchone()
    if not doc:
        conn.close()
        return jsonify({"error": "Berkas tidak ditemukan."}), 404
    if doc["employee_id"] is None:
        conn.close()
        return jsonify({"error": "Berkas sudah berada di Arsip Umum."}), 400
    if not can_manage_employee(conn, doc["employee_id"]):
        conn.close()
        log_activity("AKSES_DITOLAK", f'Mencoba mengembalikan surat "{doc["title"]}" milik {doc["employee_nama"] or "-"} ke Arsip Umum', "keamanan")
        return jsonify({"error": "Anda hanya dapat memindahkan berkas milik Anda sendiri."}), 403

    fallback_cat_id = ensure_fallback_category(conn)
    conn.execute(
        "UPDATE documents SET employee_id = NULL, category_id = ? WHERE id = ?",
        (fallback_cat_id, doc_id)
    )
    conn.commit()
    conn.close()

    log_activity(
        "KEMBALIKAN_BERKAS",
        f'Mengembalikan surat "{doc["title"]}" dari {doc["employee_nama"] or "-"} ke Arsip Umum ({FALLBACK_CATEGORY_NAME})',
        "surat"
    )
    return jsonify({"ok": True})


# ---- Activity Logs API (Admin Only, Paginated 25/page + Archive Reset) ----
INDO_MONTHS_FULL = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
]

def format_date_indo_full(ts_str):
    if not ts_str:
        return ""
    date_part = str(ts_str).split(" ")[0]
    parts = date_part.split("-")
    if len(parts) != 3:
        return date_part
    try:
        y, m, d = int(parts[0]), int(parts[1]), int(parts[2])
        m_name = INDO_MONTHS_FULL[m - 1] if 1 <= m <= 12 else parts[1]
        return f"{d} {m_name} {y}"
    except ValueError:
        return date_part


@app.route("/api/logs", methods=["GET"])
@login_required
def api_activity_logs():
    q = (request.args.get("q") or "").strip()
    category = (request.args.get("category") or "all").strip().lower()
    date_filter = (request.args.get("date") or "").strip()
    try:
        page = max(1, int(request.args.get("page", 1)))
    except ValueError:
        page = 1
    try:
        per_page = max(5, min(100, int(request.args.get("per_page", 25))))
    except ValueError:
        per_page = 25

    where = []
    params = []
    if category and category != "all":
        where.append("category = ?")
        params.append(category)
    if date_filter:
        where.append("created_at LIKE ?")
        params.append(f"{date_filter}%")
    if q:
        like = f"%{q}%"
        where.append("(username LIKE ? OR full_name LIKE ? OR action LIKE ? OR description LIKE ?)")
        params.extend([like, like, like, like])

    where_sql = f"WHERE {' AND '.join(where)}" if where else ""
    today_prefix = now_wit().strftime("%Y-%m-%d") + "%"

    conn = get_db()
    total_filtered = conn.execute(
        f"SELECT COUNT(*) FROM activity_logs {where_sql}",
        params
    ).fetchone()[0]
    total_pages = max(1, (total_filtered + per_page - 1) // per_page)
    if page > total_pages:
        page = total_pages
    offset = (page - 1) * per_page

    rows = conn.execute(
        f"""SELECT id, user_id, username, full_name, role, action, category, description, created_at
            FROM activity_logs
            {where_sql}
            ORDER BY created_at DESC, id DESC
            LIMIT ? OFFSET ?""",
        (*params, per_page, offset)
    ).fetchall()

    total_logs = conn.execute("SELECT COUNT(*) FROM activity_logs").fetchone()[0]
    today_total = conn.execute(
        "SELECT COUNT(*) FROM activity_logs WHERE created_at LIKE ?", (today_prefix,)
    ).fetchone()[0]
    today_login = conn.execute(
        "SELECT COUNT(*) FROM activity_logs WHERE created_at LIKE ? AND action IN ('LOGIN', 'LOGIN_2FA')",
        (today_prefix,)
    ).fetchone()[0]
    today_changes = conn.execute(
        "SELECT COUNT(*) FROM activity_logs WHERE created_at LIKE ? AND category IN ('pegawai', 'surat', 'akun', 'keamanan')",
        (today_prefix,)
    ).fetchone()[0]
    archives_count = conn.execute("SELECT COUNT(*) FROM log_archives").fetchone()[0]
    conn.close()

    return jsonify({
        "logs": [dict(r) for r in rows],
        "pagination": {
            "page": page,
            "per_page": per_page,
            "total_filtered": total_filtered,
            "total_pages": total_pages,
        },
        "archives_count": archives_count,
        "stats": {
            "total": total_logs,
            "today_total": today_total,
            "today_login": today_login,
            "today_changes": today_changes,
        },
    })


@app.route("/api/logs/reset", methods=["POST"])
@roles_required("super_admin")
def api_activity_logs_reset():
    conn = get_db()
    rows = conn.execute(
        """SELECT created_at, username, full_name, role, action, category, description
           FROM activity_logs
           ORDER BY created_at ASC, id ASC"""
    ).fetchall()
    if not rows:
        conn.close()
        return jsonify({"error": "Tidak ada log aktivitas untuk direset."}), 400

    first_ts = rows[0]["created_at"]
    last_ts = rows[-1]["created_at"]
    d_from = format_date_indo_full(first_ts)
    d_to = format_date_indo_full(last_ts)
    title_name = f"Log {d_from}.csv" if d_from == d_to else f"Log {d_from} - {d_to}.csv"
    stored_name = f"log_{uuid.uuid4().hex[:12]}.csv"
    full_path = os.path.join(LOG_ARCHIVES_DIR, stored_name)

    with open(full_path, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["Waktu (WIT)", "Username", "Nama Lengkap", "Role", "Aktivitas", "Kategori", "Keterangan"])
        for r in rows:
            writer.writerow([
                r["created_at"], r["username"], r["full_name"],
                r["role"], r["action"], r["category"], r["description"]
            ])

    cur = conn.execute(
        """INSERT INTO log_archives (filename, file_path, row_count, date_from, date_to, created_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (title_name, stored_name, len(rows), d_from, d_to, now_wit_str())
    )
    archive_id = cur.lastrowid
    conn.execute("DELETE FROM activity_logs")
    conn.commit()
    conn.close()

    return jsonify({
        "ok": True,
        "archive": {
            "id": archive_id,
            "filename": title_name,
            "row_count": len(rows),
        },
    })


@app.route("/api/logs/archives", methods=["GET"])
@login_required
def api_activity_logs_archives():
    conn = get_db()
    rows = conn.execute(
        "SELECT id, filename, row_count, date_from, date_to, created_at FROM log_archives ORDER BY id DESC"
    ).fetchall()
    conn.close()
    return jsonify([dict(r) for r in rows])


@app.route("/api/logs/archives/<int:arch_id>/download", methods=["GET"])
@login_required
def api_activity_logs_archive_download(arch_id):
    conn = get_db()
    row = conn.execute("SELECT filename, file_path FROM log_archives WHERE id = ?", (arch_id,)).fetchone()
    conn.close()
    if not row:
        abort(404)
    fp = safe_path_in_dir(LOG_ARCHIVES_DIR, row["file_path"])
    if not fp or not os.path.isfile(fp):
        abort(404)
    return send_file(fp, mimetype="text/csv", as_attachment=True, download_name=row["filename"])


# ---- Employee Photo Gallery API (Shuffle / Activate & Delete) ----
@app.route("/api/employees/<int:emp_id>/photos/<int:photo_id>/activate", methods=["PATCH"])
@roles_required("super_admin", "pegawai")
def api_employee_photo_activate(emp_id, photo_id):
    conn = get_db()
    if not can_manage_employee(conn, emp_id):
        conn.close()
        return jsonify({"error": "Anda tidak memiliki izin mengubah foto profil ini."}), 403
    row = conn.execute(
        "SELECT id, photo_path, photo_original_path FROM employee_photos WHERE id = ? AND employee_id = ?",
        (photo_id, emp_id)
    ).fetchone()
    if not row:
        conn.close()
        return jsonify({"error": "Foto tidak ditemukan."}), 404
    conn.execute("UPDATE employee_photos SET is_active = 0 WHERE employee_id = ?", (emp_id,))
    conn.execute("UPDATE employee_photos SET is_active = 1 WHERE id = ?", (photo_id,))
    conn.execute(
        "UPDATE employees SET photo_path = ?, photo_original_path = ? WHERE id = ?",
        (row["photo_path"], row["photo_original_path"] or row["photo_path"], emp_id)
    )
    conn.commit()
    conn.close()
    return jsonify({
        "ok": True,
        "photo_id": photo_id,
        "photo_url": f"/api/uploads/photos/{row['photo_path']}",
        "photo_original_url": f"/api/uploads/photos/{row['photo_original_path'] or row['photo_path']}",
    })


@app.route("/api/employees/<int:emp_id>/photos/<int:photo_id>", methods=["DELETE"])
@roles_required("super_admin", "pegawai")
def api_employee_photo_delete(emp_id, photo_id):
    conn = get_db()
    if not can_manage_employee(conn, emp_id):
        conn.close()
        return jsonify({"error": "Anda tidak memiliki izin menghapus foto profil ini."}), 403
    row = conn.execute(
        "SELECT id, photo_path, photo_original_path, is_active FROM employee_photos WHERE id = ? AND employee_id = ?",
        (photo_id, emp_id)
    ).fetchone()
    if not row:
        conn.close()
        return jsonify({"error": "Foto tidak ditemukan."}), 404

    conn.execute("DELETE FROM employee_photos WHERE id = ?", (photo_id,))

    # Pick fallback active photo if needed
    remaining = conn.execute(
        "SELECT id, photo_path, photo_original_path, is_active FROM employee_photos WHERE employee_id = ? ORDER BY is_active DESC, id DESC",
        (emp_id,)
    ).fetchall()
    if remaining:
        active_row = remaining[0]
        if not active_row["is_active"]:
            conn.execute("UPDATE employee_photos SET is_active = 1 WHERE id = ?", (active_row["id"],))
        conn.execute(
            "UPDATE employees SET photo_path = ?, photo_original_path = ? WHERE id = ?",
            (active_row["photo_path"], active_row["photo_original_path"] or active_row["photo_path"], emp_id)
        )
    else:
        conn.execute("UPDATE employees SET photo_path = '', photo_original_path = '' WHERE id = ?", (emp_id,))

    emp_row = conn.execute("SELECT nama FROM employees WHERE id = ?", (emp_id,)).fetchone()
    conn.commit()
    conn.close()

    for pf in {row["photo_path"], row["photo_original_path"]}:
        if pf:
            fp = os.path.join(UPLOAD_PHOTOS_DIR, pf)
            if os.path.isfile(fp):
                os.remove(fp)

    if emp_row:
        log_activity("HAPUS_FOTO_PEGAWAI", f'Menghapus foto profil "{emp_row["nama"]}"', "pegawai")
    return jsonify({"ok": True})


# ---- Buku Tamu (Guestbook + Google Form QR & Sync) ----
def get_app_meta(conn, key, default=""):
    row = conn.execute("SELECT value FROM app_meta WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else default


def set_app_meta(conn, key, value):
    conn.execute("INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)", (key, value))


def parse_gform_timestamp(raw_ts):
    s = str(raw_ts or "").strip()
    if not s:
        return now_wit_str()
    for fmt in (
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%dT%H:%M:%S",
        "%m/%d/%Y %H:%M:%S",
        "%d/%m/%Y %H:%M:%S",
        "%d/%m/%Y %H.%M.%S",
        "%m/%d/%Y %H:%M",
        "%d/%m/%Y %H:%M",
        "%Y/%m/%d %H:%M:%S",
    ):
        try:
            dt = datetime.strptime(s[:19], fmt)
            return dt.strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            continue
    return now_wit_str()


@app.route("/api/guestbook", methods=["GET"])
@login_required
def api_guestbook_list():
    q = (request.args.get("q") or "").strip()
    date_filter = (request.args.get("date") or "").strip()
    try:
        page = max(1, int(request.args.get("page", 1)))
    except ValueError:
        page = 1
    try:
        per_page = max(5, min(50, int(request.args.get("per_page", 10))))
    except ValueError:
        per_page = 10

    where = []
    params = []
    if date_filter:
        where.append("created_at LIKE ?")
        params.append(f"{date_filter}%")
    if q:
        like = f"%{q}%"
        where.append("(nama_lengkap LIKE ? OR asal LIKE ? OR keperluan LIKE ? OR nomor_hp LIKE ?)")
        params.extend([like, like, like, like])

    where_sql = f"WHERE {' AND '.join(where)}" if where else ""
    now_dt = now_wit()
    today_prefix = now_dt.strftime("%Y-%m-%d") + "%"
    month_prefix = now_dt.strftime("%Y-%m") + "%"

    conn = get_db()
    total_filtered = conn.execute(
        f"SELECT COUNT(*) FROM guestbook_entries {where_sql}",
        params
    ).fetchone()[0]
    total_pages = max(1, (total_filtered + per_page - 1) // per_page)
    if page > total_pages:
        page = total_pages
    offset = (page - 1) * per_page

    rows = conn.execute(
        f"""SELECT id, nama_lengkap, asal, keperluan, nomor_hp, source, created_at
            FROM guestbook_entries
            {where_sql}
            ORDER BY created_at DESC, id DESC
            LIMIT ? OFFSET ?""",
        (*params, per_page, offset)
    ).fetchall()

    total = conn.execute("SELECT COUNT(*) FROM guestbook_entries").fetchone()[0]
    today_total = conn.execute("SELECT COUNT(*) FROM guestbook_entries WHERE created_at LIKE ?", (today_prefix,)).fetchone()[0]
    month_total = conn.execute("SELECT COUNT(*) FROM guestbook_entries WHERE created_at LIKE ?", (month_prefix,)).fetchone()[0]

    gform_url = get_app_meta(conn, "guestbook_gform_url", "")
    sheet_csv_url = get_app_meta(conn, "guestbook_sheet_csv_url", "")
    spreadsheet_url = get_app_meta(conn, "guestbook_spreadsheet_url", "")
    conn.close()

    qr_svg = generate_qr_svg(gform_url) if gform_url else ""
    return jsonify({
        "entries": [dict(r) for r in rows],
        "pagination": {
            "page": page,
            "per_page": per_page,
            "total_filtered": total_filtered,
            "total_pages": total_pages,
        },
        "stats": {
            "total": total,
            "today_total": today_total,
            "month_total": month_total,
        },
        "settings": {
            "gform_url": gform_url,
            "sheet_csv_url": sheet_csv_url,
            "spreadsheet_url": spreadsheet_url,
            "qr_svg": qr_svg,
        },
    })


@app.route("/api/guestbook", methods=["POST"])
@login_required
def api_guestbook_create():
    data = request.get_json(silent=True) or {}
    nama = (data.get("nama_lengkap") or "").strip()
    asal = (data.get("asal") or "").strip()
    keperluan = (data.get("keperluan") or "").strip()
    nomor_hp = (data.get("nomor_hp") or "").strip()
    if not nama or not asal or not keperluan:
        return jsonify({"error": "Nama Lengkap, Asal, dan Keperluan wajib diisi."}), 400

    ts_now = now_wit_str()
    ext_hash = hashlib.sha1(f"{ts_now}|{nama}|{asal}|{keperluan}|{nomor_hp}".encode("utf-8")).hexdigest()[:24]
    conn = get_db()
    apps_script_url = get_app_meta(conn, "guestbook_apps_script_url", "").strip()
    cur = conn.execute(
        """INSERT INTO guestbook_entries (nama_lengkap, asal, keperluan, nomor_hp, source, external_id, created_at)
           VALUES (?, ?, ?, ?, 'manual', ?, ?)""",
        (nama, asal, keperluan, nomor_hp, ext_hash, ts_now)
    )
    conn.commit()
    gid = cur.lastrowid
    conn.close()

    pushed_to_sheet = False
    if apps_script_url:
        try:
            payload_bytes = json.dumps({
                "timestamp": ts_now,
                "nama_lengkap": nama,
                "asal": asal,
                "keperluan": keperluan,
                "nomor_hp": nomor_hp,
            }).encode("utf-8")
            req = urllib.request.Request(
                apps_script_url,
                data=payload_bytes,
                headers={"Content-Type": "application/json", "User-Agent": "SISMI-BMKG/1.0"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                if 200 <= resp.status < 400:
                    pushed_to_sheet = True
        except Exception:
            pushed_to_sheet = False

    log_activity("CATAT_BUKU_TAMU", f'Mencatat tamu "{nama}" ({asal}) - {keperluan}', "data")
    return jsonify({"ok": True, "id": gid, "pushed_to_sheet": pushed_to_sheet}), 201


@app.route("/api/guestbook/<int:entry_id>", methods=["PUT"])
@roles_required("super_admin")
def api_guestbook_update(entry_id):
    data = request.get_json(silent=True) or {}
    nama = (data.get("nama_lengkap") or "").strip()
    asal = (data.get("asal") or "").strip()
    keperluan = (data.get("keperluan") or "").strip()
    nomor_hp = (data.get("nomor_hp") or "").strip()
    if not nama or not asal or not keperluan:
        return jsonify({"error": "Nama Lengkap, Asal, dan Keperluan wajib diisi."}), 400

    conn = get_db()
    row = conn.execute("SELECT id FROM guestbook_entries WHERE id = ?", (entry_id,)).fetchone()
    if not row:
        conn.close()
        return jsonify({"error": "Data tamu tidak ditemukan."}), 404
    conn.execute(
        """UPDATE guestbook_entries
           SET nama_lengkap = ?, asal = ?, keperluan = ?, nomor_hp = ?
           WHERE id = ?""",
        (nama, asal, keperluan, nomor_hp, entry_id)
    )
    conn.commit()
    conn.close()
    log_activity("EDIT_BUKU_TAMU", f'Memperbarui data tamu "{nama}" ({asal})', "data")
    return jsonify({"ok": True})


@app.route("/api/guestbook/<int:entry_id>", methods=["DELETE"])
@roles_required("super_admin")
def api_guestbook_delete(entry_id):
    conn = get_db()
    row = conn.execute(
        "SELECT nama_lengkap, asal, keperluan, nomor_hp, external_id, created_at FROM guestbook_entries WHERE id = ?",
        (entry_id,)
    ).fetchone()
    if not row:
        conn.close()
        return jsonify({"error": "Data tamu tidak ditemukan."}), 404
    apps_script_url = get_app_meta(conn, "guestbook_apps_script_url", "").strip()
    if row["external_id"]:
        conn.execute(
            "INSERT OR IGNORE INTO guestbook_deleted_ids (external_id, deleted_at) VALUES (?, ?)",
            (row["external_id"], now_wit_str())
        )
    conn.execute("DELETE FROM guestbook_entries WHERE id = ?", (entry_id,))
    conn.commit()
    conn.close()

    if apps_script_url:
        try:
            payload_bytes = json.dumps({
                "action": "delete",
                "timestamp": row["created_at"],
                "nama_lengkap": row["nama_lengkap"],
                "asal": row["asal"],
                "keperluan": row["keperluan"],
                "nomor_hp": row["nomor_hp"],
            }).encode("utf-8")
            req = urllib.request.Request(
                apps_script_url,
                data=payload_bytes,
                headers={"Content-Type": "application/json", "User-Agent": "SISMI-BMKG/1.0"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=8):
                pass
        except Exception:
            pass

    log_activity("HAPUS_BUKU_TAMU", f'Menghapus entri buku tamu "{row["nama_lengkap"]}" ({row["asal"]})', "data")
    return jsonify({"ok": True})


@app.route("/api/guestbook/settings", methods=["PUT"])
@roles_required("super_admin")
def api_guestbook_settings():
    data = request.get_json(silent=True) or {}
    gform_url = (data.get("gform_url") or "").strip()
    sheet_csv_url = (data.get("sheet_csv_url") or "").strip()
    spreadsheet_url = (data.get("spreadsheet_url") or "").strip()
    if not is_safe_google_url(gform_url, ("docs.google.com", "forms.gle")):
        return jsonify({"error": "Link Google Form harus menggunakan https://docs.google.com atau https://forms.gle."}), 400
    if not is_safe_google_url(sheet_csv_url, ("docs.google.com",)):
        return jsonify({"error": "Link Publikasi Sheet harus menggunakan https://docs.google.com."}), 400
    if not is_safe_google_url(spreadsheet_url, ("docs.google.com",)):
        return jsonify({"error": "Link Spreadsheets harus menggunakan https://docs.google.com."}), 400

    conn = get_db()
    set_app_meta(conn, "guestbook_gform_url", gform_url)
    set_app_meta(conn, "guestbook_sheet_csv_url", sheet_csv_url)
    set_app_meta(conn, "guestbook_spreadsheet_url", spreadsheet_url)
    conn.commit()
    conn.close()
    log_activity("ATUR_BUKU_TAMU", "Memperbarui pengaturan link Google Form / Spreadsheet Buku Tamu", "data")
    qr_svg = generate_qr_svg(gform_url) if gform_url else ""
    return jsonify({
        "ok": True,
        "gform_url": gform_url,
        "sheet_csv_url": sheet_csv_url,
        "spreadsheet_url": spreadsheet_url,
        "qr_svg": qr_svg,
    })


@app.route("/api/guestbook/sync", methods=["POST"])
@login_required
def api_guestbook_sync():
    conn = get_db()
    csv_url = get_app_meta(conn, "guestbook_sheet_csv_url", "").strip()
    sheet_url = get_app_meta(conn, "guestbook_spreadsheet_url", "").strip()
    if not csv_url and not sheet_url:
        conn.close()
        return jsonify({"error": "Tautan sinkronisasi Google Sheet belum diatur di Pengaturan Buku Tamu."}), 400

    # Try realtime /export?format=csv first (bypasses Google Publish-to-Web 5-min CDN cache)
    candidate_urls = []
    if sheet_url:
        m_id = re.search(r"/spreadsheets/d/([a-zA-Z0-9_-]+)", sheet_url)
        if m_id:
            sid = m_id.group(1)
            m_gid = re.search(r"[#&?]gid=(\d+)", sheet_url)
            gid_part = f"&gid={m_gid.group(1)}" if m_gid else ""
            candidate_urls.append(f"https://docs.google.com/spreadsheets/d/{sid}/export?format=csv{gid_part}")
    if csv_url:
        candidate_urls.append(csv_url)

    raw_text = ""
    last_err = None
    for base_u in candidate_urls:
        if not is_safe_google_url(base_u, ("docs.google.com",)):
            continue
        try:
            sep = "&" if "?" in base_u else "?"
            fetch_url = f"{base_u}{sep}_cb={int(time.time() * 1000)}"
            req = urllib.request.Request(
                fetch_url,
                headers={
                    "User-Agent": "SISMI-BMKG/1.0",
                    "Cache-Control": "no-cache, no-store, max-age=0",
                    "Pragma": "no-cache",
                },
            )
            with urllib.request.urlopen(req, timeout=12) as resp:
                txt = resp.read().decode("utf-8-sig", errors="replace")
                if txt.lstrip().startswith("<") or "<!DOCTYPE html" in txt[:300].lower():
                    last_err = "Halaman membutuhkan login Google"
                    continue
                raw_text = txt
                break
        except Exception as exc:
            last_err = exc
            continue

    if not raw_text:
        conn.close()
        return jsonify({"error": f"Gagal mengambil data Google Sheet ({last_err})."}), 502

    reader = csv.DictReader(io.StringIO(raw_text))
    if not reader.fieldnames:
        conn.close()
        return jsonify({"error": "Format data tidak valid atau kosong."}), 400

    def pick_col(row_dict, keywords):
        for k, v in row_dict.items():
            kl = (k or "").strip().lower()
            for kw in keywords:
                if kw in kl:
                    return (v or "").strip()
        return ""

    added = 0
    seen_hashes = set()
    for r in reader:
        nama = pick_col(r, ["nama lengkap", "nama"])
        asal = pick_col(r, ["asal", "instansi", "alamat", "dari"])
        keperluan = pick_col(r, ["keperluan", "tujuan", "maksud"])
        nomor_hp = pick_col(r, ["nomor", "no.", "hp", "wa", "telepon", "telp", "kontak", "dihubungi"])
        raw_ts = pick_col(r, ["timestamp", "waktu", "tanggal", "cap waktu"])
        if not nama:
            continue
        ts_str = parse_gform_timestamp(raw_ts)
        ext_hash = hashlib.sha1(f"{raw_ts}|{nama}|{asal}|{keperluan}|{nomor_hp}".encode("utf-8")).hexdigest()[:24]
        seen_hashes.add(ext_hash)
        exists = conn.execute(
            """SELECT 1 FROM guestbook_entries
               WHERE external_id = ?
                  OR (created_at = ? AND LOWER(nama_lengkap) = LOWER(?) AND LOWER(asal) = LOWER(?))""",
            (ext_hash, ts_str, nama, asal)
        ).fetchone()
        if exists:
            continue
        conn.execute(
            """INSERT INTO guestbook_entries (nama_lengkap, asal, keperluan, nomor_hp, source, external_id, created_at)
               VALUES (?, ?, ?, ?, 'gform', ?, ?)""",
            (nama, asal, keperluan, nomor_hp, ext_hash, ts_str)
        )
        added += 1

    # Pure mirroring: remove any local entries no longer present in Google Sheets
    removed = 0
    local_all = conn.execute(
        "SELECT id, external_id FROM guestbook_entries"
    ).fetchall()
    for lg in local_all:
        if not lg["external_id"] or lg["external_id"] not in seen_hashes:
            conn.execute("DELETE FROM guestbook_entries WHERE id = ?", (lg["id"],))
            removed += 1

    conn.commit()
    conn.close()
    if added > 0 or removed > 0:
        log_activity("SINKRON_BUKU_TAMU", f"Sinkronisasi Buku Tamu ({added} baru, {removed} dihapus dari Sheet)", "data")
    return jsonify({"ok": True, "added": added, "removed": removed})


@app.route("/api/guestbook/webhook", methods=["POST"])
def api_guestbook_webhook():
    token = (request.args.get("token") or request.headers.get("X-Webhook-Token") or "").strip()
    conn = get_db()
    expected = get_app_meta(conn, "guestbook_webhook_token", "")
    if not expected or not hmac.compare_digest(expected, token):
        conn.close()
        return jsonify({"error": "Token tidak valid."}), 401

    data = request.get_json(silent=True) or request.form or {}
    nama = (data.get("nama_lengkap") or data.get("nama") or "").strip()
    asal = (data.get("asal") or "").strip()
    keperluan = (data.get("keperluan") or "").strip()
    nomor_hp = (data.get("nomor_hp") or data.get("nomor") or "").strip()
    raw_ts = (data.get("timestamp") or "").strip()

    if not nama:
        conn.close()
        return jsonify({"error": "Nama Lengkap wajib diisi."}), 400

    ts_str = parse_gform_timestamp(raw_ts)
    ext_hash = hashlib.sha1(f"{raw_ts or ts_str}|{nama}|{asal}|{keperluan}|{nomor_hp}".encode("utf-8")).hexdigest()[:24]
    exists = conn.execute("SELECT 1 FROM guestbook_entries WHERE external_id = ?", (ext_hash,)).fetchone()
    deleted = conn.execute("SELECT 1 FROM guestbook_deleted_ids WHERE external_id = ?", (ext_hash,)).fetchone()
    if not exists and not deleted:
        conn.execute(
            """INSERT INTO guestbook_entries (nama_lengkap, asal, keperluan, nomor_hp, source, external_id, created_at)
               VALUES (?, ?, ?, ?, 'gform', ?, ?)""",
            (nama, asal, keperluan, nomor_hp, ext_hash, ts_str)
        )
        conn.commit()
    conn.close()
    return jsonify({"ok": True}), 201



@app.route("/api/guestbook/preview-qr", methods=["POST"])
@roles_required("super_admin")
def api_guestbook_preview_qr():
    data = request.get_json(silent=True) or {}
    gform_url = (data.get("gform_url") or "").strip()
    if not gform_url:
        return jsonify({"error": "Masukkan Link Google Form terlebih dahulu."}), 400
    if not is_safe_google_url(gform_url, ("docs.google.com", "forms.gle")):
        return jsonify({"error": "Link Google Form harus menggunakan https://docs.google.com atau https://forms.gle."}), 400
    qr_svg = generate_qr_svg(gform_url)
    if not qr_svg:
        return jsonify({"error": "Gagal membuat QR Code."}), 500
    return jsonify({"ok": True, "gform_url": gform_url, "qr_svg": qr_svg})


@app.route("/api/guestbook/test-script", methods=["POST"])
@roles_required("super_admin")
def api_guestbook_test_script():
    data = request.get_json(silent=True) or {}
    script_url = (data.get("apps_script_url") or "").strip()
    if not script_url or not script_url.startswith("https://script.google.com/"):
        return jsonify({"ok": False, "error": "URL harus berupa link Google Apps Script (https://script.google.com/.../exec)."}), 400
    try:
        payload_bytes = json.dumps({"action": "ping"}).encode("utf-8")
        req = urllib.request.Request(
            script_url,
            data=payload_bytes,
            headers={"Content-Type": "application/json", "User-Agent": "SISMI-BMKG/1.0"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=12) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            if 200 <= resp.status < 400:
                if "<!DOCTYPE html" in body or "<html" in body.lower():
                    return jsonify({
                        "ok": False,
                        "error": "Terdeteksi halaman login Google. Pastikan Deploy diatur ke Who has access: Anyone."
                    }), 502
                try:
                    parsed = json.loads(body)
                    if parsed.get("ok") is False:
                        return jsonify({"ok": False, "error": parsed.get("error") or "Script mengembalikan error."}), 502
                except Exception:
                    pass
                return jsonify({"ok": True, "message": "Terhubung ke Google Sheets! Apps Script aktif."})
            return jsonify({"ok": False, "error": f"Server Google merespons status {resp.status}."}), 502
    except Exception as exc:
        return jsonify({"ok": False, "error": f"Gagal terhubung ({exc})."}), 502


@app.route("/api/me/reset-admin-password", methods=["POST"])
@roles_required("super_admin")
def api_me_reset_admin_password():
    data = request.get_json(silent=True) or {}
    new_password = data.get("new_password") or ""
    confirm_password = data.get("confirm_password") or ""
    if len(new_password) < 6:
        return jsonify({"error": "Password baru minimal 6 karakter."}), 400
    if new_password != confirm_password:
        return jsonify({"error": "Konfirmasi password baru tidak cocok."}), 400

    conn = get_db()
    conn.execute(
        "UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?",
        (hash_password(new_password), session["user_id"])
    )
    conn.commit()
    conn.close()
    log_activity("RESET_PASSWORD", "Admin mereset password akun sendiri lewat Pengaturan", "keamanan")
    return jsonify({"ok": True})

init_db()
clear_all_active_sessions()

def cli_reset_superadmin():
    conn = get_db()
    sa = conn.execute(
        "SELECT id, username, full_name FROM users WHERE role = 'super_admin' ORDER BY id ASC LIMIT 1"
    ).fetchone()
    new_pw = "admin123"
    if sa:
        conn.execute(
            "UPDATE users SET password_hash = ?, totp_secret = '', totp_enabled = 0 WHERE id = ?",
            (hash_password(new_pw), sa["id"])
        )
        uname = sa["username"]
    else:
        uname = "superadmin"
        conn.execute(
            """INSERT INTO users (username, password_hash, full_name, role, totp_secret, totp_enabled, created_at)
               VALUES (?, ?, 'Admin', 'super_admin', '', 0, ?)""",
            (uname, hash_password(new_pw), now_wit_str())
        )
    conn.commit()
    conn.close()
    print("=" * 54)
    print("  RESET PASSWORD ADMIN SISMI BERHASIL")
    print("=" * 54)
    print(f"  Username      : {uname}")
    print(f"  Password Baru : {new_pw}")
    print("  Status 2FA    : Dinonaktifkan (agar bisa langsung login)")
    print("  Segera ubah password di menu Pengaturan -> Akun Saya.")
    print("=" * 54)


def get_local_lan_ip():
    import socket
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(1.0)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        try:
            return socket.gethostbyname(socket.gethostname())
        except Exception:
            return "127.0.0.1"


if __name__ == "__main__":
    import sys
    if "--reset-admin" in sys.argv:
        cli_reset_superadmin()
    else:
        lan_mode = "--lan" in sys.argv or os.environ.get("SISMI_HOST") == "0.0.0.0"
        host = "0.0.0.0" if lan_mode else os.environ.get("SISMI_HOST", "127.0.0.1")
        port = int(os.environ.get("SISMI_PORT", "5055"))
        if lan_mode:
            lan_ip = get_local_lan_ip()
            print("=" * 60)
            print("  SISMI SERVER JARINGAN AKTIF (MULTI-PC / WI-FI)")
            print("=" * 60)
            print(f"  Akses dari PC ini      : http://127.0.0.1:{port}")
            print(f"  Akses dari PC A/B/C    : http://{lan_ip}:{port}")
            print("  (Pastikan PC lain terhubung ke Wi-Fi/jaringan yang sama)")
            print("  Jangan tutup jendela ini selama server digunakan.")
            print("=" * 60)
        try:
            from waitress import serve
            serve(app, host=host, port=port, threads=8, max_request_body_size=52428800, channel_timeout=120)
        except ImportError:
            app.run(host=host, port=port, debug=False, threaded=True)
