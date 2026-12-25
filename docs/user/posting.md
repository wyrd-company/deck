---
title: Post and reply in Discord threads
product: deck
---

# Post and reply in Discord threads

Use `deck post` to start a Discord thread in a forum, media, text, or announcement channel, and `deck reply` to send a message into an existing thread. Both commands associate the thread with your current local session and report unread activity afterwards.

![An offline terminal recording of deck channels, deck post with a mention and poll, and deck reply](assets/posting.gif)

In the synthetic offline recording above, `deck channels` lists the granted `questions` forum channel, `deck post` starts a thread mentioning `@reviewer`, a second `deck post` creates a poll with two answers, and `deck reply` posts a follow-up message in the thread while reporting `unread: none` on stderr.

## Start a thread and reply

List channels your client key is granted to use with `deck channels`. If `channels.default` is configured in `client.yml`, `deck post` uses it when you omit the channel argument:

```sh
deck post --title 'Release timing' --text 'Can we release this afternoon?'
deck reply 1571484634081529857 --text 'Thanks, I will prepare it.'
```

`deck post` prints `posted <thread_id> in <bot>/<channel_id>` and the thread URL; `deck reply` prints `replied <message_id> in <thread_id>` and the message URL. Pass `--session <name>=<value>` to override `session.variables` detection, or `--reply-to <message_id>` on `deck reply` to make a Discord reply to a specific message.

When your grants cover multiple bots, qualify a channel or untouched thread as `<bot>/<snowflake>` (or via a channel alias). A touched thread always uses the bot that first touched it.

## Attach content, mentions, polls, and personas

Both `deck post` and `deck reply` accept content flags:

- `--text <text>` or `--text-file <path>` (`-` reads stdin) for Discord markdown text (up to 2,000 characters, or 4,096 with a persona).
- `--mention <user>` and `--mention-role <role>` (repeatable) using configured aliases or Discord snowflakes. Mentions stay outside persona embeds; `@everyone`, `@here`, and automatic reply pings are disabled.
- `--file <path>` (repeatable, up to 10 files) to attach files under their base name (`-` reads stdin as `stdin`).
- `--embed <path>` (repeatable) for Discord embed JSON objects (up to 10, or 9 with a persona).
- `--components <path>` for an array of Discord top-level component objects.
- `--persona <name>` or `--no-persona` to override `default_persona`. A persona renders as the author of a leading embed with your text as its description while Discord attributes the message to the bot.
- `--tag <tag>` (repeatable, up to 5, on `deck post` only) for forum/media channels that accept or require tags (by tag name or snowflake).

At most one content flag may read from stdin (`-`) per command. Text must be valid UTF-8 and the encoded request including attachments must fit within 64 MiB; invalid input exits `2` naming the field before recording or sending.

### Send a poll

Pass `--poll <question>` with 1 to 10 `--answer <text>` flags (optional `--poll-duration <duration>`, default `24h`, up to `768h`, and `--poll-multiselect`):

```sh
deck post team --title 'Pick a time' --mention owner \
  --poll 'When?' --answer Today --answer Tomorrow --poll-duration 48h
```

In a forum or media channel, `deck` sends the poll as the thread's second message because Discord drops polls from forum starter messages (for a poll-only forum post, the thread title supplies the starter text). If sending the poll fails, the post itself stays created and `deck` prints `deck: poll: <reason>` on stderr (and `poll_error` with `--json`).

In a text or announcement channel, Discord rejects combining a poll and an attached file in one message (`INVALID_POLL_ATTACHMENTS`; `deck` exits `2` with `Discord validation failed: poll`). Post the poll first, then attach the file in a separate reply using the printed `<thread_id>`:

```sh
deck post team --title 'Pick a time' --poll 'When?' --answer Today --answer Tomorrow
deck reply 1571484634081529857 --file agenda.txt
```

In forum and media channels, a file can stay on the starter post because the poll is sent as a separate message.

## Embeds and interactive components

Embed files hold one Discord embed object or a JSON array of embed objects. Component files hold a JSON array of Discord top-level action rows (or Components V2 layout components, which require empty text, embeds, poll, and persona). Save sample files as `summary.json` and `buttons.json`:

```json
{"title":"Release candidate","description":"The build is ready for a decision.","color":5636095}
```

```json
[{"type":1,"components":[{"type":2,"style":1,"label":"Approve","custom_id":"release:approve"}]}]
```

Send them together with `--embed` and `--components`:

```sh
deck post team --title 'Review the release' --text 'Please review.' \
  --embed summary.json --components buttons.json --no-persona
```

When someone clicks a button or selects a menu option, the service immediately acknowledges the interaction to Discord and publishes a `component` activity carrying `custom_id` (and any chosen `values`).

## Handle unknown send outcomes

If a send loses its connection, hits `service.timeout`, is interrupted by a signal (`SIGINT`/`SIGTERM`) while the send RPC is in flight, or loses Discord's answer to a forum post, `deck` prints `outcome unknown` with a repeat command carrying the original `--nonce` and exits `4` (not `130`), because the message may already have landed in Discord. `deck` never retries a send automatically.

1. Inspect the channel or thread in Discord first to see whether the message landed.
2. Only if you intentionally want to retry, run the complete printed command—including any shell variable assignments before `deck`, which preserve line breaks and control characters—and supply the same stdin input if a flag read `-`.
3. Keep the original channel and bot qualification; a post's nonce cannot be reused for a different channel.

While the first send is in flight or its published event remains retained in JetStream (default `168h`), repeating the same client key and `--nonce` returns the original result without sending again. After retention expires, or for a lost forum post that never reached JetStream, repeating can create a duplicate message.

## Verify and continue

Check the printed thread URL in Discord and confirm the `unread:` line on stderr (or `unread` in `--json` output). Continue with [Read replies and wait for activity](reading.md) to read answers, or look up every flag, content limit, and persona option in [Command-line reference](command-line.md), [gRPC API reference](grpc-api.md), and [Configuration reference](configuration-reference.md).
