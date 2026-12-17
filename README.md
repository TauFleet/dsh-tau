# dsh-tau

tau and fleet in dsh: dsh-taf is the TAF (Transportable Agent Format) runner
([tau](https://github.com/TauFleet/tau)) on
[dsh-arun](https://github.com/TauFleet/dsh-arun), a harness of its: it serves
fleet's service `taf` ([fleet](https://github.com/TauFleet/fleet)), whose
`tau` command every session, and every run's box, runs TAFs with, and runs
each run of a TAF as dsh-arun runs it, a dsh session in a box of the
gateway's; and it keeps the TAFs registered with it as its agents.

| Package | What it is | Docs |
|---|---|---|
| `@sleepymug/dsh-taf` | The dsh bundle: the TAF runner, the `taf` preset, tau's primers, the TAF model, and its web UI's page | [docs/dsh-taf](docs/dsh-taf/index.md) |
| `@sleepymug/fleet-trace` (private) | Runs a TAF, or a prompt, against a scripted model on a scratch gateway and dsh, and dumps what the model was sent; its scenarios run `examples/` | [docs/fleet-trace](docs/fleet-trace/index.md) |

- What dsh-tau calls things of its own: [docs/VOCAB.md](docs/VOCAB.md).

## Deploying

With fleet's gateway running
(https://github.com/TauFleet/fleet/blob/dev/docs/deploy.md), on linux:

```
npm install --global @deepseek-ai/dsh@0.2.2-rc.5 @sleepymug/tau
dsh plugin --profile web add @sleepymug/dsh-arun @sleepymug/dsh-taf
tau config adaptor fleet
dsh web
```

The profile, the image of a TAF's run's box, the model its session starts
on, and signing in to models: [docs/deploy.md](docs/deploy.md).

## Developing

```
pnpm install
pnpm build
pnpm test
pnpm lint
```
