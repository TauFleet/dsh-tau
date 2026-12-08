# dsh-tau

tau and fleet in dsh: dsh-tau runs each run of a tau
([tau](https://github.com/TauFleet/tau)) as a dsh session in a box of
fleet's gateway ([fleet](https://github.com/TauFleet/fleet)), serves the
backend as the gateway's tau service, whose `tau` command every session runs
TAUs with.

| Package | What it is | Docs |
|---|---|---|
| `@sleepymug/dsh-tau` | The dsh bundle: the tau backend, its box world, the tau preset, tau's primers, the box terminal, and its web UI's pages | [docs/dsh-tau](docs/dsh-tau/index.md) |
| `@sleepymug/dsh-tau-basic` | A config-only bundle that steers a profile's sessions to taus | [docs/dsh-tau-basic](docs/dsh-tau-basic/index.md) |
| `@sleepymug/fleet-trace` (private) | Runs a tau, or a prompt, against a scripted model on a scratch gateway and dsh, and dumps what the model was sent; its scenarios run `examples/` | [docs/fleet-trace](docs/fleet-trace/index.md) |

- Installing the whole stack, dsh, fleet, tau and dsh-tau: [docs/install.md](docs/install.md).
- What dsh-tau calls things of its own: [docs/VOCAB.md](docs/VOCAB.md).

```
pnpm install
pnpm build
pnpm test
pnpm lint
```
