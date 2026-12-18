# Documents for the self-hosted project

Malcolm operates a website used by other people. Users and organizations
run their own fold-servers. The website still handles accounts, access
credentials, telemetry and support messages. The following is a practical
checklist for New Zealand review. No independent legal or security review
has been completed.

## Priority 1. Personal information

Do not assume the personal or domestic exception covers an account-based
website serving other people. An [individual can be an agency](https://www.privacy.org.nz/resources-and-learning/knowledge-base/view/435/).
Confirm applicability before public launch. If covered, designate a privacy
officer under [section 201 of the Privacy Act 2020](https://www.legislation.govt.nz/act/public/2020/31/en/latest/sections/LMS23683/).
The maintainer can take responsibility for this work.

- [ ] **Privacy notice.** Review the [draft](../app/(marketing)/privacy/page.tsx)
  against the [Privacy Commissioner's checklist](https://www.privacy.org.nz/resources-and-learning/knowledge-base/view/312/).
  Explain who collects and holds information, contact details, purposes, recipients,
  choices, what happens if someone declines, and access and correction rights.
  Show relevant notices where data is collected. Check indirect collection when
  an organization supplies someone else's details.
- [ ] **Data and retention record.** Verify the [data inventory](data-handling.md) against production settings for
  Clerk, Vercel logs, PostHog analytics and heartbeats, Turso rate counters,
  browser storage and support email. Record retention, deletion, overseas handling
  and authorized access for each. Check that deleting a Clerk account does what
  the notice says. Separately describe server operators' responsibilities.
- [ ] **Requests and incidents.** Choose a private contact channel. Keep personal
  information out of public issues. Verify a requester's identity before disclosing
  data. Track the request, applicable deadline, response and any correction.
  For a breach, contain it, preserve essential evidence securely, assess harm
  and document the decision. If serious harm has occurred or is likely, follow
  [NotifyUs](https://www.privacy.org.nz/responsibilities/privacy-breaches/notify-us/)
  and [affected-person guidance](https://www.privacy.org.nz/resources-and-learning/knowledge-base/view/537/)
  as soon as practicable. Check applicable exceptions. Test this process with
  a fictional incident.

## Priority 2. Distribution and permissions

- [ ] Keep the [GPL licence](../LICENCE.md), copyright notices and corresponding
  source available with distributed releases. Check each release against
  [GPLv3 sections 4–6](https://spdx.org/licenses/GPL-3.0-only.html).
- [ ] Check [model licences](../server/MODEL-LICENCES.md), attribution, third-party
  notices and any restrictions on weights or outputs. Self-hosting does not
  settle the permissions for every user. Keep the eligibility checks.
- [ ] Keep an ownership record for the code, artwork and contributions.
  Review any employment or contracting terms that might affect ownership.

## Recommended website and server guidance

These recommended safeguards can share a page.

- [ ] **Website terms and acceptable use.** Review the current drafts for
  accounts, server administration, safe use, misuse reports, screening,
  refusals, model restrictions, prediction limitations and account closure.
  Distinguish site rules from rights granted by the software licence.
- [ ] **Security and self-hosting guide.** Verify the security draft against the deployed build. Finished job deletion is off by default. The refusal log has
  a separate 30-day default. See the [server guide](../server/README.md).
  Check token handling, administrator visibility, optional external alignment
  services, backups and a private vulnerability reporting channel. Retain the draft notice until review is complete.
- [ ] Keep review notices and search exclusions while drafts are unfinished.
  Verify statements about screening against the deployed version. New work
  remains blocked pending a working provider.

## Model evidence for review

These sources identify published terms. They do not establish clearance for a
particular user, model artifact or installation. Compare the actual files and
notices with [the pinned inventory](../server/MODEL-LICENCES.md).

- [Chai-1 v0.6.1](https://github.com/chaidiscovery/chai-lab/blob/v0.6.1/README.md#licence)
  and [Protenix v1.1.0](https://github.com/bytedance/Protenix/blob/v1.1.0/README.md#license)
  identify Apache 2.0 for code and weights. Do not extend this review to newer releases.
- [Boltz-1](https://huggingface.co/boltz-community/boltz-1),
  [Boltz-2](https://huggingface.co/boltz-community/boltz-2) and
  [ESMFold v1](https://huggingface.co/biohub/esmfold_v1) list MIT on their model cards.
  Confirm snapshot identity and preserve applicable attribution.
- [OpenFold3 0.5.1](https://github.com/aqlaboratory/openfold-3/blob/0.5.1/README.md#openbind-0)
  identifies OpenBind-0 as the default. The [preview model card](https://huggingface.co/OpenFold/OpenFold3)
  concerns a different checkpoint. [OpenBind’s announcement](https://openbind.uk/news/blog-openbind-0-advancing-open-molecular-structure-prediction/) includes the weights under Apache 2.0. Reconcile the notice on the actual download before distribution.
- [DeepMind's AlphaFold 3 terms](https://github.com/google-deepmind/alphafold3/blob/main/WEIGHTS_TERMS_OF_USE.md)
  restrict model parameters and outputs. Retain the commercial block. An organization
  flag alone is insufficient evidence of eligibility.
- Review GPL distribution obligations for the site and binaries, third-party notices,
  database rights and attribution for imported data. Confirm design model terms
  separately before any enablement.
