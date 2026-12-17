# dsh-taf/client

dsh-taf's browser half: what dsh's web client loads of it, the TAF model
page, which sets the model every TAF's run's session starts on,
`taf-model`'s config (docs/dsh-taf/taf/index.md), from the models the chat
box's model picker offers. The box terminal's tab, a shell in a run's box, is
dsh-arun's, whose bundle loads beside dsh-taf's
(https://github.com/TauFleet/dsh-arun/blob/dev/docs/dsh-arun/client.md).

## Provides

- `@sleepymug/dsh-taf/client`, `lib/client.js`, the bundle dsh's web
  client loads for the package (`dsh.client` in its `package.json`), whose
  plugin puts the page on the Plugins page.
- `dsh-taf` (`@sleepymug/dsh-taf`), the row the bundle is loaded
  for, which does nothing on the host: dsh loads a package's `./client`
  only for a row that names the package itself, and every other row of
  dsh-taf's names one of its modules.

The TAF model page is the `taf-model` row's, on dsh-taf's page in
the Plugins page, titled "TAF model" (`locale/taf/model-plugin/`, the
row's display metadata), which the row opens:

| Field | What it offers |
|---|---|
| Model | dsh's default, named as it is now, then each provider's models, as the chat box's picker offers them, the gateway's under dsh-arun's route `fleet` among them; a saved model the catalog no longer has, under "Saved but currently unavailable". |
| Reasoning effort | The model's own, then each effort the model offers, or, for dsh's default, the default model's; a saved effort the model does not offer, as such. Shown only for a model that has efforts, or an effort saved. |

Choosing a model makes its effort the model's own. A save writes the
three fields at once, `provider` and `model` set, or both unset for dsh's
default, and `reasoningEffort` set or unset, into the profile's patch, as
dsh's settings write it, and the next TAF's run's session to start starts
on them.

## Design

- **The catalog is the chat box's**: `remote.session.modelCatalog()`, the
  host's providers, each with its models and their efforts, and dsh's
  default, the one `ui-model-selection`'s picker and dsh's Subagent page
  read. The picker itself is not reused: it is a session's, and choosing
  a model there makes it that session's and dsh's default.
- **The page's state** (`controller.ts`) is taf-model's form,
  `ctx.configForms.get('taf-model')`, what dsh's settings serve of
  the row's volatile fields, and a draft of what a person chose, staged
  until saved or discarded, which the shared settings form,
  `SettingsForm` of `dsh-client-ui-primitives`, saves and discards. A save
  is fenced by the revision the draft was made on, so it does not
  overwrite a change made meanwhile; a change made meanwhile that the
  draft does not match makes it conflicted, which blocks its save until
  it is discarded; one the draft matches ends it.
- **The catalog loads when the page first shows**, not as the plugin
  loads, and again when the host's models (`llm/adapters-updated`) or its
  settings (`settings/document-updated`) change, or the connection resets,
  which also drops the draft.
- **What the page offers** (`catalog.ts`) is the catalog's, by provider,
  with what is saved among it whether the catalog has it or not, so the
  page always shows what a TAF's run's session starts on.
- **The page is there while dsh serves its row** (`configForms.whileServed`),
  so a profile whose taf-model row is off shows no page for it.
- **Drop-downs are the browser's own** `<select>`, as dsh's Models page
  has them, styled as dsh's settings fields, with dsh's colors, in one
  style element the plugin adds (`styles.ts`), which dsh's module loader
  removes with the plugin.
- **Copy** is English and Chinese (`locales.ts`), dsh's web client's
  languages.
- **The bundle** (`scripts/client-bundle.mjs`) is the client sources,
  bundled by esbuild as CommonJS, in the wrapper dsh's module loader
  takes: `window.__ModuleLoader__.load({ id, factory })`. It leaves to the
  page only what the shell's module table has, React, cordis and dsh's
  static UI libraries; any other import fails the build, since the page has
  no copy to share. Another plugin's services, such as
  `ctx.configForms`, are reached through cordis, as `inject` names them,
  and their types alone imported.
- **The client sources** (`src/client/`) import nothing of dsh-taf's
  host half, which the browser has not, and have a TypeScript project of
  their own, `tsconfig.client.json`, with the DOM and JSX, whose output in
  `lib/client/` holds their tests and is not published; the host half's is
  `tsconfig.host.json`, and the package's `tsconfig.json` references both,
  so that `tsc -b` builds both, and an editor's TypeScript finds each file's
  project.

## Built on

- `dsh-client-modules`, which serves the bundle, and the shell's module
  table: `react`, `react/jsx-runtime`, `dsh-client-ui-primitives`.
- `ctx.configForms` (`dsh-client-ui-settings`), `ctx.slots`
  (`dsh-client-ui-renderer`, `dsh-client-ui-slots`) and the Plugins page's
  `plugins.row.config` (`dsh-client-ui-plugin-manager`), `ctx.locale`
  (`dsh-client-locale`) and `ctx.remote` (`dsh-api-remotes`), whose types
  are dsh-taf's dev dependencies.
- esbuild, to bundle.
