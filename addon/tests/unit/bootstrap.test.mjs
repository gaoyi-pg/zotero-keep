import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

const PROJECT_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SOURCE = readFileSync(resolve(PROJECT_ROOT, "bootstrap.js"), "utf8");
const VERSION = JSON.parse(
  readFileSync(resolve(PROJECT_ROOT, "manifest.json"), "utf8"),
).version;

function createBootstrapHarness() {
  const calls = [];
  const plugin = {
    async init(data) { calls.push(["init", data]); },
    addQuitObservers() { calls.push(["addQuitObservers"]); },
    addToAllWindows() { calls.push(["addToAllWindows"]); },
    addToWindow(window) { calls.push(["addToWindow", window]); },
    removeFromWindow(window) { calls.push(["removeFromWindow", window]); },
    removeQuitObservers() { calls.push(["removeQuitObservers"]); },
    removeFromAllWindows() { calls.push(["removeFromAllWindows"]); },
    shutdown() { calls.push(["pluginShutdown"]); },
  };
  const paneCalls = [];
  let context;
  context = vm.createContext({
    APP_SHUTDOWN: 2,
    KeepZotero9: undefined,
    Services: {
      scriptloader: {
        loadSubScript(uri) {
          calls.push(["loadSubScript", uri]);
          context.KeepZotero9 = plugin;
        },
      },
    },
    Zotero: {
      debug(message) { calls.push(["debug", message]); },
      PreferencePanes: {
        async register(options) {
          paneCalls.push(["register", options]);
          return "keepzotero9-preferences";
        },
        unregister(id) { paneCalls.push(["unregister", id]); },
      },
    },
  });
  vm.runInContext(SOURCE, context, { filename: "bootstrap.js" });
  return { calls, context, paneCalls, plugin };
}

test("startup awaits initialization, registers preferences, and activates existing windows", async () => {
  const { calls, context, paneCalls } = createBootstrapHarness();
  const startup = vm.runInContext("startup", context);
  await startup({
    id: "keepzotero9@keepzotero.local",
    version: VERSION,
    rootURI: "file:///plugin/",
  });

  assert.deepEqual(calls.slice(1, 5).map((call) => call[0]), [
    "loadSubScript",
    "init",
    "addQuitObservers",
    "addToAllWindows",
  ]);
  assert.equal(paneCalls.length, 1);
  assert.equal(paneCalls[0][1].pluginID, "keepzotero9@keepzotero.local");
  assert.equal(paneCalls[0][1].id, "keepzotero9-preferences");
  assert.equal(paneCalls[0][1].label, "Keep Zotero");
});

test("window hooks and non-app shutdown clean up symmetrically", async () => {
  const { calls, context, paneCalls } = createBootstrapHarness();
  await vm.runInContext("startup", context)({
    id: "keepzotero9@keepzotero.local",
    version: VERSION,
    rootURI: "file:///plugin/",
  });

  const window = { name: "main" };
  vm.runInContext("onMainWindowLoad", context)({ window });
  vm.runInContext("onMainWindowUnload", context)({ window });
  vm.runInContext("shutdown", context)({}, 3);

  assert.ok(calls.some((call) => call[0] === "addToWindow" && call[1] === window));
  assert.ok(calls.some((call) => call[0] === "removeFromWindow" && call[1] === window));
  assert.deepEqual(
    calls.filter((call) => ["removeQuitObservers", "removeFromAllWindows", "pluginShutdown"].includes(call[0]))
      .map((call) => call[0]),
    ["removeQuitObservers", "removeFromAllWindows", "pluginShutdown"],
  );
  assert.deepEqual(paneCalls.at(-1), ["unregister", "keepzotero9-preferences"]);
});

test("APP_SHUTDOWN skips preference refresh while still releasing listeners", async () => {
  const { calls, context, paneCalls } = createBootstrapHarness();
  await vm.runInContext("startup", context)({
    id: "keepzotero9@keepzotero.local",
    version: VERSION,
    rootURI: "file:///plugin/",
  });
  vm.runInContext("shutdown", context)({}, 2);

  assert.equal(paneCalls.filter((call) => call[0] === "unregister").length, 0);
  assert.ok(calls.some((call) => call[0] === "removeQuitObservers"));
  assert.ok(calls.some((call) => call[0] === "removeFromAllWindows"));
});
