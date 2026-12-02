import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  createEvent,
  createHarness,
  FakeElement,
  FakeWindow,
} from "../helpers/harness.mjs";

const PROJECT_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PROJECT_MANIFEST = JSON.parse(
  readFileSync(resolve(PROJECT_ROOT, "manifest.json"), "utf8"),
);

test("manifest has an independent identity and Zotero 9.0 compatibility range", () => {
  const manifest = PROJECT_MANIFEST;
  assert.equal(manifest.manifest_version, 2);
  assert.equal(manifest.name, "Keep Zotero");
  assert.equal(manifest.version, "1.0.1");
  assert.equal(
    manifest.description,
    "Keep Zotero in the taskbar and prevent repeated launches due to accidental clicks",
  );
  assert.equal(manifest.author, "Yiyuan_Gao");
  assert.equal(manifest.homepage_url, "https://github.com/gaoyi-pg/zotero-keep");
  assert.equal(manifest.applications.zotero.id, "keepzotero9@keepzotero.local");
  assert.notEqual(manifest.applications.zotero.id, "keepzotero@yhmtsai");
  assert.equal(manifest.applications.zotero.strict_min_version, "9.0");
  assert.equal(manifest.applications.zotero.strict_max_version, "9.0.*");
  assert.equal(
    manifest.applications.zotero.update_url,
    "https://raw.githubusercontent.com/gaoyi-pg/zotero-keep/main/keepzotero9-update.json",
  );
});

test("preference defaults and localized preference resources are complete", () => {
  const prefNames = [
    "cb_minimize_on_button",
    "cb_check_exit",
    "cb_enable_ctrl_w",
    "cb_enable_alt_f4",
    "cb_enable_ctrl_q",
  ];
  const prefs = readFileSync(resolve(PROJECT_ROOT, "prefs.js"), "utf8");
  for (const name of prefNames) {
    assert.match(
      prefs,
      new RegExp(`pref\\(\"extensions\\.keepzotero9\\.${name}\", true\\);`),
      `${name} has a true default`,
    );
  }

  const xhtml = readFileSync(resolve(PROJECT_ROOT, "preferences.xhtml"), "utf8");
  const ids = new Set(
    [...xhtml.matchAll(/data-l10n-id="([^"]+)"/g)].map((match) => match[1]),
  );
  for (const id of [
    "keepzotero9-exit-title",
    "keepzotero9-exit-message",
    "keepzotero9-exit-button",
  ]) {
    ids.add(id);
  }

  for (const locale of ["en-US", "zh-CN"]) {
    const fluent = readFileSync(
      resolve(PROJECT_ROOT, "locale", locale, "keepzotero9.ftl"),
      "utf8",
    );
    for (const id of ids) {
      assert.match(fluent, new RegExp(`^${id}\\s*=`, "m"), `${locale} provides ${id}`);
    }
  }
});

test("window listeners are idempotent and removed with matching capture mode", () => {
  const window = new FakeWindow();
  const { plugin } = createHarness();

  plugin.addToWindow(window);
  plugin.addToWindow(window);
  for (const type of ["keydown", "click", "command", "close", "DOMWindowClose"]) {
    assert.equal(window.listenerCount(type, true), 1, `${type} capture listener`);
  }

  plugin.removeFromWindow(window);
  plugin.removeFromWindow(window);
  for (const type of ["keydown", "click", "command", "close", "DOMWindowClose"]) {
    assert.equal(window.listenerCount(type, true), 0, `${type} listener removed`);
  }
});

test("Ctrl+W, Ctrl+Q, and Alt+F4 minimize on Windows", () => {
  const window = new FakeWindow();
  const { plugin } = createHarness();
  plugin.addToWindow(window);

  for (const shortcut of [
    { key: "w", ctrlKey: true },
    { key: "q", ctrlKey: true },
    { key: "F4", code: "F4", altKey: true },
  ]) {
    const event = createEvent(shortcut);
    window.dispatch("keydown", event);
    assert.equal(event.defaultPrevented, true);
    assert.equal(event.immediatePropagationStopped, true);
  }
  assert.equal(window.minimizeCalls, 3);
});

test("extra modifiers and disabled shortcuts are not consumed", () => {
  const window = new FakeWindow();
  const { plugin } = createHarness({
    prefs: {
      "extensions.keepzotero9.cb_enable_ctrl_q": false,
    },
  });
  plugin.addToWindow(window);

  const shifted = createEvent({ key: "w", ctrlKey: true, shiftKey: true });
  const disabled = createEvent({ key: "q", ctrlKey: true });
  window.dispatch("keydown", shifted);
  window.dispatch("keydown", disabled);

  assert.equal(shifted.defaultPrevented, false);
  assert.equal(disabled.defaultPrevented, false);
  assert.equal(window.minimizeCalls, 0);
});

test("macOS maps Command+W but leaves Command+Q and Alt+F4 alone", () => {
  const window = new FakeWindow();
  const { plugin } = createHarness({ isMac: true });
  plugin.addToWindow(window);

  const commandW = createEvent({ key: "w", metaKey: true });
  const commandQ = createEvent({ key: "q", metaKey: true });
  const altF4 = createEvent({ key: "F4", code: "F4", altKey: true });
  window.dispatch("keydown", commandW);
  window.dispatch("keydown", commandQ);
  window.dispatch("keydown", altF4);

  assert.equal(commandW.defaultPrevented, true);
  assert.equal(commandQ.defaultPrevented, false);
  assert.equal(altF4.defaultPrevented, false);
  assert.equal(window.minimizeCalls, 1);
});

test("title-bar click and command are both captured and minimized", () => {
  const target = new FakeElement(["titlebar-button", "titlebar-close"]);

  for (const type of ["click", "command"]) {
    const window = new FakeWindow();
    const { plugin } = createHarness();
    plugin.addToWindow(window);
    const event = createEvent({ target });
    window.dispatch(type, event);

    assert.equal(event.defaultPrevented, true, `${type} prevented`);
    assert.equal(event.immediatePropagationStopped, true, `${type} propagation stopped`);
    assert.equal(window.minimizeCalls, 1, `${type} minimized`);
  }
});

test("a title-bar click followed by command minimizes only once", () => {
  const window = new FakeWindow();
  const { plugin } = createHarness();
  const target = new FakeElement(["titlebar-button", "titlebar-close"]);
  plugin.addToWindow(window);

  const click = createEvent({ target });
  const command = createEvent({ target });
  window.dispatch("click", click);
  window.dispatch("command", command);

  assert.equal(click.defaultPrevented, true);
  assert.equal(command.defaultPrevented, true);
  assert.equal(window.minimizeCalls, 1);
});

test("unrelated and non-primary title-bar events are ignored", () => {
  const window = new FakeWindow();
  const { plugin } = createHarness();
  plugin.addToWindow(window);

  const unrelated = createEvent({ target: new FakeElement(["titlebar-button"]) });
  const rightClick = createEvent({
    button: 2,
    target: new FakeElement(["titlebar-button", "titlebar-close"]),
  });
  window.dispatch("click", unrelated);
  window.dispatch("click", rightClick);

  assert.equal(unrelated.defaultPrevented, false);
  assert.equal(rightClick.defaultPrevented, false);
  assert.equal(window.minimizeCalls, 0);
});

test("real window close is cancelled or allowed according to one confirmation", () => {
  const window = new FakeWindow();
  const harness = createHarness({ promptResults: [1, 0] });
  harness.plugin.addToWindow(window);

  const cancelled = createEvent();
  window.dispatch("close", cancelled);
  assert.equal(cancelled.defaultPrevented, true);
  assert.equal(harness.promptCalls.length, 1);

  const accepted = createEvent();
  window.dispatch("close", accepted);
  assert.equal(accepted.defaultPrevented, false);
  assert.equal(harness.promptCalls.length, 2);

  const followup = createEvent();
  window.dispatch("close", followup);
  assert.equal(followup.defaultPrevented, false);
  assert.equal(harness.promptCalls.length, 2, "temporary guard prevents a duplicate prompt");
});

test("DOMWindowClose is cancelled before window.close destroys the main window", () => {
  const window = new FakeWindow();
  const harness = createHarness({ promptResults: [1] });
  harness.plugin.addToWindow(window);

  const event = createEvent();
  window.dispatch("DOMWindowClose", event);

  assert.equal(event.defaultPrevented, true);
  assert.equal(harness.promptCalls.length, 1);
});

test("disabled exit confirmation does not consume close", () => {
  const window = new FakeWindow();
  const harness = createHarness({
    prefs: { "extensions.keepzotero9.cb_check_exit": false },
  });
  harness.plugin.addToWindow(window);
  const event = createEvent();
  window.dispatch("close", event);
  assert.equal(event.defaultPrevented, false);
  assert.equal(harness.promptCalls.length, 0);
});

test("quit observers synchronously cancel, allow, and grant application exit", () => {
  const cancelledHarness = createHarness({ promptResults: [1] });
  cancelledHarness.plugin.addQuitObservers();
  cancelledHarness.plugin.addQuitObservers();
  assert.equal(cancelledHarness.obs.count("quit-application-requested"), 1);
  assert.equal(cancelledHarness.obs.count("quit-application-granted"), 1);

  const cancelledSubject = {
    data: false,
    QueryInterface() { return this; },
  };
  cancelledHarness.obs.notify("quit-application-requested", cancelledSubject);
  assert.equal(cancelledSubject.data, true);
  assert.equal(cancelledHarness.promptCalls.length, 1);
  cancelledHarness.plugin.removeQuitObservers();
  assert.equal(cancelledHarness.obs.count("quit-application-requested"), 0);

  const window = new FakeWindow();
  const acceptedHarness = createHarness({ promptResults: [0], windows: [window] });
  acceptedHarness.plugin.addQuitObservers();
  const acceptedSubject = {
    data: false,
    QueryInterface() { return this; },
  };
  acceptedHarness.obs.notify("quit-application-requested", acceptedSubject);
  assert.equal(acceptedSubject.data, false);
  assert.equal(acceptedHarness.promptCalls.length, 1);

  acceptedHarness.plugin.addToWindow(window);
  const closing = createEvent();
  window.dispatch("close", closing);
  assert.equal(closing.defaultPrevented, false);
  assert.equal(acceptedHarness.promptCalls.length, 1, "window close does not prompt twice");

  acceptedHarness.obs.notify("quit-application-granted");
  assert.equal(acceptedHarness.plugin._quitting, true);
});

test("legacy Zotero 7 settings migrate without overwriting new settings", async () => {
  const harness = createHarness({
    legacyAddonVersion: "0.2.0",
    prefs: {
      "extensions.keepzotero9.cb_enable_ctrl_w": true,
    },
    legacyPrefs: {
      "extensions.keepzotero.cb_enable_ctrl_w": false,
      "extensions.keepzotero.cb_check_exit": false,
      "extensions.keepzotero9.cb_enable_ctrl_w": true,
    },
  });

  await harness.plugin.init({ id: "test", version: PROJECT_MANIFEST.version, rootURI: "file:///test/" });
  assert.equal(harness.prefValues.get("extensions.keepzotero9.cb_enable_ctrl_w"), true);
  assert.equal(harness.prefValues.get("extensions.keepzotero9.cb_check_exit"), false);
});

test("Zotero 6 settings are not migrated because their semantics differ", async () => {
  const harness = createHarness({
    legacyAddonVersion: "0.0.2",
    legacyPrefs: {
      "extensions.keepzotero.cb_enable_ctrl_q": false,
    },
  });

  await harness.plugin.init({ id: "test", version: PROJECT_MANIFEST.version, rootURI: "file:///test/" });
  assert.equal(harness.prefValues.has("extensions.keepzotero9.cb_enable_ctrl_q"), false);
});
