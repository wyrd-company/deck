---
title: Event delivery and SSH gRPC transport
product: deck
---

# Event delivery and SSH gRPC transport

Developers integrate with `deck` through two public surfaces: the NATS JetStream activity stream (for relays and event consumers) and the `deck.v1.DeckService` gRPC API over the `deck` SSH subsystem (for custom clients). Both surfaces share the same `deck.v1.Activity` contract.

## JetStream event delivery model

The service publishes one JetStream message for every activity in a touched thread: user messages, component interactions (button presses and select menus), and poll votes (added or removed). Threads that no client key has posted or replied in through `deck` produce no events.

- **At-least-once delivery:** Every message in a touched thread that the thread's owning bot can read reaches JetStream at least once (either live from Discord's gateway or via gateway-gap recovery after downtime). A message may arrive more than once—for example during recovery or retry after the stream's duplicate window—so consumers must deduplicate by `id`.
- **Live-only interactions:** Component interactions and poll votes are delivered only when received live from Discord's gateway; Discord provides no history endpoint to backfill them after a gateway outage.
- **Unique poll-vote IDs:** Because Discord does not assign snowflakes to individual poll votes, the service synthesizes a snowflake from the millisecond the vote arrived plus a per-process counter. Adding, removing, and re-adding a vote produces three distinct events, each with its own `id`.
- **Single publisher per thread:** Every touched thread has one owning bot in the registry, so overlapping bots in the same server never duplicate messages or poll votes. Deck's own sent messages (Discord types `0` and `19`) are published solely by the send path with `sent_by`, `sender_key`, and `nonce`; gateway and recovery copies of those bot messages are dropped, while Discord's type `46` poll-result messages are published normally.
- **Protojson encoding:** Event payloads are UTF-8 `protojson` encodings of `deck.v1.Activity` with proto field names (`UseProtoNames: true`). Zero-valued fields are omitted (absent `message.type` means `0`; absent `author.bot` means `false`), `uint64` values such as snowflakes and file sizes are serialized as decimal strings, timestamps are UTC RFC 3339 strings, and insignificant whitespace varies across runs. Parse the JSON rather than comparing raw bytes.
- **Expiring attachment URLs:** Event payloads carry the Discord CDN attachment URL observed when the message arrived, which eventually expires. Calling `ListUnread` or `ListHistory` over gRPC refreshes attachment URLs from Discord when reachable.

## Event headers and stream ordering

Every JetStream message carries headers (`Nats-Msg-Id`, `Deck-Kind`, `Deck-Activity-Id`, `Deck-Schema`, plus message and deck-send metadata; see [Activity event reference](activity-events.md#nats-message-headers)). The service's own in-memory activity index replays headers only, without fetching message bodies.

Events on the stream are ordered by publication order (stream sequence). Consumers that need chronological Discord order should sort by `id` (snowflake order). Use a durable JetStream consumer when your relay must catch up after downtime, and acknowledge each event only after your wake action succeeds.

## Calling `deck.v1.DeckService` over SSH

Custom clients connect to the service's SSH listener (`listen.ssh`) and speak standard HTTP/2 gRPC inside an SSH subsystem channel:

1. Dial TCP to `service.address` and complete an SSH handshake as username `deck` using an ed25519 public key registered under the service's `keys`. Pin the exact server host key (`service.host_key`).
2. Open an SSH session channel and request the `deck` subsystem. Shell, exec, and port forwarding are refused.
3. Wrap the SSH channel as a `net.Conn` and pass it as the custom dialer for an insecure gRPC client connection (SSH already provides encryption and mutual authentication).
4. Set both client send and receive gRPC message size limits to 64 MiB (`67108864` bytes); default 4 MiB gRPC client limits reject large `ListUnread` responses or file attachments.
5. Configure gRPC keepalive pings (the CLI pings every 30 seconds with a 10-second timeout while a call is open; the server allows pings every 15 seconds or slower even with no stream open) so long-running `Listen` streams stay alive past the 10-minute SSH idle timeout.

Every RPC executes under the grants of the SSH key that authenticated the connection; no RPC carries separate credentials or session IDs.

## Idempotent sends and nonces

`Post` and `Reply` take a client-generated `nonce` (1 to 25 ASCII letters or digits, unique per send for that client key). The service deduplicates repeats keyed by `(sender_key, nonce)`:

- While the first send is in flight, a repeat waits for it and returns the same outcome.
- While the event stream retains a message published by that send (default `168h`), a repeat returns the original `Thread`, `Activity`, starting `StreamPosition`, and any `poll_error` without sending again, even across service restarts.
- For `Reply` and text-channel `Post`, the service also passes a derived nonce with Discord's `enforce_nonce` so Discord returns the original message if it remembers the send.
- Discord does not support `enforce_nonce` on forum posts. If Discord's response to a forum `Post` is lost, the service cannot verify whether the post landed and returns `UNAVAILABLE`. Callers must inspect Discord before repeating with the same nonce.

## Related documentation

- [Activity event reference](activity-events.md) for the complete generated event schema, headers, and downloadable examples.
- [gRPC API reference](grpc-api.md) for the complete generated `deck.v1.DeckService` RPC, message, enum, and error reference.
- [Subscribe to events and resolve sessions](events.md) for configuring a JetStream relay with `deck resolve`.
- [Sessions, cursors, and local state](sessions-and-cursors.md) for how client stores and cursors work.
