#!/usr/bin/env node

"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SEMVER_RE = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-[0-9A-Za-z.-]+)?$/;

const TARGETS = Object.freeze([
  {
    name: "@wyrd-company/deck-linux-x64",
    os: "linux",
    cpu: "x64",
    archiveSuffix: "linux_x86_64",
  },
  {
    name: "@wyrd-company/deck-linux-arm64",
    os: "linux",
    cpu: "arm64",
    archiveSuffix: "linux_aarch64",
  },
  {
    name: "@wyrd-company/deck-darwin-x64",
    os: "darwin",
    cpu: "x64",
    archiveSuffix: "darwin_x86_64",
  },
  {
    name: "@wyrd-company/deck-darwin-arm64",
    os: "darwin",
    cpu: "arm64",
    archiveSuffix: "darwin_aarch64",
  },
]);

function validateVersion(version) {
  if (typeof version !== "string" || !SEMVER_RE.test(version)) {
    throw new Error(`version must be a valid bare SemVer, got: ${version}`);
  }
}

function parseChecksum(contents, filename) {
  const matches = [];
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line);
    if (!match) continue;
    const entryName = match[2].replace(/^\.\//, "");
    if (entryName === filename) {
      matches.push(match[1].toLowerCase());
    }
  }
  if (matches.length !== 1) {
    throw new Error(`expected exactly one checksum entry for ${filename}, found ${matches.length}`);
  }
  return matches[0];
}

function verifyChecksum(filePath, expectedHex) {
  const actual = crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
  if (actual !== expectedHex.toLowerCase()) {
    throw new Error(`checksum mismatch for ${path.basename(filePath)}: expected ${expectedHex}, got ${actual}`);
  }
}

function validateArchiveEntries(entries) {
  let executableEntry = null;
  for (const rawEntry of entries) {
    const entry = rawEntry.replace(/^\.\//, "");
    if (!entry) continue;
    if (entry.startsWith("/") || /^[A-Za-z]:/.test(entry)) {
      throw new Error(`unsafe absolute archive entry: ${rawEntry}`);
    }
    const parts = entry.split(/[\\/]/);
    if (parts.includes("..")) {
      throw new Error(`unsafe parent-traversal archive entry: ${rawEntry}`);
    }
    if (entry === "deck") {
      if (executableEntry !== null) {
        throw new Error("archive contains duplicate deck executables");
      }
      executableEntry = rawEntry;
    }
  }
  if (executableEntry === null) {
    throw new Error("archive does not contain deck executable");
  }
  return executableEntry;
}

function extractBinary(archivePath, destinationDir) {
  const listed = spawnSync("tar", ["-tzf", archivePath], { encoding: "utf8" });
  if (listed.error || listed.status !== 0) {
    throw new Error(`failed to list ${archivePath}: ${listed.error || listed.stderr}`);
  }
  const entries = listed.stdout.split(/\r?\n/).filter(Boolean);
  const executableEntry = validateArchiveEntries(entries);
  const extracted = spawnSync("tar", ["-xzf", archivePath, "-C", destinationDir, executableEntry], {
    encoding: "utf8",
  });
  if (extracted.error || extracted.status !== 0) {
    throw new Error(`failed to extract ${executableEntry} from ${archivePath}: ${extracted.error || extracted.stderr}`);
  }
  const binaryPath = path.join(destinationDir, "deck");
  if (!fs.existsSync(binaryPath)) {
    throw new Error(`extracted binary not found at ${binaryPath}`);
  }
  fs.chmodSync(binaryPath, 0o755);
  return binaryPath;
}

function npmPack(packageDir, outputDir) {
  const result = spawnSync(
    "npm",
    ["pack", "--ignore-scripts", "--pack-destination", outputDir, "--json", packageDir],
    { encoding: "utf8" },
  );
  if (result.error || result.status !== 0) {
    throw new Error(`npm pack failed for ${packageDir}: ${result.error || result.stderr || result.stdout}`);
  }
  const parsed = JSON.parse(result.stdout);
  if (!Array.isArray(parsed) || parsed.length !== 1 || !parsed[0].filename) {
    throw new Error(`unexpected npm pack output for ${packageDir}: ${result.stdout}`);
  }
  return parsed[0];
}

function buildPackages({
  version,
  filesDir,
  outputDir,
  npmDir = path.resolve(__dirname, "..", "npm"),
  checksumsFile = "SHA256SUMS",
}) {
  validateVersion(version);
  const resolvedFilesDir = path.resolve(filesDir);
  const resolvedOutputDir = path.resolve(outputDir);
  const resolvedNpmDir = path.resolve(npmDir);

  fs.mkdirSync(resolvedOutputDir, { recursive: true });

  const checksumsPath = path.join(resolvedFilesDir, checksumsFile);
  if (!fs.existsSync(checksumsPath)) {
    throw new Error(`checksums file not found: ${checksumsPath}`);
  }
  const checksumsText = fs.readFileSync(checksumsPath, "utf8");

  const launcherManifestPath = path.join(resolvedNpmDir, "package.json");
  const launcherManifest = JSON.parse(fs.readFileSync(launcherManifestPath, "utf8"));
  if (launcherManifest.scripts && (launcherManifest.scripts.postinstall || launcherManifest.scripts.install || launcherManifest.scripts.preinstall)) {
    throw new Error("launcher package must not define install lifecycle scripts");
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "deck-npm-build-"));
  const packed = [];
  try {
    const optionalDependencies = {};
    for (const target of TARGETS) {
      const archiveName = `deck_${version}_${target.archiveSuffix}.tar.gz`;
      const archivePath = path.join(resolvedFilesDir, archiveName);
      if (!fs.existsSync(archivePath)) {
        throw new Error(`missing release archive: ${archivePath}`);
      }
      const expectedHash = parseChecksum(checksumsText, archiveName);
      verifyChecksum(archivePath, expectedHash);

      const pkgDir = path.join(workDir, `${target.os}-${target.cpu}`);
      const binDir = path.join(pkgDir, "bin");
      fs.mkdirSync(binDir, { recursive: true });
      extractBinary(archivePath, binDir);

      fs.copyFileSync(path.join(resolvedNpmDir, "LICENSE"), path.join(pkgDir, "LICENSE"));
      fs.writeFileSync(
        path.join(pkgDir, "README.md"),
        `# ${target.name}\n\nPlatform-specific binary package for \`@wyrd-company/deck\` (${target.os}/${target.cpu}). Install \`@wyrd-company/deck\` instead of installing this package directly.\n`,
      );
      const platformManifest = {
        name: target.name,
        version,
        description: `Native deck binary for ${target.os} (${target.cpu})`,
        homepage: launcherManifest.homepage,
        repository: launcherManifest.repository,
        license: launcherManifest.license,
        os: [target.os],
        cpu: [target.cpu],
        files: ["LICENSE", "README.md", "bin/deck"],
        publishConfig: {
          access: "public",
          registry: "https://registry.npmjs.org",
        },
      };
      fs.writeFileSync(
        path.join(pkgDir, "package.json"),
        `${JSON.stringify(platformManifest, null, 2)}\n`,
      );
      packed.push(npmPack(pkgDir, resolvedOutputDir));
      optionalDependencies[target.name] = version;
    }

    const launcherDir = path.join(workDir, "launcher");
    fs.mkdirSync(path.join(launcherDir, "bin"), { recursive: true });
    fs.copyFileSync(path.join(resolvedNpmDir, "LICENSE"), path.join(launcherDir, "LICENSE"));
    fs.copyFileSync(path.join(resolvedNpmDir, "README.md"), path.join(launcherDir, "README.md"));
    fs.copyFileSync(path.join(resolvedNpmDir, "bin", "deck.js"), path.join(launcherDir, "bin", "deck.js"));
    fs.chmodSync(path.join(launcherDir, "bin", "deck.js"), 0o755);

    const stampedLauncher = {
      ...launcherManifest,
      version,
      optionalDependencies: Object.fromEntries(
        Object.entries(optionalDependencies).sort(([a], [b]) => a.localeCompare(b)),
      ),
    };
    fs.writeFileSync(
      path.join(launcherDir, "package.json"),
      `${JSON.stringify(stampedLauncher, null, 2)}\n`,
    );
    packed.push(npmPack(launcherDir, resolvedOutputDir));
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  return packed;
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--version") options.version = argv[++i];
    else if (arg === "--files-dir") options.filesDir = argv[++i];
    else if (arg === "--output-dir") options.outputDir = argv[++i];
    else if (arg === "--checksums-file") options.checksumsFile = argv[++i];
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!options.version || !options.filesDir || !options.outputDir) {
    throw new Error("usage: build-npm-packages.js --version <ver> --files-dir <dir> --output-dir <dir> [--checksums-file <name>]");
  }
  return options;
}

if (require.main === module) {
  const packed = buildPackages(parseArgs(process.argv.slice(2)));
  for (const item of packed) {
    console.log(`${item.name}@${item.version} -> ${item.filename}`);
  }
}

module.exports = {
  TARGETS,
  buildPackages,
  parseChecksum,
  validateArchiveEntries,
  validateVersion,
  verifyChecksum,
};
