---
name: exaterm-release-prep
description: Prepare ExaTerm release versions and move Unreleased notes into a release heading. Excludes routine changelog entries for individual changes.
---

# ExaTerm Release Prep

## Overview

Use this skill when preparing a new ExaTerm release version. Keep the agent workflow self-contained here; do not duplicate these release-preparation steps in human-facing `docs/`.

Run commands from the repository root in Windows PowerShell unless a user explicitly directs otherwise.

## Version Updates

- Update the app version in:
  - `package.json`
  - `src-tauri/tauri.conf.json`
  - `src-tauri/Cargo.toml`
  - the `name = "exaterm"` package entry in `src-tauri/Cargo.lock`
- Check `pnpm-lock.yaml` only if the release affects dependency resolution or the lockfile records the app version. Preserve unrelated dependency versions in both lockfiles.
- Keep UI version displays derived from a single source when possible. The status bar currently reads `package.json` through `src/components/StatusBar/StatusBar.tsx`.
- Search for stale hardcoded app version text before finishing, replacing the placeholders with the old and new release versions:

```powershell
rg -F -e "ExaTerm v" -e "<old-version>" -e "<new-version>" src package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml
```

## Changelog

- Move the current `CHANGELOG.md` `## Unreleased` entries under a new release heading such as `## v0.2.0`.
- Leave an empty `## Unreleased` heading at the top for the next development cycle.
- Match the existing heading style. Do not add a release date unless the surrounding changelog convention uses dates.
- Confirm the release notes include user-visible additions, fixes, and notable behavior changes.
- Apply the release-preparation exception in `AGENTS.md`: validate the moved notes under the target release heading, without adding them back to `Unreleased` to satisfy completion or PR checks.

## Validation

- Follow [ExaTerm Validate Change](../exaterm-validate-change/SKILL.md) for release validation and reporting.
- Run `git status --short` and confirm only intended release-preparation files changed.
- Do not report release prep as complete while stale old-version or new-version references remain unexplained.

## Out of Scope Unless Requested

- Do not create commits, tags, release artifacts, pushes, or pull requests unless the user explicitly asks for them.
- Commit messages must be written in English when commits are requested.
- Do not add release-preparation instructions to user-facing `docs/`.
