# fold-server

A small self-hosted queue that runs [Boltz-2](https://github.com/jwohlwend/boltz)
on your own computer for [Genetic Fold Predictor](https://genetic-fold-predictor.malcolmjh.com).

When a prediction is too big for NVIDIA's hosted API (more than 12 chains, a
chain over 4096 residues, or a job that will not finish in time), the site sends
it to your fold-server instead. Jobs wait in a queue and run one at a time. On
the site, **My server** lists your jobs, and you can edit any job until it has
been predicted. Editing a running job restarts it with the new chains.

## Install

```sh
curl -fsSL https://github.com/Mooshay105/genetic-fold-predictor/releases/latest/download/install.sh | sh
```

This downloads the latest full release for Linux or macOS (x64 or arm64), checks its
SHA-256 and puts `fold-server` in `~/.local/bin`. To install it as a systemd user service that starts at
boot, pass `--service` and the server options in `FOLD_SERVER_ARGS`:

```sh
curl -fsSL https://github.com/Mooshay105/genetic-fold-predictor/releases/latest/download/install.sh \
  | FOLD_SERVER_ARGS="--cpu --boltz $HOME/boltz-env/bin/boltz" sh -s -- --service
```

fold-server needs Boltz to fold anything:

```sh
python3 -m venv ~/boltz-env && ~/boltz-env/bin/pip install boltz
```

Boltz can lag behind new Python releases; if `pip install boltz` fails, make
the venv with Python 3.12 (for example `uv venv --python 3.12 ~/boltz-env`). Use
a CUDA GPU if you can: on a CPU (`--cpu`), small proteins take minutes and long
ones take hours.

## Releases and channels

Changes go into a branch and, after review, a pull request into `main`. Every
merge to `main` publishes a **nightly** build, a GitHub prerelease numbered
`<next version>-n<k>`: after `0.2.13`, the nightlies are `0.2.14-n1`,
`0.2.14-n2` and so on. When `main` is ready, a pull request from `main` into
`prod` publishes the **full** release `0.2.14`, and nightlies go on with
`0.2.15-n1`. Each release's notes start with the description of the pull
request it came from, which the site's Settings > Fold servers page shows organization admins
as the update notice, so write the `main` to `prod` description for the people
updating.

A server follows one channel. `stable` (the default) gets only full releases;
`nightly` also gets nightly builds, whichever is newer:

```sh
fold-server update --channel nightly   # switch to nightly builds and install the newest
fold-server update --channel stable    # go back; installs the newest full release
```

The channel is saved in `config.json`, so a running server keeps following
it; `start --channel <name>` also sets it. Settings > Fold servers shows the channel.

## Update

On the site, open **Settings** (as an admin of the organization the server
belongs to) and press **Update and restart** under the server. It installs the new
version straight away; if a job is running, it lets that job finish, starts
nothing new, then restarts into the new version and carries on with the
queue. Or run `fold-server update` and then restart the server yourself
(a manual restart puts a running job back in the queue). Running the install script
again also updates, and it restarts the service if one is running. Updates
check the download against the release's `SHA256SUMS` and only replace the
binary once the new one runs.

### Emergency updates

A running server checks GitHub every 15 minutes (and when it starts) for
emergency releases, and installs them without anyone pressing a button:

| Level | For                                                  | What the server does                                   |
| ----- | ---------------------------------------------------- | ------------------------------------------------------ |
| 1     | Remote code execution and other security holes       | Stops the running job (it goes back in the queue), updates and restarts at once |
| 2     | Bad bugs, such as the server failing half its requests | Updates, lets the running job finish, then restarts   |

An emergency counts even if a normal release came out after it, so a server
that was off when it shipped still updates. If the service cannot restart
itself (no `Restart=on-failure`), a level 1 update shuts the old version down
and logs the command that starts the new one; a level 2 update waits for you
to run it. Pass `--no-emergency-updates` to turn this off; Settings > Fold servers
still says when an update is out.

To ship an emergency release, merge the fix with an `emergency-1` or
`emergency-2` label on its pull request, or with an `Emergency: 1` or
`Emergency: 2` line in the squash commit message. Into `main`, that makes an
emergency nightly; to reach stable servers, give the `main` to `prod` pull
request the label too. The release workflow then starts the release notes
with `Emergency update: level <n>.`, which is what servers look for.

As a systemd service, the server restarts itself after an update by exiting
with code 75, so the unit needs `Restart=on-failure` or `Restart=always`
(`--service` sets this). Started by hand, it starts the new version in its place.

## Run

```sh
fold-server start            # add --cpu if the machine has no GPU (much slower)
```

It prints a link like `http://127.0.0.1:8765/#token=...`. The link holds the
admin access token, so treat it like a password. `fold-server token --rotate`
makes a new one and invalidates old links (add the new link to your
organization again afterwards).

### Sharing it with an organization

Sign in on the site, create or join an organization, and as an organization
admin open **Settings** and add the server with a name and its link. Everyone
in the organization then gets the server in **My server** without pasting
anything: the site keeps the token and gives each member a ticket that lasts an
hour, signed with the server's token. The server records the member's name on
every job they add. Organization admins get admin tickets, so Settings > Fold servers
shows them each server's version, update notices and **Update and restart**
button, CPU, RAM and swap use, Boltz's setup, every job with who added it, and
the recent log. Members can use the server but not manage it.

You can still paste the link under **Your fold-server** in Settings > Fold servers yourself, with or without an account.

The status page that used to run on port 8766 is gone; Settings > Fold servers
replaces it. `--ui-port`, `--ui-host` and `--no-ui` are still accepted so old
service files keep working, but do nothing.

### Using it from another device

The site is served over https, so browsers only allow plain `http://` for
`localhost`. To use a fold-server on another machine (or from your phone), put it
behind an https tunnel and tell fold-server the public URL so the printed link
uses it. fold-server remembers the URL for `fold-server link` and later starts.

```sh
tailscale serve --bg 8765    # private to your tailnet; or: tailscale funnel --bg 8765 for the public internet
fold-server start --public-url https://my-machine.my-tailnet.ts.net
```

Keep the default `--host 127.0.0.1`. The tunnel connects to localhost. Every
device that opens the site needs Tailscale running (for `serve`), and some
browsers (Firefox, Zen) also ask you to allow the site to reach local network
devices. Allow it in the site's permissions.

## Commands and options

| Command                           | What it does                                                      |
| --------------------------------- | ----------------------------------------------------------------- |
| `fold-server start`               | Start the server and print the link                               |
| `fold-server link`                | Print the link again                                              |
| `fold-server jobs`                | List jobs, status, owner, and confidence metrics in the terminal  |
| `fold-server submit <file>`       | Queue a `.fasta`/`.fa` or Boltz `.yaml` file directly from CLI    |
| `fold-server cancel <id>`         | Cancel a queued or running job                                    |
| `fold-server retry <id>`          | Re-queue a failed or cancelled job                                |
| `fold-server export <id> [out]`   | Export a finished job's reproducible `.zip` bundle                |
| `fold-server user add <name>`     | Issue a per-user bearer token and shareable connection link       |
| `fold-server user list`           | List configured lab user names                                    |
| `fold-server user revoke <name>`  | Revoke a user's bearer token                                      |
| `fold-server update`              | Install the latest release on your channel (`--channel` switches) |
| `fold-server token --rotate`      | Make a new admin access token                                     |

| Option                   | Default                       | Meaning                                                                                   |
| ------------------------ | ----------------------------- | ----------------------------------------------------------------------------------------- |
| `--port`                 | `8765`                        | Port for the API the site talks to                                                        |
| `--host`                 | `127.0.0.1`                   | Address for the API                                                                       |
| `--no-emergency-updates` | off                           | Do not install emergency releases by themselves                                           |
| `--channel`              | channel of the running version | `stable` or `nightly`; remembered (see Releases and channels)                            |
| `--public-url`           |                               | https URL a tunnel gives the server, used in the link and remembered                      |
| `--origin`               |                               | Extra site origin allowed by CORS (repeatable)                                            |
| `--data-dir`             | `~/.local/share/fold-server`  | Where jobs, results and tokens are kept                                                   |
| `--boltz`                | `boltz`                       | The Boltz command                                                                         |
| `--cpu`                  | off                           | Run Boltz on the CPU                                                                      |
| `--gpus`                 |                               | Comma-separated CUDA GPU IDs (e.g. `0,1,2,3`), spawning one worker per GPU                |
| `--workers`              | `1`                           | Concurrent worker slots when `--gpus` is not specified                                    |
| `--max-memory`           | `75%`                         | RAM one Boltz job may hold before the rest goes to swap (`6G`, `75%`, or `off`). Linux    |
| `--msa-server`           | off                           | Build MSAs with the public ColabFold server (sends sequences to a third party)            |
| `--msa-server-url`       |                               | Private self-hosted ColabFold/MMseqs2 MSA server URL (enables MSAs without leaving LAN)   |
| `--msa-pairing-strategy` |                               | Boltz MSA pairing strategy (`greedy` or `complete`)                                       |

Chains can be protein, DNA, RNA, or ligands (SMILES/CCD with optional Boltz-2 binding affinity, cyclic polymers, PTMs, pocket/bond constraints, custom `.a3m`/`.csv` MSAs, and `.cif`/`.pdb` templates). Without `--msa-server` or `--msa-server-url`, protein chains without a custom MSA run in single-sequence mode.

On Linux, each Boltz job runs in its own systemd user scope with
its RAM capped at `--max-memory`. A job that needs more is not stopped: the
memory over the cap is moved to swap, so big inputs still finish, only slower,
and the rest of the machine keeps its RAM. If swap is full or missing, only
that job is killed and marked failed; fold-server keeps running. To fold very
long chains, give the machine a large swap file, for example:

```sh
sudo fallocate -l 32G /swapfile.fold && sudo chmod 600 /swapfile.fold
sudo mkswap /swapfile.fold && sudo swapon /swapfile.fold
echo '/swapfile.fold none swap sw 0 0' | sudo tee -a /etc/fstab
```

Without a systemd user session the cap is skipped with a warning in the log.

Stopping the server with Ctrl+C puts running jobs back in the queue, and jobs
survive restarts.

## Containers, HPC (Slurm / Apptainer) & Python Client

- **Docker:** `docker build -t fold-server server/` and run with `--gpus all -p 8765:8765` (see `server/Dockerfile`).
- **Apptainer / Singularity:** `apptainer build fold-server.sif server/fold-server.def` and launch on a Slurm GPU node with `sbatch server/slurm-example.sbatch`.
- **Python client (zero dependencies):** Copy or import `server/client/fold_server.py` into Jupyter notebooks or automated pipelines:

```python
from fold_server import FoldServerClient

client = FoldServerClient.from_link("http://127.0.0.1:8765/#token=...")
job = client.submit("kinase-atp", [
    {"id": "A", "type": "protein", "sequence": "MKTAYIAKQRQ..."},
    {"id": "B", "type": "ligand", "ligandFormat": "ccd", "sequence": "ATP", "predictAffinity": True},
])
done = client.wait(job["id"])
client.download_archive(done["id"], "kinase-atp.zip")
```

## HTTP API

Every `/api` request needs `Authorization: Bearer <token>` (admin token or a user token created with `fold-server user add`).

| Method   | Path                        | Does                                                                                     |
| -------- | --------------------------- | ---------------------------------------------------------------------------------------- |
| `GET`    | `/api/info`                 | Version, queue size, worker/GPU count, MSA privacy mode, authenticated user              |
| `GET`    | `/api/jobs`                 | All jobs, newest first (with live `progress`, `owner`, and confidence `summary`)         |
| `POST`   | `/api/jobs`                 | Queue `{ name, chains, options?, constraints?, templates? }`                             |
| `GET`    | `/api/jobs/:id`             | One job                                                                                  |
| `PATCH`  | `/api/jobs/:id`             | Edit `{ name?, chains?, options?, constraints?, templates? }`; `409` once done           |
| `POST`   | `/api/jobs/:id/cancel`      | Cancel a queued or running job                                                           |
| `POST`   | `/api/jobs/:id/retry`       | Re-queue a failed or cancelled job                                                       |
| `DELETE` | `/api/jobs/:id`             | Delete, stopping it if it is running                                                     |
| `GET`    | `/api/jobs/:id/structure`   | `{ text, format, models, confidence, yaml, provenance }` for a finished job              |
| `GET`    | `/api/jobs/:id/archive`     | Download reproducible `.zip` bundle (all models, confidence, PAE, input YAML, metadata)  |

## Development

The code lives in `server/src` and shares its request types and validation with
the site through `utils/fold-server-api.ts`. Its tests run with the rest of the
project (`bun run test` at the repo root) and use a fake runner, so they never
start Boltz.

To run from a checkout, use `bun src/cli.ts start` (self-update is off there).
`bun run build` writes `dist/fold-server` for this machine. Releases come from
`.github/workflows/release.yml`, which builds every platform with the version
`<major>.<minor>.<n>` on `prod` and `<major>.<minor>.<n>-n<k>` on `main`:
major and minor from `package.json`, `n` one more than the last full release,
and `k` one more than the last nightly for that `n` (see `src/release.ts`), so
versions never skip. After a full release, the workflow points `prod` back at
the `main` commit it was promoted from (only when their files are identical),
because squash merges would otherwise make the next promotion conflict. x64
builds use Bun's baseline target, so they run on CPUs without AVX2. The
`FOLD_SERVER_BASE_URL` (install script) and `FOLD_SERVER_RELEASES_API`
(updater release list) variables point them at different releases, for testing.
