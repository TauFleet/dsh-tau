# Deploying a harness

dsh-arun is not deployed on its own: it runs in a dsh profile with each
harness built on it, such as dsh-tau (https://github.com/TauFleet/dsh-tau),
beside fleet's gateway, which keeps the boxes
(https://github.com/TauFleet/fleet/blob/dev/docs/deploy.md). What a
harness's own deploy guide says is that harness's: its bundle, its images,
its settings; this is what every deployment of one has in common.

## The profile

A dsh profile, at the dsh version dsh-arun names as its peers,
`0.2.2-rc.5`, which dsh does not check, whose bundles are dsh's base and
web bundles, then dsh-arun's, then each harness's, in that order, since dsh
has no dependencies between bundles: a harness's bundle in a profile
without dsh-arun's waits for `ctx.arunBackend`, which nothing provides. In
the profile's `package.json`, `$DSH_HOME/profiles/<name>/package.json`:

```json
{
  "dsh": {"profile": {"bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@sleepymug/dsh-arun", "<the harness's bundle>"]}}
}
```

`dsh plugin --profile <name> add @sleepymug/dsh-arun <the harness's
package>` adds them so to a profile made from dsh's web template; a
harness's launcher may write the profile itself, as dsh-veripower's does.
`dsh <name>` then starts it.

## The gateway

The gateway must run whenever dsh does. dsh-arun reaches it as fleet's
clients do, as a user: `$FLEET_ADDRESS` and `$FLEET_TOKEN`, else the client
config file, `$FLEET_CONFIG`, or `~/.config/fleet/config.yaml`
(https://github.com/TauFleet/fleet/blob/dev/docs/deploy.md#clients-elsewhere).
That user's are:

- **each harness's service**, private to the user unless the harness says it
  is public, which takes an admin's token: reached by the user's clients and
  by the boxes the user made, and no one else's;
- **one dsh's at a time**: a second dsh of the same user's serving the same
  service fails to load its harness's backend, so stop one before starting
  another, as a container beside a dsh on the host;
- **the runs' boxes**, and their model calls, on dsh-arun's route `fleet`,
  with the user's credentials, or the gateway's public ones.

## Images

A harness's plan names the image of each run's box, an admitted one's name,
or none, for the gateway's `default`. A run whose image the gateway has not
admitted is refused as it is submitted, `failed_precondition`, saying how
to admit it; it never runs in another. Admitting is an admin's
(https://github.com/TauFleet/fleet/blob/dev/docs/deploy.md#images), and an
image built again is used once admitted again.

## What it keeps

dsh's home, `$DSH_HOME`, or `~/.dsh`, holds what outlives dsh, so a
deployment keeps it, as a volume in a container:

- the profile, whose `cordis.patch.yml` is where a deployment's settings
  are, its rows' config replacing the bundles' rows' whole;
- `sessions/`, each run's dsh session and its members', which the web UI
  lists;
- `arun/runs/`, the run registry, an entry and a folder for each run, with
  its result, so that a dsh started later goes on with the runs: a run cut
  short by a restart ends, `interrupted`, its result saying so for its
  caller (docs/dsh-arun/backend.md).

## Boxes, while it runs

- A run's box that nothing uses is stopped after a minute, and started
  again on its next use (`arun-runs`' `idleStopMs`).
- A run that ended keeps its session and its box for its archive grace,
  20 minutes from its end or its box's last use, so a person can look into
  it, with the box terminal; then its session is archived, which removes its
  box (`arun-backend`'s `archiveGraceMs`).
- As dsh exits, it stops every box that is started; a dsh that dies leaves
  its boxes running, until the next one loads and sweeps them.

## In a container

dsh binds one address, never every interface, so in a container it binds
the container's own, `--host "$(hostname -i | cut -d ' ' -f 1)"`, and a
browser that reaches it through a published port is trusted by naming that
port's address, `--trusted-host 127.0.0.1:3080`. The gateway stays outside:
its client config mounted as a secret, its mode kept, `$FLEET_CONFIG`
naming it, and its socket mounted, or a TCP port it serves.
