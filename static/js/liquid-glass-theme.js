/* =====================================================================
   LIQUID GLASS & COLOR PALETTE CONTROLLER (STANDALONE)
   API:
     LiquidGlassTheme.init()
     LiquidGlassTheme.setMode("light" | "dark", animate?)
     LiquidGlassTheme.toggleMode()
     LiquidGlassTheme.setStyle("default" | "liquid_glass", animate?)
     LiquidGlassTheme.setOpacity(1..90)
     LiquidGlassTheme.setPalette("default" | "deep_navy" | ..., animate?)
     LiquidGlassTheme.reset()
     LiquidGlassTheme.getState()
   ===================================================================== */

(function (global) {
  const KEYS = {
    mode: "lg_kit_theme_mode",
    style: "lg_kit_ui_style",
    opacity: "lg_kit_lg_opacity",
    palette: "lg_kit_palette"
  };

  let transitionTimer = null;

  function triggerSmoothTransition(applyFn, animate = true) {
    const root = document.documentElement;
    if (!animate) {
      applyFn(root);
      return;
    }
    root.classList.add("ui-style-transitioning");
    requestAnimationFrame(() => {
      requestAnimationFrame(() => applyFn(root));
    });
    if (transitionTimer) clearTimeout(transitionTimer);
    transitionTimer = setTimeout(() => {
      root.classList.remove("ui-style-transitioning");
    }, 650);
  }

  function applyOpacityVars(val) {
    const parsed = Number(val);
    const op = Math.max(1, Math.min(90, Number.isFinite(parsed) ? Math.round(parsed) : 35));
    const realAlpha = Math.max(0.01, Math.min(0.88, (op / 100) * 0.85)).toFixed(3);
    const inputAlpha = Math.max(0.01, Math.min(0.75, (op / 100) * 0.60)).toFixed(3);
    const pastAlpha = Math.max(0.03, Math.min(0.55, (op / 100) * 0.42 + 0.03)).toFixed(3);
    const blurPx = Math.round(4 + (op / 90) * 16);

    const root = document.documentElement;
    root.style.setProperty("--lg-alpha", realAlpha);
    root.style.setProperty("--lg-input-alpha", inputAlpha);
    root.style.setProperty("--lg-past-alpha", pastAlpha);
    root.style.setProperty("--lg-blur", `${blurPx}px`);
    return op;
  }

  const LiquidGlassTheme = {
    init() {
      const mode = localStorage.getItem(KEYS.mode) || "light";
      const style = localStorage.getItem(KEYS.style) || "liquid_glass";
      const op = localStorage.getItem(KEYS.opacity) || 35;
      const pal = localStorage.getItem(KEYS.palette) || "deep_navy";

      this.setMode(mode, false);
      this.setOpacity(op);
      this.setPalette(pal, false);
      this.setStyle(style, false);
    },

    setMode(mode, animate = true) {
      const m = mode === "dark" ? "dark" : "light";
      localStorage.setItem(KEYS.mode, m);
      triggerSmoothTransition((root) => root.setAttribute("data-theme", m), animate);
      return m;
    },

    toggleMode() {
      const cur = document.documentElement.getAttribute("data-theme") || "light";
      return this.setMode(cur === "light" ? "dark" : "light", true);
    },

    setStyle(style, animate = true) {
      const s = style === "liquid_glass" ? "liquid_glass" : "default";
      localStorage.setItem(KEYS.style, s);
      triggerSmoothTransition((root) => root.setAttribute("data-ui-style", s), animate);
      return s;
    },

    setOpacity(val) {
      const op = applyOpacityVars(val);
      localStorage.setItem(KEYS.opacity, String(op));
      return op;
    },

    setPalette(palette, animate = true) {
      const p = palette || "default";
      localStorage.setItem(KEYS.palette, p);
      triggerSmoothTransition((root) => {
        if (p === "default") root.removeAttribute("data-palette");
        else root.setAttribute("data-palette", p);
      }, animate);
      return p;
    },

    reset() {
      this.setMode("light", true);
      this.setStyle("default", true);
      this.setOpacity(35);
      this.setPalette("default", true);
    },

    getState() {
      const r = document.documentElement;
      return {
        mode: r.getAttribute("data-theme") || "light",
        style: r.getAttribute("data-ui-style") || "default",
        opacity: Number(localStorage.getItem(KEYS.opacity) || 35),
        palette: r.getAttribute("data-palette") || "default"
      };
    }
  };

  global.LiquidGlassTheme = LiquidGlassTheme;
})(window);
