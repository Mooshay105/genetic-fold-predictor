# Protein Fold Predictor

This site started as a school project for my 56DIGI class at Ao Tawhiti
as a simple "Pick The AI Image" site, but I was told that it needed to
be useful in the real world, so I pivoted to this: a website that
predicts how proteins fold. Then I got so proud of what I had made, I
wanted to publish it.

**Live site:** [protein-fold-predictor.malcolmjh.com](https://protein-fold-predictor.malcolmjh.com)
**Docs:** [protein-fold-predictor.malcolmjh.com/docs](https://protein-fold-predictor.malcolmjh.com/docs)

## Tech Stack

- **Framework:** Next.js 16 + React 19
- **Styling:** Tailwind CSS 4
- **Folding:** every prediction runs on a self-hosted [fold-server](server/README.md), a small CLI that queues jobs on your own machine and runs Boltz-2, Boltz-1, Chai-1, Protenix v1, OpenFold3 and ESMFold in separate environments. See the [model licences and version pins](server/MODEL-LICENCES.md).
- **Accounts:** Clerk. Organizations share their fold servers with members, and organization admins manage the servers from Settings > Fold servers

## Access and usage limits

Sign in with Clerk to open the workbench. Public pages remain accessible without an account.
Personal and organization-run servers do not use the hosted allowance. Ticket issuance,
account settings and version checks stay available during a quota database outage.

Authenticated heartbeats use Turso for rate limiting. Set
`PROTEIN_FOLD_PREDICTOR_TURSO_DATABASE_URL` and
`PROTEIN_FOLD_PREDICTOR_TURSO_AUTH_TOKEN` server-side. The database needs permission to
create tables and indexes and update rows. Missing storage refuses heartbeats with 503.
The heartbeat caps are 5 per minute and 100 per UTC day per user, and 50 and 1,000
respectively for the active organization.

The hosted usage ledger is staged for future operator-run servers. It currently issues
no tickets. Only a trusted service may reserve a new permit, confirm admission before
the permit expires, and report server faults. Use the same unique permit ID for each
transition and reject duplicate admission. Unused reservations expire after 60 seconds.
The seven-day window runs from admission. A server fault releases one counted slot.
Before rollout, connect authenticated admission events, agree on ledger retention and
review the privacy disclosure. No job names, inputs or results belong in the ledger.

The workbench sends jobs directly to the connected server.

Set `WORK_KILL_SWITCH=1` on the site to deny new authorizations and other protected work.
An already issued job permit remains valid for up to 60 seconds. Set the same flag on a
fold-server and restart it to pause dispatch and block new submissions there too.
Upgrade organization servers and give members tickets only. See the [server limits](server/README.md#queue-limits).

## License

[GPL 3.0](/LICENCE.md)

## Acknowledgements

See [Credits Page](https://protein-fold-predictor.malcolmjh.com/credits)
