---
title: Run and operate the deck service
product: deck
---

# Run and operate the deck service

Deploy, monitor, and maintain the `deck` service that connects your Discord bots, OpenBao or Vault secrets, NATS JetStream, and authenticated SSH clients.

## Set up your own service

Follow this order when standing up both the service and its first client:

1. Provision the [Discord bot and NATS connection](#discord-and-nats-prerequisites). Store the bot token and NATS `.creds` file in OpenBao or Vault KV v2 and grant the service's Vault identity read access to those paths.
2. Create and store the SSH host private key as described in [Authenticate clients and the service](authentication.md#set-up-and-pin-the-service-ssh-host-key), then copy the [annotated service example](examples/service.yml) to `/etc/deck/config.yml` (or another path passed via `--config`). Replace the sample Vault address, secret references, NATS servers, bot names, and IDs. Keep the sample `keys` entries temporarily until step 5—updating `bot` in those sample grants if you renamed the sample `helper` bot—so `deck service host-key` can validate the config; do not start the service with sample keys.
3. Run `deck service host-key --config /etc/deck/config.yml` and place the printed public-key line in each client's `service.host_key`. The service does not need to be running for this step.
4. Create the client's Transit identity ([Authenticate clients and the service](authentication.md#set-up-a-client-transit-key)), configure `client.yml`, and run `deck config key --config ./client.yml` to print its public-key line.
5. Replace the sample entries under `keys` in `service.yml` with your client's public-key line and bot/server/parent-channel grants, then validate and start the service (directly or via the [container](#container)).
6. Confirm end-to-end connectivity with `deck channels` in [Send your first message](getting-started.md#confirm-your-granted-channels), or check [Health](#health) if clients cannot connect.

Validate the completed configuration and start the service in the foreground:

```sh
deck service validate --config /etc/deck/config.yml
deck service start --config /etc/deck/config.yml
```

`deck service start` reads NATS credentials, bot tokens, and the SSH host key from OpenBao or Vault, connects to NATS, prepares the activity stream and thread bucket, opens every bot's Discord gateway session, and opens the SSH (`listen.ssh`) and health (`listen.health`) listeners. It logs structured JSON lines to stderr without ever logging tokens, message content, or Discord response bodies. Startup failures log the failing step and configuration field and exit `1`; invalid configuration exits `2`. See [Service startup, transport, and recovery](service-architecture.md) for the complete lifecycle.

## Discord and NATS prerequisites

Create a bot in Discord's Developer Portal, enable the privileged **Message Content Intent**, and invite the bot to each server with the `bot` scope. `deck` requests guild, guild-message, message-content, and guild-poll gateway intents. Store the bot token in KV v2 readable only by the service's Vault identity.

In every granted parent channel, grant the bot **View Channel**, **Send Messages**, **Send Messages in Threads**, **Create Public Threads**, **Create Polls**, **Embed Links**, **Attach Files**, and **Read Message History**. For roles that are not mentionable, also grant **Mention Everyone** so role mentions notify. Select forum tags when a forum channel requires them. Missing permissions fail sends with `FAILED_PRECONDITION` (CLI exit `3`) naming the permission.

Run one service instance per configuration against a JetStream-enabled NATS server with JWT `.creds` stored in KV v2. Grant the service's NATS identity:

- Publish on `<prefix>.>`
- Publish and subscribe on `$KV.<bucket>.>`
- Publish on `$JS.FC.>` and JetStream API `$JS.API.>` (including stream/bucket create and update when `manage: true`)
- Subscribe on its request inboxes

Restrict those permissions to the configured stream, consumers, and bucket where your NATS policy supports it. Event-only subscribers need access only to `<prefix>.>` and their consumer API, not the registry bucket.

On NATS Server 2.15, the default limit is 1,000 consumers per stream, shared by the service's activity index and event subscribers. When you need more consumers, raise `default_max_consumers` in the NATS server configuration, or set `max_consumers` on the stream and run `deck` with `nats.stream.manage: false`.

Write secrets to KV v2 from protected files rather than command-line literals (for the paths in the [annotated service example](examples/service.yml) with an existing `kv` KV v2 mount):

```sh
bao kv put -mount=kv deck/bots/helper token=@/secure/discord-token
bao kv put -mount=kv deck/nats creds=@/secure/deck.creds
```

Restart the service after any configuration or secret rotation.

## Container

Assuming your service config is at `/srv/deck/config.yml` and an authenticating OpenBao Agent socket is at `/run/openbao/agent.sock` on the host, bind-mount the containing socket directory so socket replacement remains visible inside the container (replace `1.2.3` with a published release tag):

```sh
docker run --detach --name deck --restart unless-stopped \
  --stop-timeout 15 \
  --publish 2222:2222 --publish 127.0.0.1:8080:8080 \
  --mount type=bind,src=/srv/deck/config.yml,dst=/etc/deck/config.yml,readonly \
  --mount type=bind,src=/run/openbao,dst=/run/openbao,readonly \
  ghcr.io/wyrd-company/deck:1.2.3
```

Ensure UID/GID `10001` can read the config and connect to the socket. For direct HTTPS Vault access, mount the token or AppRole secret-ID file and any private CA bundle at their configured paths instead. Configured NATS URLs must resolve inside the container (`localhost` refers to the container itself). Persistent state lives in NATS, whose storage and backups are owned by the NATS operator.

Check health, logs, and stop the container:

```sh
docker exec deck deck service health --config /etc/deck/config.yml
docker logs deck
docker stop deck
```

### Compose

Save the equivalent Docker Compose service as `compose.yaml` (replace `1.2.3` with a published release tag):

```yaml
services:
  deck:
    image: ghcr.io/wyrd-company/deck:1.2.3
    container_name: deck
    restart: unless-stopped
    stop_grace_period: 15s
    ports:
      - "2222:2222"
      - "127.0.0.1:8080:8080"
    volumes:
      - type: bind
        source: /srv/deck/config.yml
        target: /etc/deck/config.yml
        read_only: true
      - type: bind
        source: /run/openbao
        target: /run/openbao
        read_only: true
```

The image's built-in `HEALTHCHECK` applies automatically. If NATS runs in the same Compose project, point `nats.servers` at its service name (for example `nats://nats:4222`):

```sh
docker compose up --detach
docker compose exec deck deck service health --config /etc/deck/config.yml
docker compose logs deck
docker compose down
```

## Retention

- `nats.stream.max_age` retains activity for `168h` (seven days) by default. Retained component uses and poll votes are served to `read` and `listen`; after they expire, `deck history` can still read Discord messages but cannot recover expired component interactions or poll votes.
- `nats.threads.max_age` expires inactive thread registry entries via an hourly sweep (unset by default, keeping entries indefinitely). Back up the thread registry bucket alongside the event stream; losing it drops thread routes and notification eligibility. Client SQLite stores live on client machines separately.

## Health

`GET /healthz` on `listen.health` returns HTTP `200` when every bot's gateway is ready, NATS is connected, and the activity index has caught up with the stream; otherwise it returns HTTP `503` with a JSON body naming each check. `GET /livez` returns HTTP `200` while the process runs. Query `/healthz` locally with:

```sh
deck service health --config /etc/deck/config.yml
```

It prints the response body and exits `0` when healthy, `1` when unhealthy, `2` on invalid config, and `4` when unreachable within 2 seconds.

## Stopping

Send `SIGTERM` or `SIGINT` to shut down cleanly within 10 seconds. The service closes the SSH listener, cancels open RPCs and waits for their handlers to return, closes Discord gateways, gives process-owned sends in flight, pending activity publishes, and dirty registry writes bounded budgets to finish, and drains NATS before exiting `0`. Messages sent on Discord while the service is stopped are recovered on startup; component uses and poll votes during downtime cannot be recovered.

## Deleting, recreating or restoring the event stream

With `nats.stream.manage: true`, the service creates a missing event stream only at startup. Use this stop-first procedure whenever you delete, recreate, or restore the stream:

1. Stop the service.
2. Delete the stream and wait for the delete command to return.
3. Recreate the stream or restore it from a snapshot. With `nats.stream.manage: false`, the stream must exist before starting the service. After a snapshot restore (or any storage restore that preserves stream creation time while losing newer messages), delete the `stream.generation` key from the thread registry bucket before starting the service (replace `deck-threads` with your configured `nats.threads.bucket`, and do not delete the bucket or its thread records):

   ```sh
   nats kv del deck-threads stream.generation
   ```

4. Start the service. With `nats.stream.manage: true`, startup creates the stream if it is still missing.

After a restore, retained activity appears unread again rather than being skipped. Restoring a snapshot while the service runs is unsupported. If the stream is deleted while the service runs, calls return `UNAVAILABLE`, `/healthz` reports the index as `missing`, and the service logs the remedy (restart once deletion finishes, or recreate the stream); it resumes automatically once the stream exists again. On a standalone NATS server, waiting for the delete command ensures storage release before restart; deletion timing on clustered NATS servers is unverified.

See [Service startup, transport, and recovery](service-architecture.md) for the full architecture and [Configuration reference](configuration-reference.md) for every service field.
