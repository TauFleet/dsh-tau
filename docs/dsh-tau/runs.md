# dsh-tau/runs

The runs and their boxes: each run of a harness's agent is a box of fleet's
gateway's and, made by the backend (docs/dsh-tau/backend.md), a dsh session,
whose id is the run's. The runs admit a run's call through its harness, make
its box, have the harness furnish it, keep the run's registry entry, start,
stop, remove and set the box up again, and pack the run's result from it. They
use nothing of dsh's.

## Provides

`tau-runs` (`@sleepymug/dsh-tau/runs/plugin`), a dsh plugin that dsh-tau's
`cordis.patch.yml` mounts: the runs (`runs.ts`), as `ctx.tauRuns`, and the
client of fleet's gateway, as `ctx.fleet`, at the gateway's address
(https://github.com/TauFleet/fleet/blob/dev/docs/fleet/index.md). Its config:

| Field | What it is |
|---|---|
| `dshHome` | The dsh home, absolute, as `dshHomePath()` in the patch. |
| `idleStopMs` | How long a run's box, started, runs while nothing occupies it before it is stopped; unset, a minute. The patch sets 60 s. |

`ctx.tauRuns` is typed by what each that builds on it uses (`ports.ts`): the
backend, `RunLifecycle`; and the box world, the presets' plugins and the box
terminal, `RunBoxes`, which take a run's session or a member of the run (below)
alike:

- `runOf(session)`, at once, the run a session is, or is a member of;
- `entry(session)`, the run's registry entry (below);
- `harnessOf(session)`, at once, the harness of the run, if it is served now;
- `cwdOf(session)`, at once, the agent's working directory in the run's box;
- `boxPath(session, path)`, at once, where a path of the session's work is
  in the run's box: its project, and what is in it, in the agent's working
  directory;
- `boxFor(session, signal)`, the started box of the run, a `RunBox`, its id
  and `api`, the box API of the started box, which a call does not start, the
  world's own holds keeping it started; started if it is not, and set up again
  from the run's plan if it is gone; it fails while the session is archived,
  and waits, until `signal` aborts, while fleet's gateway cannot be reached;
- `hold(session, occupant)`, the same, occupied by `occupant`, a turn, a
  shell (docs/dsh-tau/shell.md), a process, a call or a file call, until its
  release, so the box is not stopped for being idle while it is in use;
  `occupy` occupies it without asking for it to start, as a running agent
  does.

## Design

- **Setting up a run** (`create`), the first part of a submit, goes in this
  order:
  1. Here `session-<uuid>` is minted, the form dsh's session ids take, which
     the dsh session gets, and the run's folder made,
     `$DSH_HOME/tau/runs/<session>/`.
  2. Its project and its user are its caller's (docs/dsh-tau/backend.md):
     a client's names its project, an absolute path, taken through its
     symlinks, and its user is the client's; a run's runs are in its own
     project, and its user's; and those of a box that is no run's are in
     `$DSH_HOME/tau/boxes/`, the box owner's.
  3. Its harness admits the call into the run's plan
     (docs/dsh-tau/index.md#harnesses), keeping what it needs in the run's
     folder.
  4. It makes the box on fleet's gateway, and notes its id (below). Its
     environment is the plan's; it is made for the box the call came from,
     its `maker`, if any, so that it holds no more than that box: the
     defaults of a box made for it
     (https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/caps.md),
     and the caps the harness's `grant` and the plan's name, such as its own
     service's `call`, or `fleet:call`, each its maker's; its image the
     plan's, if it names one. A plan that asks for one the gateway has not
     admitted, `NO_IMAGE`, is refused, `FAILED_PRECONDITION`, saying which,
     and how to admit one. It mounts the volumes the call names (below).
  5. It starts the box, and has the harness furnish it from the plan.
  6. It has the gateway grant the caller's line the run's cap
     (docs/dsh-tau/backend.md), and writes the registry entry.

  The box then stops once it has been idle for the idle time, unless the run's
  start uses it first, as a submit's does. A failure removes the box and the
  run's folder.
- **A file given as a reference is mounted** (`mounts.ts`,
  https://github.com/TauFleet/tau/blob/dev/docs/spec/calls.md#references).
  dsh-tau knows one scheme, `vol:<volume>`, a volume of fleet's gateway, by its
  name or its id
  (https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/volumes.md),
  and refuses any other, and a volume for what is a `file`,
  `INVALID_ARGUMENT`. The run's box is made with the volume mounted at the
  file's place, read-only for an `in`, and so again as it is set up again, with
  what the agent changed in it. One given for an `out` must be empty as the run
  starts, so that all it holds after is the run's, and nothing of an earlier
  run's is taken for it, nor removed unasked: looked at in the box, started,
  before it is furnished, one that is not refuses the run,
  `FAILED_PRECONDITION`. So a run made again, as after one that failed, takes
  another volume. Nothing is laid out there, and nothing is got
  back from it. The gateway mounts only what the box's maker holds: a client's
  user, its volumes; a box, those it made, or was granted, and not one it only
  mounts, which it may copy to a run by its path. A volume that is not there, or
  not held, `NO_VOLUME`, refuses the run, `FAILED_PRECONDITION`. A volume is
  not removed while a run's box mounts it, which is kept for its archive grace
  after the run is released (docs/dsh-tau/backend.md). A harness does nothing
  for any of this but give each file its place, whatever it is given as: one
  that puts another file inside such a place leaves it in the volume.
- **The registry** (`registry.ts`) has one JSON file per run,
  `$DSH_HOME/tau/runs/<session>.json`: the harness's service, whose run it
  is; who submitted the run, its caller, with the box it called from, and
  whose it is, its user, whose its runs and its harness's things for it are;
  the box, the
  gateway's id of it; the run's agent, the project, the session's first message
  and the request id it is sent under, whether the harness's init runs first,
  each file of the call with its place in the box, the agent's working
  directory, what the box is made with, and the harness's own part of the plan;
  when it was made, when it was given its prompt, when and how its run ended,
  when its result was first given back, when its caller released it, when its
  session was first archived, when its box was last left by what used it after
  the run ended, and when the box was last set up again, if it was. Beside it,
  the run's folder holds what the harness keeps, and the run's result,
  `result.tar`. An entry is written last, so an entry means a box that is set
  up, and before the dsh session is made; forgetting a run deletes its entry
  first, then its folder. So the entry is what makes a run, and a folder
  without one is what a dsh that died on the way left. A runs loaded later
  finds its runs there. Only ids of the form the runs mint name an entry,
  since they are file names.
- **A box no entry names is noted**, since the gateway does not know which of
  its boxes are runs': an empty file named by the box's id, in
  `$DSH_HOME/tau/runs/noted-boxes/`. One is written as soon as the gateway has
  made a box for a run, and dropped once the run's entry names the box, or the
  box is removed; and for a run's old box, as its entry names the one that it
  was set up again in. So a box noted, and no entry's, is one to remove.
- **A box gone is set up again** from the run's plan, when a start of it fails
  because the gateway says it is gone (`BOX_GONE`), its container removed by
  other means, or does not know it (`NO_BOX`), as after an unarchive: a new box
  made with the same environment, image and caps, for the box its
  submitter calls from now, a calling run's box as it is now, or the calling
  box, and granted the caps of the runs its run started, and theirs, so that
  it reaches them as its old box did; its harness furnishes it as when the run
  began; the entry records its id, and when, which the agent is told of once
  (docs/dsh-tau/preset.md). The box is then as it was when the run began: what
  the agent did in the box is gone. A run whose harness is not served now
  cannot have its box set up again.
- **What a run gives back**, once its last turn completed, is got back from
  its box, on the host (`result.ts`), into a scratch folder of the run's: by
  its harness's `collect`, which says where each output is there, or else
  `fetchOutputs` of `@sleepymug/dsh-tau/files`: for each `out` and `replace`
  file, but one given as a reference, only what is at its place, `Box.Stat`, then `Box.Get`, at the same
  path there. tau's `checkOutputs` checks the outputs against the run's
  files, and `packResult` packs them into the run's folder, a symlink packed as
  a symlink, never followed; then the runs read it again, `decodeResult`,
  which checks each output's content as it comes, and checks its report
  against the run's files, `checkReport`: an output for each such `out` and
  `replace` file, of its kind, and the agent's own text. One that does not
  fit, or that the box cannot give, fails the run, its failure naming the
  box's paths, not the scratch folder's, whatever got it back: a harness says
  what its run gives back, and dsh-tau that it is what tau takes. A run that
  failed gives back, as tau's `fittingOutputs` finds them, the outputs got
  from its box that fit, and nothing when the box cannot give them; its
  failure is its own, not one of getting them back.
  A gateway that cannot be reached, as while it restarts, says nothing of
  what the agent left, so it fails no run: nothing is kept, and the backend
  packs the result once the gateway is back (docs/dsh-tau/backend.md).
- **dsh-tau stops an idle box**, since fleet's gateway starts and stops
  none of its own accord. A run's box runs while anything occupies it: its
  agent while it runs (the backend follows `agent/status` and
  `agent/disposed`, and occupies the box without starting it), the world's
  file calls and processes, a harness's init, and the box terminal's shells,
  each through `hold` from before it asks for the box until nothing of it can
  reach the box. A box that is started, as the gateway's watch tells it, and
  that nothing occupies, is stopped after the idle time, unless something
  occupies it again meanwhile; its next use starts it again. So is one started
  by other means, as with `fleet box sh`, or left running by a dsh before this
  one, which the runs follow from when they load. A run's end has its box
  stopped at once, unless something occupies it, and then as soon as nothing
  does. As dsh exits, the runs stop every box that is started; a dsh that dies
  leaves its boxes running, until the next one loads.
- **One `SessionBox` per run** (`session-box.ts`) keeps all that is the box's
  on dsh-tau's side: the box's id, which a box set up again changes; the
  run's operations on it, one after another, so that a start, a stop, a pack
  and a release keep their order; what occupies it, and the stop of the box
  once it is idle; its state, as the gateway tells it; and whether it is
  archived.
- **Which sessions are a run's, and which boxes.** The runs read the
  registry's entries as they load, each run's service, user, project, working
  directory and box, and keep them as runs are made, set up again and removed,
  so that `isRun`, `runOf`, `harnessOf`, `boxPath` and `runOfBox` answer at
  once, as a process's start, which cannot wait, needs.
- **A run's members** work in its box as its session does: each session a
  run's session starts, as dsh's subagents, and each one a member starts,
  joins the run (`join`) as dsh creates its agent, before its first step, and
  again as dsh resumes it, as after a restart; the backend's plugin follows
  dsh's `agent/created`, whose session's header names its parent
  (`dsh/members.ts`). dsh writes the header itself, so it is all a member is
  known by, and nothing of it is kept: a member is the run's while the run is
  not forgotten. Its tools work in the run's box, its turns occupy it, and its
  model calls are the run's; it has no result, status or release of its own,
  and the backend sees only its run.
- **Loading sweeps what the dsh before left**, before any run is set up: each
  box noted that no entry names, made as that dsh died, or that a failed
  set-up could not remove, or gone, its run's set up again in another; and a
  run's folder without an entry. No other box is touched, as another dsh's on
  the same gateway. A box that cannot be removed now is logged, and keeps its
  note, by which it is swept as the runs next load. A box whose container is
  gone waits for the sweep, since removing it removes the boxes made for it,
  which its run's runs may be using.

## Not yet

- What a harness keeps of a run, and its result, are kept whole, however
  large, in the run's folder.
- A box stays that the gateway made as dsh died, before it told dsh the box's
  id: stopped, of no run. `fleet box list` shows it, and `fleet box rm` removes
  it.
- fleet's gateway must be running before dsh-tau loads: its client connects
  at once, and dsh-tau does not start the gateway.
- A member is known once dsh creates or resumes its agent: before that, as
  for a subagent's session dsh has not resumed since a restart, its session
  works in no box.

## Built on

- fleet's gateway, through `@sleepymug/fleet`: `create`, `list`, `caps`'s
  `create` and `destroy`, and of each `FleetBox`, `api`, `watch`, `start`,
  `stop`, `remove`, `put` and `get`, with `reasonOf`; the box API's `Stat` and `ListDir`;
  `@sleepymug/fleet-protocol`'s box API and failures, and
  `@sleepymug/fleet-protocol/pack`'s trees, for what is got from a box.
- `@sleepymug/tau/api`: `checkOutputs`, `checkReport` and `kindAt`, and the
  protocol's types; `@sleepymug/tau/wire-tar`'s `decodeResult` and
  `packResult`.
