---
title: Service startup, transport, and recovery
product: deck
---

# Service startup, transport, and recovery

The `deck` service is a stateless container process that bridges authenticated SSH clients, Discord bots, OpenBao or Vault secrets, and NATS JetStream. Persistent service state lives entirely in NATS (the activity stream and the touched-thread registry bucket), so the container needs no data volume.

## Startup sequence and secret loading

When `deck service start` runs, it performs startup steps in a strict sequence before opening network listeners:

1. Load and validate the YAML configuration file strictly against the service schema and cross-field rules. Invalid configuration exits `2`.
2. Open the OpenBao or Vault client and read NATS credentials from KV v2.
3. Connect to NATS and, when `manage: true` is configured, create or update the JetStream activity stream and the thread registry KV bucket.
4. Load existing touched-thread entries from the registry bucket and start watching it for updates.
5. Start the in-memory activity index replay over the JetStream stream headers and initialize the JetStream publisher.
6. Read every configured bot token serially from KV v2 (each secret path is read once even when multiple fields reference it) and initialize each Discord client.
7. Open every bot's Discord gateway session.
8. Read the service's ed25519 SSH host private key once from KV v2 into memory.
9. Open the SSH listener (`listen.ssh`) and HTTP health listener (`listen.health`).

Any failure after configuration validation logs a structured JSON line to stderr naming the step, configuration field, and config file path, then exits `1`. Secret values, bot tokens, message contents, and Discord response bodies are never written to logs. Because the host key and credentials are loaded once at startup, restart the service whenever configuration or secrets change.

## SSH subsystem transport and connection limits

Clients talk to `deck.v1.DeckService` over an authenticated SSH connection rather than separate gRPC TLS:

- **Authentication:** The service presents its configured ed25519 host key, accepts only public-key authentication with username `deck`, and refuses shell, exec, and port-forwarding requests. Clients pin the exact `service.host_key` and never read `known_hosts`.
- **Subsystem identity:** Each client opens the `deck` SSH subsystem channel. The service derives the client's configured key name directly from the successfully authenticated SSH session key and attaches it to the gRPC transport credentials. Every RPC enforces that key's configured bot, server, and channel grants before contacting Discord.
- **Message sizes and keepalives:** Both client and server permit gRPC messages up to 64 MiB. While a call such as `deck listen` stays open, the client sends gRPC keepalive pings every 30 seconds (with a 10-second timeout); the server permits pings every 15 seconds or slower even when no stream is open.
- **Timeouts and concurrency:** Unauthenticated SSH handshakes are bounded by an absolute 30-second timeout. Authenticated SSH connections have a 10-minute idle timeout, allow up to 4 session channels per SSH connection, and allow up to 32 concurrent gRPC streams per channel. Client non-listen RPCs are bounded by `service.timeout` (default `15s`).

## Touched threads, settling buffer, and component acknowledgements

Only threads recorded in the NATS KV registry bucket (`nats.threads.bucket`, default `deck-threads`) produce events. Each entry (`threads.<thread_id>`) records the thread's single owning bot, parent channel, server ID, touching client keys, recovery boundary (`last_message_id`), and latest activity timestamp (`active_at`).

- **One bot per touched thread:** If multiple configured bots can see a thread, only the bot recorded in its registry entry publishes its messages and poll votes. Component interactions are acknowledged and published by the bot Discord delivers them to (the bot that sent the component message).
- **Settling buffer:** Discord's gateway can deliver a new forum starter or an immediate reply before the REST call that created the thread returns. The service buffers gateway events for unregistered thread channels whose snowflake is under 10 seconds old (up to 1,000 events per bot) and releases them as soon as registration lands.
- **Immediate component acknowledgement:** Discord requires component interactions to be acknowledged within 3 seconds. The service immediately answers every component interaction on a deck bot with a deferred message update before publishing the event to JetStream, so users never see "This interaction failed".
- **Registry expiry:** The bucket itself has history `1` and no bucket-level TTL. When `nats.threads.max_age` is set, an hourly sweep deletes thread entries whose `active_at` is older than that duration; the `stream.generation` metadata key is never expired.

## Activity index, gateway recovery, and stream generations

The service keeps an in-memory activity index fed by a headers-only ordered JetStream consumer over `<prefix>.>`. Unread counts read only this index and make zero Discord or NATS calls per thread.

- **Gateway gap recovery:** When a bot reconnects with a fresh Discord `READY` session (for example after service downtime or a session that could not resume), the service snapshots each registered thread's `last_message_id` boundary, waits for guild readiness and index replay, reads missed messages from Discord after each boundary, publishes them to JetStream, and advances the boundary. Component uses and poll votes during downtime cannot be read back from Discord and are lost.
- **Publish retries:** Failed JetStream publishes retry with backoff while the service runs (up to 10,000 queued gateway activities). A thread's recovery boundary never advances past unacknowledged messages, so a restart recovers missed messages from Discord.
- **Stream generations and epochs:** The registry key `stream.generation` stores `{epoch, created}`. Whenever the stream's creation time changes or sequences drop below the index, the service allocates a new epoch, discards stale index entries, and replays the stream from sequence 1. Deleting a stream while the service runs marks the index `missing` and returns `UNAVAILABLE` until the stream is recreated or the service restarts; restoring a snapshot preserves the old creation time and requires the stop-first procedure in [Run and operate the deck service](service.md#deleting-recreating-or-restoring-the-event-stream).

## Health checks and graceful shutdown

The HTTP health listener (`listen.health`, default `:8080`) exposes two endpoints:

- `GET /livez` returns HTTP `200` (`{"status":"ok"}`) while the process is running.
- `GET /healthz` returns HTTP `200` only when every configured bot's gateway is `Ready`, the NATS connection is `CONNECTED`, and the activity index is `ready`. Otherwise it returns HTTP `503` with a JSON body naming each check (`bots`, `nats`, and `index`, where `index` is one of `ready`, `replaying`, `unavailable`, or `missing`).

The container image runs `deck service health --config /etc/deck/config.yml` every 10 seconds with 3 retries and a 60-second startup period (covering initial headers-only index replay). On `SIGTERM` or `SIGINT`, the service closes the SSH listener, cancels open RPCs and joins their handlers, closes Discord gateways, gives in-flight gateway callbacks (1s), process-owned sends in flight (1.5s), pending publishes (1.5s), dirty registry writes (1.5s), and NATS drain (1.5s) bounded shutdown budgets within 10 seconds, and exits `0`.

## Related documentation

- [Run and operate the deck service](service.md) for deployment, permissions, container setup, and stream recovery steps.
- [Configuration reference](configuration-reference.md) for every service configuration field and default.
- [Event delivery and SSH gRPC transport](event-delivery-and-transport.md) for developer details on events and gRPC calls.
