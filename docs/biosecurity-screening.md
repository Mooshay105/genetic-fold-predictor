# Biosecurity screening (decision document; local commec chosen, not yet wired up)

## Release check (2026-12-17)

Local commec is the intended provider. The adapter and automatic installer are blocked.
Keep hosted jobs closed and production promotion on hold.

- The [IBBIS CLI guide](https://github.com/ibbis-bio/common-mechanism/wiki/Command-Line-Usage)
  lists `--protein`. The [v2.1.0 release](https://github.com/ibbis-bio/common-mechanism/releases/tag/v2.1.0)
  [argument parser](https://github.com/ibbis-bio/common-mechanism/blob/v2.1.0/commec/screen.py)
  lacks that option. The similarly named search-tool option does not select protein input.
  No released protein-capable version was verified.
- Require evidence that every submitted biological chain was screened. Refuse unsupported
  or too-short inputs (403). Treat missing, partial or invalid reports and timeouts as
  unavailable (503). Never infer peptide length limits from nucleotide thresholds.
  Minimum supported protein length and the report format for skipped inputs are UNVERIFIED.
- Ask IBBIS for a released version with protein input, its length limits, and commercial
  use terms for the software and reference data. The [code licence](https://github.com/ibbis-bio/common-mechanism/blob/v2.1.0/LICENSE)
  is MIT. Commercial coverage of all data is UNVERIFIED.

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
  decision. `screeningMode(policy)` reports `"provider"`, `"unscreened"` or
  `"required"`.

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
- `server/src/cli.ts` uses `serverScreeningPolicy` to enforce hosted mode and the
  personal opt-out. CLI submit and retry also call `screenOrFail`.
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
valid record matching the active provider. An old opt-out cannot authorize work on
a server that now requires screening.

### Site-side design actions (`FEATURE_DESIGN`)

- `utils/biosecurity.ts`: `siteScreeningPolicy(env)` builds the `ScreeningPolicy` for
  the Next.js site (currently only `BIOSECURITY_ALLOW_UNSCREENED`).
- `utils/design-actions.ts`: `screenDesign(userId)` calls
  `screenJob({ kind: "design", sequences: [], requester: userId }, siteScreeningPolicy())`
  after input validation in `runRfdiffusion`, `runProteinMpnn` and `runRfd4Proteina`.

Two constraints apply here:

1. The site runs on Vercel serverless functions with no persistent multi-gigabyte
   local databases, so site-side screening needs a hosted API (commercial API or a
   managed `synthclient` service) rather than a local CLI database.
2. `screenDesign` currently passes `sequences: []` because RFdiffusion, ProteinMPNN
   and RFD4-Proteina accept PDB/mmCIF coordinates and contigs rather than plain
   sequence strings. Before a design provider is enabled, the site must decide whether
   to extract chain sequences from `inputPdb` / `inputCif` before running design,
   screen generated output sequences before returning them, or both.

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
  access and cannot run on air-gapped servers. Operators on air-gapped machines would
  need either a local tool or `FOLD_SERVER_ALLOW_UNSCREENED=1`.

### Provider downtime (fail-closed)

A thrown error, explicit outage or unusable decision returns a generic 503 without
provider diagnostics. Policy refusals return 403. Neither result queues work.
Hosted mode rejects the unscreened opt-out.

### Audit records (`Job.screening`)

Cleared jobs record `Job.screening` (`JobScreening` in `utils/fold-server-api.ts`):

- Fields: `provider` (provider name or `"unscreened"`), optional `reference` (capped
  at 200 characters by `screenJob`), and `at` (ISO timestamp).
- Storage and access: saved in `jobs.json` (`server/src/store.ts`), readable by the
  job owner and server admins.
- Clearance records stay with their jobs. Automatic job deletion is opt-in.
- Refusals and outages use a separate metadata-only log in `audit.jsonl`.
  Admins can disable it. It excludes sequences and job names. Audit entries expire after 30 days unless the operator sets a retention period. Job cleanup stays opt-in.

## 5. Rollout risk

### Impact on existing fold-servers

Because the hook fails closed with no built-in provider, any existing `fold-server`
that upgrades to a release containing commit `f13cbb8` (via `fold-server update`,
`install.sh`, or **Update and restart** in **Settings > Fold servers**) will refuse
all new jobs and retries with HTTP `403` (`NO_SCREENING_PROVIDER`) until the operator
configures a provider (once one is implemented) or sets
`FOLD_SERVER_ALLOW_UNSCREENED=1` and restarts.

- Queued jobs lacking a screening record fail on update. Retrying screens them again.

- Do **not** label a release that introduces the fail-closed default as `emergency-1`
  or `emergency-2`: running servers auto-install emergency releases within 15 minutes
  and would lock themselves out unattended.

### How to communicate the change

1. **Release note / PR description (required):** `server/src/patch-notes.ts` uses the
   pull request description to write the GitHub release update notice, which the site
   shows in **Settings > Fold servers** before an admin presses **Update and restart**
   and which `fold-server update` prints on the terminal. The `main` to `prod` PR
   description must call out the breaking change, explain how to configure a provider
   or set `FOLD_SERVER_ALLOW_UNSCREENED=1` (including in a systemd user unit), and
   warn that queued jobs without a screening record fail and need a retry.
2. **Docs page and site copy (needed before promoting to `prod`):**
   - `app/(marketing)/docs/page.tsx`: add a **Job screening** section and list
     `FOLD_SERVER_ALLOW_UNSCREENED=1` (and any provider flags once added) in the CLI
     and environment reference.
   - `server/README.md`: already has a **Job screening** section; expand it with
     systemd `Environment=` examples and provider setup once chosen.
   - `app/(marketing)/security/page.tsx` and `app/(marketing)/privacy/page.tsx`: update
     once any non-local provider is supported so the data-locality statement stays
     accurate.
3. **Settings UI (recommended):** surface `/api/info`'s `screening` mode
   (`required`, `unscreened`, `provider`) in **Settings > Fold servers** so admins see
   immediately why a server is refusing jobs after an upgrade.

## 6. Outstanding decisions

See the release check above. Audit retention requires legal review. Site-side design
screening also needs a provider before design can be enabled.

## Owner decisions (2026-12-17)

1. **Provider:** local commec first, behind the existing `ScreeningProvider` interface,
   so sequences stay on the operator's hardware. Hosted providers only if a customer asks.
2. **Release order:** do not promote to `prod` until the commec adapter works. Until then,
   set `FOLD_SERVER_ALLOW_UNSCREENED=1` on the owner's own servers. The breaking change
   goes in the pull request description; never use an `emergency-*` label for it.
3. **Personal and offline servers** may turn screening off, and the workbench shows a
   notice while it is off. Servers hosted for paying customers must always screen: they
   set `FOLD_SERVER_HOSTED=1`, which makes fold-server refuse to start with screening off.
4. **Edits and status codes:** edits that change chains or requeue a job are screened
   again. A refusal answers 403; a provider outage answers 503.
5. **Audit log:** a metadata-only refusal log (time, requester ID, provider, outcome; never
   sequences), which organization admins can turn off. It follows job retention for now.
   TODO for the owner: ask a lawyer how long to keep it.
6. **Design screening:** screen both design inputs and outputs. Output screening matters
   more. It can wait while `FEATURE_DESIGN` is off, but must be done before it is turned on.
7. **Verification:** the owner emails IBBIS about protein input, short sequences and
   commercial use (the licence is MIT, but ask anyway).
