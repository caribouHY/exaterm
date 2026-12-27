# PR-Ready Validation

Before publishing or claiming PR readiness:

- Apply the validation entrypoint's formatting check, matching required checks and conditional references to the final publication diff. Include frontend tests and Rust Clippy when their respective areas changed.
- Confirm the changelog decision against that same diff using the entrypoint's completion rules.
- Resolve required check failures caused by the intended change before committing or publishing; report remaining blockers and skipped checks honestly.

The entrypoint owns the command selection. This reference adds publication checks without maintaining a second command list.
