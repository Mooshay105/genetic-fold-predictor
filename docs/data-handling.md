# Website data and retention review

This records application behaviour. Provider settings, processing countries, backup
expiry and deletion evidence still need confirmation in the production accounts.
Keep evidence in a private record with the reviewer, date and deployment. Never
attach contact details, credentials, redirect URLs or account exports to issues.

| Holder and purpose | Information and access | Retention and action to verify |
| --- | --- | --- |
| Clerk for identity and access | Account, contact details, invitations, memberships, roles, preferences. Backend organisation metadata contains the server credential and contributor name. Members receive a sanitised list. | Test removal, account deletion and invitation expiry with a synthetic account. Check residual attribution, sessions and backups separately. Removing a server entry does not rotate its credential. |
| Browser for preferences and old results | People sharing a profile can read its local data. Shared server selection is local. Personal links are held in memory. | Font and choice cookies have a one-year maximum age per write. Legacy history and selection persist until removed. Check a second sign-in and clear the profile after testing. |
| Vercel for delivery and diagnostics | Requests, IP addresses and runtime logs accessible to authorised project staff | Record project log and drain retention. Verify that error reports exclude credentials, private links and job content. |
| PostHog US for usage | Known paths, optional account and browser IDs, server installation ID and settings for optional heartbeats | Verify retention, exports and deletion in the project. Test before choice, acceptance, withdrawal, sign-out and switching accounts. Withdrawal affects future collection. |
| Turso for limiting heartbeats | Hashed account and organisation identifiers, windows and counts available to database operators | A later write reuses the row. No automatic cleanup for inactive rows. Agree a purge schedule, test it on a copy and check backup expiry. |
| Support mailbox for requests | Sender, content, attachments and replies accessible to authorised mailbox users | Confirm access, forwarding, archive and deletion rules. Keep incident evidence separate. |
| RCSB PDB, UniProt and jsDelivr for browser requests | Public example and viewer requests disclose network metadata. Searches can also disclose search terms. | Check provider locations and policies. Test the public homepage separately from searches. |
| Independent operator for jobs | Operators control jobs, diagnostics, exports, backups and optional external alignment. Server administrators can see all jobs on their instance. | Automatic deletion of finished work defaults off. Refusal records default to 30 days. Obtain an operator-specific schedule, including any external recipient. |

## Before inviting a group

Review [indirect collection guidance](https://www.privacy.org.nz/privacy-principles/3a/)
with the reviewer. Check who supplies each field, who gives notice, what the
invitee actually sees and when. Document any exception relied on. Exercise the
access, correction and closure process with a fictional user. Verify the identity
of the requester before disclosing records. Use the operator agreement as a
template and keep completed copies private.

## Incident rehearsal

Use a fictional exposure of a shared credential. The operator revokes it and
checks the affected time range. The site owner restricts access and coordinates
with the operator. Record when both parties noticed the incident, whether issued
tickets still work, which records might be affected and when containment was
verified. Work through the [breach plan](privacy-breach-plan.md) using mock notices
only. Record the decision, gaps, named owners and retest date. Do not mark the
exercise complete until both parties have practised their roles.
