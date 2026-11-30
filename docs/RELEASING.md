# Releasing Doblarr

Doblarr has two release pipelines side by side. Only the first one publishes.

| Workflow | Runs on | Publishes |
| --- | --- | --- |
| [`release.yml`](../.github/workflows/release.yml), "Release" | every push to `dev` and `main` | yes |
| [`release-standalone.yml`](../.github/workflows/release-standalone.yml), "Standalone release (dry run)" | manual run, a pull request that touches the pipeline's files, every push to `dev` | never |

## What publishes today

Merging a `dev` → `main` pull request starts `release.yml`,
which creates the GitHub release `v<next patch>` and pushes
`ghcr.io/jhd3197/doblarr` as `latest`, `<version>` and `sha-<commit>` for amd64
and arm64. A push to `dev` pushes `dev` and `<next>.devN`. The version comes
from the existing tags (`.github/scripts/release_version.py`), not from
`doblarr/__init__.py` (see [The version](#the-version)).

One visible difference: GitHub's generated notes now follow
[`.github/release.yml`](../.github/release.yml), so the notes of the existing
releases are grouped too. Label pull requests accordingly:

| Labels | Section |
| --- | --- |
| `feature`, `enhancement` | Features |
| `fix`, `bug` | Fixes |
| none of the above | Other |
| `dependencies`, `skip-changelog`, `ignore-for-release` | omitted |

## The standalone pipeline (dry run only)

`release-standalone.yml` is a thin caller of Marcarr's reusable Sonarr-style
release workflow, pinned to the Marcarr tag `v0.3.4`
(`jhd3197/marcarr/.github/workflows/release-reusable.yml@v0.3.4`). How that
pipeline works, what each platform needs, how assets are named and what every
input means is in
[Marcarr's RELEASING.md at that tag](https://github.com/jhd3197/marcarr/blob/v0.3.4/docs/RELEASING.md).

Doblarr keeps no copy of the pipeline's scripts. Every job checks out Marcarr at
the tag's commit next to the Doblarr checkout and runs the build, smoke-test and
installer scripts from there. `pipeline_ref` is left out so it always equals the
pin. To pick up a pipeline fix, change the tag in `uses:` by hand, in a pull
request, and merge it when the dry run is green. Dependabot is told to leave
that line alone (`.github/dependabot.yml`): an automatic bump would bring in a
pipeline nobody ran.

`dry_run` is a literal `true` in the caller, for every event. So the workflow
creates no tag, no GitHub release, no release asset, no GHCR image and no PyPI
upload. Doblarr does not publish to PyPI at all.

What each event runs:

| Event | Runs | Output |
| --- | --- | --- |
| pull request touching a file under `paths:` | full standalone matrix | workflow artifacts |
| manual run | full standalone matrix | workflow artifacts |
| manual run with **simulate_dev_push** | dev-image path, on the branch you chose | image built, not pushed |
| push to `dev` | dev-image path | image built, not pushed |

The full matrix builds and smoke-tests `Doblarr.<branch>.<version>.<platform>`
for win-x64 (zip and installer), linux-x64, linux-arm64, linux-musl-x64,
linux-musl-arm64, osx-arm64 and osx-x64 (tar and `.app`), and uploads them with
`SHA256SUMS` as workflow artifacts.

The dev-image path builds the wheel and the amd64 + arm64 container image and
skips the standalone matrix. It prints the tags the image would get (`dev`,
`<next>.devN`, `sha-<commit>`) and stops there.

To run the full matrix:

- Open a pull request that changes one of the files listed under `paths:` in
  the workflow. Unrelated pull requests do not run it (about 20 minutes on
  eight runners).
- Once the workflow file is on `main`: Actions → **Standalone release (dry run)**
  → Run workflow, on any branch. GitHub only offers a manual run for workflows
  that exist on the default branch, which is why the pull request trigger exists.

### Why the two coexist, and why nothing is published twice

`release.yml` pushes `dev`, `<next>.devN` and `sha-<commit>` to GHCR on every
push to `dev`. The standalone workflow now also runs on every push to `dev`, so
the dev-image path is exercised on real pushes before it has to carry them. It
cannot push anything:

- `dry_run: true` is hardcoded, not an expression. In the reusable workflow a
  dry run never sets `publish` or `publish_dev`; the image build runs with
  `push: false` and the registry login step is skipped.
- `publish_dev_images` is true only on a push to `dev`. It selects the
  dev-image path; with `dry_run` true it does not publish. On pull requests and
  manual runs it is false, so those stay the full matrix, also when a manual run
  is started from `dev`.
- A manual run with **simulate_dev_push** passes the reusable workflow's own
  `simulate_dev_push` input (new in v0.3.4), which takes the dev-image path on
  the branch the run was started from. It is dry-run only: the reusable workflow
  fails at once if `dry_run` is not true. Before v0.3.4 the caller got the same
  effect by pointing `dev_branch` at the current branch; that is gone.
- There is no tag trigger and no `main` trigger, so no release can start here.

So `release.yml` is still the only workflow that writes to GHCR or creates a
release, and the two cannot fight over `dev`.

### The version

`__version__` in `doblarr/__init__.py` is `0.1.19.dev0`.

- The latest release on `main` is `v0.1.18`. Marcarr's convention, which this
  pipeline assumes: after a release, `dev` carries the next version with a
  `.dev0` suffix, and the final `X.Y.Z` is written only in the change that cuts
  that release. This is not that change, so it is `0.1.19.dev0`, not `0.1.19`.
- The new pipeline reads the version from this file. `<next>` in `<next>.devN`
  is the version without its `.devN`; a final `X.Y.Z` gets its patch bumped
  instead. A plain `0.1.19` on `dev` would therefore give `0.1.20.devN` and skip
  a version. Dry-run assets are named `Doblarr.<branch>.0.1.19.dev0.*`, with
  `/` in a branch name written as `-`.
- `release.yml` is not affected. It takes the version from the git tags and
  falls back to this file only when there is no stable tag at all. It writes the
  version it picked into the file in the runner's workspace and never commits
  it. Its next release from `main` is still `v0.1.19`.
- `pyproject.toml` reads the package version from `doblarr.__version__`, so a
  wheel built from `dev` is `0.1.19.dev0`.
- Knowledge packs compare their `app_versions` (`>=0.1`) against the numeric
  part only, so a `.dev0` build still loads the starter pack.

### What Doblarr carries for it

- `doblarr/ui`: the workflow copies `ui/dist` there before building the wheel and
  checks the wheel for `doblarr/ui/index.html`. `pyproject.toml` ships that folder
  as package data, `setup.py` skips its own `doblarr/web` copy when it is present,
  and the server serves `doblarr/web`, then `doblarr/ui`, then a checkout's `ui/dist`.
- No UI shim. `ui/package.json` and `ui/package-lock.json` existed only because
  the pipeline used to run `npm ci && npm run build` inside the UI folder. The
  caller now sets `ui_package_dir: "."` and
  `ui_build_command: npm ci --no-audit --no-fund && npm run build:ui`, so the UI
  is built from the real `package.json` at the repo root, the same way the
  Dockerfile does it. Vite writes `ui/dist`.
- `asset_branch` is the branch name (the pull request's head branch on a pull
  request, where `ref_name` would be `123/merge`).
- `DOBLARR_CONFIG`: when no `-c` is given, Doblarr reads and writes its config at
  `$DOBLARR_CONFIG`, else `config.yaml` in the current directory. This stays. It
  is what makes the packaged launchers work: they set it to `config/config.yaml`
  next to themselves. The smoke tests check exactly that (`expected_config`,
  default `true`): they fail unless the app creates the file at `$DOBLARR_CONFIG`.
  It first went in because the Windows smoke test used to start the server
  without a working directory; since v0.3.3 the smoke tests run from the
  extracted app folder, but the launcher behavior is wanted either way.
- `DOBLARR_DATA_DIR`: the work folder (`paths.work_dir`: the job database,
  logs, caches and models) goes there unless the config file names one itself.
  The launchers set it to `config/data` next to themselves, so an unpacked
  Doblarr no longer writes `./work` into whatever folder it was started from.
  Since v0.3.4 the smoke tests fail unless the app creates that folder
  (`data_dir_env`, default `DOBLARR_DATA_DIR`), so this is required, not
  optional. Docker and a checkout do not set it and are unchanged.
  `paths.output_dir` is not affected: it still defaults to `./output`.
  `/api/health` does not report a `data_dir`, so the smoke tests' second check
  (a reported folder must match) does not apply.
- `.github/release.yml` and the label reminder in the pull request template.

Three workarounds for v0.3.3 are gone with v0.3.4, which fixed them upstream:

| Was | Why it is gone |
| --- | --- |
| `npm_cache_dependency_path: package-lock.json` | Joined paths are normalized, so `ui_package_dir: "."` no longer gives `././package-lock.json`, which `actions/setup-node` rejected. The lockfile is detected again. |
| `asset_branch: pr<number>` on pull requests | The Windows installer is compiled from a short staging folder (`C:\b`) and renamed afterwards, so a long branch name with a `.devN` version no longer pushes Inno Setup past MAX_PATH (260). |
| `publish_dev_images` and `dev_branch` expressions for **simulate_dev_push** | The reusable workflow has a `simulate_dev_push` input. |

The musl legs compile scikit-learn, which has no musllinux wheels. The pipeline
handles that itself (upstream ninja instead of Alpine's); `build_jobs: "4"` only
sets how many compile jobs it runs. If a musl leg fails in the scikit-learn
build, try `"1"` first.

## Cutover (not done yet)

One coordinated change, later. Until then leave `dry_run: true` alone.

1. In the standalone workflow: add the `v*.*.*` tag trigger, make `dry_run` and
   `asset_branch` real values (Marcarr's example uses
   `dry_run: ${{ github.event_name != 'push' }}`), and drop "(dry run)" from the name.
2. In the same change, stop `release.yml` from creating releases and pushing
   images, so exactly one pipeline publishes. From then on the new workflow's
   push-to-`dev` path, with `dry_run` false, is what pushes `dev` and
   `<next>.devN`.
3. Releases then follow Marcarr's steps: set `__version__` to the final `X.Y.Z`
   on `dev`, promote to `main`, tag the merge commit `vX.Y.Z` (the tag must match
   the file), and afterwards set `dev` to the next `.dev0`. The version no longer
   comes from the tags.
4. Expect the image tags to change shape: a release gets `latest`, `X.Y.Z`,
   `X.Y` and `sha-<commit>`; `N` in `<next>.devN` becomes the new workflow's run
   number, which starts lower than `release.yml`'s.
