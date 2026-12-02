KeepZotero9 = {
  id: null,
  version: null,
  rootURI: null,
  initialized: false,

  PREF_BRANCH: "extensions.keepzotero9.",
  LEGACY_PREF_BRANCH: "extensions.keepzotero.",
  PREF_DEFAULTS: Object.freeze({
    cb_minimize_on_button: true,
    cb_check_exit: true,
    cb_enable_ctrl_w: true,
    cb_enable_alt_f4: true,
    cb_enable_ctrl_q: true,
  }),

  _windowControllers: new Map(),
  _quitObserver: null,
  _quitting: false,
  _confirming: false,
  _allowExitUntil: 0,
  _allowExitWindowMs: 5000,
  _l10n: null,
  _strings: null,

  async init({ id, version, rootURI }) {
    if (this.initialized) return;

    this.id = id;
    this.version = version;
    this.rootURI = rootURI;
    await this.migrateLegacyPreferences();
    await this.loadStrings();
    this.initialized = true;
  },

  shutdown() {
    this._l10n = null;
    this._strings = null;
    this._quitting = false;
    this._confirming = false;
    this._allowExitUntil = 0;
    this.id = null;
    this.version = null;
    this.rootURI = null;
    this.initialized = false;
  },

  log(message) {
    Zotero.debug(`KeepZotero 9: ${message}`);
  },

  logError(error) {
    Zotero.logError(error);
  },

  getPref(name) {
    try {
      const value = Zotero.Prefs.get(`${this.PREF_BRANCH}${name}`, true);
      return value === undefined ? this.PREF_DEFAULTS[name] : Boolean(value);
    }
    catch (error) {
      this.logError(error);
      return this.PREF_DEFAULTS[name];
    }
  },

  async migrateLegacyPreferences() {
    let legacyAddon;
    try {
      const { AddonManager } = ChromeUtils.importESModule(
        "resource://gre/modules/AddonManager.sys.mjs",
      );
      legacyAddon = await AddonManager.getAddonByID("keepzotero@yhmtsai");
    }
    catch (error) {
      this.logError(error);
      return;
    }

    // KeepZotero 0.0.x (Zotero 6) used some of these names with different
    // semantics. Only migrate from the bootstrapped Zotero 7 generation.
    if (!legacyAddon || Zotero.Utilities.semverCompare(legacyAddon.version, "0.1.0") < 0) {
      return;
    }

    for (const name of Object.keys(this.PREF_DEFAULTS)) {
      const current = `${this.PREF_BRANCH}${name}`;
      const legacy = `${this.LEGACY_PREF_BRANCH}${name}`;
      try {
        if (!Services.prefs.prefHasUserValue(current) && Services.prefs.prefHasUserValue(legacy)) {
          Services.prefs.setBoolPref(current, Services.prefs.getBoolPref(legacy));
          this.log(`Migrated legacy preference ${name}`);
        }
      }
      catch (error) {
        this.logError(error);
      }
    }
  },

  async loadStrings() {
    const fallback = Zotero.isMac ? {
      title: "Quit Zotero?",
      message: "Do you really want to quit Zotero?",
      exitButton: "Quit Zotero",
    } : {
      title: "Exit Zotero?",
      message: "Do you really want to exit Zotero?",
      exitButton: "Exit Zotero",
    };

    try {
      this._l10n = new Localization(["keepzotero9.ftl"]);
      const [title, message, exitButton] = await this._l10n.formatValues([
        { id: "keepzotero9-exit-title" },
        { id: "keepzotero9-exit-message" },
        { id: "keepzotero9-exit-button" },
      ]);
      this._strings = {
        title: title || fallback.title,
        message: message || fallback.message,
        exitButton: exitButton || fallback.exitButton,
      };
    }
    catch (error) {
      this.logError(error);
      this._strings = fallback;
    }
  },

  addToWindow(window) {
    if (!window?.ZoteroPane || this._windowControllers.has(window)) return;

    const controller = {
      lastTitlebarMinimizeAt: 0,
      keydown: (event) => this.handleKeydown(window, event),
      titlebar: (event) => this.handleTitlebarClose(window, event, controller),
      close: (event) => this.handleWindowClose(window, event),
    };

    window.addEventListener("keydown", controller.keydown, true);
    window.addEventListener("click", controller.titlebar, true);
    window.addEventListener("command", controller.titlebar, true);
    window.addEventListener("close", controller.close, true);
    window.addEventListener("DOMWindowClose", controller.close, true);
    this._windowControllers.set(window, controller);
    this.log("Installed main-window listeners");
  },

  addToAllWindows() {
    for (const window of Zotero.getMainWindows()) {
      this.addToWindow(window);
    }
  },

  removeFromWindow(window) {
    const controller = this._windowControllers.get(window);
    if (!controller) return;

    window.removeEventListener("keydown", controller.keydown, true);
    window.removeEventListener("click", controller.titlebar, true);
    window.removeEventListener("command", controller.titlebar, true);
    window.removeEventListener("close", controller.close, true);
    window.removeEventListener("DOMWindowClose", controller.close, true);
    this._windowControllers.delete(window);
    this.log("Removed main-window listeners");
  },

  removeFromAllWindows() {
    for (const window of Array.from(this._windowControllers.keys())) {
      this.removeFromWindow(window);
    }
  },

  handleKeydown(window, event) {
    if (event.defaultPrevented) return;

    const key = String(event.key || "").toLowerCase();
    const code = String(event.code || "").toLowerCase();
    const primaryOnly = Zotero.isMac
      ? event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
      : event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
    const altOnly = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

    let shouldMinimize =
      this.getPref("cb_enable_ctrl_w") && primaryOnly && key === "w";

    if (!Zotero.isMac) {
      shouldMinimize ||=
        this.getPref("cb_enable_alt_f4") && altOnly && (key === "f4" || code === "f4");
      shouldMinimize ||=
        this.getPref("cb_enable_ctrl_q") && primaryOnly && key === "q";
    }

    if (!shouldMinimize) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    this.minimize(window, "shortcut");
  },

  handleTitlebarClose(window, event, controller) {
    if (!this.getPref("cb_minimize_on_button")) return;
    if (event.type === "click" && event.button !== 0) return;

    const target = event.composedPath?.()[0] || event.target;
    if (!target?.classList?.contains("titlebar-button") ||
        !target.classList.contains("titlebar-close")) {
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();

    const now = Date.now();
    if (now - controller.lastTitlebarMinimizeAt < 100) return;
    controller.lastTitlebarMinimizeAt = now;
    this.minimize(window, "title-bar close button");
  },

  handleWindowClose(window, event) {
    if (this._quitting || !this.getPref("cb_check_exit") || this.exitIsTemporarilyAllowed()) {
      return;
    }

    if (this.confirmExit(window)) {
      this.allowExitTemporarily();
      return;
    }

    // The XUL/chrome close event is cancellable. Do not stop propagation: Zotero
    // and other plugins must still be able to run their own close listeners.
    event.preventDefault();
  },

  minimize(window, source) {
    try {
      window.minimize();
      this.log(`Minimized from ${source}`);
    }
    catch (error) {
      this.logError(error);
    }
  },

  addQuitObservers() {
    if (this._quitObserver) return;

    this._quitObserver = {
      observe: (subject, topic, data) => {
        if (topic === "quit-application-granted") {
          this._quitting = true;
          return;
        }
        if (topic === "quit-application-requested") {
          this.handleQuitRequest(subject, data);
        }
      },
    };

    Services.obs.addObserver(this._quitObserver, "quit-application-requested");
    Services.obs.addObserver(this._quitObserver, "quit-application-granted");
  },

  removeQuitObservers() {
    if (!this._quitObserver) return;

    Services.obs.removeObserver(this._quitObserver, "quit-application-requested");
    Services.obs.removeObserver(this._quitObserver, "quit-application-granted");
    this._quitObserver = null;
  },

  handleQuitRequest(subject, _data) {
    if (this._quitting || !this.getPref("cb_check_exit") || this.exitIsTemporarilyAllowed()) {
      return;
    }

    const confirmed = this.confirmExit(Zotero.getMainWindow?.() || null);
    if (confirmed) {
      this.allowExitTemporarily();
      return;
    }

    try {
      subject.QueryInterface(Ci.nsISupportsPRBool).data = true;
    }
    catch (error) {
      try {
        subject.data = true;
      }
      catch (fallbackError) {
        this.logError(fallbackError);
      }
    }
  },

  confirmExit(parentWindow) {
    if (this._confirming) return false;
    this._confirming = true;

    try {
      const strings = this._strings || {
        title: "Exit Zotero?",
        message: "Do you really want to exit Zotero?",
        exitButton: "Exit Zotero",
      };
      const prompt = Services.prompt;
      const flags =
        prompt.BUTTON_POS_0 * prompt.BUTTON_TITLE_IS_STRING +
        prompt.BUTTON_POS_1 * prompt.BUTTON_TITLE_CANCEL +
        prompt.BUTTON_POS_1_DEFAULT;
      const parent = parentWindow && !parentWindow.closed ? parentWindow : null;

      return prompt.confirmEx(
        parent,
        strings.title,
        strings.message,
        flags,
        strings.exitButton,
        null,
        null,
        null,
        {},
      ) === 0;
    }
    catch (error) {
      // Failing closed is safer than losing an active Zotero session.
      this.logError(error);
      return false;
    }
    finally {
      this._confirming = false;
    }
  },

  allowExitTemporarily() {
    this._allowExitUntil = Date.now() + this._allowExitWindowMs;
  },

  exitIsTemporarilyAllowed() {
    return Date.now() <= this._allowExitUntil;
  },
};
