import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("../", import.meta.url));
const manifest = JSON.parse(
  readFileSync(resolve(PROJECT_ROOT, "manifest.json"), "utf8"),
);
const packageManifest = JSON.parse(
  readFileSync(resolve(PROJECT_ROOT, "package.json"), "utf8"),
);
const packageLock = JSON.parse(
  readFileSync(resolve(PROJECT_ROOT, "package-lock.json"), "utf8"),
);
const updateManifest = JSON.parse(
  readFileSync(resolve(PROJECT_ROOT, "..", "keepzotero9-update.json"), "utf8"),
);

const addonID = "keepzotero9@keepzotero.local";
const zotero = manifest.applications?.zotero;
const xpiName = `keepzotero_9.0-${manifest.version}.xpi`;
const xpiPath = resolve(
  process.argv[2] || resolve(PROJECT_ROOT, "dist", xpiName),
);
const xpiHash = createHash("sha256")
  .update(readFileSync(xpiPath))
  .digest("hex");

assert.equal(packageManifest.version, manifest.version, "package/manifest version mismatch");
assert.equal(packageLock.version, manifest.version, "lockfile/manifest version mismatch");
assert.equal(
  packageLock.packages?.[""]?.version,
  manifest.version,
  "root lock package/manifest version mismatch",
);
assert.equal(zotero?.id, addonID);
assert.equal(
  zotero?.update_url,
  "https://raw.githubusercontent.com/gaoyi-pg/zotero-keep/main/keepzotero9-update.json",
);
assert.deepEqual(Object.keys(updateManifest.addons || {}), [addonID]);

const updates = updateManifest.addons[addonID]?.updates;
assert.ok(Array.isArray(updates), "updates must be an array");
assert.equal(updates.length, 1, "release update manifest must contain one current update");

const update = updates[0];
assert.equal(update.version, manifest.version);
assert.equal(
  update.update_link,
  `https://raw.githubusercontent.com/gaoyi-pg/zotero-keep/main/addon/dist/${xpiName}`,
);
assert.equal(update.update_hash, `sha256:${xpiHash}`);
assert.equal(update.applications?.zotero?.strict_min_version, zotero.strict_min_version);
assert.equal(update.applications?.zotero?.strict_max_version, zotero.strict_max_version);

console.log(`Verified update manifest for ${addonID} ${manifest.version}`);
console.log(`XPI SHA-256 ${xpiHash}`);
