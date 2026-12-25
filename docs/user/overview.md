---
title: How deck works
product: deck
---

# How deck works

`deck` is an agent-friendly Discord client split into two parts: a lightweight CLI that runs beside your local sessions, and a separate service that holds Discord bot tokens, maintains gateway connections, and publishes thread activity to NATS JetStream.

## Why the client and service are separate

Letting an automated agent hold a Discord bot token directly exposes every server and channel that bot can access. `deck` keeps bot tokens, NATS credentials, and the SSH host private key inside the service (read from OpenBao or Vault KV v2 at startup). The CLI never holds a bot token or a private SSH key: it authenticates over SSH using an ed25519 Transit key in OpenBao or Vault and can only reach the bots, servers, and parent channels explicitly listed in that key's service-side grants.

## Core concepts

- **Client key and grants:** Each client authenticates with a Transit ed25519 key registered on the service under a unique name. Grants restrict every RPC—sending, listing channels, reading history, and receiving unread counts—to specific bots, servers, and parent channels. Clients can narrow those grants further with local `channels.allow` and `channels.deny` rules.
- **Touched threads:** Every `deck post` creates a Discord thread (a forum post in forum/media channels, or a message with a public thread started from it in text/announcement channels). Posting or replying records the thread as touched by that client key in the service's NATS KV thread registry. Only touched threads publish activity to JetStream; mentioning a bot in an untouched thread or reading its history does not touch it.
- **Activity:** One new event in a touched thread—a Discord message, a component interaction (button press or select menu choice on a message `deck` sent), or a poll vote (added or removed). Every activity has a snowflake ID and uses the same `deck.v1.Activity` shape in both the gRPC API and JetStream events.
- **Sessions and local affinity:** A session identifies the local program the CLI acts for, detected from configured environment variables (`session.variables`) or overridden with `--session NAME=VALUE`. Thread associations, read cursors, and own-send records live in a local SQLite database (`deck.db`) on the client machine so an offline relay can run `deck resolve` without contacting the service.
- **Cursors and unread activity:** Each session tracks a stream position `(epoch, sequence)` per thread. After every session command, `deck` reports unread activity (all retained events after the cursor except the session's own sends and non-conversation system messages) on stderr as `unread:` or in the JSON `unread` object.
- **Personas:** A configured display name and optional icon URL rendered as the author of a leading embed on posts and replies, while Discord still attributes the underlying message to the bot and keeps explicit mentions outside the embed.

## Where to go next

- Follow the hands-on walkthrough in [Send your first message](getting-started.md).
- Install the CLI or service container in [Install deck](install.md).
- Learn how local SQLite state and cursors behave in [Sessions, cursors, and local state](sessions-and-cursors.md).
- Understand service startup, transport, and recovery in [Service startup, transport, and recovery](service-architecture.md).
- Build a JetStream relay or custom gRPC client starting from [Build an event relay](event-relay-tutorial.md).
