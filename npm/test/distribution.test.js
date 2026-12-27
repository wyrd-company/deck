'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const launcher = require('../bin/deck');
const builder = require('../../scripts/build-npm-packages');

const PACKAGE_JSON = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));

function makeReleaseFixture(t, version = '1.2.3') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-npm-fixture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filesDir = path.join(dir, 'files');
  const outDir = path.join(dir, 'out');
  fs.mkdirSync(filesDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const checksums = [];
  for (const target of builder.TARGETS) {
    const stage = path.join(dir, `stage-${target.archiveSuffix}`);
    fs.mkdirSync(stage, { recursive: true });
    fs.writeFileSync(
      path.join(stage, 'deck'),
      `#!/bin/sh\nif [ "$1" = "--version" ]; then printf '%s\\n' "${version}"; exit 0; fi\nprintf '%s\\n' "$@"\nexit 7\n`,
      { mode: 0o755 },
    );
    const archiveName = `deck_${version}_${target.archiveSuffix}.tar.gz`;
    const archivePath = path.join(filesDir, archiveName);
    assert.equal(spawnSync('tar', ['-czf', archivePath, '-C', stage, 'deck']).status, 0);
    const hash = crypto.createHash('sha256').update(fs.readFileSync(archivePath)).digest('hex');
    checksums.push(`${hash}  ${archiveName}`);
  }
  fs.writeFileSync(path.join(filesDir, 'SHA256SUMS'), `${checksums.join('\n')}\n`);
  return { dir, filesDir, outDir };
}

test('launcher package has no install lifecycle scripts and declares exact optionalDependencies', () => {
  const scripts = PACKAGE_JSON.scripts || {};
  for (const hook of ['preinstall', 'install', 'postinstall']) {
    assert.equal(scripts[hook], undefined, `launcher must not define ${hook}`);
  }
  const optional = PACKAGE_JSON.optionalDependencies || {};
  assert.deepEqual(
    Object.keys(optional).sort(),
    Object.values(launcher.PLATFORM_PACKAGES).sort(),
  );
  for (const [pkg, version] of Object.entries(optional)) {
    assert.equal(version, PACKAGE_JSON.version, `${pkg} must match launcher version`);
  }
});

test('platformPackage maps all four supported targets and rejects others', () => {
  assert.equal(launcher.platformPackage('linux', 'x64'), '@wyrd-company/deck-linux-x64');
  assert.equal(launcher.platformPackage('linux', 'arm64'), '@wyrd-company/deck-linux-arm64');
  assert.equal(launcher.platformPackage('darwin', 'x64'), '@wyrd-company/deck-darwin-x64');
  assert.equal(launcher.platformPackage('darwin', 'arm64'), '@wyrd-company/deck-darwin-arm64');
  assert.throws(() => launcher.platformPackage('win32', 'x64'), /unsupported/);
  assert.throws(() => launcher.platformPackage('linux', 'ia32'), /unsupported/);
});

test('executablePath resolves the native binary from the platform package', () => {
  const resolved = launcher.executablePath(
    'linux',
    'x64',
    (id) => {
      assert.equal(id, '@wyrd-company/deck-linux-x64/package.json');
      return '/fake/node_modules/@wyrd-company/deck-linux-x64/package.json';
    },
  );
  assert.equal(resolved, '/fake/node_modules/@wyrd-company/deck-linux-x64/bin/deck');
});

test('launcher forwards termination and returns nonzero when package or binary is missing', () => {
  const proc = new EventEmitter();
  const child = new EventEmitter();
  let killed;
  child.kill = (signal) => { killed = signal; };
  launcher.run([], {
    processObject: proc,
    binary: '/fake/bin/deck',
    exists: () => true,
    spawn: () => child,
    platform: 'linux',
  });
  proc.emit('SIGTERM');
  assert.equal(killed, 'SIGTERM');
  child.emit('exit', null, 'SIGTERM');
  assert.equal(proc.exitCode, 143);
  assert.equal(proc.listenerCount('SIGTERM'), 0);

  const missingPkgProc = {};
  const errors = [];
  launcher.run([], {
    processObject: missingPkgProc,
    platform: 'linux',
    arch: 'x64',
    resolve: () => { throw new Error('MODULE_NOT_FOUND'); },
    error: (msg) => errors.push(msg),
  });
  assert.equal(missingPkgProc.exitCode, 1);
  assert.match(errors[0], /@wyrd-company\/deck-linux-x64/);

  const missingBinProc = {};
  launcher.run([], {
    processObject: missingBinProc,
    binary: '/nonexistent/deck',
    exists: () => false,
    error: () => {},
  });
  assert.equal(missingBinProc.exitCode, 1);
});

test('build-npm-packages packs launcher and 4 platform packages with exact versions and os/cpu', (t) => {
  const f = makeReleaseFixture(t, '1.2.3');
  const packed = builder.buildPackages({
    version: '1.2.3',
    filesDir: f.filesDir,
    outputDir: f.outDir,
  });
  assert.equal(packed.length, 5);
  assert.deepEqual(
    packed.map((p) => p.filename).sort(),
    [
      'wyrd-company-deck-1.2.3.tgz',
      'wyrd-company-deck-darwin-arm64-1.2.3.tgz',
      'wyrd-company-deck-darwin-x64-1.2.3.tgz',
      'wyrd-company-deck-linux-arm64-1.2.3.tgz',
      'wyrd-company-deck-linux-x64-1.2.3.tgz',
    ],
  );

  // Inspect packed platform package and launcher package.json from the tarballs.
  const inspectDir = path.join(f.dir, 'inspect');
  fs.mkdirSync(inspectDir, { recursive: true });
  const launcherDir = path.join(inspectDir, 'launcher');
  fs.mkdirSync(launcherDir);
  assert.equal(
    spawnSync('tar', ['-xzf', path.join(f.outDir, 'wyrd-company-deck-1.2.3.tgz'), '-C', launcherDir]).status,
    0,
  );
  const packedLauncher = JSON.parse(fs.readFileSync(path.join(launcherDir, 'package/package.json'), 'utf8'));
  assert.equal(packedLauncher.version, '1.2.3');
  assert.equal(packedLauncher.scripts.postinstall, undefined);
  assert.deepEqual(packedLauncher.optionalDependencies, {
    '@wyrd-company/deck-darwin-arm64': '1.2.3',
    '@wyrd-company/deck-darwin-x64': '1.2.3',
    '@wyrd-company/deck-linux-arm64': '1.2.3',
    '@wyrd-company/deck-linux-x64': '1.2.3',
  });

  const platDir = path.join(inspectDir, 'linux-x64');
  fs.mkdirSync(platDir);
  assert.equal(
    spawnSync('tar', ['-xzf', path.join(f.outDir, 'wyrd-company-deck-linux-x64-1.2.3.tgz'), '-C', platDir]).status,
    0,
  );
  const packedPlat = JSON.parse(fs.readFileSync(path.join(platDir, 'package/package.json'), 'utf8'));
  assert.equal(packedPlat.version, '1.2.3');
  assert.deepEqual(packedPlat.os, ['linux']);
  assert.deepEqual(packedPlat.cpu, ['x64']);

  // Execute the launcher resolving the unpacked platform package.
  const nm = path.join(inspectDir, 'node_modules/@wyrd-company');
  fs.mkdirSync(nm, { recursive: true });
  fs.renameSync(path.join(launcherDir, 'package'), path.join(nm, 'deck'));
  fs.renameSync(path.join(platDir, 'package'), path.join(nm, 'deck-linux-x64'));
  if (process.platform === 'linux' && process.arch === 'x64') {
    const result = spawnSync(process.execPath, [path.join(nm, 'deck/bin/deck.js'), 'a b', '--json'], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 7);
    assert.equal(result.stdout, 'a b\n--json\n');
  }
});

test('build-npm-packages rejects checksum mismatch, duplicate checksums, and unsafe tar entries', (t) => {
  const f = makeReleaseFixture(t, '1.2.3');
  const sumsPath = path.join(f.filesDir, 'SHA256SUMS');
  const original = fs.readFileSync(sumsPath, 'utf8');

  // Corrupt checksum
  fs.writeFileSync(sumsPath, original.replace(/^[0-9a-f]{64}/, '0'.repeat(64)));
  assert.throws(
    () => builder.buildPackages({ version: '1.2.3', filesDir: f.filesDir, outputDir: f.outDir }),
    /checksum mismatch/,
  );

  // Duplicate checksum
  const firstLine = original.split('\n')[0];
  fs.writeFileSync(sumsPath, `${original}${firstLine}\n`);
  assert.throws(
    () => builder.buildPackages({ version: '1.2.3', filesDir: f.filesDir, outputDir: f.outDir }),
    /exactly one/,
  );

  for (const entries of [['../deck'], ['/deck'], ['C:/deck'], ['x/../deck'], ['README.md'], ['deck', 'deck']]) {
    assert.throws(() => builder.validateArchiveEntries(entries));
  }
  for (const badVersion of ['v1.2.3', '01.2.3', '../1']) {
    assert.throws(() => builder.validateVersion(badVersion), /SemVer/);
  }
});
