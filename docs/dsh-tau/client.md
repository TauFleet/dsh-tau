# dsh-tau/client

dsh-tau's browser half: what dsh's web client loads of it, the box
terminal's tab, a shell in a run's box, whose own page says what it does
(docs/dsh-tau/shell.md).

## Provides

- `@sleepymug/dsh-tau/client`, `lib/client.js`, the bundle dsh's web client
  loads for the package (`dsh.client` in its `package.json`), whose plugin puts
  the box terminal's tab type in the right sidebar, `tau-shell`, its copy in
  the namespace `tau.shell`.
- `dsh-tau` (`@sleepymug/dsh-tau`), the row the bundle is loaded for, which
  does nothing on the host: dsh loads a package's `./client` only for a row
  that names the package itself, and every other row of dsh-tau's names one
  of its modules. A harness on dsh-tau with a browser half of its own has a
  row of its own for it, and a bundle of its own, which loads beside this one,
  and shares nothing with it but the page's module table.

## Design

- **The bundle** (the repository's `scripts/client-bundle.mjs`, which
  dsh-taf's build runs too) is the client sources, bundled by esbuild as
  CommonJS, in the wrapper dsh's module loader takes:
  `window.__ModuleLoader__.load({ id, factory })`, its `id` the package's
  name. It leaves to the page only what the shell's module table has, React,
  cordis and dsh's static UI libraries; the libraries that keep nothing a page
  shares, which the package's build names as its arguments, xterm and its fit
  add-on for dsh-tau, it carries a copy of, and a stylesheet as text, as
  xterm's, which the plugin adds as a style element of its own; any other
  import fails the build, since the page has no copy to share. Another plugin's services, such as `ctx.sidebarRightTabs`,
  are reached through cordis, as `inject` names them, and their types alone
  imported.
- **The client sources** (`src/client/`) import nothing of dsh-tau's host
  half, which the browser has not, and have a TypeScript project of their
  own, `tsconfig.client.json`, with the DOM and JSX, whose output in
  `lib/client/` holds their tests and is not published; the host half's is
  `tsconfig.host.json`, and the package's `tsconfig.json` references both, so
  that `tsc -b` builds both, and an editor's TypeScript finds each file's
  project.
- **Copy** is English and Chinese (`locales.ts`), dsh's web client's
  languages.

## Built on

- `dsh-client-modules`, which serves the bundle, and the shell's module
  table: `react`, `react/jsx-runtime`, `dsh-client-ui-primitives`.
- `ctx.sidebarRightTabs` and `ctx.sidebarRight`
  (`dsh-client-ui-sidebar-right`), `ctx.slots` (`dsh-client-ui-renderer`,
  `dsh-client-ui-slots`), `ctx.locale` (`dsh-client-locale`), and dsh's
  theme's `theme/change` (`dsh-client-ui-theme`), whose types are dsh-tau's
  dev dependencies.
- esbuild, to bundle, and `@xterm/xterm` and `@xterm/addon-fit`, which the
  bundle carries.
