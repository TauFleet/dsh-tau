# dsh-arun

Agents run as dsh sessions in boxes of fleet's gateway
([fleet](https://github.com/TauFleet/fleet)), served as arun backends
([arun](https://github.com/TauFleet/arun)): dsh-arun keeps the runs, each a
dsh session and a box of its own, and their lifecycle, and serves the agents
of each **harness** built on it as a fleet service of the harness's, an arun
backend, which the gateway's `arun` carries calls to. A harness says what its
agents are, how a call of one is admitted into a run's plan, how the run's box
is furnished from it, and its agent preset; dsh-arun does the rest.
[dsh-tau](https://github.com/TauFleet/dsh-tau), which runs TAUs, is one.

| Package | What it is | Docs |
|---|---|---|
| `@sleepymug/dsh-arun` | The dsh bundle: the runs and their boxes, the backend that serves each harness, the box world a harness's agent preset includes, the route `fleet` of the gateway's models, the box terminal, and its web UI tab | [docs/dsh-arun](docs/dsh-arun/index.md) |

- What dsh-arun calls things of its own: [docs/VOCAB.md](docs/VOCAB.md).

## Deploying

dsh-arun is deployed with a harness built on it, in a dsh profile whose
bundles are dsh's base and web bundles, then dsh-arun's, then the harness's,
beside fleet's gateway; the harness's own guide says how, as dsh-tau's
(https://github.com/TauFleet/dsh-tau/blob/dev/docs/deploy.md). What every
deployment of a harness has in common, the profile, the gateway's user and
its services, images, what dsh's home keeps, and running it in a container:
[docs/deploy.md](docs/deploy.md).

## Developing

```
pnpm install
pnpm build
pnpm test
pnpm lint
```
