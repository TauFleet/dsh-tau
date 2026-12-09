# Shared execution environments and installed plugin resources

This extension keeps the TAU wire contract and Fleet service identity unchanged.
A TAU run has one main DSH session and one Fleet box. Trusted native child
sessions can work in that same box without becoming separate TAU runs.
DSH, model calls and plugin registration still run on the host.

## Identity and isolation

- `ctx.tauRuns` remains the root-run registry and lifecycle API. Children do
  not receive their own call/result archives, box, or backend run identity.
- `ctx.tauMembers` authenticates native session membership and records it in
  private, atomic storage under the DSH home. A fresh child needs exact live
  ownership and the permitted preset, not merely a matching cwd or header.
- Restoring a saved child verifies each edge against the native child catalog.
  A missing root, conflicting preset or unverifiable lineage fails closed.
- `ctx.tauBoxes` is the environment-only facade. Agent files, subprocesses,
  turns and model lanes use it; the backend continues using root runs.
- The existing operator-facing root box terminal keeps the root-run API for
  post-run inspection during its archive grace. It is not a model tool and is
  not a grant for child sessions to resume execution after sealing.
- File target keys are not capabilities: access must match the calling
  session's active root. Unbound sessions do not fall back to host tools.
- Fleet RPC still authenticates the box. Members sharing a box share that
  service identity; this is not per-Agent service authorization.

The default TAU preset enables local native spawn, control/list tools and
managed background bash jobs. Delegation depth defaults to four in the preset;
change that composition deliberately if a different bound is required. Arbitrary
child preset selection and external backends are not exposed by this preset.
The existing host-tool deny boundary remains in place.

The pinned DSH rc4 runtime lacks a model-facing `wait_agent` in its control
package. A scoped compatibility tool waits through the native `waitForChildren`
API. Expiring the wait does not cancel child work; failures and caller
cancellation are not converted to successful waits.

## Completion, cancellation and recovery

Natural completion and final sealing are separate operations:

1. Wait for the main Agent to become idle.
2. Join progressing native child work and settlement notices.
3. Let the main Agent consume notices and reach a stable session sequence.
4. Seal member admission and verify the exact live Agent and final sequence.
5. Drain remaining managed descendants and owned jobs, then recheck the fence.
6. Collect declared outputs only after successful sealing.

A waiting parent is not a finished run. Uncollected live background jobs are
cancelled and cause delivery failure, not success. Historical job teardown
cancellations are retained even after native owner cleanup removes job records;
a worker cannot hide abandoned background work simply by ending its session.

Whole-run cancellation revokes admission before scoped cleanup and archive.
Only jobs owned by that root and its saved members are selected. Foreign and
unowned jobs are not cancelled. Native single-child interruption is an interrupt
request, not an exit receipt: wait for native settlement before relying on exit.
Cancellation is not rollback of already executed commands or service effects.

If final input or notices arrive after settlement, delivery fails rather than
silently packaging an older answer. Cleanup failures also fail delivery.
Already admitted tool execution must be considered during cleanup.

Recovery has explicit limits:

- Saved native membership can be revalidated for child continuation while its
  root remains active. It does not grant access after sealing or release.
- An active run without its exact live main Agent after a DSH process restart
  must fail as interrupted, not reinterpret an old completed turn as a fresh
  successful engineering result. Automatic whole-run restart/replay is not
  implemented; do not replay the original prompt or external effects implicitly.
- Stopping a container preserves its files; deleting it does not. Existing box
  reconstruction starts from the original call, not an engineering checkpoint.
- Resource reconstruction uses the run's saved resource archives. It does not
  reread changed resource roots from the host.

Managed jobs and native Agents are tracked. Arbitrarily detached operating-system
processes (for example a script daemonizing itself) are not certified by Agent
quiescence. Do not detach such work; per-Agent write restrictions inside a shared
root container remain an engineering responsibility contract, not a separate
kernel security boundary.

## Explicit resource snapshots

An installed plugin may register skills on the host while its scripts must run
inside the box. Installing the plugin alone does not make its host paths visible
there. Keep the original plugin unchanged and declare minimal resource roots:

```yaml
- id: tau-runs
  config:
    dshHome: !!js dshHomePath()
    idleStopMs: 60000
    resourceRoots:
      - /absolute/installed-plugin/skills
      - /absolute/installed-plugin/framework
      - /absolute/installed-plugin/requirements.txt
```

These are explicit administrator-selected files/directories copied to the same
absolute paths in each new box. Root selection is deployment configuration, not
a model-controlled host file transport. The plugin's original relative layout
and generated resource-base paths therefore continue to work.

The run stores a versioned manifest and SHA-256-checked per-root archives.
Installation runs before init/model execution and again on box reconstruction.
Legacy runs without a resource manifest remain resource-free.

Safety constraints:

- normalized absolute roots only; no overlapping selections or management/system
  directory overlap;
- regular files/directories only; symbolic links, including aliased ancestors,
  are rejected in this version;
- repository metadata, dependency trees and common secret filenames are rejected;
- no overlap with the run's own storage;
- all saved archive digests checked before installing anything;
- no image symlink traversal and no overwriting existing target roots.

This is not a secret-content scanner. Keep selected sources stable while creating
a snapshot. Do not upgrade/uninstall the host plugin during active runs: saved box
resources do not freeze arbitrary host plugin code or its host skill provider.
Resource copies retain executable permissions; root inside the box can alter
copies, so chmod is not a strong read-only guarantee. Python and other execution
dependencies must be present in the selected image.

## Verification

The ordinary unit/regression suite covers membership, root-only lifecycle,
resource reconstruction, target authorization, stable joins, closing races and
scoped cleanup. Real scripted-runtime fixtures additionally exercise native
sessions, unchanged plugin loading, background jobs and EDA command execution.
They are infrastructure tests, not evidence that an LLM performs engineering
correctly or that a design meets its requirements.

See the [plugin/shared fixture](<../../../examples/plugin-shared/README.md>) and
[trace runner documentation](<../../fleet-trace/index.md>). Production
implementation entry points are [membership](<../../../packages/dsh-tau/src/dsh/members.ts>),
[environment facade](<../../../packages/dsh-tau/src/tau/member-boxes.ts>),
[resources](<../../../packages/dsh-tau/src/tau/resources.ts>) and
[session lifecycle](<../../../packages/dsh-tau/src/dsh/sessions.ts>).
