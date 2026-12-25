# Releasing

Versioning and releases of `@leptoquark1/openage-pfadfinder` and
`@leptoquark1/openage-pfadfinder-crowd` are managed with
[Changesets](https://github.com/changesets/changesets). Each package has its own
version and `CHANGELOG.md`.

## Contents

1. [Version changes](#version-changes)
2. [CI](#ci)
3. [Release flow](#release-flow)
4. [Troubleshooting](#troubleshooting)

## Version changes

Only code changes in `packages/pfadfinder/` or `packages/crowd/` will result in an update to the corresponding package version.

- Package changes **require** a changeset (`pnpm changeset`). If no release is
  warranted (e.g. a devDependency bump), use `pnpm changeset add --empty`.
  - Moves and renames count too: CI and Changesets see a file moved under
    `packages/<package>/src/` as deleted plus added, so a pure restructuring
    needs an (empty) changeset as well.
  - An empty changeset has no package entries in its frontmatter. The next
    `changeset version` deletes it without bumping a version or writing a
    `CHANGELOG.md` entry. A line of text below the frontmatter is optional and
    only explains the changeset to reviewers.

Enforced by the **Changeset rules** step in
[ci.yml](../.github/workflows/ci.yml), compared against the PR's base branch.
"Package changed" is defined by `changedFilePatterns` in
[.changeset/config.json](../.changeset/config.json); its patterns are relative
to each package directory and must stay in sync with the paths in
[detect-changes.sh](../.github/scripts/detect-changes.sh).

## CI

CI runs the same steps as `pnpm check`: lint, typecheck, tests with coverage,
build and package validation. Only PRs that change nothing but documentation
(`*.md`, `docs/`, `LICENSE`) skip them.

`.github/scripts/detect-changes.sh [base]` prints what CI detects for the current
branch, compared against `origin/main` by default.

## Release flow

1. Change code, add a changeset with a bump level (patch/minor/major) and
   changelog text, commit both, open a PR.
2. After the merge into `main`, the [Release workflow](../.github/workflows/release.yml)
   opens or updates the **"chore: release"** PR (version bump + `CHANGELOG.md`).
3. Merging that PR publishes the bumped packages to npm (with provenance), pushes a tag
   `<package>@<version>` per package (e.g. `@leptoquark1/openage-pfadfinder@<version>`) and creates a GitHub Release
   for each. `prepublishOnly` runs `pnpm check` first.

The crowd plugin has the library as a peer dependency (range in
`packages/crowd/package.json`). A major version of the library makes Changesets
bump the plugin's major version too; widen the peer range in the same PR.

Manual fallback (no provenance, no GitHub Release):
`pnpm run version`, commit, then `NODE_AUTH_TOKEN=<token> pnpm run release` and
`git push origin main --tags`.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Some packages have been changed but no changesets were found" | Add a changeset (or an empty one) |
| "Changeset added or modified, but no files under packages/{pfadfinder,crowd}/src/ or packages/{pfadfinder,crowd}/package.json changed" | Remove the changeset file |
| Release PR open, but not ready to ship | Don't merge it; new changesets update it automatically |
