# fleet-trace

Shows what fleet's models are sent. `fleet-trace` runs a tau, or a session
given a prompt, as the web UI makes one, against a scripted model on a
scratch gateway and dsh with dsh-tau, and dumps every request dsh makes
of the model: the system prompt, the tools, and the conversation, each call and
each result as sent. It is for working on the prompt and the tools, not a
test of the model.

## Provides

`fleet-trace <scenario.json> [out]`, a bin of this package, which the
repository's root lists, so `pnpm exec fleet-trace` runs it. It writes to
`out`, by default `/tmp/fleet-trace/<scenario's name>`. The target must be
absent or empty; unsafe, linked, source-overlapping and nonempty targets are
rejected. Previous evidence is never recursively deleted:

| File | What it holds |
|---|---|
| `requests/NNN.json` | Each request as the model got it, in order; `NNN-run.json` for the scenario's conversation, the run's or the session's, `NNN-child.json` for that of a run it started, the others, such as dsh's for a session title, without. |
| `system-prompt.md` | The last request of the scenario's conversation's system prompt, as it is. |
| `tools/<name>.json` | Each tool as the model gets it: name, description, parameters. |
| `conversation.md` | The rest of that request's messages: the user's, each tool call with its arguments, a command, which may carry a program, or what a call writes, in a block of its own, and each result as sent, with a JSON result also indented. |
| `result.json` | How the run ended; for a session, `{ sessionId, end, text }`: why its last turn ended, as dsh logs it, and its agent's last text. |
| `work/` | The caller's folder after the run or the session, with what the runs gave back at its paths. |
| `dsh.log` | What dsh wrote. |
| `fleet.log` | What the gateway and the notes service wrote. |

A run whose tau's init does it, without the model, has no requests, and so
only `result.json`, `work/`, `dsh.log` and `fleet.log`.

A scenario is JSON, its paths relative to its file, such as
`packages/fleet-trace/scenarios/notebook.json`:

```json
{
  "tau": "../../../examples/notebook",
  "files": { "list.txt": "buy milk #shop\n" },
  "call": { "files": { "list": "list.txt", "report": "out/report.txt" }, "args": { "tag": "shop" } },
  "steps": [{ "tool": "bash", "args": { "description": "Read the notes client declarations", "command": "cat /fleet/node_modules/@fleet/notes/index.d.ts" } }],
  "final": "Done."
}
```

- `tau`: the tau's directory.
- `prompt`: in place of `tau` and `call`, what a person tells a session
  that the web UI makes, in the caller's folder; its model works on the
  host.
- `files`: the caller's folder, each file by its path, with its text.
- `call`: the run's call, its `files` and `args`, as `tau start` takes
  them.
- `steps`: the model's tool calls, one per turn, in order.
- `final`: the model's answer after the last step.
- `runs`: what the model does in the runs the run, or the session, starts
  with the `tau` command, each `{ match, steps, final }`, for the run whose prompt holds the phrase `match`.
  `scenarios/best-of.json` runs `examples/best-of`, given a shout tau of the
  caller's folder and the report as extra files, and a call to make; its
  agent reads the box README and the shout's `tau.json`, then writes a
  program in `/fleet/programs`, which reads the call from the run's context
  and runs the shout twice at once with the tau service's client,
  `defaultClient()` of `@sleepymug/tau`, each run with an `out` of its own,
  and keeps one;
  the call's `$${out}` reaches each shout as its own place.
  `scenarios/notebook.json` runs `examples/notebook`, whose agent reads the
  box README, then the notes service client's declarations, then writes a
  program in `/fleet/programs`, as the README says, which saves its list
  with `@fleet/notes` and reports a tag's notes.

`scenarios/glossary.json` runs `examples/glossary`, whose init defines a
term its glossary has without the model; `scenarios/glossary-broken.json`
gives it a glossary that is not JSON, so its init fails, and the agent,
told so after the prompt, defines the term.

## Native collaboration and installed-plugin fixtures

The runner also accepts explicit `bundles` (selected original package files and
pinned native imports), `resourceRoots`, and output/request/box-count
`assertions`. `${ENV:NAME}` and `${BUNDLE:package-name}` are test-configuration
tokens; ordinary TAU file placeholders remain unchanged. External sources are
copied as original bytes into a private scratch installation, never edited.

Script steps can use `expectToolText` to assert preceding real results,
`captures` to address actual native child/job IDs, `waitFor` to require a
user-role native notice, and bounded `untilToolText` retries for managed jobs.
For scenarios declaring `assertions`, failed assertions or unsuccessful TAU
results reject the run. Legacy scenarios without assertions retain the diagnostic
CLI behavior: a failed task can still exit zero, so inspect its result report.
A canned final answer is never proof that tools succeeded.

- [Original-plugin fixture](<../../examples/plugin-shared/README.md>): unchanged
  host adapter, native executor/reviewer, shared files, managed jobs and VCS.
- [Native lifecycle fixtures](<../../examples/native-lifecycle/README.md>): exact
  child continuation and targeted interruption without killing its sibling.
- [Whole-run cancellation fixture](<../../examples/whole-run-cancel/README.md>):
  observe a real running owned job before aborting and checking backend cleanup.

The corresponding opt-in switches are `FLEET_TRACE_PLUGIN_E2E=1`,
`FLEET_TRACE_NATIVE_E2E=1`, and `FLEET_TRACE_CANCEL_E2E=1`.
Set `VERIPOWER_ROOT` for the original-plugin fixture, and `FLEET_TRACE_IMAGE`
plus `DOCKER_HOST` for the selected local execution environment. These tests
use a local scripted model and no paid model credentials. They verify execution
mechanisms, not LLM engineering ability or design signoff.

Evidence directories can include authorization URLs and full model inputs. Keep
them private; publish only the required sanitized results.

## Design

- **A scratch gateway.** Each run makes a fleet home in a temporary
  folder, its one user an admin, `fleet-trace`, with a token, in the
  home's `users.json`, and runs `fleet-gateway` on it, of the fleet fleet-trace is
  installed with
  (https://github.com/TauFleet/fleet/blob/main/docs/fleet-gateway/index.md#the-command),
  its own image `$FLEET_TRACE_IMAGE`, or `node:26.9.0-trixie`, which Docker
  must have, so build first, `pnpm build`, and pull it; and, once the
  gateway listens, the notes service, `fleet-notes`
  (https://github.com/TauFleet/notes),
  registered there. What they write is `fleet.log`.
- **A scratch dsh.** Each run makes a dsh home in the same folder, whose
  profile, `fleet`, links fleet-trace's dsh-tau, after dsh's base and web
  bundles, as dsh's `web` profile has them, mounts fleet-trace's driver,
  and routes the model to the scripted one; dsh's own `plugin install`
  installs it. It runs fleet-trace's dsh, on a free port, with
  `$FLEET_ADDRESS` naming the scratch gateway's address and `$FLEET_TOKEN`
  the admin's token, so dsh-tau's boxes are
  the scratch gateway's, and its tau service registers there; dsh is ready
  once the gateway lists the tau service, and the driver listens.
- **The run** is started and finished through the gateway's tau service,
  as `tau start --adaptor fleet` and `tau finish` do it on the host, with
  tau's client and its rpc adaptor over fleet's transport to the tau
  service at the scratch gateway's address, as its admin, which pack the call and put the result at the caller's
  paths, the scripted model told the run's prompt by dsh-tau's registry in
  the scratch home, with the caller's folder made from `files`, and the
  folder of each file's path in `call`, where an `out` goes.
- **A session** is made through the driver (`driver.ts`), a dsh plugin of
  this package on a socket in the scratch home, as the web UI makes one: in
  the dsh workspace of the caller's folder, with the profile's default
  agent preset, dsh's `standard`, given the prompt; its model works on the
  host, in dsh's sandbox, `workspace-write`. The driver answers once the
  session's agent is done, with how its last turn went.
- **The scripted model** (`model.ts`) is an OpenAI-compatible endpoint on
  localhost. A request with tools carrying the prompt, the tau's or the
  session's, is the scenario's conversation: it answers with the step after
  as many as the request has tool results for, and with `final` after the
  last. A request with tools carrying one of `runs`' phrases is a started
  run's, answered the same way from its script. It answers any other
  request with a word, such as dsh's for a session's title, which quotes
  what a person said. It holds every request until it knows the prompt,
  which a run's `start` answers with, since dsh may ask before the answer
  comes.
- **The end.** Once the run has ended, as `finish` says, and what it gave
  back is put at the caller's paths, or the session's agent is done, the
  result and the caller's folder are kept, and every run is released, with
  its box, the runs found by the labels of the scratch gateway's boxes, each
  run with those it started; a run that failed says why on stderr. dsh is stopped, its whole
  process group; every box the scratch gateway still has is removed, whatever
  a run left; the notes service and the gateway are stopped; and the
  temporary folder removed. A run that stops when dsh exits says so, with its log. An
  interrupted one, by Ctrl-C or SIGTERM, cleans up the same way before it
  exits.

## Built on

- tau's client and its rpc adaptor, `createRpcAdaptor` and
  `rpcTransport`, for the runs; and `@sleepymug/dsh-tau/paths`, for where
  dsh-tau's registry keeps a run's prompt.
- `@sleepymug/fleet`, for the services registered, the runs' boxes, and
  the boxes left at the end.
- `fleet` and `fleet-notes`, as installed with fleet-trace, run on this Node.
- dsh's workspace registry, session controller and agents, for the
  driver, whose types it writes out, so it imports nothing of dsh's.
- dsh, as installed with fleet-trace, run on this Node.
