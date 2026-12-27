#!/usr/bin/env node
'use strict';
// Pack the launcher and platform packages from local snapshot archives and
// install them in an isolated prefix with --ignore-scripts to prove the
// pnpm-compatible npm launcher without lifecycle scripts or network access.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { buildPackages } = require('./build-npm-packages');
const { platformPackage } = require('../npm/bin/deck');

const root = path.resolve(__dirname, '..');
const artifacts = path.resolve(process.argv[2] || path.join(root, 'dist'));
const version = process.argv[3] || '0.0.0';
const proof = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-install-proof-'));

function run(command, argv, options = {}) {
  const result = spawnSync(command, argv, { encoding: 'utf8', ...options });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} failed: ${result.error || result.stderr || result.stdout}`);
  }
  return result.stdout.trim();
}

async function main() {
  try {
    const outDir = path.join(proof, 'tarballs');
    const checksumsFile = fs.existsSync(path.join(artifacts, 'SHA256SUMS'))
      ? 'SHA256SUMS'
      : 'checksums.txt';
    const packed = buildPackages({
      version,
      filesDir: artifacts,
      outputDir: outDir,
      checksumsFile,
    });
    const hostPkg = platformPackage();
    const hostTarball = packed.find((item) => item.name === hostPkg);
    const launcherTarball = packed.find((item) => item.name === '@wyrd-company/deck');
    assert.ok(hostTarball, `missing packed platform package ${hostPkg}`);
    assert.ok(launcherTarball, 'missing packed launcher package @wyrd-company/deck');

    const prefix = path.join(proof, 'installed');
    run('npm', [
      'install',
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--cache',
      path.join(proof, 'cache'),
      '--prefix',
      prefix,
      path.join(outDir, hostTarball.filename),
      path.join(outDir, launcherTarball.filename),
    ]);

    const command = path.join(prefix, 'node_modules/.bin/deck');
    assert.equal(run(command, ['--version']), version);
    const bad = spawnSync(command, ['--not-a-deck-flag'], { encoding: 'utf8' });
    assert.equal(bad.status, 2, 'launcher must preserve native usage exit status');
    console.log(
      `PASS npm packed/offline install selects ${hostPkg} with no lifecycle scripts; native version ${version}; usage exit 2`,
    );
  } finally {
    fs.rmSync(proof, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
