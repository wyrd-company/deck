---
title: Install deck
product: deck
---

# Install deck

Install the `deck` CLI on Linux or macOS (x86-64 or ARM64), or run the `deck` service container on Linux (amd64 or arm64). Both read a single YAML configuration file.

## Homebrew

Install the CLI from the Wyrd Company tap and verify the version:

```sh
brew install wyrd-company/tools/deck
deck --version
```

The formula lives in [wyrd-company/homebrew-tools](https://github.com/wyrd-company/homebrew-tools). Homebrew's core `deck` formula is a different program with the same name. If it is installed, remove it first because formulae with the same name from different taps cannot be installed together:

```sh
brew uninstall deck
brew install wyrd-company/tools/deck
```

## npm

With Node.js 22 or newer and `tar` installed:

```sh
npm install --global @wyrd-company/deck
deck --version
```

The install script downloads the package version's exact GitHub release archive for the host's OS and CPU, verifies it against `checksums.txt`, and installs the native executable. npm lifecycle scripts must be enabled; if your policy disables them, run `node install.js` in the installed package directory or install from a release archive instead.

## APT, RPM and AUR

The APT and RPM packages are named `wyrd-deck`, and the AUR package is `wyrd-deck-bin`; the installed command is `deck`. Ubuntu, Debian, and the AUR ship a different program as `deck` and `deck-bin`, so `wyrd-deck` conflicts with them because both install `/usr/bin/deck`.

The APT and RPM packages also install an example client configuration at `/usr/share/doc/wyrd-deck/client.example.yml`. The AUR package installs the CLI only; download the [annotated client example](examples/client.yml) to get started. Run the service with its container image.

### APT

On Debian or Ubuntu, add the repo.wyrd.foo signing key and repository, then install the package:

```sh
sudo install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://repo.wyrd.foo/pubkey.asc |
  sudo tee /etc/apt/keyrings/wyrd-company.asc >/dev/null
echo "deb [signed-by=/etc/apt/keyrings/wyrd-company.asc] https://repo.wyrd.foo/apt stable main" |
  sudo tee /etc/apt/sources.list.d/wyrd-company.list >/dev/null
sudo apt update
sudo apt install wyrd-deck
```

### RPM

On Fedora, RHEL, or a compatible `dnf` system, add the repository definition and install the package (`dnf` prompts to accept the signing key the first time):

```sh
sudo curl -fsSL https://repo.wyrd.foo/wyrd.repo -o /etc/yum.repos.d/wyrd.repo
sudo dnf install wyrd-deck
```

The repository setup is maintained in [repo.wyrd.foo](https://github.com/wyrd-company/repo.wyrd.foo#apt).

### AUR

With an AUR helper:

```sh
paru -S wyrd-deck-bin
```

### Upgrading from the `deck` package

Releases up to `0.1.2` published the DEB and RPM packages as `deck`. Because `wyrd-deck` conflicts with `deck`, switch packages in one step. On Debian or Ubuntu, `apt` removes `deck` once you confirm:

```sh
sudo apt install wyrd-deck
```

On Fedora or another `dnf` system, swap the packages (or pass `--allowerasing`):

```sh
sudo dnf swap deck wyrd-deck
```

Your configuration files are outside the package and stay untouched.

## Release archives

Download an archive and `checksums.txt` from the same [GitHub release](https://github.com/wyrd-company/deck/releases). Archives are named `deck_<version>_<os>_<cpu>.tar.gz`, where `<os>` is `linux` or `darwin` and `<cpu>` is `x86_64` or `aarch64`. Replace `<version>` (shown as `1.2.3` below) with the release you downloaded and verify the checksum before extracting:

```sh
grep '  deck_1.2.3_linux_x86_64.tar.gz$' checksums.txt | sha256sum --check &&
  tar -xzf deck_1.2.3_linux_x86_64.tar.gz &&
  mkdir -p "$HOME/.local/bin" &&
  install -m 0755 deck "$HOME/.local/bin/deck"
```

On macOS use `shasum -a 256 --check` in place of `sha256sum --check`. Ensure the installation directory is on `PATH`. Each archive includes `client.example.yml`, `service.example.yml`, `README.md`, and `LICENSE`.

## Verify the CLI and initial config

Copy the archive's `client.example.yml` or download the [annotated client example](examples/client.yml) to `~/.config/deck/config.yml`, fill in your service address, host key, Transit identity, and channel settings, then validate it:

```sh
deck --version
deck config validate
```

`deck` resolves the default home directory from the OS user database (`/etc/passwd` on Linux, directory service on macOS); `HOME`, `USER`, and `XDG_CONFIG_HOME` do not select configuration. Pass `--config <path>` when you want an explicit path. See [Configure deck](configuration.md) and [Configuration reference](configuration-reference.md) for all fields.

## Service container image

The service image is `ghcr.io/wyrd-company/deck` for Linux `amd64` and `arm64`. Pin an exact release tag (shown as `1.2.3` below), configure a file from the [annotated service example](examples/service.yml), and mount it read-only:

```sh
docker run --rm --name deck \
  -p 2222:2222 -p 8080:8080 \
  --mount type=bind,src="$(pwd)/config.yml",dst=/etc/deck/config.yml,readonly \
  ghcr.io/wyrd-company/deck:1.2.3
```

The container runs as UID/GID `10001`; mounted config files, token files, and OpenBao sockets must be readable by that identity. Mount any configured OpenBao socket or token file at its configured path as shown in [Run and operate the deck service](service.md#container). The service requires outbound access to Discord, NATS, and OpenBao or Vault, and keeps persistent state in NATS with no data volume.

The image runs `deck service start --config /etc/deck/config.yml` and checks health with `deck service health --config /etc/deck/config.yml` every 10 seconds (3 retries, 60-second startup period). See [Service startup, transport, and recovery](service-architecture.md) for the exact startup and health check behavior, and continue with [Send your first message](getting-started.md).
