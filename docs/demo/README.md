# Record the demos and CLI captures

From the repository root, run `task demo` (or `bash docs/demo/run.sh [all|demo|posting|reading|help]`). Recording needs Go, Python 3, and Docker; the pinned VHS `0.12.1` container supplies Chromium, ffmpeg, ttyd, and fonts. Run `task demo:check` to verify every capture scenario without recording or needing VHS.

## Tapes and produced assets

| Tape | Output asset | Embedded in |
| --- | --- | --- |
| `docs/demo/demo.tape` | `docs/user/assets/demo.gif` | `docs/user/getting-started.md`, `README.md`, `docs/user/docs.yml` |
| `docs/demo/posting.tape` | `docs/user/assets/posting.gif` | `docs/user/posting.md` |
| `docs/demo/reading.tape` | `docs/user/assets/reading.gif` | `docs/user/reading.md` |
| `docs/demo/command-line-help.tape` | `docs/user/assets/command-line-help.png` | `docs/user/command-line.md` |

## Fixture boundary

The adapter in `main.go` invokes the production CLI with an injected, in-process fixture API. Its command parser, output, SQLite session affinity, and read cursors are the real ones. It exercises posting, polls, listening, unread reporting, reading, history, replying, and resolving a session without SSH authentication, OpenBao/Vault, NATS, or Discord. All names, IDs, keys, and conversation text are synthetic.

`run.sh` builds the adapter and copies its public config into a private temporary directory, verifies JSON results and cursor changes, resets the store before each tape, then records. It deletes that temporary directory on exit, including failures. The adapter has no network dialer or credential-reading implementation and cannot use a live bot fixture.
