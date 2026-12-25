---
title: Authenticate clients and the service
product: deck
---

# Authenticate clients and the service

Clients authenticate SSH connections using ed25519 keys held in OpenBao or Vault Transit so private keys never leave the secret store. The service authenticates itself with an ed25519 SSH host key read from OpenBao or Vault KV v2 and enforces per-client grants on every RPC.

## Set up a client Transit key

Create an ed25519 Transit key on your chosen mount:

```sh
bao secrets enable -path=identities transit
bao write identities/keys/agent type=ed25519
```

Point your client configuration at the OpenBao or Vault endpoint and Transit key (this snippet is part of a client file; start from the complete [annotated client example](examples/client.yml)):

```yaml
vault:
  address: unix:///run/vault/agent.sock
key:
  mount: identities
  name: agent
```

For a direct Vault connection instead of an authenticating socket proxy, configure `vault.auth.token_file` or `vault.auth.approle`. `deck` reads no `VAULT_*`, `BAO_*`, proxy, or TLS environment variables; see [Configuration reference](configuration-reference.md) for every Vault option.

Give the client's Vault policy `read` on `identities/keys/agent` and `update` on `identities/sign/agent`, then print the client's public key line and fingerprint:

```sh
deck config key --config /path/to/client/config.yml
```

```text
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDJBAVStrSM+G5/wGNI7sSyA1HkajqVZEN/xUSQHp+j6 deck:agent
SHA256:l/nv7oTOpsWFYW3nQ0DQ/9wU8fLohsqt66JjgrF00AA
```

## Register the client key and grants on the service

Add the printed public-key line under `keys` in the service configuration, replacing `<printed-public-key>` with the line from `deck config key`:

```yaml
keys:
  - name: agent
    public_key: <printed-public-key>
    grants:
      - bot: helper
        server: "1287000000000000001"
        channels: ["1287000000000000002"]
```

Each grant names a configured bot, one Discord server snowflake, and either an explicit list of parent channel snowflakes or `["*"]` (every channel in that server through that bot). Grants apply uniformly to posting, replying, reading history, listing channels, and receiving activity. Unpermitted or invisible targets return the same `PERMISSION_DENIED` error (CLI exit `3`). Clients can narrow access further with `channels.allow` and `channels.deny`.

## Set up and pin the service SSH host key

Generate an unencrypted OpenSSH ed25519 private key, store it in a KV v2 field, and reference it under `host_key` in `service.yml`:

```sh
ssh-keygen -t ed25519 -N '' -f deck-host
bao kv put -mount=hosts deck/host private_key=@deck-host
```

```yaml
host_key:
  mount: hosts
  path: deck/host
  field: private_key
```

Give the service's Vault policy `read` on `hosts/data/deck/host` alongside its bot-token and NATS-credential paths. The mount must be KV v2. Print the service's public host-key line and fingerprint (this contacts Vault only and never prints private material):

```sh
deck service host-key --config /etc/deck/config.yml
```

Copy the printed `ssh-ed25519 ...` line into `service.host_key` in each client configuration. Clients pin this exact key, ignore `known_hosts`, and fail with exit `1` if the service presents any other key. Both `deck config key` and `deck service host-key` support `--json`, emitting `{"public_key": "...", "fingerprint": "..."}`.

## Rotate keys and verify

Restart the service whenever you change `keys`, grants, or `host_key`:

- **Rotating a client Transit key:** Rotate the key in Transit, run `deck config key`, replace `public_key` under the same client name in `service.yml`, and restart the service. Each connection pins the Transit key version read at handshake start so concurrent rotation cannot split a handshake. Existing own-send recognition continues working across rotations (see [Sessions, cursors, and local state](sessions-and-cursors.md#own-message-recognition-across-rotations-and-renames)).
- **Rotating the service host key:** Store the new key in KV v2, print its public line with `deck service host-key`, update `service.host_key` on clients, and restart the service.

Confirm that authentication and grants work end to end by running:

```sh
deck channels --config /path/to/client/config.yml
```

A successful run prints your granted channels and exits `0`. See [Service startup, transport, and recovery](service-architecture.md#ssh-subsystem-transport-and-connection-limits) for SSH subsystem protocol, keepalive, and timeout details.
