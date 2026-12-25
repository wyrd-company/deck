---
title: Build an event relay
product: deck
---

# Build an event relay

In this tutorial we validate a published `deck` activity event against the published JSON Schema, seed a local SQLite affinity store with synthetic data, resolve events to local session identifiers with `deck resolve --event - --json`, confirm that a session's own message is filtered out, and test a small relay script. Everything runs locally and offline without touching Discord or a live service.

Before we start, install `deck` ([Install deck](install.md)) and have Python 3 with `jsonschema` (or `uv`) and `sqlite3` available on your machine.

## Download the schema and sample events

First we create a clean working directory and copy (or download) the published files from this documentation:

- [Activity JSON Schema (`events.activity.schema.json`)](definitions/events.activity.schema.json)
- [Message event example (`message.json`)](examples/message.json)
- [Deck-sent post event example (`deck-post.json`)](examples/deck-post.json)

Save all three files into a new directory named `deck-relay-tutorial`:

```sh
mkdir -p deck-relay-tutorial && cd deck-relay-tutorial
```

## Validate sample events against the schema

Now we validate `message.json` and `deck-post.json` against `events.activity.schema.json` to verify their structure before writing consumer code:

```sh
uv run --quiet --no-project --with jsonschema==4.26.0 python3 - <<'PY'
import json, pathlib, jsonschema

schema = json.loads(pathlib.Path("events.activity.schema.json").read_text())
validator = jsonschema.Draft202012Validator(schema, format_checker=jsonschema.FormatChecker())
for name in ("message.json", "deck-post.json"):
    payload = json.loads(pathlib.Path(name).read_text())
    validator.validate(payload)
    print(f"valid: {name} (thread {payload['thread_id']})")
PY
```

```text
valid: message.json (thread 1571484634081529857)
valid: deck-post.json (thread 1571484634081529857)
```

We see both sample payloads validate cleanly against the published JSON Schema and share thread ID `1571484634081529857`. See [Activity event reference](activity-events.md) for every field and event kind (`message`, `component`, and `poll_vote`).

## Create a minimal client config and synthetic store

`deck resolve` reads only the client configuration's `store.path` and opens the SQLite database read-only; it never contacts OpenBao or a `deck` service. Now we create a local `client.yml` pointing at `./deck.db` (replace `<tutorial-dir>` with the absolute output of `pwd`):

```sh
cat <<EOF > client.yml
service:
  address: fixture.invalid:2222
  host_key: ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOpOs2okPTF0d06WZveRMcp0ceUWeO2jllkuCtP2YhX6
vault:
  address: unix:///nonexistent.sock
key:
  name: agents-laptop
store:
  path: $(pwd)/deck.db
EOF
deck config validate --config ./client.yml
```

```text
ok ./client.yml
```

Now we seed `deck.db` with the current schema (version 2) that `deck` creates when a session posts thread `1571484634081529857`, recording the session `T3CODE_THREAD_ID=thread-42` and the send fingerprint and nonce from `deck-post.json`:

```sh
python3 - <<'PY'
import sqlite3

db = sqlite3.connect("deck.db")
db.executescript("""
CREATE TABLE sessions(key TEXT PRIMARY KEY, identifiers TEXT NOT NULL, seen_at TEXT NOT NULL);
CREATE TABLE threads(thread_id INTEGER PRIMARY KEY, bot TEXT NOT NULL, server_id INTEGER NOT NULL, channel_id INTEGER NOT NULL, title TEXT NOT NULL);
CREATE TABLE session_threads(session_key TEXT NOT NULL REFERENCES sessions(key), thread_id INTEGER NOT NULL REFERENCES threads(thread_id), role TEXT NOT NULL CHECK(role IN ('created','replied')), cursor_epoch INTEGER NOT NULL, cursor_sequence INTEGER NOT NULL, touched_at TEXT NOT NULL, PRIMARY KEY(session_key,thread_id));
CREATE TABLE sends(key_fingerprint TEXT NOT NULL, nonce TEXT NOT NULL, session_key TEXT NOT NULL REFERENCES sessions(key), kind TEXT NOT NULL CHECK(kind IN ('post','reply')), thread_id INTEGER, message_id INTEGER, state TEXT NOT NULL CHECK(state IN ('pending','sent','failed','unknown')), sent_at TEXT NOT NULL, PRIMARY KEY(key_fingerprint,nonce));
CREATE INDEX sends_session_thread ON sends(session_key,thread_id);
CREATE INDEX sends_message ON sends(message_id);
CREATE TABLE post_targets(key_fingerprint TEXT NOT NULL, nonce TEXT NOT NULL, bot TEXT NOT NULL, channel_id INTEGER NOT NULL, PRIMARY KEY(key_fingerprint,nonce), FOREIGN KEY(key_fingerprint,nonce) REFERENCES sends(key_fingerprint,nonce));
PRAGMA user_version=2;

INSERT INTO sessions VALUES ('T3CODE_THREAD_ID=thread-42', '[{"name":"T3CODE_THREAD_ID","value":"thread-42"}]', '2026-11-15T11:18:53Z');
INSERT INTO threads VALUES (1571484634081529857, 'helper', 1287000000000000001, 1287000000000000002, 'Changelog wording');
INSERT INTO session_threads VALUES ('T3CODE_THREAD_ID=thread-42', 1571484634081529857, 'created', 100, 7, '2026-11-15T11:18:53Z');
INSERT INTO sends VALUES ('SHA256:l/nv7oTOpsWFYW3nQ0DQ/9wU8fLohsqt66JjgrF00AA', 'k7q2m9x4c1v8b3n6', 'T3CODE_THREAD_ID=thread-42', 'post', 1571484634081529857, 1571484634081529857, 'sent', '2026-11-15T11:18:53Z');
INSERT INTO post_targets VALUES ('SHA256:l/nv7oTOpsWFYW3nQ0DQ/9wU8fLohsqt66JjgrF00AA', 'k7q2m9x4c1v8b3n6', 'helper', 1287000000000000002);
""")
db.commit()
db.close()
PY
```

## Resolve an incoming reply and filter own messages

Now we feed the person's reply (`message.json`) into `deck resolve --event - --json`:

```sh
deck resolve --config ./client.yml --event - --json < message.json
```

```json
{"sessions":[{"primary":"T3CODE_THREAD_ID","identifiers":[{"name":"T3CODE_THREAD_ID","value":"thread-42"}],"touched_at":"2026-11-15T11:18:53Z"}]}
```

We see our session `T3CODE_THREAD_ID=thread-42` returned because a person replied in its thread.

Now we feed the session's own post (`deck-post.json`) into the same command:

```sh
deck resolve --config ./client.yml --event - --json < deck-post.json
```

```json
{"sessions":[]}
```

Notice that `sessions` is empty. Because `deck-post.json` carries the same `sender_key` and `nonce` recorded in `sends`, `deck resolve` excludes the sending session so a relay never wakes a session for its own message.

## Wrap resolution in a relay handler script

Now we write a small executable handler script `relay-handler.sh` that reads a raw JetStream event on stdin, resolves its target sessions, and prints the wake targets safely as data (never executing untrusted message text):

```sh
cat <<'EOF' > relay-handler.sh
#!/bin/sh
set -eu
resolved=$(deck resolve --config ./client.yml --event - --json)
python3 -c '
import json, sys
data = json.loads(sys.argv[1])
for session in data.get("sessions", []):
    pairs = " ".join(item["name"] + "=" + item["value"] for item in session["identifiers"])
    print(f"wake: {pairs}")
' "$resolved"
EOF
chmod +x relay-handler.sh
./relay-handler.sh < message.json
```

```text
wake: T3CODE_THREAD_ID=thread-42
```

Running `./relay-handler.sh < deck-post.json` exits `0` with no output, which is a clean no-op for the JetStream consumer.

## What we built and where to go next

We validated published activity payloads against the JSON Schema, tested `deck resolve --event - --json` against both incoming and self-authored events, and built a working relay adapter script.

- Wire a durable JetStream subscriber (such as Trowel) in [Subscribe to events and resolve sessions](events.md).
- Understand at-least-once delivery, headers, and the SSH gRPC transport in [Event delivery and SSH gRPC transport](event-delivery-and-transport.md).
- Inspect every Activity field in [Activity event reference](activity-events.md) and every RPC in [gRPC API reference](grpc-api.md).
