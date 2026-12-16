# fold-server

A self-hosted folding queue for [Genetic Fold Predictor](https://genetic-fold-predictor.malcolmjh.com)
that runs **Boltz-2**, **Boltz-1**, **Chai-1**, **Protenix**, **OpenFold3**, **ESMFold**, and local **AlphaFold3** on your own machine.

When a prediction is too big for NVIDIA's hosted API (more than 12 chains, a
chain over 4096 residues, or a job that will not finish in time), uses a
local-only engine, or must stay private, the site sends it to your fold-server
instead. Jobs wait in a queue and run across your configured GPU/CPU workers. On
the site, **Jobs** lists your jobs, and you can edit any job until it has been
predicted. Editing a running job restarts it with the new chains.

## Install

```sh
curl -fsSL https://github.com/Mooshay105/genetic-fold-predictor/releases/latest/download/install.sh | sh
```

That one command is all a new server needs. It downloads the latest full release for
Linux or macOS (x64 or arm64), checks its SHA-256 and puts `fold-server` in `~/.local/bin`.
Then, if it has a terminal to ask on, it asks three things:

1. **A name for the server**, such as `Lab iMac` (Enter keeps the computer's name). The
   link fold-server prints carries it, so the site fills it in when you add the server.
   Change it later with `fold-server name <name>`.
2. **Which models to install** (Boltz-2 & Boltz-1, Chai-1, Protenix, OpenFold3). Nothing is
   installed without your answer. Each goes into its own Python virtual environment under
   `~/.local/share/fold-server/engines/` with its own PyTorch. When the system has no
   Python the model supports, fold-server downloads one with a pinned, checksum-checked
   [uv](https://docs.astral.sh/uv/) into `~/.local/share/fold-server/tools/`; nothing is
   installed system-wide and no `sudo` is needed.
3. **Whether to run it in the background** (Linux with systemd): yes creates a systemd user
   service that starts with the computer.

Each new model then folds one tiny protein (`fold-server engines warmup`), which makes it
download its weights now rather than on your first real job. Expect roughly 10 GB per
model and, on a CPU, several minutes per warm-up; Ctrl-C skips the rest. Without an NVIDIA
GPU (`nvidia-smi`), the script adds `--cpu` for you. At the end it prints the link to add
under Settings > Fold servers on the site.

Run the same command again to update. It keeps your name, models and service, and offers
only the models you do not have yet.

Pass `--no-engines` to skip the question and manage your own environments:

```sh
curl -fsSL https://github.com/Mooshay105/genetic-fold-predictor/releases/latest/download/install.sh | sh -s -- --no-engines
```

To create the systemd user service without being asked, for example with your own server options in `FOLD_SERVER_ARGS`, pass `--service`:

```sh
curl -fsSL https://github.com/Mooshay105/genetic-fold-predictor/releases/latest/download/install.sh \
  | FOLD_SERVER_ARGS="--public-url https://gpu.example.ts.net" sh -s -- --service
```

Use a CUDA GPU if you can: on a CPU (`--cpu`), small proteins take minutes and long
ones take hours.

## Local engines

`fold-server` finds engines when it starts, in this order (restart it after installing one):
1. An explicit CLI flag (`--boltz`, `--chai`, `--protenix`, `--openfold3`, `--esmfold`, `--alphafold3`). If the command it names does not run, fold-server logs a warning and tries the next two places.
2. The executable on your `PATH`.
3. The managed virtual environment under `<dataDir>/engines/<engine>/bin/`.

| Engine | Package / Command | `engines install` | Notes |
| ------ | ----------------- | ----------------- | ----- |
| **Boltz-2 & Boltz-1** | `boltz` (`boltz`) | Yes, on request | Proteins, DNA, RNA, ligands, affinity (Boltz-2), constraints, templates |
| **Chai-1** | `chai_lab` (`chai-lab`) | Yes, on request | Proteins, DNA, RNA, ligands (SMILES only) |
| **Protenix** | `protenix` (`protenix`) | Yes, on request | Open AlphaFold3 reproduction (proteins, DNA, RNA, ligands) |
| **OpenFold3** | `openfold3` (`run_openfold`) | Yes, on request | Open AlphaFold3-style complex prediction; downloads its weights to `~/.openfold3` on its first job (or `fold-server engines warmup openfold3`) |
| **ESMFold** | `transformers` (`esmfold-hf`) | Yes, on request, with 16 GB of RAM | Fast protein folding without MSA, run through Hugging Face `transformers` (`facebook/esmfold_v1`, about 8 GB of weights). fold-server writes the `esmfold-hf` script into the venv; it takes `esm-fold`'s flags and joins chains with ESM's poly-G linker. Offered only on machines with at least 15 GiB of RAM, but `fold-server engines install esmfold` installs it anywhere. An older `esm-fold` install is still used |
| **AlphaFold3** | your own wrapper | No | Needs Linux, an NVIDIA GPU and approved DeepMind weights; `fold-server engines alphafold3` prints the steps, as does `engines install` when it finishes. AlphaFold3 has no installed command: write a script that runs `python run_alphafold.py --model_dir=... --db_dir=... "$@"` and pass it as `--alphafold3 <script>`; fold-server adds `--json_path` and `--output_dir` |

Manage engines at any time:

```sh
fold-server engines list                 # show which engines are detected
fold-server engines install              # asks which missing engines to install (needs a terminal)
fold-server engines install chai1 boltz  # install the named engines without asking
fold-server engines warmup               # fold a tiny protein with each installed engine so it downloads its weights
fold-server engines warmup boltz --cpu   # the same for named engines, on the CPU
fold-server engines alphafold3           # print how to set up AlphaFold3 by hand
```

Each engine is installed into its own isolated virtual environment so conflicting
PyTorch or dependency versions never interfere. The engines' published requirements need an
older Python than current Linux releases ship: Boltz and Chai-1 need Python 3.10 to 3.12,
Protenix exactly 3.11 (it pins `scikit-learn-extra`, which has wheels only up to 3.11, and a NumPy
that needs 3.11 or newer), OpenFold3 3.12 or 3.13, and ESMFold (current `transformers` and
`torch`) 3.11 or newer. `engines install` uses the newest
`python3.X` on your `PATH` that the engine supports, then `python3`. When neither fits, it
downloads uv (version pinned in `server/src/uv.ts`, checked against its SHA-256) and has it
fetch a supported Python into `<dataDir>/tools/python`, instead of letting pip build old
packages from source. Pass `--python <path>` to choose the interpreter yourself. pip's temporary files go in `<dataDir>/engines/.tmp` rather than `/tmp`,
which is often a small RAM disk with a per-user quota. If one engine fails to install, the
others still do. Weights are fetched by each engine itself on its first job, into its own
cache (`~/.boltz`, Chai-1's download folder, `~/.openfold3`, the Hugging Face cache for ESMFold, ...); `fold-server engines warmup`
runs that first job for you. The Protenix, Chai-1 and OpenFold3 command lines follow their published
documentation but have not been run against every version, so if a job fails, the
job's error shows the engine's own output.

## Releases and channels

Changes go into a branch and, after review, a pull request into `main`. Every
merge to `main` publishes a **beta**, a GitHub prerelease numbered
`<next version>-beta.<k>`: for example `1.0.0-beta.1`, `1.0.0-beta.2` and so on. When `main`
is ready, a pull request from `main` into `prod` publishes the **full** release
`1.0.0`, and betas go on with `1.0.1-beta.1`. Betas were once called nightly
builds and numbered `<next version>-n<k>`; the count carries on from those, so
`1.0.1-n5` is followed by `1.0.1-beta.6`. A new major or minor version
starts at patch 0. Each release's notes start with
the description of the pull request it came from, which the site's Settings >
Fold servers page shows organization admins as the update notice, so write the
`main` to `prod` description for the people updating.

A server follows one channel. `stable` (the default) gets only full releases;
`beta` also gets betas, whichever is newer:

```sh
fold-server update --channel beta      # switch to betas and install the newest
fold-server update --channel stable    # go back; installs the newest full release
```

A fold-server older than the first beta does not know the name `beta` yet; use
`--channel nightly` there, which newer versions read as `beta`.

The channel is saved in `config.json`, so a running server keeps following
it; `start --channel <name>` also sets it. Settings > Fold servers shows the channel.

## Update

On the site, open **Settings > Fold servers** (as an admin of the organization
the server belongs to) and press **Update and restart** under the server. It
installs the new version (never new engines: those are only installed when you ask
on the command line); if a job is running,
it lets that job finish, starts nothing new, then restarts into the new version
and carries on with the queue. Or run `fold-server update` and restart the server
yourself; on a terminal it then asks about missing engines (add `--no-engines` to
skip the question). Running the
install script again also updates and restarts the service if one is running.
Updates check the download against the release's `SHA256SUMS` and only replace
the binary once the new one runs.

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
emergency beta; to reach stable servers, give the `main` to `prod` pull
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

### Heartbeat

When it starts and once a day, the server sends one small message to the site
(`/api/heartbeat`), which passes it on to the site's analytics: a random
install id kept in `config.json`, the fold-server version, the update channel
and whether emergency updates are on. It sends nothing else: no hostname,
jobs, sequences, users or tokens. Start the server with `--no-telemetry` to
stop it (remembered; `--telemetry` turns it back on), or set
`FOLD_SERVER_TELEMETRY=0`. See https://genetic-fold-predictor.malcolmjh.com/privacy.

### Sharing it with an organization

Sign in on the site, create or join an organization, and as an organization
admin open **Settings > Fold servers** and add the server with a name and its
link. Everyone in the organization then gets the server automatically without
pasting anything: the site keeps the token and gives each member a ticket that
lasts an hour, signed with the server's token. The server records the member's
name on every job they add. Organization admins get admin tickets, so Settings >
Fold servers shows them each server's version, installed engines, update notices
and **Update and restart** button, CPU, RAM and swap use, every job with who
added it, and the recent log. Members can use the server but not manage it.

You can still paste the link under **Your fold-server** in Settings > Fold servers yourself, with or without an account.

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

| Command                                | What it does                                                      |
| -------------------------------------- | ----------------------------------------------------------------- |
| `fold-server start`                    | Start the server and print the link                               |
| `fold-server link`                     | Print the link again                                              |
| `fold-server engines list`             | Show detected and missing local folding engines                   |
| `fold-server engines install [names]`  | Install the named engines into isolated venvs, or ask which       |
| `fold-server engines warmup [names]`   | Fold a tiny protein with each engine so it downloads its weights  |
| `fold-server name [<name>]`            | Show or set the display name the printed link carries             |
| `fold-server jobs`                     | List jobs, status, owner, and confidence metrics in the terminal  |
| `fold-server submit <file>`            | Queue a `.fasta`/`.fa` or Boltz `.yaml` file (`--model <engine>`) |
| `fold-server cancel <id>`              | Cancel a queued or running job                                    |
| `fold-server retry <id>`               | Re-queue a failed or cancelled job                                |
| `fold-server export <id> [out]`        | Export a finished job's reproducible `.zip` bundle                |
| `fold-server user add <name>`          | Issue a per-user bearer token and shareable connection link       |
| `fold-server user list`                | List configured lab user names                                    |
| `fold-server user revoke <name>`       | Revoke a user's bearer token                                      |
| `fold-server update`                   | Install the latest release, then ask about missing engines        |
| `fold-server token --rotate`           | Make a new admin access token                                     |

| Option                   | Default                        | Meaning                                                                                   |
| ------------------------ | ------------------------------ | ----------------------------------------------------------------------------------------- |
| `--port`                 | `8765`                         | Port for the API the site talks to                                                        |
| `--host`                 | `127.0.0.1`                    | Address for the API                                                                       |
| `--no-emergency-updates` | off                            | Do not install emergency releases by themselves                                           |
| `--no-telemetry`         | off                            | Stop the anonymous daily heartbeat; remembered, `--telemetry` turns it back on (see Heartbeat) |
| `--no-engines`           | off                            | Do not ask about installing engines during `update`                                       |
| `--channel`              | channel of the running version | `stable` or `beta` (`nightly` still works); remembered (see Releases and channels)        |
| `--public-url`           |                                | https URL a tunnel gives the server, used in the link and remembered                      |
| `--origin`               |                                | Extra site origin allowed by CORS (repeatable)                                            |
| `--data-dir`             | `~/.local/share/fold-server`   | Where jobs, results, tokens, and managed engine venvs are kept                            |
| `--boltz`                | auto (`boltz`)                 | The `boltz` command for Boltz-2 and Boltz-1                                               |
| `--chai`                 | auto (`chai-lab`)              | The `chai-lab` command for Chai-1                                                         |
| `--protenix`             | auto (`protenix`)              | The `protenix` command for Protenix                                                       |
| `--openfold3`            | auto (`run_openfold`)          | The `run_openfold` command for OpenFold3                                                  |
| `--esmfold`              | auto (`esm-fold`, `esmfold-hf`) | The command for ESMFold                                                                  |
| `--alphafold3`           | `alphafold3`                   | Local AlphaFold3 runner command                                                           |
| `--model`                | `boltz2`                       | Engine for `fold-server submit`                                                           |
| `--cpu`                  | off                            | Run predictions on the CPU                                                                |
| `--gpus`                 |                                | Comma-separated CUDA GPU IDs (e.g. `0,1,2,3`), spawning one worker per GPU                |
| `--workers`              | `1`                            | Concurrent worker slots when `--gpus` is not specified                                    |
| `--max-memory`           | `75%`                          | RAM one job may hold before the rest goes to swap (`6G`, `75%`, or `off`). Linux          |
| `--msa-server`           | off                            | Build MSAs with the public ColabFold server (sends sequences to a third party)            |
| `--msa-server-url`       |                                | Private self-hosted ColabFold/MMseqs2 MSA server URL (enables MSAs without leaving LAN)   |
| `--msa-pairing-strategy` |                                | Boltz MSA pairing strategy (`greedy` or `complete`)                                       |

Chains can be protein, DNA, RNA, or ligands (SMILES/CCD with optional Boltz-2 binding affinity, cyclic polymers, PTMs, pocket/bond constraints, custom `.a3m`/`.csv` MSAs, and `.cif`/`.pdb` templates). Without `--msa-server` or `--msa-server-url`, protein chains without a custom MSA run in single-sequence mode.

On Linux, each job runs in its own systemd user scope with its RAM capped at
`--max-memory`. A job that needs more is not stopped: the memory over the cap is
moved to swap, so big inputs still finish, only slower, and the rest of the
machine keeps its RAM. If swap is full or missing, only that job is killed and
marked failed; fold-server keeps running. To fold very long chains, give the
machine a large swap file, for example:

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
| `GET`    | `/api/info`                 | Version, installed `engines`, queue size, worker/GPU count, MSA posture, current user    |
| `GET`    | `/api/jobs`                 | All jobs, newest first (with `model`, live `progress`, `owner`, and confidence `summary`)|
| `POST`   | `/api/jobs`                 | Queue `{ name, chains, model?, options?, constraints?, templates? }`                     |
| `GET`    | `/api/jobs/:id`             | One job                                                                                  |
| `PATCH`  | `/api/jobs/:id`             | Edit `{ name?, chains?, model?, options?, constraints?, templates? }`; `409` once done   |
| `POST`   | `/api/jobs/:id/cancel`      | Cancel a queued or running job                                                           |
| `POST`   | `/api/jobs/:id/retry`       | Re-queue a failed or cancelled job                                                       |
| `DELETE` | `/api/jobs/:id`             | Delete, stopping it if it is running                                                     |
| `GET`    | `/api/jobs/:id/structure`   | `{ text, format, models, confidence, yaml, provenance }` for a finished job              |
| `GET`    | `/api/jobs/:id/archive`     | Download reproducible `.zip` bundle (all models, confidence, PAE, input YAML, metadata)  |

## Development

The code lives in `server/src` and shares its request types and validation with
the site through `utils/fold-server-api.ts` and `utils/models.ts`. Its tests run
with the rest of the project (`bun run test` at the repo root) and use stubbed
runners, so they never start real folding models.

To run from a checkout, use `bun src/cli.ts start` (self-update is off there).
`bun run build` writes `dist/fold-server` for this machine. Releases come from
`.github/workflows/release.yml`, which builds every platform with the version
`<major>.<minor>.<n>` on `prod` and `<major>.<minor>.<n>-beta.<k>` on `main`:
major and minor from `package.json`, `n` one more than the last full release,
and `k` one more than the last beta for that `n` (see `src/release.ts`), so
versions never skip. After a full release, the workflow points `prod` back at
the `main` commit it was promoted from (only when their files are identical),
because squash merges would otherwise make the next promotion conflict. x64
builds use Bun's baseline target, so they run on CPUs without AVX2. The
`FOLD_SERVER_BASE_URL` (install script) and `FOLD_SERVER_RELEASES_API`
(updater release list) variables point them at different releases, for testing.
