# Screening installer acceptance criteria

This is a proposal. The updater does not install a screener yet. See the
[provider release check](biosecurity-screening.md) for the CLI mismatch and storage estimates.

## Before choosing an installer

Obtain approval for the exact installer after verifying a released protein-capable
provider. Document the source, licence, platform, version, SHA-256 digest, download
size and peak disk usage for each artifact, including the reference databases.
Use only official sources named by IBBIS. Missing entries block release.

## Operator experience

The updater runs in user space and never requests elevated privileges. Show download
size, destination, progress and recovery guidance. Keep the previous verified installation
until the replacement has passed every check. Make interrupted upgrades recoverable.

Skipping installation with `--no-screener-install` must leave screening policy unchanged.
Hosted servers always require a working provider. If a verified provider is unavailable,
reject jobs and report the outage without logging input or diagnostic payloads.

## Offline tests required before merge

| Fake installer scenario | Expected outcome |
| --- | --- |
| Valid pinned artifacts | Verify before use, activate atomically, record installed versions |
| Wrong digest or partial download | Discard staged data, never execute it, preserve verified files |
| Network failure or insufficient storage | Report the failed stage and keep unverified files inactive |
| Repeated update | Reuse matching verified files without downloading again |
| Skip installation | Fetch nothing and continue enforcing the server policy |
| Hosted server without a provider | No work accepted |
