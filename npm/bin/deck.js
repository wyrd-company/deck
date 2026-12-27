#!/usr/bin/env node

"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const FORWARDED_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

const PLATFORM_PACKAGES = Object.freeze({
  "linux:x64": "@wyrd-company/deck-linux-x64",
  "linux:arm64": "@wyrd-company/deck-linux-arm64",
  "darwin:x64": "@wyrd-company/deck-darwin-x64",
  "darwin:arm64": "@wyrd-company/deck-darwin-arm64",
});

function platformPackage(platform = process.platform, arch = process.arch) {
  const pkg = PLATFORM_PACKAGES[`${platform}:${arch}`];
  if (!pkg) {
    throw new Error(
      `unsupported platform ${platform}/${arch}; supported platforms are linux/x64, linux/arm64, darwin/x64, darwin/arm64`,
    );
  }
  return pkg;
}

function executablePath(
  platform = process.platform,
  arch = process.arch,
  resolve = require.resolve,
) {
  const pkg = platformPackage(platform, arch);
  const manifestPath = resolve(`${pkg}/package.json`);
  const binaryName = platform === "win32" ? "deck.exe" : "deck";
  return path.join(path.dirname(manifestPath), "bin", binaryName);
}

function run(argv = process.argv.slice(2), options = {}) {
  const processObject = options.processObject || process;
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const exists = options.exists || fs.existsSync;
  const spawnProcess = options.spawn || spawn;
  const printError = options.error || console.error;

  let binary = options.binary;
  if (!binary) {
    let pkg;
    try {
      pkg = platformPackage(platform, arch);
    } catch (error) {
      printError(`deck: ${error.message}`);
      processObject.exitCode = 1;
      return null;
    }
    try {
      binary = executablePath(platform, arch, options.resolve);
    } catch {
      printError(
        `deck: platform package ${pkg} is not installed; reinstall @wyrd-company/deck without --no-optional or use a GitHub release archive`,
      );
      processObject.exitCode = 1;
      return null;
    }
  }

  if (!exists(binary)) {
    printError(
      "deck: native executable is missing; reinstall @wyrd-company/deck or use a GitHub release archive",
    );
    processObject.exitCode = 1;
    return null;
  }

  const child = spawnProcess(binary, argv, { argv0: "deck", stdio: "inherit" });
  const handlers = new Map();
  const cleanup = () => {
    for (const [signal, handler] of handlers) {
      processObject.removeListener(signal, handler);
    }
  };

  if (platform !== "win32") {
    for (const signal of FORWARDED_SIGNALS) {
      const handler = () => child.kill(signal);
      handlers.set(signal, handler);
      processObject.on(signal, handler);
    }
  }

  child.once("error", (error) => {
    cleanup();
    printError(`deck: ${error.message}`);
    processObject.exitCode = 1;
  });
  child.once("exit", (code, signal) => {
    cleanup();
    if (signal) {
      const number = os.constants.signals[signal];
      processObject.exitCode = number ? 128 + number : 1;
    } else {
      processObject.exitCode = code ?? 1;
    }
  });
  return child;
}

if (require.main === module) {
  run();
}

module.exports = {
  FORWARDED_SIGNALS,
  PLATFORM_PACKAGES,
  executablePath,
  platformPackage,
  run,
};
