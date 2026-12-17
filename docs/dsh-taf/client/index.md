# dsh-taf/client

dsh-taf's browser half: what dsh's web client loads of it, the TAF model
page, which sets the model every TAF's run's session starts on,
`taf-model`'s config (docs/dsh-taf/taf/index.md): dsh-tau's start model page
(docs/dsh-tau/client.md), which dsh-taf's bundle registers for its row, with
its own wording. The box terminal's tab, a shell in a run's box, is dsh-tau's
too, whose bundle loads before dsh-taf's.

## Provides

- `@sleepymug/dsh-taf/client`, `lib/client.js`, the bundle dsh's web
  client loads for the package (`dsh.client` in its `package.json`), whose
  plugin registers the page, with dsh-tau's `startModelPage`, for the row
  `taf-model`, on dsh-taf's page in the Plugins page, titled "TAF model"
  (`locale/taf/model-plugin/`, the row's display metadata).
- `dsh-taf` (`@sleepymug/dsh-taf`), the row the bundle is loaded
  for, which does nothing on the host: dsh loads a package's `./client`
  only for a row that names the package itself, and every other row of
  dsh-taf's names one of its modules.

## Design

- **The bundle** is dsh-tau's (docs/dsh-tau/client.md), the repository's
  `scripts/client-bundle.mjs`, which carries no library, and leaves dsh-tau's
  browser half, `@sleepymug/dsh-tau/client`, which `dsh.client.external`
  names, to dsh's module loader, which gives it from dsh-tau's bundle.
- **The client sources** (`src/client/`) import nothing of dsh-taf's
  host half, which the browser has not, and have a TypeScript project of
  their own, `tsconfig.client.json`, with the DOM, which references
  dsh-tau's; the host half's is `tsconfig.host.json`, and the package's
  `tsconfig.json` references both, so that `tsc -b` builds both, and an
  editor's TypeScript finds each file's project.

## Built on

- dsh-tau's browser half, `@sleepymug/dsh-tau/client`, and
  `dsh-client-modules`, which serves the bundle and gives it dsh-tau's.
- The services the page uses, which its plugin injects, as dsh-tau's page
  says, from the packages `dsh.client.inject` names.
- esbuild, to bundle.
