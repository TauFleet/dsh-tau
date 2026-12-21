# dsh-taf

The TAF runner on dsh-tau (docs/dsh-tau/index.md):
its dsh bundle is a harness of dsh-tau's, which runs each run of a TAF as a
dsh session in a box of its own, which fleet's gateway keeps
(https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/index.md). It
has the TAF runner, served as fleet's service `taf`, whose client is tau's,
the `tau` command, which the gateway's own `tau` puts in every run's box,
with the TAFs registered with it as its agents, and the layout of a TAF's run's box (docs/dsh-taf/taf/index.md); tau's
primers, every session's skills, and its prompt's section on running TAFs with
the `tau` command (docs/dsh-taf/primers/index.md); and the web client's TAF
model page (docs/dsh-taf/client/index.md). This page is how its parts are put
together; each part's page is what it does.

dsh-taf is a harness: what it gives dsh-tau is what is particular to TAFs,
its agents, how a call of one is admitted and laid out, its init and its
preset; the runs, their
boxes, their sessions, who calls, and the box world are dsh-tau's. The gateway
knows nothing of dsh, and of agents only tau's API: its own service, `tau`,
carries calls of dsh-taf's agents, and every run's life, to dsh-taf's `taf`,
a tau backend, as to any other.

## Design

- **On dsh-tau, through its harness interface.** The TAF runner
  (`taf/harness.ts`) is a `Harness` of `@sleepymug/dsh-tau/harness`, which
  `taf-backend` hands `ctx.tauBackend`; it imports nothing of dsh-tau's but
  that interface, `placedFiles` of its files, its platform, its start model
  and its services' declarations, and, in its tests, `@sleepymug/dsh-tau/testing` and
  `@sleepymug/dsh-tau/testing/gateway`.
- **TAFs by tau's runner helpers.** A run's TAF and call are admitted, placed
  and expanded with tau's TAF and runner helpers, `@sleepymug/tau/taf` and
  `@sleepymug/tau/taf/runner`
  (https://github.com/TauFleet/tau/blob/dev/docs/taf/runner.md), on tau's
  archives; its init's exit is read with tau's `initDecision`.
- **The plugins put the parts together.** `services.ts` declares the service
  dsh-taf provides on dsh's context, `ctx.tafModel`, which a plugin that uses
  it declares with `import type {} from '@sleepymug/dsh-taf/services'`. A name
  says whose a thing is: dsh-taf's rows are named for taf, `taf-model`,
  `taf-backend`, `taf-primers`, `preset-taf`, and, in the `taf` preset,
  `taf-prompt`, and `dsh-taf`, the package's own row; the `taf` preset's
  plugins of dsh-tau's are named for the box, and in its `box` group dsh's
  `tool-skill`, as dsh-taf mounts it, `taf-tool-skill`, keeps its row's name,
  `tool-skill`.
- **One dsh home.** A plugin's config names the dsh home, and `paths.ts`
  gives every place of dsh-taf's in it: its own folder, `taf/`, and the TAFs
  registered, `taf/tafs/`. The runs are dsh-tau's, in its places.
- **What a TAF's agent reads** is in five places, each the one home of what
  its owner says, and all reached from the system prompt, the root, which is
  dsh-tau's and dsh-taf's; a link points down, from dsh-taf to tau and fleet,
  from fleet to a service, never up, but for tau's own hook, that a backend
  adds its part to the primers it gives
  (https://github.com/TauFleet/tau/blob/dev/docs/taf/metadata.md). What goes
  where is what the agent needs how often:

  | Place | What it says | Whose |
  |---|---|---|
  | The system prompt | What every turn needs: the agent's role, in the `taf` preset's persona; its container, as every box has it, how its run ends and what its caller gets, its working directory and this run's files, in dsh-tau's sections (docs/dsh-tau/preset.md); `/taf/self`, and when to read each place below, in `preset/prompt.ts`'s | dsh-tau's, then dsh-taf's |
  | The TAF's prompt, the first message | The task, and what the TAF relies on; no part writes into it but its placeholders' expansion. What happens on the way, init falling back, is said after it, and a box set up again before the next step, in the runner's words | The TAF's author's |
  | `/taf/TAF.md`, `/taf/TAF_DEV.md` (`primers/`, `src/primers/primers.ts`) | What an agent, or a TAF, takes, what a call and a run are, and how to make one; then what dsh-taf adds to the format, its `backends` entry | tau's, then dsh-taf's addition |
  | `/fleet/README.md` | What the box runs, its image, and what it has beside what every box has, as the image's operator describes it; what the box's services are, and how a program reaches them | fleet's, the gateway's |
  | Each service's part of the README | What the service does, its commands and its client; `taf`'s, dsh-taf's, says how to run TAFs from the box, and points to TAF.md, in its package, for what a call is | The service's |

  So a fact is said once, by whoever keeps it true. The same primers, the same
  text, are the host sessions' skills (docs/dsh-taf/primers/index.md).

## Provides

Beside each part's own modules:

- `@sleepymug/dsh-taf/services`, the services' declarations;
- `@sleepymug/dsh-taf/paths`, `tafPaths(dshHome, plugin)`, the places in a
  dsh home, which fails, naming the plugin, for a home that is not an
  absolute path.

## Built on

- dsh-tau, `@sleepymug/dsh-tau`, whose bundle the profile lists before
  dsh-taf's (docs/deploy.md): its harness interface, its services, its
  platform, its start model and its page, and its box world's and presets'
  modules, which the `taf` preset mounts.
- `@sleepymug/tau`, for tau's protocol, its archives and its services,
  `tau.v1.Agents` and `tau.v1.Runs`; for TAF, its runner helpers, its routes
  and its services, `taf.v1.Tafs` and `taf.v1.Registry`; and as its service's
  package, the client of every box holding `taf:call`.
- `@sleepymug/fleet-protocol`, for the box API's `Spawn`, the boxes' layout,
  and its pack's trees, for what is put in a box.
