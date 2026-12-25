---
title: Sessions, cursors, and local state
product: deck
---

# Sessions, cursors, and local state

The `deck` service never stores harness session identifiers or per-session read positions. Every association between a Discord thread and a local program lives in the client's SQLite store on the machine where the CLI runs. This design keeps session affinity local to the machine that wakes sessions while allowing several agents to share one client key and one SQLite file safely.

## How sessions are identified

When a session command runs (`post`, `reply`, `inbox`, `read`, `history`, `listen`, `channels`, or `skill`), `deck` determines the active session in one of three ways:

1. **Explicit override:** `--session NAME=VALUE` sets that single identifier and ignores environment variables.
2. **Configured ambient variables:** `deck` reads the exact variable names listed in `session.variables`, in order, keeping every variable that is set and non-empty. The first populated variable is the primary identifier that keys the session in SQLite; all populated identifiers are saved on the session record so `deck resolve` returns the full set.
3. **Default session:** When no variable in `session.variables` is set and `--session` is omitted, the command runs under the shared default session (an empty identifier list). Because the default session has no identifiers, `deck resolve` never returns it to a relay.

Each command updates the stored identifier list for its primary session key to the current populated set. Session affinity is a local convenience for routing replies, not a security boundary: any process with write access to the SQLite file shares that local state.

## The local SQLite store

By default `deck` creates `deck.db` beside the active client configuration file, or at `store.path` when configured. The directory is created with mode `0700` and the database file with mode `0600`.

Because multiple short-lived agent processes on one machine invoke `deck` concurrently, the store enables SQLite write-ahead logging (`WAL`) with a 5-second busy timeout and foreign keys enforced. Writes run in short transactions, and `deck resolve` opens the database read-only so offline relays never block CLI commands or require write permissions.

The store keeps five kinds of local records:

- **Sessions:** Primary key, latest ordered `{name, value}` identifier list, and last-seen timestamp.
- **Threads:** Cached thread metadata (`thread_id`, `bot`, `server_id`, `channel_id`, and `title`) for threads the machine's sessions have touched.
- **Session threads:** Which sessions created or replied in each thread, the session's current read cursor (`cursor_epoch` and `cursor_sequence`), and when the session last sent a message there (`touched_at`, which orders `inbox` and `resolve` results newest-sent first).
- **Sends:** Every post and reply attempted by a session, keyed by `(key_fingerprint, nonce)` with its state (`pending`, `sent`, `failed`, or `unknown`).
- **Post targets:** The original channel target recorded before a `post` RPC leaves the client, preventing a repeated `--nonce` from being reused against a different channel.

## Cursors, stream epochs, and unread counts

A cursor is a stream position `(epoch, sequence)` in the service's JetStream activity stream. Each generation of the stream has its own epoch (Unix nanoseconds when the service started following that generation). Positions within the same epoch order by sequence; positions from different epochs do not order against one another.

- **Starting position:** When `deck post` or a session's first `deck reply` succeeds, the service returns the stream position it observed *before* calling Discord. Starting the cursor there ensures that a human reply published while the send was in flight is still after the cursor and appears as unread.
- **Advancing safely:** `deck read` and `deck listen` (without `--keep-unread`) advance each cursor to the response's `through` position *only after* stdout accepts the entire output. If writing to stdout fails, activity remains unread. Within one epoch, cursor updates never move backward even if two processes read concurrently. When the stream moves to a new epoch (for example after stream recreation), the cursor adopts the new epoch so retained activity is never skipped.
- **Retention horizon:** If a session's cursor is older than the earliest event still retained in JetStream (or comes from a prior epoch), the service flags `horizon_passed`. `deck` appends a note suggesting `deck history <thread_id>` to recover older messages from Discord. Running `deck read` advances the cursor to `through` and clears the horizon warning even when no unread events remain in the stream.

## Own-message recognition across rotations and renames

Before every `post` or `reply` calls the service, `deck` writes a `pending` row to the local `sends` table containing the signing client key's SHA256 fingerprint (`sender_key`) and the send's `nonce` (either randomly generated or passed via `--nonce`). The service stamps both `sender_key` and `nonce` onto the published `Activity` event.

When counting unread activity, listing unread items, or resolving an event for a relay, `deck` matches `(sender_key, nonce)` together against the session's recorded sends:

- **Key rotation or rename:** Rotating a Transit key or renaming the key in the service configuration does not cause a session's earlier messages to reappear as unread, because matching uses the original `sender_key` recorded on each send rather than the client's current key.
- **Other sessions and clients:** Messages sent by a different session on the same machine, or by another client key even with the same nonce, do not match `(sender_key, nonce)` for this session and therefore remain unread and wake relays normally.

## The first-send wake window

A send is written to `sends` *before* calling the service, so a relay calling `deck resolve --event -` immediately excludes the sending session from waking on its own message. However, a thread is only associated with a session in `session_threads` *after* the first successful `post` or `reply` returns a thread ID.

If someone replies to a newly created thread during the narrow window before the client writes the `post` response to SQLite, `deck resolve` finds no session yet and cannot wake it for that event. Because the cursor starts at the pre-send position, that reply is not lost: it still appears as unread on the session's next `deck inbox`, `deck read`, or `deck listen` command.

## Related documentation

- [How deck works](overview.md) for the overall client and service architecture.
- [Read replies and wait for activity](reading.md) for day-to-day inbox, read, listen, and history commands.
- [Subscribe to events and resolve sessions](events.md) for connecting a JetStream relay to `deck resolve`.
- [Command-line reference](command-line.md) for exact command options and JSON output fields.
