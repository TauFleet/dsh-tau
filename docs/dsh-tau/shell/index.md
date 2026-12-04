# dsh-tau/shell

The box terminal: a tab of dsh's web UI's right sidebar that opens a shell
in the box of the session on screen, a tau's, which a person types into as
into dsh's own terminal. dsh's own terminal, and its sidebar's files, stay
the host's for every session (docs/dsh-tau/world/index.md); this is the
way into a tau's box from the web UI, as `fleet box sh <box>` is from a
terminal of the host's (https://github.com/TauFleet/fleet/blob/main/docs/fleet-gateway/index.md).

## Provides

- `tau-shell` (`@sleepymug/dsh-tau/shell/plugin`), the shells and their
  routes on dsh's web connection, which dsh-tau's `cordis.patch.yml`
  inserts.
- The box terminal's tab type, `tau-shell`, in dsh-tau's browser half
  (docs/dsh-tau/client/index.md), and its entry, "Box terminal", on the
  right sidebar's guide.

## Design

- **A shell** (`shells.ts`, `box-terminal.ts`) is a login bash,
  `/bin/bash -l`, in the box's working directory, `/tau/workspace`, on a
  pseudo-terminal the box runs: one `Box.Terminal` call for as long as it
  lasts, which takes what is typed and the terminal's size, and gives what
  the terminal writes, then how its program ended. Its environment is the
  box's own. Opening it holds the box, started if it was not, as a
  `terminal` occupant, so the box is not stopped for being idle while the
  shell is open (docs/dsh-tau/tau/index.md).
- **A shell lasts** until its program exits, it is closed, its box is lost,
  as when its session is archived, or a run not ended is released, which
  ends the call, or dsh-tau unloads, which hangs every shell up. Nothing
  else ends it, so a shell whose tab no browser shows keeps its box
  running.
- **A finished run's box:** a run that ended keeps its session and box for
  its archive grace (docs/dsh-tau/tau/index.md), released or not, so a box
  terminal opened in its session meanwhile looks into the box as the run
  left it. The reaper leaves the session while the shell is open, and its
  grace starts again as the shell ends; a shell no tab closes keeps the
  session from being reaped until dsh-tau unloads.
- **The routes** (`routes.ts`) are exact fetch routes of dsh's web
  connection, below `/api/tau/shell/`, which dsh's connection lets only the
  owner reach, as dsh's own terminal, and answers anyone else 403:

  | Route | Request | Answer |
  |---|---|---|
  | `POST open` | `{sessionId, tab, cols, rows}` | `{id}`; 404 for a session that is not a tau's |
  | `GET output?id=` | | What the shell writes from then on, then how it ended: one JSON frame a line, `{output}`, base64, then `{exit: {code, signal, error?}}`, while the request lasts |
  | `POST input` | `{id, data}` | `{}` |
  | `POST resize` | `{id, cols, rows}` | `{}` |
  | `POST close` | `{id}` | `{}`, once the shell ended |
  | `GET list?sessionId=` | | `{shells}`, the session's open shells, each `{id, tab}` |

  A shell that is not open is 404, and a malformed request 400. A follower
  that goes, as a browser tab does, is let go as its request is aborted.
- **Nothing is kept to give again:** what a shell writes goes to whoever
  follows it then. A screen shown again, as after a reload, writes on from
  then, and the shell's next prompt or redraw fills it.
- **The tab** (`client/shell/`): a tab type of the right sidebar,
  registered as dsh's own document preview is, through
  `ctx.sidebarRightTabs` and the `sidebar.right.pane.tab` slot, whose body
  dsh gives the session it is for. A tab opens its shell the first time it
  shows, at its screen's size, naming itself, so a tab shown again, as
  after a reload, finds its shell by the tab (`list`) instead of opening
  another. Its screen is xterm, with its fit add-on, sized to the tab, in
  dsh's colors, taken again as dsh's theme changes. What is typed and the
  sizes set are sent one after another, in order, what is typed while a
  send is under way together in the next. A shell that ended says how, and
  offers a new one; a connection that dropped offers to follow the shell
  again; a session that is not a tau's says it has no box. Closing the tab
  closes its shell, through the sidebar's close handler, found by the tab
  if the tab never showed since a reload.

## Not yet

- A shell no tab closes, as when the browser goes, runs on until dsh-tau
  unloads, or its box is lost.
- The guide's entry is in every session's guide, a tau's or not.
- A shell's screen shows nothing of what it wrote while no screen showed
  it.

## Built on

- `ctx.tauRuns` (docs/dsh-tau/tau/index.md), and the box API's
  `Box.Terminal`, of `@sleepymug/fleet-protocol/box`.
- `ctx.connection` of `@deepseek-ai/dsh-client-connection`, its exact
  fetch routes.
- In the browser: `ctx.sidebarRightTabs` and `ctx.sidebarRight`
  (`@deepseek-ai/dsh-client-ui-sidebar-right`), `ctx.slots`, `ctx.locale`,
  dsh's theme's `theme/change` (`@deepseek-ai/dsh-client-ui-theme`), and
  `@xterm/xterm` with `@xterm/addon-fit`, which dsh-tau's bundle carries.

## How it runs

With dsh-tau in the web profile's bundles, and `fleet-gateway` running, open
a tau's session in the web UI, open the right sidebar, and pick "Box
terminal" on its guide:

```
root@29b20ac2f48e:/tau/workspace# ls /tau
TAU.md  TAU_DEV.md  context.json  in  out  self  workspace
```
