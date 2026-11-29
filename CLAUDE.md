# Genetic Fold Predictor

Next.js 16 (App Router) + React 19 + Tailwind 4 site that sends protein/DNA
sequences (protein, DNA or RNA) to NVIDIA's hosted Boltz-2 (default, returns mmCIF) or OpenFold3
(returns PDB) API (`utils/actions.ts`, a server action, polling NVCF while a
job is queued; `app/page.tsx` sets `maxDuration = 300` for it) and renders the
result with 3Dmol.js in the browser. The UI has two themes, Modern and
Windows 98, chosen by the `theme` cookie; both views share
`app/components/use-predictor.ts`.

`server/` is `fold-server`, a self-hosted CLI (Bun, no dependencies) that
queues jobs and runs the local `boltz predict` command. The browser talks to it
directly (`utils/fold-server-client.ts`, `app/components/use-fold-server.ts`)
when NVIDIA's API cannot take a job. `utils/fold-server-api.ts` holds the
shared types and validation. Server code uses only `node:*` APIs plus
`Bun.serve` (typed locally in `server/src/cli.ts`), so the root typecheck and
tests cover it. Build it with `bun run build` inside `server/`; its tests
must never start a real Boltz process.

`.github/workflows/release.yml` builds fold-server for Linux and macOS and, on
every push to `main`, publishes a GitHub release tagged
`fold-server-v<major>.<minor>.<n>` with `install.sh` and `SHA256SUMS`, where
`n` is one more than the last release for that `major.minor`
(`server/src/release.ts`), so numbers never skip; a commit that already has a
release is not published again, and only the current tip of `main` is ever
published (a re-run of an old commit builds but does not release). On pull requests it only builds (a dry run). `server/install.sh`
and `fold-server update` download from the latest release, so a merge ships a
new fold-server to everyone who updates. A PR labelled `emergency-1` or
`emergency-2` (or an `Emergency: 1`/`Emergency: 2` line in the squash commit)
makes an emergency release that running servers install by themselves within
15 minutes: level 1 stops running jobs and restarts at once (security holes),
level 2 waits for the running job (bad bugs). The status page (`server/src/ui.ts`)
is served on its own port (`--ui-port`, default 8766).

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
lint, test and build on every pull request and on push to `main`. The `ci`
check is required by the `main` ruleset, branches must be up to date before
merging, and PRs are squash-merged.

Tests live next to the code as `*.test.ts` and use `bun:test`. Every
function in `utils/` and `server/src/` has unit tests; keep it that way when
adding helpers (`bun run test:coverage` shows gaps). The React views have no
tests by design. They are
excluded from `tsconfig.json` because the project has no `@types/bun`; do not
add it without asking. Tests must never call the real NVIDIA API: stub
`globalThis.fetch` as `utils/actions.test.ts` does.

### Viewing the app

`bun run dev` serves the app at http://localhost:3000 (the credits page is
at `/credits`). There is no login and no database or seed data. The page loads
and the preset picker works without any secrets, but pressing Predict calls
the NVIDIA API and needs `NVIDIA_API_KEY` in `.env.local`. Without a key the
request fails and the page shows its "Oops!" error message, which is expected.

### What merging does

Merging to `main` triggers a Vercel **production** deploy to
https://genetic-fold-predictor.malcolmjh.com through the Vercel GitHub
integration (there is no deploy workflow or `vercel.json` in the repo), and
publishes a new fold-server release (see above).

The owner (Mooshay105) has approved this for full send: agents may merge their
own PRs to `main` once the merge gate passes (proof covers the diff, `ci` is
green, the branch is up to date and review findings are handled), and the
resulting production deploy is acceptable.

### Never touch

- `.env.local` or any other `.env*` file, and the `NVIDIA_API_KEY` value. Never
  print, commit, log or send it anywhere.
- The Vercel project, its settings, domains and environment variables.
- The `main` ruleset, branch protection and repo merge settings.
- Real NVIDIA API calls in tests or CI (they cost credits and need the key).
- `LICENCE.md` (GPL 3.0).

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
