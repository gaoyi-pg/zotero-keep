import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const PROJECT_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PLUGIN_SOURCE = readFileSync(resolve(PROJECT_ROOT, "keepzotero.js"), "utf8");

export class FakeEventTarget {
  constructor() {
    this.listeners = new Map();
  }

  addEventListener(type, callback, capture = false) {
    const listeners = this.listeners.get(type) || [];
    if (!listeners.some((entry) => entry.callback === callback && entry.capture === Boolean(capture))) {
      listeners.push({ callback, capture: Boolean(capture) });
      this.listeners.set(type, listeners);
    }
  }

  removeEventListener(type, callback, capture = false) {
    const listeners = this.listeners.get(type) || [];
    this.listeners.set(
      type,
      listeners.filter((entry) =>
        entry.callback !== callback || entry.capture !== Boolean(capture)),
    );
  }

  listenerCount(type, capture = true) {
    return (this.listeners.get(type) || [])
      .filter((entry) => entry.capture === Boolean(capture)).length;
  }

  dispatch(type, event = createEvent()) {
    event.type = type;
    event.currentTarget = this;
    for (const { callback } of [...(this.listeners.get(type) || [])]) {
      callback.call(this, event);
      if (event.immediatePropagationStopped) break;
    }
    return !event.defaultPrevented;
  }
}

export class FakeWindow extends FakeEventTarget {
  constructor() {
    super();
    this.ZoteroPane = {};
    this.closed = false;
    this.minimizeCalls = 0;
  }

  minimize() {
    this.minimizeCalls++;
  }
}

export class FakeElement {
  constructor(classes = []) {
    const classSet = new Set(classes);
    this.classList = {
      contains: (name) => classSet.has(name),
    };
  }
}

export function createEvent(properties = {}) {
  const event = {
    type: "",
    key: "",
    code: "",
    button: 0,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    defaultPrevented: false,
    propagationStopped: false,
    immediatePropagationStopped: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.propagationStopped = true;
    },
    stopImmediatePropagation() {
      this.immediatePropagationStopped = true;
      this.propagationStopped = true;
    },
    ...properties,
  };
  if (!event.composedPath) {
    event.composedPath = () => event.target ? [event.target] : [];
  }
  return event;
}

function createObserverService() {
  const topics = new Map();
  return {
    addObserver(observer, topic) {
      if (!topics.has(topic)) topics.set(topic, new Set());
      topics.get(topic).add(observer);
    },
    removeObserver(observer, topic) {
      topics.get(topic)?.delete(observer);
    },
    notify(topic, subject = {}, data = null) {
      for (const observer of [...(topics.get(topic) || [])]) {
        observer.observe(subject, topic, data);
      }
    },
    count(topic) {
      return topics.get(topic)?.size || 0;
    },
  };
}

export function createHarness({
  isMac = false,
  prefs = {},
  legacyPrefs = {},
  legacyAddonVersion = null,
  promptResults = [],
  windows = [],
} = {}) {
  const prefValues = new Map(Object.entries(prefs));
  const userPrefs = new Map(Object.entries(legacyPrefs));
  const promptQueue = [...promptResults];
  const promptCalls = [];
  const debugLogs = [];
  const errors = [];
  const obs = createObserverService();

  const Services = {
    prefs: {
      prefHasUserValue: (name) => userPrefs.has(name),
      getBoolPref: (name) => Boolean(userPrefs.get(name)),
      setBoolPref(name, value) {
        userPrefs.set(name, Boolean(value));
        prefValues.set(name, Boolean(value));
      },
    },
    obs,
    prompt: {
      BUTTON_POS_0: 1,
      BUTTON_POS_1: 256,
      BUTTON_TITLE_IS_STRING: 127,
      BUTTON_TITLE_CANCEL: 2,
      BUTTON_POS_1_DEFAULT: 0x01000000,
      confirmEx(...args) {
        promptCalls.push(args);
        return promptQueue.length ? promptQueue.shift() : 1;
      },
    },
  };

  const Zotero = {
    isMac,
    Prefs: {
      get: (name) => prefValues.get(name),
    },
    debug: (message) => debugLogs.push(message),
    logError: (error) => errors.push(error),
    getMainWindows: () => windows,
    getMainWindow: () => windows[0] || null,
    Utilities: {
      semverCompare(left, right) {
        const a = left.split(".").map(Number);
        const b = right.split(".").map(Number);
        for (let index = 0; index < Math.max(a.length, b.length); index++) {
          const difference = (a[index] || 0) - (b[index] || 0);
          if (difference) return difference;
        }
        return 0;
      },
    },
  };

  class FakeLocalization {
    async formatValues() {
      return ["Exit Zotero?", "Do you really want to exit Zotero?", "Exit Zotero"];
    }
  }

  const context = vm.createContext({
    ChromeUtils: {
      importESModule() {
        return {
          AddonManager: {
            async getAddonByID() {
              return legacyAddonVersion ? { version: legacyAddonVersion } : null;
            },
          },
        };
      },
    },
    Ci: { nsISupportsPRBool: Symbol("nsISupportsPRBool") },
    KeepZotero9: undefined,
    Localization: FakeLocalization,
    Services,
    Zotero,
  });
  vm.runInContext(PLUGIN_SOURCE, context, { filename: "keepzotero.js" });
  const plugin = vm.runInContext("KeepZotero9", context);

  return {
    context,
    debugLogs,
    errors,
    obs,
    plugin,
    prefValues,
    promptCalls,
    promptQueue,
    Services,
    userPrefs,
    windows,
    Zotero,
  };
}
