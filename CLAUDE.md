# Protein Fold Predictor

Next.js 16 (App Router) + React 19 + Tailwind 4 site that builds folding jobs
(protein, DNA, RNA and ligand chains), sends them from the browser to a
self-hosted fold-server (below), and renders the results with 3Dmol.js. The
site uses no hosted model APIs; without a connected fold-server the workbench
shows a "Connect a fold-server" empty state. Public pages live in the
`app/(marketing)` route group (`/`, docs, credits and privacy, all listed in
`PUBLIC_PAGES` in `utils/site-url.ts`) and must
stay static: no `cookies()`, `headers()` or `auth()` in them or in the root layout.
The signed-in app is `/app` in `app/(app)` (Clerk `dynamic`, never indexed);
`/workbench` redirects there, and `proxy.ts` sends signed-in visitors from `/` to it.
`proxy.ts` gives `/app` and other non-public routes a nonce Content-Security-Policy
and public pages a static one (`utils/csp.ts`); fonts come from `next/font`
(`app/fonts.ts`) and the chosen one from the `font` cookie via an inline script whose
hash both policies allow. The workbench
(`app/components/workbench.tsx`, state in `use-predictor.ts`) keeps the chain
editor, model and the queue button visible and puts less-used tools in the File, Run,
View and Help menus. Protein design is hidden while no provider is available. New users pick a guidance level (`utils/preferences.ts`)
that starts a guided tour (`utils/tour.ts`: the full or short folding course,
or the app tour). Settings are Clerk popups with custom pages on
the user profile: Preferences (font, which defaults to Comic Neue, and guidance)
and Fold servers (private mode, your server, and the active organization's
servers with the admin panel). `app/components/account-dialogs.tsx` opens them
from anywhere with `clerk.openUserProfile` and portals the page content in
itself; the avatar menu declares the same pages as children. Do not add custom
pages to the organization profile: Clerk 1.46 leaves them blank after you
switch to General or Members and back. A custom page listed first is Clerk's
root page and only matches `/`, so never pass `__experimental_startPath` for
it; only later pages take a start path. Preferences are stored in the user's
Clerk `unsafeMetadata`; the font is mirrored in the `font` cookie so the
server renders it.

Keep the site compatible with every fold-server version released from the
first self-hosted-only release onwards, including betas. Older servers no longer need to
work. The site deploys on each push to `main`, while universities and labs
may keep an older server for years. Preserve direct connections and existing
job workflows. Detect support from API responses, handle missing fields in
`utils/fold-server-client.ts`, and offer newer controls only when supported.
Never silently substitute a model or weaken privacy or authentication. Test
API changes against both old and current response shapes.

The Help menu shows the site's version: `/api/version` matches the deployed
commit (`VERCEL_GIT_COMMIT_SHA`, inlined into the client as `BUILD_COMMIT` by
`next.config.ts`) to the fold-server release built from it
(`utils/site-version.ts`), and after a finished fold-server job is opened the
workbench asks the user to refresh when a newer deployment is live.

Analytics use PostHog (US cloud) from the browser (`app/components/analytics.tsx`,
helpers in `utils/analytics.ts`), only when `NEXT_PUBLIC_POSTHOG_KEY` is set.
Visitors are asked first: until they accept (or after they decline), PostHog
runs in cookieless mode with no stored id; on accept it uses cookies and
identifies signed-in users by Clerk user id only. Autocapture, session replay,
surveys and flags stay off. The choice lives in the `analytics_consent` cookie
for guests (and after a signed-in decline, so it outlasts sign-out) and in the
user's `unsafeMetadata.analytics` once signed in, and can be changed in Preferences
or on `/privacy`, which must describe any new data collection. fold-server
sends a daily heartbeat (install id, version, channel, emergency updates on/off;
`server/src/telemetry.ts`) to `/api/heartbeat`, which forwards it to PostHog;
`--no-telemetry` or `FOLD_SERVER_TELEMETRY=0` stops it.

Billing uses Stripe through its REST API (`utils/stripe-billing.ts`, actions in
`utils/billing-actions.ts`, page `/app/billing`, setup in `docs/stripe-setup.md`).
The key prefix picks test or live mode; test keys are refused in production and
live keys need `STRIPE_LIVE_PAYMENTS=1` in production. There are no webhooks: the
server reads the subscription from Stripe on each check.

Accounts use Clerk (`@clerk/nextjs`, Core 3: use `<Show>`, not `SignedIn`;
`proxy.ts` runs `clerkMiddleware`). Users join Clerk organizations; an
organization's fold servers (URL plus admin token) live in its private
metadata (`utils/org-servers.ts`), and the server actions in
`utils/org-server-actions.ts` hand members short-lived tickets
(`utils/server-ticket.ts`, HMAC-signed with the server's token) instead of the
token. fold-server accepts the tickets, records the Clerk user ID as each
job's `owner` with an organization scope and a separate display name, and lets organization admins use its admin API
(`/api/admin/*`), which the Settings > Fold servers page shows. Tests mock
`@clerk/nextjs/server` with `mock.module` and never call Clerk.

`server/` is `fold-server`, a self-hosted CLI (Bun, no dependencies) that
queues jobs and runs the local `boltz predict` command. The browser talks to it
directly (`utils/fold-server-client.ts`, `app/components/use-fold-server.ts`)
for every job. `utils/fold-server-api.ts` holds the
shared types and validation. fold-server runs several local engines
(`server/src/engines.ts`, `utils/models.ts`: Boltz-2, Boltz-1, Chai-1,
Protenix, OpenFold3, ESMFold, AlphaFold3). `fold-server engines install` (also
offered by `fold-server update` and `install.sh`, only on a terminal) asks which
of Boltz, Chai-1, Protenix, OpenFold3 and ESMFold to install into their own venvs
(ESMFold runs through Hugging Face `transformers` with the `esmfold-hf` script in
`server/src/esmfold-wrapper.ts`, and is only offered with 15 GiB of RAM or more; AlphaFold3
is set up by hand, and `fold-server engines alphafold3` prints how); it must
never install an engine without an answer, and the auto-update paths (emergency
updates, Settings update button) must never install engines. Each engine has the
Python versions its PyPI pins allow (`MANAGED_ENGINE_SPECS`); when no system
Python fits, `server/src/uv.ts` downloads a pinned, SHA-256-checked uv into the
data directory to fetch one (pick uv releases at least two weeks old). On a
terminal, `install.sh` also asks for the server's display name (`fold-server
name`, carried in the printed link as `&name=`) and whether to create the
systemd service, then runs `fold-server engines warmup` (one tiny job per new
engine) so the engines download their weights. Engine command
lines and file formats must match the engine's published documentation; do not
add flags from memory. Server action files may only export async functions. Server code uses only `node:*` APIs plus
`Bun.serve` (typed locally in `server/src/cli.ts`), so the root typecheck and
tests cover it. Build it with `bun run build` inside `server/`; its tests
must never start a real Boltz process.

Branches: every change goes into its own branch and a pull request into
`main`. `main` is the beta branch and `prod` the release branch; a pull
request from `main` into `prod` ships a full release. `.github/workflows/release.yml`
builds fold-server for Linux and macOS and publishes a GitHub release with
`install.sh` and `SHA256SUMS`: on every push to `main` a beta prerelease
tagged `fold-server-v<major>.<minor>.<n>-beta.<k>` (such as `0.2.14-beta.2`), and on
every push to `prod` a full release `fold-server-v<major>.<minor>.<n>`, where
`n` is one more than the last full release for that `major.minor` (0 for the first, such as `1.0.0`) and `k` one
more than the last beta for that `n` (`server/src/release.ts`), so numbers
never skip. Betas used to be called nightlies and tagged `-n<k>`; those tags
still count towards `k`, and fold-server still accepts the `nightly` channel name
(from `--channel`, `config.json` and old heartbeats) as `beta`. A commit that already has a release on its channel is not published
again, and only the current tip of `main` or `prod` is ever published (a re-run
of an old commit builds but does not release). After a full release the
workflow points `prod` at the `main` commit it was promoted from when their
trees match, so squash merges do not make later promotions conflict (so do
not start the release workflow by hand on `prod`: its tip then has no full-release tag
and would be published again under the next number). On pull
requests it only builds (a dry run). The release notes start with an
update notice that `server/src/patch-notes.ts` writes with AI from the
description of the pull request the commit came from and the commit messages
since the last release on the channel (betas: since the previous beta; full
releases: the `main` commits since the betas of the previous version). It
uses OpenAI by default (`OPENAI_API_KEY` secret); the repository variables
`PATCH_NOTES_PROVIDER` (`openai` or `anthropic`, with `ANTHROPIC_API_KEY`)
and `PATCH_NOTES_MODEL` switch provider and model. It runs only when a release
is published, never on pull requests, and when it fails for any reason the
notes fall back to the pull request description, so a release never waits on
it. Emergency levels come only from labels and the commit message, and the AI
text is cleaned so it cannot fake the emergency line; fold-server shows that
text as the update notice on the site's Settings > Fold servers page, so write PR descriptions (above
all `main` to `prod` ones) for the people updating. `server/install.sh`
downloads the latest full release; `fold-server update` follows the server's
channel (`stable` by default, `beta` with `--channel beta`), so merging
to `prod` ships a new fold-server to everyone who updates, and merging to
`main` ships to beta servers. A PR labelled `emergency-1` or
`emergency-2` (or an `Emergency: 1`/`Emergency: 2` line in the squash commit)
makes an emergency release that running servers on its channel install by themselves within
15 minutes: level 1 stops running jobs and restarts at once (security holes),
level 2 waits for the running job (bad bugs). There is no status page any more:
admins see status, logs and updates in Settings > Fold servers through
`/api/admin/*` (`server/src/status.ts`); `--ui-port`, `--ui-host` and `--no-ui`
are still parsed so old service files start, but do nothing.

## Full send

Use bun only (npm is blocked). The bun version is pinned in `package.json`
(`packageManager`) and in `.github/workflows/ci.yml`; keep them in sync.

| Step      | Command                          |
| --------- | -------------------------------- |
| Install   | `bun install --frozen-lockfile`  |
| Typecheck | `bun run typecheck` (runs `next typegen` then `tsc --noEmit`) |
| Lint      | `bun run lint`                   |
| Test      | `bun run test` (`bun test`)      |
| Coverage  | `bun run test:coverage`          |
| Build     | `bun run build`                  |
| Dev       | `bun run dev`                    |

CI (`.github/workflows/ci.yml`, single job `ci`) runs install, typecheck,
lint, test and build on every pull request and on push to `main` and `prod`. The `ci`
check is required by the `main` ruleset, branches must be up to date before
merging, and PRs are squash-merged.

Tests live next to the code as `*.test.ts` and use `bun:test`. Every
function in `utils/` and `server/src/` has unit tests; keep it that way when
adding helpers (`bun run test:coverage` shows gaps). The React views have no
tests by design. They are
excluded from `tsconfig.json` because the project has no `@types/bun`; do not
add it without asking. Tests must never call real external APIs: stub
`globalThis.fetch` as `utils/fold-server-client.test.ts` does.

### Viewing the app

`bun run dev` serves the app at http://localhost:3000 (the credits page is
at `/credits`). There is no database or seed data; sign-in is required for the workbench. Every page needs
the Clerk keys (`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`) in
`.env.local`, or it answers 500; `next build` works without them. With them,
the page loads and the UniProt search works, and queueing a job needs a
running fold-server (`bun run build` in `server/`, then run it locally).

### What merging does

Vercel tracks `prod` for https://protein-fold-predictor.malcolmjh.com and
`main` for the protected preview at https://beta.protein-fold-predictor.malcolmjh.com.
The Boolean Vercel flag `maintenance-mode` is true in Production and false in
Preview and Development during review. The proxy returns 503 before Clerk
when maintenance is on. Missing or invalid flags default to maintenance in
production. Keep the flag on until the owner explicitly opens the site.
A push to `main` publishes a beta fold-server prerelease. Merging `main` into
`prod` publishes a full release independently of the web flag. Open promotion
PRs only when asked.

The site's base URL (for `metadataBase`, canonical links, Open Graph and
`app/sitemap.ts`) comes from `NEXT_PUBLIC_SITE_URL`, then Vercel's
`VERCEL_PROJECT_PRODUCTION_URL`, then `http://localhost:3000`
(`utils/site-url.ts`); do not hardcode the domain in the site. Setting
`SITE_REDIRECT_FROM_HOSTS` (comma-separated hostnames, read at build time by
`next.config.ts`, and only used while `NEXT_PUBLIC_SITE_URL` is set) redirects
those hosts to the site: 301 for pages, 308 for `/api/*` so heartbeats from
fold-servers that still use the old hostname keep working. fold-server cannot
read the site's environment, so `server/src/http.ts` (allowed origins) and
`server/src/telemetry.ts` (heartbeat URL) name the hostname directly; change
them when the domain changes.

The owner (Mooshay105) has approved this for full send: agents may merge their
own PRs to `main` once the merge gate passes (proof covers the diff, `ci` is
green, the branch is up to date and review findings are handled), and the
resulting production deploy is acceptable.

### Never touch

- `.env.local` or any other `.env*` file, and any secret value in them. Never
  print, commit, log or send one anywhere.
- The Vercel project, its settings, domains and environment variables.
- The `main` ruleset, branch protection and repo merge settings.
- Real calls to external APIs in tests or CI.
- `LICENCE.md` (GPL 3.0).

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
