# dsh-tau

tau and fleet in dsh: dsh-tau is the TAU runner
([tau](https://github.com/TauFleet/tau)) on
[dsh-arun](https://github.com/TauFleet/dsh-arun), a harness of its: it serves
fleet's service `tau` ([fleet](https://github.com/TauFleet/fleet)), whose
`tau` command every session, and every run's box, runs TAUs with, and runs
each run of a TAU as dsh-arun runs it, a dsh session in a box of the
gateway's; and it keeps the TAUs registered with it as its agents.

| Package | What it is | Docs |
|---|---|---|
| `@sleepymug/dsh-tau` | The dsh bundle: the TAU runner, the `tau` preset, tau's primers, the tau model, and its web UI's page | [docs/dsh-tau](docs/dsh-tau/index.md) |
| `dsh-basic` (private) | A config-only bundle that steers a profile's sessions to taus | [docs/dsh-basic](docs/dsh-basic/index.md) |
| `@sleepymug/fleet-trace` (private) | Runs a tau, or a prompt, against a scripted model on a scratch gateway and dsh, and dumps what the model was sent; its scenarios run `examples/` | [docs/fleet-trace](docs/fleet-trace/index.md) |

- What dsh-tau calls things of its own: [docs/VOCAB.md](docs/VOCAB.md).

## Deploying

With fleet's gateway running
(https://github.com/TauFleet/fleet/blob/dev/docs/deploy.md), on linux:

```
npm install --global @deepseek-ai/dsh@0.2.2-rc.5 @sleepymug/tau
dsh plugin --profile web add @sleepymug/dsh-arun @sleepymug/dsh-tau
tau config adaptor fleet
dsh web
```

The profile, the image of a TAU's run's box, the model its session starts
on, and signing in to models: [docs/deploy.md](docs/deploy.md).

## Developing

```
pnpm install
pnpm build
pnpm test
pnpm lint
```
