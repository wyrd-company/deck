# deck

Install with `npm install --global @wyrd-company/deck` or `pnpm add --global @wyrd-company/deck` (Node.js 22+, Linux or macOS, x64 or arm64). The native `deck` executable is delivered through platform-specific optional dependency packages (`@wyrd-company/deck-linux-x64`, `@wyrd-company/deck-linux-arm64`, `@wyrd-company/deck-darwin-x64`, `@wyrd-company/deck-darwin-arm64`), so installation requires no lifecycle or `postinstall` scripts and works with both `npm` and `pnpm`.

Run `deck --version`. Configure `~/.config/deck/config.yml`, or pass `--config`. The CLI uses a service; bot tokens stay on that service. See the [installation and configuration guide](https://github.com/wyrd-company/deck#install).
