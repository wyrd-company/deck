---
title: Subscribe to events and resolve sessions
product: deck
---

# Subscribe to events and resolve sessions

The `deck` service publishes activity in touched Discord threads to NATS JetStream so external relays and consumers can react to messages, button presses, select-menu choices, and poll votes without holding Discord bot credentials.

## Subscribe to JetStream activity

Events are published to `<prefix>.<server_id>.<channel_id>.<thread_id>`, where `<prefix>` is `nats.subject_prefix` (default `deck`) and the three IDs are decimal Discord snowflakes for the server, parent channel, and thread. For example:

```text
deck.1287000000000000001.1287000000000000002.1571484634081529857
```

Use a durable JetStream consumer subscribed to `deck.*.*.*` (or narrowed by server/channel wildcard such as `deck.<server_id>.>`) so your relay catches up after downtime; a plain core NATS subscription sees only live traffic. Acknowledge each message only after your handler finishes waking its target sessions, and deduplicate redelivery by the activity's `id`.

Each payload is a UTF-8 `protojson` encoding of `deck.v1.Activity` with `snake_case` field names and string snowflakes. Download the published [Activity JSON Schema](definitions/events.activity.schema.json) and validated sample payloads for every event kind:

- [Message reply (`examples/message.json`)](examples/message.json)
- [Deck-sent post with persona and poll (`examples/deck-post.json`)](examples/deck-post.json)
- [Button or select-menu component interaction (`examples/component.json`)](examples/component.json)
- [Poll vote added or removed (`examples/poll-vote.json`)](examples/poll-vote.json)

For every field, header, and delivery guarantee, see [Activity event reference](activity-events.md) and [Event delivery and SSH gRPC transport](event-delivery-and-transport.md).

## Resolve events to local sessions

Pass an incoming event JSON payload to `deck resolve --event - --json` on the client machine:

```sh
deck resolve --config /path/to/client.yml --event - --json < activity.json
```

```json
{"sessions":[{"primary":"T3CODE_THREAD_ID","identifiers":[{"name":"T3CODE_THREAD_ID","value":"thread-42"}],"touched_at":"2026-11-15T11:18:53Z"}]}
```

- `deck resolve` opens the local SQLite affinity store read-only without contacting the service, OpenBao/Vault, or Discord, and makes no unread report.
- It returns matching identified sessions ordered most recently sent to first, leaving out the session that sent the message itself (matched by `sender_key` and `nonce`) and any default session without identifiers.
- Use `deck resolve <thread>` (without `--event`) to inspect thread affinity without own-event filtering.
- Both forms exit `0` with an empty `sessions` list when no session matches, and exit `2` on an invalid event payload.

Keep the relay's `client.yml` pointed at the same `store.path` that your agent sessions write to. Because a thread is linked to a session only after the first successful send returns, an immediate reply during that first send may not yet resolve to a session (see [Sessions, cursors, and local state](sessions-and-cursors.md#the-first-send-wake-window)).

## Wire a relay adapter (for example Trowel)

Configure your relay—such as [Trowel](https://wyrd.foo/docs/trowel/configuration)—to consume `deck.*.*.*`, pipe each raw JetStream payload to stdin, and invoke a local adapter script:

```sh
#!/bin/sh
set -eu
sessions=$(deck resolve --config /path/to/client.yml --event - --json)
printf '%s\n' "$sessions" | /path/to/wake-sessions
```

Replace `/path/to/client.yml` with the client configuration sharing the sessions' SQLite store and `/path/to/wake-sessions` with your harness adapter. Your adapter reads the `sessions` array (each entry holds ordered `identifiers` with `name` and `value`) and wakes each matching session. Always treat Discord event content and session values as untrusted data—pass them via argument arrays, never shell interpolation. Treat an empty `sessions` array as a successful no-op, and return a non-zero exit status if resolution or waking fails so JetStream redelivers the message.

## Verify the relay offline

Walk through a complete offline validation and relay test against synthetic data in [Build an event relay](event-relay-tutorial.md), or check `deck resolve` exit codes and options in [Command-line reference](command-line.md#deck-resolve).
