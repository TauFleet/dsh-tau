# dsh-tau/backend

The backend: what serves each harness's service, a tau backend, through
fleet's gateway, and its runs' life. A call on a harness's service, from a
client of the gateway or a box, whether it came to the service itself or
through the gateway's `tau`
(https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/tau.md),
reaches the runs the caller reaches, as tau's `Runs` has them
(https://github.com/TauFleet/tau/blob/dev/docs/spec/rpc.md): a submit sets up
a run (docs/dsh-tau/runs.md) and makes its dsh session, in its project as its
workspace, so the web UI lists it there, with its harness's agent preset; gives
it its first message, once its harness's init, if the run has one, asks for the
agent; watches it until its agent is done; gives back how it ended, with what it
left at its `out` and `replace` files; and releases runs.

## Provides

`tau-backend` (`@sleepymug/dsh-tau/backend/plugin`), a dsh plugin that
dsh-tau's `cordis.patch.yml` mounts: the runs' service (`service.ts`), and
what serves each harness, as `ctx.tauBackend`, `serve(harness)`
(docs/dsh-tau/index.md#harnesses), for as long as the harness's plugin keeps
it, or this plugin is loaded. It builds on `ctx.tauRuns`, `ctx.fleet`, dsh's
session controller, its workspace registry and its agents. Its config:

| Field | What it is |
|---|---|
| `archiveGraceMs` | How long a run that ended keeps its session, unarchived, and its box, from its end or its box's last use, whichever is later; unset, 20 minutes. |

What a harness's service serves for its caller (`backend.ts`), each call as
tau's routes check it:

| Method | What it does |
|---|---|
| `Agents.List`, `Agents.Describe` | The harness's agents, as it describes them for the caller. |
| `Runs.Submit` | Start a run of the agent: its harness admits the call, the runs set up its box, and the backend makes the dsh session, titled with the agent, in the dsh workspace of the run's project, and gives it its first message, or, for a run whose plan has init, leaves that to the run's watch. Answers `{ id }`, the session's id. |
| `Runs.Status { id }` | Where the run is, at once, as tau's status has it: `{ running }`, or, once it ended, `{ ended: { result: 1, ok, failure? } }`, a run having one result. |
| `Runs.Result { id }` | Answer `{ result: 1 }`, then send the run's result, the same each time, at once, refused while the run is running, `failed_precondition`. |
| `Runs.Trace { id }` | The run's trace, `{ format: "dsh-session-events", events }`, its session's events, ended or not. |
| `Runs.Release { id }` | Release the run, and every run it started: no caller reaches it after. One that ended keeps its session, unarchived, and its box until the reaper reaps it, after its archive grace; one that has not stops its init, if it runs, has its session archived, which stops its turn, its box removed, running or not, and the run forgotten. |
| `Runs.List` | Every run of the harness's the caller reaches, oldest first, each its id, its agent, and where it is, as `Status` has it. |

A harness's own RPCs start runs through the same life, with `start` of the
backend dsh-tau gives for the caller. A run the caller does not reach, or of
another harness, is `not_found`, as one that is not there.

## Design

- **Who calls** (`callers.ts`) is what the gateway says in each call's
  `fleet-caller-bin`, never the request: a client of the gateway, as its user;
  a box that is a run's here, of any harness, or a box made under one, on
  down, as the gateway's lineage of it says (`Caller`'s `parents`), as that
  run, from that box, the run's user's, so that what it, and the boxes made
  for it, started outlives its box set up again, and is the run's; or any
  other box, as that box, with its owner. The gateway says too the caps the
  caller holds of the harness's service, and of no other
  (https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/caps.md).
  Who calls makes no difference to a run's files, which only the caller reads
  and writes, through its adaptor, which packs the call and puts the result at
  the caller's paths: the backend never learns them.
- **A run is its submitter's**
  (https://github.com/TauFleet/tau/blob/dev/docs/spec/protocol.md#a-runs-life):
  each harness's service declares the class `run`, and as a run is registered
  its submitter's line is granted its cap, `<service>:run/<id>` (`runCap`):
  the box it was submitted from, the boxes that box was made for, on up, and
  its user, or a client's user alone. A caller reaches a run, its status,
  result and trace, and releases it, while it holds its cap, and lists those
  it does; since the gateway tells a service only its own caps, holding the
  cap is all reaching a run asks. Releasing the run destroys the cap, last; a
  failure to is logged, a cap of a run released reaching nothing; a submit
  undone destroys it too. The caps are the gateway's, which keeps them as dsh
  restarts.
- **The runs a run started go with it.** Once a run ends, its box is stopped,
  and nothing it started whose result it did not take can give anything back,
  so those runs are released. Releasing a run releases every run it started
  first, its result taken or not, and theirs.
- **The runs a box that is no run's started** go with the box: the backend
  follows each such box with the gateway's watch of it, which dsh's user may
  use, as it manages its boxes; once the gateway removes it,
  or its container is gone, or as the backend loads, if it is gone already,
  every run it started and no caller released is released.
- **Starting the run**, once its box is set up: the submit starts the box,
  then, through dsh's workspace registry and session controller:
  1. makes the project a dsh workspace, or finds the one it is;
  2. makes the session with the entry's id, in that workspace, with the
     harness's agent preset, gives it dsh's `danger-full-access` permission
     preset, no sandbox and approval `never`, in its log, since its box is its
     own and nothing in it waits on a person, and titles it with the run's
     agent;
  3. queues the first message under the entry's request id;
  4. records in the entry when the session got its prompt.

  For a run whose plan has init, the submit stops after step 2, and the run's
  watch runs the harness's init first, in the box, which it occupies: it says
  the run is done without the agent, with its text, which packs what the box
  holds, or gives the session the prompt it says. An init that cannot run fails
  the run; releasing the run aborts its signal. A failure on the way archives
  the session and removes the box and the entry, so a run either started or
  left nothing. A run's operations run one after another, so its start, its
  end, its result and a release keep their order.
- **A run ends** at the first time its agent is done with its prompt and
  every subagent it started is done too: as dsh's own one-shot host does, the
  backend waits for the agent's `whenIdle()`, then has dsh's subagents join
  the work of its tree still going, `waitForTreeWork`, and goes round again
  until they joined none, the agent is idle and its log has not moved, since a
  subagent's end, told to it, wakes it again (`dsh/sessions.ts`). A background
  job is waited for by the agent that started it, as its tool has it, and is
  ended with the box, once the run ends. The backend then reads the session's
  whole log with the session controller's `events`, page by page from its end
  (`dsh/outcome.ts`). The run succeeded
  if its last turn completed, and left what its files ask; its text is the
  last its agent wrote. Any other end is a failure, which says why. What a
  person does in the session later, in the web UI, is the session's, not the
  run's.
- **Watching.** A run is watched from its start; when the backend loads, it
  watches every run whose entry has not ended, so a run cut short by a
  restart ends there, with dsh's `interrupted`, and one whose start was cut
  short before its prompt ends as a failure that says so, its init not run
  again.
- **Releasing** a run makes it no caller's: `status`, `result`, `trace` and
  `release` find no run, and `list` leaves it out. A run that ended when it was
  released keeps its session, unarchived, and its box, stopped, for a person to
  look into, as with the box terminal (docs/dsh-tau/shell.md), until the
  reaper reaps it: its entry records only that it was released. A run that had
  not ended is stopped, since releasing is the only way to stop a run: its
  init, if it runs, and its turn, as its session is archived, since dsh does
  not delete sessions; then its box is removed through the gateway, and the
  run's folder, and the run forgotten.
- **The reaper** (`reaper.ts`) is a task of its own, which as the backend
  loads and then every minute reaps the runs due: each run that ended, whose
  box nothing occupies, whose session was never archived, by a person or the
  reaper, and whose archive grace has passed since the run ended, or its box
  was last left by what used it after, whichever is later. It archives the
  run's session, which removes its box; a run its caller released it forgets
  too, and one not released keeps its entry and result, for its caller to
  take. What it decides on is in the registry, so a backend started later
  reaps as this one would.
- **Archiving removes the box.** The plugin follows which sessions dsh has
  archived through the workspace registry's writes (`domain/changed`), since
  dsh has no archive event (`dsh/archive.ts`). A run whose session is archived,
  or whose caller run's is, and so on, has its box removed once the run has
  ended, since its result is got back from the box as it ends. Its entry and
  result stay; only releasing it forgets it. A session that no longer is
  archived has no box until its next use, which sets it up again.
- **dsh, through one interface.** The backend reaches dsh's sessions only
  through `Sessions` (`service.ts`), which `dsh/sessions.ts` implements with
  `ctx.sessionController` and `ctx.workspaceRegistry`, as the web client's own
  calls go, so the web UI follows the session live. The plugin follows the
  agents' turns (`dsh/turns.ts`) through dsh's `agent/status` and
  `agent/disposed`.

- **A run done while fleet's gateway cannot be reached** ends once it is back:
  its box, which the gateway has, holds what it gives back, so the backend asks
  again, after a tenth of a second at first, each pause twice the last, up to
  two seconds. Until then the run is running, and may be released; a dsh that
  stops meanwhile packs it as it next loads, but for a run its init did, which
  it fails, as one whose init was cut short.

## Not yet

- A run has one result, the one its box packed when the run ended; what a
  person asks the run's session in the web UI later is not collected again.
- A call whose connection is lost, as when dsh restarts, fails; while dsh is
  down, its harnesses' services are not registered.
- A released run is no caller's during its archive grace: only its session, in
  the web UI, leads to it.
- A run's agent cannot name a model of its own: each run's session starts on
  its harness's.
- A public harness serves other users' clients, but not their boxes: a box of
  another user's can be neither followed nor the maker of a run's box, which
  dsh's user makes.

## Built on

- `@sleepymug/fleet`'s `serve` and `callerOf`, and each `FleetBox`'s `watch`.
- `@sleepymug/tau/rpc`'s `Backend`, and the protocol's types.
- dsh's session controller, workspace registry and agents
  (`@deepseek-ai/dsh-api-session-controller`, `@deepseek-ai/dsh-workspace`,
  `@deepseek-ai/dsh-agent`), `@deepseek-ai/dsh-permission-presets`, for a
  session's full access, `domain/changed`
  (`@deepseek-ai/dsh-storage-domain`), for the archived sessions, and dsh's
  subagents' `waitForTreeWork` (`@deepseek-ai/dsh-subagent`), if dsh has
  them, for a run's end.
