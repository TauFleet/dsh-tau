# Vocabulary

The names dsh-tau gives things of its own; dsh-arun's are dsh-arun's
(https://github.com/TauFleet/dsh-arun/blob/dev/docs/VOCAB.md), such as a run,
its box, the archive grace and the reaper; fleet's are fleet's
(https://github.com/TauFleet/fleet/blob/dev/docs/VOCAB.md), and tau's tau's
(https://github.com/TauFleet/tau/blob/dev/docs/VOCAB.md).

| Name | What it is |
|---|---|
| **TAF runner** | dsh-taf's harness on dsh-arun, served as fleet's service `taf`: each run of a TAF, a registered one by its name or one a call brings, a dsh session in a box of its own, as dsh-arun runs it; its agents are the TAFs registered with it. |
| **registered TAF** | A TAF kept by the runner as its agent, by the name it was registered as, in `$DSH_HOME/taf/tafs/<name>/`, until it is registered again by that name or dropped. |
| **layout** | A run's box as dsh-taf lays it out from the run's TAF and call, as the box has it at its root, kept in the run's folder, `layout/`, which every furnishing of the box puts in it. |
