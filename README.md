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
Configure the site with `PROTEIN_FOLD_PREDICTOR_TURSO_DATABASE_URL` and
`PROTEIN_FOLD_PREDICTOR_TURSO_AUTH_TOKEN`. Keep both server-side. Drizzle creates the
`work_quota` table if absent on first authenticated use. The database token needs write access.
Missing settings or a database error block work with status 503.

| Operation | User per minute | User per UTC day | Active org per minute | Active org per UTC day |
| --- | ---: | ---: | ---: | ---: |
| Account actions, design actions and version checks combined | 60 | 2,000 | 600 | 20,000 |
| Job authorizations | 10 | 100 | 60 | 1,000 |
| Heartbeat | 5 | 100 | 50 | 1,000 |

These are fixed windows. Each authorization counts once, including each batch item,
edit or retry, even if the destination later refuses the job. Counters use hashed Clerk
IDs and are overwritten when a new window starts. Turso receives no inputs or results.
The workbench sends jobs directly to the connected server.

Set `WORK_KILL_SWITCH=1` on the site to deny new authorizations and other protected work.
An already issued job permit remains valid for up to 60 seconds. Set the same flag on a
fold-server and restart it to pause dispatch and block new submissions there too.
Older servers and direct access with a lab's own tokens cannot enforce site quotas.
Upgrade organization servers and give members tickets only. See the [server limits](server/README.md#queue-limits).

## License

[GPL 3.0](/LICENCE.md)

## Acknowledgements

See [Credits Page](https://protein-fold-predictor.malcolmjh.com/credits)
