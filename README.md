# Keep Zotero

Keep Zotero 9 open when you close its main window by mistake. The add-on minimizes the window to the taskbar and asks for confirmation when you explicitly quit. It is an independently maintained port of [KeepZotero](https://github.com/yhmtsai/KeepZotero) by Yu-Hsiang M. Tsai.

## Install

1. Download [the packaged add-on](addon/dist/keepzotero_9.0-1.0.1.xpi). On GitHub, use **Download raw file**.
2. In Zotero 9.0.x, open **Tools → Plugins**. Choose **Install Plugin From File** in the gear menu and select the XPI.
3. Open **Settings → Keep Zotero** to choose which actions minimize the window and whether quitting requires confirmation.

## Window behavior

| Action | Default behavior |
| --- | --- |
| Click the main window's close button or press Ctrl/Command+W | Minimize |
| Press Alt+F4 or Ctrl+Q on Windows/Linux | Minimize |
| Choose Quit from the application menu | Ask for confirmation |
| Press Command+Q on macOS | Ask for confirmation |

Windows was the hands-on validation platform. Platform-specific keyboard paths are also covered by unit tests. The version range declared by this package is Zotero 9.0 through 9.0.x.

## Build and verify

The add-on uses Node.js 20 or newer for development and has no third-party npm runtime dependencies. From the repository root:

```sh
cd addon
npm run check
npm test
npm run verify
npm run verify:update
node scripts/build.mjs --output dist/local-build.xpi
node scripts/verify-xpi.mjs dist/local-build.xpi
```

Choose a fresh output filename for each build. The builder writes a deterministic archive and a SHA-256 sidecar. The verifier checks the archive layout, runtime bytes and metadata. The packaged XPI is available directly from this repository.

## Implementation

The port intercepts the main window's close commands and listens for Zotero's application-quit notification. A short-lived guard lets a confirmed quit proceed once. English and Simplified Chinese preferences ship with the package. The add-on manages window events and does not read library items.

The port retains the upstream event handling and settings concepts, with a separate add-on identifier, corrected listener teardown and a Zotero 9 update manifest. See the [runtime code](addon/keepzotero.js), [tests](addon/tests/unit) and [attribution notice](addon/NOTICE).

## License

The existing repository-level [license](LICENSE) is AGPL-3.0. The port distributed in [addon/](addon/) retains its [BSD-3-Clause license](addon/LICENSE) and upstream copyright notice, also included in the XPI.
