var KeepZotero9;
var keepZotero9PreferencePaneID;

function log(message) {
  Zotero.debug(`KeepZotero 9: ${message}`);
}

function install() {
  log("Installed");
}

async function startup({ id, version, rootURI }) {
  log(`Starting version ${version}`);

  Services.scriptloader.loadSubScript(`${rootURI}keepzotero.js`);
  await KeepZotero9.init({ id, version, rootURI });

  keepZotero9PreferencePaneID = await Zotero.PreferencePanes.register({
    pluginID: id,
    id: "keepzotero9-preferences",
    label: "Keep Zotero",
    src: `${rootURI}preferences.xhtml`,
    scripts: [`${rootURI}preferences.js`],
  });

  KeepZotero9.addQuitObservers();
  KeepZotero9.addToAllWindows();
  log("Started");
}

function onMainWindowLoad({ window }) {
  KeepZotero9?.addToWindow(window);
}

function onMainWindowUnload({ window }) {
  KeepZotero9?.removeFromWindow(window);
}

function shutdown(_data, reason) {
  log("Shutting down");

  if (KeepZotero9) {
    KeepZotero9.removeQuitObservers();
    KeepZotero9.removeFromAllWindows();
    KeepZotero9.shutdown();
    KeepZotero9 = undefined;
  }

  if (keepZotero9PreferencePaneID && reason !== APP_SHUTDOWN) {
    Zotero.PreferencePanes.unregister(keepZotero9PreferencePaneID);
  }
  keepZotero9PreferencePaneID = undefined;
}

function uninstall() {
  // User preferences are intentionally retained for a future reinstall.
  log("Uninstalled");
}
