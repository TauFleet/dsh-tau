# Vocabulary

The names dsh-arun gives things of its own; fleet's are fleet's
(https://github.com/TauFleet/fleet/blob/dev/docs/VOCAB.md), and arun's
arun's (https://github.com/TauFleet/arun/blob/dev/docs/VOCAB.md).

| Name | What it is |
|---|---|
| **harness** | What runs a kind of agent on dsh-arun: a fleet service of its own, an arun backend, its agents, how a call of one is admitted into a run's plan, how the run's box is furnished from it, its agent preset, and, if it has one, a step before the prompt (docs/dsh-arun/index.md#harnesses). dsh-tau's, the TAU runner, is one. |
| **run** | A call of a harness's agent, as dsh-arun runs it: a dsh session, whose id is the run's, and a box of the gateway's of its own, which its members share, from its submit until it is released and reaped. |
| **member** | A session a run's session started, as dsh's subagents, or a member did, which its header names its parent: it works in the run's box as the run's session does, and has no result, status or release of its own (docs/dsh-arun/runs.md). |
| **run's plan** | What a run is admitted as: the agent's working directory in its box, each file of its call with its place there, the session's first message, whether its harness's init runs first, what its box is made with, and the harness's own part, which only the harness reads. |
| **run's folder** | `$DSH_HOME/arun/runs/<session>/`, a run's own: what its harness keeps of it, such as its box's layout, and its result. |
| **caller** | Who calls a harness's service, as the gateway says: a client of the gateway, as its user; a run of this dsh's, from its box; or any other box. |
| **box world** | The file system and subprocess runtime a run's session's tools work through, its box's, and the spill store, which keeps a run's session's tool results in its conversation (docs/dsh-arun/world.md). |
| **occupant** | What uses a run's box, as dsh-arun counts it: a turn of its agent or a member's, a call, a file call, a process or a box terminal's shell, until it is done. fleet knows none. |
| **idle stop** | dsh-arun's stopping a run's box once it is started and nothing has occupied it for the idle time; fleet stops a box only when asked. |
| **route `fleet`** | dsh-arun's provider of dsh's LLM layer, `arun-models`: the models of fleet's gateway that dsh's user can use, by the gateway's ids, `<provider>/<model>`, called through the gateway (docs/dsh-arun/models.md). |
| **box terminal** | The web UI's tab, in the right sidebar, with a shell in the box of the run's session on screen (docs/dsh-arun/shell.md); dsh's own terminal, the sidebar's, is the host's. |
| **archive grace** | How long the session of a run that ended stays unarchived, its box kept, from the run's end or the box's last use, whichever is later: `arun-backend`'s `archiveGraceMs`, 20 minutes unset. |
| **reaper** | dsh-arun's task that, every minute, archives the session of each run whose archive grace has passed, whose box nothing occupies, and whose session was never archived; archiving removes the box, and a released run is forgotten too. |
