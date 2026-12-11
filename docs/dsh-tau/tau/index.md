# dsh-tau/tau

The tau backend, a **TAU runner** of fleet's gateway
(https://github.com/TauFleet/fleet/blob/main/docs/fleet-gateway/agents.md): the
gateway's service `tau`, which tau's client, the `tau` command or its SDK,
calls through tau's fleet adaptor, carries to it each run of a TAU, the TAU
with the call, as tau's `Taus` has them
(https://github.com/TauFleet/tau/blob/main/docs/spec/rpc.md), and each call on
the run, as arun's `Runs` has them
(https://github.com/TauFleet/arun/blob/main/docs/spec/rpc.md); and the backend
runs each as a box on fleet's gateway
(https://github.com/TauFleet/fleet/blob/main/docs/fleet-gateway/index.md) and a
dsh session, watches it until its agent is done, then gives back how it ended,
with what it left at its `out` and `replace` files, and releases runs. It runs
in dsh's process, in the profile dsh-tau is installed in, such as dsh's `web`
(docs/install.md), beside the gateway, which runs on its own. It is built on
tau's runner helpers (https://github.com/TauFleet/tau/blob/main/docs/spec/runner.md),
on arun's backend helpers (https://github.com/TauFleet/arun/blob/main/docs/spec/backend.md).
A run comes as a **TAU** and a **call**, and goes back as a **result**: the
TAU's archive, as tau's
https://github.com/TauFleet/tau/blob/main/docs/spec/serialization.md has it,
and the call's and the result's, as arun's
https://github.com/TauFleet/arun/blob/main/docs/spec/serialization.md has
them. The caller's adaptor packs the TAU and the call from its files, and
checks the result and puts it at its paths, so the backend never learns a
caller's paths, and serves a caller on the host and one in a box alike. A
submit mints the session's id, makes the run's box on the gateway, lays it out
from the TAU and the call, here, on the host, and expands its prompt, then
makes the dsh session, in the caller's folder as its workspace, so the web UI
lists it there, and gives it the prompt, once the TAU's init, if it has one,
asks for the agent. The session's bash and file tools work in its box, through
dsh-tau's world (docs/dsh-tau/world/index.md). Once the run ended, what it gave
back is got back from the box, here too, so nothing of the backend runs in a
box. The backend keeps no TAUs of its own, and has no agents: the TAUs
registered as agents are the gateway's, which brings each with its run. And it
is served as dsh-tau's service, `dsh-tau`, through the gateway, which gives a
run's id as `dsh-tau/<session>`; the gateway's `tau` puts the `tau` command in
every box, whose runs are that box's run's, and the host's `tau` command
reaches it as a client of the gateway.

## Provides

Four dsh plugins, which dsh-tau's `cordis.patch.yml` mounts:

- `tau-runs` (`@sleepymug/dsh-tau/tau/runs-plugin`): the runs of
  taus and their boxes (`runs.ts`), as `ctx.tauRuns`, and the client
  of fleet's gateway, as `ctx.fleet`. It uses nothing of dsh's. The runs
  put together what a run needs: its admission (`admission.ts`), its box's
  layout and its result, here on the host (`placement.ts`, its places
  `layout.ts`'s), the registry (`registry.ts`), and each session's box
  (`session-box.ts`), all on the gateway through its `FleetPort`
  (`ports.ts`), at the gateway's address (https://github.com/TauFleet/fleet/blob/main/docs/fleet/index.md). Its config:

  | Field | What it is |
  |---|---|
  | `dshHome` | The dsh home, absolute, as `dshHomePath()` in the patch. |
  | `image` | The image of a run's box whose tau asks for none, an admitted one's name; unset, the gateway's own, `default`. |
  | `idleStopMs` | How long a run's box, started, runs while nothing occupies it before it is stopped; unset, a minute. The patch sets 60 s. |

- `tau-model` (`@sleepymug/dsh-tau/tau/model-plugin`): the model
  every tau's session starts on (`model.ts`), in place of dsh's default, as
  `ctx.tauModel`, which the `tau` preset gives it (below). Its config
  is the model's fields alone, each unset by default, to follow dsh's
  default model, which a person picks in the web UI:

  | Field | What it is |
  |---|---|
  | `provider`, `model` | The route, together, as dsh's model picker names them: a provider of dsh's and its id of a model. |
  | `reasoningEffort` | The reasoning effort, as the provider names it; unset, the route's own, or, without a route, dsh's default's. |

  A profile sets them with a row of its own, which replaces the row's
  whole config, so it states nothing else:

  ```yaml
  - id: tau-model
    config: { provider: openai-codex, model: gpt-6-astra, reasoningEffort: high }
  ```

  Each field is volatile, so a change, in the profile's patch or through
  dsh's settings, as the web UI's tau model page makes it
  (docs/dsh-tau/client/index.md), reaches the next tau's session to
  start, and mounts nothing again. A provider without its model, or a
  model without its provider, fails the plugin as it loads, or, changed
  later, the first request of each tau's session that starts.
- `tau-lanes` (`@sleepymug/dsh-tau/tau/lanes-plugin`): the cap
  on how many of the taus' model calls stream at once (`lanes.ts`), over
  dsh's `llm/stream`. Its config is one field, unset by default, for no
  cap:

  | Field | What it is |
  |---|---|
  | `lanes` | How many of the taus' model calls stream at once, at most, a whole number from 1. |

  A profile sets it with a row of its own, as tau-model's:

  ```yaml
  - id: tau-lanes
    config: { lanes: 4 }
  ```

  It is volatile, so a change, in the profile's patch or on the web UI's
  tau lanes page (docs/dsh-tau/client/index.md), reaches the next call
  to take or give back a lane, and mounts nothing again.
- `tau-backend` (`@sleepymug/dsh-tau/tau/plugin`): the tau backend
  (`service.ts`). It builds on `ctx.tauRuns`, `ctx.fleet`,
  dsh's session controller, its workspace registry and its agents. It
  serves the backend as dsh-tau's service through the gateway, a TAU
  runner (`tau-service.ts`, below), with `ctx.fleet.serve`, its
  registration closed as the plugin unloads: arun's `arun.v1.Agents` and
  `arun.v1.Runs` (https://github.com/TauFleet/arun/blob/main/docs/spec/rpc.md),
  and tau's `tau.v1.Taus`
  (https://github.com/TauFleet/tau/blob/main/docs/spec/rpc.md), each call as
  `backend.ts` has the backend serve it:

| Method | What it does |
|---|---|
| `Taus.Submit`, `{ start: { agent, project? } }`, then the TAU, then the call | Start a run of the TAU for the call: admit them, make its box on the gateway and lay it out, make the dsh session, titled `agent`, in the dsh workspace of `project`, and give it its prompt, or, for a TAU with an init, leave that to the run's watch. Answers `{ id }`, the session's id. A TAU or a call that breaks the spec, a call that does not fit its TAU, and a run from outside a box that names no absolute `project`, are `invalid_argument`. |
| `Runs.Status { id }` | Where the run is, at once, as arun's status has it: `{ running }`, or, once it ended, `{ ended: { result: 1, ok, failure? } }`, a run having one result. |
| `Runs.Result { id }` | Answer `{ result: 1 }`, then send the run's result, the same each time, at once, refused while the run is running, `failed_precondition`; the caller's adaptor checks it, and puts what it gave back at the caller's paths. |
| `Runs.Trace { id }` | The run's trace, `{ format: "dsh-session-events", events }`, its session's events, ended or not (below). |
| `Runs.Release { id }` | Release the run, and every run it started here: no caller reaches it after. One that ended keeps its session, unarchived, and its box until the reaper reaps it, after its archive grace; one that has not stops its init, if it runs, has its session archived, which stops its turn, its box removed, running or not, and the run forgotten. |
| `Runs.List` | Every run the caller reaches, oldest first, each its id, its agent, and where it is, as `Status` has it. |
| `Agents.List`, `Agents.Describe`, `Runs.Submit` | None: the backend has no agents; it runs the TAUs it is brought. `Describe` and `Submit` are `not_found`. |

A run the caller does not reach is `not_found`, as one that is not there.
The backend's `list(caller)` gives every run the caller reaches, oldest
first, each where it is, `running`, `ended` or `finished`, its prompt, and
once it ended, when and how: `{ ok, text, failure? }`; and the run that
started it, its `parent`, if one did.

Each of the backend's operations takes who calls it, a run's caller,
which the way in says, never the request: the host, which reaches every
run; or a tau's session, which reaches only the runs it started: any other is as
if it were not there. Who calls makes no difference to a run's files,
which only the caller reads and writes. The backend's `backendFor(caller)`
(`backend.ts`) is the backend as `caller`'s, a `TauBackend` of tau's rpc
routes, to the two ways in, both through the gateway's service `tau`,
which carries each call on as from its caller, each with tau's client and
its fleet adaptor:

- the host's `tau` command calls it as a client of the gateway, as tau's
  config file says (docs/install.md); the gateway tells the service the
  call is a client's, and the backend serves it as the host's, whose runs
  are in the folder it names;
- a tau's session calls it from its box, with the `tau` command there,
  whose calls the gateway carries from the box, saying which box each
  comes from (below); its runs are in its own project.

A session on the host, such as the web UI's, runs the host's `tau` command
in its bash (docs/dsh-tau/primers/index.md), so it calls the backend as the
host does, and its runs are the host's.

dsh-tau's service (`tau-service.ts`, `tauService(sessionOfBox, backendFor)`)
is what the backend serves through the gateway
(https://github.com/TauFleet/fleet/blob/main/docs/fleet-gateway/services/index.md),
for as long as `tau-backend` is loaded, registered before the backend
watches any run. It is a TAU runner, of which the gateway has one at a time
of each user's; and private, as a service is by default: the runner of the
gateway's user dsh is, whose runs, and those of the boxes that user made,
every run's box among them, since dsh makes them, the gateway's `tau`
carries to it, so each user's dsh runs that user's TAUs:

| Field | What it is |
|---|---|
| `name` | `dsh-tau`, so a run's id through the gateway is `dsh-tau/<session>`. |
| `description` | That it runs TAUs, each a dsh session in a box of its own, for the gateway's service `tau`. |
| `kind` | `tau-runner`. |
| `schema`, `services` | arun's and tau's own, `descriptors()` of `@sleepymug/arun/rpc` and `@sleepymug/tau/rpc`, each file once, with their comments; `Agents`, `Runs` and `Taus`. |
| `routes` | tau's `routes`, each call served by the backend for its caller, as the fleet SDK's `callerOf` reads the gateway's: from a box, the session whose box it is (`sessionOfBox`), a box that is no run's refused, `permission_denied`; from a client of the gateway, the host. |

A box has the `tau` command, its client, and `TAU_ADAPTOR=fleet` from the
gateway's own service `tau`, which every run's box is made with
(https://github.com/TauFleet/fleet/blob/main/docs/fleet-gateway/agents.md).

The patch also declares `tau`, the agent preset a tau's session has, last
in the web UI's list: a persona, the tau's prompt plugin
(`@sleepymug/dsh-tau/preset/prompt`), the box's reset notice
(`@sleepymug/dsh-tau/preset/reset`), the model
(`@sleepymug/dsh-tau/preset/model`), the tools as they are, whatever the
host presents; in its `box` group, its world, the box's file system and
subprocess runtime (docs/dsh-tau/world/index.md), and over them dsh's
local bash, bash in the foreground only, whose commands run until they
end, unless the model gives one a timeout, since a program that runs taus
waits for each, read/write/edit and read_image, the tau's skills; and
compaction. read_image needs dsh's tool-fs mounted through
`@sleepymug/dsh-tau/preset/tool-fs`: tool-fs registers it in a nested
inject, whose `ctx.fs` cordis 4.0.5 cannot find under the group's isolated
`fs`, since it compares isolation keys with the root context's, not the
caller's; the wrapper has each nested inject require tool-fs's own
services, `fs` among them, until cordis looks up with the caller's key.
What its rows register reaches only the sessions of that preset: dsh
mounts them once, in the preset's scope, which each of its sessions'
agents has as its parent. Every other preset is dsh's, as the web UI's
sessions have them.

`ctx.tauRuns` is typed by what each that builds on it uses
(`ports.ts`): the backend, `RunLifecycle`, the runs' lifecycle, and
`sessionOfBox`, the tau's session whose box a box is, for the tau
service; and dsh-tau's world (docs/dsh-tau/world/index.md), the `tau`
preset's plugins, `TauBoxes`, which sessions are a tau's and
their boxes:

- `isTau(sessionId)`, at once, whether a session is a tau's;
- `boxPath(sessionId, path)`, at once, where a path of a tau's session's
  work is in its box: its project, and what is in it, in `/tau/workspace`;
- `boxFor(sessionId)`, the started box of a tau's session, a `RunBox`, its
  id and `api`, the box API of the started box, which a call does not
  start, the world's own holds keeping it started; started if it is not,
  and set up again from the run's TAU and call if it is gone; it fails while the
  session is archived;
- `hold(sessionId, occupant)`, the same, occupied by `occupant`, a turn, a
  shell (docs/dsh-tau/shell/index.md), a process, a call or a file call,
  until its release, so the box is not stopped for being idle while it is
  in use; `occupy` occupies it without
  asking for it to start, as a running agent does.

## Design

- **Setting up the box** (`runs.ts`), the first part of a submit, goes in
  this order:
  1. It admits the TAU and the call as they come (`admission.ts`), before
     it keeps anything or makes a box, writing each to the session's
     folder, `$DSH_HOME/tau/runs/<session id>/tau.tar` and `call.tar`, as
     it reads it: tau's `unpackTau` checks the TAU's archive, as
     https://github.com/TauFleet/tau/blob/main/docs/spec/serialization.md has
     it, extracting the TAU into a folder of the session's, removed once
     the call is admitted, or refused; arun's `decodeCall` checks the call
     whole, as https://github.com/TauFleet/arun/blob/main/docs/spec/serialization.md
     has it. tau's runner helpers admit the call (`admitTau`): they check
     the envelope against `tau.json`, each file's mode and kind, each extra
     file's name, and the args against the schema. Where each file is
     placed is the layout's (below). Then it reads what the TAU asks of
     dsh-tau, its entry in `tau.json`'s `backends`, `dsh-tau` (below),
     refusing a key it does not know. Problems name the TAU by the run's
     agent. Here `session-<uuid>` is minted, the form dsh's session ids
     take, which the dsh session gets.
  2. It makes the box on fleet's gateway (`create`), its labels
     `dsh.session`, the session's id, `tau.title`, the run's agent, and,
     for a run a session started, `tau.parent`, that session's id; its
     environment `BOX_ENV`, `TAU_CONTEXT=/tau/context.json`; its
     `services`, every plain service registered at that moment, the
     gateway's `tau` among them, since the gateway fixes a box's services
     as it makes it, and no arun backend or TAU runner, dsh-tau's own
     among them, whose agents a box reaches through `tau` alone; and the
     image the TAU asks for, or else the config's, if it names one.
     A tau that asks for one the gateway has not admitted, `NO_IMAGE`, is
     refused, `FAILED_PRECONDITION`, saying which, and how to admit one.
  3. It starts the box, and lays it out from the TAU and the call
     (`furnish`, below).
  4. It writes the registry entry, with the box's id, the files it
     checked, and what the layout said; the TAU and the call stay until
     the run is released.

  The box then stops once it has been idle for the idle time, unless the
  run's start uses it first, as a submit's does. A failure removes the box
  and the session's folder. A tau's session's run is in the session's own
  project; the host's in the folder it names, through its symlinks.
- **Laying out the box** (`placement.ts`, `furnish(box, submitted,
  scratch)`), on the host, built on tau's runner helpers: the box is the
  agent's, so nothing of the backend runs in it. It reads the TAU and the
  call, with tau's `unpackTau` and arun's `unpackCall`, into a scratch
  folder of the session's, as the box will have it at its root: it places
  the TAU, admits the call against it (`admitTau`), gives each file its
  place (`layout.ts`), places the content of the `in` and `replace` files
  there, and checks them (`place`); then it expands the args, the prompt,
  and the TAU's init, if it has one, with the places (`expand`), makes
  each `out` folder that is a `dir`, writes the
  run's context, `/tau/context.json` (https://github.com/TauFleet/tau/blob/main/docs/spec/context.md), and puts
  tau's `TAU.md` and `TAU_DEV.md`, as its tau library has them, each
  followed by dsh-tau's addition (`primers/`, below), in `/tau`. It
  puts the folder in the box as one tree, a tar archive unpacked at `/`
  (`Box.Put`), removes the folder, and gives `{ prompt, cwd, places, init?
  }`: the prompt, the agent's working directory, each file's place, and
  the init.
- **What dsh-tau is as a backend** is its additions to tau's primers,
  `primers/TAU.md` and `primers/TAU_DEV.md` in the package, which follow
  each primer wherever dsh-tau gives it, as `primers/primers.ts` reads them,
  a host's skill (docs/dsh-tau/primers/index.md) or a box's file (above), as
  https://github.com/TauFleet/tau/blob/main/docs/spec/metadata.md asks of a backend: what a tau asks of
  dsh-tau, its entry in `tau.json`'s `backends`, `dsh-tau`, and what dsh-tau
  does with each key, is `primers/TAU_DEV.md`'s alone, and what a caller
  sees of it, as a run refused, `primers/TAU.md`'s. `admission.ts` reads the
  entry, and the runs make the box with what it asks.
- **Places**, as `layout.ts` has them, each under
  the base name of the caller's path, or, for an `in` given a list of
  paths, the file's name:

  | What | Where in the box |
  |---|---|
  | an `in` file | `/tau/in/<base name>` |
  | a `replace` file | `/tau/workspace/<base name>` |
  | an `out` file | `/tau/out/<base name>` |
  | the tau's own directory, `${self}` | `/tau/self` |
  | the run's context, which `TAU_CONTEXT` names | `/tau/context.json` |
  | tau's `TAU.md`, what a tau takes and what a run of one promises, with dsh-tau's addition, for the agent to read | `/tau/TAU.md` |
  | tau's `TAU_DEV.md`, how to make a tau, with dsh-tau's addition, for the agent to read | `/tau/TAU_DEV.md` |

  A place keeps its base name, as arun's backend helpers ask: a file whose
  base name is taken in its folder is in a folder of its own there, named
  for the file, with a suffix if that is taken too: `/tau/in/notes.md`,
  then `/tau/in/extra/notes.md` for the file `extra`. An `out` file has no content
  in a call. Its folder is made for a `dir`, and only its parent for a
  `file` or one that may be either, since the agent makes what it leaves.

  Nothing is put at the box's root. The tau's own directory is read, never
  written, by what the agent runs.
- **The registry** (`registry.ts`) has one JSON file per session,
  `$DSH_HOME/tau/runs/<session id>.json`: who started the run, its
  caller; the box, the gateway's id of it; the run's title, its agent, the
  project, the expanded prompt and the request id it is sent under, the
  tau's init, its expanded command and where it runs in the box, if it has
  one, each file (its name, mode, kind and base name, what `tau.json` says
  it is, and its place, as the layout placed it), the working directory
  in the box, as the layout gave it, the names of its skills, when it was made, when it was given
  its prompt, when and how its run ended, when its result was first given
  back, when its caller released it, when its session was first archived,
  and when its box was last left by what used it after the run ended, and
  when the box was last set up again, if it was. Beside it, a
  folder of the session's own, `$DSH_HOME/tau/runs/<session id>/`, holds
  the TAU, `tau.tar`, the call, `call.tar`, and the run's result,
  `result.tar`, until the run is released. An entry is written last, so an entry means a box that is
  set up, and before the dsh session is made; forgetting a session deletes
  its entry first, then its folder. So the entry is what makes a session,
  and a folder without one is what a dsh that died on the way left. A
  backend started later finds its sessions there. Only ids of the form the backend mints name an
  entry, since they are file names.
- **Starting the run**, once its box is set up: the submit starts the box,
  then, through dsh's workspace registry and session controller:
  1. makes the project a dsh workspace, or finds the one it is;
  2. makes the session with the entry's id, in that workspace, with the
     `tau` preset, gives it dsh's `danger-full-access` permission preset,
     no sandbox and approval `never`, in its log, since its box is its own
     and nothing in it waits on a person, and titles it with the run's
     title;
  3. queues the prompt under the entry's request id;
  4. records in the entry when the session got its prompt.

  For a tau with an init, the submit stops after step 2, and the run's
  watch runs the init first (below), then takes steps 3 and 4 unless the
  init did the run.

  A failure on the way archives the session and removes the box and the
  entry, so a run either started or left nothing. A session's operations
  run one after another, so its start, its end, its result and a release
  keep their order.
- **The init** of a tau that has one (`init.ts`, https://github.com/TauFleet/tau/blob/main/docs/spec/init.md)
  runs as its run's watch begins: the box runs `sh -c` with the command,
  one `Box.Spawn` call, `${self}` expanded as `/tau/self` as the box was
  laid out, in the agent's working directory, `/tau/workspace`, as a bash command of the
  agent's runs, in the box's environment, with `TAU_CONTEXT`, from which
  it reads the args, and the services' commands on its PATH, so a program of the
  tau's, such as `node ${self}/init.mts`, can run taus with the `tau`
  command, its runs the session's; it
  occupies the box until it exits. Its exit says what comes next, as tau's
  `initDecision` says: 0, `TAU_SKIP`, ends the run without the agent,
  which the session never gets a prompt for, init's stdout its text, and
  the run succeeds as if the agent had, packing what init left (below);
  100, `TAU_RUN`, gives the session its prompt as it is; 101,
  `TAU_FALLBACK`, and any other exit, or a signal, gives it the prompt
  followed by a note that init failed, how it ended, and what it wrote to
  stdout and stderr, each in a fenced block. An init that cannot run at
  all fails the run. Releasing the run cancels the call, which ends the
  init's process group, SIGTERM, then SIGKILL after five seconds; a dsh
  that stops meanwhile ends it too, and the run then fails, `dsh stopped
  during the run's init`, as the next dsh watches it, its init not run
  again.
- **A run ends** at the first time its agent is done with its prompt: the
  backend waits for the agent's `whenIdle()`, then reads the session's log
  with the session controller's `inspect` (`dsh/outcome.ts`). The run succeeded
  if its last turn completed, and left what its tau declares (below); its
  text is the last its agent wrote. Any other end is a failure, which says
  why: what it did not leave, naming each place in the box; a result got
  back from its box that does not fit the run; cancelled; dsh stopped during the
  run, as dsh disposes of the agent then (`aborted` by `disposed`), or
  closes the cut turn later (`interrupted`); the model's error; and so on.
  The backend keeps the run's result, records how it ended in the entry,
  and has the box stopped as soon as nothing occupies it (`runEnded`),
  which keeps what is in it. What a person does in the
  session later, in the web UI, is the session's, not the run's.
- **Watching.** A run is watched from its start; when the backend loads,
  it watches every run whose entry has not ended, so a run cut short by a
  restart ends there, with dsh's `interrupted`, and one whose start was cut
  short before its prompt ends as a failure that says so. The plugin
  registers dsh-tau's service before it loads, so a backend whose service
  the gateway refuses, `NAME_TAKEN`, as while another of the user's TAU
  runners is registered, as another dsh's, fails to load, and records
  nothing.
- **What a run gives back**, once its last turn completed, is got back
  from its box, on the host (`packIn`, `placement.ts`): for each `out` and
  `replace` file, only what is at its place, `Box.Stat`, then `Box.Get`, into
  a scratch folder of the session's, at the same path there. tau's
  `checkOutputs` checks it against the run's files, and `packResult` packs
  it into the session's folder, a symlink packed as a symlink, never
  followed; then the backend reads it again, `decodeResult`, which checks
  each output's content as it comes, and checks its report against the
  run's files, `checkReport`: an output for each `out` and `replace` file, of
  its kind, and the agent's own text. One that does not fit, or that the
  box cannot give, fails the run, its failure naming the box's paths, such
  as `/tau/out/report.md`, not the scratch folder's. A run that failed gives
  nothing back, and nothing is got from its box: its result, which the
  backend writes, holds how it ended alone.
- **Its status and its result** wait for nothing: the caller's client
  asks its status until it has ended, as tau's finish does. Once it has, a
  `Result` call gets the result; the first time, it records in the
  entry that the result was given back. The caller's adaptor checks the
  result, as https://github.com/TauFleet/tau/blob/main/docs/spec/protocol.md asks, and puts what it holds at
  the caller's paths, which the backend never learns. The backend sends
  the same again, so a client that lost its connection, as when dsh
  restarts, asks again, and a client other than the one that started the
  run, sharing its run store, can finish it. A run has one result,
  numbered 1.
- **A run's trace**, for a caller to look into it, is its session's
  events, oldest first, as dsh's session controller inspects them: the
  prompt, each request's system prompt and tools, each model message, tool
  call and result, and each turn's end, read when asked, ended or not,
  failed run or not. Its format, `dsh-session-events`, is dsh's session
  log's, not tau's spec's, which nothing may rely on, and the caller
  writes it where it wants it, as `tau trace` does.
- **The runs a run started** go with it. Once a run ends, its box is
  stopped, and nothing it started whose result it did not take can give
  anything back, so those runs are released. Releasing a run releases
  every run it started first, its result taken or not, and theirs.
- **Releasing** a run makes it no caller's: `status`, `result`, `trace`
  and `release` find no run, and `list` leaves it out, as tau's protocol
  has it. A run that ended when it was released keeps its session,
  unarchived, and its box, stopped, for a person to look into, as with the
  box terminal (docs/dsh-tau/shell/index.md), until the reaper reaps it
  (below): its entry records only that it was released. A run that had
  not ended is stopped, since releasing is the only way to stop a run: its
  init, if it runs, and its turn, as its session is archived, since dsh
  does not delete sessions; then its box is removed through the gateway,
  which a gateway that does not know it any more lets be, and the
  session's folder, and the session forgotten. A session never started is
  not dsh's, so there is nothing to archive. An archive that fails keeps
  the box and the entry.
- **The reaper** (`reaper.ts`) is a task of its own, which as the backend
  loads and then every minute has it reap the runs due (`reap`): each run
  that ended, whose box nothing occupies, whose session was never
  archived, by a person or the reaper, and whose archive grace,
  `archiveGraceMs` of the plugin's config, 20 minutes unset, has passed
  since the run ended, or its box was last left by what used it after,
  such as a box terminal or a turn of a person's, whichever is later. It
  archives the run's session, which removes its box (below); a run its
  caller released it forgets too, with its folder, and one not released
  keeps its entry, TAU, call and result, for its caller to take. What it
  decides on is in the registry, so a backend started later reaps as this
  one would. A session archived once, then unarchived, is reaped no more.
  Each reap is one of the run's operations, after those before it.
- **A run from a box is the box's run's.** The `tau` command in a tau's
  box is tau's client, whose fleet adaptor, as the gateway's `tau` has the
  box's environment say, calls the gateway's service `tau` on the box's
  services socket, the box's own, on which the gateway knows the box, and
  the gateway carries a run of a TAU, and each call on it, to the runner,
  saying which box it comes from, which a box cannot say for itself; and
  the service serves it as the calls of the session whose box that is, as
  the runs know it (`sessionOfBox`). So a run of a TAU a box starts is that
  session's, in its project, its `parent` that session, reached by it
  alone, besides the host; and the client in the box packs the TAU and the
  call from the box's files, and puts the result at the box's paths, which
  the backend never learns. A program in the box may run TAUs with the
  client of `tau`, `defaultClient()` of `@sleepymug/tau`, too, as the same
  session. A run of another backend's agent, which a box starts by its
  name, is that backend's, which knows the box as its caller, and nothing
  of the box's session. A box that is no run's, such as one a person made
  with `fleet box create --service tau`, runs no TAUs here.
- **The taus share lanes.** Every model call of a tau's session, its
  turns', its compaction's and its title's, whatever its provider, takes a
  lane of `tau-lanes`' one pool before it reaches its provider, and
  gives it back as its stream ends, however it ends; while every lane is
  taken, it waits, first come, first served. A call is a tau's by the
  session it names (`isTau`); a call of another session, or of none, is
  not counted, since the taus are what runs at scale, unattended. A call
  holds its lane only while it streams, not while its tools run, so a tau
  that waits for the runs it started holds none, and nested runs cannot
  starve one another of lanes. A call waits before its provider has it, so
  its provider's timeouts do not run while it waits; one whose wait is
  given up, as by a stop, an archive or a release, goes on without a lane,
  its signal aborted, so its provider ends it as dsh ends any aborted
  call. The calls are counted with no cap too, so a cap set later counts
  those under way; a raised cap admits waiting calls as the next lane is
  taken or given back.
- **dsh-tau stops an idle box**, since fleet's gateway starts and stops
  none of its own accord (https://github.com/TauFleet/fleet/blob/main/docs/fleet-gateway/index.md). A session's box runs while
  anything occupies it: its agent while it runs (`tau-backend` follows
  `agent/status` and `agent/disposed`, and occupies the box without
  starting it), the world's file calls and processes, and the box
  terminal's shells, each through `hold` from before it asks for the box until nothing of it can
  reach the box. A box that is started, as the gateway's watch tells it,
  and that nothing occupies, is stopped after the idle time, unless
  something occupies it again meanwhile; its next use starts it again. So
  is one started by other means, as with `fleet box sh`, or left running by
  a dsh before this one, which the runs follow from when they load. A
  run's end has its box stopped at once, unless something occupies it,
  and then as soon as nothing does; the runs
  loaded, a run that ended has the same. `boxFor` occupies for no longer
  than it asks, so a box it starts for no one stops once it is idle. As
  dsh exits, the runs stop every box that is started, since nothing of
  theirs can use it after; a dsh that dies leaves its boxes running, until
  the next one loads.
- **One `SessionBox` per session** (`session-box.ts`) keeps all that is
  the box's on dsh-tau's side: the box's id, which a box set up again
  changes; the session's operations on it, one after another, so that a
  start, a stop, a copy, a pack and a release keep their order; what
  occupies it, and the stop of the box once it is idle; its state, as the
  gateway tells it, which it follows from when the runs know the session;
  what waits for it to start; the host files copied in; and whether it is
  archived. It is given its box's id, the gateway, the platform, the idle
  time, and what sets it up again from the run's TAU and call, which the
  runs do.
- **Which sessions are a tau's.** The runs read the registry's entries when
  the plugin loads, each session's project and box with its id, and keep
  them as sessions are created and deleted, so that `isTau` and
  `sessionOfBox` answer at once, as a process's start, which cannot wait,
  needs.
- **Loading sweeps what a dsh that died left**, before any run is set up:
  a session folder without an entry, the session's boxes, labelled
  `dsh.session` with its id, then the folder; and the boxes labelled with a
  session that has an entry, other than its entry's box, made as its box
  was set up again. A box labelled with a session this registry does not
  know, as another dsh's on the same gateway, is let be; what cannot be
  removed now is logged, and swept as the runs next load.
- **Archiving removes the box.** The plugin follows which sessions dsh has
  archived, through the workspace registry's writes (`domain/changed`),
  since archiving has no event of its own, and tells the backend, as it
  loads and on each change. A run whose session is archived, or whose
  caller is, or the caller's caller, and so on through the registry's
  callers, has its box removed through the gateway once the run has
  ended, since the run's result is got back from the box as it ends: a
  stop-and-archive cancels the run's turn, and the run ends soon after.
  Its entry, TAU, call and result stay, so its caller can still take its
  result, and only releasing it forgets it. Its entry records the first
  time its own session was archived, which the reaper reads. While the
  session is archived,
  `boxFor` fails, and so does the world's work in the box. A session that
  no longer is archived has no box until its next use.
- **A box gone is set up again** from the run's TAU and call, which the
  session's folder keeps, when a start of it fails because the gateway
  says it is gone (`BOX_GONE`), its container removed by other means, or
  does not know it (`NO_BOX`), as after an unarchive: the TAU and the call
  are admitted again, a new box made with the same labels and environment,
  from the image its TAU asks for, or else the config's, and every plain
  service registered now, laid out from them, as when the run started, and the
  entry records its id,
  the files and the working directory as they are now, and when. The box is then as it was when the run began: what the
  agent did in the box is gone.
- **The agent is told** (`preset/reset.ts`). Before each step of a
  tau's session that sends messages, the plugin has the box ready, through
  `boxFor`, so a failure to set it up fails the step rather than a tool
  call. A session that is not a tau's, as one a person gives the preset in
  the web UI, has no box, so each step fails, saying the preset is for the
  runs the `tau` command starts, before the model is
  asked anything; and its tools reach nothing of the host. When the box was
  set up again since the agent was last told, a notice goes before the
  step's messages, saying so, and that what the commands of its box's
  services did stands, so it does not do it again: a user message with a
  source of its own, `tau-box`, which the session's log keeps, and
  which a projection of the log folds into the setup it told of.
- **The system prompt** of a tau's session is dsh's, shaped by
  `preset/prompt.ts`, the root of what a tau's agent reads, which says
  when to read the rest (docs/dsh-tau/index.md). After the persona, which says the model runs a tau
  whose prompt is its task, a section, `tau:where`, says where the
  model works: its box, as root, with the network, and Node.js and bash,
  which every image has, and nothing of what an image has beside; its
  working directory, `/tau/workspace`; and the tau's own directory,
  `/tau/self`, which it reads but does not change. It says how the run
  ends: no one answers the model, its last message is the run's text, and
  its caller gets that and its `out` and `replace` files, and nothing else
  it writes in the box. And it says to read tau's `TAU.md`, what it says,
  before running a TAU, and `TAU_DEV.md` before making or changing one,
  and that the box README, `/fleet/README.md`, says what the box runs and
  has beside, what services it has, their commands, such as `tau`, and how
  to use them: what the prompt
  says of the services is the README's alone. From the session's registry
  entry, after it, a section, `tau:files`, lists the run's files,
  each with what to do with it, to read, to leave or to change, its kind,
  its place and what `tau.json` says it is, and says that the run fails
  unless each `out` and `replace` path holds what its line says when the
  model stops, and, for a directory one, that a directory replaces the
  caller's whole. The tau's descriptions are not interpolated, as dsh's prompt
  variables would be.

  The assembly (the `system-prompt/assemble` waterfall) leaves out by name
  dsh's sections about the host, which are false in a box: the harness's
  identity (`harness:identity`), which the persona says in its place, its
  checkout (`harness:source`), the web GUI at its URL (`app:web-surface`),
  the web UI's file cards and links (`ui:deliverable-file-references`),
  and `@` mentions as host paths (`context:file-reference`), the last
  registered in each agent's own scope, which a section of the preset's
  cannot shadow. The preset suppresses dsh's runtime context, the facts
  dsh sends the model before each step, all of them the host's, such as
  its file policy and its working directory, the session's on the host,
  where the web UI files the session: suppressed, dsh still sends the
  contexts it requires, of which a tau's session has the working
  directory's (`working-directory:current`) alone, so the preset registers
  its own of that name, empty, which shadows dsh's for the preset's
  sessions. It says once, in `tool:write`'s place, what write's and edit's
  sections each say, that a file is read before it is changed. It gives
  bash a description of its own, in place of dsh's, whose file sandbox,
  `$DSH_*` variables and spill files are the host's: a fresh shell in
  `/tau/workspace`, a command that runs until it ends, unless given
  `timeoutMs`, and long output written to a file. And it drops the `skill`
  tool for a tau without skills. The web UI's own sessions keep dsh's
  whole prompt.
- **A tau's session starts on `ctx.tauModel`'s model**
  (`preset/model.ts`), as every other session starts on dsh's default, and
  a person switches it in its chat box as any session's. dsh's session
  controller gives a request a session's own model: the one picked in its
  chat box, then its last request's, which its log keeps, then dsh's
  default, through two waterfalls, `system-prompt/assemble` and
  `agent/request`, with listeners it registers in the agent's scope before
  dsh mounts the preset. The preset's listeners are prepended, so they wrap
  the controller's, and take the default's place alone: before the
  session's first request, with no model picked. That request goes to the
  route, with its effort, or with none, the route's own, as dsh's
  default's effort is not the route's; or, without a route, to dsh's
  default, with the effort, if one is given; and the prompt names its
  model, as the persona's `{{model}}`. Every later request is the
  controller's, so a session keeps its model, through a change of
  `tau-model`, an archive or a restart of dsh, until a person
  switches it. The web UI's own sessions start on dsh's default.
- **Its tools are its preset's.** Each tool registered at the top, for
  every session, as by another bundle, works on the host, so the prompt plugin
  hides each from the preset's agents (`ctx.tools.restrict`, in the
  preset's scope), as each is registered, since dsh mounts the preset as
  it starts, maybe before another plugin registers its tool; and the
  preset presents the tools as they are, so a program the model writes
  runs in the box, with bash's `node`, not on the host, as PTC's
  `run_code` would under dsh's `DSH_TOOLS_MODE`. The web UI's Permissions
  selector changes nothing for a tau's session: its tools have no sandbox
  but its box.
- **tau's primers are no skills in a box.** Every session on the host has
  `TAU.md` and `TAU_DEV.md` as the skills `tau` and `tau-dev`
  (docs/dsh-tau/primers/index.md), which the prompt plugin shadows in the
  preset's layer of dsh's skill registry with skills of the same names the
  model cannot load, so a tau's session lists neither, and reads the files
  in its box.
- **The tau's skills** are dsh's: the preset mounts dsh's file-system skill
  provider with one root, `/tau/self/skills`, each skill a folder in it
  with a `SKILL.md`, and none of dsh's project, user or bundled roots, and
  dsh's `skill` tool, which lists them to the model and loads one, with
  its folder in the box as the base of the paths it names. The provider
  reads through the world, so from the session's box, and watches nothing,
  since its root is no host path. Its catalog is kept per agent, so each
  session sees its own tau's.
- **The working directory** of a tau's session is `/tau/workspace` in its
  box, where its `replace` files are, as the layout gave it. dsh runs
  a session's work in its workspace's folder, the project, a host path the
  box does not have; the runs' `boxPath` puts that folder, and any path in
  it, in the working directory instead, for every process and file call
  the world serves from the box.
- **A box gone** when the session is deleted still lets the session be
  forgotten.
- **The calls**, however they come, through the gateway or in this
  process, go through tau's `routes`, which checks each request as from
  a client the backend does not trust, and then to the backend for its
  caller, `backendFor(caller)`, so what a box sends is checked as what the
  host does. The host's are its users', each saying a token, as every
  call of the gateway's does (https://github.com/TauFleet/fleet/blob/main/docs/fleet-gateway/index.md#users); a box's caller is the box the gateway
  says, never what the box says, which the gateway's `tau` carries on to
  the runner.
- **Printing.** The backend prints what it does, the expanded prompt
  included, through its platform's `log` (docs/dsh-tau/index.md): on
  dsh's stderr, after `dsh-tau:`. dsh's logger shows no info.
- **dsh, through one interface.** The backend reaches dsh's sessions only
  through `Sessions` (`service.ts`), which `dsh/sessions.ts` implements
  with `ctx.sessionController` and `ctx.workspaceRegistry`, as the web
  client's own calls go, so the web UI follows the session live, and which
  reads how a session ended from its log as a run's result
  (`dsh/outcome.ts`), so the backend knows nothing of dsh's turns. The
  plugin follows the archived sessions (`dsh/archive.ts`) and the agents'
  turns (`dsh/turns.ts`) through dsh's events. Each imports only dsh's
  types; the plugin's config gives it the dsh home, as `dshHomePath()` in
  the patch.
- **Two plugins, in the order they need each other.** The spill store
  and the `tau` preset's box world need the runs, and the tau backend needs
  them and dsh's session controller too. So the runs are a plugin of their
  own, which needs only the gateway, and the tau backend comes last:

  ```
  gateway  ←  tau-runs  ←  tau-world-spill, the tau preset's box-fs and box-subprocess
                  ↑
             tau-backend  →  session controller
  ```

## Not yet

- A TAU, a call and a result are kept whole, however large, in the
  session's folder.
- A bash command in a box has no timeout of its own: one that waits for
  input, or serves, holds the run until it is cancelled, through dsh. A
  later design of limits may bound it.
- A run has one result, the one its box packed when the run ended; what a
  person asks the run's session in the web UI later is not collected
  again, though tau's protocol lets a later result have the next number.
- A call whose connection is lost, as when dsh restarts, fails; the
  host's `tau finish` asks again when run again. While dsh is down, its
  runner is not registered, so the gateway's `tau` refuses a run of a TAU,
  and a call on a run of `dsh-tau/<session>` finds no run.
- A run's end releases the runs it started here, and no other backend's:
  a run of another backend's agent that a box started and did not finish
  is that backend's to keep until it is released.
- A box left by a dsh that died while it set up a run stays. `fleet box
  list` shows it, its labels naming its session, and `fleet box rm`
  removes it.
- A released run is no caller's during its archive grace: the `fleet` and
  `tau` commands list it no more, and only its session, in the web UI,
  leads to it. A box terminal no tab closes keeps it from being reaped
  until dsh-tau unloads.
- fleet's gateway must be running before dsh-tau loads: its client
  connects at once, and dsh-tau does not start the gateway.
- A call waiting for a lane shows nothing of it: its session looks as if
  its model were slow to answer.
- A run cannot name a model of its own: each tau's session starts on
  `tau-model`'s.
- The `tau` preset is in the web UI's list of presets, and its settings'
  default, since dsh has no hidden preset; a session given it fails each
  step.
- dsh-tau depends on dsh-base's row id `spill-local`, whose module its
  spill store mounts in its place; a profile that provides `spillStore`
  under another row has two providers of it.

## Built on

- fleet's gateway (https://github.com/TauFleet/fleet/blob/main/docs/fleet-gateway/index.md), through `@sleepymug/fleet`
  (https://github.com/TauFleet/fleet/blob/main/docs/fleet/index.md): `create`, `serviceList`, with each service's `kind`, `serve` and
  `callerOf`, and of each `FleetBox`, `api`, `info`, `watch`, `start`,
  `stop`, `remove`, `put` and `get`,
  with `reasonOf`; the box API's `Spawn` and `Stat`;
  `@sleepymug/fleet-protocol`'s box API, failures, layout and services'
  kinds; and
  `@sleepymug/fleet-protocol/pack`'s trees, for what is put in a box and got from
  it.
- dsh's `domain/changed` (`@deepseek-ai/dsh-storage-domain`), for the
  archived sessions; `agent/pre-step`, `@deepseek-ai/dsh-llm`'s
  `createUserMessage` and `@deepseek-ai/dsh-session-projection`, for the
  notice.
- `@deepseek-ai/dsh-llm`'s `llm/stream` waterfall, which every model call
  goes through, for the lanes.
- `@sleepymug/arun`: `checkOutputs`, `checkReport` and `kindAt`, and the
  protocol's types; `@sleepymug/arun/wire-tar`'s `decodeCall`,
  `unpackCall`, `decodeResult` and `packResult`; and
  `@sleepymug/arun/rpc`'s `Agents`, `Runs` and `descriptors`.
- `@sleepymug/tau`: the runner helpers, `@sleepymug/tau/runner`
  (`admitTau`, `place`, `initDecision`); `@sleepymug/tau/format`'s
  `unpackTau`, and a TAU's `expand`; and `@sleepymug/tau/rpc`'s `routes`,
  `Taus` and `descriptors`.
- `@connectrpc/connect`, for the service's failures, and
  `@bufbuild/protobuf`, for the box API's requests.
- dsh's session controller, workspace registry and agents
  (`@deepseek-ai/dsh-api-session-controller`, `@deepseek-ai/dsh-workspace`,
  `@deepseek-ai/dsh-agent`), and `@deepseek-ai/dsh-permission-presets`,
  for a session's full access.
- dsh's `agent/request` (`@deepseek-ai/dsh-agent`),
  `system-prompt/assemble` (`@deepseek-ai/dsh-system-prompt`), a session's
  request header (`@deepseek-ai/dsh-session`) and the session controller's
  `modelSelection` projection for the model a session starts on, and
  `@deepseek-ai/schemastery` for its volatile config.
- `@deepseek-ai/dsh-agent-preset`, `dsh-agent-tool-presentation`,
  `dsh-bash-local`, `dsh-tool-bash`, `dsh-tool-fs`, `dsh-skill-filesystem`
  and `dsh-tool-skill` for the `tau` preset, and `@deepseek-ai/dsh-tools`
  for hiding the host's tools.

## How it runs

fleet's gateway runs on its own, `fleet-gateway` (https://github.com/TauFleet/fleet/blob/main/docs/fleet-gateway/index.md#the-command),
its first admin and the client config dsh-tau reaches it with made once by
`fleet-gateway init`.
dsh's `web` profile lists dsh-tau after dsh's base and web bundles, in
`$DSH_HOME/profiles/web/package.json`:

```json
{
  "dependencies": { "@sleepymug/dsh-tau": "link:<checkout>/packages/dsh-tau" },
  "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@sleepymug/dsh-tau"] } }
}
```

`pnpm exec dsh plugin --profile web add link:<checkout>/packages/dsh-tau`
makes it so, the profile made from dsh's web template if it was not
there. The web UI's sessions stay as dsh has them, with tau's primers added.
docs/install.md installs it all from npm instead.

After `pnpm build`, with `fleet-gateway` running,
`pnpm exec dsh web`, with the dsh the repository pins, starts the backend
with the web host, and the host's `tau --adaptor fleet` talks to it through
the gateway, at its address, as tau's config file says (docs/install.md). On dsh's stderr:

```
dsh-tau: created session-4a65… in box-1c2d…, with the prompt:
Read /tau/in/notes.md, and add what it says to the pages in /tau/workspace/site it concerns, in a
terse style. Then write what you changed to /tau/out/report.md.
dsh-tau: started session-4a65… in /home/me/notes, and gave it its prompt
dsh-tau: session-4a65… ended
dsh-tau: released session-4a65…, whose session the reaper archives after its archive grace
dsh-tau: reaped session-4a65…: archived its session, removed its box box-1c2d…, and forgot the run
```
