# Biosecurity screening (decision document; local commec adapter ready, waiting for protein support)

## Release check

IBBIS confirmed by email that direct protein input was still under development.
Follow [the upstream change](https://github.com/ibbis-bio/common-mechanism/pull/164).
The maintainer estimates the first week of February 2027 for commec 2.2.0.
Plan to review it for fold-server 2.0.2 once published. The development branch
has been recommended for testing but has not been verified here. The [latest verified release](https://github.com/ibbis-bio/common-mechanism/releases/tag/v2.1.0)
does not provide this feature. Documentation and an unreleased branch do not establish support.

Keep website submissions paused for every input while the provider remains
unverified. The server default without a provider also refuses new work.
Do not substitute guessed DNA. Before enabling predictions, verify the released
provider and document how every input is handled. IBBIS confirmed that
per-query JSON and CSV results are intended for this purpose. The exact protein
cutoff and skipped-input representation in a released version remain UNVERIFIED.
An explicit refusal returns 403. A missing provider, timeout or incomplete
report returns 503. Neither result authorizes work.

IBBIS confirmed commercial use of the [MIT-licensed software](https://github.com/ibbis-bio/common-mechanism/blob/v2.1.0/LICENSE).
Retain the copyright and licence notice. Reference data terms remain UNVERIFIED.

### commec adapter (ready, off by default)

`server/src/commec.ts` runs `commec screen <fasta> --databases <dir> --output <prefix>
[--threads n]`, flags taken from the [Command Line Usage wiki](https://github.com/ibbis-bio/common-mechanism/wiki/Command-Line-Usage).
It writes neutral query names (`q1`, `q2`, ...), reads the single `*.output.json`,
and removes every scratch file afterwards. Only an explicit `Pass` for every query
clears a job. `Flag`, `Warning` and `Mixed` refuse it (403-style, logged as
`refused`). `Error`, `Skip`, a missing query, a duplicate, a non-zero exit or
unreadable output count as an outage (logged as `unavailable`).

Facts from IBBIS (email, 18 December 2026):

- Protein input is not released yet ([pull request 164](https://github.com/ibbis-bio/common-mechanism/pull/164)).
  The wiki's `--protein` flag was premature and has been corrected.
  The current adapter rejects protein and RNA jobs before starting a process.
- Inputs must be longer than 41 bp of DNA (or the equivalent amino acids).
  The adapter now blocks the entire job if any chain cannot be screened.
  Older commec clearances cannot dispatch after the policy change.
- Per-query status from the JSON or CSV output is within recommended usage.
- commec is MIT licensed and free for commercial use; keep its copyright notice.

### Report compatibility

Both [v2.1.0](https://github.com/ibbis-bio/common-mechanism/blob/v2.1.0/commec/config/result.py)
and the [development snapshot](https://github.com/krishnanj/common-mechanism/blob/187e59fd7038bc4fd074278f5905dee299532ebf/commec/config/result.py)
declare JSON format `0.6`. Only the development snapshot declares `is_protein`.
The parser requires an explicit `true` for protein reports. DNA reports can omit
the field for compatibility with v2.1.0. Each query key, name and length must
match the submitted input. Reports with run metadata must also match the format,
query count and screened length. Queries skipped for length contribute zero
to that total and cannot clear a job. Legacy DNA reports can use a flat query map
or a `queries` wrapper. Jobs cleared by the earlier `commec-strict` provider
will fail at dispatch and need a new screen after this update.

Run `bun test server/src/commec-report.test.ts` for synthetic report checks.
These tests exercise the parser only. They do not verify a live installation,
output filenames, biological decisions or support for submitting protein jobs.

commec takes minutes, so the policy screens **in the background**: a new, edited
or retried job is accepted with status `screening`, `server/src/screening-worker.ts`
screens one job at a time (30-minute limit), then moves it to `queued` or fails it
with the refusal reason. A job whose sequences change during screening is screened
again; a cancelled or deleted job is dropped. Synchronous providers keep the
45-second limit and the immediate 403 or 503.

Operators turn it on with `fold-server --commec-databases <dir>` (and optionally
`--commec <cmd>` and `--commec-threads <n>`). The production website keeps submissions off
until `NEXT_PUBLIC_SCREENING_AVAILABLE=1` is set in Vercel.

### Prediction switch

Leave production maintenance on during beta testing. Stable binaries use the
production site. The protected `main` preview and updated beta binaries use only
this project's Preview flags. Other preview branches cannot issue job permits.
The browser receives one Boolean at page load. Refresh it to see a changed
setting. The site rechecks each permit and the server independently checks
permission before, during and after work.

| Preview control | Effect |
| --- | --- |
| `maintenance-mode` | On closes Preview and stops beta work. |
| `screening-available` | Off until the release acceptance review is complete. |
| `predictions-enabled` | Off blocks predictions even with an approved provider. |

Require explicit fixed Boolean selections. Reject targeting, reuse, rollouts,
experiments and unknown formats. No flag substitutes for a screening decision.
Keep both authorisation switches off during review. A beta server must have the
[read-only Preview key](../server/README.md#job-screening). Older binaries still
use their original permission source. Updating the website alone cannot change it.

### 2.2.0 review record

**Pending validation.** Keep a private record of the candidate commit, upstream
tag and digest, data revision, platforms, evidence, reviewer and date. Leave
unverified fields open. Do not store job data or credentials in this record.

| Review area | Evidence to collect |
| --- | --- |
| [Adapter contract](../server/src/commec-contract.ts) | Compare the published interface, input support, report schema and status meanings with the current assumptions. Keep the software version, report format and clearance policy identity separate. |
| [Report tests](../server/src/commec-report.test.ts) | Add sanitised, sequence-free fixtures for the published format. Preserve the older DNA cases. Missing metadata, mismatched queries and partial results must block clearance. |
| [Process boundary](../server/src/commec.ts) | Verify scratch cleanup, private diagnostics, cancellation, timeouts and handling of failed processes and missing reports. |
| [Server compatibility](../server/README.md#job-screening) | Confirm a missing provider, unsupported input and unavailable service remain distinct. Check current and older clients. Recheck queued work against the reviewed clearance policy. |
| [Distribution](screener-installer.md) | Review software and database rights separately, verify artifact integrity and recovery, and document whether installation is manual or managed. |

Run `bun run test:screening` from the repository root. It exercises the adapter,
worker, permissions, queue, API, client compatibility and staging with test
doubles and temporary files. It requires no commec installation or reference
databases. The development fixtures are examples only. Passing this suite
does not verify a released binary or the accuracy of its screening decisions.

For the release candidate, attach independent validation results and operator
sign-off. Follow the [launch runbook](launch.md) for access, privacy, incident
response and rollback checks. Keep the production and beta reviews separate.

### Release acceptance

An upstream merge alone does not qualify a provider. Record the official
release, data permissions, platform evidence and independent review. Verify
that missing, ambiguous, unsupported or partial results never authorise work.
Reconcile documented exceptions with the reviewed policy. Keep website
submissions paused during this review. See the [launch runbook](launch.md).

### Installer decision pending

The [install guide](https://github.com/ibbis-bio/common-mechanism/wiki/Install)
recommends Bioconda via Conda (Miniforge or Miniconda). Prefer an isolated user-owned
Miniforge installation if approved. Micromamba compatibility is UNVERIFIED and it is
not named in that guide. Existing uv alone cannot supply the
[required non-Python programs](https://github.com/ibbis-bio/common-mechanism/blob/v2.1.0/environment.yaml).
The guide also lists BioContainers for operators with a container runtime.

IBBIS estimates 7–8 GB to download the v2.0 databases, about 40 GB extracted,
at least 50 GB free on SSD and 16 GB RAM recommended. Installer and environment sizes,
pinned checksums and total peak storage for a protein-capable release are UNVERIFIED.
No installer has been approved. Skipping installation must never imply screening approval.

## 1. Screening categories and providers

Screening options fall into three categories. Items marked `UNVERIFIED` could not be
confirmed from public official documentation and need direct vendor or maintainer
confirmation before integration.

### Locally run, open-source tools

The screening software and its reference databases run on the same machine (or private
network) as `fold-server`.

- **IBBIS Common Mechanism (`commec`)**
  - Official docs: [commec.ibbis.bio](https://commec.ibbis.bio/),
    [github.com/ibbis-bio/common-mechanism](https://github.com/ibbis-bio/common-mechanism),
    [wiki](https://github.com/ibbis-bio/common-mechanism/wiki).
  - Licence and price: MIT License; free open-source software (operator pays for local
    storage and compute).
  - API access: CLI (`commec setup` to download databases, `commec screen` on FASTA
    files). Built-in HTTP or daemon API: `UNVERIFIED`.
  - Direct protein input, install requirements and unresolved questions are covered
    in the release check above.

- **SeqScreen** (Treangen Lab at Rice University / Signature Science)
  - Official docs: [gitlab.com/treangenlab/seqscreen](https://gitlab.com/treangenlab/seqscreen),
    [GitLab wiki](https://gitlab.com/treangenlab/seqscreen/-/wikis/home).
  - Licence and price: GNU GPLv3; free open-source software (operator pays for local
    storage and compute). Compatible with this repository's `LICENCE.md` (GPL-3.0),
    though calling it as an external process avoids linking regardless.
  - API access: CLI pipeline taking FASTA files and writing TSV and HTML reports; no
    hosted API. Long-running daemon or programmatic RPC mode: `UNVERIFIED`.
  - Molecule types: accepts nucleotide FASTA (DNA/RNA reads or open reading frames).
    Direct acceptance of standalone amino-acid (protein) FASTA inputs: `UNVERIFIED`.
  - Suitability for structure prediction and design: built for sequence
    characterization and screening of genetic sequences; suitability, per-job latency
    and false-positive rate for interactive structure prediction or protein design:
    `UNVERIFIED`.
  - Local footprint: runs offline against locally installed reference databases; exact
    disk, RAM and update cadence: `UNVERIFIED`.

### Privacy-preserving hosted service

A local client blinds or encrypts queries on the operator's machine before sending
them to remote screening servers.

- **SecureDNA** (SecureDNA Foundation, Swiss non-profit)
  - Official docs: [securedna.org](https://www.securedna.org/),
    [github.com/SecureDNA/securedna](https://github.com/SecureDNA/securedna).
  - Licence and price: open-source codebase dual-licensed MIT / Apache-2.0; free to
    use (non-profit foundation; no licensing fees or per-scan charges).
  - API access: operator runs the local `synthclient` daemon (source, binary or
    container), which exposes a local REST API (`/v1/screen`, FASTA in, JSON out) and
    talks to SecureDNA's remote servers using cryptographic blinding (DOPRF). Requires
    generating a certificate request (`.certr`), manual approval by the SecureDNA
    Foundation, and issuing local tokens (`.st`).
  - Molecule types: screens DNA and RNA (evaluating translated peptide windows down to
    short thresholds). Whether `/v1/screen` accepts raw amino-acid (protein) FASTA
    directly rather than translated nucleic acids: `UNVERIFIED`.
  - Suitability for structure prediction and design: built for DNA, RNA and peptide
    synthesis providers and benchtop synthesizers. Whether the SecureDNA Foundation
    issues client certificates to structure-prediction or protein-design software
    operators rather than synthesis providers: `UNVERIFIED`.

### Commercial hosted APIs

A vendor hosts the screening engine and curated databases behind a paid HTTPS API,
usually paired with enterprise compliance reporting and account verification.

- **Aclid**
  - Official docs: [aclid.bio](https://www.aclid.bio/).
  - Licence and price: proprietary commercial service. Pricing and tiers: `UNVERIFIED`.
  - API access: hosted REST API (`api.aclid.bio`); full specifications, sandbox
    credentials, rate limits and SLA require onboarding/demo (`UNVERIFIED`).
  - Molecule types: DNA and RNA (FASTA, FASTQ or inline sequences). Direct amino-acid
    (protein) sequence input and structural input (PDB/mmCIF) support: `UNVERIFIED`.
  - Suitability for structure prediction and design: markets to synthesis providers,
    biofoundries and AI-driven protein design organizations; specific contract terms
    and suitability for self-hosted structure-prediction servers: `UNVERIFIED`.

- **Battelle UltraSEQ (formerly ThreatSEQ)**
  - Official docs: [battelle.org](https://www.battelle.org/) (UltraSEQ / ThreatSEQ
    solutions).
  - Licence and price: proprietary commercial service. Pricing and contract terms:
    `UNVERIFIED`.
  - API access: cloud-hosted enterprise service (AWS GovCloud); API documentation,
    authentication model and SLAs are not published openly and require contacting
    Battelle (`UNVERIFIED`).
  - Molecule types: uses nucleotide and protein reference databases; whether the API
    accepts raw amino-acid (protein) FASTA inputs directly: `UNVERIFIED`.
  - Suitability for structure prediction and design: built for nucleic acid synthesis
    screening and genomic/metagenomic analysis; suitability for interactive structure
    prediction and generative protein design: `UNVERIFIED`.

### Summary comparison

| Category | Example providers | Sequences leave host? | Works offline? | Raw protein input | Structure/design fit |
| -------- | ----------------- | --------------------- | -------------- | ----------------- | -------------------- |
| Local open-source | `commec`, SeqScreen | No | Yes (after DB sync) | `UNVERIFIED` | `UNVERIFIED` |
| Privacy-preserving hosted | SecureDNA (`synthclient`) | Blinded/encrypted only | No | `UNVERIFIED` | `UNVERIFIED` |
| Commercial API | Aclid, Battelle UltraSEQ | Yes (plaintext HTTPS) | No | `UNVERIFIED` | `UNVERIFIED` |

## 2. Where each option plugs in

The shared contract lives in `utils/biosecurity.ts`:

- `ScreeningProvider` (`{ name, screen(request) }`) takes a `ScreeningRequest`
  (`{ kind: "fold" | "design", sequences: ScreeningSequence[], requester?: string }`)
  and returns a `ScreeningDecision`.
- `screeningSequences(chains)` keeps only `protein`, `dna` and `rna` chains with
  non-empty sequences; ligand chains (SMILES/CCD) are skipped.
- `screenJob(request, policy)` enforces fail-closed behaviour and normalizes the
  decision. `screeningMode(policy)` reports `"provider"` or `"required"`.

### fold-server (all folding jobs)

In `utils/org-server-actions.ts`, `authorizeJob` only issues a short-lived permit and
never receives job inputs. The browser sends sequences straight to `fold-server`, and
personal connections or CLI submissions never contact the site at all. `fold-server`
is therefore the only place that sees every fold job.

Hook points in `server/`:

- `server/src/http.ts`: `HandlerOptions.screening` accepts a `ScreeningPolicy` passed
  to `createHandler(options)`. The internal `screen(chains, identity)` helper calls
  `screenJob` on `POST /api/jobs` and `POST /api/jobs/:id/retry` before `admit()` and
  `store.create()` / `store.update()`. `GET /api/info` exposes
  `screening: screeningMode(options.screening ?? {})`.
- `server/src/cli.ts` applies the same mandatory policy to all servers.
  CLI submissions and retries call `screenOrFail`.
- `PATCH /api/jobs/:id` screens changed chains, requeues and queued jobs missing
  a screening record before saving changes.

How each category connects to `fold-server`:

- **Local open-source tool:** a `ScreeningProvider` adapter in `server/src/` writes
  the job's `ScreeningSequence[]` to a temporary FASTA file, invokes the local CLI
  (for example `commec screen` or `seqscreen`), parses the report, and removes the
  temp file. Configured via CLI flag or environment variable in `server/src/cli.ts`.
- **Privacy-preserving hosted service:** a `ScreeningProvider` adapter posts FASTA to
  the operator's local `synthclient` endpoint (for example
  `http://127.0.0.1:<port>/v1/screen`), configured via URL flag or environment
  variable in `server/src/cli.ts`.
- **Commercial API:** a `ScreeningProvider` adapter sends HTTPS requests to the vendor
  endpoint using operator-supplied credentials from environment variables (never stored
  on the site or committed to the repo), configured in `server/src/cli.ts`.

The shared guard aborts the provider after at most 45 seconds and returns an outage.
A future local runner must stop its subprocess and clean up temporary files on abort.
If the job changes during a check, discard the stale decision. Dispatch requires a
valid record matching the active provider. Legacy records for skipped screening
never authorize work.

### Site-side design actions

Design remains hidden. With the feature flag enabled, valid requests still return
503 because the site lacks verified input coverage and a provider. Both stages
require a server-derived set of unique non-empty chain records matching the
expected count. The guard records only refusal metadata. Policy refusals return
403 and incomplete reviews return 503.

Before enabling design, connect a vetted source of complete coverage for each input
and output, enforce the output guard before returning any data, and review the log
destination and retention. No design engine or output path is connected yet.

## 3. Privacy

The site currently tells users on `/security` (`app/(marketing)/security/page.tsx`),
`/privacy` (`app/(marketing)/privacy/page.tsx`) and `/docs`
(`app/(marketing)/docs/page.tsx`) that sequences go straight from the browser to the
user's or organization's `fold-server` and leave that machine only when its
administrator turns on an MSA server.

How each category fits that promise:

- **Local open-source tool:** sequences stay on the `fold-server` host. The promise
  holds unchanged, matching the local folding engines.
- **Privacy-preserving hosted service (SecureDNA):** plaintext sequences remain on the
  operator's machine (`synthclient`), and only cryptographically blinded queries leave
  the host. Because outbound network traffic still occurs per job and privacy relies
  on the cryptographic protocol, `/security`, `/privacy` and `/docs` should explain it
  explicitly when supported.
- **Commercial hosted API:** plaintext sequences (and potentially `requester`, such as
  a Clerk user ID) leave `fold-server` to a third-party cloud service. That conflicts
  with an unqualified "sequences stay on your own hardware" promise unless:
  - each organization configures and contracts with the provider directly (bringing
    its own credentials and data-processing agreement),
  - `/api/info` and the workbench surface the screening posture clearly (as they do
    for `msaMode`), and
  - `/security`, `/privacy` and `/docs` are updated to list screening alongside MSA
    servers as a case where sequences leave the host.

For site-side design actions (`utils/design-actions.ts`), inputs already travel to the
Vercel backend when `FEATURE_DESIGN` is on; forwarding them to a hosted screening
provider adds a third-party subprocessor that must be listed on `/privacy`.

## 4. Operations

### Latency

Screening runs synchronously inside the request handler (`POST /api/jobs`,
`POST /api/jobs/:id/retry`, CLI `submit`/`retry` and design actions) before a job is
queued.

- Hosted APIs and a local `synthclient` typically add sub-second to a few seconds of
  latency per submission.
- Local database tools (`commec`, SeqScreen) can take seconds to minutes depending on
  chain count, sequence length and CPU/RAM, and compete with folding workers for
  resources. `server/src/cli.ts` sets `idleTimeout: 60` on `Bun.serve`, so a slow
  local screen can time out HTTP submissions unless it has a strict timeout or moves
  to an asynchronous pre-run screening stage.

### Offline and air-gapped servers

- Local open-source tools work on offline or air-gapped machines after their reference
  databases are copied over, though operators need a periodic offline database update
  workflow.
- Privacy-preserving hosted services and commercial APIs require outbound network
  access. Air-gapped servers need a local provider and current reference data.

### Provider downtime

A missing provider, thrown error, explicit outage or unusable decision returns 503.
Policy refusals return 403. Neither result queues work. The same rule applies to
personal, offline and organization-run servers.

### Audit records (`Job.screening`)

Cleared jobs record `Job.screening` (`JobScreening` in `utils/fold-server-api.ts`):

- Fields: `provider` (provider name), optional `reference` (capped
  at 200 characters by `screenJob`), and `at` (ISO timestamp).
- Storage and access: saved in `jobs.json` (`server/src/store.ts`), readable by the
  job owner and server admins.
- Clearance records stay with their jobs. Automatic job deletion is opt-in.
- Refusals and outages use a separate metadata-only log in `audit.jsonl`.
  Admins can disable it. It excludes sequences and job names. Audit entries expire after 30 days unless the operator sets a retention period. Job cleanup stays opt-in.

## 5. Rollout risk

### Impact on existing fold-servers

This release refuses all new submissions, retries and chain edits until a verified
provider is connected. Old environment settings cannot change that. Queued jobs
without a valid clearance from the active provider fail before dispatch. Operators
can retry those jobs after configuring a provider.

### Release requirements

- Keep predictions disabled until the local provider works. Never use an emergency
  release label for this change.
- Explain the breaking change, provider setup and queued job recovery in the pull
  request description used for update notices.
- Document verified setup in the public docs and server README. Review privacy
  disclosures before introducing any external provider.
- Show the `required` or `provider` status to server administrators. Keep any
  warning for legacy servers that report skipped screening.

## 6. Outstanding decisions

See the release check above. Audit retention requires legal review. Site-side design
screening also needs a provider before design can be enabled.

## Owner decisions (2026-12-18)

1. **Provider:** local commec first, behind the existing `ScreeningProvider` interface,
   so sequences stay on the operator's hardware.
2. **Release order** — Ship the maintenance page and mandatory refusal first. A working provider is required before enabling predictions.
3. **Mandatory screening** — Every server must screen jobs, including personal and
   offline installations. This supersedes the earlier exception for those servers.
4. **Edits and status codes:** edits that change chains or requeue a job are screened
   again. A refusal answers 403; a provider outage answers 503.
5. **Audit log:** a metadata-only refusal log (time, requester ID, provider, outcome; never
   sequences), which organization admins can turn off. It follows job retention for now.
   TODO for the owner: ask a lawyer how long to keep it.
6. **Design screening:** screen both design inputs and outputs. Output screening matters
   more. It can wait while `FEATURE_DESIGN` is off, but must be done before it is turned on.
7. **Verification:** IBBIS replied. Verify the released version and data terms before enabling screening.
