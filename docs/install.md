# Installing dsh-tau

dsh-tau runs on dsh-arun, beside fleet's gateway, which keeps the boxes,
and with tau's command, `tau`:

- fleet's gateway, `fleet-gateway`
  (https://github.com/TauFleet/fleet/blob/dev/docs/install.md);
- dsh-arun and dsh-tau, two dsh bundles in a profile with dsh's web app,
  such as dsh's own `web` profile, whose sessions stay as dsh has them:
  dsh-arun runs each run a dsh session in a box of the gateway's
  (https://github.com/TauFleet/dsh-arun/blob/dev/docs/dsh-arun/index.md), and
  dsh-tau is the TAU runner on it, served as fleet's service `tau`
  (docs/dsh-tau/index.md);
- tau's command, `tau`, whose fleet adaptor calls agents through the
  gateway's `arun`, and runs TAUs on dsh-tau's `tau`.

On linux, with Docker and pnpm on the PATH:

1. dsh, at the version dsh-tau names as its peer, which dsh does not
   check:

   ```
   npm install --global @deepseek-ai/dsh@0.2.1-rc.4
   ```

   With pnpm, `pnpm add --global @deepseek-ai/dsh@0.2.1-rc.4`, its build
   scripts unapproved: on linux, dsh's native dependencies run from what
   their packages bring.

2. fleet's gateway, installed and running as fleet's install says
   (https://github.com/TauFleet/fleet/blob/dev/docs/install.md), with
   its first admin and the client config made by `fleet-gateway init`;
   it must be running whenever dsh-tau is.

3. tau's command, `tau`:

   ```
   npm install --global @sleepymug/tau
   ```

4. dsh-arun and dsh-tau, which dsh makes the `web` profile for from its
   template if it has none yet, both, in this order, since dsh has no
   dependencies between bundles, and a profile without dsh-arun's leaves
   dsh-tau waiting for it:

   ```
   dsh plugin --profile web add @sleepymug/dsh-arun @sleepymug/dsh-tau
   ```

   An opinionated default, dsh-basic, one basic agent preset with no
   multi-agent tools, so sessions run taus instead, is not published; it
   installs from a checkout (docs/dsh-basic/index.md).

   A profile of its own works the same, made from dsh's web template
   first, and named after its main bundle without `dsh-`, as `pi-signin`
   is below: `tau`, made with `dsh --profile tau --from-default-profile web
   --dump-config > /dev/null`, the commands above then given `--profile
   tau`, and started as `dsh tau`.

5. tau's config, so that `tau` calls agents through the gateway by
   default, through tau's fleet adaptor, which fleet takes to the gateway's
   services `arun` and `tau`, at the gateway's address
   (https://github.com/TauFleet/tau/blob/dev/docs/spec/client.md#the-config-file):

   ```
   tau config adaptor fleet
   ```

6. Signing in to a model provider, for the models of fleet's gateway,
   which dsh-arun offers every session as its route `fleet`
   (https://github.com/TauFleet/dsh-arun/blob/dev/docs/dsh-arun/models.md),
   by the gateway's ids, `<provider>/<model>`: the gateway keeps the
   credential, as fleet's install says
   (https://github.com/TauFleet/fleet/blob/dev/docs/install.md), and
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
the TAU runner, and `tau run ./<tau-dir> name=value …` runs a TAU,
as tau's config file says, or with `--adaptor fleet`. Each session the web
UI makes runs one with the same command, in its bash, as the host, where its
sandbox lets it write (docs/dsh-tau/primers/index.md); and in each tau's
box, the `tau` command, of the tau dsh-tau is installed with, runs one, as
the box's run's. dsh-tau's `tau` is the private service of the user it reaches
the gateway as, one at a time: a second dsh of that user's fails to load its
`tau-backend`.

dsh-arun reaches the gateway as a user, as fleet's client config says,
`$FLEET_ADDRESS` and `$FLEET_TOKEN`, else `~/.config/fleet/config.yaml`,
which `fleet-gateway init` writes, since every call of the gateway's says
a user's token
(https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/index.md#users);
the boxes of its runs are that user's. A profile names the image of a TAU's
run's box, an admitted one's name, with a row of its own for `tau-backend` in
its `cordis.patch.yml`, `~/.dsh/profiles/web/cordis.patch.yml` for the `web`
profile, which replaces the row's whole config, so it states the dsh home
too (docs/dsh-tau/tau/index.md):

```yaml
- id: tau-backend
  config:
    dshHome: !!js dshHomePath()
    image: default
```

A TAU's run's session starts on dsh's default model, which the web UI's model
picker sets, as any session does, unless the profile names one for every
TAU's run's session: on the web UI's Plugins page, dsh-tau's "Tau model"
(docs/dsh-tau/client/index.md), or in its `cordis.patch.yml`
(docs/dsh-tau/tau/index.md). Either way, a session's model can be
switched in its chat box, as any session's. A model of the gateway's is the
route `fleet` and the gateway's id of it:

```yaml
- id: tau-model
  config: { provider: fleet, model: anthropic/claude-sonnet-4-5, reasoningEffort: high }
```

A tau that relies on a service, such as notes, says so in its prompt, and
runs only where the gateway has the service registered
(https://github.com/TauFleet/tau/blob/dev/docs/spec/running.md).

- dsh's sandbox, which confines the sessions the web UI makes, needs
  bubblewrap or Landlock on linux (dsh's sandbox-local).
