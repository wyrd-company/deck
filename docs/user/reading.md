---
title: Read replies and wait for activity
product: deck
---

# Read replies and wait for activity

Use `deck inbox`, `deck read`, `deck listen`, and `deck history` to track unread activity across your session's threads, wait for new replies, and inspect older messages from Discord.

![An offline terminal recording of deck inbox, deck read with and without --keep-unread, and deck history](assets/reading.gif)

In the synthetic offline recording above, `deck inbox` lists one unread reply, `deck read --keep-unread` prints the reply without advancing the cursor, `deck read` prints it and advances the cursor, `deck inbox --all` confirms zero unread activity remains, and `deck history` reads both messages from the thread without changing cursors.

## Check unread activity

Every session command prints `unread:` on stderr in text mode (for example `unread: 2 in 1 threads (deck read)` or `unread: none`) or includes an `unread` object (`unread.total`, `unread.threads`, or `unread.error`) when `--json` is passed. If the unread check fails, the command's primary result and exit status remain unaffected.

List your session's threads with unread activity (most recently sent to first), or include quiet threads with `--all`:

```sh
deck inbox
deck inbox --all
```

`deck inbox` never moves read cursors. If a thread's registry touch expired or its channel grant was removed, `inbox` prints its state (`THREAD_STATE_NOT_TOUCHED` or `THREAD_STATE_NOT_GRANTED`) in place of a count.

## Read unread activity and control cursors

Print unread activity across all of your session's threads (or specific `<thread>` arguments) and advance read cursors:

```sh
deck read
deck read 1571484634081529857 --keep-unread
deck read --limit 100
```

- `deck read` groups output by thread (`## <title> (<thread_id>)`) and excludes your session's own sends, including sends made before a client-key rotation or rename.
- Without `--keep-unread`, cursors advance through the response position *after* stdout accepts the complete output—even when only your own messages occurred or no activity was printed (which clears any retention-horizon warning). If writing to stdout fails, activity remains unread; if saving cursors to SQLite fails after output, `deck` exits `1` and reports the store error on stderr (even with `--json`).
- With `--keep-unread`, cursors stay unchanged so you can inspect activity without marking it read.

## Wait for new replies with `deck listen`

Block until any selected thread (or any of the session's threads) has unread activity:

```sh
deck listen --timeout 5m
deck listen 1571484634081529857 --timeout 5m --keep-unread
```

`deck listen` prints `deck: waiting for unread activity (Ctrl-C stops)` to stderr whenever it starts waiting on the service. If unread activity is already waiting, it returns that activity immediately; otherwise it streams until the next non-own activity arrives. Passing `--timeout <duration>` exits `5` when no activity arrives in time; omitting `--timeout` waits until interrupted (exit `130`). If none of the selected threads are still touched by your key, `listen` exits `3`.

## Inspect any granted thread with `deck history`

`deck read` and `deck listen` operate only on threads your session has posted or replied in. To inspect another thread in a granted channel before replying, or to read messages older than the JetStream retention window, use `deck history`:

```sh
deck history 1571484634081529857 --limit 50
deck history 1571484634081529857 --before 1571485045016997890 --limit 25
```

`deck history` reads directly from Discord (oldest first, up to `100` messages, default `50`) without touching the thread or changing read cursors. Thread arguments accept `<thread_id>`, `<bot>/<thread_id>`, or a Discord thread URL. Local `channels.allow` and `channels.deny` rules filter every client command except `deck resolve`.

In text mode, control characters in titles, author names, and message text are escaped while message line breaks stay indented. Pass `--json` to preserve raw values.

## Verify and go further

Run `deck inbox` after `deck read` or `deck listen` to verify `unread: none` on stderr. See [Sessions, cursors, and local state](sessions-and-cursors.md) for cursor and own-message guarantees, and [Command-line reference](command-line.md) for every flag, output field, and exit status.
