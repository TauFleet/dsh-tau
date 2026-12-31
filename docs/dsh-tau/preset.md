# dsh-tau/preset

What makes a dsh session a run's: the plugins a harness's agent preset mounts,
beside its persona and its own, and the box world (docs/dsh-tau/world.md), for
its tools to work in the run's box. dsh-tau declares no preset of its own: a
harness's bundle declares its preset, which dsh-tau makes its runs' sessions
with, and includes these by their modules, as dsh-taf's `taf` preset does
(packages/dsh-taf/cordis.patch.yml).
dsh mounts a preset's rows once, in the preset's scope, which each of its
sessions' agents has as its parent, so what they register reaches only that
preset's sessions; and a patch can insert nothing into a preset's plugins, so
each is a row of the harness's own preset.

## Provides

| Module | Row, as a preset names it | What it does |
|---|---|---|
| `@sleepymug/dsh-tau/preset/prompt` | `box-prompt` | The system prompt in a box (below). Its config, `after`, names the section the run's own follows, `box:where` by default. |
| `@sleepymug/dsh-tau/preset/reset` | `box-reset` | The box ready before each step, and the model told once it was set up again (below). |
| `@sleepymug/dsh-tau/preset/model` | `start-model` | The session's start on its harness's model (below). |
| `@sleepymug/dsh-tau/preset/base` | `base` | What every harness's preset has beside its persona, its own prompt and its box, one row (below). |
| `@sleepymug/dsh-tau/preset/box` | `box` | The box a preset's agents work in, one row (below). |
| `@sleepymug/dsh-tau/preset/tool-bash` | `tool-bash` | dsh's tool-bash, its `bash` described as it is in a box (below), as a `box` group mounts it; its config is tool-bash's. |
| `@sleepymug/dsh-tau/world/box-fs`, `@sleepymug/dsh-tau/world/box-subprocess` | `box-fs`, `box-subprocess` | The box world's file system and subprocess runtime, in a group that isolates `fs`, `subprocess` and `shell` (docs/dsh-tau/world.md). |

A preset's base is one row, `@sleepymug/dsh-tau/preset/base`, a group of
dsh's loader, which mounts its rows itself, in the preset's tree, as the rows a
preset declares are, so each of its rows' ids is taken there: `box-prompt`,
with the base's config, `after`, as its own; `box-reset`; `start-model`; and
`compaction`, a group that isolates `compaction` and `toolResultPruner`, of
dsh's automatic compaction, `/compact` and old tool-result pruning. A
harness's preset lists its persona, the base, its own prompt and its box:

```yaml
plugins:
  - id: persona
    name: '@deepseek-ai/dsh-persona'
    config: {prefix: 'You are an agent powered by the {{model}} model, ...'}
  - id: base
    name: '@sleepymug/dsh-tau/preset/base'
    config: {after: 'my-harness:where'}
  - id: my-prompt
    name: '@me/my-harness/preset/prompt'
  - id: box
    name: '@sleepymug/dsh-tau/preset/box'
```

A preset's box is one row, `@sleepymug/dsh-tau/preset/box`, a group of
dsh's loader, which mounts the box's rows itself, in the preset's tree, as the
rows a preset declares are: the box world's file system and subprocess runtime,
in a group that isolates `fs`, `subprocess` and `shell`, so that only the tools
in it work in the box; dsh's `bash-local`, its commands running until they
end, unless the model gives a timeout, which kills them; bash, as it is in a
box (`tool-bash`, below); and dsh's file tools. Its config adds, each if
asked, what a harness's agents use beside:

```yaml
- id: box
  name: '@sleepymug/dsh-tau/preset/box'
  config:
    background: true     # bash's background jobs, and job_output, job_list and job_kill
    subagents: true      # subagent, on dsh's spawn provider, and send_message, interrupt_agent and wait_agent
    skills: [/opt/skills]  # skills read from these folders of the box, unwatched, and skill
    plugins:             # the harness's own rows, which work in the box too
      - id: my-tool
        name: '@me/my-harness/preset/my-tool'
```

A subagent is a session of the same preset, a member of the run
(docs/dsh-tau/runs.md), which works in the run's box; a background job is a
process of the box's, its tool's; and the run ends once its agent and every
subagent it started are done (docs/dsh-tau/backend.md).

## A harness's start model

The model a harness's runs' sessions start on, its `startModel()`, which
`start-model` gives each (below), is, for dsh-taf and dsh-veripower, a row of
the harness's own bundle, outside its preset, which a profile configures:
`taf-model` and `veripower-model`. `@sleepymug/dsh-tau/start-model` has what
each such row is made of: `StartModelConfig`, its config, the model's fields
alone, each unset by default, to follow dsh's default model, which a person
picks in the web UI; `startModelOf(row, fields)`, the model the fields name;
and `provideStartModel(ctx, service, row, config)`, which checks them as the
row loads and provides them on dsh's context as `ctx[service]`, a
`StartModelChoice`, `{current(): StartModel}`, which the harness's own plugin
injects and reads as each run's session starts. A harness's row is a module
of its own, which names the row and declares the service:

```ts
import type {Context} from '@deepseek-ai/cordis';
import {provideStartModel} from '@sleepymug/dsh-tau/start-model';
import type {StartModelChoice, StartModelConfig} from '@sleepymug/dsh-tau/start-model';

export {StartModelConfig as Config} from '@sleepymug/dsh-tau/start-model';

declare module '@deepseek-ai/cordis' {
  interface Context {
    myModel: StartModelChoice;
  }
}

export const name = 'my-model';

export function apply(ctx: Context, config: StartModelConfig): void {
  provideStartModel(ctx, 'myModel', name, config);
}
```

| Field | What it is |
|---|---|
| `provider`, `model` | The route, together, as dsh's model picker names them: a provider of dsh's and its id of a model. A model of fleet's gateway's, which the gateway calls with the credential its user signed in with, `fleet models login <provider>`, is dsh-tau's route `fleet` and the gateway's id of the model, `<provider>/<model>` (docs/dsh-tau/models.md). |
| `reasoningEffort` | The reasoning effort, as the provider names it; unset, the route's own, or, without a route, dsh's default's. |

A profile sets them with a row of its own, which replaces the row's whole
config, so it states nothing else:

```yaml
- id: taf-model
  config: { provider: fleet, model: anthropic/claude-sonnet-4-5, reasoningEffort: high }
```

Each field is volatile, so a change, in the profile's patch or through dsh's
settings, as the web UI's start model page makes it (docs/dsh-tau/client.md),
reaches the next run's session to start, and mounts nothing again. A provider
without its model, or a model without its provider, fails the row as it
loads, naming it, or, changed later, the first request of each run's session
that starts.

## Design

- **The system prompt** of a run's session is dsh's, shaped by `box-prompt`.
  After the persona, a section, `box:where`, says where the model works: its
  box, as root, with the network, and Node.js and bash, which every image of
  fleet's has, and nothing of what an image has beside; how its run ends: no
  one answers the model, its last message is the run's text, and its caller
  gets that and its `out` and `replace` files, and nothing else it writes in
  the box, once no subagent it started still works; and that the box README,
  `/fleet/README.md`, says what the box runs and has beside, what services it
  has, their commands, and how to use them. A member of the run is told, in
  `box:where`'s place, `MEMBER_WHERE`: that it shares the box with the run
  it is a subagent of, that only the agent that started it answers it, and
  that its last message is what that agent gets; and in `box:run`'s, its
  working directory alone, the run's files being its run's session's.
  From the session's registry entry, after the section `after` names, a
  section, `box:run`, says the agent's working directory, and lists the run's
  files, each with what to do with it, to read, to leave or to change, its
  kind, its place and what the agent's description says it is, and says that
  the run fails unless each `out` and `replace` path holds what its line says
  when the model stops, and, for a directory one, that a directory replaces
  the caller's whole; and, of one given as a reference, that it is mounted, so
  what the model changes in it is changed at once, and stays, and the directory
  itself is not removed. The descriptions are not interpolated, as dsh's prompt
  variables would be. The harness's own sections go between them, as its
  preset orders them: dsh sorts the sections by their order, so the run's has
  one just after that of the section `after` names.
- **What is the host's is left out.** The assembly (the
  `system-prompt/assemble` waterfall) leaves out by name dsh's sections about
  the host, which are false in a box: the harness's identity
  (`harness:identity`), which the persona says in its place, its checkout
  (`harness:source`), the web GUI at its URL (`app:web-surface`), the web UI's
  file cards and links (`ui:deliverable-file-references`), and `@` mentions as
  host paths (`context:file-reference`). dsh's sections have no flag that says
  they are the host's, so their names are the only handle, and a section dsh
  adds or renames later reaches a run's session until it is named here. The
  preset suppresses dsh's runtime context, the facts dsh sends the model before
  each step, all of them the host's; suppressed, dsh still sends the contexts
  it requires, of which a run's session has the working directory's
  (`working-directory:current`) alone, so the preset registers its own of that
  name, empty, which shadows dsh's for the preset's sessions. It says once, in
  `tool:write`'s place, what write's and edit's sections each say, that a file
  is read before it is changed.
- **bash in a box** (`tool-bash`). dsh's description of bash tells of its
  file sandbox, its `$DSH_*` variables and its spill files, which are the
  host's, and a tool's declaration is its provider's alone, which the prompt's
  assembly does not carry, so the preset mounts dsh's tool-bash through this
  plugin, which registers its `bash` with a description of its own: a fresh
  shell in the agent's working directory, long output written to a file, and
  a command that runs until it ends, unless given `timeoutMs`, which kills it,
  or, with tool-bash's background jobs on, run as a job with
  `run_in_background`, whose output `job_output` gives. tool-bash's config is
  its own: `enableRunInBackground` and `promoteOnTimeout`, as dsh has them.
- **Its tools are its preset's**, as they are. Each tool registered at the
  top, for every session, as by another bundle, works on the host, so
  `box-prompt` hides each from the preset's agents (`ctx.tools.restrict`, in
  the preset's scope), as each is registered, since dsh mounts the preset as it
  starts, maybe before another plugin registers its tool, and has no way for a
  preset to have only its own. One by the name of a tool of the preset's own is
  not restricted, as a restriction would take the preset's from its agents too,
  which have it in the host's place already. `box-prompt` selects dsh's native
  tool registry as the preset's root, whatever the host's is, so a program the
  model writes runs in the box, with bash's `node`, not on the host, as PTC's
  `run_code` would; and it reads the host's tools through a scope of its own
  with a native root, as the host's root may list `run_code` alone.
- **Its skills are its preset's.** Each skill of the global layer of dsh's
  skill registry, as dsh's bundled office skills, a bundle's, or the host
  project's, is the host's, its files on the host. dsh's registry has no way
  for a preset to have only its own, and the nearest layer's skill of a name
  wins, so `box-prompt` registers a provider in the preset's layer,
  `tau-host-skills`, which lists, for each skill of the host's, one of the
  same name that no one may load, ranked last, so a skill the preset has of
  its own, as from the box, wins over it.
- **The box is ready before each step** (`box-reset`). Before each step of a
  run's session, or a member's, that sends messages, the plugin has the box ready, through
  `boxFor`, so a failure to set it up fails the step rather than a tool call.
  While fleet's gateway cannot be reached, as while it restarts, the step waits
  for it, so the run goes on once it is back: a tool call it cut has failed,
  which the model sees, and may make again.
  A session that is not a run's, as one a person gives the preset in the web
  UI, has no box, so each step fails, saying the preset is for runs, before
  the model is asked anything. When the box was set up again since the agent
  was last told (docs/dsh-tau/runs.md), its harness's `resetNotice` goes
  before the step's messages: a user message with a source of its own,
  `tau-box`, which the session's log keeps, and which a projection of the
  log, `tauBox`, folds into the setup it told of.
- **A run's session starts on its harness's model** (`start-model`), as every
  other session starts on dsh's default, and a person switches it in its chat
  box as any session's. dsh's agent gives each step its session's own model:
  the one picked in its chat box, then its last request's, which its log
  keeps, then dsh's default. The plugin takes the default's place alone: as
  dsh creates a session's agent (`agent/created`), before its first request,
  with no model picked, it chooses the harness's `startModel()` for it, with
  `agent.model.select`, as a person picks a model: its route, with its effort,
  or with none, the route's own; or, without a route, dsh's default, with the
  effort, if one is given. The session's log keeps the choice, so its first
  request goes to that model, and its prompt names it, as the persona's
  `{{model}}`; dsh fixes a step's model before the step is prepared, so
  nothing later in the step may change it. An agent made again, as on
  resuming, after its first request, or with a model picked, keeps its own.

## Not yet

- A harness's preset is in the web UI's list of presets, since dsh has no
  hidden preset; a session given it fails each step.
- The web UI shows the host for a run's session: its sidebar's files and
  terminal are its project folder's (docs/dsh-tau/world.md).

## Built on

- dsh's `agent/pre-step`, `agent/created` and `agent.model`
  (`@deepseek-ai/dsh-agent`),
  `system-prompt/assemble` (`@deepseek-ai/dsh-system-prompt`),
  `@deepseek-ai/dsh-llm`'s `createUserMessage`, and
  `@deepseek-ai/dsh-session-projection`, for the notice and the model a session
  starts on; `@deepseek-ai/dsh-tools` and `@deepseek-ai/dsh-skill` for
  hiding the host's tools and skills; and
  `@deepseek-ai/dsh-tool-bash`.
- `@deepseek-ai/schemastery`, a peer dependency, for a start model row's
  volatile config.
- `ctx.tauRuns` (docs/dsh-tau/runs.md).
