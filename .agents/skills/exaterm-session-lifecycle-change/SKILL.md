---
name: exaterm-session-lifecycle-change
description: Develop ExaTerm session lifecycle changes across connection attempts, teardown, tab/window ownership, output restoration, and logging. Use for state transitions or async coordination, not pure styling or operating existing sessions.
---

# ExaTerm Session Lifecycle Change

## Establish Ownership

- Follow `AGENTS.md` for branch preparation and repository constraints. Preserve the requested investigation, proposal, or implementation scope.
- Start with `Reading by Ownership` and `Design Principles` in `docs/development/ARCHITECTURE.md`; read only the sections selected for the affected owners. Architecture remains the source of truth for durable ownership and behavior.
- Use the relevant sections of [lifecycle review cases](references/lifecycle-review.md) to locate current owners and select failure sequences. Trace each changed transition from its caller through the authoritative owner to its consumers.
- Identify the resource and its identity (attempt, prompt, session, tab, or window), who owns it before and after completion, the cancellation cutoff, and who cleans it up on failure or disposal. Keep view state and workspace metadata distinct from backend resource state.

## Change the Transition

- Preserve one authoritative transition owner. Avoid adding parallel flags or reducers that can disagree across an `await`; derive UI snapshots from the existing owner.
- For changed asynchronous paths, examine success, rejection, cancellation, retry, and disposal at the relevant suspension points. Revalidate the operation's identity and ownership before applying a late result or releasing a resource.
- Distinguish cancellation requests from cancellation completion, backend success from GUI registration, and disconnect from tab/window removal. Cleanup must release only resources still owned by the cancelled or disposed operation.
- Keep existing sessions, retained output, and active logs intact through ordinary UI updates and ownership transfer. A frontend remount can be valid during tab movement; assess backend identity and restoration rather than rejecting every remount.
- Select deterministic regression tests for the changed races using controlled promises, events, or I/O boundaries. Exercise the real controller/service and assert observable state, ordering, retained data, and resource ownership; do not reproduce the implementation inside a fake or rely on arbitrary sleeps.

## Review the Affected Boundaries

- Request one independent lifecycle review under `AGENTS.md` for cancellation/finalization, cleanup, cross-window ownership, output recovery, log flush/state coordination, or an explicit review request.
- Apply [ExaTerm External Control Change](../exaterm-external-control-change/SKILL.md) when CLI/MCP or shared external-control behavior changes. Split overlapping reviews by ownership and races versus public contracts and consumers.
- Apply [ExaTerm UI Change](../exaterm-ui-change/SKILL.md) for affected React/UI behavior. A lifecycle change alone does not require loading styling guidance.

## Validate and Complete

- Follow [ExaTerm Validate Change](../exaterm-validate-change/SKILL.md) for checks and reporting. Describe the transitions preserved or changed and how review findings were resolved.
- Update architecture when ownership or durable behavior changes. This Skill does not authorize live terminal operations or publication.
