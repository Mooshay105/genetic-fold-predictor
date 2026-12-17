# Review brief for New Zealand technology counsel

Review the draft terms, acceptable use policy, licences, security page, privacy
notice and proposed pricing together. The terms and acceptable use pages are
outlines. Please scope drafting, a revision round and a final publication review.
No legal approval or independent security audit has been recorded.

## Service boundaries

Today the signed-in site connects directly from a browser to a customer's server.
The proposed hosted service, payment collection, screening provider and design
service are not live. Review these as separate launch stages. Avoid promises of
specific hosting regions, availability, response times or certifications without evidence.

| Draft or decision | Evidence and questions for review |
| --- | --- |
| Security | Correct the claim that jobs expire automatically after 30 days. Job deletion is opt-in. A separate refusal log in #51 defaults to 30 days. Verify claims about local storage, administrators, optional alignments and authentication against the deployed version. The security draft lacks the on-page review notice. |
| Privacy | Distinguish current collection from the proposed screening log. Review Clerk, PostHog, Vercel, Turso, event fields, overseas transfers, consent, deletion, access requests, breach handling and the privacy officer contact. Agree on retention and access for the usage ledger and audit records. |
| Terms | Identify the contracting party and authority to contract for a lab. Define input and output rights, confidentiality, customer-hosted responsibilities, acceptable reliance on predictions, suspension, liability, disputes and account closure. |
| Acceptable use | Confirm scope, screening refusals and appeals, reporting channels and escalation. Ask whether specialist biosecurity advice is needed before hosting. |
| Pricing | Confirm currency, tax treatment, billing unit, renewals, cancellation, refunds, failed payments, credits, usage disputes and email support scope. Enterprise contracts need separately agreed limits and support. |
| Ownership | Review pre-incorporation ownership, employment or contractor agreements, third-party contributions, and assignment to the eventual operating company. |
| Publication | Keep draft routes out of search and navigation. Privacy stays accessible in the footer. Direct URLs remain readable. Check every statement against the release before removing review notices and draft metadata. |

## Model evidence for review

These sources identify published terms. They do not establish clearance for a
particular customer, model artifact or service. Compare the actual files and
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
  concerns a different checkpoint. Commercial terms for OpenBind-0 remain UNVERIFIED.
- [DeepMind's AlphaFold 3 terms](https://github.com/google-deepmind/alphafold3/blob/main/WEIGHTS_TERMS_OF_USE.md)
  restrict model parameters and outputs. Retain the commercial block. An organization
  flag alone is insufficient evidence of eligibility.
- Review GPL distribution obligations for the site and binaries, third-party notices,
  database rights and attribution for imported data. Confirm design model terms
  separately before any enablement.
