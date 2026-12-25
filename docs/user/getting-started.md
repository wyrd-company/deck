---
title: Send your first message
product: deck
---

# Send your first message

In this tutorial we configure the `deck` CLI, register its public client key with a running service, post a question that opens a Discord thread, wait for a reply, read it, and send a follow-up answer. By the end we will have a working session tied to a real Discord thread.

Before we start, install `deck` ([Install deck](install.md)), ensure a `deck` service is running ([Run and operate the deck service](service.md)), and have access to an ed25519 Transit key in OpenBao or Vault. Ask your service operator for four values: the service's SSH address (`<service-address>`), its SSH public host-key line (`<service-host-key>`), your bot name (`<bot-name>`), and a parent Discord channel ID (`<channel-id>`) they will grant to your key.

![An offline synthetic conversation through the real deck CLI showing channels, post, listen, inbox, read, reply, and resolve](assets/demo.gif)

The recording above demonstrates the full conversation flow offline against synthetic data: listing channels with `deck channels`, starting a thread with `deck post`, waiting for a reply with `deck listen`, checking `deck inbox`, reading and clearing unread activity with `deck read`, replying with `deck reply`, and resolving the thread back to its session with `deck resolve`.

## Verify the CLI

First we check that `deck` is on `PATH` and print its installed version and command help (no configuration is required yet; `deck skill` also prints the embedded agent instructions):

```sh
deck --version
deck --help
```

```text
0.1.3
usage: deck COMMAND [options]

Options: --config PATH --json --help (-h) --no-color
  --session NAME=VALUE  Override configured session detection.
Commands: post, reply, inbox, read, history, listen, resolve, channels, skill,
  config validate/key, service start/validate/health/host-key, --version.

Example: deck post --title 'Question' --text 'Can you help?'

Exit: 0 success; 1 failed; 2 invalid; 3 refused; 4 unavailable or unknown
send outcome; 5 listen timeout; 130 interrupted.
```

We see the installed version (shown as `0.1.3` above) followed by the global options, subcommands, example, and exit status summary.

## Create and validate `client.yml`

Now we download the [annotated client configuration example](examples/client.yml) into a writable directory as `client.yml`. Replace `<service-address>`, `<service-host-key>`, your OpenBao or Vault address, `key.mount`, `key.name`, and the channel alias with your own values. Remove the sample `channels.allow`, `channels.deny`, and `default_persona` entries if you do not need them yet. For a direct Vault connection instead of an authenticating socket proxy, set `vault.auth.token_file` or `vault.auth.approle` as described in [Configure deck](configuration.md).

Now we validate the file offline:

```sh
deck config validate --config ./client.yml
```

```text
ok ./client.yml
```

We see `ok ./client.yml`. Validation checks schema rules and alias references without contacting OpenBao, the service, or Discord.

## Register your client key

Now we print our client key's OpenSSH public line and SHA256 fingerprint from OpenBao or Vault Transit:

```sh
deck config key --config ./client.yml
```

```text
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDJBAVStrSM+G5/wGNI7sSyA1HkajqVZEN/xUSQHp+j6 deck:agents-laptop
SHA256:l/nv7oTOpsWFYW3nQ0DQ/9wU8fLohsqt66JjgrF00AA
```

Send the `ssh-ed25519 ...` line to your service operator and wait until they add it under `keys` with a grant for your bot, server, and parent channel and restart the service. Because the private key stays in Transit, `deck` never stores private key material on disk (see [Authenticate clients and the service](authentication.md)).

## Confirm your granted channels

Now we verify SSH authentication and list the channels our key is granted to use:

```sh
deck channels --config ./client.yml --session conversation=first
```

```text
helper/1287000000000000002 forum Demo server / questions [questions]
```

On stderr we also see `unread: none`, because this session has not touched any threads yet. Every session command prints an `unread:` summary after completing its work.

## Post a question to start a thread

Now we post a question using an explicit session identifier (`conversation=first`) so the command works from any shell:

```sh
deck post --config ./client.yml --session conversation=first \
  --title 'Hello from deck' --text 'Can you reply in this thread?'
```

```text
posted 1571484634081529857 in helper/1287000000000000002
https://discord.com/channels/1287000000000000001/1571484634081529857
```

We see the new Discord thread ID (`<thread-id>`, shown as `1571484634081529857` above) and its URL. `deck` created `deck.db` beside `client.yml`, linked the thread to `conversation=first`, and saved the starting cursor before the send so any fast reply is captured as unread (see [Sessions, cursors, and local state](sessions-and-cursors.md)).

Open the printed URL in Discord and have someone reply in the thread.

## Listen for the reply and answer

Now we wait for the reply with `deck listen`:

```sh
deck listen --config ./client.yml --session conversation=first --timeout 5m
```

```text
## Hello from deck (1571484634081529857)
2026-11-15T12:00:00Z reviewer message 1571485045016997890
  Yes, happy to help.
```

As soon as the reply arrives, `deck listen` prints it to stdout, advances the session's cursor in `deck.db`, and prints `unread: none` to stderr.

Now we reply in the same thread, replacing `<thread-id>` with the thread ID printed when we posted:

```sh
deck reply <thread-id> --config ./client.yml \
  --session conversation=first --text 'Thanks, got it.'
```

```text
replied 1571485045016997892 in 1571484634081529857
https://discord.com/channels/1287000000000000001/1571484634081529857/1571485045016997892
```

Finally we check the inbox to confirm no unread activity remains:

```sh
deck inbox --config ./client.yml --session conversation=first
```

Stdout is empty and stderr prints `unread: none`. Our own reply is automatically excluded from unread counts.

## What we built and where to go next

We validated a client configuration, authenticated to the `deck` service with a Transit key, created a touched thread tied to a local session, waited for a reply, and replied back while keeping read cursors in sync.

- Use rich content, embeds, buttons, polls, and personas in [Post and reply in Discord threads](posting.md).
- Inspect history, peek without clearing cursors, and monitor multiple threads in [Read replies and wait for activity](reading.md).
- Understand how `deck` separates client state from the service in [How deck works](overview.md).
- Look up every command flag, output format, and exit status in [Command-line reference](command-line.md).
