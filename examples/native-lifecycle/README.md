# Native lifecycle mechanism fixtures

These reusable scenarios have no VeriPower, EDA or external-model dependency. They exercise the locked runtime's real native tools, shared files and foreground processes. They do not establish engineering or LLM judgement quality.

After building the workspace, run from the dsh-tau repository with a fresh output directory:

```bash
node packages/fleet-trace/lib/cli.js packages/fleet-trace/scenarios/native-continuation.json /absolute/new/continuation-evidence
node packages/fleet-trace/lib/cli.js packages/fleet-trace/scenarios/native-targeted-interrupt.json /absolute/new/interrupt-evidence
```

`FLEET_TRACE_IMAGE` may select an existing compatible image; the EDA image can be reused but no EDA tools or licenses are used. Tests are opt-in with `FLEET_TRACE_NATIVE_E2E=1`; one additional unit test checks the real file-state transition without Docker or a DSH service.

## Continuation

The parent captures the UUID from the actual native spawn result, records it, waits for the first activation's native completion marker, then calls `send_message` with rc4's actual `agent_id`/`message` parameters. The same child must resume its existing history and increment its original shared file from one to two exactly once. No second child is spawned.

The second-turn script precedes the first-turn script in `runs` because resumed history contains both prompt markers. Two dummy historical steps account for the first turn's existing tool results. Those dummy steps must never execute; missing persisted history causes a hard failure instead of silently passing. The automated test checks one unique spawned ID, `send_message` addressing that ID, both native user-role completion notices for the ID and actual file history `[first, second]`.

A native completion notice follows activation teardown in the locked runtime; sending only after it tests cold continuation, not merely steering a still-running child.

## Targeted interrupt

Two native children block concurrently in real foreground Node processes. The parent waits on fixture-owned readiness files and confirms both PIDs are alive before requesting interruption of only the captured target ID. The target records its termination signal and exits. The parent must receive its native stopped notice and confirm the PID is dead while the survivor PID remains alive before releasing the survivor's gate.

Only then can the survivor produce its result, finish and send its native completion marker. Parent collection checks the actual signal, PID termination, shared hostname, real surviving-child output and absence of unexpected target completion. The automated test also checks the two distinct spawned IDs and that `interrupt_agent` addressed only the target.

The foreground processes have bounded fixture barriers. A cancellation bug must fail or time out, never be accepted from a canned final answer. This fixture intentionally tests process cleanup as well as conversational cancellation; it expects graceful SIGTERM/SIGINT handling before forced cleanup.

Both scenarios assert one live box before runner cleanup and deliver JSON evidence. Native tools and the shared-session binding implementation must be present; these fixtures do not emulate them or alter production runtime code.
