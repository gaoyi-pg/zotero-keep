import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("../", import.meta.url));
const RUNTIME_DIRECTORIES = Object.freeze([
  "locale/",
  "locale/en-US/",
  "locale/zh-CN/",
]);
const RUNTIME_FILES = Object.freeze([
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
const RUNTIME_ENTRIES = Object.freeze([
  ...RUNTIME_DIRECTORIES,
  ...RUNTIME_FILES,
]);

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

function parseOutputArgument() {
  const index = process.argv.indexOf("--output");
  if (index === -1) return null;
  if (!process.argv[index + 1]) throw new Error("--output requires a path");
  return resolve(process.cwd(), process.argv[index + 1]);
}

function localHeader(name, data, compressed, checksum) {
  const nameBytes = Buffer.from(name, "utf8");
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0x0800, 6);
  header.writeUInt16LE(0, 8);
  header.writeUInt16LE(0, 10);
  header.writeUInt16LE(0x0021, 12);
  header.writeUInt32LE(checksum, 14);
  header.writeUInt32LE(compressed.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(nameBytes.length, 26);
  header.writeUInt16LE(0, 28);
  return Buffer.concat([header, nameBytes, compressed]);
}

function centralHeader(name, data, compressed, checksum, offset, isDirectory) {
  const nameBytes = Buffer.from(name, "utf8");
  const header = Buffer.alloc(46);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE(0x0314, 4);
  header.writeUInt16LE(20, 6);
  header.writeUInt16LE(0x0800, 8);
  header.writeUInt16LE(0, 10);
  header.writeUInt16LE(0, 12);
  header.writeUInt16LE(0x0021, 14);
  header.writeUInt32LE(checksum, 16);
  header.writeUInt32LE(compressed.length, 20);
  header.writeUInt32LE(data.length, 24);
  header.writeUInt16LE(nameBytes.length, 28);
  header.writeUInt16LE(0, 30);
  header.writeUInt16LE(0, 32);
  header.writeUInt16LE(0, 34);
  header.writeUInt16LE(0, 36);
  const mode = isDirectory ? 0o40755 : 0o100644;
  const dosDirectoryFlag = isDirectory ? 0x10 : 0;
  header.writeUInt32LE(((mode * 0x10000) | dosDirectoryFlag) >>> 0, 38);
  header.writeUInt32LE(offset, 42);
  return Buffer.concat([header, nameBytes]);
}

function endRecord(entryCount, centralSize, centralOffset) {
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entryCount, 8);
  end.writeUInt16LE(entryCount, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(centralOffset, 16);
  end.writeUInt16LE(0, 20);
  return end;
}

function buildZip() {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const name of [...RUNTIME_ENTRIES].sort()) {
    const absolutePath = resolve(PROJECT_ROOT, ...name.split("/"));
    const relativePath = relative(PROJECT_ROOT, absolutePath);
    if (relativePath.startsWith("..") || relativePath.includes(`..${sep}`)) {
      throw new Error(`Runtime path escapes the project: ${name}`);
    }
    if (!existsSync(absolutePath)) throw new Error(`Missing runtime file: ${name}`);

    const isDirectory = name.endsWith("/");
    const data = isDirectory ? Buffer.alloc(0) : readFileSync(absolutePath);
    // STORE avoids zlib-version differences and makes the XPI byte-for-byte
    // reproducible across supported Node.js versions and operating systems.
    const compressed = data;
    const checksum = crc32(data);
    const local = localHeader(name, data, compressed, checksum);
    const central = centralHeader(name, data, compressed, checksum, offset, isDirectory);
    localParts.push(local);
    centralParts.push(central);
    offset += local.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  return Buffer.concat([
    ...localParts,
    centralDirectory,
    endRecord(RUNTIME_ENTRIES.length, centralDirectory.length, offset),
  ]);
}

const manifest = JSON.parse(readFileSync(resolve(PROJECT_ROOT, "manifest.json"), "utf8"));
const defaultOutput = resolve(
  PROJECT_ROOT,
  "dist",
  `keepzotero_9.0-${manifest.version}.xpi`,
);
const output = parseOutputArgument() || defaultOutput;
const hashOutput = `${output}.sha256`;

if (existsSync(output) || existsSync(hashOutput)) {
  throw new Error(
    `Refusing to overwrite an existing build. Choose a new --output path: ${output}`,
  );
}

mkdirSync(dirname(output), { recursive: true });
const xpi = buildZip();
writeFileSync(output, xpi, { flag: "wx" });
const hash = createHash("sha256").update(xpi).digest("hex");
writeFileSync(hashOutput, `${hash}  ${output.split(/[\\/]/).pop()}\n`, { flag: "wx" });

console.log(`Built ${output}`);
console.log(`SHA-256 ${hash}`);
