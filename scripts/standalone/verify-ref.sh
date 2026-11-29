#!/usr/bin/env bash
# Confirm a release ref is safe to publish: the tag is vX.Y.Z, it matches
# __version__, the tagged commit is on the main branch, and (optionally)
# GitHub marks that commit as verified.
#
# Required env: VERSION_PATH, TAG, REPO, MAIN_BRANCH
# Optional: REQUIRE_VERIFIED=1 (default 1), GH_TOKEN (for the API)
set -euo pipefail

VERSION_PATH=${VERSION_PATH:?}
TAG=${TAG:?}
REPO=${REPO:?}
MAIN_BRANCH=${MAIN_BRANCH:-main}
REQUIRE_VERIFIED=${REQUIRE_VERIFIED:-1}

here=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
version=$(python3 "$here/read-version.py" "$VERSION_PATH")

if [[ ! "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "::error::Tag $TAG is not a final vX.Y.Z release tag."
  exit 1
fi
if [ "v$version" != "$TAG" ]; then
  echo "::error::The tag is $TAG but $VERSION_PATH says $version"
  exit 1
fi

sha=$(git rev-parse HEAD)
git fetch --no-tags origin "$MAIN_BRANCH"
if ! git merge-base --is-ancestor "$sha" "origin/$MAIN_BRANCH"; then
  echo "::error::Commit $sha is not on origin/$MAIN_BRANCH. Releases must be tagged on $MAIN_BRANCH."
  exit 1
fi

# "Verified" on GitHub means the commit has a valid GPG, SSH, or S/MIME
# signature from a key on the author's account, or GitHub created the commit
# itself (the Merge pull request button, or the web editor) and signed it.
# A regular merge of a dev→main PR from the GitHub UI is typically verified.
# This is not the same as a signed git tag (`git tag -s`).
api=$(gh api "repos/$REPO/commits/$sha" --jq '.commit.verification | "\(.verified) \(.reason)"')
verified=${api%% *}
reason=${api#* }
echo "commit $sha on $MAIN_BRANCH; GitHub verification: verified=$verified reason=$reason"
if [ "$REQUIRE_VERIFIED" = "1" ] && [ "$verified" != "true" ]; then
  echo "::error::Commit $sha is not verified on GitHub (reason: $reason). Merge through a GitHub PR so GitHub signs the merge commit, or sign the commit. To override, set require_verified_commit to false."
  exit 1
fi

echo "version=$version"
echo "sha=$sha"
