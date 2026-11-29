# Placeholder: not a package

Doblarr does not vendor Marcarr's settings kit. This folder holds one file,
`package-lock.json`, and it exists only so the pinned reusable release workflow
runs: its `actions/setup-node` step hardcodes
`packages/settings-kit/package-lock.json` as an npm cache path, and setup-node
fails when a listed path is missing. `ui/package-lock.json` (a symlink to the
root lockfile) is there for the same reason.

Delete this folder and that symlink once Marcarr's workflow takes the cache
paths as an input. See [docs/RELEASING.md](../../docs/RELEASING.md).
