---
title: Configure deck
product: deck
---

# Configure deck

Both the `deck` CLI and the `deck` service read all settings from a single YAML document. Start from the validated, annotated [client configuration example](examples/client.yml) or [service configuration example](examples/service.yml), replacing the public sample keys and invented IDs with your own before connecting.

For every field's exact schema type, pattern, default, and validation rule, see [Configuration reference](configuration-reference.md).

## Client

By default `deck` loads `.config/deck/config.yml` under the home directory recorded in the OS user database. Pass `--config <path>` to use a different file. The directory containing the configuration file must be writable unless `store.path` selects another absolute path, because `deck` creates `deck.db` beside it to store session affinity, read cursors, and send records.

| Setting | What to put there |
| --- | --- |
| `service.address` | The service's SSH host and port, such as `deck.example.internal:2222`. |
| `service.host_key` | The complete public line printed by `deck service host-key`, supplied by the service operator. |
| `service.timeout` | Connection and unary RPC timeout (default `15s`). `listen` uses its own `--timeout`. |
| `vault.address` | The client's OpenBao or Vault socket or URL. |
| `key.mount`, `key.name` | The Transit mount (default `transit`) and ed25519 key name used to sign SSH handshakes. |
| `session.variables` | Ordered environment variable names identifying a session; the first populated variable is primary and all populated identifiers are stored. |
| `channels.default` | A channel alias or `[<bot>/]<channel_id>` used by `deck post` when no channel argument is given. |
| `channels.allow`, `channels.deny` | Optional local restrictions narrowing service grants; deny wins over allow. |
| `aliases.channels` | Friendly names mapped to `[<bot>/]<channel_id>`. |
| `aliases.users`, `aliases.roles` | Friendly names mapped to Discord user and role snowflakes for mentions. |
| `personas`, `default_persona` | Named embed authors and the default persona applied on sends. |

Unqualified channel IDs work when the service can resolve one granted bot; qualify with `<bot>/<channel_id>` when your key holds grants across multiple bots. Thread arguments also accept Discord thread URLs. Copy IDs with Discord's Developer Mode enabled under **User Settings -> Advanced**.

Validate the file offline and verify connectivity and grants:

```sh
deck config validate --config ./client.yml
deck channels --config ./client.yml
```

`deck config validate` checks the schema and cross-field alias/persona references without contacting Vault, the service, or Discord, printing `ok ./client.yml` on success or exiting `2` naming every invalid field. `deck channels` confirms SSH authentication and prints your granted channels.

### Sessions

For an agent harness, configure its ambient identifier variable names in `session.variables`, for example `[T3CODE_THREAD_ID, CLAUDE_CODE_SESSION_ID]`. Pass `--session <name>=<value>` to override environment detection from any shell:

```sh
deck post --session conversation=release --title 'Release' --text 'Ready?'
deck read --session conversation=release
```

With no populated variable and no `--session` override, commands share a default session that `deck resolve` leaves out. Keep using the same config, SQLite store, and identifiers when returning to a conversation. See [Sessions, cursors, and local state](sessions-and-cursors.md) for how affinity and cursors work.

## Service

The default service configuration path is `/etc/deck/config.yml`. The service requires a JetStream-enabled NATS server, OpenBao or Vault KV v2 access, and at least one Discord bot. See [Run and operate the deck service](service.md) for Discord and NATS setup and [Authenticate clients and the service](authentication.md) for keys and grants.

| Setting | What to put there |
| --- | --- |
| `listen.ssh`, `listen.health` | Listener addresses (defaults `:2222` and `:8080`). |
| `vault.kv_mount` | Default KV v2 mount for secret references (default `secret`). |
| `host_key` | KV reference holding an unencrypted OpenSSH ed25519 private key. |
| `nats.servers` | NATS server URLs without embedded credentials. |
| `nats.creds` | KV reference containing the complete NATS JWT `.creds` file. |
| `nats.ca_file` | Optional absolute path to a PEM CA bundle (requires TLS and adds the bundle to system roots). |
| `nats.subject_prefix` | Event subject prefix (default `deck`). |
| `nats.stream` | Stream name (`DECK`), retention (`168h`), duplicate window (`2m`), replicas (`1`), and `manage` (`true`). |
| `nats.threads` | Registry bucket (`deck-threads`), optional inactivity sweep `max_age`, replicas (`1`), and `manage` (`true`). |
| `bots` | Unique bot names and KV references for their Discord tokens. |
| `keys` | Unique client names, OpenSSH ed25519 public keys, and bot/server/parent-channel grants. |

Every secret reference has `path` and `field`, plus an optional `mount` overriding `vault.kv_mount`. The service loads secrets once at startup; inline tokens, credentials, and host private keys are rejected by the schema. With `nats.stream.manage: true`, startup creates a missing stream and updates its settings; with `manage: false`, provision the stream yourself. The thread bucket must keep history `1` and no bucket-level TTL even when `nats.threads.max_age` is configured. Restart the service after changing configuration or rotating a secret.

List multiple independently reachable addresses in `nats.servers` for startup failover. When a native NATS connection negotiates TLS after `INFO`, `deck` learns cluster addresses only after TLS and NATS authentication succeed; if one server rejects the connection before then, `deck` tries the other configured addresses. For TLS, use DNS names covered by server certificates (or IP addresses with matching IP SANs). A cluster IP discovered through a DNS seed is verified against the inherited DNS name, and every configured or discovered server must accept the same `nats.creds` credential.

Validate the service file offline before starting:

```sh
deck service validate --config ./service.yml
```

Validation prints `ok ./service.yml` when valid or exits `2` naming every invalid field path.

## Vault connections and authentication

Both client and service configs accept `unix:///absolute/path.sock`, `https://host:port`, or `http://` on a loopback host (`localhost`, `127.x.x.x`, `[::1]`). For an OpenBao or Vault Agent socket that injects its own token, omit `vault.auth`. For direct connections, configure either `vault.auth.token_file` or `vault.auth.approle` (`role_id`, `secret_id_file`, and optional `mount`). All credential and CA file paths must be absolute. HTTPS uses system roots plus `vault.ca_file` when set; `vault.namespace` selects a namespace.

`deck` reads no `${VARIABLE}` interpolations and ignores `DECK_*`, `VAULT_*`, `BAO_*`, `HOME`, `USER`, and `XDG_CONFIG_HOME`. Its OpenBao/Vault and Discord REST HTTP clients disable HTTP proxy environment variables (note: the service's Discord gateway WebSocket currently uses disgo's default dialer, which honors `HTTPS_PROXY`/`HTTP_PROXY`). Only environment variable names explicitly listed in `session.variables` are read. See [Configuration reference](configuration-reference.md) for the complete schema and downloadable definitions.
