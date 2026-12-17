# dsh-tau

Agents run as dsh sessions in boxes of fleet's gateway
([fleet](https://github.com/TauFleet/fleet)), served as tau backends
([tau](https://github.com/TauFleet/tau)): dsh-tau keeps the runs, each a dsh
session and a box of its own, and their lifecycle, and serves the agents of
each **harness** built on it as a fleet service of the harness's, a tau
backend, which the gateway's `tau` carries calls to. A harness says what its
agents are, how a call of one is admitted into a run's plan, how the run's box
is furnished from it, and its agent preset; dsh-tau does the rest. dsh-taf,
the TAF (Transportable Agent Format) runner, is one: it serves fleet's service
`taf`, which runs the TAFs the `tau` command brings it, from every session and
every run's box, and keeps the TAFs registered with it as its agents; its
package, tau, puts that command in every run's box.

| Package | What it is | Docs |
|---|---|---|
| `@sleepymug/dsh-tau` | The dsh bundle: the runs and their boxes, the backend that serves each harness, the box world a harness's agent preset includes, the route `fleet` of the gateway's models, the box terminal, and its web UI tab | [docs/dsh-tau](docs/dsh-tau/index.md) |
| `@sleepymug/dsh-taf` | The dsh bundle of a harness on dsh-tau: the TAF runner, the `taf` preset, tau's primers, the TAF model, and its web UI's page | [docs/dsh-taf](docs/dsh-taf/index.md) |
| `@sleepymug/fleet-trace` (private) | Runs an agent of a harness's, a TAF, or a prompt, against a scripted model on a scratch gateway and dsh, and dumps what the model was sent; its scenarios run `examples/` | [docs/fleet-trace](docs/fleet-trace/index.md) |

- What dsh-tau and dsh-taf call things of their own: [docs/VOCAB.md](docs/VOCAB.md).

## Deploying

dsh-tau is deployed with a harness built on it, in a dsh profile whose
bundles are dsh's base and web bundles, then dsh-tau's, then the harness's,
beside fleet's gateway (https://github.com/TauFleet/fleet/blob/dev/docs/deploy.md).
With dsh-taf, on linux:

```
npm install --global @deepseek-ai/dsh@0.2.2-rc.5 @sleepymug/tau
dsh plugin --profile web add @sleepymug/dsh-tau @sleepymug/dsh-taf
tau config adaptor fleet
dsh web
```

What every deployment of a harness has in common, the profile, the gateway's
user and its services, images, what dsh's home keeps, and running it in a
container; then dsh-taf's own, the image of a TAF's run's box, the model its
session starts on, and signing in to models: [docs/deploy.md](docs/deploy.md).

## Developing

```
pnpm install
pnpm build
pnpm test
pnpm lint
```
