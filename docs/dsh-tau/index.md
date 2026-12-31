# dsh-tau

Agents run as dsh sessions in boxes of fleet's gateway
(https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/index.md), served
as tau backends: dsh-tau's dsh bundle keeps the runs, each a dsh session and a
box of its own, and their lifecycle (docs/dsh-tau/runs.md); serves the agents of
each harness built on it as the harness's fleet service, each call as its
caller's (docs/dsh-tau/backend.md); has the world a run's session's tools work
in, its box, which a harness's agent preset includes, and the preset's plugins
that make a dsh session a run's (docs/dsh-tau/world.md, docs/dsh-tau/preset.md);
has the route `fleet` of dsh's LLM layer, the gateway's models, which any
session may be on (docs/dsh-tau/models.md); and the box terminal, a shell in
a run's box from the web UI (docs/dsh-tau/shell.md), and the web client's tab
for it (docs/dsh-tau/client.md). Nothing of dsh-tau's runs in a box: a harness lays
out a run's box, and dsh-tau gets back what the run gave, from the host,
through the box API. This page is how its parts are put together, and what a
harness gives it; each part's page is what it does.

dsh-tau is one of the gateway's clients, and the fleet server of each
harness's service, a tau backend, which the gateway's own `tau` carries calls
to: it knows boxes by the gateway's ids, and the gateway knows
nothing of dsh. It knows nothing of what a harness's agents are: TAFs, and
running them, are dsh-taf's (docs/dsh-taf/index.md), a harness on dsh-tau.

## Harnesses

A harness (`@sleepymug/dsh-tau/harness`'s `Harness`) is a dsh plugin of its
own bundle's, listed after dsh-tau's, which hands dsh-tau what it runs with
`ctx.tauBackend.serve(harness)`; dsh-tau registers its service with the
gateway, and settles once it is registered, or is refused, as `NAME_TAKEN`
while another serves the name. So a user's service is one dsh's at a time: a
second dsh of the same user's serving the same harness fails to load its
harness's backend, and one is stopped before another starts, as a container
beside a dsh on the host. A harness gives:

| Field | What it is |
|---|---|
| `service` | Its fleet service: fleet's `ServiceDefinition` (https://github.com/TauFleet/fleet/blob/dev/docs/fleet/index.md), its name and description, a tau backend, which the gateway's `tau` knows by the service's name, and its runs' ids as `<name>/<id>`. Its routes serve tau's `Agents` and `Runs`, with tau's schema, unless it has `routes` of its own, which it makes of the backend dsh-tau gives for each call, `routes(backendOf)`, with its `schema` and `services`, as dsh-taf does for its own RPCs beside tau's. |
| `grant` | The caps each run's box is granted beside its defaults as a box made for its maker (https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/caps.md), each its maker's: a service's `call` brings its client, as `<name>:call` for the harness's own service, or `fleet:call` for runs that drive boxes of their own and call models. A run's plan may ask for more, its box's `grant`, as dsh-taf's do for a TAF that asks for `fleet`. |
| `preset` | The dsh agent preset of its runs' sessions, which its bundle declares (docs/dsh-tau/preset.md). |
| `resetNotice` | What a run's model is told once its box was set up again. |
| `startModel()` | The model a run's session starts on; dsh's default without it. A harness's start model row gives it (docs/dsh-tau/preset.md#a-harnesss-start-model). |
| `agents(caller)`, `describe(name, caller)` | Its agents, as tau describes an agent, `describe` refusing a name it has not as `not_found`. |
| `admit(call, start, folder, signal, caller)` | A call of its agent by name, as tau's `Runs.Submit` brings it from `caller`, admitted into the run's plan, before any box is made: the agent's working directory in the box, each file of the call with its place there and what the agent's description says it is, the session's first message, whether `init` runs first, and what the box is made with, its image, its environment, and the caps it is granted beside the harness's `grant`, such as `fleet:call`; and the harness's own part, JSON, which dsh-tau keeps with the run and gives back. It keeps what it needs of the run in the run's folder. Its `ConnectError` fails the submit as it is; any other, as `invalid_argument`. |
| `furnish(run, box)` | Lay the started box out for the run from its plan, the same each time: as the run begins, and each time its box is set up again, after it was gone. |
| `collect(run, box, into)` | What a run gives back once it ended, got from its box into a folder of the host's: where each `out` and `replace` file's output is there. dsh-tau checks them, as tau asks: those of a run that succeeded fail it if they do not fit, and a run that failed gives back those that fit; and packs the result. Without it, each output is what is at its file's place, as `fetchOutputs` gets it. |
| `init(run, box)` | For a run whose plan says so, before the prompt, in its box, which it occupies: what comes next, the run done without its agent, its text given, or the session given a prompt. A run released meanwhile, or a dsh that stops, aborts its signal. |

dsh-tau gives back, for each caller, as each call's context says it
(docs/dsh-tau/backend.md), a `HarnessBackend`: tau's `Backend`, its agents the
harness's, its runs those of the harness's the caller reaches; `start(start,
admit)`, a run whose admission the harness makes itself, as an RPC of its own
brings a call, which goes through the same run's life as `submit`'s, as
dsh-taf's `taf.v1.Tafs.Submit`, a TAF by value, does; and `caps`, the caps of
the harness's service the caller holds, `holds(cap)`, and those the harness
makes for it, `create(cap)`, granted to the caller's line, and `destroy(cap)`,
of the classes its `service`'s `caps` declares, beside dsh-tau's own `run`: a
singular one held or not, as dsh-taf's `register` is, and an instance,
`<class>/<param>`, made and destroyed too. A caller (`Caller`) is who calls
and the caps it holds of the harness's service; a run keeps who submitted it
alone (`CallerId`), a run's caller with the box it called from.

`@sleepymug/dsh-tau/files` has what most harnesses do with a run's files:
`admitFiles`, a call checked against its agent, as tau's backend helpers
check it, its files laid out in the run's folder where the harness places each
in the box, a place in another's too, its args expanded with the places, and
each file with what its agent says it is and its place, as a run's plan has
it; and `fetchOutputs`, each output what is at its place in the box, less what the
harness leaves out, and its symlinks repaired, if it asks: one to an absolute
path in the output made relative, and one that leads to nothing in it left
out, as tools leave some that tau refuses. A file the call gives as a
reference, a volume, is dsh-tau's to mount at the place the harness gives it
(docs/dsh-tau/runs.md): neither has anything to do for it, but a file placed in
it is left in the volume.

A harness's preset's plugins reach a run's harness through
`ctx.tauRuns.harnessOf(session)`, and its own part of the run's plan through
`ctx.tauRuns.entry(session)`'s `harness`.

## Design

- **Parts are given what they use.** A class takes what it builds on in
  its constructor, as one object of named dependencies, such as
  `new Runs({ registry, fleet, platform, boxesProject })`, and reaches nothing
  else: no other service of dsh's context, and nothing of the process but
  through its `Platform`. A test gives each its own.
- **Each is given an interface.** A part is typed by what it uses of
  another, not by its class: the runs are, on dsh's context, the backend's
  `RunLifecycle` and the box world's and presets' `RunBoxes`
  (`runs/ports.ts`); the backend reaches dsh's sessions through its
  `Sessions`; and the runs reach fleet's gateway through their `FleetPort`,
  its boxes as the fleet SDK's `FleetBox` is, and its caps, created and
  destroyed (`runs/fleet.ts` gives one of the client's). A test gives a fake of it, `FakeFleet` of
  `@sleepymug/dsh-tau/testing`, whose boxes are folders, each serving the box
  API in the test's own process, or a gateway in the test's own process, its
  boxes Docker's.
- **The platform** (`platform.ts`) is what the runs, the backend and a
  harness take of the process: `log`, where they say what they do, `now`,
  `newId` and `after`, a timer that keeps nothing alive. `systemPlatform(name)`
  is the process's own, which logs on dsh's stderr after `<name>:`, `dsh-tau:`
  by default, since dsh's logger shows no info.
- **dsh is reached at the edges.** The runs and the backend (`runs/`,
  `backend/`) import nothing of dsh's, but cordis's `Context`, in the plugins
  that put them together. What speaks dsh is in its own folders: `dsh/`, the
  adapters that give the backend dsh's sessions, archive and agents' turns;
  `world/`, the file system and subprocess runtime a run's session's tools work
  through, in its box, and the spill store; `preset/`, the plugins a harness's
  agent preset mounts; `models/`, the route `fleet`, dsh's LLM adapter over
  the gateway's models, with pi-ai's pi-messages client; `shell/`, the box
  terminal's shells and their routes on dsh's web connection; and `client/`, the web client's tab, which runs in the
  browser and reaches dsh, and nothing of dsh-tau's host half, through the web
  client's services.
- **The gateway is reached through its client.** `tau-runs` connects one
  client, `ctx.fleet`, on the gateway's clients' socket, which every watch of a
  box, and each harness's service's tunnel, are held on; the client makes its
  connection again when the gateway loses it, and takes them back
  (https://github.com/TauFleet/fleet/blob/dev/docs/fleet/index.md).
- **The plugins put the parts together.** Each dsh plugin checks its config,
  builds its parts on the services it injects, and provides them;
  `services.ts` declares every service dsh-tau provides on dsh's context,
  `ctx.fleet`, `ctx.tauRuns` and `ctx.tauBackend`, which a plugin that uses
  one declares with `import type {} from '@sleepymug/dsh-tau/services'`. A name
  says whose a thing is: `fleet` names only what is fleet's, its gateway's
  client, `ctx.fleet`, and the route `fleet` of the gateway's models;
  dsh-tau's rows are `tau-runs`, `tau-spill`, `tau-backend`,
  `tau-models`, `tau-shell` and `dsh-tau`, the package's own, and the
  modules a preset mounts are named for the box.
- **Two plugins, in the order they need each other.** The spill store, the
  route `fleet` and a preset's box world need the runs, and the backend needs
  them and dsh's session controller too. So the runs are a plugin of their
  own, which needs only the gateway, and the backend comes after:

  ```
  gateway  ←  tau-runs  ←  tau-spill, tau-models, a preset's box-fs and box-subprocess
                  ↑
             tau-backend  →  session controller
                  ↑
             each harness's plugin
  ```

- **One dsh home.** A plugin's config names the dsh home, and `paths.ts`
  gives every place in it: dsh-tau's own folder, `tau/`; the registry of the
  runs, with each run's folder, `tau/runs/`; the id every harness's service
  is served with, `tau/service-id`; and the folder of the runs of
  boxes that are no run's, `tau/boxes/`.
- **A home's services are its own.** Each harness's service is served with the
  home's id (`service-id.ts`), made as the runs first load and kept beside
  them, so the caps of its runs, and of what its harnesses keep, are that
  home's: a dsh of another home serving the same harness by the same name has
  none of them
  (https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/caps.md).
- **Shared helpers** are in `util/`: `Queue` and `KeyedQueue`, which run
  operations one after another, for each key, such as a session; `abortable`,
  which stops waiting for a promise when a signal aborts; `messageOf`, what a
  thrown value says; and `streamOf` and `Pushed`, a call's requests as a
  stream, known at once or pushed while the call lasts.
- **Testing a harness** is `@sleepymug/dsh-tau/testing`'s: `testBackend`, the
  runs and their service on a fake gateway and fake sessions, which serves a
  harness as `ctx.tauBackend` would, without the gateway, or gives its
  service's definition for a test's own gateway to serve; `FakeFleet`,
  `FakeSessions`, `manualPlatform`, a platform whose time the test moves, and
  `fleetOf`, the runs' port over a fleet SDK client; `servedHarness`, a
  harness served there, its service's calls made by caller, and what a test
  does with a run as a caller does, `deliveries`, where each run's caller has
  its outputs, `deliver`, `finish`, which also checks that the run's status
  and the service's list agree with how it ended, `listed`, `resultOf` and
  `entryOf`, a run's registry entry, with `HOST`, a host's client as the
  caller, each caller a `CallerId`. Each caller holds, as a call is made, the
  caps the gateway keeps for it, as the runs created them, which `FakeFleet`
  keeps (`fleet.kept`), as a gateway keeps them as dsh restarts, so a test
  that opens the runs again does so on the same `FakeFleet`; the backend
  follows those of any other gateway (`TestBackend.callerOf`, `capsOf`).
  `@sleepymug/dsh-tau/testing/gateway` has a real gateway in the
  test's process, `realFleet`, its boxes Docker's, of `IMAGE`, its user
  `ADMIN`, `HOST`'s, and `absent`, why a test skips without the image; only a
  test that imports it needs `@sleepymug/fleet-gateway`, an optional peer of
  dsh-tau's.

## Provides

Beside each part's own modules:

- `@sleepymug/dsh-tau/harness`, the harness's interface, and what dsh-tau
  gives back;
- `@sleepymug/dsh-tau/files`, a run's files, the way in and the way out;
- `@sleepymug/dsh-tau/services`, the services' declarations;
- `@sleepymug/dsh-tau/paths`, `tauPaths(dshHome, plugin)`, the places in a
  dsh home, which fails, naming the plugin, for a home that is not an
  absolute path;
- `@sleepymug/dsh-tau/platform`, the platform;
- `@sleepymug/dsh-tau/start-model`, what a harness's start model row is made
  of (docs/dsh-tau/preset.md#a-harnesss-start-model);
- `@sleepymug/dsh-tau/testing`, what a harness's tests stand in for dsh and
  the gateway with, and `@sleepymug/dsh-tau/testing/gateway`, a real gateway
  for them.

## Built on

- fleet's gateway, `fleet-gateway`, which must be running
  (https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/index.md),
  reached as a user, with the token of fleet's client config, which
  `fleet-gateway init` writes, or `$FLEET_TOKEN`, through `@sleepymug/fleet`;
  the box API's and the gateway API's types,
  `@sleepymug/fleet-protocol`; and its pack's trees,
  `@sleepymug/fleet-protocol/pack`.
- `@sleepymug/tau`'s core, for tau's protocol, `@sleepymug/tau/api`, its
  routes, `Backend`, `Agents` and `Runs`, with `isTauBackend`, which says
  which services are tau backends, `@sleepymug/tau/rpc`
  (https://github.com/TauFleet/tau/blob/dev/docs/spec/rpc.md); the gateway's own service's name,
  `FLEET_TAU_SERVICE`, `@sleepymug/tau/fleet`; and its archives,
  `@sleepymug/tau/wire-tar`.
- `@connectrpc/connect` and `@bufbuild/protobuf`, for the box API's calls
  and the services'.
- pi-ai, `@earendil-works/pi-ai`, for the route `fleet`'s calls of the
  gateway's models, within its major version, `^1.10.0`, as the gateway
  takes it: the models are the gateway's, and dsh-tau uses pi-ai's wire and
  what it says of a model the gateway describes.

## How it runs

dsh's `web` profile lists dsh-tau after dsh's base and web bundles, and the
harnesses built on it after it, in `$DSH_HOME/profiles/web/package.json`, as
deploying a harness has it (docs/deploy.md):

```json
{
  "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@sleepymug/dsh-tau", "@sleepymug/dsh-taf"] } }
}
```

dsh has no dependencies between bundles, so it is the profile that lists
dsh-tau's bundle, and before each harness's: a harness's bundle in a profile
without dsh-tau's waits for `ctx.tauBackend`, which nothing provides, and says
nothing.
