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

## Current verification boundary

The offline staging helper verifies byte counts and SHA-256 digests from staged
streams before activation. Tests use memory only. No source URLs, executable
installer, live manifest, or download backend are configured. The manual updater
accepts the skip flag and reports this limitation without changing policy.
The eventual backend must isolate its staging directory, enforce available space
and download bounds, and atomically activate the verified files without executing
anything during staging.
