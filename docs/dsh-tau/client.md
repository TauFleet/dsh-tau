# dsh-tau/client

dsh-tau's browser half: what dsh's web client loads of it, the box
terminal's tab, a shell in a run's box, whose own page says what it does
(docs/dsh-tau/shell.md); and a harness's start model page, which sets the
model its runs' sessions start on, its start model row's config
(docs/dsh-tau/preset.md#a-harnesss-start-model), from the models the chat
box's model picker offers, and which each harness's browser half registers
for its own row.

## Provides

- `@sleepymug/dsh-tau/client`, `lib/client.js`, the bundle dsh's web client
  loads for the package (`dsh.client` in its `package.json`), whose plugin puts
  the box terminal's tab type in the right sidebar, `tau-shell`, its copy in
  the namespace `tau.shell`.
- `dsh-tau` (`@sleepymug/dsh-tau`), the row the bundle is loaded for, which
  does nothing on the host: dsh loads a package's `./client` only for a row
  that names the package itself, and every other row of dsh-tau's names one
  of its modules. A harness on dsh-tau with a browser half of its own has a
  row of its own for it, and a bundle of its own, which loads after this one,
  and requires it (below).
- `startModelPage(ctx, {plugin, row, en, zh})`, of `@sleepymug/dsh-tau/client`,
  which a harness's browser half calls with its own plugin's context, which
  injects `START_MODEL_INJECT`: the start model page of the row `row` of the
  harness's package, `plugin`, with the harness's wording of what the row is,
  in English and Chinese, its summary on the Plugins page and its hint above
  the fields, as dsh-taf's does:

  ```ts
  import type {Context} from '@deepseek-ai/cordis';
  import {START_MODEL_INJECT, startModelPage} from '@sleepymug/dsh-tau/client';

  export const inject: string[] = START_MODEL_INJECT;

  export function apply(ctx: Context): void {
    startModelPage(ctx, {
      plugin: '@sleepymug/dsh-taf',
      row: 'taf-model',
      en: {summary: "The model every TAF's session starts on.", hint: '...'},
      zh: {summary: '每个 TAF 会话起始使用的模型。', hint: '...'},
    });
  }
  ```

The start model page is the row's, on its harness's page in the Plugins page,
titled as the row's display metadata has it, which the harness's package
gives (`locale/.../model-plugin/`), and which the row opens:

| Field | What it offers |
|---|---|
| Model | dsh's default, named as it is now, then each provider's models, as the chat box's picker offers them, the gateway's under dsh-tau's route `fleet` among them; a saved model the catalog no longer has, under "Saved but currently unavailable". |
| Reasoning effort | The model's own, then each effort the model offers, or, for dsh's default, the default model's; a saved effort the model does not offer, as such. Shown only for a model that has efforts, or an effort saved. |

Choosing a model makes its effort the model's own. A save writes the three
fields at once, `provider` and `model` set, or both unset for dsh's default,
and `reasoningEffort` set or unset, into the profile's patch, as dsh's
settings write it, and the next run's session of the harness to start starts
on them.

## Design

- **The bundle** (the repository's `scripts/client-bundle.mjs`, which
  dsh-taf's build runs too) is the client sources, bundled by esbuild as
  CommonJS, in the wrapper dsh's module loader takes:
  `window.__ModuleLoader__.load({ id, factory })`, its `id` the package's
  name. It leaves to the page what the shell's module table has, React,
  cordis and dsh's static UI libraries, and the other packages' browser
  halves its package names in `dsh.client.external`; the libraries that keep nothing a page
  shares, which the package's build names as its arguments, xterm and its fit
  add-on for dsh-tau, it carries a copy of, and a stylesheet as text, as
  xterm's, which the plugin adds as a style element of its own; any other
  import fails the build, since the page has no copy to share. Another plugin's services, such as `ctx.sidebarRightTabs`,
  are reached through cordis, as `inject` names them, and their types alone
  imported.
- **A harness's bundle requires dsh-tau's**, one copy of the page for every
  harness: its package names `@sleepymug/dsh-tau/client` in
  `dsh.client.external`, which its bundle leaves to the loader, and which dsh's
  module loader (`dsh-client-modules`) reads as the harness's row needing
  dsh-tau's: it orders dsh-tau's row before the harness's, loads its bundle
  first, and gives the harness's `require('@sleepymug/dsh-tau/client')` the
  exports of dsh-tau's bundle, the same the loader runs as dsh-tau's plugin. A
  profile lists dsh-tau's bundle, and its row `dsh-tau`, wherever it lists a
  harness's, so the page is there.
- **The page is its harness's plugin's.** `startModelPage` registers what it
  registers with the context it is given, the harness's plugin's, so it goes
  with that plugin, and dsh's module loader removes its style element, which
  is the harness's package's (`data-plugin`), with it. Its dictionaries are in
  a namespace of the row's, `tau.start-model.<row>`, so two harnesses' pages
  do not share one.
- **The catalog is the chat box's**: `remote.session.modelCatalog()`, the
  host's providers, each with its models and their efforts, and dsh's
  default, the one `ui-model-selection`'s picker and dsh's Subagent page
  read. The picker itself is not reused: it is a session's, and choosing
  a model there makes it that session's and dsh's default.
- **The page's state** (`start-model/controller.ts`) is the row's form,
  `ctx.configForms.get(row)`, what dsh's settings serve of the row's volatile
  fields, and a draft of what a person chose, staged until saved or
  discarded, which the shared settings form, `SettingsForm` of
  `dsh-client-ui-primitives`, saves and discards. A save is fenced by the
  revision the draft was made on, so it does not overwrite a change made
  meanwhile; a change made meanwhile that the draft does not match makes it
  conflicted, which blocks its save until it is discarded; one the draft
  matches ends it.
- **The catalog loads when the page first shows**, not as the plugin
  loads, and again when the host's models (`llm/adapters-updated`) or its
  settings (`settings/document-updated`) change, or the connection resets,
  which also drops the draft.
- **What the page offers** (`start-model/catalog.ts`) is the catalog's, by
  provider, with what is saved among it whether the catalog has it or not, so
  the page always shows what a run's session starts on.
- **The page is there while dsh serves its row** (`configForms.whileServed`),
  so a profile whose row is off shows no page for it.
- **Drop-downs are the browser's own** `<select>`, as dsh's Models page
  has them, styled as dsh's settings fields, with dsh's colors, in one
  style element (`start-model/styles.ts`).
- **The client sources** (`src/client/`) import nothing of dsh-tau's host
  half, which the browser has not, and have a TypeScript project of their
  own, `tsconfig.client.json`, with the DOM and JSX, whose output in
  `lib/client/` holds their tests and is not published; the host half's is
  `tsconfig.host.json`, and the package's `tsconfig.json` references both, so
  that `tsc -b` builds both, and an editor's TypeScript finds each file's
  project.
- **Copy** is English and Chinese (`locales.ts`, `start-model/locales.ts`),
  dsh's web client's languages.

## Built on

- `dsh-client-modules`, which serves the bundle, the shell's module table:
  `react`, `react/jsx-runtime`, `dsh-client-ui-primitives`, and
  `dsh.client.external`, by which a harness's bundle requires dsh-tau's.
- `ctx.sidebarRightTabs` and `ctx.sidebarRight`
  (`dsh-client-ui-sidebar-right`), `ctx.slots` (`dsh-client-ui-renderer`,
  `dsh-client-ui-slots`), `ctx.locale` (`dsh-client-locale`), and dsh's
  theme's `theme/change` (`dsh-client-ui-theme`); for the start model page,
  `ctx.configForms` (`dsh-client-ui-settings`), the Plugins page's
  `plugins.row.config` (`dsh-client-ui-plugin-manager`) and `ctx.remote`
  (`dsh-api-remotes`), which the harness's plugin injects; all of whose types
  are dsh-tau's dev dependencies.
- esbuild, to bundle, and `@xterm/xterm` and `@xterm/addon-fit`, which the
  bundle carries.
