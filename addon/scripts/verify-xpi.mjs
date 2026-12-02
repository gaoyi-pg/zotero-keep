import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";

const PROJECT_ROOT = fileURLToPath(new URL("../", import.meta.url));
const projectManifest = JSON.parse(
  readFileSync(resolve(PROJECT_ROOT, "manifest.json"), "utf8"),
);
const EXPECTED_DIRECTORIES = new Set([
  "locale/",
  "locale/en-US/",
  "locale/zh-CN/",
]);
const EXPECTED_FILES = new Set([
  "LICENSE",
  "bootstrap.js",
  "keepzotero.js",
  "locale/en-US/keepzotero9.ftl",
  "locale/zh-CN/keepzotero9.ftl",
  "manifest.json",
  "preferences.js",
  "preferences.xhtml",
  "prefs.js",
]);
const EXPECTED_ENTRIES = new Set([...EXPECTED_DIRECTORIES, ...EXPECTED_FILES]);

const crcTable = new Uint32Array(256);
for (let index = 0; index < 256; index++) {
  let value = index;
  for (let bit = 0; bit < 8; bit++) {
    value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
  }
  crcTable[index] = value >>> 0;
}

function crc32(buffer) {
  let value = 0xffffffff;
  for (const byte of buffer) {
    value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function findEndRecord(zip) {
  const minimum = Math.max(0, zip.length - 65557);
  for (let offset = zip.length - 22; offset >= minimum; offset--) {
    if (zip.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new Error("ZIP end-of-central-directory record not found");
}

function readEntries(zip) {
  const endOffset = findEndRecord(zip);
  const count = zip.readUInt16LE(endOffset + 10);
  const centralSize = zip.readUInt32LE(endOffset + 12);
  const centralOffset = zip.readUInt32LE(endOffset + 16);
  assert.equal(centralOffset + centralSize, endOffset, "Unexpected data before ZIP end record");

  const entries = new Map();
  let offset = centralOffset;
  for (let index = 0; index < count; index++) {
    assert.equal(zip.readUInt32LE(offset), 0x02014b50, "Invalid central directory entry");
    const flags = zip.readUInt16LE(offset + 8);
    const method = zip.readUInt16LE(offset + 10);
    const checksum = zip.readUInt32LE(offset + 16);
    const compressedSize = zip.readUInt32LE(offset + 20);
    const size = zip.readUInt32LE(offset + 24);
    const nameLength = zip.readUInt16LE(offset + 28);
    const extraLength = zip.readUInt16LE(offset + 30);
    const commentLength = zip.readUInt16LE(offset + 32);
    const localOffset = zip.readUInt32LE(offset + 42);
    const name = zip.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");

    assert.equal(flags & 0x0800, 0x0800, `${name}: filename is not marked UTF-8`);
    assert.ok(method === 0 || method === 8, `${name}: unsupported compression method ${method}`);
    assert.equal(zip.readUInt32LE(localOffset), 0x04034b50, `${name}: invalid local header`);
    const localNameLength = zip.readUInt16LE(localOffset + 26);
    const localExtraLength = zip.readUInt16LE(localOffset + 28);
    const localName = zip
      .subarray(localOffset + 30, localOffset + 30 + localNameLength)
      .toString("utf8");
    assert.equal(localName, name, `${name}: local/central filename mismatch`);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = zip.subarray(dataOffset, dataOffset + compressedSize);
    const data = method === 8 ? inflateRawSync(compressed) : compressed;

    assert.equal(data.length, size, `${name}: uncompressed size mismatch`);
    assert.equal(crc32(data), checksum, `${name}: CRC-32 mismatch`);
    assert.ok(!entries.has(name), `${name}: duplicate path`);
    entries.set(name, data);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  assert.equal(offset, centralOffset + centralSize, "Central directory size mismatch");
  return entries;
}

const defaultXpiPath = resolve(
  PROJECT_ROOT,
  "dist",
  `keepzotero_9.0-${projectManifest.version}.xpi`,
);
const xpiPath = resolve(process.argv[2] || defaultXpiPath);
const xpi = readFileSync(xpiPath);
const entries = readEntries(xpi);

const hashPath = `${xpiPath}.sha256`;
assert.ok(existsSync(hashPath), `Missing SHA-256 sidecar: ${hashPath}`);
const hashLine = readFileSync(hashPath, "utf8").trimEnd();
const hashMatch = /^([a-f0-9]{64})  (.+)$/.exec(hashLine);
assert.ok(hashMatch, `${hashPath}: expected '<sha256>  <filename>'`);
assert.equal(hashMatch[2], basename(xpiPath), `${hashPath}: filename mismatch`);
assert.equal(
  hashMatch[1],
  createHash("sha256").update(xpi).digest("hex"),
  `${hashPath}: digest mismatch`,
);

const lowerNames = new Set();
for (const name of entries.keys()) {
  assert.ok(!name.startsWith("/") && !/^[A-Za-z]:/.test(name), `${name}: absolute path`);
  assert.ok(!name.startsWith("\\") && !name.includes("\\"), `${name}: backslash path`);
  assert.ok(!name.includes("\0"), `${name}: NUL in path`);
  assert.ok(!name.split("/").includes(".."), `${name}: parent traversal`);
  if (EXPECTED_DIRECTORIES.has(name)) {
    assert.ok(name.endsWith("/"), `${name}: locale directory must end with a slash`);
    assert.equal(entries.get(name).length, 0, `${name}: directory entry must be empty`);
  }
  else {
    assert.ok(!name.endsWith("/"), `${name}: unexpected directory entry`);
  }
  assert.ok(!/(^|\/)(\.git|tests|node_modules|dist)(\/|$)/i.test(name), `${name}: development file packaged`);
  assert.ok(!name.toLowerCase().endsWith(".xpi"), `${name}: nested XPI`);
  const lower = name.toLowerCase();
  assert.ok(!lowerNames.has(lower), `${name}: case-insensitive duplicate`);
  lowerNames.add(lower);
}

assert.equal(entries.size, EXPECTED_ENTRIES.size, "Unexpected XPI entry count");
assert.deepEqual(
  [...entries.keys()],
  [...EXPECTED_ENTRIES].sort(),
  "XPI entries must use deterministic path order",
);
for (const required of EXPECTED_ENTRIES) {
  assert.ok(entries.has(required), `Missing required XPI root entry: ${required}`);
}
for (const required of EXPECTED_FILES) {
  assert.ok(
    entries.get(required).equals(
      readFileSync(resolve(PROJECT_ROOT, ...required.split("/"))),
    ),
    `${required}: packaged bytes differ from the working source`,
  );
}
for (const name of entries.keys()) {
  assert.ok(EXPECTED_ENTRIES.has(name), `Unexpected XPI entry: ${name}`);
}

const manifest = JSON.parse(entries.get("manifest.json").toString("utf8"));
const zotero = manifest.applications?.zotero;
assert.equal(manifest.manifest_version, 2);
assert.equal(manifest.version, projectManifest.version, "XPI/source version mismatch");
assert.equal(manifest.name, "Keep Zotero");
assert.equal(
  manifest.description,
  "Keep Zotero in the taskbar and prevent repeated launches due to accidental clicks",
);
assert.equal(manifest.author, "Yiyuan_Gao");
assert.equal(manifest.homepage_url, "https://github.com/gaoyi-pg/zotero-keep");
assert.equal(zotero?.id, "keepzotero9@keepzotero.local");
assert.notEqual(zotero?.id, "keepzotero@yhmtsai", "Upstream add-on ID must not be reused");
assert.equal(zotero?.strict_min_version, "9.0");
assert.equal(zotero?.strict_max_version, "9.0.*");
assert.equal(
  zotero?.update_url,
  "https://raw.githubusercontent.com/gaoyi-pg/zotero-keep/main/keepzotero9-update.json",
  "Use the stable update manifest in the destination repository",
);
assert.match(entries.get("prefs.js").toString("utf8"), /extensions\.keepzotero9\./);
assert.match(entries.get("LICENSE").toString("utf8"), /BSD 3-Clause License/);

console.log(`Verified ${xpiPath}`);
console.log(`Entries: ${entries.size}; add-on: ${zotero.id}; Zotero ${zotero.strict_min_version}–${zotero.strict_max_version}`);
