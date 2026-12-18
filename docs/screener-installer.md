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
Every server requires a working provider. If a verified provider is unavailable,
reject jobs and report the outage without logging input or diagnostic payloads.

## Offline tests required before merge

| Fake installer scenario | Expected outcome |
| --- | --- |
| Valid pinned artifacts | Verify before use, activate atomically, record installed versions |
| Wrong digest or partial download | Discard staged data, never execute it, preserve verified files |
| Network failure or insufficient storage | Report the failed stage and keep unverified files inactive |
| Repeated update | Reuse matching verified files without downloading again |
| Skip installation | Fetch nothing and continue enforcing the server policy |
| Any server without a provider | No work accepted |

## Current verification boundary

The [offline staging backend](../server/src/screener-staging.ts) accepts byte
streams from a caller. It checks the private directory and available space,
limits bytes written, verifies staged files and atomically replaces a
local inventory pointer only after every file passes. Reuse checks the files
again. Tests use inert fixture strings and temporary directories.

No provider reads this pointer. No source URLs, network downloader, approved
manifest, unpacker or executable installer are configured. The manual updater
reports this limitation. The size check covers staged bytes only. Measure
extraction space separately before any live installation. Use one writer per
staging root. If interrupted, retry with the same verified manifest. Keep the
last verified bundle and inspect unused directories before manual cleanup.
