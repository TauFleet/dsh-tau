# Vocabulary

The names dsh-tau gives things of its own; fleet's are fleet's
(https://github.com/TauFleet/fleet/blob/main/docs/VOCAB.md), and tau's
tau's (https://github.com/TauFleet/tau/blob/main/docs/VOCAB.md).

| Name | What it is |
|---|---|
| **tau backend** | dsh-tau's TAU runner, as fleet names its kind: each run of a TAU that the gateway's service `tau` carries to it a dsh session in a box of its own; served as `dsh-tau`, so the gateway gives its runs' ids as `dsh-tau/<session>`. It keeps no TAUs, and has no agents of its own. |
| **occupant** | What uses a tau's session's box, as dsh-tau counts it: a turn of its agent, a call, a file call, a process or a box terminal's shell, until it is done. fleet knows none. |
| **idle stop** | dsh-tau's stopping a session's box once it is started and nothing has occupied it for the idle time; fleet stops a box only when asked. |
| **box terminal** | The web UI's tab, in the right sidebar, with a shell in the box of the tau's session on screen, which dsh-tau keeps (docs/dsh-tau/shell/index.md); dsh's own terminal, the sidebar's, is the host's. |
| **archive grace** | How long the session of a run that ended stays unarchived, its box kept, from the run's end or the box's last use, whichever is later: `tau-backend`'s `archiveGraceMs`, 20 minutes unset. |
| **reaper** | dsh-tau's task that, every minute, archives the session of each run whose archive grace has passed, whose box nothing occupies, and whose session was never archived; archiving removes the box, and a released run is forgotten too. |
