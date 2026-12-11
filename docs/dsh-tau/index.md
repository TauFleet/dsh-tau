# dsh-tau

The tau backend on dsh: its dsh bundle runs each run of a TAU as a dsh
session in a box of its own, which fleet's gateway keeps
(https://github.com/TauFleet/fleet/blob/main/docs/fleet-gateway/index.md). It has the tau backend and the runs of TAUs with
their boxes (docs/dsh-tau/tau/index.md), served through the gateway as
dsh-tau's service, a TAU runner, which the gateway's own service `tau`,
whose package, tau, puts the `tau` command in every box, carries runs of
TAUs to; the world a tau's session's tools work in, its box
(docs/dsh-tau/world/index.md); the box terminal, a shell in a tau's box
from the web UI (docs/dsh-tau/shell/index.md); tau's primers, every
session's skills, and its prompt's section on running TAUs with the `tau`
command (docs/dsh-tau/primers/index.md); and the web client's tau model and tau
lanes pages (docs/dsh-tau/client/index.md). Nothing of dsh-tau's runs in a box: it
lays out a run's box, and gets back what the run gave, from the host,
through the box API. This page is how its parts are put together; each
part's page is what it does.

dsh-tau is one of the gateway's clients, and the fleet server of one of
its services, a TAU runner: it knows boxes by the gateway's ids and labels,
and the gateway knows nothing of dsh, and of agents, only arun's API and
tau's format.

## Design

- **Parts are given what they use.** A class takes what it builds on in
  its constructor, as one object of named dependencies, such as
  `new TauRuns({ registry, fleet, platform })`, and reaches nothing else:
  no other service of dsh's context, and nothing of the process but
  through its `Platform`. A test gives each its own.
- **Each is given an interface.** A part is typed by what it uses of
  another, not by its class: the runs of taus are, on dsh's context, the
  backend's `RunLifecycle` and the world's `TauBoxes` (`tau/ports.ts`); the
  backend reaches dsh's sessions through its `Sessions`; and the runs
  reach fleet's gateway through its `FleetPort`, its boxes as
  the fleet SDK's `FleetBox` is (`tau/fleet.ts` gives one of the client's).
  A test gives a fake of it, such as `tau/fake-fleet.test.util.ts`, whose
  boxes are folders, each serving the box API in the test's own process,
  or a gateway in the test's own process, its boxes Docker's.
- **The platform** (`platform.ts`) is what the runs and the backend take
  of the process: `log`, where they say what they do, `now`, `newId` and
  `after`, a timer that keeps nothing alive. `systemPlatform()` is the
  process's own, which logs on dsh's stderr after `dsh-tau:`, since dsh's
  logger shows no info.
- **dsh is reached at the edges.** The tau backend and the runs (`tau/`)
  import nothing of dsh's, but cordis's `Context`, in the plugins that put
  them together. What speaks dsh is in its own folders: `dsh/`, the
  adapters that give the backend dsh's sessions, archive and agents'
  turns; `world/`, the file system and subprocess runtime a tau's
  session's tools work through, in its box, and the spill store;
  `shell/`, the box terminal's shells and their routes on dsh's web
  connection; `preset/`, the plugins of the `tau` agent
  preset, its system prompt, its box's reset notice and its model;
  `primers/`, tau's primers as skills, and the prompt's section on running
  TAUs; and `client/`, the web client's pages, which run in
  the browser and reach dsh, and nothing of dsh-tau's host half, through
  the web client's services.
- **The gateway is reached through its client.** `tau-runs`
  connects one client, `ctx.fleet`, on the gateway's clients' socket,
  which every watch of a run's box, and dsh-tau's service's tunnel, are held
  on; the client makes its connection again when the gateway loses it, and
  takes them back (https://github.com/TauFleet/fleet/blob/main/docs/fleet/index.md).
- **The plugins put the parts together.** Each dsh plugin checks its
  config, builds its parts on the services it injects, and provides them;
  `services.ts` declares every service dsh-tau provides on dsh's context,
  `ctx.fleet`, `ctx.tauRuns` and `ctx.tauModel`, which
  a plugin that uses one declares with `import type {} from
  '@sleepymug/dsh-tau/services'`. A name says whose a thing is: `fleet`
  names only what is fleet's, its gateway's client, `ctx.fleet`; dsh-tau's own are named for tau, or for
  the kind of row dsh names them by, as the ids a profile's patch names
  the rows by are: `tau-runs`, `tau-backend`, the world's `box-fs` and
  the others, `tau-shell`, `tau-primers`, `preset-tau`, and `dsh-tau`, the package's
  own row.
- **One dsh home.** A plugin's config names the dsh home, and `paths.ts`
  gives every place in it: dsh-tau's own folder, `tau/`; and the registry
  of the runs, `tau/runs/`.
- **What a tau's agent reads** is in five places, each the one home of
  what its owner says, and all reached from the system prompt, the root,
  which is dsh-tau's, the one part that knows tau, fleet and the services
  alike; a link points down, from dsh-tau to tau and fleet, from fleet to a
  service, never up, but for tau's own hook, that a backend adds its part to
  the primers it gives (https://github.com/TauFleet/tau/blob/main/docs/spec/metadata.md). What goes where is
  what the agent needs how often:

  | Place | What it says | Whose |
  |---|---|---|
  | The system prompt (`preset/prompt.ts`) | What every turn needs: the agent's role, its container, as every box has it, its working directory and `/tau/self`, how its run ends and what its caller gets, this run's files; and when to read each place below | dsh-tau's, the backend's |
  | The tau's prompt, the first message | The task, and what the TAU relies on; no part writes into it but its placeholders' expansion. What happens on the way, init falling back or the box set up again, is said after it, in the backend's words | The tau's author's |
  | `/tau/TAU.md`, `/tau/TAU_DEV.md` (`primers/`, `src/primers/primers.ts`) | What a TAU, a call and a run are, and how to make one; then what dsh-tau adds to the format, its `backends` entry | tau's, then dsh-tau's addition |
  | `/fleet/README.md` | What the box runs, its image, and what it has beside what every box has, as the image's operator describes it; what the box's services are, and how a program reaches them | fleet's, the gateway's |
  | Each service's part of the README | What the service does, its commands and its client; the gateway's `tau`'s says how to run TAUs from the box, and points to TAU.md, in its package, for what a call is | The service's |

  So a fact is said once, by whoever keeps it true: the prompt says only what
  holds of every box, Node.js and bash, never an image's tools, which the
  README says from the image's record; what a run
  promises is TAU.md's, which the prompt puts as what the agent does; and a
  service's part is the service's own, which the gateway shows as it is.
  The same primers, the same text, are the host sessions' skills
  (docs/dsh-tau/primers/index.md).
- **Shared helpers** are in `util/`: `Queue` and `KeyedQueue`, which run
  operations one after another, for each key, such as a session;
  `abortable`, which stops waiting for a promise when a signal aborts;
  `messageOf`, what a thrown value says; `spool`, bytes
  written to a file as they are read; and `streamOf` and `Pushed`, a
  call's requests as a stream, known at once or pushed while the call
  lasts. A test's platform is
  `manualPlatform()` (`platform.test.util.ts`), whose time moves, and
  timers run, as the test advances it.

## Provides

Beside each part's own modules:

- `@sleepymug/dsh-tau/services`, the services' declarations;
- `@sleepymug/dsh-tau/paths`, `tauPaths(dshHome, plugin)`, the places in
  a dsh home, which fails, naming the plugin, for a home that is not an
  absolute path.

## Built on

- fleet's gateway, `fleet-gateway`, which must be running (https://github.com/TauFleet/fleet/blob/main/docs/fleet-gateway/index.md),
  reached as a user, with the token of fleet's client config, which
  `fleet-gateway init` writes, or `$FLEET_TOKEN`, through `@sleepymug/fleet`, the box API's and the gateway API's
  types, `@sleepymug/fleet-protocol`, and fleet-protocol's pack's trees,
  `@sleepymug/fleet-protocol/pack`.
- `@sleepymug/arun`, for arun's protocol, its backend's checks, its
  archives and its services, `arun.v1.Agents` and `arun.v1.Runs`; and
  `@sleepymug/tau`, for its runner helpers, its format and its service,
  `tau.v1.Taus`.
- `@connectrpc/connect` and `@bufbuild/protobuf`, for the box API's calls
  and dsh-tau's service's.
