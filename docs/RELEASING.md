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

`release-standalone.yml` calls Marcarr's reusable Sonarr-style release workflow,
pinned to Marcarr commit `94527d5`. How that pipeline works, what each platform
needs and how assets are named is in
[Marcarr's RELEASING.md](https://github.com/jhd3197/marcarr/blob/94527d5cb1b29d4d91a567bcd355a5e8f4a516c2/docs/RELEASING.md).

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

- `scripts/standalone/` and `scripts/windows/`: copied from Marcarr and adapted.
  The smoke tests start `doblarr serve` in an empty folder with no config and
  poll `/api/health`; no extras are installed; the Windows launcher is
  `Doblarr.bat`.
- `scripts/build-ui.sh`: runs `npm ci` and `npm run build:ui` at the repo root.
- `doblarr/ui`: the workflow copies `ui/dist` there before building the wheel.
  The server serves `doblarr/web`, then `doblarr/ui`, then a checkout's `ui/dist`.
- `ui/package-lock.json` (a symlink) and `packages/settings-kit/`
  ([why](../packages/settings-kit/README.md)): they only satisfy npm cache paths
  hardcoded in the pinned workflow. Remove them when Marcarr fixes that.

## Cutover (not done yet)

Planned once Marcarr 0.3.3 is tagged, as one coordinated change:

1. Pin `uses:` and `pipeline_ref` to the Marcarr tag instead of the commit.
2. Set `__version__` in `doblarr/__init__.py` to the real next version. It still
   says `0.1.0` while the releases are at `v0.1.16`; the new pipeline reads the
   version from that file and requires the tag to match it. Until then dry-run
   assets are named `Doblarr.<branch>.0.1.0.*`.
3. Give the new workflow a `v*.*.*` tag trigger and a real `dry_run` value, and
   in the same change stop `release.yml` from creating releases and pushing
   `latest`, so exactly one pipeline publishes.
4. Decide what happens to the `dev` and `<next>.devN` images: the new pipeline
   has no equivalent.
