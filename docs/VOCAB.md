# Vocabulary

The names dsh-tau gives things of its own, and dsh-taf, its TAF runner, and
the names they no longer use; fleet's are fleet's
(https://github.com/TauFleet/fleet/blob/dev/docs/VOCAB.md), and tau's tau's (https://github.com/TauFleet/tau/blob/dev/docs/VOCAB.md).

## dsh-tau

| Name | What it is |
|---|---|
| **harness** | What runs a kind of agent on dsh-tau: a fleet service of its own, a tau backend, its agents, how a call of one is admitted into a run's plan, how the run's box is furnished from it, its agent preset, and, if it has one, a step before the prompt (docs/dsh-tau/index.md#harnesses). dsh-taf's, the TAF runner, is one. |
| **run** | A call of a harness's agent, as dsh-tau runs it: a dsh session, whose id is the run's, and a box of the gateway's of its own, which its members share, from its submit until it is released and reaped. |
| **member** | A session a run's session started, as dsh's subagents, or a member did, which its header names its parent: it works in the run's box as the run's session does, and has no result, status or release of its own (docs/dsh-tau/runs.md). |
| **run's plan** | What a run is admitted as: the agent's working directory in its box, each file of its call with its place there, the session's first message, whether its harness's init runs first, what its box is made with, and the harness's own part, which only the harness reads. |
| **run's folder** | `$DSH_HOME/tau/runs/<session>/`, a run's own: what its harness keeps of it, such as its box's layout, and its result. |
| **caller** | Who calls a harness's service, as the gateway says: a client of the gateway, as its user; a run of this dsh's, from its box; or any other box; and the caps it holds of the service. A run keeps its **submitter**, the caller that submitted it, without what it held. |
| **run's cap** | `<service>:run/<id>`, the cap of a run of a harness's service, which its submitter's line holds, to reach it, until it is released. |
| **box world** | The file system and subprocess runtime a run's session's tools work through, its box's, and the spill store, which keeps a run's session's tool results in its conversation (docs/dsh-tau/world.md). |
| **occupant** | What uses a run's box, as dsh-tau counts it: a turn of its agent or a member's, a call, a file call, a process or a box terminal's shell, until it is done. fleet knows none. |
| **idle stop** | dsh-tau's stopping a run's box once it is started and nothing has occupied it for the idle time; fleet stops a box only when asked. |
| **route `fleet`** | dsh-tau's provider of dsh's LLM layer, `tau-models`: the models of fleet's gateway that dsh's user can use, by the gateway's ids, `<provider>/<model>`, called through the gateway (docs/dsh-tau/models.md). |
| **box terminal** | The web UI's tab, in the right sidebar, with a shell in the box of the run's session on screen (docs/dsh-tau/shell.md); dsh's own terminal, the sidebar's, is the host's. |
| **archive grace** | How long the session of a run that ended stays unarchived, its box kept, from the run's end or the box's last use, whichever is later: `tau-backend`'s `archiveGraceMs`, 20 minutes unset. |
| **reaper** | dsh-tau's task that, every minute, archives the session of each run whose archive grace has passed, whose box nothing occupies, and whose session was never archived; archiving removes the box, and a released run is forgotten too. |

## dsh-taf

| Name | What it is |
|---|---|
| **TAF runner** | dsh-taf's harness on dsh-tau, served as fleet's service `taf`: each run of a TAF, a registered one by its name or one a call brings, a dsh session in a box of its own, as dsh-tau runs it; its agents are the TAFs registered with it. |
| **registered TAF** | A TAF kept by the runner as its agent, by the name it was registered as, in `$DSH_HOME/taf/tafs/<name>/`, until it is registered again by that name or dropped. |
| **layout** | A run's box as dsh-taf lays it out from the run's TAF and call, as the box has it at its root, kept in the run's folder, `layout/`, which every furnishing of the box puts in it. |

## Names no longer used

| Name | What took its place |
|---|---|
| dsh-arun, `@sleepymug/dsh-arun`; `arun-runs`, `arun-backend`, `arun-shell`, `arun-models`, `arun-spill`, `arun-box`, `arun-host-skills`; `ctx.arunRuns`, `ctx.arunBackend`; `$DSH_HOME/arun/`; `/api/arun/shell` | dsh-tau, `@sleepymug/dsh-tau`; `tau-runs`, `tau-backend`, `tau-shell`, `tau-models`, `tau-spill`, `tau-box`, `tau-host-skills`; `ctx.tauRuns`, `ctx.tauBackend`; `$DSH_HOME/tau/`; `/api/tau/shell`. |
| dsh-tau, the TAU runner's package; its rows `tau-backend`, `tau-model`, `tau-primers`, `tau-prompt`, `tau-tool-skill`; `ctx.tauModel`; the `tau` preset, its sections `tau:where` and `tau:host`; the skills `tau`, `tau-dev`; `$DSH_HOME/tau/taus/`; the service `tau` | dsh-taf, `@sleepymug/dsh-taf`; `taf-backend`, `taf-model`, `taf-primers`, `taf-prompt`, `taf-tool-skill`; `ctx.tafModel`; the `taf` preset, `taf:where` and `taf:host`; `taf`, `taf-dev`; `$DSH_HOME/taf/tafs/`; the service `taf`. `tau-backend`, `$DSH_HOME/tau/` and `@sleepymug/dsh-tau` name dsh-tau's now, and the service `tau` the gateway's own. |
