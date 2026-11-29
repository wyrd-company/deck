# Offline relay checks

`task test:acceptance:relay` exercises the real relay/recorder subprocess path
without external services, including failed resolution, no matching session,
literal untrusted values, and a PATH trap that detects use of a real `t3`.
These checks also run in `task ci`.
`task acceptance:guards:check` breaks the failed-resolution, identifier
preservation and absolute-recorder guards in disposable copies and requires
their corresponding assertions to fail.
