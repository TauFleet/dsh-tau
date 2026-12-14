# dsh-tau/tau

The TAU runner, a harness of dsh-arun's
(https://github.com/TauFleet/dsh-arun/blob/dev/docs/dsh-arun/index.md#harnesses),
served as fleet's service `tau`: arun's `Agents` and `Runs`
(https://github.com/TauFleet/arun/blob/dev/docs/spec/rpc.md), which the
gateway's own `arun` carries calls to, as to any arun backend, knowing its runs
as `tau/<id>` (https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/arun.md);
and tau's `Taus` and `Registry`
(https://github.com/TauFleet/tau/blob/dev/docs/spec/rpc.md), which tau's fleet
adaptor calls on `tau` itself. Its agents are the TAUs registered with it; a
run of one, by its name, or of a TAU a call brings, by value, is a run of
dsh-arun's: a dsh session with the `tau` agent preset, in a box of its own,
which dsh-tau lays out from the run's TAU and call with tau's runner helpers
(https://github.com/TauFleet/tau/blob/dev/docs/spec/runner.md), and whose init
it runs. A run comes as a **TAU** and a **call**, and goes back as a
**result**: the TAU's archive, as tau's
https://github.com/TauFleet/tau/blob/dev/docs/spec/serialization.md has it, and
the call's and the result's, as arun's
https://github.com/TauFleet/arun/blob/dev/docs/spec/serialization.md has them.
The caller's adaptor packs the TAU and the call from its files, and checks the
result and puts it at its paths, so the runner never learns a caller's paths.

## Provides

Two dsh plugins, which dsh-tau's `cordis.patch.yml` mounts, and the preset of a
TAU's run's session:

- `tau-backend` (`@sleepymug/dsh-tau/tau/plugin`): the TAU runner
  (`harness.ts`), served by `ctx.arunBackend` as `tau` for as long as the plugin
  is loaded, its sessions starting on `ctx.tauModel`'s model. A runner whose
  service the gateway refuses, `NAME_TAKEN`, as while another dsh of the same
  user's serves `tau`, fails to load. Its config:

  | Field | What it is |
  |---|---|
  | `dshHome` | The dsh home, absolute, as `dshHomePath()` in the patch. |
  | `image` | The image of a run's box whose TAU asks for none, an admitted one's name; unset, the gateway's own, `default`. |

- `tau-model` (`@sleepymug/dsh-tau/tau/model-plugin`): the model every TAU's
  run's session starts on (`model.ts`), in place of dsh's default, as
  `ctx.tauModel`, which the runner gives dsh-arun as its `startModel`. Its
  config is the model's fields alone, each unset by default, to follow dsh's
  default model, which a person picks in the web UI:

  | Field | What it is |
  |---|---|
  | `provider`, `model` | The route, together, as dsh's model picker names them: a provider of dsh's and its id of a model. A model of fleet's gateway's, which the gateway calls with the credential its user signed in with, `fleet models login <provider>`, is dsh-arun's route `fleet` and the gateway's id of the model, `<provider>/<model>` (https://github.com/TauFleet/dsh-arun/blob/dev/docs/dsh-arun/models.md). |
  | `reasoningEffort` | The reasoning effort, as the provider names it; unset, the route's own, or, without a route, dsh's default's. |

  A profile sets them with a row of its own, which replaces the row's whole
  config, so it states nothing else:

  ```yaml
  - id: tau-model
    config: { provider: fleet, model: anthropic/claude-sonnet-4-5, reasoningEffort: high }
  ```

  Any session may be on the route `fleet`, a run's or not, as picked in its
  chat box; a run's session on it says its run in each call, `tau/<session>`,
  which the gateway keeps with the call's usage.

  Each field is volatile, so a change, in the profile's patch or through dsh's
  settings, as the web UI's tau model page makes it
  (docs/dsh-tau/client/index.md), reaches the next TAU's run's session to
  start, and mounts nothing again. A provider without its model, or a model
  without its provider, fails the plugin as it loads, or, changed later, the
  first request of each session that starts.

What the service serves, each call for its caller, as dsh-arun reaches it
(https://github.com/TauFleet/dsh-arun/blob/dev/docs/dsh-arun/backend.md):

| Method | What it does |
|---|---|
| `Agents.List`, `Agents.Describe` | The TAUs registered, each described as tau describes it, by the name it was registered as; `Describe` of a name none is registered as is `not_found`. |
| `Runs.Submit` | A run of the TAU registered as `agent`, for the call: the TAU as it is registered now, which a later registration of the name changes nothing of. |
| `Taus.Submit`, `{ start: { agent, project? } }`, then the TAU, then the call | A run of the TAU the call brings, named `agent`, through the same run's life. A TAU or a call that breaks the spec, and a call that does not fit its TAU, are `invalid_argument`. |
| `Registry.Register`, `Registry.Unregister` | Keep the TAU the call brings as the agent `name`, replacing one registered by that name; drop the one registered as `name`, `not_found` for none; runs of it under way go on. Any caller that reaches the service registers and drops them. |
| `Runs.Status`, `Result`, `Trace`, `Release`, `List` | dsh-arun's, of the runner's runs, as the caller reaches them. |

dsh-tau's agents are its registered TAUs alone, so a name it is asked to
register is never another of its agents': it replaces the TAU of that name. A
name another arun backend has too is the gateway's `arun`'s to say: it lists
neither, and refuses either by that name, saying whose it is.

What the service is (`harness.ts`), as the gateway lists it:

| Field | What it is |
|---|---|
| `name` | `tau`, tau's `FLEET_TAU_SERVICE`, so a run's id through the gateway's `arun` is `tau/<session>`. |
| `description` | That it runs TAUs, each a dsh session in a box of its own: those registered with it, by name, and those a call brings, by their directory. |
| `schema`, `services` | arun's and tau's own, `routesDescriptors()` of `@sleepymug/tau/rpc`, each file once, with their comments; `Agents`, `Runs`, `Taus` and `Registry`. |
| `package` | tau, `@sleepymug/tau`, as installed beside dsh-tau: every box made with `tau`, every run's box among them, has the `tau` command on its PATH, and `@sleepymug/tau` to import, its client. |
| `env` | `TAU_ADAPTOR=fleet`, so the box's `tau` calls agents through tau's fleet adaptor: by name, and every run's life, through the gateway's `arun`, and TAUs a call brings, and the registry, through `tau`. |
| `commands`, `client` | What the `tau` command does, and how a program uses `defaultClient()` of `@sleepymug/tau`, for the box's README, which points to `/fleet/services/tau/TAU.md`, in the package, for what a call is. |
| `public` | Unset: private, the service of the user dsh reaches the gateway as, reached by that user's clients and the boxes that user made, every run's box among them. |

The patch also declares `tau`, the agent preset a TAU's run's session has,
last in the web UI's list: a persona; dsh-arun's `box-prompt`, its run's
section after `tau:where`, and the TAU's section (`preset/prompt.ts`, below);
dsh-arun's `box-reset` and `start-model`; the tools as they are, whatever the
host presents; in its `box` group, dsh-arun's box world, its file system and
subprocess runtime
(https://github.com/TauFleet/dsh-arun/blob/dev/docs/dsh-arun/world.md), and over
them dsh's local bash, bash in the foreground only, whose commands run until
they end, unless the model gives one a timeout, since a program that runs taus
waits for each, described as it is in a box, through dsh-arun's `tool-bash`,
read/write/edit and read_image, the tau's skills, and the `skill` tool for a
TAU with skills (`preset/tool-skill.ts`); and compaction. What its rows register reaches only the
sessions of that preset
(https://github.com/TauFleet/dsh-arun/blob/dev/docs/dsh-arun/preset.md).

## Design

- **Admitting a run** (`admission.ts`), all before any box is made, into the
  run's plan (https://github.com/TauFleet/dsh-arun/blob/dev/docs/dsh-arun/runs.md):
  the TAU, the one the call brings, or the registered one, packed as it is
  now, is read with tau's `unpackTau`, which checks its archive, into the run's
  box's layout, `layout/` in the run's folder, at `/tau/self`; arun's
  `unpackCall` reads the call into the layout too, tau's `admitTau` checking
  the envelope against the TAU, each file's mode and kind, each extra file's
  name, and the args against the schema, before any content is read; each file
  is placed (below), and its content checked there (`place`); the args, the
  prompt and the init, if the TAU has one, are expanded with where the box has
  each file, `/tau/self` for `${self}`; each `out` folder that is a `dir` is
  made; and the run's context, `/tau/context.json`
  (https://github.com/TauFleet/tau/blob/dev/docs/spec/context.md), and tau's
  `TAU.md` and `TAU_DEV.md`, each followed by dsh-tau's addition, are written
  there. Then it reads what the TAU asks of dsh-tau, its entry in `tau.json`'s
  `backends`, `dsh-tau`, refusing a key it does not know. Problems name the TAU
  by the run's agent, and the box's paths. The plan: the agent's working
  directory, `/tau/workspace`; each file with its place and what `tau.json`
  says it is; the expanded prompt; whether the TAU has an init; and a box made
  with `TAU_CONTEXT=/tau/context.json` in its environment, from the image the
  TAU asks for, or else the plugin's `image`. dsh-tau's own part is the names
  of the TAU's skills, and its init's expanded command.
- **Furnishing the box** is putting the layout in it as one tree, a tar
  archive unpacked at `/` (`Box.Put`): as the run begins, and each time
  dsh-arun sets the box up again, after it was gone, which so is as it was when
  the run began, before any init. Nothing of the runner runs in the box.
- **Places**, as `layout.ts` has them, each under the base name of the
  caller's path, or, for an `in` given a list of paths, the file's name:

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
  then `/tau/in/extra/notes.md` for the file `extra`. An `out` file has no
  content in a call. Its folder is made for a `dir`, and only its parent for a
  `file` or one that may be either, since the agent makes what it leaves.
  Nothing is put at the box's root. The tau's own directory is read, never
  written, by what the agent runs.
- **The registered TAUs** (`taus.ts`) are each a TAU's directory,
  `$DSH_HOME/tau/taus/<name>/`, read from the archive `Register` brings as tau
  reads one, checked as it comes, in a staging folder beside them, and moved
  in whole, replacing a TAU of the name; a TAU that breaks the spec is
  `invalid_argument`. A run of one by its name packs it as it is then, so a
  run is the TAU it began with, and its box, set up again, too.
- **The init** of a tau that has one (`init.ts`,
  https://github.com/TauFleet/tau/blob/dev/docs/spec/init.md) is the runner's
  init, which dsh-arun runs as the run's watch begins, in its box, which it
  occupies until it exits: the box runs `sh -c` with the command, one
  `Box.Spawn` call, in the agent's working directory, `/tau/workspace`, in the
  box's environment, with `TAU_CONTEXT`, from which it reads the args, and the
  services' commands on its PATH, so a program of the tau's, such as
  `node ${self}/init.mts`, can run taus with the `tau` command, its runs the
  run's. Its exit says what comes next, as tau's `initDecision` says: 0,
  `TAU_SKIP`, ends the run without the agent, init's stdout its text, which
  succeeds as if the agent had, packing what init left; 100, `TAU_RUN`, gives
  the session its prompt as it is; 101, `TAU_FALLBACK`, and any other exit, or
  a signal, gives it the prompt followed by a note that init failed, how it
  ended, and what it wrote to stdout and stderr, each in a fenced block.
  Releasing the run cancels the call, which ends the init's process group,
  SIGTERM, then SIGKILL after five seconds.
- **What dsh-tau is as a backend** is its additions to tau's primers,
  `primers/TAU.md` and `primers/TAU_DEV.md` in the package, which follow each
  primer wherever dsh-tau gives it, as `primers/primers.ts` reads them, a
  host's skill (docs/dsh-tau/primers/index.md) or a box's file (above), as
  https://github.com/TauFleet/tau/blob/dev/docs/spec/metadata.md asks of a
  backend: what a tau asks of dsh-tau, its entry in `tau.json`'s `backends`,
  `dsh-tau`, and what dsh-tau does with each key, is `primers/TAU_DEV.md`'s
  alone, and what a caller sees of it, as a run refused, `primers/TAU.md`'s.
- **The system prompt** of a TAU's run's session is dsh-arun's
  (https://github.com/TauFleet/dsh-arun/blob/dev/docs/dsh-arun/preset.md), with
  a section of the TAU's, `tau:where` (`preset/prompt.ts`), after where the
  model works: the TAU's own directory, `/tau/self`, which it reads but does
  not change; to read tau's `TAU.md` before running a TAU, and `TAU_DEV.md`
  before making or changing one; and that the box's service `tau`'s command
  runs TAUs. It leaves out dsh-tau's section on running TAUs from the host,
  `tau:host`, which is false in a box.
- **The `skill` tool** is offered only to a session whose TAU has skills:
  the preset mounts dsh's `tool-skill` through `preset/tool-skill.ts`, which
  registers its `skill` with a condition dsh checks each step, the session's
  run's TAU having skills.
- **What the model is told of its box set up again** is the runner's
  `resetNotice`: that `/tau/self`, `/tau/in`, `/tau/workspace` and `/tau/out`
  hold again what they held as the run began, before any init, and whatever
  else it changed or installed is gone; and that what the box's services did
  stands, so it does not do it again.
- **tau's primers are no skills in a box.** Every session on the host has
  `TAU.md` and `TAU_DEV.md` as the skills `tau` and `tau-dev`
  (docs/dsh-tau/primers/index.md), which are the host's, so dsh-arun's
  `box-prompt` hides them from a run's session, as it does every skill of the
  host's: a TAU's run's session lists neither, and reads the files in its box.
- **The tau's skills** are dsh's: the preset mounts dsh's file-system skill
  provider with one root, `/tau/self/skills`, each skill a folder in it with a
  `SKILL.md`, and none of dsh's project, user or bundled roots, and dsh's
  `skill` tool, which lists them to the model and loads one, with its folder in
  the box as the base of the paths it names. The provider reads through the
  box world, so from the session's box, and watches nothing, since its root is
  no host path.
- **A run from a box is the box's run's.** The `tau` command in a run's box
  is tau's client, whose fleet adaptor, as the box's environment says, calls
  the gateway's `arun`, and `tau`, on the box's services socket, on which the
  gateway knows the box, and says which box each call comes from, which a box
  cannot say for itself; dsh-arun serves each as the box's run's. So a run a
  box starts is that run's, in its project, reached by it alone, besides its
  user's clients; and the client in the box packs the TAU and the call from the
  box's files, and puts the result at the box's paths.
- **Printing.** The runner prints what its init decided through its
  platform's `log`, on dsh's stderr, after `dsh-tau:`; dsh-arun prints what it
  does with the runs after `dsh-arun:`.

## Not yet

- A run cannot name a model of its own: each TAU's run's session starts on
  `tau-model`'s.
- A registered TAU is any caller's of the service to register, run and drop.
- The box has tau's `TAU.md` twice: `/tau/TAU.md`, with dsh-tau's addition,
  which the prompt names, and the service's package's.

## Built on

- dsh-arun's harness interface, `ctx.arunBackend`, its platform, and its
  presets' and box world's modules, which the `tau` preset mounts.
- `@sleepymug/tau`: the runner helpers, `@sleepymug/tau/runner` (`admitTau`,
  `initDecision`); `@sleepymug/tau/format`'s `unpackTau`, `loadTau`,
  `packTau`, `describeTau` and a TAU's `expand`; and `@sleepymug/tau/rpc`'s
  `routes`, `routesDescriptors`, `Taus`, `Registry` and `FLEET_TAU_SERVICE`.
- `@sleepymug/arun`: `AGENT_NAME` and the protocol's types;
  `@sleepymug/arun/wire-tar`'s `unpackCall`; and `@sleepymug/arun/rpc`'s
  `Agents` and `Runs`.
- `@sleepymug/fleet-protocol`'s box API, `Spawn`, the boxes' layout, and its
  pack's trees, for what is put in a box.
- `@deepseek-ai/schemastery` for tau-model's volatile config; dsh's
  `@deepseek-ai/dsh-skill`, `dsh-system-prompt`, `dsh-skill-filesystem`,
  `dsh-tool-skill`, `dsh-tools`, `dsh-bash-local`, `dsh-tool-fs` and
  `dsh-agent-tool-presentation` for the `tau` preset.

## How it runs

fleet's gateway runs on its own, `fleet-gateway`
(https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/index.md#the-command),
its first admin and the client config dsh-arun reaches it with made once by
`fleet-gateway init`. dsh's `web` profile lists dsh-arun and then dsh-tau after
dsh's base and web bundles, in `$DSH_HOME/profiles/web/package.json`:

```json
{
  "dependencies": {
    "@sleepymug/dsh-arun": "link:<dsh-arun checkout>",
    "@sleepymug/dsh-tau": "link:<checkout>/packages/dsh-tau"
  },
  "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@sleepymug/dsh-arun", "@sleepymug/dsh-tau"] } }
}
```

After `pnpm build`, with `fleet-gateway` running, `pnpm exec dsh web`, with
the dsh the repository pins, serves `tau` with the web host, and the host's
`tau --adaptor fleet` reaches it through the gateway, at its address, as tau's
config file says (docs/install.md). On dsh's stderr:

```
dsh-arun: serving tau
dsh-arun: created session-4a65… of tau in box-1c2d…, with the prompt:
Read /tau/in/notes.md, and add what it says to the pages in /tau/workspace/site it concerns, in a
terse style. Then write what you changed to /tau/out/report.md.
dsh-arun: started session-4a65… in /home/me/notes, and gave it its prompt
dsh-arun: session-4a65… ended
dsh-arun: released session-4a65…, whose session the reaper archives after its archive grace
dsh-arun: reaped session-4a65…: archived its session, removed its box box-1c2d…, and forgot the run
```
