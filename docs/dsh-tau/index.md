# dsh-tau

The TAU runner on dsh-arun (https://github.com/TauFleet/dsh-arun/blob/dev/docs/dsh-arun/index.md):
its dsh bundle is a harness of dsh-arun's, which runs each run of a TAU as a
dsh session in a box of its own, which fleet's gateway keeps
(https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/index.md). It
has the TAU runner, served as fleet's service `tau`, whose package, tau, puts
the `tau` command in every run's box, with the TAUs registered with it as its
agents, and the layout of a TAU's run's box (docs/dsh-tau/tau/index.md); tau's
primers, every session's skills, and its prompt's section on running TAUs with
the `tau` command (docs/dsh-tau/primers/index.md); and the web client's tau
model page (docs/dsh-tau/client/index.md). This page is how its parts are put
together; each part's page is what it does.

dsh-tau is a harness: what it gives dsh-arun is a TAU's, its agents, how a call
of one is admitted and laid out, its init and its preset; the runs, their
boxes, their sessions, who calls, and the box world are dsh-arun's. The gateway
knows nothing of dsh, and of agents only arun's API: its own service, `arun`,
carries calls of dsh-tau's agents, and every run's life, to dsh-tau's `tau`,
an arun backend, as to any other.

## Design

- **On dsh-arun, through its harness interface.** The TAU runner
  (`tau/harness.ts`) is a `Harness` of `@sleepymug/dsh-arun/harness`, which
  `tau-backend` hands `ctx.arunBackend`; it imports nothing of dsh-arun's but
  that interface, its platform and its services' declarations, and, in its
  tests, `@sleepymug/dsh-arun/testing`.
- **TAUs by tau's runner helpers.** A run's TAU and call are admitted, placed
  and expanded with `@sleepymug/tau`'s format and runner helpers
  (https://github.com/TauFleet/tau/blob/dev/docs/spec/runner.md), on arun's
  archives; its init's exit is read with tau's `initDecision`.
- **The plugins put the parts together.** `services.ts` declares the service
  dsh-tau provides on dsh's context, `ctx.tauModel`, which a plugin that uses
  it declares with `import type {} from '@sleepymug/dsh-tau/services'`. A name
  says whose a thing is: dsh-tau's rows are named for tau, `tau-model`,
  `tau-backend`, `tau-primers`, `preset-tau`, and `dsh-tau`, the package's own
  row; the `tau` preset's plugins of dsh-arun's are named for the box.
- **One dsh home.** A plugin's config names the dsh home, and `paths.ts`
  gives every place of dsh-tau's in it: its own folder, `tau/`, and the TAUs
  registered, `tau/taus/`. The runs are dsh-arun's, in its places.
- **What a TAU's agent reads** is in five places, each the one home of what
  its owner says, and all reached from the system prompt, the root, which is
  dsh-arun's and dsh-tau's; a link points down, from dsh-tau to tau and fleet,
  from fleet to a service, never up, but for tau's own hook, that a backend
  adds its part to the primers it gives
  (https://github.com/TauFleet/tau/blob/dev/docs/spec/metadata.md). What goes
  where is what the agent needs how often:

  | Place | What it says | Whose |
  |---|---|---|
  | The system prompt | What every turn needs: the agent's role, in the `tau` preset's persona; its container, as every box has it, how its run ends and what its caller gets, its working directory and this run's files, in dsh-arun's sections (https://github.com/TauFleet/dsh-arun/blob/dev/docs/dsh-arun/preset.md); `/tau/self`, and when to read each place below, in `preset/prompt.ts`'s | dsh-arun's, then dsh-tau's |
  | The tau's prompt, the first message | The task, and what the TAU relies on; no part writes into it but its placeholders' expansion. What happens on the way, init falling back, is said after it, and a box set up again before the next step, in the runner's words | The tau's author's |
  | `/tau/TAU.md`, `/tau/TAU_DEV.md` (`primers/`, `src/primers/primers.ts`) | What a TAU, a call and a run are, and how to make one; then what dsh-tau adds to the format, its `backends` entry | tau's, then dsh-tau's addition |
  | `/fleet/README.md` | What the box runs, its image, and what it has beside what every box has, as the image's operator describes it; what the box's services are, and how a program reaches them | fleet's, the gateway's |
  | Each service's part of the README | What the service does, its commands and its client; `tau`'s, dsh-tau's, says how to run TAUs from the box, and points to TAU.md, in its package, for what a call is | The service's |

  So a fact is said once, by whoever keeps it true. The same primers, the same
  text, are the host sessions' skills (docs/dsh-tau/primers/index.md).

## Provides

Beside each part's own modules:

- `@sleepymug/dsh-tau/services`, the services' declarations;
- `@sleepymug/dsh-tau/paths`, `tauPaths(dshHome, plugin)`, the places in a
  dsh home, which fails, naming the plugin, for a home that is not an
  absolute path.

## Built on

- dsh-arun, `@sleepymug/dsh-arun`, whose bundle the profile lists before
  dsh-tau's (docs/install.md): its harness interface, its services, its
  platform, and its box world's and presets' modules, which the `tau` preset
  mounts.
- `@sleepymug/tau`, for its format, its runner helpers, its routes and its
  services, `tau.v1.Taus` and `tau.v1.Registry`, and as its service's package,
  the client of every box made with `tau`.
- `@sleepymug/arun`, for arun's protocol, its archives and its services,
  `arun.v1.Agents` and `arun.v1.Runs`.
- `@sleepymug/fleet-protocol`, for the box API's `Spawn`, the boxes' layout,
  and its pack's trees, for what is put in a box.
