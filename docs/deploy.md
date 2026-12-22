# Deploying

dsh-tau is not deployed on its own: it runs in a dsh profile with each
harness built on it, such as dsh-taf, the TAF runner, or dsh-veripower, which
deploys dsh-tau with dsh-taf too, one dsh serving both, beside fleet's
gateway, which keeps the boxes
(https://github.com/TauFleet/fleet/blob/dev/docs/deploy.md). A harness needs
no dsh-taf: dsh-tau runs any harness without it. What every
deployment of a harness has in common comes first; what a harness's own
deploy guide says is that harness's, its bundle, its images, its settings, as
dsh-taf's, last.

## The profile

A dsh profile, at the dsh version dsh-tau names as its peers,
`0.3.0-rc.4`, which dsh does not check, whose bundles are dsh's base and
web bundles, then dsh-tau's, then each harness's, in that order
(docs/dsh-tau/index.md#how-it-runs). In the profile's `package.json`,
`$DSH_HOME/profiles/<name>/package.json`:

```json
{
  "dsh": {"profile": {"bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@sleepymug/dsh-tau", "<the harness's bundle>"]}}
}
```

`dsh plugin --profile <name> add @sleepymug/dsh-tau <the harness's
package>` adds them so to a profile made from dsh's web template; a
harness's launcher may write the profile itself, as dsh-veripower's does,
listing dsh-taf's bundle before its own. A profile of several harnesses lists
each after dsh-tau's, and its one dsh serves each harness's service.
`dsh <name>` then starts it.

## The gateway

The gateway must run whenever dsh does. dsh-tau reaches it as fleet's
clients do, as a user: `$FLEET_ADDRESS` and `$FLEET_TOKEN`, else the client
config file, `$FLEET_CONFIG`, or `~/.config/fleet/config.yaml`
(https://github.com/TauFleet/fleet/blob/dev/docs/deploy.md#clients-elsewhere).
That user's are:

- **each harness's service**, private to the user unless the harness says it
  is public, which takes the token of a user holding `fleet:services.public`:
  reached by the clients and boxes that hold its `call`
  (https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/caps.md),
  the user's alone for a private one;
- **one dsh's at a time**, each harness's service
  (docs/dsh-tau/index.md#harnesses);
- **the runs' boxes**, and their model calls, on dsh-tau's route `fleet`,
  with the user's credentials, or the gateway's public ones.

## Images

A harness's plan names the image of each run's box, an admitted one's name,
or none, for the gateway's `default`. A run whose image the gateway has not
admitted is refused as it is submitted, `failed_precondition`, saying how
to admit it; it never runs in another. Admitting takes
`fleet:images.admin`, the admin's
(https://github.com/TauFleet/fleet/blob/dev/docs/deploy.md#images), and an
image built again is used once admitted again.

## What it keeps

dsh's home, `$DSH_HOME`, or `~/.dsh`, holds what outlives dsh, so a
deployment keeps it, as a volume in a container:

- the profile, whose `cordis.patch.yml` is where a deployment's settings
  are, its rows' config replacing the bundles' rows' whole;
- `sessions/`, each run's dsh session and its members', which the web UI
  lists;
- `tau/runs/`, the run registry, an entry and a folder for each run, with
  its result, so that a dsh started later goes on with the runs: a run cut
  short by a restart ends, `interrupted`, its result saying so for its
  caller (docs/dsh-tau/backend.md);
- `tau/service-id`, the id its harnesses' services are served with, whose
  caps, a run's and a registered TAF's among them, are held of it: a home
  without it is another service to the gateway;
- what a harness keeps of its own, as dsh-taf the TAFs each user registered
  with it, `taf/tafs/<user>/`.

## Boxes, while it runs

- A run's box that nothing uses is stopped after a minute, and started
  again on its next use (`tau-runs`' `idleStopMs`).
- A run that ended keeps its session and its box for its archive grace,
  20 minutes from its end or its box's last use, so a person can look into
  it, with the box terminal; then its session is archived, which removes its
  box (`tau-backend`'s `archiveGraceMs`).
- As dsh exits, it stops every box that is started; a dsh that dies leaves
  its boxes running, until the next one loads and sweeps them.

## In a container

dsh binds one address, never every interface, so in a container it binds
the container's own, `--host "$(hostname -i | cut -d ' ' -f 1)"`, and a
browser that reaches it through a published port is trusted by naming that
port's address, `--trusted-host 127.0.0.1:3080`. The gateway stays outside:
its client config mounted as a secret, its mode kept, `$FLEET_CONFIG`
naming it, and its socket mounted, or a TCP port it serves.

## dsh-taf

dsh-taf, the TAF runner, runs on dsh-tau, beside fleet's gateway, and with
tau's command, `tau`:

- fleet's gateway, `fleet-gateway`
  (https://github.com/TauFleet/fleet/blob/dev/docs/deploy.md);
- dsh-tau and dsh-taf, two dsh bundles in a profile with dsh's web app,
  such as dsh's own `web` profile, whose sessions stay as dsh has them:
  dsh-tau runs each run a dsh session in a box of the gateway's, as above,
  and dsh-taf is the TAF runner on it, served as fleet's service `taf`
  (docs/dsh-taf/index.md);
- tau's command, `tau`, whose fleet adaptor calls agents through the
  gateway's `tau`, and runs TAFs on dsh-taf's `taf`.

On linux, with Docker, pnpm and the Node dsh asks for, 26.13.1 or later, or
24.22.3 or later of 24, on the PATH:

1. dsh, at the profile's version (above):

   ```
   npm install --global @deepseek-ai/dsh@0.3.0-rc.4
   ```

   With pnpm, `pnpm add --global @deepseek-ai/dsh@0.3.0-rc.4`, its build
   scripts unapproved: on linux, dsh's native dependencies run from what
   their packages bring.

2. fleet's gateway, installed and running as fleet's deploy guide says
   (https://github.com/TauFleet/fleet/blob/dev/docs/deploy.md), with
   its first admin and the client config made by `fleet-gateway init`;
   it must be running whenever dsh-taf is.

3. tau's command, `tau`:

   ```
   npm install --global @sleepymug/tau
   ```

4. dsh-tau and dsh-taf, which dsh makes the `web` profile for from its
   template if it has none yet, both, in this order (above):

   ```
   dsh plugin --profile web add @sleepymug/dsh-tau @sleepymug/dsh-taf
   ```

   A profile of its own works the same, made from dsh's web template
   first, and named after its main bundle without `dsh-`, as `pi-signin`
   is below: `taf`, made with `dsh --profile taf --from-default-profile web
   --dump-config > /dev/null`, the commands above then given `--profile
   taf`, and started as `dsh taf`.

5. tau's config, so that `tau` calls agents through the gateway by
   default, through tau's fleet adaptor, which fleet takes to the gateway's
   services `tau` and `taf`, at the gateway's address
   (https://github.com/TauFleet/tau/blob/dev/docs/spec/client.md#the-config-file):

   ```
   tau config adaptor fleet
   ```

6. Signing in to a model provider, for the models of fleet's gateway,
   which dsh-tau offers every session as its route `fleet`
   (docs/dsh-tau/models.md), by the gateway's ids, `<provider>/<model>`:
   the gateway keeps the credential, as fleet's deploy guide says
   (https://github.com/TauFleet/fleet/blob/dev/docs/deploy.md), and
   `fleet models` lists the models dsh's user can use then:

   ```
   fleet models login anthropic
   fleet models
   ```

   dsh's own providers, which a session not on the route uses, sign in from
   a terminal with a profile of their own, dsh-pi-signin's
   (https://github.com/TauFleet/dsh-pi-signin):

   ```
   dsh plugin --profile pi-signin add @sleepymug/dsh-pi-signin
   dsh pi-signin
   ```

Then, with `fleet-gateway` running, `dsh web` starts dsh with the web UI and
the TAF runner, and `tau run ./<taf-dir> name=value …` runs a TAF,
as tau's config file says, or with `--adaptor fleet`. Each session the web
UI makes runs one with the same command, in its bash, as the host, where its
sandbox lets it write (docs/dsh-taf/primers/index.md); and in each TAF's
box, the `tau` command, of the tau dsh-taf is installed with, runs one, as
the box's run's. dsh-taf's `taf` is the private service of the user dsh-tau
reaches the gateway as, and the boxes of its runs are that user's, as every
harness's are (The gateway, above).

A profile names the image of a TAF's run's box, an admitted one's name, with
a row of its own for `taf-backend` in its `cordis.patch.yml`, `~/.dsh/profiles/web/cordis.patch.yml` for the `web`
profile, which replaces the row's whole config, so it states the dsh home
too (docs/dsh-taf/taf/index.md):

```yaml
- id: taf-backend
  config:
    dshHome: !!js dshHomePath()
    image: default
```

A TAF's run's session starts on dsh's default model, which the web UI's model
picker sets, as any session does, unless the profile names one for every
TAF's run's session: on the web UI's Plugins page, dsh-taf's "TAF model"
(docs/dsh-taf/client/index.md), or in its `cordis.patch.yml`
(docs/dsh-taf/taf/index.md). Either way, a session's model can be
switched in its chat box, as any session's. A model of the gateway's is the
route `fleet` and the gateway's id of it:

```yaml
- id: taf-model
  config: { provider: fleet, model: anthropic/claude-sonnet-4-5, reasoningEffort: high }
```

A TAF that relies on a service, such as notes, says so in its prompt, and
runs only where the gateway has the service registered
(https://github.com/TauFleet/tau/blob/dev/docs/taf/running.md).

- dsh's sandbox, which confines the sessions the web UI makes, needs
  bubblewrap or Landlock on linux (dsh's sandbox-local).
