# CLI Contract Synchronization

For an `exaterm-cli` change, inspect the public contract before validation. Command names, options, defaults, JSON fields, errors or exit behavior, permissions, readiness or recovery guidance, and session lifecycle changes must update the installable Agent Skill in the same change:

- Update `skills/exaterm-cli/SKILL.md` for discovery, workflow, authorization or operating rules.
- Update `skills/exaterm-cli/references/cli-reference.md` for syntax, result fields, limits, defaults or troubleshooting.
- Update `skills/exaterm-cli/references/workflows.md` for connection readiness, command completion, cursor continuation, multiline input or logging procedures.
- Inspect the full `skills/exaterm-cli/` inventory and synchronize every affected file, including examples and links between procedures.

Updating `docs/CLI_GUIDE.*.md` does not update the Agent Skill. Before committing or publishing, confirm the relevant files were updated or explain why the CLI change has no user-visible or agent-visible contract impact.

Apply the validation entrypoint's agent guidance checks whenever the installable Skill or its references change.
