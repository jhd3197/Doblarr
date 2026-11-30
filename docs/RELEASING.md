# Releasing Doblarr

Doblarr has two release pipelines side by side. Only the first one publishes.

| Workflow | Runs on | Publishes |
| --- | --- | --- |
| [`release.yml`](../.github/workflows/release.yml), "Release" | every push to `dev` and `main` | yes |
| [`release-standalone.yml`](../.github/workflows/release-standalone.yml), "Standalone release (dry run)" | manual run, or a pull request that touches the pipeline's files | never |

## What publishes today

Nothing changed here. Merging a `dev` → `main` pull request starts `release.yml`,
which creates the GitHub release `v<next patch>` and pushes
`ghcr.io/jhd3197/doblarr` as `latest`, `<version>` and `sha-<commit>` for amd64
and arm64. A push to `dev` pushes `dev` and `<next>.devN`. The version comes
from the existing tags (`.github/scripts/release_version.py`), not from
`doblarr/__init__.py`.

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
release workflow, pinned to Marcarr commit `3e11485`. How that pipeline works,
what each platform needs, how assets are named and what every input means is in
[Marcarr's RELEASING.md](https://github.com/jhd3197/marcarr/blob/3e1148581f0f06c53ace6d9cec7fc7e21d8f866a/docs/RELEASING.md).

Doblarr keeps no copy of the pipeline's scripts. Every job checks out Marcarr at
that same commit next to the Doblarr checkout and runs the build, smoke-test and
installer scripts from there. To pick up a pipeline fix, change the commit in
`uses:`; `pipeline_ref` is left out so it always equals it.

It builds and smoke-tests `Doblarr.<branch>.<version>.<platform>` for win-x64
(zip and installer), linux-x64, linux-arm64, linux-musl-x64, linux-musl-arm64,
osx-arm64 and osx-x64 (tar and `.app`), and uploads them with `SHA256SUMS` as
workflow artifacts. `dry_run` is hardcoded to `true` in the caller, so it creates
no tag, no GitHub release, no GHCR image and no PyPI upload. Doblarr does not
publish to PyPI at all.

To run it:

- Open a pull request that changes one of the files listed under `paths:` in
  the workflow. Unrelated pull requests do not run the matrix.
- Once the workflow file is on `main`: Actions → **Standalone release (dry run)**
  → Run workflow, on any branch. GitHub only offers a manual run for workflows
  that exist on the default branch, which is why the pull request trigger exists.

### Why the two coexist

The new pipeline is not hooked to pushes or tags. If it were, a release would
either publish twice or need the old workflow switched off in the same change,
before the standalone matrix had ever been green for Doblarr. So the old
pipeline keeps publishing, and the new one only proves the builds.

### What Doblarr carries for it

- `doblarr/ui`: the workflow copies `ui/dist` there before building the wheel and
  checks the wheel for `doblarr/ui/index.html`. `pyproject.toml` ships that folder
  as package data, `setup.py` skips its own `doblarr/web` copy when it is present,
  and the server serves `doblarr/web`, then `doblarr/ui`, then a checkout's `ui/dist`.
- `ui/package.json` and `ui/package-lock.json`: a shim, not the UI's package.
  Marcarr's UI build step runs `npm ci && npm run build` inside the UI folder, and
  treats a folder with an `index.html` but no `package.json` as a finished static
  site, which would ship the unbuilt React source. Doblarr's `package.json` is at
  the repo root and its script is `build:ui`, so the shim's `build` runs
  `npm ci` and `npm run build:ui` one level up. Vite still writes `ui/dist`.
  `npm run build:ui` and the Dockerfile do not use the shim. Remove both files
  when Marcarr's build step can be told where `package.json` and the script are.
- `DOBLARR_CONFIG`: the packaged launchers set it to `config/config.yaml` next to
  them, and the smoke tests expect the app to write its config there. Doblarr uses
  it when no `-c` is given; without it, `config.yaml` in the current directory as
  before. `DOBLARR_DATA_DIR`, which the launchers also set, is not read: the job
  store and the work folder still follow the config and the current directory.
- `.github/release.yml` and the label reminder in the pull request template.

The musl legs compile scikit-learn, which has no musllinux wheels. The pipeline
handles that itself (upstream ninja instead of Alpine's); `build_jobs: "4"` only
sets how many compile jobs it runs. If a musl leg fails in the scikit-learn
build, try `"1"` first.

## Cutover (not done yet)

Planned once Marcarr 0.3.3 is tagged, as one coordinated change:

1. Pin `uses:` to the Marcarr tag instead of the commit.
2. Set `__version__` in `doblarr/__init__.py` to the real next version. It still
   says `0.1.0` while the releases are at `v0.1.16`; the new pipeline reads the
   version from that file and requires the tag to match it. Until then dry-run
   assets are named `Doblarr.<branch>.0.1.0.*`.
3. Give the new workflow a `v*.*.*` tag trigger and a real `dry_run` value, and
   in the same change stop `release.yml` from creating releases and pushing
   `latest`, so exactly one pipeline publishes.
4. Check the image tags. `publish_dev_images` is already set, so once the workflow
   also runs on pushes to `dev` it keeps producing `dev` and `<next>.devN`, but `<next>` then comes from
   `doblarr/__init__.py` rather than from the tags, and the release tags become
   `X.Y.Z`, `X.Y`, `latest` and the commit.
