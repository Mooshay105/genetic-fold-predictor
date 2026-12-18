# Privacy breach response plan

[TO BE REVIEWED BY A LAWYER] Draft, 18 December 2026.

This plan covers the website maintainer (Malcolm Hauser): Clerk accounts and
organisation metadata, Vercel logs, PostHog analytics, fold-server heartbeats,
Turso rate counters and support email. Each organisation that runs a fold-server
follows its own plan for submitted sequences, results, server logs and backups.
The [operator agreement](../app/(marketing)/operator-agreement/page.tsx) says how
the two sides tell each other.

Under the Privacy Act 2020, a privacy breach is unauthorised or accidental access
to, or disclosure, alteration, loss or destruction of, personal information, or
an action that stops someone getting to it. A breach is **notifiable** when it
has caused, or is likely to cause, serious harm. Notifiable breaches go to the
Privacy Commissioner and to the people affected as soon as practicable.

## 1. Contain (first hour)

- Stop the leak: revoke or rotate the exposed key or token (Clerk, Vercel, Turso,
  PostHog, a fold-server admin token held in organisation metadata).
- Turn on the `maintenance-mode` flag if the website itself is the cause.
- Disconnect an affected shared server from its organisation in Settings.
- Do not delete logs or records that show what happened.

## 2. Record

Start a private incident note (not a public GitHub issue) with:

- when it was found, by whom and how;
- what information, whose, and how many people;
- what was done to contain it, and when.

Keep the note for at least two years.

## 3. Assess serious harm

Consider, as the Act lists them:

- the sensitivity of the information (unpublished research sequences can be
  commercially sensitive; email addresses alone usually less so);
- the nature of the harm (identity theft, embarrassment, loss of research priority);
- who obtained or may obtain it, and whether it was protected (encrypted, hashed);
- whether the action taken has reduced the risk.

Write down the decision and the reasons either way.

## 4. Notify (if notifiable)

- **Privacy Commissioner:** use [NotifyUs](https://www.privacy.org.nz/responsibilities/privacy-breaches/notify-us/)
  as soon as practicable. Do not wait for every detail.
- **Affected people:** tell them directly, in plain language: what happened, what
  information, what has been done, what they can do, and how to contact the
  maintainer. Check the Act's exceptions with a lawyer before relying on one.
- **Server operators:** tell any organisation whose users or server are affected,
  through the private contact in its agreement.
- **Providers:** report to Clerk, Vercel, Turso or PostHog when their service is involved.

## 5. Review

Within a month, note the cause, what worked, what did not, and what changes.
Update this plan and the privacy notice if they were wrong.

## Practice

Run through a pretend incident (for example "a fold-server admin token was pasted
into a public chat") once before launch, and once a year after.
