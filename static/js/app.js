(() => {
  "use strict";

  // Unique token per browser tab (persists across F5 reload in the SAME tab, new in a second tab)
  const TAB_TOKEN = (() => {
    try {
      const navEntry = performance.getEntriesByType && performance.getEntriesByType("navigation")[0];
      const isReload = navEntry ? navEntry.type === "reload" : false;
      let existing = sessionStorage.getItem("sismi_tab_token");
      // Note: duplicating a tab in Chrome copies sessionStorage with type "navigate" / "back_forward".
      // Only preserve token on genuine F5 reload; otherwise mint a fresh tab token!
      if (existing && isReload) return existing;
      const bytes = new Uint8Array(12);
      (window.crypto || window.msCrypto).getRandomValues(bytes);
      const fresh = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      sessionStorage.setItem("sismi_tab_token", fresh);
      return fresh;
    } catch (_) {
      return "tab_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
    }
  })();

  const singleTabChannel = typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("sismi_active_session_channel")
    : null;

  const BMKG_SWATCHES = [
    "#182168", "#1A499A", "#4D99D3",
    "#60A945", "#8DC341", "#FAC016",
    "#FF6700", "#DD101A", "#64748B"
  ];

  const TAB_LABELS = {
    struktur: "Struktur Organisasi",
    kategori: "Kategori Surat",
    umum: "Arsip Umum",
    bukutamu: "Buku Tamu",
    akun: "Manajemen Akun",
    logs: "Log Aktivitas",
  };

  const ACTION_META = {
    LOGIN: { label: "Login", cls: "log-badge-auth" },
    LOGIN_2FA: { label: "Login 2FA", cls: "log-badge-auth" },
    LOGIN_GAGAL: { label: "Login Gagal", cls: "log-badge-delete" },
    LOGOUT: { label: "Keluar", cls: "log-badge-logout" },
    AKTIFKAN_2FA: { label: "Aktifkan 2FA", cls: "log-badge-auth" },
    NONAKTIFKAN_2FA: { label: "Nonaktif 2FA", cls: "log-badge-warn" },
    RESET_2FA: { label: "Reset 2FA", cls: "log-badge-warn" },
    RESET_PASSWORD: { label: "Reset Password", cls: "log-badge-warn" },
    EDIT_AKUN_SAYA: { label: "Edit Akun Saya", cls: "log-badge-edit" },
    TAMBAH_AKUN: { label: "Tambah Akun", cls: "log-badge-add" },
    EDIT_AKUN: { label: "Edit Akun", cls: "log-badge-edit" },
    HAPUS_AKUN: { label: "Hapus Akun", cls: "log-badge-delete" },
    TAMBAH_DIVISI: { label: "Tambah Divisi", cls: "log-badge-add" },
    EDIT_DIVISI: { label: "Edit Divisi", cls: "log-badge-edit" },
    HAPUS_DIVISI: { label: "Hapus Divisi", cls: "log-badge-delete" },
    TAMBAH_PEGAWAI: { label: "Tambah Pegawai", cls: "log-badge-add" },
    LENGKAPI_PROFIL_DRH: { label: "Lengkapi DRH", cls: "log-badge-add" },
    EDIT_PEGAWAI: { label: "Edit Pegawai", cls: "log-badge-edit" },
    PINDAH_DIVISI: { label: "Pindah Divisi", cls: "log-badge-edit" },
    HAPUS_PEGAWAI: { label: "Hapus Pegawai", cls: "log-badge-delete" },
    MUTASI_PEGAWAI: { label: "Mutasi Pegawai", cls: "log-badge-warn" },
    BATAL_MUTASI: { label: "Batal Mutasi", cls: "log-badge-edit" },
    TAMBAH_KATEGORI: { label: "Tambah Kategori", cls: "log-badge-add" },
    EDIT_KATEGORI: { label: "Edit Kategori", cls: "log-badge-edit" },
    HAPUS_KATEGORI: { label: "Hapus Kategori", cls: "log-badge-delete" },
    UNGGAH_SURAT: { label: "Unggah Surat", cls: "log-badge-add" },
    UNGGAH_BERKAS_UMUM: { label: "Arsip Umum", cls: "log-badge-add" },
    TAUTKAN_BERKAS: { label: "Pindah Berkas", cls: "log-badge-edit" },
    KEMBALIKAN_BERKAS: { label: "Kembalikan Berkas", cls: "log-badge-warn" },
    PINDAH_KATEGORI: { label: "Pindah Kategori", cls: "log-badge-edit" },
    HAPUS_SURAT: { label: "Hapus Surat", cls: "log-badge-delete" },
    HAPUS_FOTO_PEGAWAI: { label: "Hapus Foto", cls: "log-badge-delete" },
    CATAT_BUKU_TAMU: { label: "Buku Tamu", cls: "log-badge-add" },
    EDIT_BUKU_TAMU: { label: "Edit Tamu", cls: "log-badge-edit" },
    HAPUS_BUKU_TAMU: { label: "Hapus Tamu", cls: "log-badge-delete" },
    ATUR_BUKU_TAMU: { label: "Atur Buku Tamu", cls: "log-badge-edit" },
    SINKRON_BUKU_TAMU: { label: "Sinkron Tamu", cls: "log-badge-auth" },
    AKSES_DITOLAK: { label: "Akses Ditolak", cls: "log-badge-delete" },
  };

  const state = {
    user: null,
    orgData: { divisions: [], unassigned: [] },
    categories: [],
    users: [],
    logs: [],
    logPage: 1,
    logTotalPages: 1,
    orphanPage: 1,
    gbPage: 1,
    viewMode: "org",
    viewSwitching: false,
    search: "",
    filterDivisionId: "",
    activeEmployeeData: null,
    activeCategoryFilter: "ALL",
    activePreviewDoc: null,
    activeCategoryId: null,
    searchTimer: null,
    logSearchTimer: null,
    drhClosing: false,
    // Cropper
    cropTarget: "employee",
    originalPhotoFile: null,
    croppedPhotoBlob: null,
    cropImg: null,
    onbOriginalPhotoFile: null,
    onbCroppedPhotoBlob: null,
    onbCropImg: null,
    onboardingPrompted: false,
    cropZoom: 1,
    cropOffsetX: 0,
    cropOffsetY: 0,
    cropDragging: false,
    cropDragStartX: 0,
    cropDragStartY: 0,
    // Confirm modal callback
    confirmResolver: null,
    cachedUploadFiles: new Map(),
    cachedOrphanFile: null,
    unassignedDocs: [],
    orphanSearchTimer: null,
    matchPreviewTimer: null,
    guestbookEntries: [],
    guestbookSettings: { gform_url: "", sheet_csv_url: "", apps_script_url: "", qr_svg: "" },
    gbAutoSyncTimer: null,
    gbSyncing: false,
    gbLastSyncText: "",
    sessionWatchTimer: null,
    sessionKickedLock: false,
    serverOfflineStrikes: 0,
    idleTimer: null,
    idleWarnTimer: null,
    idleListenersBound: false,
    gbSearchTimer: null,
    lightboxPhotos: [],
    lightboxIndex: 0,
    lightboxEmpId: null,
    lightboxEmpNama: "",
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeExternalUrl(raw) {
    const s = String(raw ?? "").trim();
    if (!s) return "#";
    try {
      const u = new URL(s);
      if (u.protocol === "https:" || u.protocol === "http:") return u.href;
    } catch (_) {}
    return "#";
  }

  function initials(name) {
    const parts = (name || "P").replace(/,.*$/, "").trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function formatDateID(iso) {
    if (!iso) return "-";
    const [y, m, d] = iso.split("-");
    const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    const mi = parseInt(m, 10) - 1;
    return `${parseInt(d, 10) || d} ${months[mi] || m} ${y}`;
  }

  function formatDateTimeWIT(ts) {
    if (!ts) return "-";
    const [datePart, timePart] = String(ts).split(" ");
    const hm = (timePart || "").slice(0, 5);
    return `${formatDateID(datePart)}${hm ? `, ${hm} WIT` : ""}`;
  }

  function calcMasaKerjaClient(tmtIso) {
    if (!tmtIso) return "-";
    const parts = tmtIso.split("-").map(Number);
    if (parts.length !== 3) return "-";
    const tmt = new Date(parts[0], parts[1] - 1, parts[2]);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (tmt > today) return "0 Tahun 0 Bulan 0 Hari";
    let years = today.getFullYear() - tmt.getFullYear();
    let months = today.getMonth() - tmt.getMonth();
    let days = today.getDate() - tmt.getDate();
    if (days < 0) {
      months -= 1;
      const prevMonthDays = new Date(today.getFullYear(), today.getMonth(), 0).getDate();
      days += prevMonthDays;
    }
    if (months < 0) {
      years -= 1;
      months += 12;
    }
    return `${Math.max(0, years)} Tahun ${Math.max(0, months)} Bulan ${Math.max(0, days)} Hari`;
  }

  function roleLabel(role) {
    if (role === "super_admin") return "Admin";
    if (role === "pegawai") return "Pegawai";
    return "-";
  }

  function isSuperAdmin() {
    return state.user && state.user.role === "super_admin";
  }

  function canEditEmployee(empId) {
    if (!state.user) return false;
    if (isSuperAdmin()) return true;
    if (state.user.linked_employee_mutasi) return false;
    if (state.user.linked_employee_id == null) return false;
    return Number(state.user.linked_employee_id) === Number(empId);
  }

  // ---- Theme Engine (Auto OS System + Light Mode / Dark Mode) ----
  const THEME_PALETTES = [
    { id: "default", label: "Default", hex: "#0284c7" },
    { id: "deep_navy", label: "Deep Navy", hex: "#182168" },
    { id: "royal_blue", label: "Royal Blue", hex: "#1A499A" },
    { id: "sky_blue", label: "Sky Blue", hex: "#4D99D3" },
    { id: "natural_green", label: "Natural Green", hex: "#60A945" },
    { id: "lime_green", label: "Lime Green", hex: "#8DC341" },
    { id: "sunshine_yellow", label: "Sunshine", hex: "#FAC016" },
    { id: "orange_blossom", label: "Orange", hex: "#FF6700" },
    { id: "piercing_red", label: "Red", hex: "#DD101A" },
    { id: "earth_brown", label: "Earth Brown", hex: "#7F4924" },
    { id: "monochrome", label: "Monochrome", hex: "#334155" },
  ];

  function syncThemeSettingsUI() {
    const st = window.LiquidGlassTheme ? window.LiquidGlassTheme.getState() : { style: "default", opacity: 35, palette: "deep_navy" };
    const pill = $("#drawerThemeStylePill");
    if (pill) {
      pill.textContent = st.style === "liquid_glass" ? "Glass" : "Default";
      pill.classList.toggle("on", st.style === "liquid_glass");
    }
    $$("[data-ui-style-pick]").forEach((b) => {
      b.classList.toggle("active", b.dataset.uiStylePick === st.style);
    });
    const opWrap = $("#lgOpacityWrap");
    if (opWrap) opWrap.classList.toggle("hidden", st.style !== "liquid_glass");
    const opRange = $("#lgOpacityRange");
    const opVal = $("#lgOpacityValue");
    if (opRange) opRange.value = String(st.opacity || 35);
    if (opVal) opVal.textContent = `${st.opacity || 35}%`;

    const grid = $("#themePaletteGrid");
    if (grid) {
      grid.innerHTML = THEME_PALETTES.map((p) => `
        <button type="button" class="palette-chip ${st.palette === p.id ? "active" : ""}" data-palette-pick="${p.id}">
          <span class="palette-swatch-dot" style="background:${p.hex}"></span>
          <span>${p.label}</span>
        </button>
      `).join("");
      $$("[data-palette-pick]", grid).forEach((btn) => {
        btn.addEventListener("click", () => {
          if (window.LiquidGlassTheme) window.LiquidGlassTheme.setPalette(btn.dataset.palettePick, true);
          syncThemeSettingsUI();
        });
      });
    }
  }

  function applyTheme(theme, persist = true) {
    const isDark = theme === "dark";
    if (window.LiquidGlassTheme) {
      window.LiquidGlassTheme.setMode(isDark ? "dark" : "light", false);
    } else {
      document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
    }
    if (persist) {
      try { localStorage.setItem("sismi_theme", isDark ? "dark" : "light"); } catch (_) {}
    }
    const drawerTxt = $("#drawerThemeText");
    if (drawerTxt) drawerTxt.textContent = isDark ? "Light Mode" : "Dark Mode";
    const btn = $("#btnThemeToggle");
    if (btn) btn.title = isDark ? "Light Mode" : "Dark Mode";
    const loginBtn = $("#btnLoginThemeToggle");
    if (loginBtn) loginBtn.title = isDark ? "Light Mode" : "Dark Mode";
  }

  function initTheme() {
    if (window.LiquidGlassTheme) {
      window.LiquidGlassTheme.init();
    }
    let saved = null;
    try { saved = localStorage.getItem("sismi_theme"); } catch (_) {}
    const mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    if (saved === "dark" || saved === "light") {
      applyTheme(saved, false);
    } else {
      applyTheme(mq && mq.matches ? "dark" : "light", false);
    }
    syncThemeSettingsUI();
    if (mq && typeof mq.addEventListener === "function") {
      mq.addEventListener("change", (e) => {
        let manual = null;
        try { manual = localStorage.getItem("sismi_theme"); } catch (_) {}
        if (!manual) applyTheme(e.matches ? "dark" : "light", false);
      });
    }
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    const next = current === "dark" ? "light" : "dark";

    if (typeof document.startViewTransition === "function") {
      const transition = document.startViewTransition(() => {
        applyTheme(next);
      });
      transition.ready.then(() => {
        document.documentElement.animate(
          { opacity: [0, 1] },
          {
            duration: 480,
            easing: "ease-in-out",
            pseudoElement: "::view-transition-new(root)",
          }
        );
      }).catch(() => {});
    } else {
      document.documentElement.classList.add("theme-transitioning");
      applyTheme(next);
      setTimeout(() => document.documentElement.classList.remove("theme-transitioning"), 520);
    }
  }

  // ---- Draft Cache Helpers (Persist form inputs across accidental click-outside) ----
  const DRAFT_PREFIX = "sismi_draft_";
  function saveDraft(key, dataObj) {
    try {
      const hasContent = Object.values(dataObj || {}).some((v) => String(v ?? "").trim() !== "");
      if (hasContent) {
        localStorage.setItem(DRAFT_PREFIX + key, JSON.stringify(dataObj));
      } else {
        localStorage.removeItem(DRAFT_PREFIX + key);
      }
    } catch (_) {}
  }
  function loadDraft(key) {
    try {
      const raw = localStorage.getItem(DRAFT_PREFIX + key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }
  function clearDraft(key) {
    try { localStorage.removeItem(DRAFT_PREFIX + key); } catch (_) {}
  }

  function getAllEmployeesFlat() {
    const list = [];
    (state.orgData.divisions || []).forEach((d) => (d.employees || []).forEach((e) => list.push(e)));
    (state.orgData.unassigned || []).forEach((e) => list.push(e));
    list.sort((a, b) => (a.nama || "").localeCompare(b.nama || "", "id", { sensitivity: "base" }));
    return list;
  }

  function replayEnterAnim(el) {
    if (!el) return;
    el.classList.remove("panel-enter");
    void el.offsetWidth;
    el.classList.add("panel-enter");
  }

  function toast(msg, isErrorOrOpts = false) {
    const opts = typeof isErrorOrOpts === "object" && isErrorOrOpts !== null
      ? isErrorOrOpts
      : { isError: Boolean(isErrorOrOpts) };
    const isError = Boolean(opts.isError);
    const duration = opts.duration || (opts.onUndo ? 5000 : 2800);

    const el = document.createElement("div");
    el.className = `toast${isError ? " error" : ""}`;

    const textSpan = document.createElement("span");
    textSpan.textContent = msg;
    el.appendChild(textSpan);

    let dismissed = false;
    let timerId = null;
    function dismissToast() {
      if (dismissed) return;
      dismissed = true;
      if (timerId) clearTimeout(timerId);
      el.classList.add("toast-out");
      setTimeout(() => el.remove(), 340);
    }

    if (typeof opts.onUndo === "function") {
      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.className = "toast-undo-btn";
      undoBtn.textContent = opts.undoLabel || "Urungkan";
      undoBtn.addEventListener("click", () => {
        opts.onUndo();
        dismissToast();
      });
      el.appendChild(undoBtn);
    }

    $("#toastStack").appendChild(el);
    timerId = setTimeout(dismissToast, duration);
    return dismissToast;
  }

  function deleteWithUndo({ label, onCommit, onRollback }) {
    let cancelled = false;
    const timerId = setTimeout(async () => {
      if (cancelled) return;
      try {
        await onCommit();
      } catch (err) {
        if (typeof onRollback === "function") onRollback();
        toast(err.message, true);
      }
    }, 5000);
    toast(label, {
      duration: 5000,
      undoLabel: "Urungkan",
      onUndo: () => {
        cancelled = true;
        clearTimeout(timerId);
        if (typeof onRollback === "function") onRollback();
        toast("Penghapusan dibatalkan.");
      },
    });
  }

  // ---- Custom Confirmation Modal ----
  function showConfirm({ title = "Konfirmasi", message = "Anda yakin ingin melanjutkan?", confirmText = "Ya, Lanjutkan", cancelText = "Batal", danger = true } = {}) {
    return new Promise((resolve) => {
      if (state.confirmResolver) {
        state.confirmResolver(false);
        state.confirmResolver = null;
      }
      state.confirmResolver = resolve;
      $("#confirmTitle").textContent = title;
      $("#confirmMessage").textContent = message;
      $("#btnConfirmCancel").textContent = cancelText;
      const okBtn = $("#btnConfirmOk");
      okBtn.textContent = confirmText;
      okBtn.className = danger ? "btn btn-danger flex-1" : "btn btn-primary flex-1";
      $("#confirmIconWrap").classList.toggle("info", !danger);
      openModal("confirmModal");
      setTimeout(() => okBtn.focus(), 60);
    });
  }

  function resolveConfirm(result) {
    const fn = state.confirmResolver;
    state.confirmResolver = null;
    closeModal("confirmModal");
    if (fn) fn(result);
  }

  async function api(url, opts = {}) {
    const mergedHeaders = { "X-Tab-Token": TAB_TOKEN, ...(opts.headers || {}) };
    let res;
    try {
      res = await fetch(url, { credentials: "same-origin", ...opts, headers: mergedHeaders });
    } catch (_) {
      throw new Error("Gagal terhubung ke server. Pastikan Wi-Fi sama dengan PC Server dan ukuran berkas tidak melebihi 50 MB.");
    }
    let data = {};
    try { data = await res.json(); } catch (_) {}
    if (res.status === 401 && url !== "/api/login" && url !== "/api/login/2fa") {
      if (data.code === "session_replaced" || data.code === "tab_replaced" || data.code === "server_restarted") {
        handleSessionReplaced(data.error);
      } else {
        showLogin();
      }
      throw new Error(data.error || "Sesi berakhir.");
    }
    if (!res.ok) {
      throw new Error(data.error || "Terjadi kesalahan.");
    }
    return data;
  }

  function openModal(id) { $(`#${id}`).classList.remove("hidden"); }
  function closeModal(id) { $(`#${id}`).classList.add("hidden"); }

  // ---- 60fps GPU FLIP Animation Engine ----
  function captureFlipRects() {
    const map = new Map();
    const root = $("#workspaceLeft");
    if (!root) return map;
    $$(".org-section[data-flip-key], .emp-card[data-emp-id]", root).forEach((el) => {
      const key = el.dataset.flipKey || `emp-${el.dataset.empId}`;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        map.set(key, rect);
      }
    });
    return map;
  }

  function playFlip(firstMap, duration = 420) {
    if (!firstMap || !firstMap.size) return;
    const root = $("#workspaceLeft");
    if (!root) return;

    const animTargets = [];
    $$(".emp-card[data-emp-id]", root).forEach((el) => {
      const key = `emp-${el.dataset.empId}`;
      const first = firstMap.get(key);
      if (!first) return;
      const last = el.getBoundingClientRect();
      if (last.width === 0 || last.height === 0) return;

      const dx = first.left - last.left;
      const dy = first.top - last.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;

      el.style.transition = "none";
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      animTargets.push(el);
    });

    if (!animTargets.length) return;
    void root.offsetWidth;

    requestAnimationFrame(() => {
      animTargets.forEach((el) => {
        el.style.transition = `transform ${duration}ms cubic-bezier(0.22, 1, 0.36, 1)`;
        el.style.transform = "translate3d(0, 0, 0)";
      });
    });

    setTimeout(() => {
      animTargets.forEach((el) => {
        el.style.transition = "";
        el.style.transform = "";
      });
    }, duration + 50);
  }

  // ---- Sliding Segmented Toggle Thumb ----
  function positionViewModeThumb(instant = false) {
    const seg = $("#viewModeSwitch");
    const thumb = $("#viewModeThumb");
    if (!seg || !thumb) return;
    const activeBtn = $(".seg-btn.active", seg);
    if (!activeBtn) return;

    const x = activeBtn.offsetLeft - 4;
    const w = activeBtn.offsetWidth;
    if (instant) thumb.style.transition = "none";
    thumb.style.width = `${w}px`;
    thumb.style.transform = `translate3d(${x}px, 0, 0)`;
    if (instant) {
      void thumb.offsetWidth;
      thumb.style.transition = "";
    }
  }

  function switchViewMode(nextMode) {
    if (nextMode === state.viewMode || state.viewSwitching) return;
    state.viewSwitching = true;

    const goingToGrid = nextMode === "grid";
    const outgoing = goingToGrid ? $("#orgCanvas") : $("#gridCanvas");
    const incoming = goingToGrid ? $("#gridCanvas") : $("#orgCanvas");

    $$("#viewModeSwitch .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === nextMode);
    });
    positionViewModeThumb(false);

    outgoing.classList.remove("view-enter-from-left", "view-enter-from-right");
    outgoing.classList.add(goingToGrid ? "view-exit-left" : "view-exit-right");

    setTimeout(() => {
      state.viewMode = nextMode;
      outgoing.classList.add("hidden");
      outgoing.classList.remove("view-exit-left", "view-exit-right");

      renderStructure();
      incoming.classList.remove("hidden");
      incoming.classList.add(goingToGrid ? "view-enter-from-right" : "view-enter-from-left");
      void incoming.offsetWidth;
      requestAnimationFrame(() => {
        incoming.classList.remove("view-enter-from-right", "view-enter-from-left");
      });

      setTimeout(() => {
        state.viewSwitching = false;
      }, 360);
    }, 200);
  }

  function renderSwatches(containerId, inputId, selectedHex) {
    const box = $(`#${containerId}`);
    const hidden = $(`#${inputId}`);
    const current = selectedHex || BMKG_SWATCHES[1];
    hidden.value = current;
    box.innerHTML = BMKG_SWATCHES.map(hex => `
      <button type="button" class="swatch ${hex.toLowerCase() === current.toLowerCase() ? "selected" : ""}"
              style="background:${hex}" data-hex="${hex}" title="${hex}"></button>
    `).join("");
    $$(".swatch", box).forEach(btn => {
      btn.addEventListener("click", () => {
        $$(".swatch", box).forEach(b => b.classList.remove("selected"));
        btn.classList.add("selected");
        hidden.value = btn.dataset.hex;
      });
    });
  }

  // ---- Auth & Login ----
  function resetLoginForms() {
    $("#loginForm").classList.remove("hidden");
    $("#login2faForm").classList.add("hidden");
    $("#loginSuccessState").classList.add("hidden");
    $("#loginError").classList.add("hidden");
    $("#login2faError").classList.add("hidden");
    $("#loginPassword").value = "";
    $("#login2faCode").value = "";
  }

  function showLogin() {
    state.user = null;
    state.onboardingPrompted = false;
    state.onbOriginalPhotoFile = null;
    state.onbCroppedPhotoBlob = null;
    state.onbCropImg = null;
    state.activeEmployeeData = null;
    state.activeCategoryId = null;
    state.search = "";
    if ($("#searchInput")) $("#searchInput").value = "";
    if ($("#btnClearSearch")) $("#btnClearSearch").classList.add("hidden");
    if ($("#searchDropdown")) $("#searchDropdown").classList.add("hidden");
    if ($("#orgWorkspace")) $("#orgWorkspace").classList.remove("has-detail", "is-closing");
    state.serverOfflineStrikes = 0;
    stopSessionWatcher();
    stopIdleWatcher();
    stopGbAutoSync();
    closeDrawer();
    $("#appShell").classList.add("hidden");
    $("#loginView").classList.remove("hidden");
    resetLoginForms();
    $("#loginUsername").focus();
  }

  function shakeLoginCard() {
    const card = $("#loginCard");
    card.classList.remove("shake");
    void card.offsetWidth;
    card.classList.add("shake");
  }

  const IDLE_TIMEOUT_MS = 2 * 60 * 60 * 1000; // 2 jam tidak ada aktivitas -> logout otomatis
  const IDLE_WARN_MS = IDLE_TIMEOUT_MS - 60 * 1000;

  function stopSessionWatcher() {
    if (state.sessionWatchTimer) {
      clearInterval(state.sessionWatchTimer);
      state.sessionWatchTimer = null;
    }
  }

  function announceActiveTab(userId) {
    const payload = { type: "CLAIM_SESSION", userId, tabToken: TAB_TOKEN, ts: Date.now() };
    try {
      if (singleTabChannel) singleTabChannel.postMessage(payload);
    } catch (_) {}
    try {
      localStorage.setItem("sismi_active_tab_claim", JSON.stringify(payload));
    } catch (_) {}
  }

  function handleSessionReplaced(customMsg) {
    if (state.sessionKickedLock) return;
    state.sessionKickedLock = true;
    const msg = customMsg || "Sesi Anda berakhir, login baru terdeteksi.";
    // Close any open modals before returning to login screen
    $$(".modal-backdrop").forEach((m) => m.classList.add("hidden"));
    showLogin();
    const kickMsgEl = $("#sessionKickMessage");
    if (kickMsgEl) kickMsgEl.textContent = msg;
    openModal("sessionKickModal");
    const errBox = $("#loginError");
    if (errBox) {
      errBox.textContent = msg;
      errBox.classList.remove("hidden");
    }
    setTimeout(() => { state.sessionKickedLock = false; }, 1200);
  }

  async function verifyActiveSessionNow() {
    if (!state.user) return;
    try {
      const res = await fetch("/api/session-check", {
        credentials: "same-origin",
        headers: { "X-Tab-Token": TAB_TOKEN },
      });
      state.serverOfflineStrikes = 0;
      if (res.status === 401) {
        let d = {};
        try { d = await res.json(); } catch (_) {}
        if (d.code === "session_replaced" || d.code === "tab_replaced" || d.code === "server_restarted") {
          handleSessionReplaced(d.error);
        } else {
          showLogin();
        }
      }
    } catch (_) {
      state.serverOfflineStrikes += 1;
      if (state.serverOfflineStrikes >= 2) {
        state.serverOfflineStrikes = 0;
        handleSessionReplaced("Server dinonaktifkan. Silakan login kembali setelah server aktif.");
      }
    }
  }

  function startSessionWatcher() {
    stopSessionWatcher();
    if (state.user) announceActiveTab(state.user.id);
    state.sessionWatchTimer = setInterval(verifyActiveSessionNow, 3000);
  }

  if (singleTabChannel) {
    singleTabChannel.addEventListener("message", (ev) => {
      const msg = ev.data || {};
      if (msg.type === "CLAIM_SESSION" && state.user && msg.tabToken && msg.tabToken !== TAB_TOKEN) {
        if (Number(msg.userId) === Number(state.user.id)) {
          handleSessionReplaced("Sesi Anda berakhir, login baru terdeteksi.");
        }
      }
    });
  }

  window.addEventListener("storage", (ev) => {
    if (ev.key === "sismi_active_tab_claim" && ev.newValue && state.user) {
      try {
        const msg = JSON.parse(ev.newValue);
        if (msg.tabToken && msg.tabToken !== TAB_TOKEN && Number(msg.userId) === Number(state.user.id)) {
          handleSessionReplaced("Sesi Anda berakhir, login baru terdeteksi.");
        }
      } catch (_) {}
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.user) verifyActiveSessionNow();
  });
  window.addEventListener("focus", () => {
    if (state.user) verifyActiveSessionNow();
  });

  function stopIdleWatcher() {
    if (state.idleTimer) { clearTimeout(state.idleTimer); state.idleTimer = null; }
    if (state.idleWarnTimer) { clearTimeout(state.idleWarnTimer); state.idleWarnTimer = null; }
  }

  function resetIdleTimer() {
    if (!state.user) return;
    stopIdleWatcher();
    state.idleWarnTimer = setTimeout(() => {
      if (state.user) toast("Sesi akan berakhir otomatis dalam 1 menit karena tidak ada aktivitas.", true);
    }, IDLE_WARN_MS);
    state.idleTimer = setTimeout(async () => {
      if (!state.user) return;
      try { await api("/api/logout", { method: "POST" }); } catch (_) {}
      await runScreenTransition(() => {
        showLogin();
        toast("Sesi berakhir otomatis (2 jam tidak ada aktivitas).", true);
      });
    }, IDLE_TIMEOUT_MS);
  }

  function startIdleWatcher() {
    if (!state.idleListenersBound) {
      state.idleListenersBound = true;
      ["mousemove", "mousedown", "keydown", "scroll", "touchstart", "click"].forEach((ev) => {
        window.addEventListener(ev, () => {
          if (state.user) resetIdleTimer();
        }, { passive: true });
      });
    }
    resetIdleTimer();
  }

  async function runScreenTransition(swapCallback) {
    const veil = $("#screenTransitionVeil");
    if (!veil) {
      await swapCallback();
      return;
    }
    veil.classList.remove("hidden", "veil-out");
    void veil.offsetWidth;
    veil.classList.add("veil-in");
    await new Promise((r) => setTimeout(r, 380));
    await swapCallback();
    veil.classList.remove("veil-in");
    veil.classList.add("veil-out");
    await new Promise((r) => setTimeout(r, 560));
    veil.classList.add("hidden");
    veil.classList.remove("veil-out");
  }

  async function playLoginSuccessAndEnter(user) {
    $("#loginForm").classList.add("hidden");
    $("#login2faForm").classList.add("hidden");
    const successEl = $("#loginSuccessState");
    const svg = $(".checkmark-svg", successEl);
    if (svg) {
      const clone = svg.cloneNode(true);
      svg.parentNode.replaceChild(clone, svg);
    }
    successEl.classList.remove("hidden");
    await new Promise(r => setTimeout(r, 850));
    await runScreenTransition(async () => {
      await enterApp(user, true);
    });
  }

  function update2FAIndicator() {
    const enabled = Boolean(state.user?.totp_enabled);
    const pill = $("#drawerTwofaPill");
    if (pill) {
      pill.textContent = enabled ? "2FA On" : "2FA Off";
      pill.classList.toggle("on", enabled);
    }
    const accBadge = $("#myAccTwofaBadge");
    if (accBadge) {
      accBadge.textContent = enabled ? "Aktif" : "Nonaktif";
      accBadge.classList.toggle("on", enabled);
    }
    const badge = $("#twofaStatusBadge");
    badge.textContent = enabled ? "Aktif" : "Nonaktif";
    badge.classList.toggle("on", enabled);
    $("#twofaOffPanel").classList.toggle("hidden", enabled);
    $("#twofaOnPanel").classList.toggle("hidden", !enabled);
    $("#twofaSetupBox").classList.add("hidden");
    $("#twofaVerifyInput").value = "";
    $("#twofaDisablePassword").value = "";
  }

  async function enterApp(user, withSlowReveal = false) {
    state.user = user;
    $("#loginView").classList.add("hidden");
    const shell = $("#appShell");
    shell.classList.remove("hidden", "app-slow-reveal");
    if (withSlowReveal) {
      void shell.offsetWidth;
      shell.classList.add("app-slow-reveal");
    }
    startIdleWatcher();
    startSessionWatcher();
    resetLoginForms();

    $("#userFullName").textContent = user.full_name;
    const rb = $("#userRoleBadge");
    rb.textContent = roleLabel(user.role);
    rb.className = `role-badge role-${user.role}`;
    update2FAIndicator();

    $$(".superadmin-only").forEach(el => el.classList.toggle("hidden", !isSuperAdmin()));

    switchTab("struktur");
    requestAnimationFrame(() => positionViewModeThumb(true));
    await Promise.all([loadOrgTree(), loadCategories(), loadUnassignedDocs()]);
    if (isSuperAdmin()) await loadUsers();
    updateProfileStatusBanner();
    if (user.must_change_password) {
      setTimeout(async () => {
        const goChange = await showConfirm({
          title: "Harap Ganti Password Anda",
          message: "Anda masih menggunakan password bawaan acak. Demi keamanan akun, harap segera ganti password Anda.",
          confirmText: "Ganti Password",
          cancelText: "Nanti Saja",
          danger: false,
        });
        if (goChange) {
          openMyAccountModal();
          setTimeout(() => { if ($("#myNewPassword")) $("#myNewPassword").focus(); }, 80);
        }
      }, 360);
    }
    if (!isSuperAdmin() && user.linked_employee_mutasi) {
      const msgEl = $("#mutasiAccessMessage");
      if (msgEl) {
        msgEl.textContent = "Anda tidak memiliki akses ke profil ini. Silakan hubungi Admin.";
      }
      setTimeout(() => openModal("mutasiAccessModal"), 240);
    } else if (!isSuperAdmin() && user.linked_employee_id == null && user.link_status === "unmatched" && !state.onboardingPrompted) {
      state.onboardingPrompted = true;
      setTimeout(() => {
        if (state.user && state.user.linked_employee_id == null && state.user.link_status === "unmatched") {
          openOnboardingModal();
        }
      }, 320);
    }
  }

  // ---- Left Navigation Drawer ----
  function openDrawer() {
    const bd = $("#navDrawerBackdrop");
    const dr = $("#navDrawer");
    if (!bd || !dr) return;
    bd.classList.remove("hidden");
    requestAnimationFrame(() => {
      bd.classList.add("open");
      dr.classList.add("open");
    });
    dr.setAttribute("aria-hidden", "false");
    $("#btnSidebarToggle").setAttribute("aria-expanded", "true");
  }

  function closeDrawer() {
    const bd = $("#navDrawerBackdrop");
    const dr = $("#navDrawer");
    if (!bd || !dr) return;
    bd.classList.remove("open");
    dr.classList.remove("open");
    const sm = $("#drawerSettingsMenu");
    const sb = $("#btnToggleSettingsMenu");
    if (sm && sb) {
      sm.classList.remove("open");
      sm.setAttribute("aria-hidden", "true");
      sb.setAttribute("aria-expanded", "false");
    }
    dr.setAttribute("aria-hidden", "true");
    if ($("#btnSidebarToggle")) $("#btnSidebarToggle").setAttribute("aria-expanded", "false");
    setTimeout(() => {
      if (!dr.classList.contains("open")) bd.classList.add("hidden");
    }, 400);
  }

  function switchTab(tabName) {
    if (tabName === "akun" && !isSuperAdmin()) {
      tabName = "struktur";
    }
    $$("[data-drawer-tab]").forEach(b => b.classList.toggle("active", b.dataset.drawerTab === tabName));
    $$(".tab-panel").forEach(p => {
      const isTarget = p.id === `tab-${tabName}`;
      p.classList.toggle("hidden", !isTarget);
      if (isTarget) replayEnterAnim(p);
    });
    $("#topbarPageLabel").textContent = TAB_LABELS[tabName] || "SISMI";

    if (tabName === "struktur") {
      requestAnimationFrame(() => positionViewModeThumb(true));
    } else if (tabName === "kategori") {
      loadCategories();
    } else if (tabName === "umum") {
      loadUnassignedDocs();
    } else if (tabName === "bukutamu") {
      loadGuestbook();
    } else if (tabName === "akun" && isSuperAdmin()) {
      loadUsers();
    } else if (tabName === "logs") {
      loadLogs();
    }
  }

  // ---- Org Chart & Grid Rendering ----
  async function loadOrgTree() {
    state.orgData = await api("/api/org-tree");
    populateDivisionSelects();
    renderStructure();
  }

  function populateDivisionSelects() {
    const divs = state.orgData.divisions || [];
    const filterSel = $("#filterDivision");
    const prevFilter = filterSel.value;
    filterSel.innerHTML = `<option value="">Semua Divisi</option>` +
      divs.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join("");
    filterSel.value = prevFilter;

    const empDiv = $("#empDivision");
    empDiv.innerHTML = `<option value="">- Tanpa Divisi -</option>` +
      divs.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join("");

    const onbDiv = $("#onbDivision");
    if (onbDiv) {
      const allowedDivs = divs.filter(d => Number(d.level ?? 1) >= 1);
      const prevOnb = onbDiv.value;
      onbDiv.innerHTML = allowedDivs.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join("") +
        `<option value="none">Lainnya (Tanpa Divisi)</option>`;
      if (prevOnb && (prevOnb === "none" || allowedDivs.some(d => String(d.id) === String(prevOnb)))) {
        onbDiv.value = prevOnb;
      } else {
        const defDiv = allowedDivs.find(d => (d.name || "").toLowerCase() === "fungsional") || allowedDivs[0];
        onbDiv.value = defDiv ? String(defDiv.id) : "none";
      }
    }
  }

  function matchesSearch(emp) {
    if (!state.search) return true;
    const q = state.search.toLowerCase();
    return (
      (emp.nama || "").toLowerCase().includes(q) ||
      (emp.nip || "").toLowerCase().includes(q) ||
      (emp.jabatan || "").toLowerCase().includes(q) ||
      (emp.pangkat_golongan || "").toLowerCase().includes(q) ||
      (emp.division_name || "").toLowerCase().includes(q)
    );
  }

  function portraitPlaceholderSvg(name) {
    return `
      <div class="portrait-placeholder" aria-hidden="true">
        <svg viewBox="0 0 120 120" fill="currentColor">
          <circle cx="60" cy="40" r="21"></circle>
          <path d="M22 106c0-21 17-36 38-36s38 15 38 36v4H22v-4z"></path>
        </svg>
        <span class="portrait-initials">${esc(initials(name))}</span>
      </div>
    `;
  }

  function renderHeadCard(emp, accentColor = "#1A499A") {
    const isActive = state.activeEmployeeData?.employee?.id === emp.id;
    const mediaHtml = emp.photo_url
      ? `<img src="${esc(emp.photo_url)}" alt="${esc(emp.nama)}" loading="lazy" />`
      : portraitPlaceholderSvg(emp.nama);
    const hasPangkat = emp.pangkat_golongan && emp.pangkat_golongan !== "-";
    return `
      <article class="emp-card emp-card-head ${isActive ? "active-card" : ""} ${emp.is_mutasi ? "is-mutasi" : ""}" data-emp-id="${emp.id}">
        <div class="head-photo-box">${mediaHtml}</div>
        <div class="head-info-box" style="--head-accent:${esc(accentColor)}">
          <div class="head-info-name name-underlined">${esc(emp.nama)}</div>
          <div class="head-info-nip">NIP. ${esc(emp.nip || "000000000000000000")}</div>
          <div class="head-info-role">${esc(emp.jabatan)}</div>
          <div class="head-info-meta">
            ${hasPangkat ? `<span class="mini-pill">${esc(emp.pangkat_golongan)}</span>` : ""}
            <span class="mini-pill docs">${emp.doc_count || 0} berkas</span>
          </div>
        </div>
      </article>
    `;
  }

  function renderEmpCard(emp) {
    const isActive = state.activeEmployeeData?.employee?.id === emp.id;
    const mediaHtml = emp.photo_url
      ? `<img src="${esc(emp.photo_url)}" alt="${esc(emp.nama)}" loading="lazy" />`
      : portraitPlaceholderSvg(emp.nama);
    return `
      <article class="emp-card emp-card-portrait ${isActive ? "active-card" : ""} ${emp.is_mutasi ? "is-mutasi" : ""}" data-emp-id="${emp.id}">
        <div class="emp-portrait-media">
          ${mediaHtml}
          <span class="portrait-doc-tag">${emp.doc_count || 0} berkas</span>
        </div>
        <div class="emp-portrait-body">
          <div class="emp-name name-underlined">${esc(emp.nama)}</div>
          <div class="emp-nip">${esc(emp.nip || "000000000000000000")}</div>
          <div class="emp-role">${esc(emp.jabatan)}</div>
        </div>
      </article>
    `;
  }

  function renderStructure() {
    const orgCanvas = $("#orgCanvas");
    const gridCanvas = $("#gridCanvas");

    const allDivs = (state.orgData.divisions || []).filter(d => {
      if (state.filterDivisionId && String(d.id) !== String(state.filterDivisionId)) return false;
      return true;
    });

    if (state.viewMode === "grid") {
      orgCanvas.classList.add("hidden");
      gridCanvas.classList.remove("hidden");
      const allEmps = [];
      allDivs.forEach(d => d.employees.forEach(e => { if (matchesSearch(e)) allEmps.push(e); }));
      if (!state.filterDivisionId) {
        (state.orgData.unassigned || []).forEach(e => { if (matchesSearch(e)) allEmps.push(e); });
      }
      allEmps.sort((a, b) => (a.nama || "").localeCompare(b.nama || "", "id", { sensitivity: "base" }));
      gridCanvas.innerHTML = allEmps.length
        ? allEmps.map((e) => renderEmpCard(e)).join("")
        : `<div class="empty-state" style="grid-column:1/-1">Tidak ada pegawai yang cocok.</div>`;
      bindEmpCardClicks(gridCanvas);
      return;
    }

    gridCanvas.classList.add("hidden");
    orgCanvas.classList.remove("hidden");

    const sections = [];
    allDivs.forEach((d) => {
      const filteredEmps = (d.employees || []).filter(matchesSearch);
      if (state.search && filteredEmps.length === 0) return;

      const isHeadLevel = Number(d.level ?? 1) === 0;
      const accent = d.accent_color || (isHeadLevel ? "#182168" : "#1A499A");

      const bodyHtml = filteredEmps.length
        ? (isHeadLevel
            ? `<div class="head-showcase">${filteredEmps.map((e) => renderHeadCard(e, accent)).join("")}</div>`
            : `<div class="portrait-grid">${filteredEmps.map((e) => renderEmpCard(e)).join("")}</div>`)
        : `<div class="org-empty-line">Belum ada pegawai pada divisi ini.</div>`;

      sections.push(`
        <section class="org-section" data-flip-key="div-${d.id}">
          <div class="org-sec-head">
            <div class="div-title-wrap">
              <h3 class="org-sec-title">${esc(d.name)}</h3>
              <span class="div-count">${filteredEmps.length}</span>
            </div>
            ${isSuperAdmin() ? `
            <div class="div-actions">
              <button type="button" class="icon-mini" data-edit-div="${d.id}" title="Edit Divisi">&#9998;</button>
              <button type="button" class="icon-mini danger" data-del-div="${d.id}" title="Hapus Divisi">&times;</button>
            </div>` : ""}
          </div>
          <div class="org-sec-rule">
            <span class="org-sec-rule-accent"></span>
          </div>
          ${bodyHtml}
        </section>
      `);
    });

    const unassigned = (!state.filterDivisionId ? (state.orgData.unassigned || []) : []).filter(matchesSearch);
    if (unassigned.length) {
      sections.push(`
        <section class="org-section" data-flip-key="div-unassigned">
          <div class="org-sec-head">
            <div class="div-title-wrap">
              <h3 class="org-sec-title">Lainnya</h3>
              <span class="div-count">${unassigned.length}</span>
            </div>
          </div>
          <div class="org-sec-rule">
            <span class="org-sec-rule-accent" style="background:#64748B"></span>
          </div>
          <div class="portrait-grid">
            ${unassigned.map((e) => renderEmpCard(e)).join("")}
          </div>
        </section>
      `);
    }

    orgCanvas.innerHTML = sections.join("") || `<div class="empty-state">Tidak ada data struktur.</div>`;
    bindEmpCardClicks(orgCanvas);
    bindDivActions(orgCanvas);
  }

  function bindEmpCardClicks(root) {
    $$(".emp-card", root).forEach(card => {
      card.addEventListener("click", () => openEmployeeDRH(Number(card.dataset.empId)));
    });
  }

  function bindDivActions(root) {
    $$("[data-edit-div]", root).forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const did = Number(btn.dataset.editDiv);
        const div = (state.orgData.divisions || []).find(d => d.id === did);
        if (div) openDivisionForm(div);
      });
    });
    $$("[data-del-div]", root).forEach(btn => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const did = Number(btn.dataset.delDiv);
        const ok = await showConfirm({
          title: "Hapus Divisi",
          message: "Anda yakin ingin menghapus divisi ini? Pegawai di dalamnya tetap tersimpan.",
          confirmText: "Ya, Hapus",
          danger: true,
        });
        if (!ok) return;
        const sec = btn.closest(".org-section");
        if (sec) sec.classList.add("hidden");
        deleteWithUndo({
          label: "Divisi dihapus.",
          onCommit: async () => {
            await api(`/api/divisions/${did}`, { method: "DELETE" });
            await loadOrgTree();
          },
          onRollback: () => {
            if (sec) sec.classList.remove("hidden");
          },
        });
      });
    });
  }

  // ---- Seamless Split-View DRH Panel (GPU FLIP) ----
  async function openEmployeeDRH(empId, keepDrawerOpen = false) {
    try {
      const ws = $("#orgWorkspace");
      const wasOpen = ws.classList.contains("has-detail") && !state.drhClosing;
      const data = await api(`/api/employees/${empId}`);
      state.activeEmployeeData = data;
      state.activeCategoryFilter = "ALL";
      const emp = data.employee;

      const avatarBtn = $("#drhAvatarBtn");
      avatarBtn.innerHTML = emp.photo_url
        ? `<img src="${esc(emp.photo_url)}" alt="${esc(emp.nama)}" />`
        : `<span>${esc(initials(emp.nama))}</span>`;
      avatarBtn.dataset.fullUrl = emp.photo_original_url || emp.photo_url || "";
      avatarBtn.dataset.empNama = emp.nama;

      $("#drhDivBadge").textContent = emp.division_name || "Tanpa Divisi";
      $("#drhNama").textContent = emp.nama;
      $("#drhJabatan").textContent = emp.jabatan;

      $("#drhNip").textContent = emp.nip;
      $("#drhPangkat").textContent = emp.pangkat_golongan || "-";
      $("#drhUpt").textContent = emp.upt || "-";
      $("#drhTmtCpns").textContent = formatDateID(emp.tmt_cpns);
      $("#drhMasaKerja").textContent = emp.masa_kerja || "-";

      const latestBox = $("#latestDocsList");
      const latest = data.latest_documents || [];
      const editable = canEditEmployee(emp.id);
      $("#btnEditCurrentEmp").classList.toggle("hidden", !editable);
      $("#btnUploadDoc").classList.toggle("hidden", !editable);
      const mutBadge = $("#drhMutasiBadge");
      if (mutBadge) {
        mutBadge.classList.toggle("hidden", !emp.is_mutasi);
        mutBadge.title = emp.is_mutasi
          ? `Mutasi ${formatDateID(emp.mutasi_tanggal)} - ${emp.mutasi_upt}`
          : "";
      }

      const mutToggle = $("#drhMutasiToggle");
      const mutInfo = $("#drhMutasiInfo");
      if (mutToggle) mutToggle.checked = Boolean(emp.is_mutasi);
      if (mutInfo) {
        if (emp.is_mutasi) {
          mutInfo.textContent = `${formatDateID(emp.mutasi_tanggal)} - ${emp.mutasi_upt}`;
          mutInfo.classList.remove("hidden");
        } else {
          mutInfo.textContent = "";
          mutInfo.classList.add("hidden");
        }
      }

      const accessBadge = $("#drhAccessBadge");
      if (isSuperAdmin()) {
        accessBadge.classList.add("hidden");
      } else {
        accessBadge.textContent = editable ? "Profil Anda" : "Hanya Lihat";
        accessBadge.className = `pill-badge ${editable ? "badge-owner" : "badge-muted"}`;
      }

      latestBox.innerHTML = latest.length
        ? latest.map(doc => `
            <div class="doc-card" data-doc-id="${doc.id}">
              <div class="doc-card-top">
                <span class="cat-dot-badge" style="background:${esc(doc.category_color || "#1A499A")}">${esc(doc.category_name)}</span>
                <span class="doc-date">${formatDateID(doc.tanggal_surat)}</span>
              </div>
              <div class="doc-title">${esc(doc.title)}</div>
              <div class="doc-nomor">${esc(doc.nomor_surat || doc.original_filename)}</div>
            </div>
          `).join("")
        : `<div class="empty-state" style="grid-column:1/-1">Belum ada surat.</div>`;

      $$(".doc-card", latestBox).forEach(el => {
        el.addEventListener("click", () => {
          const doc = data.all_documents.find(d => d.id === Number(el.dataset.docId));
          if (doc) openPreviewModal(doc);
        });
      });

      const total = (data.all_documents || []).length;
      $("#totalDocsPill").textContent = total;
      const toggleBtn = $("#btnToggleOtherDocs");
      const drawer = $("#otherDocsDrawer");
      toggleBtn.setAttribute("aria-expanded", keepDrawerOpen ? "true" : "false");
      drawer.classList.toggle("open", keepDrawerOpen);
      $("#btnToggleLabel").textContent = keepDrawerOpen ? "Sembunyikan Berkas Lain" : "Tampilkan Berkas Lain";

      const qDiv = $("#drhQuickDivSelect");
      const divs = state.orgData.divisions || [];
      qDiv.innerHTML = `<option value="">- Tanpa Divisi -</option>` +
        divs.map(d => `<option value="${d.id}" ${String(emp.division_id) === String(d.id) ? "selected" : ""}>${esc(d.name)}</option>`).join("");

      renderCategoryArchive(false);
      $$(".emp-card").forEach(c => c.classList.toggle("active-card", Number(c.dataset.empId) === emp.id));

      const drhBody = $("#drhPanel .drh-body");
      if (!wasOpen) {
        const firstMap = captureFlipRects();
        ws.classList.remove("is-closing");
        ws.classList.add("has-detail");
        $("#drhPanel").setAttribute("aria-hidden", "false");
        playFlip(firstMap, 420);
      } else {
        replayEnterAnim(drhBody);
      }
      if (drhBody) drhBody.scrollTo({ top: 0, behavior: "smooth" });
      requestAnimationFrame(() => {
        const isStacked = window.innerWidth <= 980;
        const targetEl = isStacked ? $("#drhPanel") : ws;
        if (targetEl) {
          const rect = targetEl.getBoundingClientRect();
          const targetTop = Math.max(0, window.scrollY + rect.top - 76);
          if (isStacked || window.scrollY > targetTop + 24) {
            window.scrollTo({ top: targetTop, behavior: "smooth" });
          }
        }
      });
    } catch (err) {
      toast(err.message, true);
    }
  }

  function closeDrhPanel() {
    const ws = $("#orgWorkspace");
    if (!ws.classList.contains("has-detail") || state.drhClosing) return;
    state.drhClosing = true;
    ws.classList.add("is-closing");

    setTimeout(() => {
      const firstMap = captureFlipRects();
      ws.classList.remove("has-detail", "is-closing");
      $("#drhPanel").setAttribute("aria-hidden", "true");
      state.activeEmployeeData = null;
      $$(".emp-card.active-card").forEach(c => c.classList.remove("active-card"));
      playFlip(firstMap, 520);
      state.drhClosing = false;
    }, 180);
  }

  function renderCategoryArchive(animate = true) {
    const data = state.activeEmployeeData;
    if (!data) return;
    const docs = data.all_documents || [];
    const cats = data.categories || [];

    const counts = {};
    cats.forEach(c => { counts[c.id] = 0; });
    docs.forEach(d => { counts[d.category_id] = (counts[d.category_id] || 0) + 1; });

    const pillsEl = $("#categoryFilterPills");
    pillsEl.innerHTML = `
      <span class="cat-pill-wrap ${state.activeCategoryFilter === "ALL" ? "active" : ""}">
        <button type="button" class="cat-pill" data-cat="ALL">
          Semua <span class="mini-cnt">${docs.length}</span>
        </button>
      </span>
      ${cats.map(c => {
        const isProtected = c.name.toLowerCase() === "lain-lain";
        const isActive = String(state.activeCategoryFilter) === String(c.id);
        return `
          <span class="cat-pill-wrap ${isActive ? "active" : ""}">
            <button type="button" class="cat-pill" data-cat="${c.id}">
              <span class="color-dot" style="background:${esc(c.color)};width:7px;height:7px"></span>
              ${esc(c.name)} <span class="mini-cnt">${counts[c.id] || 0}</span>
            </button>
            ${!isProtected && isSuperAdmin() ? `<button type="button" class="cat-pill-del" data-quick-del-cat="${c.id}" data-cat-name="${esc(c.name)}" title="Hapus kategori">&times;</button>` : ""}
          </span>
        `;
      }).join("")}
    `;

    $$(".cat-pill", pillsEl).forEach(btn => {
      btn.addEventListener("click", () => {
        state.activeCategoryFilter = btn.dataset.cat;
        renderCategoryArchive(true);
      });
    });

    $$("[data-quick-del-cat]", pillsEl).forEach(btn => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const cid = btn.dataset.quickDelCat;
        const cname = btn.dataset.catName;
        const ok = await showConfirm({
          title: "Hapus Kategori",
          message: `Hapus kategori "${cname}"? Berkas di dalamnya akan dipindahkan ke Lain-lain.`,
          confirmText: "Ya, Hapus",
          danger: true,
        });
        if (!ok) return;
        const wrap = btn.closest(".cat-pill-wrap");
        if (wrap) wrap.classList.add("hidden");
        deleteWithUndo({
          label: `Kategori "${cname}" dihapus.`,
          onCommit: async () => {
            await api(`/api/categories/${cid}`, { method: "DELETE" });
            await loadCategories();
            await openEmployeeDRH(data.employee.id, true);
          },
          onRollback: () => {
            if (wrap) wrap.classList.remove("hidden");
          },
        });
      });
    });

    const visibleCats = state.activeCategoryFilter === "ALL"
      ? cats
      : cats.filter(c => String(c.id) === String(state.activeCategoryFilter));

    const container = $("#groupedDocsContainer");
    container.innerHTML = visibleCats.map(c => {
      const catDocs = docs.filter(d => d.category_id === c.id);
      return `
        <div class="cat-group">
          <div class="cat-group-head">
            <span style="display:flex;align-items:center;gap:7px">
              <span class="color-dot" style="background:${esc(c.color)};width:9px;height:9px"></span>
              ${esc(c.name)}
            </span>
            <span class="div-count">${catDocs.length}</span>
          </div>
          <div class="cat-group-list">
            ${catDocs.length
              ? catDocs.map(d => `
                  <div class="doc-row" data-doc-id="${d.id}">
                    <div class="doc-row-main">
                      <div class="doc-row-title">${esc(d.title)}</div>
                      <div class="doc-row-sub">${esc(d.nomor_surat || "-")} - ${formatDateID(d.tanggal_surat)}</div>
                    </div>
                    <div class="doc-row-actions">
                      ${canEditEmployee(data.employee.id) ? `
                      <select class="inline-select doc-cat-move" data-move-doc="${d.id}" title="Pindah kategori">
                        ${cats.map(opt => `<option value="${opt.id}" ${opt.id === d.category_id ? "selected" : ""}>${esc(opt.name)}</option>`).join("")}
                      </select>` : ""}
                      <span class="doc-row-tag">Preview</span>
                    </div>
                  </div>
                `).join("")
              : `<div class="empty-state" style="padding:11px">Kosong</div>`}
          </div>
        </div>
      `;
    }).join("") || `<div class="empty-state">Belum ada kategori surat.</div>`;

    if (animate) replayEnterAnim(container);

    $$(".doc-cat-move", container).forEach(sel => {
      sel.addEventListener("click", (e) => e.stopPropagation());
      sel.addEventListener("change", async (e) => {
        e.stopPropagation();
        const docId = Number(sel.dataset.moveDoc);
        const newCatId = Number(sel.value);
        try {
          const res = await api(`/api/documents/${docId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ category_id: newCatId }),
          });
          toast(`Dipindahkan ke ${res.category_name}.`);
          await loadCategories();
          await openEmployeeDRH(data.employee.id, true);
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    $$(".doc-row", container).forEach(row => {
      row.addEventListener("click", () => {
        const doc = docs.find(d => d.id === Number(row.dataset.docId));
        if (doc) openPreviewModal(doc);
      });
    });
  }

  // ---- Cropper ----
  function drawCropCanvas() {
    const canvas = $("#cropCanvas");
    const ctx = canvas.getContext("2d");
    const size = canvas.width;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = "#111827";
    ctx.fillRect(0, 0, size, size);
    if (!state.cropImg) return;

    const img = state.cropImg;
    const baseScale = Math.max(size / img.width, size / img.height);
    const scale = baseScale * state.cropZoom;
    const drawW = img.width * scale;
    const drawH = img.height * scale;

    const maxOffsetX = Math.max(0, (drawW - size) / 2);
    const maxOffsetY = Math.max(0, (drawH - size) / 2);
    state.cropOffsetX = Math.max(-maxOffsetX, Math.min(maxOffsetX, state.cropOffsetX));
    state.cropOffsetY = Math.max(-maxOffsetY, Math.min(maxOffsetY, state.cropOffsetY));

    const x = (size - drawW) / 2 + state.cropOffsetX;
    const y = (size - drawH) / 2 + state.cropOffsetY;
    ctx.drawImage(img, x, y, drawW, drawH);
  }

  function openCropModalWithImage(imgObj) {
    state.cropImg = imgObj;
    state.cropZoom = 1;
    state.cropOffsetX = 0;
    state.cropOffsetY = 0;
    $("#cropZoom").value = "1";
    openModal("cropModal");
    drawCropCanvas();
  }

  function applyCropResult() {
    if (!state.cropImg) return;
    const outCanvas = document.createElement("canvas");
    outCanvas.width = 400;
    outCanvas.height = 400;
    const ctx = outCanvas.getContext("2d");
    ctx.drawImage($("#cropCanvas"), 0, 0, 400, 400);
    outCanvas.toBlob((blob) => {
      if (!blob) return;
      const previewUrl = URL.createObjectURL(blob);
      if (state.cropTarget === "onboarding") {
        state.onbCroppedPhotoBlob = blob;
        $("#onbPhotoPreview").innerHTML = `<img src="${previewUrl}" alt="" />`;
        $("#btnOnbRecropPhoto").classList.remove("hidden");
      } else {
        state.croppedPhotoBlob = blob;
        $("#empPhotoPreview").innerHTML = `<img src="${previewUrl}" alt="" />`;
        $("#btnRecropPhoto").classList.remove("hidden");
      }
      closeModal("cropModal");
    }, "image/jpeg", 0.9);
  }

  // ---- Preview Modal ----
  function openPreviewModal(doc) {
    state.activePreviewDoc = doc;
    $("#prevTitle").textContent = doc.title;
    const badge = $("#prevCatBadge");
    badge.textContent = doc.category_name;
    badge.style.background = doc.category_color || "#1A499A";
    $("#prevNomor").textContent = doc.nomor_surat ? `No: ${doc.nomor_surat}` : "";
    $("#prevTanggal").textContent = formatDateID(doc.tanggal_surat);
    const isOrphan = doc.employee_id == null;
    const canDelDoc = isOrphan
      ? (isSuperAdmin() || Number(doc.uploaded_by) === Number(state.user?.id))
      : canEditEmployee(doc.employee_id);
    const canMoveDoc = isOrphan
      ? (isSuperAdmin() || (state.user && state.user.linked_employee_id != null && !state.user.linked_employee_mutasi))
      : canEditEmployee(doc.employee_id);
    const moveBtn = $("#prevMoveBtn");
    moveBtn.classList.toggle("hidden", !canMoveDoc);
    moveBtn.title = isOrphan ? "Pindah ke Profil Pegawai" : "Hapus dari profil (kembalikan ke Arsip Umum)";
    moveBtn.setAttribute("aria-label", moveBtn.title);
    $("#prevDeleteBtn").classList.toggle("hidden", !canDelDoc);
    $("#prevDownloadLink").href = `${doc.file_url}?download=1`;
    const openTabLink = $("#prevOpenTabLink");
    if (openTabLink) openTabLink.href = doc.file_url;

    const stage = $("#previewStage");
    const ext = (doc.file_ext || "").toLowerCase();
    if (ext === ".pdf") {
      stage.innerHTML = `<iframe src="${esc(doc.file_url)}" title="${esc(doc.title)}"></iframe>`;
    } else if ([".jpg", ".jpeg", ".png", ".webp"].includes(ext)) {
      stage.innerHTML = `<img src="${esc(doc.file_url)}" alt="${esc(doc.title)}" />`;
    } else {
      stage.innerHTML = `
        <div class="preview-fallback">
          <strong>${esc(doc.original_filename)}</strong>
          <span class="muted-sm">Preview tersedia untuk PDF dan gambar.</span>
          <a href="${esc(doc.file_url)}?download=1" class="btn btn-primary btn-sm">Unduh Berkas</a>
        </div>
      `;
    }
    openModal("previewModal");
  }

  // ---- Forms ----
  function openDivisionForm(div = null) {
    const draft = !div ? loadDraft("div_new") : null;
    $("#divisionModalTitle").textContent = div ? "Edit Divisi" : "Tambah Divisi";
    $("#divId").value = div ? div.id : "";
    $("#divName").value = div ? div.name : (draft?.name || "");
    $("#divLevel").value = div ? String(div.level) : (draft?.level || "1");
    $("#divOrder").value = div ? String(div.sort_order) : (draft?.sort_order || "1");
    renderSwatches("divColorSwatches", "divColor", div ? div.accent_color : (draft?.accent_color || "#1A499A"));
    openModal("divisionModal");
  }

  function openEmployeeForm(emp = null) {
    state.originalPhotoFile = null;
    state.croppedPhotoBlob = null;
    state.cropImg = null;
    $("#btnRecropPhoto").classList.add("hidden");

    const draft = !emp ? loadDraft("emp_new") : null;
    $("#empDraftBar").classList.toggle("hidden", !draft);

    $("#empModalTitle").textContent = emp ? "Edit DRH Pegawai" : "Tambah Pegawai";
    $("#empId").value = emp ? emp.id : "";
    $("#empNama").value = emp ? emp.nama : (draft?.nama || "");
    $("#empNip").value = emp ? emp.nip : (draft?.nip || "");
    $("#empPangkat").value = emp ? emp.pangkat_golongan : (draft?.pangkat_golongan || "");
    $("#empJabatan").value = emp ? emp.jabatan : (draft?.jabatan || "");
    $("#empUpt").value = emp ? emp.upt : (draft?.upt || "Stasiun Geofisika Saumlaki");
    const tmtVal = emp ? (emp.tmt_cpns || "") : (draft?.tmt_cpns || "");
    $("#empTmtCpns").value = tmtVal;
    $("#empMasaKerjaPreview").textContent = tmtVal ? calcMasaKerjaClient(tmtVal) : "-";
    $("#empDivision").value = emp && emp.division_id ? String(emp.division_id) : (draft?.division_id || "");
    $("#empSortOrder").value = emp ? String(emp.sort_order) : (draft?.sort_order || "1");
    $("#empPhotoInput").value = "";
    $("#empPhotoPreview").innerHTML = emp && emp.photo_url
      ? `<img src="${esc(emp.photo_url)}" alt="" />`
      : (emp ? esc(initials(emp.nama)) : "FOTO");
    $("#empDivOrderRow").classList.toggle("hidden", !isSuperAdmin());
    openModal("employeeModal");
  }

  // ---- Self-Onboarding DRH (Opsi 1: Langsung Masuk Struktur) ----
  function updateProfileStatusBanner() {
    const banner = $("#profileStatusBanner");
    const textEl = $("#profileStatusText");
    const btn = $("#btnOpenOnboardingFromBanner");
    if (!banner || !state.user || isSuperAdmin() || state.user.linked_employee_id != null) {
      if (banner) banner.classList.add("hidden");
      return;
    }
    if (state.user.link_status === "ambiguous") {
      banner.classList.add("warn");
      textEl.textContent = "Ditemukan beberapa profil pegawai dengan nama mirip di struktur. Hubungi Admin untuk menautkan akun Anda berdasarkan NIP.";
      btn.classList.add("hidden");
      banner.classList.remove("hidden");
    } else {
      banner.classList.remove("warn");
      textEl.textContent = "Profil Anda belum terdaftar di struktur organisasi. Lengkapi data diri agar tampil di bagan dan dapat mengelola berkas pribadi.";
      btn.classList.remove("hidden");
      banner.classList.remove("hidden");
    }
  }

  function openOnboardingModal() {
    if (!state.user || isSuperAdmin()) return;
    populateDivisionSelects();
    const draftKey = `onb_user_${state.user.id}`;
    const draft = loadDraft(draftKey);
    $("#onbDraftBar").classList.toggle("hidden", !draft);
    $("#onbError").classList.add("hidden");
    $("#onbError").textContent = "";

    const namaVal = draft?.nama ?? state.user.full_name ?? "";
    $("#onbNama").value = namaVal;
    $("#onbNip").value = draft?.nip || "";
    $("#onbPangkat").value = draft?.pangkat_golongan || "";
    $("#onbJabatan").value = draft?.jabatan || "";
    $("#onbUpt").value = draft?.upt || "Stasiun Geofisika Saumlaki";
    const tmtVal = draft?.tmt_cpns || "";
    $("#onbTmtCpns").value = tmtVal;
    $("#onbMasaKerjaPreview").textContent = tmtVal ? calcMasaKerjaClient(tmtVal) : "-";

    if (draft?.division_id) {
      const opts = Array.from($("#onbDivision").options).map(o => o.value);
      if (opts.includes(String(draft.division_id))) {
        $("#onbDivision").value = String(draft.division_id);
      }
    }

    $("#onbPhotoInput").value = "";
    if (state.onbCroppedPhotoBlob) {
      const previewUrl = URL.createObjectURL(state.onbCroppedPhotoBlob);
      $("#onbPhotoPreview").innerHTML = `<img src="${previewUrl}" alt="" />`;
      $("#btnOnbRecropPhoto").classList.remove("hidden");
    } else {
      $("#onbPhotoPreview").textContent = namaVal ? initials(namaVal) : "FOTO";
      $("#btnOnbRecropPhoto").classList.add("hidden");
    }
    openModal("onboardingModal");
  }

  // ---- Kategori Surat ----
  async function loadCategories() {
    state.categories = await api("/api/categories");
    const box = $("#categoryList");
    if (!state.activeCategoryId && state.categories.length) {
      state.activeCategoryId = state.categories[0].id;
    }
    if (state.activeCategoryId && !state.categories.some(c => c.id === Number(state.activeCategoryId))) {
      state.activeCategoryId = state.categories.length ? state.categories[0].id : null;
    }

    box.innerHTML = state.categories.map(c => `
      <div class="cat-card ${Number(state.activeCategoryId) === c.id ? "active-cat" : ""}" data-select-cat="${c.id}">
        <div class="cat-card-left">
          <span class="color-dot" style="background:${esc(c.color)}"></span>
          <div>
            <strong class="cat-card-title">${esc(c.name)}</strong>
            <div class="muted-sm">${c.doc_count} berkas</div>
          </div>
        </div>
        ${!c.is_protected && isSuperAdmin() ? `
          <div class="div-actions">
            <button type="button" class="icon-mini" data-edit-cat="${c.id}" title="Edit">&#9998;</button>
            <button type="button" class="icon-mini danger" data-del-cat="${c.id}" data-cat-name="${esc(c.name)}" title="Hapus">&times;</button>
          </div>
        ` : (c.is_protected ? `<span class="mini-pill">Default</span>` : "")}
      </div>
    `).join("") || `<div class="empty-state">Belum ada kategori.</div>`;

    $$("[data-select-cat]", box).forEach(card => {
      card.addEventListener("click", () => {
        state.activeCategoryId = Number(card.dataset.selectCat);
        $$("[data-select-cat]", box).forEach(c => c.classList.toggle("active-cat", Number(c.dataset.selectCat) === state.activeCategoryId));
        loadCategoryDetail(state.activeCategoryId);
      });
    });

    $$("[data-edit-cat]", box).forEach(b => {
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        const cat = state.categories.find(c => c.id === Number(b.dataset.editCat));
        if (cat) openCategoryForm(cat);
      });
    });
    $$("[data-del-cat]", box).forEach(b => {
      b.addEventListener("click", async (e) => {
        e.stopPropagation();
        const cname = b.dataset.catName;
        const ok = await showConfirm({
          title: "Hapus Kategori",
          message: `Hapus kategori "${cname}"? Berkas di dalamnya akan dipindahkan ke Lain-lain.`,
          confirmText: "Ya, Hapus",
          danger: true,
        });
        if (!ok) return;
        const cardEl = b.closest(".cat-card");
        const cid = b.dataset.delCat;
        if (cardEl) cardEl.classList.add("hidden");
        deleteWithUndo({
          label: `Kategori "${cname}" dihapus.`,
          onCommit: async () => {
            await api(`/api/categories/${cid}`, { method: "DELETE" });
            if (Number(state.activeCategoryId) === Number(cid)) state.activeCategoryId = null;
            await loadCategories();
          },
          onRollback: () => {
            if (cardEl) cardEl.classList.remove("hidden");
          },
        });
      });
    });

    if (state.activeCategoryId) {
      await loadCategoryDetail(state.activeCategoryId);
    }
  }

  async function loadCategoryDetail(catId) {
    const pane = $("#categoryDetailPane");
    try {
      const data = await api(`/api/categories/${catId}/documents`);
      const cat = data.category;
      const docs = data.documents || [];
      pane.innerHTML = `
        <div class="cat-detail-head">
          <h3>
            <span class="color-dot" style="background:${esc(cat.color)}"></span>
            ${esc(cat.name)}
          </h3>
          <span class="div-count">${docs.length} berkas</span>
        </div>
        <div>
          ${docs.length ? docs.map(d => {
            const isOrphan = d.employee_id == null;
            const canAssignOrphan = isSuperAdmin() || (state.user && state.user.linked_employee_id != null && !state.user.linked_employee_mutasi);
            return `
            <div class="cat-doc-row">
              <div class="cat-doc-left" data-prev-cat-doc="${d.id}">
                ${isOrphan ? `
                  <div class="orphan-avatar" title="Arsip Umum">
                    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                      <polyline points="14 2 14 8 20 8"></polyline>
                    </svg>
                  </div>
                ` : `
                  <div class="cat-emp-avatar">
                    ${d.employee_photo_url ? `<img src="${esc(d.employee_photo_url)}" alt="" />` : `<span>${esc(initials(d.employee_nama))}</span>`}
                  </div>
                `}
                <div class="doc-row-main">
                  <div class="doc-row-title">${esc(d.title)}</div>
                  <div class="doc-row-sub">
                    ${isOrphan
                      ? `<span class="mini-pill">Arsip Umum</span>`
                      : `<button type="button" class="cat-emp-link" data-jump-emp="${d.employee_id}">${esc(d.employee_nama)}</button>`}
                    &nbsp;-&nbsp;${esc(d.nomor_surat || "-")} - ${formatDateID(d.tanggal_surat)}
                  </div>
                </div>
              </div>
              <div class="doc-row-actions">
                ${isOrphan
                  ? (canAssignOrphan ? `<button type="button" class="btn btn-outline btn-xs" data-assign-doc="${d.id}">${isSuperAdmin() ? "Pindahkan" : "Pindah ke Profil Saya"}</button>` : "")
                  : (canEditEmployee(d.employee_id) ? `
                    <select class="inline-select cat-pane-move" data-move-doc="${d.id}" title="Pindah kategori">
                      ${state.categories.map(opt => `<option value="${opt.id}" ${opt.id === d.category_id ? "selected" : ""}>${esc(opt.name)}</option>`).join("")}
                    </select>` : "")}
                <button type="button" class="doc-row-tag" style="border:none;cursor:pointer" data-prev-cat-doc="${d.id}">Preview</button>
              </div>
            </div>`;
          }).join("") : `<div class="empty-state">Belum ada surat pada kategori ini.</div>`}
        </div>
      `;
      replayEnterAnim(pane);

      $$("[data-jump-emp]", pane).forEach(btn => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const eid = Number(btn.dataset.jumpEmp);
          switchTab("struktur");
          openEmployeeDRH(eid);
        });
      });

      $$("[data-prev-cat-doc]", pane).forEach(el => {
        el.addEventListener("click", () => {
          const doc = docs.find(d => d.id === Number(el.dataset.prevCatDoc));
          if (doc) openPreviewModal(doc);
        });
      });

      $$("[data-assign-doc]", pane).forEach(btn => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const doc = docs.find(d => d.id === Number(btn.dataset.assignDoc));
          if (doc) openAssignOwnerModal(doc);
        });
      });

      $$(".cat-pane-move", pane).forEach(sel => {
        sel.addEventListener("change", async () => {
          const docId = Number(sel.dataset.moveDoc);
          const newCatId = Number(sel.value);
          try {
            const res = await api(`/api/documents/${docId}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ category_id: newCatId }),
            });
            toast(`Dipindahkan ke ${res.category_name}.`);
            await loadCategories();
          } catch (err) { toast(err.message, true); }
        });
      });
    } catch (err) {
      pane.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
    }
  }

  function openCategoryForm(cat = null) {
    const draft = !cat ? loadDraft("cat_new") : null;
    $("#catModalTitle").textContent = cat ? "Edit Kategori" : "Tambah Kategori";
    $("#catId").value = cat ? cat.id : "";
    $("#catName").value = cat ? cat.name : (draft?.name || "");
    renderSwatches("catColorSwatches", "catColor", cat ? cat.color : (draft?.color || "#1A499A"));
    openModal("categoryModal");
  }


  // ---- Berkas Tanpa Pemilik (Unassigned / General Docs -> Khusus Lain-lain) ----
  function updateOrphanBadges(count) {
    const badge = $("#drawerOrphanCount");
    if (badge) {
      badge.textContent = count;
      badge.classList.toggle("hidden", !count);
    }
    const tot = $("#orphanTotalBadge");
    if (tot) tot.textContent = `${count} berkas`;
  }

  function renderGenericPagination(barSelector, pg, onPageChange) {
    const bar = $(barSelector);
    if (!bar) return;
    const totalPages = pg?.total_pages || 1;
    const current = pg?.page || 1;
    if (totalPages <= 1) {
      bar.classList.add("hidden");
      bar.innerHTML = "";
      return;
    }
    const nums = buildPageNumbers(current, totalPages);
    bar.innerHTML = `
      <button type="button" class="page-btn" data-pg="${current - 1}" ${current <= 1 ? "disabled" : ""} aria-label="Halaman Sebelumnya">&lt;</button>
      ${nums.map((n) => n === "..."
        ? `<span class="page-ellipsis">...</span>`
        : `<button type="button" class="page-btn ${n === current ? "active" : ""}" data-pg="${n}">${n}</button>`
      ).join("")}
      <button type="button" class="page-btn" data-pg="${current + 1}" ${current >= totalPages ? "disabled" : ""} aria-label="Halaman Berikutnya">&gt;</button>
    `;
    bar.classList.remove("hidden");
    $$("[data-pg]", bar).forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = Number(btn.dataset.pg);
        if (target >= 1 && target <= totalPages && target !== current) {
          onPageChange(target);
        }
      });
    });
  }

  async function loadUnassignedDocs(resetPage = false) {
    if (resetPage) state.orphanPage = 1;
    const q = ($("#orphanSearchInput")?.value || "").trim();
    const dateVal = $("#orphanDateFilter")?.value || "";
    const hasFilter = Boolean(q || dateVal);
    if ($("#btnResetOrphanFilters")) $("#btnResetOrphanFilters").classList.toggle("hidden", !hasFilter);

    const params = new URLSearchParams({
      page: String(state.orphanPage || 1),
      per_page: "10",
    });
    if (q) params.set("q", q);
    if (dateVal) params.set("date", dateVal);
    try {
      const data = await api(`/api/unassigned-documents?${params.toString()}`);
      state.unassignedDocs = data.documents || [];
      if (data.pagination?.page) state.orphanPage = data.pagination.page;
      updateOrphanBadges(data.total_count ?? state.unassignedDocs.length);

      const box = $("#orphanListCard");
      if (!box) return;
      const canAssign = isSuperAdmin() || (state.user && state.user.linked_employee_id != null && !state.user.linked_employee_mutasi);

      box.innerHTML = state.unassignedDocs.length ? `
        <div class="cat-detail-head">
          <h3>
            <span class="color-dot" style="background:#64748B"></span>
            Daftar Arsip Umum (Lain-lain)
          </h3>
          <span class="div-count">${state.unassignedDocs.length}</span>
        </div>
        <div>
          ${state.unassignedDocs.map(d => `
            <div class="cat-doc-row">
              <div class="cat-doc-left" data-prev-orphan="${d.id}">
                <div class="orphan-avatar">
                  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                    <polyline points="14 2 14 8 20 8"></polyline>
                  </svg>
                </div>
                <div class="doc-row-main">
                  <div class="doc-row-title">${esc(d.title)}</div>
                  <div class="doc-row-sub">
                    ${esc(d.nomor_surat || "-")} - ${formatDateID(d.tanggal_surat)} - Diunggah oleh ${esc(d.uploader_name)}
                  </div>
                </div>
              </div>
              <div class="doc-row-actions">
                <span class="cat-dot-badge" style="background:${esc(d.category_color || "#64748B")}">${esc(d.category_name)}</span>
                ${canAssign ? `<button type="button" class="btn btn-outline btn-xs" data-assign-orphan="${d.id}">${isSuperAdmin() ? "Pindah ke Pegawai" : "Pindah ke Profil Saya"}</button>` : ""}
                <button type="button" class="doc-row-tag" style="border:none;cursor:pointer" data-prev-orphan="${d.id}">Preview</button>
              </div>
            </div>
          `).join("")}
        </div>
      ` : `<div class="empty-state">${q ? `Tidak ditemukan berkas untuk "${esc(q)}".` : "Belum ada dokumen di Arsip Umum."}</div>`;

      replayEnterAnim(box);

      $$("[data-prev-orphan]", box).forEach(el => {
        el.addEventListener("click", () => {
          const doc = state.unassignedDocs.find(d => d.id === Number(el.dataset.prevOrphan));
          if (doc) openPreviewModal(doc);
        });
      });

      $$("[data-assign-orphan]", box).forEach(btn => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const doc = state.unassignedDocs.find(d => d.id === Number(btn.dataset.assignOrphan));
          if (doc) openAssignOwnerModal(doc);
        });
      });
      renderGenericPagination("#orphanPaginationBar", data.pagination, (p) => {
        state.orphanPage = p;
        loadUnassignedDocs(false);
      });
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function openAssignOwnerModal(doc) {
    await loadCategories();
    $("#assignDocId").value = doc.id;
    $("#assignDocTitle").textContent = doc.title;

    const empSel = $("#assignEmpSelect");
    const catSel = $("#assignCatSelect");

    if (isSuperAdmin()) {
      $("#assignModalTitle").textContent = "Pindah Berkas ke Pegawai";
      $("#btnConfirmAssign").textContent = "Pindahkan";
      const emps = getAllEmployeesFlat();
      empSel.innerHTML = `<option value="">- Pilih Pegawai -</option>` +
        emps.map(e => `<option value="${e.id}">${esc(e.nama)} - NIP ${esc(e.nip)}</option>`).join("");
      empSel.disabled = false;
    } else if (state.user && state.user.linked_employee_id != null) {
      $("#assignModalTitle").textContent = "Pindah ke Profil Saya";
      $("#btnConfirmAssign").textContent = "Pindah ke Profil Saya";
      empSel.innerHTML = `<option value="${state.user.linked_employee_id}">${esc(state.user.linked_employee_name)} - NIP ${esc(state.user.linked_employee_nip)}</option>`;
      empSel.value = String(state.user.linked_employee_id);
      empSel.disabled = true;
    } else {
      toast("Akun Anda belum tertaut ke profil pegawai.", true);
      return;
    }

    catSel.innerHTML = state.categories.map(c => `<option value="${c.id}" ${c.id === doc.category_id ? "selected" : ""}>${esc(c.name)}</option>`).join("");
    openModal("assignOwnerModal");
  }

  // ---- Users (Admin) ----
  function showTempPasswordModal(title, username, tempPassword) {
    $("#tempPassTitle").textContent = title;
    $("#tempPassUser").textContent = username;
    $("#tempPassValue").textContent = tempPassword;
    openModal("tempPasswordModal");
  }

  function openMyAccountModal() {
    if (!state.user) return;
    $("#myFullName").value = state.user.full_name || "";
    $("#myUsername").value = state.user.username || "";
    $("#myNewPassword").value = "";
    if ($("#myConfirmNewPassword")) $("#myConfirmNewPassword").value = "";
    $("#myCurrentPassword").value = "";
    openModal("myAccountModal");
  }

  async function loadUsers() {
    state.users = await api("/api/users");
    const tb = $("#userTableBody");
    tb.innerHTML = state.users.map(u => {
      let linkHtml = `<span class="muted-sm">Akses Penuh</span>`;
      if (u.role !== "super_admin") {
        if (u.linked_employee_id) {
          const tag = u.link_status === "auto" ? "Auto" : "Manual";
          linkHtml = `<div><strong style="font-size:0.82rem">${esc(u.linked_employee_name)}</strong> <span class="mini-pill">${tag}</span><div class="muted-sm">${esc(u.linked_employee_nip)}</div></div>`;
        } else if (u.link_status === "ambiguous") {
          linkHtml = `<span class="log-badge log-badge-warn">Nama Mirip (${u.link_candidates_count}) - Pilih NIP</span>`;
        } else {
          linkHtml = `<span class="muted-sm">Belum Tertaut</span>`;
        }
      }
      return `
      <tr>
        <td><strong>${esc(u.full_name)}</strong></td>
        <td>${esc(u.username)}</td>
        <td><span class="role-badge role-${u.role}">${roleLabel(u.role)}</span></td>
        <td>${linkHtml}</td>
        <td><span class="pill-status ${u.totp_enabled ? "on" : ""}">${u.totp_enabled ? "Aktif" : "Nonaktif"}</span></td>
        <td class="text-right">
          ${u.id !== state.user.id
            ? `<button type="button" class="btn btn-outline btn-xs" data-reset-pass="${u.id}" data-uname="${esc(u.username)}">Reset Password</button>`
            : `<button type="button" class="btn btn-outline btn-xs" data-reset-self-pw="1">Reset Password</button>`}
          ${u.totp_enabled ? `<button type="button" class="btn btn-outline btn-xs" data-reset-2fa="${u.id}" data-uname="${esc(u.username)}">Reset 2FA</button>` : ""}
          <button type="button" class="btn btn-outline btn-xs" data-edit-user="${u.id}">Edit</button>
          ${u.id !== state.user.id ? `<button type="button" class="btn btn-danger btn-xs" data-del-user="${u.id}" data-uname="${esc(u.username)}">Hapus</button>` : ""}
        </td>
      </tr>`;
    }).join("");

    $$("[data-reset-self-pw]", tb).forEach(b => {
      b.addEventListener("click", () => {
        $("#adminResetNewPw").value = "";
        $("#adminResetConfirmPw").value = "";
        openModal("adminResetPwModal");
        setTimeout(() => $("#adminResetNewPw").focus(), 60);
      });
    });
    $$("[data-reset-pass]", tb).forEach(b => {
      b.addEventListener("click", async () => {
        const ok = await showConfirm({
          title: "Reset Password",
          message: `Reset password untuk akun "${b.dataset.uname}"? Password baru akan dibuat acak.`,
          confirmText: "Ya, Reset",
          danger: false,
        });
        if (!ok) return;
        try {
          const res = await api(`/api/users/${b.dataset.resetPass}/reset-password`, { method: "POST" });
          showTempPasswordModal("Reset Password Berhasil", res.username, res.temp_password);
        } catch (err) { toast(err.message, true); }
      });
    });
    $$("[data-reset-2fa]", tb).forEach(b => {
      b.addEventListener("click", async () => {
        const ok = await showConfirm({
          title: "Reset 2FA",
          message: `Nonaktifkan 2FA untuk akun "${b.dataset.uname}"?`,
          confirmText: "Ya, Reset",
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/api/users/${b.dataset.reset2fa}/reset-2fa`, { method: "POST" });
          toast("2FA akun direset.");
          await loadUsers();
        } catch (err) { toast(err.message, true); }
      });
    });
    $$("[data-edit-user]", tb).forEach(b => {
      b.addEventListener("click", () => {
        const usr = state.users.find(u => u.id === Number(b.dataset.editUser));
        if (usr) openUserForm(usr);
      });
    });
    $$("[data-del-user]", tb).forEach(b => {
      b.addEventListener("click", async () => {
        const ok = await showConfirm({
          title: "Hapus Akun",
          message: `Anda yakin ingin menghapus akun "${b.dataset.uname}"?`,
          confirmText: "Ya, Hapus",
          danger: true,
        });
        if (!ok) return;
        const tr = b.closest("tr");
        if (tr) tr.classList.add("hidden");
        const uid = b.dataset.delUser;
        deleteWithUndo({
          label: `Akun "${b.dataset.uname}" dihapus.`,
          onCommit: async () => {
            await api(`/api/users/${uid}`, { method: "DELETE" });
            await loadUsers();
          },
          onRollback: () => {
            if (tr) tr.classList.remove("hidden");
          },
        });
      });
    });
  }

  function populateUserEmployeeSelect(selectedId = "") {
    const sel = $("#usrLinkedEmp");
    const emps = getAllEmployeesFlat();
    sel.innerHTML = `<option value="">Otomatis cocokkan nama (tanpa gelar)</option>` +
      emps.map((e) => `<option value="${e.id}">${esc(e.nama)} - NIP ${esc(e.nip)}</option>`).join("");
    sel.value = selectedId ? String(selectedId) : "";
  }

  async function refreshUserMatchPreview() {
    const hint = $("#usrMatchHint");
    const role = $("#usrRole").value;
    const explicitId = $("#usrLinkedEmp").value;
    const name = ($("#usrFullName").value || "").trim();

    $("#usrLinkWrap").classList.toggle("hidden", role === "super_admin");
    if (role === "super_admin" || explicitId || name.length < 3) {
      hint.classList.add("hidden");
      return;
    }
    try {
      const res = await api(`/api/users/match-preview?name=${encodeURIComponent(name)}`);
      if (res.status === "auto" && res.employee) {
        hint.className = "match-hint ok";
        hint.textContent = `Cocok otomatis: ${res.employee.nama} (NIP ${res.employee.nip})`;
      } else if (res.status === "ambiguous") {
        const listText = (res.candidates || []).map((c) => `${c.nama} (${c.nip})`).join(" | ");
        hint.className = "match-hint warn";
        hint.textContent = `Ditemukan ${res.candidates.length} nama mirip. Pilih manual berdasarkan NIP: ${listText}`;
      } else {
        hint.className = "match-hint neutral";
        hint.textContent = "Belum cocok dengan profil pegawai manapun (hanya lihat sampai ditautkan).";
      }
      hint.classList.remove("hidden");
    } catch (_) {
      hint.classList.add("hidden");
    }
  }

  function openUserForm(usr = null) {
    const draft = !usr ? loadDraft("user_new") : null;
    $("#userModalTitle").textContent = usr ? "Edit Akun" : "Tambah Akun";
    $("#usrId").value = usr ? usr.id : "";
    $("#usrFullName").value = usr ? usr.full_name : (draft?.full_name || "");
    $("#usrUsername").value = usr ? usr.username : (draft?.username || "");
    $("#usrUsername").disabled = Boolean(usr);
    const roleVal = usr ? usr.role : (draft?.role || "pegawai");
    $("#usrRole").value = roleVal;
    $("#usrAutoPassInfo").classList.toggle("hidden", Boolean(usr));
    const linkVal = usr ? (usr.explicit_employee_id || "") : (draft?.linked_employee_id || "");
    populateUserEmployeeSelect(linkVal);
    $("#usrLinkWrap").classList.toggle("hidden", roleVal === "super_admin");
    $("#usrMatchHint").classList.add("hidden");
    openModal("userModal");
    refreshUserMatchPreview();
  }

  // ---- Activity Logs (Admin Only, 25/page + Archive Reset) ----
  function buildPageNumbers(current, total) {
    if (total <= 7) {
      return Array.from({ length: total }, (_, i) => i + 1);
    }
    const pages = [1];
    if (current > 3) pages.push("...");
    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);
    for (let p = start; p <= end; p++) pages.push(p);
    if (current < total - 2) pages.push("...");
    pages.push(total);
    return pages;
  }

  function renderLogPagination(pg) {
    const bar = $("#logPaginationBar");
    if (!bar) return;
    const totalPages = pg?.total_pages || 1;
    const current = pg?.page || 1;
    state.logPage = current;
    state.logTotalPages = totalPages;

    if (totalPages <= 1) {
      bar.classList.add("hidden");
      bar.innerHTML = "";
      return;
    }
    const nums = buildPageNumbers(current, totalPages);
    bar.innerHTML = `
      <button type="button" class="page-btn" data-log-page="${current - 1}" ${current <= 1 ? "disabled" : ""} aria-label="Halaman Sebelumnya">&lt;</button>
      ${nums.map((n) => n === "..."
        ? `<span class="page-ellipsis">...</span>`
        : `<button type="button" class="page-btn ${n === current ? "active" : ""}" data-log-page="${n}">${n}</button>`
      ).join("")}
      <button type="button" class="page-btn" data-log-page="${current + 1}" ${current >= totalPages ? "disabled" : ""} aria-label="Halaman Berikutnya">&gt;</button>
    `;
    bar.classList.remove("hidden");

    $$("[data-log-page]", bar).forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = Number(btn.dataset.logPage);
        if (target >= 1 && target <= totalPages && target !== current) {
          state.logPage = target;
          loadLogs();
        }
      });
    });
  }

  async function openLogArchivesModal() {
    try {
      const list = await api("/api/logs/archives");
      const box = $("#logArchivesList");
      box.innerHTML = list.length ? list.map((a) => `
        <div class="archive-item">
          <div class="archive-item-main">
            <strong>${esc(a.filename)}</strong>
            <span class="muted-sm">${a.row_count} log · diarsipkan ${esc(formatDateTimeWIT(a.created_at))}</span>
          </div>
          <a href="/api/logs/archives/${a.id}/download" class="btn btn-outline btn-xs" download>Unduh</a>
        </div>
      `).join("") : `<div class="empty-state" style="padding:14px">Belum ada arsip log.</div>`;
      openModal("logArchivesModal");
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function loadLogs(resetPage = false) {
    if (!state.user) return;
    if (resetPage) state.logPage = 1;
    const q = ($("#logSearchInput").value || "").trim();
    const category = $("#logCategoryFilter").value || "all";
    const dateVal = $("#logDateFilter").value || "";

    const hasFilter = Boolean(q || category !== "all" || dateVal);
    $("#btnResetLogFilters").classList.toggle("hidden", !hasFilter);

    const params = new URLSearchParams({
      category,
      page: String(state.logPage || 1),
      per_page: "25",
    });
    if (q) params.set("q", q);
    if (dateVal) params.set("date", dateVal);

    try {
      const data = await api(`/api/logs?${params.toString()}`);
      state.logs = data.logs || [];
      const st = data.stats || {};
      $("#statTotalLogs").textContent = st.total ?? 0;
      $("#statTodayLogin").textContent = st.today_login ?? 0;
      $("#statTodayChanges").textContent = st.today_changes ?? 0;
      if ($("#btnLogArchives")) {
        $("#btnLogArchives").classList.toggle("hidden", !(data.archives_count > 0));
      }

      const tb = $("#logTableBody");
      tb.innerHTML = state.logs.length ? state.logs.map((row) => {
        const meta = ACTION_META[row.action] || { label: row.action, cls: "log-badge-edit" };
        const roleHtml = row.role === "super_admin" || row.role === "pegawai"
          ? `<span class="role-badge role-${row.role}">${roleLabel(row.role)}</span>`
          : "";
        return `
          <tr>
            <td class="log-time">${esc(formatDateTimeWIT(row.created_at))}</td>
            <td>
              <div class="log-user-cell">
                <div class="log-user-top">
                  <strong>${esc(row.full_name)}</strong>
                  ${roleHtml}
                </div>
                <span class="muted-sm">${esc(row.username)}</span>
              </div>
            </td>
            <td><span class="log-badge ${meta.cls}">${esc(meta.label)}</span></td>
            <td class="log-desc">${esc(row.description)}</td>
          </tr>
        `;
      }).join("") : `<tr><td colspan="4"><div class="empty-state">Belum ada log aktivitas yang cocok.</div></td></tr>`;
      renderLogPagination(data.pagination);
      replayEnterAnim(tb);
    } catch (err) {
      toast(err.message, true);
    }
  }


  // ---- Buku Tamu (Guestbook + Google Form QR & Sync) ----
  function isGbAutoSyncEnabled() {
    try { return localStorage.getItem("sismi_gb_autosync") === "1"; } catch (_) { return false; }
  }

  function setGbAutoSyncEnabled(val) {
    try { localStorage.setItem("sismi_gb_autosync", val ? "1" : "0"); } catch (_) {}
  }

  function updateGbStatusLabel() {
    const el = $("#gbSyncStatusText");
    if (!el) return;
    el.textContent = state.gbLastSyncText
      ? `Sinkronisasi terakhir pukul: ${state.gbLastSyncText}`
      : "Sinkronisasi terakhir pukul: -";
  }

  function stopGbAutoSync() {
    if (state.gbAutoSyncTimer) {
      clearInterval(state.gbAutoSyncTimer);
      state.gbAutoSyncTimer = null;
    }
  }

  function startGbAutoSync() {
    stopGbAutoSync();
    if (!state.user) return;
    if (!isGbAutoSyncEnabled()) return;
    if (!state.guestbookSettings?.sheet_csv_url && !state.guestbookSettings?.spreadsheet_url) return;
    state.gbAutoSyncTimer = setInterval(() => {
      const tab = $("#tab-bukutamu");
      if (tab && !tab.classList.contains("hidden")) {
        syncGuestbookCsv({ silent: true });
      }
    }, 60000);
  }

  async function syncGuestbookCsv({ silent = false } = {}) {
    if (state.gbSyncing || !state.user) return;
    const btn = $("#btnGuestbookSync");
    state.gbSyncing = true;
    if (btn && !silent) {
      btn.disabled = true;
      btn.classList.add("is-spinning");
    }
    try {
      const res = await api("/api/guestbook/sync", { method: "POST" });
      const nowUtcMs = Date.now() + serverTimeOffsetMs;
      state.gbLastSyncText = `${formatZoneHMS(nowUtcMs, 9)} WIT`;
      updateGbStatusLabel();
      if (res.added > 0 || res.removed > 0) {
        const parts = [];
        if (res.added > 0) parts.push(`${res.added} baru`);
        if (res.removed > 0) parts.push(`${res.removed} dihapus`);
        toast(`Sinkronisasi: ${parts.join(", ")}.`);
        await loadGuestbook();
      } else if (!silent) {
        toast("Tidak ada data baru.");
      }
    } catch (err) {
      if (!silent) toast(err.message, true);
    } finally {
      state.gbSyncing = false;
      if (btn && !silent) {
        btn.disabled = false;
        setTimeout(() => btn.classList.remove("is-spinning"), 320);
      }
    }
  }

  function renderGuestbookQrModal() {
    const s = state.guestbookSettings || {};
    const hasForm = Boolean(s.gform_url);
    $("#gbQrPreviewWrap").classList.toggle("hidden", !hasForm);
    $("#gbQrEmptyNote").classList.toggle("hidden", hasForm);
    if (hasForm) {
      $("#gbQrSvgBox").innerHTML = s.qr_svg || "";
      $("#gbOpenFormLink").href = safeExternalUrl(s.gform_url);
    }
    const sheetBtn = $("#btnOpenSpreadsheet");
    if (sheetBtn) {
      sheetBtn.href = safeExternalUrl(s.spreadsheet_url);
    }
    if (isSuperAdmin()) {
      $("#gbGformUrl").value = s.gform_url || "";
      $("#gbSheetCsvUrl").value = s.sheet_csv_url || "";
      if ($("#gbSpreadsheetUrl")) $("#gbSpreadsheetUrl").value = s.spreadsheet_url || "";
      if ($("#gbAutoSyncToggle")) $("#gbAutoSyncToggle").checked = isGbAutoSyncEnabled();
    }
  }

  function formatWaLink(rawPhone) {
    const digits = String(rawPhone || "").replace(/\D+/g, "");
    if (!digits) return "";
    if (digits.startsWith("0")) return "https://wa.me/62" + digits.slice(1);
    if (digits.startsWith("62")) return "https://wa.me/" + digits;
    if (digits.startsWith("8")) return "https://wa.me/62" + digits;
    return "https://wa.me/" + digits;
  }

  async function loadGuestbook(resetPage = false) {
    if (resetPage) state.gbPage = 1;
    const q = ($("#gbSearchInput")?.value || "").trim();
    const dateVal = $("#gbDateFilter")?.value || "";
    const hasFilter = Boolean(q || dateVal);
    if ($("#btnResetGbFilters")) $("#btnResetGbFilters").classList.toggle("hidden", !hasFilter);

    const params = new URLSearchParams({
      page: String(state.gbPage || 1),
      per_page: "10",
    });
    if (q) params.set("q", q);
    if (dateVal) params.set("date", dateVal);

    try {
      const data = await api(`/api/guestbook?${params.toString()}`);
      state.guestbookEntries = data.entries || [];
      if (data.pagination?.page) state.gbPage = data.pagination.page;
      state.guestbookSettings = data.settings || {};
      const st = data.stats || {};
      $("#statGbTotal").textContent = st.total ?? 0;
      $("#statGbToday").textContent = st.today_total ?? 0;
      $("#statGbMonth").textContent = st.month_total ?? 0;
      updateGbStatusLabel();
      startGbAutoSync();

      const sheetBtn = $("#btnOpenSpreadsheet");
      if (sheetBtn) {
        const sUrl = state.guestbookSettings?.spreadsheet_url || "";
        sheetBtn.href = safeExternalUrl(sUrl);
      }

      const tb = $("#guestbookTableBody");
      tb.innerHTML = state.guestbookEntries.length ? state.guestbookEntries.map((row) => {
        const waUrl = formatWaLink(row.nomor_hp);
        const phoneHtml = waUrl
          ? `<a href="${esc(waUrl)}" target="_blank" rel="noopener" class="wa-phone-link" title="Buka WhatsApp">${esc(row.nomor_hp)}</a>`
          : `<span class="muted-sm">-</span>`;
        return `
        <tr>
          <td class="log-time">${esc(formatDateTimeWIT(row.created_at))}</td>
          <td><strong>${esc(row.nama_lengkap)}</strong></td>
          <td class="gb-text-justify">${esc(row.asal || "-")}</td>
          <td class="log-desc gb-text-justify">${esc(row.keperluan || "-")}</td>
          <td style="white-space:nowrap">${phoneHtml}</td>
          <td class="text-right">
            <div class="gb-action-group">
              <button type="button" class="gb-icon-btn add" data-doc-gb="${row.id}" title="Tambah Surat Tamu ke Arsip Umum" aria-label="Tambah Surat ke Arsip Umum">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                  <line x1="12" y1="5" x2="12" y2="19"></line>
                  <line x1="5" y1="12" x2="19" y2="12"></line>
                </svg>
              </button>
            </div>
          </td>
        </tr>`;
      }).join("") : `<tr><td colspan="6"><div class="empty-state">Belum ada data buku tamu.</div></td></tr>`;

      replayEnterAnim(tb);

      $$("[data-doc-gb]", tb).forEach((btn) => {
        btn.addEventListener("click", () => {
          const entry = state.guestbookEntries.find((r) => r.id === Number(btn.dataset.docGb));
          if (!entry) return;
          state.cachedOrphanFile = null;
          $("#orphanTitle").value = `Surat Tamu - ${entry.nama_lengkap}${entry.asal ? ` (${entry.asal})` : ""}`;
          $("#orphanNomor").value = "";
          $("#orphanTanggal").value = new Date().toISOString().slice(0, 10);
          $("#orphanFile").value = "";
          $("#orphanFileDraftChip").classList.add("hidden");
          $("#orphanDraftBar").classList.add("hidden");
          openModal("uploadOrphanModal");
          setTimeout(() => $("#orphanNomor").focus(), 60);
        });
      });

      $$("[data-edit-gb]", tb).forEach((btn) => {
        btn.addEventListener("click", () => {
          const entry = state.guestbookEntries.find((r) => r.id === Number(btn.dataset.editGb));
          if (!entry) return;
          $("#gbModalTitle").textContent = "Edit Data Tamu";
          $("#gbEditId").value = entry.id;
          $("#gbNama").value = entry.nama_lengkap || "";
          $("#gbAsal").value = entry.asal || "";
          $("#gbKeperluan").value = entry.keperluan || "";
          $("#gbNomor").value = entry.nomor_hp || "";
          openModal("guestbookAddModal");
          setTimeout(() => $("#gbNama").focus(), 60);
        });
      });

      $$("[data-del-gb]", tb).forEach((btn) => {
        btn.addEventListener("click", async () => {
          const entryId = btn.dataset.delGb;
          const nama = btn.dataset.gbNama;
          const ok = await showConfirm({
            title: "Hapus Entri Buku Tamu",
            message: `Hapus data tamu "${nama}"?`,
            confirmText: "Ya, Hapus",
            danger: true,
          });
          if (!ok) return;
          const tr = btn.closest("tr");
          if (tr) tr.classList.add("hidden");
          let cancelled = false;
          const commitTimer = setTimeout(async () => {
            if (cancelled) return;
            try {
              await api(`/api/guestbook/${entryId}`, { method: "DELETE" });
              await loadGuestbook();
            } catch (err) {
              if (tr) tr.classList.remove("hidden");
              toast(err.message, true);
            }
          }, 5000);
          toast(`Data tamu "${nama}" dihapus.`, {
            duration: 5000,
            undoLabel: "Urungkan",
            onUndo: () => {
              cancelled = true;
              clearTimeout(commitTimer);
              if (tr) tr.classList.remove("hidden");
              toast("Penghapusan dibatalkan.");
            },
          });
        });
      });
      renderGenericPagination("#gbPaginationBar", data.pagination, (p) => {
        state.gbPage = p;
        loadGuestbook(false);
      });
    } catch (err) {
      toast(err.message, true);
    }
  }

  // ---- Photo Lightbox Gallery (Thin Frame + Unduh, Shuffle, Hapus) ----
  function renderLightboxPhoto() {
    const list = state.lightboxPhotos || [];
    if (!list.length) {
      closeModal("photoLightbox");
      return;
    }
    const idx = ((state.lightboxIndex % list.length) + list.length) % list.length;
    state.lightboxIndex = idx;
    const item = list[idx];
    const imgUrl = item.photo_original_url || item.photo_url || "";

    const imgEl = $("#lightboxImg");
    imgEl.classList.remove("lb-swap");
    void imgEl.offsetWidth;
    imgEl.src = imgUrl;
    imgEl.classList.add("lb-swap");

    $("#lightboxCaption").textContent = state.lightboxEmpNama || "";
    const counter = $("#lightboxCounter");
    if (list.length > 1) {
      counter.textContent = `${idx + 1} / ${list.length}`;
      counter.classList.remove("hidden");
    } else {
      counter.classList.add("hidden");
    }

    const dlLink = $("#btnLightboxDownload");
    dlLink.href = imgUrl;
    dlLink.setAttribute("download", `${(state.lightboxEmpNama || "foto").replace(/[^a-zA-Z0-9_-]/g, "_")}_${idx + 1}.jpg`);

    const hasMultiple = list.length > 1;
    $("#btnLightboxPrev").classList.toggle("hidden", !hasMultiple);
    $("#btnLightboxNext").classList.toggle("hidden", !hasMultiple);
    const editable = state.lightboxEmpId != null && canEditEmployee(state.lightboxEmpId);
    $("#btnLightboxShuffle").classList.toggle("hidden", !(editable && hasMultiple));
    $("#btnLightboxDelete").classList.toggle("hidden", !editable);
  }

  function openPhotoLightboxForActiveEmployee() {
    const data = state.activeEmployeeData;
    if (!data || !data.employee) return;
    const emp = data.employee;
    const photos = (data.photos && data.photos.length)
      ? data.photos
      : (emp.photo_url ? [{ id: null, photo_url: emp.photo_url, photo_original_url: emp.photo_original_url || emp.photo_url, is_active: true }] : []);
    if (!photos.length) return;

    state.lightboxPhotos = photos;
    const activeIdx = photos.findIndex((p) => p.is_active);
    state.lightboxIndex = activeIdx >= 0 ? activeIdx : 0;
    state.lightboxEmpId = emp.id;
    state.lightboxEmpNama = emp.nama || "";
    renderLightboxPhoto();
    openModal("photoLightbox");
  }

  async function requestLogout() {
    closeDrawer();
    const ok = await showConfirm({
      title: "Konfirmasi Keluar",
      message: "Anda yakin ingin keluar?",
      confirmText: "Ya, Keluar",
      danger: true,
    });
    if (!ok) return;
    try {
      await api("/api/logout", { method: "POST" });
    } catch (_) {}
    await runScreenTransition(() => {
      showLogin();
    });
  }

  // ---- Event Bindings ----
  function bindEvents() {
    // Password Eye Visibility Toggle (automatically attaches to every input[type="password"])
    function enhancePasswordInputs() {
      $$('input[type="password"]').forEach((inp) => {
        if (inp.dataset.eyeBound) return;
        inp.dataset.eyeBound = "1";
        const wrap = document.createElement("div");
        wrap.className = "pw-field-wrap";
        inp.parentNode.insertBefore(wrap, inp);
        wrap.appendChild(inp);

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "pw-eye-btn";
        btn.setAttribute("aria-label", "Lihat password");
        btn.title = "Lihat password";
        const eyeOpen = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
        const eyeClosed = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>';
        btn.innerHTML = eyeOpen;
        btn.addEventListener("click", () => {
          const showing = inp.type === "text";
          inp.type = showing ? "password" : "text";
          btn.innerHTML = showing ? eyeOpen : eyeClosed;
          btn.title = showing ? "Lihat password" : "Sembunyikan password";
        });
        wrap.appendChild(btn);
      });
    }
    enhancePasswordInputs();

    // Separate Generate QR & Test Apps Script Connection buttons
    $("#btnGenerateGbQr")?.addEventListener("click", async () => {
      const url = $("#gbGformUrl").value.trim();
      if (!url) {
        toast("Masukkan Link Google Form terlebih dahulu.", true);
        return;
      }
      const btn = $("#btnGenerateGbQr");
      btn.disabled = true;
      try {
        const res = await api("/api/guestbook/preview-qr", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ gform_url: url }),
        });
        state.guestbookSettings = { ...state.guestbookSettings, gform_url: res.gform_url, qr_svg: res.qr_svg };
        $("#gbQrPreviewWrap").classList.remove("hidden");
        $("#gbQrEmptyNote").classList.add("hidden");
        $("#gbQrSvgBox").innerHTML = res.qr_svg;
        $("#gbOpenFormLink").href = safeExternalUrl(res.gform_url);
        toast("QR Code berhasil dibuat.");
      } catch (err) {
        toast(err.message, true);
      } finally {
        btn.disabled = false;
      }
    });



    // Super Admin self-reset password (no .bat needed)
    $("#btnOpenAdminResetPw")?.addEventListener("click", () => {
      closeModal("myAccountModal");
      $("#adminResetNewPw").value = "";
      $("#adminResetConfirmPw").value = "";
      openModal("adminResetPwModal");
      setTimeout(() => $("#adminResetNewPw").focus(), 60);
    });

    $("#adminResetPwForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const new_password = $("#adminResetNewPw").value;
      const confirm_password = $("#adminResetConfirmPw").value;
      if (new_password.length < 6) {
        toast("Password baru minimal 6 karakter.", true);
        return;
      }
      if (new_password !== confirm_password) {
        toast("Konfirmasi password baru tidak cocok.", true);
        return;
      }
      try {
        await api("/api/me/reset-admin-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ new_password, confirm_password }),
        });
        closeModal("adminResetPwModal");
        toast("Password Admin berhasil direset.");
        const relogin = await showConfirm({
          title: "Password Berhasil Direset",
          message: "Password baru akan digunakan pada login selanjutnya. Anda tetap bisa melanjutkan sesi saat ini atau login ulang sekarang.",
          confirmText: "Login Ulang",
          cancelText: "Tetap di Sini",
          danger: false,
        });
        if (relogin) {
          try { await api("/api/logout", { method: "POST" }); } catch (_) {}
          await runScreenTransition(() => {
            showLogin();
            toast("Silakan login menggunakan password baru Anda.");
          });
        }
      } catch (err) {
        toast(err.message, true);
      }
    });

    // Confirm Modal
    $("#btnConfirmCancel")?.addEventListener("click", () => resolveConfirm(false));
    $("#btnConfirmOk")?.addEventListener("click", () => resolveConfirm(true));
    $("#confirmModal")?.addEventListener("click", (e) => {
      if (e.target === $("#confirmModal")) resolveConfirm(false);
    });

    // Login
    let loginBusy = false;
    $("#loginForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (loginBusy) return;
      loginBusy = true;
      const submitBtn = $("#loginSubmitBtn");
      if (submitBtn) submitBtn.disabled = true;
      const errBox = $("#loginError");
      errBox.classList.add("hidden");
      try {
        const res = await api("/api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: $("#loginUsername").value.trim(),
            password: $("#loginPassword").value,
          }),
        });
        if (res.requires_2fa) {
          $("#loginForm").classList.add("hidden");
          $("#login2faForm").classList.remove("hidden");
          $("#login2faCode").value = "";
          $("#login2faCode").focus();
        } else {
          await playLoginSuccessAndEnter(res.user);
        }
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
        shakeLoginCard();
      } finally {
        loginBusy = false;
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    $("#login2faForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = $("#login2faError");
      errBox.classList.add("hidden");
      try {
        const res = await api("/api/login/2fa", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: $("#login2faCode").value.trim() }),
        });
        await playLoginSuccessAndEnter(res.user);
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
        shakeLoginCard();
      }
    });

    $("#btnBackToLogin")?.addEventListener("click", () => {
      resetLoginForms();
      $("#loginUsername").focus();
    });

    // 2FA Settings Modal
    $("#btnStart2FA")?.addEventListener("click", async () => {
      try {
        const res = await api("/api/2fa/setup", { method: "POST" });
        $("#twofaSecretCode").textContent = res.secret;
        if (res.qr_svg) {
          $("#twofaQrBox").innerHTML = res.qr_svg;
          $("#twofaQrWrap").classList.remove("hidden");
        } else {
          $("#twofaQrWrap").classList.add("hidden");
        }
        $("#twofaSetupBox").classList.remove("hidden");
        $("#twofaVerifyInput").focus();
      } catch (err) { toast(err.message, true); }
    });

    $("#btnCopySecret")?.addEventListener("click", async () => {
      const secret = $("#twofaSecretCode").textContent.trim();
      try {
        await navigator.clipboard.writeText(secret);
        toast("Kunci disalin.");
      } catch (_) {
        toast("Salin kunci secara manual.");
      }
    });

    $("#btnConfirm2FA")?.addEventListener("click", async () => {
      const code = $("#twofaVerifyInput").value.trim();
      try {
        await api("/api/2fa/enable", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code }),
        });
        state.user.totp_enabled = true;
        update2FAIndicator();
        toast("2FA berhasil diaktifkan.");
        closeModal("twofaModal");
      } catch (err) { toast(err.message, true); }
    });

    $("#btnDisable2FA")?.addEventListener("click", async () => {
      const password = $("#twofaDisablePassword").value;
      try {
        await api("/api/2fa/disable", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password }),
        });
        state.user.totp_enabled = false;
        update2FAIndicator();
        toast("2FA dinonaktifkan.");
        closeModal("twofaModal");
      } catch (err) { toast(err.message, true); }
    });

    // Sliding View Mode Toggle
    $$("#viewModeSwitch .seg-btn").forEach(btn => {
      btn.addEventListener("click", () => switchViewMode(btn.dataset.mode));
    });
    window.addEventListener("resize", () => positionViewModeThumb(true));

    // Universal Search
    async function runUniversalSearch(q) {
      const dd = $("#searchDropdown");
      if (!q) {
        dd.classList.add("hidden");
        dd.innerHTML = "";
        return;
      }
      try {
        const res = await api(`/api/search?q=${encodeURIComponent(q)}`);
        const emps = res.employees || [];
        const docs = res.documents || [];
        if (!emps.length && !docs.length) {
          dd.innerHTML = `<div class="empty-state" style="padding:14px">Tidak ditemukan hasil untuk "${esc(q)}"</div>`;
          dd.classList.remove("hidden");
          return;
        }
        let html = "";
        if (emps.length) {
          html += `<div class="search-group-title">Pegawai (${emps.length})</div>`;
          html += emps.map(e => `
            <div class="search-item" data-srch-emp="${e.id}">
              <div class="search-item-main">
                <div class="search-item-title">${esc(e.nama)}</div>
                <div class="search-item-sub">${esc(e.nip)} - ${esc(e.jabatan)}</div>
              </div>
              <span class="mini-pill">${esc(e.division_name || "-")}</span>
            </div>
          `).join("");
        }
        if (docs.length) {
          html += `<div class="search-group-title">Surat / Berkas (${docs.length})</div>`;
          html += docs.map(d => `
            <div class="search-item" data-srch-doc="${d.id}">
              <div class="search-item-main">
                <div class="search-item-title">${esc(d.title)}</div>
                <div class="search-item-sub">${esc(d.employee_nama)} - ${esc(d.nomor_surat || "-")}</div>
              </div>
              <span class="cat-dot-badge" style="background:${esc(d.category_color || "#1A499A")}">${esc(d.category_name)}</span>
            </div>
          `).join("");
        }
        dd.innerHTML = html;
        dd.classList.remove("hidden");

        $$("[data-srch-emp]", dd).forEach(el => {
          el.addEventListener("click", () => {
            dd.classList.add("hidden");
            switchTab("struktur");
            openEmployeeDRH(Number(el.dataset.srchEmp));
          });
        });
        $$("[data-srch-doc]", dd).forEach(el => {
          el.addEventListener("click", () => {
            dd.classList.add("hidden");
            const doc = docs.find(d => d.id === Number(el.dataset.srchDoc));
            if (doc) openPreviewModal(doc);
          });
        });
      } catch (_) {}
    }

    $("#searchInput")?.addEventListener("input", (e) => {
      state.search = e.target.value.trim();
      $("#btnClearSearch").classList.toggle("hidden", !state.search);
      const firstMap = captureFlipRects();
      renderStructure();
      playFlip(firstMap, 360);
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(() => runUniversalSearch(state.search), 180);
    });

    $("#btnClearSearch")?.addEventListener("click", () => {
      $("#searchInput").value = "";
      state.search = "";
      $("#btnClearSearch").classList.add("hidden");
      $("#searchDropdown").classList.add("hidden");
      const firstMap = captureFlipRects();
      renderStructure();
      playFlip(firstMap, 360);
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest("#globalSearchWrap")) {
        $("#searchDropdown").classList.add("hidden");
      }
    });

    $("#btnCloseDrhPanel")?.addEventListener("click", closeDrhPanel);

    // Admin Toggle Mutasi Pegawai
    function cancelMutasiModal() {
      closeModal("mutasiModal");
      const emp = state.activeEmployeeData?.employee;
      const tog = $("#drhMutasiToggle");
      if (tog) tog.checked = Boolean(emp?.is_mutasi);
    }

    $("#btnCloseMutasiModal")?.addEventListener("click", cancelMutasiModal);
    $("#btnCancelMutasiModal")?.addEventListener("click", cancelMutasiModal);
    $("#mutasiModal")?.addEventListener("click", (e) => {
      if (e.target === $("#mutasiModal")) cancelMutasiModal();
    });

    $("#drhMutasiToggle")?.addEventListener("change", async (e) => {
      const emp = state.activeEmployeeData?.employee;
      if (!emp || !isSuperAdmin()) return;
      if (e.target.checked) {
        $("#mutasiTanggal").value = emp.mutasi_tanggal || new Date().toISOString().slice(0, 10);
        $("#mutasiUpt").value = emp.mutasi_upt || "";
        openModal("mutasiModal");
        setTimeout(() => $("#mutasiUpt").focus(), 60);
      } else {
        const ok = await showConfirm({
          title: "Batalkan Mutasi",
          message: `Batalkan status mutasi "${emp.nama}"? Akses profil pegawai akan dipulihkan.`,
          confirmText: "Ya, Batalkan",
          danger: false,
        });
        if (!ok) {
          e.target.checked = true;
          return;
        }
        try {
          await api(`/api/employees/${emp.id}/mutasi`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ is_mutasi: false }),
          });
          toast("Status mutasi dibatalkan.");
          await loadOrgTree();
          await openEmployeeDRH(emp.id);
        } catch (err) {
          e.target.checked = true;
          toast(err.message, true);
        }
      }
    });

    $("#mutasiForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const emp = state.activeEmployeeData?.employee;
      if (!emp) return;
      const mutasi_tanggal = $("#mutasiTanggal").value;
      const mutasi_upt = $("#mutasiUpt").value.trim();
      if (!mutasi_tanggal || !mutasi_upt) {
        toast("Tanggal mutasi dan UPT wajib diisi.", true);
        return;
      }
      try {
        await api(`/api/employees/${emp.id}/mutasi`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ is_mutasi: true, mutasi_tanggal, mutasi_upt }),
        });
        closeModal("mutasiModal");
        toast("Status mutasi disimpan.");
        await loadOrgTree();
        await openEmployeeDRH(emp.id);
      } catch (err) {
        toast(err.message, true);
      }
    });


    $("#drhQuickDivSelect")?.addEventListener("change", async (e) => {
      const emp = state.activeEmployeeData?.employee;
      if (!emp) return;
      try {
        await api(`/api/employees/${emp.id}/division`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ division_id: e.target.value || null }),
        });
        toast("Divisi pegawai dipindahkan.");
        const firstMap = captureFlipRects();
        await loadOrgTree();
        playFlip(firstMap, 480);
        await openEmployeeDRH(emp.id);
      } catch (err) {
        toast(err.message, true);
        await openEmployeeDRH(emp.id);
      }
    });

    $("#filterDivision")?.addEventListener("change", (e) => {
      state.filterDivisionId = e.target.value;
      const firstMap = captureFlipRects();
      renderStructure();
      playFlip(firstMap, 420);
    });

    // Full photo lightbox (Thin Frame + Unduh, Shuffle, Hapus)
    $("#drhAvatarBtn")?.addEventListener("click", openPhotoLightboxForActiveEmployee);
    $("#btnLightboxPrev")?.addEventListener("click", () => {
      if ((state.lightboxPhotos || []).length > 1) {
        state.lightboxIndex -= 1;
        renderLightboxPhoto();
      }
    });
    $("#btnLightboxNext")?.addEventListener("click", () => {
      if ((state.lightboxPhotos || []).length > 1) {
        state.lightboxIndex += 1;
        renderLightboxPhoto();
      }
    });

    $("#btnLightboxShuffle")?.addEventListener("click", async () => {
      const list = state.lightboxPhotos || [];
      const empId = state.lightboxEmpId;
      if (list.length < 2 || empId == null) return;
      const nextIdx = (state.lightboxIndex + 1) % list.length;
      const nextPhoto = list[nextIdx];
      if (!nextPhoto || !nextPhoto.id) return;
      try {
        await api(`/api/employees/${empId}/photos/${nextPhoto.id}/activate`, { method: "PATCH" });
        state.lightboxPhotos = list.map((p, i) => ({ ...p, is_active: i === nextIdx }));
        state.lightboxIndex = nextIdx;
        renderLightboxPhoto();
        toast("Foto profil aktif diperbarui.");
        await loadOrgTree();
        if (state.activeEmployeeData && state.activeEmployeeData.employee.id === empId) {
          await openEmployeeDRH(empId);
        }
      } catch (err) { toast(err.message, true); }
    });

    $("#btnLightboxDelete")?.addEventListener("click", async () => {
      const list = state.lightboxPhotos || [];
      const empId = state.lightboxEmpId;
      const prevIdx = state.lightboxIndex;
      const currentPhoto = list[prevIdx];
      if (!currentPhoto || !currentPhoto.id || empId == null) return;
      const ok = await showConfirm({
        title: "Hapus Foto",
        message: "Anda yakin ingin menghapus foto ini?",
        confirmText: "Ya, Hapus",
        danger: true,
      });
      if (!ok) return;

      const snapshotList = list.slice();
      const remaining = list.filter((p) => p.id !== currentPhoto.id);
      state.lightboxPhotos = remaining;
      state.lightboxIndex = Math.min(prevIdx, Math.max(0, remaining.length - 1));
      if (remaining.length) {
        renderLightboxPhoto();
      } else {
        closeModal("photoLightbox");
      }

      deleteWithUndo({
        label: "Foto profil dihapus.",
        onCommit: async () => {
          await api(`/api/employees/${empId}/photos/${currentPhoto.id}`, { method: "DELETE" });
          await loadOrgTree();
          if (state.activeEmployeeData && state.activeEmployeeData.employee.id === empId) {
            await openEmployeeDRH(empId);
          }
        },
        onRollback: () => {
          state.lightboxPhotos = snapshotList;
          state.lightboxIndex = prevIdx;
          renderLightboxPhoto();
          openModal("photoLightbox");
        },
      });
    });

    // Buku Tamu events
    $("#gbSearchInput")?.addEventListener("input", () => {
      clearTimeout(state.gbSearchTimer);
      state.gbSearchTimer = setTimeout(() => loadGuestbook(true), 200);
    });
    $("#gbDateFilter")?.addEventListener("change", () => loadGuestbook(true));
    $("#btnResetGbFilters")?.addEventListener("click", () => {
      $("#gbSearchInput").value = "";
      $("#gbDateFilter").value = "";
      loadGuestbook(true);
    });
    $("#btnGuestbookQr")?.addEventListener("click", () => {
      renderGuestbookQrModal();
      openModal("guestbookQrModal");
    });
    $("#btnDownloadGbQr")?.addEventListener("click", () => {
      const svgEl = $("#gbQrSvgBox svg");
      if (!svgEl) {
        toast("QR Code belum tersedia.", true);
        return;
      }
      const serializer = new XMLSerializer();
      let svgStr = serializer.serializeToString(svgEl);
      if (!svgStr.includes("xmlns=")) {
        svgStr = svgStr.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
      }
      const svgBlob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(svgBlob);
      const img = new Image();
      img.onload = () => {
        const size = 600;
        const pad = 40;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2);
        URL.revokeObjectURL(url);
        const a = document.createElement("a");
        a.href = canvas.toDataURL("image/png");
        a.download = "QR-Buku-Tamu-SISMI.png";
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast("QR Code berhasil diunduh.");
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        toast("Gagal mengunduh QR Code.", true);
      };
      img.src = url;
    });
    $("#guestbookSettingsForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const res = await api("/api/guestbook/settings", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            gform_url: $("#gbGformUrl").value.trim(),
            sheet_csv_url: $("#gbSheetCsvUrl").value.trim(),
            spreadsheet_url: $("#gbSpreadsheetUrl").value.trim(),
          }),
        });
        const autoOn = Boolean($("#gbAutoSyncToggle")?.checked);
        setGbAutoSyncEnabled(autoOn);
        state.guestbookSettings = {
          ...state.guestbookSettings,
          gform_url: res.gform_url,
          sheet_csv_url: res.sheet_csv_url,
          spreadsheet_url: res.spreadsheet_url,
          qr_svg: res.qr_svg,
        };
        renderGuestbookQrModal();
        updateGbStatusLabel();
        if (autoOn && res.sheet_csv_url) {
          startGbAutoSync();
          await syncGuestbookCsv({ silent: true });
        } else {
          stopGbAutoSync();
        }
        toast("Pengaturan Buku Tamu disimpan.");
      } catch (err) { toast(err.message, true); }
    });
    $("#btnGuestbookSync")?.addEventListener("click", () => syncGuestbookCsv({ silent: false }));
    $("#btnOpenSpreadsheet")?.addEventListener("click", (e) => {
      const sUrl = (state.guestbookSettings?.spreadsheet_url || "").trim();
      if (!sUrl) {
        e.preventDefault();
        toast("Link Spreadsheets belum diatur di menu QR & Sinkron.", true);
        if (isSuperAdmin()) {
          renderGuestbookQrModal();
          openModal("guestbookQrModal");
        }
        return;
      }
      e.preventDefault();
      const safeU = safeExternalUrl(sUrl); if (safeU !== "#") window.open(safeU, "_blank", "noopener,noreferrer");
    });
    $("#guestbookAddForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const editId = $("#gbEditId").value;
      const payload = {
        nama_lengkap: $("#gbNama").value.trim(),
        asal: $("#gbAsal").value.trim(),
        keperluan: $("#gbKeperluan").value.trim(),
        nomor_hp: $("#gbNomor").value.trim(),
      };
      try {
        const res = await api(editId ? `/api/guestbook/${editId}` : "/api/guestbook", {
          method: editId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        closeModal("guestbookAddModal");
        if (editId) {
          toast("Data tamu diperbarui.");
        } else if (res.pushed_to_sheet) {
          toast("Data tamu dicatat & terkirim ke Google Sheets.");
        } else {
          toast("Data tamu dicatat.");
        }
        await loadGuestbook();
      } catch (err) { toast(err.message, true); }
    });

    // Close modals
    $$("[data-close]").forEach(btn => {
      btn.addEventListener("click", () => closeModal(btn.dataset.close));
    });
    $$(".modal-backdrop").forEach(bd => {
      if (bd.id === "confirmModal") return;
      bd.addEventListener("click", (e) => {
        if (e.target === bd) bd.classList.add("hidden");
      });
    });

    document.addEventListener("keydown", (e) => {
      if (!$("#photoLightbox").classList.contains("hidden") && (state.lightboxPhotos || []).length > 1) {
        if (e.key === "ArrowLeft") {
          state.lightboxIndex -= 1;
          renderLightboxPhoto();
          return;
        }
        if (e.key === "ArrowRight") {
          state.lightboxIndex += 1;
          renderLightboxPhoto();
          return;
        }
      }
      if (e.key === "Escape") {
        if (!$("#confirmModal").classList.contains("hidden")) {
          resolveConfirm(false);
          return;
        }
        if ($("#navDrawer").classList.contains("open")) {
          closeDrawer();
          return;
        }
        const modals = ["themeSettingsModal", "sessionKickModal", "adminResetPwModal", "logArchivesModal", "guestbookAddModal", "guestbookQrModal", "mutasiAccessModal", "mutasiModal", "photoLightbox", "cropModal", "previewModal", "tempPasswordModal", "myAccountModal", "onboardingModal", "uploadOrphanModal", "assignOwnerModal", "uploadDocModal", "employeeModal", "divisionModal", "categoryModal", "userModal", "twofaModal"];
        let closedAny = false;
        for (const id of modals) {
          if (!$(`#${id}`).classList.contains("hidden")) {
            closeModal(id);
            closedAny = true;
            break;
          }
        }
        if (!closedAny && $("#orgWorkspace").classList.contains("has-detail")) {
          closeDrhPanel();
        }
      }
    });

    // Reveal Other Docs toggle
    $("#btnToggleOtherDocs")?.addEventListener("click", () => {
      const btn = $("#btnToggleOtherDocs");
      const drawer = $("#otherDocsDrawer");
      const willOpen = !drawer.classList.contains("open");
      drawer.classList.toggle("open", willOpen);
      btn.setAttribute("aria-expanded", String(willOpen));
      $("#btnToggleLabel").textContent = willOpen ? "Sembunyikan Berkas Lain" : "Tampilkan Berkas Lain";
    });

    // Division CRUD
    $("#btnAddDivision")?.addEventListener("click", () => openDivisionForm());
    $("#divisionForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = $("#divId").value;
      const payload = {
        name: $("#divName").value.trim(),
        level: Number($("#divLevel").value),
        sort_order: Number($("#divOrder").value),
        accent_color: $("#divColor").value,
      };
      try {
        await api(id ? `/api/divisions/${id}` : "/api/divisions", {
          method: id ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!id) clearDraft("div_new");
        closeModal("divisionModal");
        toast(id ? "Divisi diperbarui." : "Divisi ditambahkan.");
        await loadOrgTree();
      } catch (err) { toast(err.message, true); }
    });

    // Employee CRUD
    $("#btnAddEmployee")?.addEventListener("click", () => openEmployeeForm());
    $("#btnEditCurrentEmp")?.addEventListener("click", () => {
      if (state.activeEmployeeData) openEmployeeForm(state.activeEmployeeData.employee);
    });
    $("#btnDeleteCurrentEmp")?.addEventListener("click", async () => {
      const emp = state.activeEmployeeData?.employee;
      if (!emp) return;
      const ok = await showConfirm({
        title: "Hapus Pegawai",
        message: `Anda yakin ingin menghapus "${emp.nama}" beserta seluruh berkasnya?`,
        confirmText: "Ya, Hapus",
        danger: true,
      });
      if (!ok) return;
      closeDrhPanel();
      deleteWithUndo({
        label: `Pegawai "${emp.nama}" dihapus.`,
        onCommit: async () => {
          await api(`/api/employees/${emp.id}`, { method: "DELETE" });
          await loadOrgTree();
        },
        onRollback: async () => {
          await loadOrgTree();
          await openEmployeeDRH(emp.id);
        },
      });
    });

    $("#empTmtCpns")?.addEventListener("input", (e) => {
      $("#empMasaKerjaPreview").textContent = calcMasaKerjaClient(e.target.value);
    });

    // Cropper
    $("#btnChoosePhoto")?.addEventListener("click", () => $("#empPhotoInput").click());
    $("#btnRecropPhoto")?.addEventListener("click", () => {
      state.cropTarget = "employee";
      if (state.cropImg) {
        openModal("cropModal");
        drawCropCanvas();
      }
    });

    $("#empPhotoInput")?.addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      state.cropTarget = "employee";
      state.originalPhotoFile = file;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => openCropModalWithImage(img);
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });

    const cropStage = $("#cropStage");
    cropStage?.addEventListener("pointerdown", (e) => {
      state.cropDragging = true;
      state.cropDragStartX = e.clientX - state.cropOffsetX;
      state.cropDragStartY = e.clientY - state.cropOffsetY;
      cropStage.setPointerCapture(e.pointerId);
    });
    cropStage?.addEventListener("pointermove", (e) => {
      if (!state.cropDragging) return;
      state.cropOffsetX = e.clientX - state.cropDragStartX;
      state.cropOffsetY = e.clientY - state.cropDragStartY;
      drawCropCanvas();
    });
    cropStage?.addEventListener("pointerup", () => { state.cropDragging = false; });
    cropStage?.addEventListener("pointercancel", () => { state.cropDragging = false; });

    $("#cropZoom")?.addEventListener("input", (e) => {
      state.cropZoom = parseFloat(e.target.value) || 1;
      drawCropCanvas();
    });
    $("#btnApplyCrop")?.addEventListener("click", applyCropResult);

    $("#employeeForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = $("#empId").value;
      const fd = new FormData();
      fd.append("nama", $("#empNama").value.trim());
      fd.append("nip", $("#empNip").value.trim());
      fd.append("pangkat_golongan", $("#empPangkat").value.trim());
      fd.append("jabatan", $("#empJabatan").value.trim());
      fd.append("upt", $("#empUpt").value.trim());
      fd.append("tmt_cpns", $("#empTmtCpns").value);
      fd.append("division_id", $("#empDivision").value);
      fd.append("sort_order", $("#empSortOrder").value);

      if (state.originalPhotoFile) {
        fd.append("photo_original", state.originalPhotoFile, state.originalPhotoFile.name);
      }
      if (state.croppedPhotoBlob) {
        fd.append("photo_cropped", state.croppedPhotoBlob, "avatar.jpg");
      }

      try {
        await api(id ? `/api/employees/${id}` : "/api/employees", {
          method: id ? "PUT" : "POST",
          body: fd,
        });
        if (!id) clearDraft("emp_new");
        closeModal("employeeModal");
        toast(id ? "DRH diperbarui." : "Pegawai ditambahkan.");
        await loadOrgTree();
        if (id && state.activeEmployeeData && state.activeEmployeeData.employee.id === Number(id)) {
          await openEmployeeDRH(Number(id));
        }
      } catch (err) { toast(err.message, true); }
    });

    // Document Upload & Draft Cache (text + catatan + selected file)
    function updateUploadFileChip(empId) {
      const f = $("#docFile").files[0] || state.cachedUploadFiles.get(empId);
      const chip = $("#docFileDraftChip");
      if (f) {
        $("#docFileDraftName").textContent = `Berkas siap: ${f.name}`;
        chip.classList.remove("hidden");
      } else {
        chip.classList.add("hidden");
      }
    }

    function persistUploadDraft() {
      const empId = state.activeEmployeeData?.employee?.id;
      if (!empId) return;
      saveDraft(`upload_emp_${empId}`, {
        title: $("#docTitle").value,
        nomor_surat: $("#docNomor").value,
        tanggal_surat: $("#docTanggal").value,
        category_id: $("#docCategory").value,
        new_category_name: $("#docNewCategory").value,
      });
    }

    ["docTitle", "docNomor", "docTanggal", "docCategory", "docNewCategory"].forEach((fid) => {
      $(`#${fid}`).addEventListener("input", persistUploadDraft);
      $(`#${fid}`).addEventListener("change", persistUploadDraft);
    });


    let docScanSeq = 0;
    async function autoScanDocumentMeta(file, nomorEl, tanggalEl, onDone) {
      if (!file) return;
      const ext = (file.name || "").split(".").pop().toLowerCase();
      if (ext !== "pdf" && ext !== "docx") {
        return;
      }
      const mySeq = ++docScanSeq;
      try {
        const fd = new FormData();
        fd.append("file", file, file.name);
        const meta = await api("/api/documents/extract-meta", { method: "POST", body: fd });
        if (mySeq !== docScanSeq) return;
        let filled = [];
        if (meta.nomor_surat && !nomorEl.value.trim()) {
          nomorEl.value = meta.nomor_surat;
          filled.push("Nomor");
        }
        if (meta.tanggal_surat) {
          tanggalEl.value = meta.tanggal_surat;
          filled.push("Tanggal");
        } else {
          tanggalEl.value = "";
        }
        if (filled.length) {
          toast(`${filled.join(" & ")} surat terdeteksi.`);
        }
        if (typeof onDone === "function") onDone();
      } catch (_) {}
    }
    $("#docFile")?.addEventListener("change", () => {
      const empId = state.activeEmployeeData?.employee?.id;
      const f = $("#docFile").files[0];
      if (empId && f) {
        state.cachedUploadFiles.set(empId, f);
      }
      updateUploadFileChip(empId);
      if (f) autoScanDocumentMeta(f, $("#docNomor"), $("#docTanggal"), persistUploadDraft);
    });

    $("#btnPreviewDraftDoc")?.addEventListener("click", () => {
      const empId = state.activeEmployeeData?.employee?.id;
      const f = $("#docFile").files[0] || (empId ? state.cachedUploadFiles.get(empId) : null);
      if (!f) return;
      const blobUrl = URL.createObjectURL(f);
      window.open(blobUrl, "_blank", "noopener,noreferrer");
    });

    $("#btnRemoveCachedFile")?.addEventListener("click", () => {
      const empId = state.activeEmployeeData?.employee?.id;
      if (empId) state.cachedUploadFiles.delete(empId);
      $("#docFile").value = "";
      updateUploadFileChip(empId);
      $("#docFile").click();
    });

    $("#btnClearUploadDraft")?.addEventListener("click", () => {
      const empId = state.activeEmployeeData?.employee?.id;
      if (empId) {
        clearDraft(`upload_emp_${empId}`);
        state.cachedUploadFiles.delete(empId);
      }
      $("#docTitle").value = "";
      $("#docNomor").value = "";
      $("#docTanggal").value = new Date().toISOString().slice(0, 10);
      $("#docNewCategory").value = "";
      $("#docFile").value = "";
      $("#uploadDraftBar").classList.add("hidden");
      updateUploadFileChip(empId);
      toast("Draft dibersihkan.");
    });

    $("#btnUploadDoc")?.addEventListener("click", async () => {
      const empId = state.activeEmployeeData?.employee?.id;
      if (!empId) return;
      await loadCategories();
      const sel = $("#docCategory");
      sel.innerHTML = state.categories.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("");

      const draft = loadDraft(`upload_emp_${empId}`);
      const cachedFile = state.cachedUploadFiles.get(empId);
      $("#docTitle").value = draft?.title || "";
      $("#docNomor").value = draft?.nomor_surat || "";
      $("#docTanggal").value = draft?.tanggal_surat || "";
      if (draft?.category_id && state.categories.some((c) => String(c.id) === String(draft.category_id))) {
        sel.value = String(draft.category_id);
      }
      $("#docNewCategory").value = draft?.new_category_name || "";
      $("#docFile").value = "";
      updateUploadFileChip(empId);
      $("#uploadDraftBar").classList.toggle("hidden", !(draft || cachedFile));
      openModal("uploadDocModal");
    });

    let uploadDocBusy = false;
    $("#uploadDocForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (uploadDocBusy) return;
      const empId = state.activeEmployeeData?.employee?.id;
      if (!empId) return;
      const chosenFile = $("#docFile").files[0] || state.cachedUploadFiles.get(empId);
      if (!chosenFile) {
        toast("Berkas surat wajib dipilih.", true);
        return;
      }
      const fd = new FormData();
      fd.append("title", $("#docTitle").value.trim());
      fd.append("nomor_surat", $("#docNomor").value.trim());
      fd.append("tanggal_surat", $("#docTanggal").value);
      fd.append("category_id", $("#docCategory").value);
      fd.append("new_category_name", $("#docNewCategory").value.trim());
      fd.append("file", chosenFile, chosenFile.name);

      uploadDocBusy = true;
      const upBtn = $("#uploadDocForm button[type='submit']");
      if (upBtn) upBtn.disabled = true;
      try {
        await api(`/api/employees/${empId}/documents`, { method: "POST", body: fd });
        clearDraft(`upload_emp_${empId}`);
        state.cachedUploadFiles.delete(empId);
        closeModal("uploadDocModal");
        toast("Surat diunggah.");
        await Promise.all([loadOrgTree(), loadCategories()]);
        await openEmployeeDRH(empId, true);
      } catch (err) { toast(err.message, true); }
      finally {
        uploadDocBusy = false;
        if (upBtn) upBtn.disabled = false;
      }
    });

    $("#prevMoveBtn")?.addEventListener("click", async () => {
      const doc = state.activePreviewDoc;
      if (!doc) return;
      if (doc.employee_id == null) {
        closeModal("previewModal");
        openAssignOwnerModal(doc);
        return;
      }
      const ok = await showConfirm({
        title: "Hapus dari Profil",
        message: `Anda yakin ingin menghapus surat "${doc.title}" dari profil? Surat akan dikembalikan ke folder Arsip Umum.`,
        confirmText: "Ya, Kembalikan",
        danger: false,
      });
      if (!ok) return;
      try {
        await api(`/api/documents/${doc.id}/unassign`, { method: "PATCH" });
        closeModal("previewModal");
        toast("Surat dikembalikan ke Arsip Umum.");
        await Promise.all([loadOrgTree(), loadCategories(), loadUnassignedDocs()]);
        if (state.activeEmployeeData) {
          await openEmployeeDRH(state.activeEmployeeData.employee.id, true);
        }
      } catch (err) { toast(err.message, true); }
    });

    $("#prevDeleteBtn")?.addEventListener("click", async () => {
      const doc = state.activePreviewDoc;
      if (!doc) return;
      const ok = await showConfirm({
        title: "Hapus Surat",
        message: `Anda yakin ingin menghapus surat "${doc.title}"?`,
        confirmText: "Ya, Hapus",
        danger: true,
      });
      if (!ok) return;
      closeModal("previewModal");
      deleteWithUndo({
        label: `Surat "${doc.title}" dihapus.`,
        onCommit: async () => {
          await api(`/api/documents/${doc.id}`, { method: "DELETE" });
          await Promise.all([loadOrgTree(), loadCategories(), loadUnassignedDocs()]);
          if (state.activeEmployeeData) {
            await openEmployeeDRH(state.activeEmployeeData.employee.id, true);
          }
        },
      });
    });

    // Category CRUD
    $("#btnAddCategory")?.addEventListener("click", () => openCategoryForm());
    $("#categoryForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = $("#catId").value;
      const payload = { name: $("#catName").value.trim(), color: $("#catColor").value };
      try {
        await api(id ? `/api/categories/${id}` : "/api/categories", {
          method: id ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!id) clearDraft("cat_new");
        closeModal("categoryModal");
        toast(id ? "Kategori diperbarui." : "Kategori ditambahkan.");
        await loadCategories();
      } catch (err) { toast(err.message, true); }
    });

    // User CRUD (Admin)
    $("#btnAddUser")?.addEventListener("click", () => openUserForm());
    $("#userForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = $("#usrId").value;
      const payload = {
        full_name: $("#usrFullName").value.trim(),
        username: $("#usrUsername").value.trim(),
        role: $("#usrRole").value,
        linked_employee_id: $("#usrRole").value === "super_admin" ? null : ($("#usrLinkedEmp").value || null),
      };
      try {
        const res = await api(id ? `/api/users/${id}` : "/api/users", {
          method: id ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!id) clearDraft("user_new");
        closeModal("userModal");
        await loadUsers();
        if (!id && res.temp_password) {
          showTempPasswordModal("Akun Baru Dibuat", res.username, res.temp_password);
        } else {
          toast("Akun diperbarui.");
        }
      } catch (err) { toast(err.message, true); }
    });

    $("#btnCopyTempPass")?.addEventListener("click", async () => {
      const val = $("#tempPassValue").textContent.trim();
      try {
        await navigator.clipboard.writeText(val);
        toast("Password disalin.");
      } catch (_) {
        toast("Salin password secara manual.");
      }
    });

    // Self-service Akun Saya
    $("#drawerUserBox")?.addEventListener("click", () => {
      closeDrawer();
      openMyAccountModal();
    });
    $("#myAccountForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const newPw = $("#myNewPassword").value;
      const confirmPw = $("#myConfirmNewPassword") ? $("#myConfirmNewPassword").value : newPw;
      if (newPw && newPw !== confirmPw) {
        toast("Konfirmasi password baru tidak cocok.", true);
        return;
      }
      try {
        const res = await api("/api/me/account", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            full_name: $("#myFullName").value.trim(),
            username: $("#myUsername").value.trim(),
            new_password: newPw,
            current_password: $("#myCurrentPassword").value,
          }),
        });
        state.user = res.user;
        $("#userFullName").textContent = res.user.full_name;
        updateProfileStatusBanner();
        closeModal("myAccountModal");
        toast("Akun berhasil diperbarui.");
      } catch (err) { toast(err.message, true); }
    });

    // Logs filters, reset archive, & pagination
    $("#logSearchInput")?.addEventListener("input", () => {
      clearTimeout(state.logSearchTimer);
      state.logSearchTimer = setTimeout(() => loadLogs(true), 200);
    });
    $("#logCategoryFilter")?.addEventListener("change", () => loadLogs(true));
    $("#logDateFilter")?.addEventListener("change", () => loadLogs(true));
    $("#btnRefreshLogs")?.addEventListener("click", () => loadLogs(false));
    $("#btnLogArchives")?.addEventListener("click", openLogArchivesModal);
    $("#btnResetLogs")?.addEventListener("click", async () => {
      const ok = await showConfirm({
        title: "Reset Log Aktivitas?",
        message: "Seluruh log aktivitas saat ini akan disimpan ke file arsip .csv lalu tampilan log dibersihkan.",
        confirmText: "Ya, Reset & Arsipkan",
        danger: true,
      });
      if (!ok) return;
      try {
        const res = await api("/api/logs/reset", { method: "POST" });
        state.logPage = 1;
        toast(`Log direset & diarsipkan (${res.archive?.filename || "CSV"}).`);
        await loadLogs(true);
      } catch (err) { toast(err.message, true); }
    });
    $("#btnResetLogFilters")?.addEventListener("click", () => {
      $("#logSearchInput").value = "";
      $("#logCategoryFilter").value = "all";
      $("#logDateFilter").value = "";
      loadLogs(true);
    });

    // Left Navigation Drawer
    $("#btnSidebarToggle")?.addEventListener("click", openDrawer);
    $("#btnToggleSettingsMenu")?.addEventListener("click", () => {
      const menu = $("#drawerSettingsMenu");
      const btn = $("#btnToggleSettingsMenu");
      const willOpen = !menu.classList.contains("open");
      menu.classList.toggle("open", willOpen);
      menu.setAttribute("aria-hidden", String(!willOpen));
      btn.setAttribute("aria-expanded", String(willOpen));
    });
    $("#btnCloseDrawer")?.addEventListener("click", closeDrawer);
    $("#navDrawerBackdrop")?.addEventListener("click", closeDrawer);

    $$("[data-drawer-tab]").forEach(btn => {
      btn.addEventListener("click", () => {
        switchTab(btn.dataset.drawerTab);
        closeDrawer();
      });
    });
    $("#drawerMyAccountBtn")?.addEventListener("click", () => {
      closeDrawer();
      openMyAccountModal();
    });
    $("#drawerThemeSettingsBtn")?.addEventListener("click", () => {
      closeDrawer();
      syncThemeSettingsUI();
      openModal("themeSettingsModal");
    });
    $$("[data-ui-style-pick]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (window.LiquidGlassTheme) window.LiquidGlassTheme.setStyle(btn.dataset.uiStylePick, true);
        syncThemeSettingsUI();
      });
    });
    $("#lgOpacityRange")?.addEventListener("input", (e) => {
      const val = e.target.value;
      if (window.LiquidGlassTheme) window.LiquidGlassTheme.setOpacity(val);
      if ($("#lgOpacityValue")) $("#lgOpacityValue").textContent = `${val}%`;
    });
    $("#btnResetThemeSettings")?.addEventListener("click", () => {
      if (window.LiquidGlassTheme) window.LiquidGlassTheme.reset();
      applyTheme("light", true);
      syncThemeSettingsUI();
      toast("Tema dikembalikan ke default.");
    });
    $("#btnOpen2FAFromAccount")?.addEventListener("click", () => {
      closeModal("myAccountModal");
      update2FAIndicator();
      openModal("twofaModal");
    });
    $("#drawerLogoutBtn")?.addEventListener("click", requestLogout);

    // Berkas Tanpa Pemilik (Upload, Draft Cache, Search, Assign)
    function updateOrphanFileChip() {
      const f = $("#orphanFile").files[0] || state.cachedOrphanFile;
      const chip = $("#orphanFileDraftChip");
      if (f) {
        $("#orphanFileDraftName").textContent = `Berkas siap: ${f.name}`;
        chip.classList.remove("hidden");
      } else {
        chip.classList.add("hidden");
      }
    }

    function persistOrphanDraft() {
      saveDraft("orphan_upload", {
        title: $("#orphanTitle").value,
        nomor_surat: $("#orphanNomor").value,
        tanggal_surat: $("#orphanTanggal").value,
      });
    }

    ["orphanTitle", "orphanNomor", "orphanTanggal"].forEach((fid) => {
      $(`#${fid}`).addEventListener("input", persistOrphanDraft);
      $(`#${fid}`).addEventListener("change", persistOrphanDraft);
    });

    $("#orphanFile")?.addEventListener("change", () => {
      const f = $("#orphanFile").files[0];
      if (f) state.cachedOrphanFile = f;
      updateOrphanFileChip();
      if (f) autoScanDocumentMeta(f, $("#orphanNomor"), $("#orphanTanggal"), persistOrphanDraft);
    });

    $("#btnPreviewOrphanDraftDoc")?.addEventListener("click", () => {
      const f = $("#orphanFile").files[0] || state.cachedOrphanFile;
      if (!f) return;
      const blobUrl = URL.createObjectURL(f);
      window.open(blobUrl, "_blank", "noopener,noreferrer");
    });

    $("#btnRemoveOrphanCachedFile")?.addEventListener("click", () => {
      state.cachedOrphanFile = null;
      $("#orphanFile").value = "";
      updateOrphanFileChip();
      $("#orphanFile").click();
    });

    $("#btnClearOrphanDraft")?.addEventListener("click", () => {
      clearDraft("orphan_upload");
      state.cachedOrphanFile = null;
      $("#orphanTitle").value = "";
      $("#orphanNomor").value = "";
      $("#orphanTanggal").value = new Date().toISOString().slice(0, 10);
      $("#orphanFile").value = "";
      $("#orphanDraftBar").classList.add("hidden");
      updateOrphanFileChip();
      toast("Draft dibersihkan.");
    });

    $("#btnUploadOrphanDoc")?.addEventListener("click", () => {
      const draft = loadDraft("orphan_upload");
      $("#orphanTitle").value = draft?.title || "";
      $("#orphanNomor").value = draft?.nomor_surat || "";
      $("#orphanTanggal").value = draft?.tanggal_surat || "";
      $("#orphanFile").value = "";
      updateOrphanFileChip();
      $("#orphanDraftBar").classList.toggle("hidden", !(draft || state.cachedOrphanFile));
      openModal("uploadOrphanModal");
    });

    let uploadOrphanBusy = false;
    $("#uploadOrphanForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (uploadOrphanBusy) return;
      const chosenFile = $("#orphanFile").files[0] || state.cachedOrphanFile;
      if (!chosenFile) {
        toast("Berkas surat wajib dipilih.", true);
        return;
      }
      const fd = new FormData();
      fd.append("title", $("#orphanTitle").value.trim());
      fd.append("nomor_surat", $("#orphanNomor").value.trim());
      fd.append("tanggal_surat", $("#orphanTanggal").value);
      fd.append("file", chosenFile, chosenFile.name);
      uploadOrphanBusy = true;
      const upBtn = $("#uploadOrphanForm button[type='submit']");
      if (upBtn) upBtn.disabled = true;
      try {
        await api("/api/unassigned-documents", { method: "POST", body: fd });
        clearDraft("orphan_upload");
        state.cachedOrphanFile = null;
        closeModal("uploadOrphanModal");
        toast("Berkas diunggah ke Lain-lain.");
        await Promise.all([loadUnassignedDocs(), loadCategories()]);
      } catch (err) { toast(err.message, true); }
      finally {
        uploadOrphanBusy = false;
        if (upBtn) upBtn.disabled = false;
      }
    });

    $("#orphanSearchInput")?.addEventListener("input", () => {
      clearTimeout(state.orphanSearchTimer);
      state.orphanSearchTimer = setTimeout(() => loadUnassignedDocs(true), 180);
    });
    $("#orphanDateFilter")?.addEventListener("change", () => loadUnassignedDocs(true));
    $("#btnResetOrphanFilters")?.addEventListener("click", () => {
      $("#orphanSearchInput").value = "";
      $("#orphanDateFilter").value = "";
      loadUnassignedDocs(true);
    });

    $("#assignOwnerForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const docId = Number($("#assignDocId").value);
      const empId = $("#assignEmpSelect").value;
      const catId = $("#assignCatSelect").value;
      if (!empId) {
        toast("Pilih pegawai pemilik terlebih dahulu.", true);
        return;
      }
      try {
        const res = await api(`/api/documents/${docId}/assign`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ employee_id: Number(empId), category_id: Number(catId) }),
        });
        closeModal("assignOwnerModal");
        toast(`Berkas ditautkan ke ${res.employee_nama} (${res.category_name}).`);
        await Promise.all([loadOrgTree(), loadCategories(), loadUnassignedDocs()]);
      } catch (err) { toast(err.message, true); }
    });


    // Self-Onboarding DRH (Pop-up Lengkapi Data Diri Pegawai Baru)
    $("#btnOpenOnboardingFromBanner")?.addEventListener("click", openOnboardingModal);

    function persistOnbDraft() {
      if (!state.user) return;
      saveDraft(`onb_user_${state.user.id}`, {
        nama: $("#onbNama").value,
        nip: $("#onbNip").value,
        pangkat_golongan: $("#onbPangkat").value,
        jabatan: $("#onbJabatan").value,
        upt: $("#onbUpt").value,
        tmt_cpns: $("#onbTmtCpns").value,
        division_id: $("#onbDivision").value,
      });
    }

    ["onbNama", "onbNip", "onbPangkat", "onbJabatan", "onbUpt", "onbTmtCpns", "onbDivision"].forEach((fid) => {
      $(`#${fid}`).addEventListener("input", persistOnbDraft);
      $(`#${fid}`).addEventListener("change", persistOnbDraft);
    });

    $("#onbTmtCpns")?.addEventListener("input", (e) => {
      $("#onbMasaKerjaPreview").textContent = calcMasaKerjaClient(e.target.value);
    });

    $("#btnClearOnbDraft")?.addEventListener("click", () => {
      if (state.user) clearDraft(`onb_user_${state.user.id}`);
      state.onbOriginalPhotoFile = null;
      state.onbCroppedPhotoBlob = null;
      state.onbCropImg = null;
      openOnboardingModal();
      toast("Draft dibersihkan.");
    });

    $("#btnOnbChoosePhoto")?.addEventListener("click", () => $("#onbPhotoInput").click());
    $("#btnOnbRecropPhoto")?.addEventListener("click", () => {
      if (!state.onbCropImg) return;
      state.cropTarget = "onboarding";
      state.cropImg = state.onbCropImg;
      openModal("cropModal");
      drawCropCanvas();
    });

    $("#onbPhotoInput")?.addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      state.cropTarget = "onboarding";
      state.onbOriginalPhotoFile = file;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          state.onbCropImg = img;
          openCropModalWithImage(img);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });

    $("#onboardingForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = $("#onbError");
      errBox.classList.add("hidden");
      const btn = $("#btnSubmitOnboarding");
      btn.disabled = true;

      const fd = new FormData();
      fd.append("nama", $("#onbNama").value.trim());
      fd.append("nip", $("#onbNip").value.trim());
      fd.append("pangkat_golongan", $("#onbPangkat").value.trim());
      fd.append("jabatan", $("#onbJabatan").value.trim());
      fd.append("upt", $("#onbUpt").value.trim());
      fd.append("tmt_cpns", $("#onbTmtCpns").value);
      fd.append("division_id", $("#onbDivision").value);

      if (state.onbOriginalPhotoFile) {
        fd.append("photo_original", state.onbOriginalPhotoFile, state.onbOriginalPhotoFile.name);
      }
      if (state.onbCroppedPhotoBlob) {
        fd.append("photo_cropped", state.onbCroppedPhotoBlob, "avatar.jpg");
      }

      try {
        const res = await api("/api/me/onboarding-profile", { method: "POST", body: fd });
        if (state.user) clearDraft(`onb_user_${state.user.id}`);
        state.onbOriginalPhotoFile = null;
        state.onbCroppedPhotoBlob = null;
        state.onbCropImg = null;
        state.user = res.user;
        $("#userFullName").textContent = res.user.full_name;
        updateProfileStatusBanner();
        closeModal("onboardingModal");
        toast("Data diri tersimpan dan masuk ke struktur organisasi.");
        await Promise.all([loadOrgTree(), loadUnassignedDocs()]);
        if (res.employee_id) {
          switchTab("struktur");
          await openEmployeeDRH(res.employee_id);
        }
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
        toast(err.message, true);
      } finally {
        btn.disabled = false;
      }
    });

    // Night Mode toggles (Topbar, Drawer, and Login Page)
    $("#btnThemeToggle")?.addEventListener("click", (e) => toggleTheme(e));
    $("#btnLoginThemeToggle")?.addEventListener("click", (e) => toggleTheme(e));
    $("#drawerThemeBtn")?.addEventListener("click", (e) => {
      toggleTheme(e);
    });

    // Draft persistence for new Employee, Division, Category, User modals
    function persistEmpDraft() {
      if ($("#empId").value) return;
      saveDraft("emp_new", {
        nama: $("#empNama").value,
        nip: $("#empNip").value,
        pangkat_golongan: $("#empPangkat").value,
        jabatan: $("#empJabatan").value,
        upt: $("#empUpt").value,
        tmt_cpns: $("#empTmtCpns").value,
        division_id: $("#empDivision").value,
        sort_order: $("#empSortOrder").value,
      });
    }
    ["empNama", "empNip", "empPangkat", "empJabatan", "empUpt", "empTmtCpns", "empDivision", "empSortOrder"].forEach((fid) => {
      $(`#${fid}`).addEventListener("input", persistEmpDraft);
      $(`#${fid}`).addEventListener("change", persistEmpDraft);
    });
    $("#btnClearEmpDraft")?.addEventListener("click", () => {
      clearDraft("emp_new");
      openEmployeeForm(null);
      toast("Draft dibersihkan.");
    });

    ["divName", "divLevel", "divOrder"].forEach((fid) => {
      $(`#${fid}`).addEventListener("input", () => {
        if ($("#divId").value) return;
        saveDraft("div_new", {
          name: $("#divName").value,
          level: $("#divLevel").value,
          sort_order: $("#divOrder").value,
          accent_color: $("#divColor").value,
        });
      });
    });

    $("#catName")?.addEventListener("input", () => {
      if ($("#catId").value) return;
      saveDraft("cat_new", { name: $("#catName").value, color: $("#catColor").value });
    });

    function persistUserDraft() {
      if ($("#usrId").value) return;
      saveDraft("user_new", {
        full_name: $("#usrFullName").value,
        username: $("#usrUsername").value,
        role: $("#usrRole").value,
        linked_employee_id: $("#usrLinkedEmp").value,
      });
    }
    $("#usrFullName")?.addEventListener("input", () => {
      persistUserDraft();
      clearTimeout(state.matchPreviewTimer);
      state.matchPreviewTimer = setTimeout(refreshUserMatchPreview, 220);
    });
    $("#usrUsername")?.addEventListener("input", persistUserDraft);
    $("#usrRole")?.addEventListener("change", () => {
      persistUserDraft();
      refreshUserMatchPreview();
    });
    $("#usrLinkedEmp")?.addEventListener("change", () => {
      persistUserDraft();
      refreshUserMatchPreview();
    });
  }


  // ---- ISO Server Clock (WIB UTC+7 / WIT UTC+9) ----
  let serverTimeOffsetMs = 0;
  async function syncServerClock() {
    try {
      const t0 = Date.now();
      const res = await fetch("/api/server-time");
      if (!res.ok) return;
      const data = await res.json();
      const t1 = Date.now();
      if (typeof data.epoch_ms === "number") {
        serverTimeOffsetMs = data.epoch_ms - Math.round((t0 + t1) / 2);
      }
    } catch (_) {}
  }

  function formatZoneHMS(utcMs, offsetHours) {
    const d = new Date(utcMs + offsetHours * 3600000);
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    const ss = String(d.getUTCSeconds()).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  }

  function tickServerClock() {
    const wibEl = $("#clockWib");
    const witEl = $("#clockWit");
    if (!wibEl || !witEl) return;
    const nowUtcMs = Date.now() + serverTimeOffsetMs;
    wibEl.textContent = `${formatZoneHMS(nowUtcMs, 7)} WIB`;
    witEl.textContent = `${formatZoneHMS(nowUtcMs, 9)} WIT`;
  }

  function initServerClock() {
    syncServerClock().then(tickServerClock);
    tickServerClock();
    setInterval(tickServerClock, 1000);
    setInterval(syncServerClock, 300000);
  }

  async function boot() {
    initTheme();
    initServerClock();
    bindEvents();
    try {
      const me = await api("/api/me");
      if (me.authenticated && me.user) {
        await enterApp(me.user);
      } else if (me.code === "session_replaced" || me.code === "tab_replaced" || me.code === "server_restarted") {
        handleSessionReplaced(me.error);
      } else {
        showLogin();
      }
    } catch (_) {
      showLogin();
    }
  }

  boot();
})();
